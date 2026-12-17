// Sends queued SMS (receipts, invoices, fee reminders, attendance alerts, bulk messages, results, boarding) through Africa's Talking.
//
// POST (any staff member, signed in) -> sends their own school's queued messages.
// POST with the service-role key   -> sends every school's queue (cron).
//
// Secrets (Edge Functions → Secrets):
//   AT_USERNAME   Africa's Talking username ("sandbox" for testing)
//   AT_API_KEY    API key
//   AT_SENDER_ID  optional registered sender ID (e.g. SCHOOL360)
// Without them the queue just waits and the app says SMS isn't set up.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { CORS, json, serviceClient, userClientFor } from '../_shared/daraja.ts'

const BATCH = 200

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })

  const authHeader = req.headers.get('Authorization') ?? ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const admin = serviceClient()
  let schoolId: string | null = null

  if (authHeader !== `Bearer ${serviceKey}`) {
    if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Sign in first' })
    const userClient = userClientFor(authHeader)
    // Any staff member can flush their own school's queue (attendance alerts,
    // bulk messages, results, boarding). Messages are only ever queued by
    // database functions that check permissions, so this just delivers them.
    const { data: sid } = await userClient.rpc('_staff_school')
    if (!sid) return json(403, { error: 'Only school staff can send SMS' })
    schoolId = sid as string
  }

  const username = Deno.env.get('AT_USERNAME')
  const apiKey = Deno.env.get('AT_API_KEY')
  let q = admin.from('sms_outbox').select('id, phone, message').eq('status', 'queued').order('created_at').limit(BATCH)
  if (schoolId) q = q.eq('school_id', schoolId)
  const { data: rows, error } = await q
  if (error) return json(500, { error: error.message })
  if (!username || !apiKey) {
    return json(200, { configured: false, queued: rows?.length ?? 0, message: 'SMS provider not set up yet. Messages stay queued.' })
  }

  const base = username === 'sandbox'
    ? 'https://api.sandbox.africastalking.com/version1/messaging'
    : 'https://api.africastalking.com/version1/messaging'
  const sender = Deno.env.get('AT_SENDER_ID')
  let sent = 0
  let failed = 0

  for (const row of rows ?? []) {
    const form = new URLSearchParams({ username, to: `+${row.phone}`, message: row.message })
    if (sender) form.set('from', sender)
    try {
      const res = await fetch(base, {
        method: 'POST',
        headers: { apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      })
      const body = await res.json().catch(() => ({}))
      const r = body?.SMSMessageData?.Recipients?.[0]
      const ok = res.ok && r && (r.statusCode === 100 || r.statusCode === 101 || r.statusCode === 102)
      await admin.from('sms_outbox').update(ok
        ? { status: 'sent', sent_at: new Date().toISOString(), provider_ref: r.messageId ?? null, error: null }
        : { status: 'failed', error: r?.status || body?.SMSMessageData?.Message || `HTTP ${res.status}` }).eq('id', row.id)
      ok ? sent++ : failed++
    } catch (err) {
      await admin.from('sms_outbox').update({ status: 'failed', error: err instanceof Error ? err.message : String(err) }).eq('id', row.id)
      failed++
    }
  }
  return json(200, { configured: true, sent, failed, remaining: Math.max(0, (rows?.length ?? 0) - sent - failed) })
})
