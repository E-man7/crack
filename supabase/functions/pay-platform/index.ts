// A school's Director pays a School360 invoice by M-PESA (to the School360 paybill, not the school's).
//
// POST { invoice_id, phone }  (signed in)   -> { id, message }
// POST { action: 'check', id } (signed in)  -> { status, result_desc }
// POST ?cb=1&t=<PLATFORM_CALLBACK_TOKEN>    <- Safaricom result
//
// Deployed with verify_jwt = false (the callback has no Supabase token); the
// other actions check the user's token themselves.
//
// Secrets: PLATFORM_MPESA_ENV (sandbox | production), PLATFORM_MPESA_SHORTCODE,
//   PLATFORM_MPESA_CONSUMER_KEY, PLATFORM_MPESA_CONSUMER_SECRET, PLATFORM_MPESA_PASSKEY,
//   PLATFORM_CALLBACK_TOKEN (any long random text).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import {
  CORS, DarajaError, type MpesaConfig, callbackBase, hasCredentials, json, safeEqual, serviceClient, stkPush, stkQuery, userClientFor,
} from '../_shared/daraja.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function platformConfig(): MpesaConfig {
  return {
    school_id: 'platform',
    environment: Deno.env.get('PLATFORM_MPESA_ENV') === 'production' ? 'production' : 'sandbox',
    transaction_type: 'paybill',
    shortcode: Deno.env.get('PLATFORM_MPESA_SHORTCODE') ?? '',
    till_number: null,
    callback_token: Deno.env.get('PLATFORM_CALLBACK_TOKEN') ?? '',
    enabled: true,
    consumer_key: Deno.env.get('PLATFORM_MPESA_CONSUMER_KEY') ?? null,
    consumer_secret: Deno.env.get('PLATFORM_MPESA_CONSUMER_SECRET') ?? null,
    passkey: Deno.env.get('PLATFORM_MPESA_PASSKEY') ?? null,
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })
  const url = new URL(req.url)
  const admin = serviceClient()
  const cfg = platformConfig()

  if (url.searchParams.get('cb') === '1') return await callback(req, url, cfg, admin)

  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Sign in first' })
  const userClient = userClientFor(authHeader)
  const { data: { user } } = await userClient.auth.getUser()
  if (!user) return json(401, { error: 'Sign in first' })
  let body: any
  try { body = await req.json() } catch { return json(400, { error: 'Body must be JSON' }) }

  try {
    if (body?.action === 'check') {
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) return json(400, { error: 'Bad id' })
      const { data: row } = await admin.from('subscription_payments')
        .select('id, status, result_desc, checkout_request_id, created_at, created_by').eq('id', body.id).maybeSingle()
      if (!row || row.created_by !== user.id) return json(404, { error: 'Not found' })
      const age = Date.now() - new Date(row.created_at).getTime()
      if (row.status === 'pending' && row.checkout_request_id && age > 20_000 && hasCredentials(cfg)) {
        const q = await stkQuery(cfg, row.checkout_request_id).catch(() => null)
        if (q?.state === 'done' && q.resultCode !== '0') {
          await admin.rpc('sub_complete_payment', { p_checkout: row.checkout_request_id, p_result_code: q.resultCode, p_result_desc: q.resultDesc })
          return json(200, { status: 'failed', result_desc: q.resultDesc })
        }
      }
      if (row.status === 'pending' && age > 5 * 60_000 && row.checkout_request_id) {
        await admin.rpc('sub_complete_payment', { p_checkout: row.checkout_request_id, p_result_code: '1037', p_result_desc: 'No response from M-PESA' })
        return json(200, { status: 'failed', result_desc: 'No response from M-PESA' })
      }
      return json(200, { status: row.status, result_desc: row.result_desc })
    }

    if (!hasCredentials(cfg) || !cfg.callback_token) {
      return json(409, { error: 'Online payment to School360 is not set up yet. Use the paybill shown on the invoice.' })
    }
    // Permission + invoice checks happen in the database, as the signed-in user.
    const { data: start, error } = await userClient.rpc('sub_start_payment', { p_invoice: body?.invoice_id, p_phone: body?.phone })
    if (error) return json(400, { error: error.message })
    try {
      const res = await stkPush(cfg, {
        phone: start.phone, amount: Number(start.amount), accountRef: String(start.account), description: 'School360',
        callbackUrl: `${callbackBase()}/pay-platform?cb=1&t=${encodeURIComponent(cfg.callback_token)}`,
      })
      await admin.from('subscription_payments').update({ checkout_request_id: res.CheckoutRequestID }).eq('id', start.id)
      return json(200, { id: start.id, message: res.CustomerMessage || 'Check your phone and enter your M-PESA PIN.' })
    } catch (err) {
      await admin.from('subscription_payments').update({
        status: 'failed', result_desc: err instanceof Error ? err.message : 'Request failed', completed_at: new Date().toISOString(),
      }).eq('id', start.id)
      throw err
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('pay-platform', msg, err instanceof DarajaError ? JSON.stringify(err.details) : '')
    return json(err instanceof DarajaError ? 502 : 500, { error: msg })
  }
})

async function callback(req: Request, url: URL, cfg: MpesaConfig, admin: any) {
  const ACCEPTED = { ResultCode: 0, ResultDesc: 'Accepted' }
  if (!cfg.callback_token || !safeEqual(url.searchParams.get('t') ?? '', cfg.callback_token)) return json(200, ACCEPTED, false)
  let body: any
  try { body = await req.json() } catch { return json(200, ACCEPTED, false) }
  const cb = body?.Body?.stkCallback
  if (!cb?.CheckoutRequestID) return json(200, ACCEPTED, false)
  const code = String(cb.ResultCode)
  const meta: Record<string, unknown> = {}
  for (const item of cb.CallbackMetadata?.Item ?? []) meta[item.Name] = item.Value
  if (code === '0' && hasCredentials(cfg)) {
    const q = await stkQuery(cfg, cb.CheckoutRequestID).catch(() => null)
    if (q?.state === 'done' && q.resultCode !== '0') return json(200, ACCEPTED, false)
  }
  const { error } = await admin.rpc('sub_complete_payment', {
    p_checkout: cb.CheckoutRequestID, p_result_code: code, p_result_desc: String(cb.ResultDesc ?? ''),
    p_receipt: meta.MpesaReceiptNumber ? String(meta.MpesaReceiptNumber) : null,
  })
  if (error) console.error('pay-platform: complete', error.message)
  return json(200, ACCEPTED, false)
}
