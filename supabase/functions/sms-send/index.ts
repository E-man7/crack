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
//
// WhatsApp: rows with channel = 'whatsapp' (schools that chose WhatsApp in Messages
// settings) go out as the approved WA_TEMPLATE when WA_TOKEN / WA_PHONE_NUMBER_ID are
// set; if that fails (or WhatsApp isn't set up) they go by SMS when sms_fallback is on.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { CORS, json, serviceClient, userClientFor } from '../_shared/daraja.ts'
import { waConfigured, waTemplate } from '../_shared/whatsapp.ts'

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
  const load = (cols: string) => {
    let q = admin.from('sms_outbox').select(cols).eq('status', 'queued').order('created_at').limit(BATCH)
    if (schoolId) q = q.eq('school_id', schoolId)
    return q
  }
  // Before migration 0012 the channel columns don't exist: plain SMS as before.
  let { data: rows, error } = await load('id, phone, message, channel, sms_fallback') as { data: any[] | null; error: any }
  if (error && /channel|sms_fallback/.test(error.message)) ({ data: rows, error } = await load('id, phone, message') as { data: any[] | null; error: any })
  if (error) return json(500, { error: error.message })
  const wa = waConfigured()
  let waSent = 0
  const smsRows: any[] = []
  for (const row of rows ?? []) {
    if (row.channel !== 'whatsapp') { smsRows.push(row); continue }
    if (wa) {
      const r = await waTemplate(row.phone, row.message).catch((e) => ({ ok: false as const, error: String(e) }))
      if (r.ok) {
        await admin.from('sms_outbox').update({ status: 'sent', sent_at: new Date().toISOString(), provider_ref: `wa:${r.id}`, error: null }).eq('id', row.id)
        waSent++
        continue
      }
      if (!row.sms_fallback) {
        await admin.from('sms_outbox').update({ status: 'failed', error: `WhatsApp: ${r.error}` }).eq('id', row.id)
        continue
      }
      await admin.from('sms_outbox').update({ channel: 'sms', error: `WhatsApp: ${r.error}` }).eq('id', row.id)
    }
    // WhatsApp not set up on the platform yet: send by SMS so nothing waits forever.
    smsRows.push(row)
  }
  if (!username || !apiKey) {
    return json(200, { configured: false, whatsapp_sent: waSent, queued: smsRows.length, message: 'SMS provider not set up yet. Messages stay queued.' })
  }

  const base = username === 'sandbox'
    ? 'https://api.sandbox.africastalking.com/version1/messaging'
    : 'https://api.africastalking.com/version1/messaging'
  const sender = Deno.env.get('AT_SENDER_ID')
  let sent = 0
  let failed = 0

  for (const row of smsRows) {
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
  return json(200, { configured: true, sent: sent + waSent, whatsapp_sent: waSent, failed, remaining: Math.max(0, smsRows.length - sent - failed) })
})
