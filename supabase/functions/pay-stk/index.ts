// Parent / student taps "Pay with M-PESA": send the PIN prompt to a phone.
//
// POST { adm_no, phone, amount }  -> { id, message }
// POST { action: 'check', id }    -> { status, receipt_no, mpesa_receipt, result_desc }
//
// The result arrives at pay-callback. 'check' asks Safaricom directly when the
// callback is late, so a cancelled / timed-out prompt doesn't spin forever.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import {
  CORS, DarajaError, callbackBase, hasCredentials, json, loadConfig, normalizePhone,
  serviceClient, stkPush, stkQuery, userClientFor,
} from '../_shared/daraja.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })

  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Sign in first' })
  const userClient = userClientFor(authHeader)
  const { data: { user } } = await userClient.auth.getUser()
  if (!user) return json(401, { error: 'Sign in first' })

  let body: any
  try { body = await req.json() } catch { return json(400, { error: 'Body must be JSON' }) }
  const admin = serviceClient()

  try {
    if (body?.action === 'check') return await check(body.id, user.id, userClient, admin)
    return await push(body, user.id, userClient, admin)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('pay-stk', msg, err instanceof DarajaError ? JSON.stringify(err.details) : '')
    return json(err instanceof DarajaError ? 502 : 500, { error: msg })
  }
})

async function push(body: any, userId: string, userClient: any, admin: any) {
  const admNo = String(body?.adm_no ?? '').trim()
  const phone = normalizePhone(body?.phone)
  const amount = Number(body?.amount)
  if (!admNo) return json(400, { error: 'Missing admission number' })
  if (!phone) return json(400, { error: 'Enter a Safaricom number like 0712 345 678' })
  if (!Number.isInteger(amount) || amount < 1 || amount > 250000) {
    return json(400, { error: 'Enter a whole amount between KES 1 and KES 250,000' })
  }

  // Can this caller see the student? (RLS decides: the parent's own child, or staff.)
  const { data: student } = await userClient
    .from('students').select('adm_no, school_id').eq('adm_no', admNo).maybeSingle()
  if (!student?.school_id) return json(403, { error: 'Student not found' })

  const cfg = await loadConfig(admin, student.school_id)
  if (!cfg?.enabled || !hasCredentials(cfg)) {
    return json(409, { error: 'Your school has not turned on M-PESA payments in the app yet.' })
  }

  const { count: feeRows } = await admin
    .from('fees').select('id', { count: 'exact', head: true }).eq('adm_no', admNo)
  if (!feeRows) return json(409, { error: 'The school has not added fees for this student yet.' })

  // Rate limits: one live prompt per student, a handful per user.
  const since = new Date(Date.now() - 60_000).toISOString()
  const { count: live } = await admin
    .from('mpesa_requests').select('id', { count: 'exact', head: true })
    .eq('adm_no', admNo).eq('status', 'pending').gte('created_at', since)
  if (live) return json(429, { error: 'A payment prompt was just sent. Check your phone, or wait a minute.' })
  const { count: recent } = await admin
    .from('mpesa_requests').select('id', { count: 'exact', head: true })
    .eq('requested_by', userId).gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
  if ((recent ?? 0) >= 6) return json(429, { error: 'Too many payment attempts. Try again in a few minutes.' })

  const { data: reqRow, error: insErr } = await admin.from('mpesa_requests').insert({
    school_id: student.school_id, adm_no: admNo, phone, amount, requested_by: userId,
  }).select('id').single()
  if (insErr) throw new Error(insErr.message)

  const callbackUrl = `${callbackBase()}/pay-callback?s=${cfg.school_id}&t=${cfg.callback_token}`
  try {
    const res = await stkPush(cfg, {
      phone, amount, accountRef: admNo, description: 'School fees', callbackUrl,
    })
    await admin.from('mpesa_requests').update({
      checkout_request_id: res.CheckoutRequestID, merchant_request_id: res.MerchantRequestID,
    }).eq('id', reqRow.id)
    return json(200, { id: reqRow.id, message: res.CustomerMessage || 'Check your phone and enter your M-PESA PIN.' })
  } catch (err) {
    await admin.from('mpesa_requests').update({
      status: 'failed', result_desc: err instanceof Error ? err.message : 'Request failed', completed_at: new Date().toISOString(),
    }).eq('id', reqRow.id)
    throw err
  }
}

async function check(id: unknown, userId: string, userClient: any, admin: any) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return json(400, { error: 'Bad id' })
  // RLS: the requester (or someone who can see the student) only.
  const { data: row } = await userClient
    .from('mpesa_requests')
    .select('id, school_id, status, checkout_request_id, result_desc, mpesa_receipt, receipt_no, created_at, last_query_at')
    .eq('id', id).maybeSingle()
  if (!row) return json(404, { error: 'Not found' })

  const age = Date.now() - new Date(row.created_at).getTime()
  const lastQuery = row.last_query_at ? Date.now() - new Date(row.last_query_at).getTime() : Infinity
  if (row.status === 'pending' && row.checkout_request_id && age > 20_000 && lastQuery > 10_000) {
    await admin.from('mpesa_requests').update({ last_query_at: new Date().toISOString() }).eq('id', row.id)
    const cfg = await loadConfig(admin, row.school_id)
    if (hasCredentials(cfg)) {
      const q = await stkQuery(cfg, row.checkout_request_id)
      // Success still waits for the callback: only it carries the M-PESA code.
      if (q.state === 'done' && q.resultCode !== '0') {
        await admin.rpc('complete_stk_request', {
          p_checkout_request_id: row.checkout_request_id, p_result_code: q.resultCode, p_result_desc: q.resultDesc,
        })
        return json(200, {
          status: q.resultCode === '1032' ? 'cancelled' : q.resultCode === '1037' ? 'timeout' : 'failed',
          result_desc: q.resultDesc,
        })
      }
      if (q.state === 'done' && q.resultCode === '0') {
        return json(200, { status: 'pending', confirming: true })
      }
    }
  }
  // Prompt older than 5 minutes with no answer: give up on it.
  if (row.status === 'pending' && age > 5 * 60_000) {
    if (row.checkout_request_id) {
      await admin.rpc('complete_stk_request', {
        p_checkout_request_id: row.checkout_request_id, p_result_code: '1037', p_result_desc: 'No response from M-PESA',
      })
    }
    return json(200, { status: 'timeout', result_desc: 'No response from M-PESA' })
  }
  return json(200, {
    status: row.status, result_desc: row.result_desc, mpesa_receipt: row.mpesa_receipt, receipt_no: row.receipt_no,
  })
}
