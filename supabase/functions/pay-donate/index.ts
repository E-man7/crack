// Public "Give" page: anyone (no sign-in) gives to a school campaign by M-PESA.
// The money goes to the school's own paybill / till, using its M-PESA settings.
//
// POST { code, name, phone, amount, anonymous, message } -> { id, message }
// POST { action: 'status', id }                          -> { status, result_desc }
// POST ?cb=1&s=<school>&t=<school callback token>         <- Safaricom result
// Deployed with verify_jwt = false (public page + Safaricom callback).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import {
  CORS, DarajaError, callbackBase, hasCredentials, json, loadConfig, safeEqual, serviceClient, stkPush, stkQuery,
} from '../_shared/daraja.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })
  const url = new URL(req.url)
  const admin = serviceClient()
  if (url.searchParams.get('cb') === '1') return await callback(req, url, admin)

  let body: any
  try { body = await req.json() } catch { return json(400, { error: 'Body must be JSON' }) }

  try {
    if (body?.action === 'status') {
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) return json(400, { error: 'Bad id' })
      const { data: d } = await admin.from('donations')
        .select('id, school_id, status, result_desc, checkout_request_id, created_at').eq('id', body.id).maybeSingle()
      if (!d) return json(404, { error: 'Not found' })
      const age = Date.now() - new Date(d.created_at).getTime()
      if (d.status === 'pending' && d.checkout_request_id && age > 20_000) {
        const cfg = await loadConfig(admin, d.school_id)
        if (hasCredentials(cfg)) {
          const q = await stkQuery(cfg, d.checkout_request_id).catch(() => null)
          if (q?.state === 'done' && q.resultCode !== '0') {
            await admin.rpc('donation_complete', { p_checkout: d.checkout_request_id, p_result_code: q.resultCode, p_result_desc: q.resultDesc })
            return json(200, { status: 'failed', result_desc: q.resultDesc })
          }
        }
      }
      if (d.status === 'pending' && age > 5 * 60_000 && d.checkout_request_id) {
        await admin.rpc('donation_complete', { p_checkout: d.checkout_request_id, p_result_code: '1037', p_result_desc: 'No response from M-PESA' })
        return json(200, { status: 'failed', result_desc: 'No response from M-PESA' })
      }
      return json(200, { status: d.status, result_desc: d.result_desc })
    }

    const { data: start, error } = await admin.rpc('donation_start', {
      p_code: String(body?.code ?? ''), p_name: body?.name ?? null, p_phone: String(body?.phone ?? ''),
      p_amount: Number.isInteger(Number(body?.amount)) ? Number(body.amount) : null,
      p_anonymous: !!body?.anonymous, p_message: body?.message ?? null,
    })
    if (error) return json(400, { error: error.message })
    const cfg = await loadConfig(admin, start.school_id)
    if (!cfg?.enabled || !hasCredentials(cfg)) {
      await admin.from('donations').update({ status: 'failed', result_desc: 'M-PESA not set up' }).eq('id', start.id)
      return json(409, { error: 'This school takes gifts through its paybill only. Use the paybill details on the page.' })
    }
    try {
      const res = await stkPush(cfg, {
        phone: start.phone, amount: Number(start.amount), accountRef: String(start.code), description: 'Donation',
        callbackUrl: `${callbackBase()}/pay-donate?cb=1&s=${cfg.school_id}&t=${cfg.callback_token}`,
      })
      await admin.rpc('donation_set_checkout', { p_id: start.id, p_checkout: res.CheckoutRequestID })
      return json(200, { id: start.id, message: res.CustomerMessage || 'Check your phone and enter your M-PESA PIN.' })
    } catch (err) {
      await admin.from('donations').update({ status: 'failed', result_desc: err instanceof Error ? err.message : 'Request failed' }).eq('id', start.id)
      throw err
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('pay-donate', msg, err instanceof DarajaError ? JSON.stringify(err.details) : '')
    return json(err instanceof DarajaError ? 502 : 500, { error: err instanceof DarajaError ? 'M-PESA did not accept the request. Try again.' : 'Something went wrong' })
  }
})

async function callback(req: Request, url: URL, admin: any) {
  const ACCEPTED = { ResultCode: 0, ResultDesc: 'Accepted' }
  const schoolId = url.searchParams.get('s') ?? ''
  let body: any
  try { body = await req.json() } catch { return json(200, ACCEPTED, false) }
  const cb = body?.Body?.stkCallback
  if (!cb?.CheckoutRequestID) return json(200, ACCEPTED, false)
  try {
    const cfg = await loadConfig(admin, schoolId).catch(() => null)
    if (!cfg || !safeEqual(url.searchParams.get('t') ?? '', cfg.callback_token)) return json(200, ACCEPTED, false)
    const { data: d } = await admin.from('donations').select('id, school_id').eq('checkout_request_id', cb.CheckoutRequestID).maybeSingle()
    // The paying school may be the group's head office (shared paybill).
    if (!d) return json(200, ACCEPTED, false)
    const code = String(cb.ResultCode)
    const meta: Record<string, unknown> = {}
    for (const item of cb.CallbackMetadata?.Item ?? []) meta[item.Name] = item.Value
    if (code === '0' && hasCredentials(cfg)) {
      const q = await stkQuery(cfg, cb.CheckoutRequestID).catch(() => null)
      if (q?.state === 'done' && q.resultCode !== '0') return json(200, ACCEPTED, false)
    }
    const { error } = await admin.rpc('donation_complete', {
      p_checkout: cb.CheckoutRequestID, p_result_code: code, p_result_desc: String(cb.ResultDesc ?? ''),
      p_receipt: meta.MpesaReceiptNumber ? String(meta.MpesaReceiptNumber) : null,
    })
    if (error) console.error('pay-donate: complete', error.message)
  } catch (err) {
    console.error('pay-donate: callback', err instanceof Error ? err.message : err)
  }
  return json(200, ACCEPTED, false)
}
