// Bursar / School Admin / Director: check the school's Daraja keys and
// register the paybill confirmation URLs.
//
// POST { action: 'test' }          -> signs in to Daraja with the saved keys
// POST { action: 'register_c2b' }  -> registers pay-c2b for the paybill / till

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import {
  CORS, DarajaError, callbackBase, getToken, hasCredentials, json, loadConfig,
  registerC2B, serviceClient, userClientFor,
} from '../_shared/daraja.ts'

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })

  const authHeader = req.headers.get('Authorization') ?? ''
  if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Sign in first' })
  const userClient = userClientFor(authHeader)
  const { data: { user } } = await userClient.auth.getUser()
  if (!user) return json(401, { error: 'Sign in first' })

  // mpesa_settings_status() is null unless the caller can manage fees.
  const { data: status } = await userClient.rpc('mpesa_settings_status')
  if (!status) return json(403, { error: 'Only the bursar, School Admin or Director can do this' })
  const { data: schoolId } = await userClient.rpc('current_school_id')
  if (!schoolId) return json(403, { error: 'Your account is not linked to a school' })

  let body: any
  try { body = await req.json() } catch { return json(400, { error: 'Body must be JSON' }) }

  const admin = serviceClient()
  const cfg = await loadConfig(admin, schoolId)
  if (!hasCredentials(cfg)) return json(409, { error: 'Save the shortcode, consumer key, consumer secret and passkey first.' })

  try {
    if (body?.action === 'test') {
      try {
        await getToken(cfg)
        await admin.from('school_mpesa_settings').update({
          last_test_at: new Date().toISOString(), last_test_ok: true,
          last_test_message: `Connected to M-PESA ${cfg.environment}`,
        }).eq('school_id', schoolId)
        return json(200, { ok: true, message: `Connected to M-PESA (${cfg.environment}).` })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        await admin.from('school_mpesa_settings').update({
          last_test_at: new Date().toISOString(), last_test_ok: false, last_test_message: msg,
        }).eq('school_id', schoolId)
        return json(200, { ok: false, message: msg })
      }
    }

    if (body?.action === 'register_c2b') {
      // Changing where payments are confirmed is a payment-details change.
      if (!status.can_edit) return json(403, { error: 'Only the School Director can change payment details' })
      const q = `s=${cfg.school_id}&t=${cfg.callback_token}`
      await registerC2B(cfg, `${callbackBase()}/pay-c2b?k=confirm&${q}`, `${callbackBase()}/pay-c2b?k=validate&${q}`)
      await admin.from('school_mpesa_settings')
        .update({ c2b_registered_at: new Date().toISOString() }).eq('school_id', schoolId)
      return json(200, { ok: true, message: 'Paybill payments will now be recorded automatically.' })
    }

    return json(400, { error: 'Unknown action' })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('pay-admin', msg, err instanceof DarajaError ? JSON.stringify(err.details) : '')
    return json(err instanceof DarajaError ? 502 : 500, { error: msg })
  }
})
