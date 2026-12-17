// Paybill / till payments made outside the app (parent pays from the M-PESA
// menu with the admission number as the account number).
//   Validation:   /functions/v1/pay-c2b?k=validate&s=<school_id>&t=<token>
//   Confirmation: /functions/v1/pay-c2b?k=confirm&s=<school_id>&t=<token>
// Registered from the admin app (pay-admin, action register_c2b).
// Deployed with verify_jwt = false.
//
// Every payment is accepted. Ones whose account number matches no student wait
// in the bursar's "Unmatched M-PESA payments" list.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { json, loadConfig, parseDarajaTime, safeEqual, serviceClient } from '../_shared/daraja.ts'

const OK = { ResultCode: '0', ResultDesc: 'Accepted' }

serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' }, false)
  const url = new URL(req.url)
  const kind = url.searchParams.get('k')
  const schoolId = url.searchParams.get('s') ?? ''
  const token = url.searchParams.get('t') ?? ''

  let body: any
  try { body = await req.json() } catch { return json(200, OK, false) }
  if (kind === 'validate') return json(200, OK, false)

  try {
    const admin = serviceClient()
    const cfg = await loadConfig(admin, schoolId).catch(() => null)
    if (!cfg || !safeEqual(token, cfg.callback_token)) {
      console.warn('pay-c2b: bad token for school', schoolId)
      return json(200, OK, false)
    }
    const shortcode = String(body?.BusinessShortCode ?? '')
    if (shortcode && shortcode !== cfg.shortcode && shortcode !== cfg.till_number) {
      console.warn('pay-c2b: shortcode mismatch', shortcode)
      return json(200, OK, false)
    }

    const name = [body?.FirstName, body?.MiddleName, body?.LastName].filter(Boolean).join(' ') || null
    const { data, error } = await admin.rpc('record_c2b_transaction', {
      p_school: schoolId,
      p_trans_id: String(body?.TransID ?? ''),
      p_amount: Number(body?.TransAmount),
      p_bill_ref: body?.BillRefNumber ? String(body.BillRefNumber) : null,
      p_msisdn: body?.MSISDN ? String(body.MSISDN) : null,
      p_name: name,
      p_trans_time: parseDarajaTime(body?.TransTime),
      p_raw: body,
    })
    if (error) console.error('pay-c2b: record_c2b_transaction', error.message)
    else console.log('pay-c2b', JSON.stringify(data))
  } catch (err) {
    console.error('pay-c2b', err instanceof Error ? err.message : err)
  }
  return json(200, OK, false)
})
