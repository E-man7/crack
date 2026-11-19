import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { TripStateEngine } from '../_shared/TripStateEngine.ts'
import { TripRepo } from '../_shared/TripRepo.ts'
import { GeoService } from '../_shared/GeoService.ts'
import { sendRiderAlerts } from '../_shared/RiderAlerts.ts'

// Ping outcomes after which the trip state is trustworthy enough to alert on.
// low_accuracy is skipped: the 150 m drop-off check could fire on a bad fix.
const ALERT_RESULTS = new Set([
  'boarding', 'departed', 'resumed', 'moving', 'dwelling', 'arrived', 'completed', 'conflict',
])

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const optNum = (v: unknown) => (v == null ? undefined : isNum(v) ? v : NaN)

serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })

  // ── Authenticate caller ────────────────────────────────────────────────
  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Missing bearer token' })

  const url = Deno.env.get('SUPABASE_URL')!
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  })
  const { data: { user }, error: authError } = await userClient.auth.getUser()
  if (authError || !user) return json(401, { error: 'Invalid token' })

  // ── Validate body ──────────────────────────────────────────────────────
  let body: any
  try { body = await req.json() } catch { return json(400, { error: 'Body must be JSON' }) }

  const { trip_id, lat, lng } = body ?? {}
  const accuracy = optNum(body?.accuracy)
  const speed = optNum(body?.speed)
  const heading = optNum(body?.heading)

  if (typeof trip_id !== 'string' || !UUID_RE.test(trip_id)) return json(400, { error: 'trip_id must be a UUID' })
  if (!isNum(lat) || lat < -90 || lat > 90) return json(400, { error: 'lat out of range' })
  if (!isNum(lng) || lng < -180 || lng > 180) return json(400, { error: 'lng out of range' })
  if ([accuracy, speed, heading].some((v) => Number.isNaN(v))) {
    return json(400, { error: 'accuracy/speed/heading must be numbers' })
  }

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  // ── Authorise: the trip's driver, or staff of the trip's school ────────
  const { data: trip, error: tripError } = await admin
    .from('trips').select('id, school_id, driver_id').eq('id', trip_id).maybeSingle()
  if (tripError) return json(500, { error: tripError.message })
  if (!trip) return json(404, { error: 'Trip not found' })

  let allowed = false
  if (trip.driver_id) {
    const { data: driver } = await admin
      .from('drivers').select('user_id').eq('id', trip.driver_id).maybeSingle()
    allowed = driver?.user_id === user.id
  }
  if (!allowed) {
    // Staff identity comes only from public.users (written by the sign-up
    // trigger). Never user_metadata: any user can rewrite it with updateUser().
    const { data: u } = await admin
      .from('users').select('tsc_number, role').eq('id', user.id).maybeSingle()
    const tsc: string | null = u?.role === 'teacher' ? (u.tsc_number ?? null) : null
    if (tsc) {
      const { data: teacher } = await admin
        .from('teachers').select('school_id').eq('tsc_number', tsc).maybeSingle()
      allowed = teacher?.school_id === trip.school_id
    }
  }
  if (!allowed) return json(403, { error: 'Not authorised for this trip' })

  // ── Process ping ───────────────────────────────────────────────────────
  const engine = new TripStateEngine(new TripRepo(admin), new GeoService(admin))
  try {
    const result = await engine.ingestLocation(trip_id, {
      lat, lng, accuracy, speed, heading,
      timestamp: new Date().toISOString(),
    })
    const status = result === 'not_found' ? 404 : result === 'not_in_progress' ? 409 : 200

    // Rider alerts (1 km away / arrived at school / dropped off). A failure here
    // must never cost the driver's location update, so it is only logged.
    let alerts = 0
    if (ALERT_RESULTS.has(result)) {
      try {
        alerts = await sendRiderAlerts(admin, trip_id, { lat, lng })
      } catch (err) {
        console.error('gps-ingest alerts:', err)
      }
    }
    return json(status, { result, alerts })
  } catch (err) {
    console.error('gps-ingest:', err)
    return json(500, { error: (err as Error).message })
  }
})
