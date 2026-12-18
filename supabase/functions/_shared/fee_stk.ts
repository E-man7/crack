// Start a school-fee M-PESA prompt for a learner (used by the WhatsApp bot and USSD).
// The result comes back through pay-callback exactly like an in-app payment.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { callbackBase, hasCredentials, loadConfig, normalizePhone, stkPush } from './daraja.ts'

export async function startFeeStk(admin: SupabaseClient, opts: { admNo: string; phone: string; amount: number }) {
  const phone = normalizePhone(opts.phone)
  if (!phone) return { ok: false, message: 'That phone number cannot receive M-PESA prompts.' }
  const amount = Math.round(Number(opts.amount))
  if (!Number.isInteger(amount) || amount < 10 || amount > 250000) return { ok: false, message: 'Enter an amount between 10 and 250,000.' }

  const { data: student } = await admin.from('students').select('adm_no, school_id').eq('adm_no', opts.admNo).maybeSingle()
  if (!student?.school_id) return { ok: false, message: 'Student not found.' }
  const cfg = await loadConfig(admin, student.school_id)
  if (!cfg?.enabled || !hasCredentials(cfg)) return { ok: false, message: 'The school has not turned on M-PESA payments yet. Use the school paybill.' }

  const since = new Date(Date.now() - 60_000).toISOString()
  const { count: live } = await admin.from('mpesa_requests').select('id', { count: 'exact', head: true })
    .eq('adm_no', opts.admNo).eq('status', 'pending').gte('created_at', since)
  if (live) return { ok: false, message: 'A payment prompt was just sent. Check your phone, or wait a minute.' }
  const { count: recent } = await admin.from('mpesa_requests').select('id', { count: 'exact', head: true })
    .eq('phone', phone).gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
  if ((recent ?? 0) >= 5) return { ok: false, message: 'Too many payment attempts. Try again in a few minutes.' }

  const { data: row, error } = await admin.from('mpesa_requests').insert({
    school_id: student.school_id, adm_no: opts.admNo, phone, amount, requested_by: null,
  }).select('id').single()
  if (error) throw new Error(error.message)
  try {
    const res = await stkPush(cfg, {
      phone, amount, accountRef: opts.admNo, description: 'School fees',
      callbackUrl: `${callbackBase()}/pay-callback?s=${cfg.school_id}&t=${cfg.callback_token}`,
    })
    await admin.from('mpesa_requests').update({
      checkout_request_id: res.CheckoutRequestID, merchant_request_id: res.MerchantRequestID,
    }).eq('id', row.id)
    return { ok: true, message: 'Check your phone and enter your M-PESA PIN.' }
  } catch (err) {
    await admin.from('mpesa_requests').update({
      status: 'failed', result_desc: err instanceof Error ? err.message : 'Request failed', completed_at: new Date().toISOString(),
    }).eq('id', row.id)
    return { ok: false, message: 'M-PESA did not accept the request. Try again later.' }
  }
}
