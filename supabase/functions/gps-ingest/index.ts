import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { TripStateEngine } from '../_shared/TripStateEngine.ts'
import { TripRepo } from '../_shared/TripRepo.ts'
import { GeoService } from '../_shared/GeoService.ts'
import { EventBus } from '../_shared/EventBus.ts'

serve(async (req) => {
  const { trip_id, lat, lng, accuracy, speed, heading } = await req.json()

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  const engine = new TripStateEngine(
    new TripRepo(supabase),
    new GeoService(supabase),
    new EventBus(supabase)
  )

  await engine.ingestLocation(trip_id, {
    lat, lng, accuracy, speed, heading,
    timestamp: new Date().toISOString(),
  })

  return new Response('ok', { status: 200 })
})