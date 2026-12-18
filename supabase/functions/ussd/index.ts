// USSD menu for parents on any phone (Africa's Talking).
//
//   Callback URL in Africa's Talking → USSD → your service code:
//     https://<project>.supabase.co/functions/v1/ussd?k=<USSD_SECRET>
// Deployed with verify_jwt = false. The USSD_SECRET secret in the URL keeps
// strangers from calling it.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { safeEqual, serviceClient } from '../_shared/daraja.ts'
import { startFeeStk } from '../_shared/fee_stk.ts'

const reply = (text: string) => new Response(text, { status: 200, headers: { 'Content-Type': 'text/plain' } })

serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const secret = Deno.env.get('USSD_SECRET') ?? ''
  const key = new URL(req.url).searchParams.get('k') ?? ''
  if (!secret || !safeEqual(key, secret)) return new Response('Forbidden', { status: 403 })

  let form: URLSearchParams
  try { form = new URLSearchParams(await req.text()) } catch { return reply('END Something went wrong.') }
  const phone = form.get('phoneNumber') ?? ''
  const text = form.get('text') ?? ''

  try {
    const admin = serviceClient()
    const { data, error } = await admin.rpc('ussd_menu', { p_phone: phone, p_text: text })
    if (error) { console.error('ussd', error.message); return reply('END Service busy. Try again shortly.') }
    if (data?.pay) {
      // Answer the USSD screen at once; the M-PESA prompt follows a few seconds later.
      const job = startFeeStk(admin, { admNo: data.pay.adm_no, phone: data.pay.phone, amount: data.pay.amount })
        .then((r) => { if (!r.ok) console.warn('ussd: stk', r.message) })
        .catch((err) => console.error('ussd: stk', err instanceof Error ? err.message : err))
      // deno-lint-ignore no-explicit-any
      const rt = (globalThis as any).EdgeRuntime
      if (rt?.waitUntil) rt.waitUntil(job)
      else await job
    }
    return reply(String(data?.reply ?? 'END Something went wrong.'))
  } catch (err) {
    console.error('ussd', err instanceof Error ? err.message : err)
    return reply('END Service busy. Try again shortly.')
  }
})
