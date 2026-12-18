// WhatsApp webhook: parents message the School360 number and the bot answers
// (BALANCE, PAY 5000, RESULTS, ATTENDANCE, HOMEWORK, MEETING, STOP / START).
//
//   Callback URL in Meta: https://<project>.supabase.co/functions/v1/whatsapp
//   Verify token:         the WA_VERIFY_TOKEN secret
//   Subscribe to:         messages
// Deployed with verify_jwt = false (Meta sends no Supabase token); every POST is
// checked against the WA_APP_SECRET signature instead.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { json, serviceClient } from '../_shared/daraja.ts'
import { startFeeStk } from '../_shared/fee_stk.ts'
import { validSignature, waConfigured, waText } from '../_shared/whatsapp.ts'

serve(async (req) => {
  const url = new URL(req.url)
  if (req.method === 'GET') {
    const ok = url.searchParams.get('hub.mode') === 'subscribe' &&
      !!Deno.env.get('WA_VERIFY_TOKEN') && url.searchParams.get('hub.verify_token') === Deno.env.get('WA_VERIFY_TOKEN')
    return ok ? new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200 }) : new Response('Forbidden', { status: 403 })
  }
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, false)

  const raw = await req.text()
  if (!(await validSignature(raw, req.headers.get('x-hub-signature-256')))) {
    console.warn('whatsapp: bad signature')
    return new Response('Forbidden', { status: 403 })
  }
  let body: any
  try { body = JSON.parse(raw) } catch { return json(200, { ok: true }, false) }
  if (!waConfigured()) return json(200, { ok: true }, false)

  const admin = serviceClient()
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      for (const msg of change?.value?.messages ?? []) {
        try {
          const from = String(msg.from ?? '')
          const text = msg.type === 'text' ? String(msg.text?.body ?? '')
            : msg.type === 'button' ? String(msg.button?.text ?? '')
            : msg.type === 'interactive' ? String(msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? '')
            : ''
          if (!from) continue
          const { data, error } = await admin.rpc('parent_bot', { p_phone: from, p_text: text || 'HELP', p_channel: 'whatsapp' })
          if (error) { console.error('whatsapp: parent_bot', error.message); continue }
          const reply = data?.reply as string | null
          if (data?.pay) {
            const r = await startFeeStk(admin, { admNo: data.pay.adm_no, phone: data.pay.phone, amount: data.pay.amount })
            await waText(from, r.ok ? reply ?? r.message : r.message)
          } else if (reply) {
            const sent = await waText(from, reply)
            if (!sent.ok) console.error('whatsapp: send', sent.error)
          }
        } catch (err) {
          console.error('whatsapp', err instanceof Error ? err.message : err)
        }
      }
    }
  }
  return json(200, { ok: true }, false)
})
