// Safaricom posts the STK push (PIN prompt) result here.
//   URL: /functions/v1/pay-callback?s=<school_id>&t=<school callback token>
// Deployed with verify_jwt = false (Safaricom sends no Supabase token).
//
// Trust: the per-school secret token in the URL must match, the request must
// belong to that school, and a success is double-checked with an STK query
// before money is posted. Always answers 200 "Accepted" so Safaricom doesn't retry.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import {
  hasCredentials, json, loadConfig, parseDarajaTime, safeEqual, serviceClient, stkQuery,
} from '../_shared/daraja.ts'

const ACCEPTED = { ResultCode: 0, ResultDesc: 'Accepted' }

serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, false)
  const url = new URL(req.url)
  const schoolId = url.searchParams.get('s') ?? ''
  const token = url.searchParams.get('t') ?? ''

  let body: any
  try { body = await req.json() } catch { return json(200, ACCEPTED, false) }
  const cb = body?.Body?.stkCallback
  if (!cb?.CheckoutRequestID) return json(200, ACCEPTED, false)

  try {
    const admin = serviceClient()
    const cfg = await loadConfig(admin, schoolId).catch(() => null)
    if (!cfg || !safeEqual(token, cfg.callback_token)) {
      console.warn('pay-callback: bad token for school', schoolId)
      return json(200, ACCEPTED, false)
    }

    const { data: request } = await admin
      .from('mpesa_requests').select('id, school_id, amount, status')
      .eq('checkout_request_id', cb.CheckoutRequestID).maybeSingle()
    if (!request || request.school_id !== schoolId) {
      console.warn('pay-callback: unknown checkout', cb.CheckoutRequestID)
      return json(200, ACCEPTED, false)
    }

    const resultCode = String(cb.ResultCode)
    const meta: Record<string, unknown> = {}
    for (const item of cb.CallbackMetadata?.Item ?? []) meta[item.Name] = item.Value

    if (resultCode === '0') {
      // Confirm with Safaricom before posting money.
      if (hasCredentials(cfg)) {
        const q = await stkQuery(cfg, cb.CheckoutRequestID).catch(() => null)
        if (q?.state === 'done' && q.resultCode !== '0') {
          console.warn('pay-callback: success not confirmed by query', cb.CheckoutRequestID, q.resultCode)
          return json(200, ACCEPTED, false)
        }
      }
      const paidAmount = Number(meta.Amount)
      if (Number.isFinite(paidAmount) && Math.round(paidAmount) !== Number(request.amount)) {
        console.warn('pay-callback: amount mismatch', paidAmount, request.amount)
      }
    }

    const { error } = await admin.rpc('complete_stk_request', {
      p_checkout_request_id: cb.CheckoutRequestID,
      p_result_code: resultCode,
      p_result_desc: String(cb.ResultDesc ?? ''),
      p_receipt: meta.MpesaReceiptNumber ? String(meta.MpesaReceiptNumber) : null,
      // An STK push can only charge the amount we asked for.
      p_amount: Number(request.amount),
      p_phone: meta.PhoneNumber ? String(meta.PhoneNumber) : null,
      p_paid_at: parseDarajaTime(meta.TransactionDate),
      p_raw: body,
    })
    if (error) console.error('pay-callback: complete_stk_request', error.message)
  } catch (err) {
    console.error('pay-callback', err instanceof Error ? err.message : err)
  }
  return json(200, ACCEPTED, false)
})
