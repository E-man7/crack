// Safaricom Daraja (M-PESA) client shared by the pay-* functions.
//
// Each school brings its own Daraja app: credentials come from
// public._mpesa_config(school) (Vault-decrypted, service role only).
//
// Function names and callback URLs deliberately avoid the words "mpesa" /
// "safaricom": Daraja rejects callback URLs that contain them.

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

export type MpesaConfig = {
  school_id: string
  environment: 'sandbox' | 'production'
  transaction_type: 'paybill' | 'till'
  shortcode: string
  till_number: string | null
  callback_token: string
  enabled: boolean
  consumer_key: string | null
  consumer_secret: string | null
  passkey: string | null
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
}

export const json = (status: number, body: unknown, cors = true) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...(cors ? CORS : {}), 'Content-Type': 'application/json' },
  })

export const serviceClient = (): SupabaseClient =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

export const userClientFor = (authHeader: string): SupabaseClient =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  })

export const baseUrl = (env: string) =>
  env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke'

export async function loadConfig(admin: SupabaseClient, schoolId: string): Promise<MpesaConfig | null> {
  const { data, error } = await admin.rpc('_mpesa_config', { p_school: schoolId })
  if (error) throw new Error(error.message)
  return (data as MpesaConfig) ?? null
}

export function hasCredentials(cfg: MpesaConfig | null): cfg is MpesaConfig {
  return !!(cfg && cfg.shortcode && cfg.consumer_key && cfg.consumer_secret && cfg.passkey)
}

// Constant-time-ish comparison for the callback token.
export function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// ── OAuth token (cached per isolate, ~1h validity) ─────────────────────────────
const tokenCache = new Map<string, { token: string; expires: number }>()

export async function getToken(cfg: MpesaConfig): Promise<string> {
  const key = `${cfg.environment}:${cfg.consumer_key}`
  const hit = tokenCache.get(key)
  if (hit && hit.expires > Date.now()) return hit.token

  const basic = btoa(`${cfg.consumer_key}:${cfg.consumer_secret}`)
  const res = await fetch(`${baseUrl(cfg.environment)}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${basic}` },
  })
  const text = await res.text()
  let body: any = {}
  try { body = JSON.parse(text) } catch { /* Daraja sometimes returns an empty body on 400 */ }
  if (!res.ok || !body.access_token) {
    throw new DarajaError(
      res.status === 400 || res.status === 401
        ? 'M-PESA rejected the consumer key / secret. Check them and the environment (sandbox or production).'
        : `M-PESA sign-in failed (${res.status})`,
      body,
    )
  }
  const ttl = Math.max(60, Number(body.expires_in) || 3599) - 60
  tokenCache.set(key, { token: body.access_token, expires: Date.now() + ttl * 1000 })
  return body.access_token
}

export class DarajaError extends Error {
  details: unknown
  constructor(message: string, details?: unknown) {
    super(message)
    this.details = details
  }
}

async function call(cfg: MpesaConfig, path: string, payload: unknown) {
  const token = await getToken(cfg)
  const res = await fetch(`${baseUrl(cfg.environment)}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const text = await res.text()
  let body: any = {}
  try { body = JSON.parse(text) } catch { body = { raw: text } }
  return { ok: res.ok, status: res.status, body }
}

// ── Helpers ────────────────────────────────────────────────────────────────────
// Nairobi is UTC+3 all year (no DST).
export function timestamp(d = new Date()) {
  return new Date(d.getTime() + 3 * 3600 * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14)
}

// "20261217143005" (Nairobi time) -> ISO string
export function parseDarajaTime(v: unknown): string | null {
  const s = String(v ?? '')
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/)
  if (!m) return null
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+03:00`
}

// 0712345678 / +254712345678 / 254712345678 / 712345678 / 0112345678 -> 2547XXXXXXXX
export function normalizePhone(input: unknown): string | null {
  const digits = String(input ?? '').replace(/\D/g, '')
  let local = ''
  if (/^254[17]\d{8}$/.test(digits)) local = digits.slice(3)
  else if (/^0[17]\d{8}$/.test(digits)) local = digits.slice(1)
  else if (/^[17]\d{8}$/.test(digits)) local = digits
  else return null
  return `254${local}`
}

export function callbackBase() {
  return `${Deno.env.get('SUPABASE_URL')}/functions/v1`
}

// ── STK push (Lipa na M-PESA Online) ──────────────────────────────────────────────
export async function stkPush(cfg: MpesaConfig, opts: {
  phone: string; amount: number; accountRef: string; description: string; callbackUrl: string
}) {
  const ts = timestamp()
  const till = cfg.transaction_type === 'till'
  const payload = {
    BusinessShortCode: cfg.shortcode,
    Password: btoa(`${cfg.shortcode}${cfg.passkey}${ts}`),
    Timestamp: ts,
    TransactionType: till ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
    Amount: Math.round(opts.amount),
    PartyA: opts.phone,
    PartyB: till ? cfg.till_number : cfg.shortcode,
    PhoneNumber: opts.phone,
    CallBackURL: opts.callbackUrl,
    AccountReference: opts.accountRef.slice(0, 12),
    TransactionDesc: opts.description.slice(0, 13),
  }
  const { ok, body } = await call(cfg, '/mpesa/stkpush/v1/processrequest', payload)
  if (!ok || String(body.ResponseCode) !== '0' || !body.CheckoutRequestID) {
    throw new DarajaError(body.errorMessage || body.ResponseDescription || 'M-PESA did not accept the request', body)
  }
  return body as {
    MerchantRequestID: string; CheckoutRequestID: string; ResponseCode: string
    ResponseDescription: string; CustomerMessage: string
  }
}

// Returns { state: 'pending' } while the customer is still on the PIN prompt.
export async function stkQuery(cfg: MpesaConfig, checkoutRequestId: string) {
  const ts = timestamp()
  const { ok, body } = await call(cfg, '/mpesa/stkpushquery/v1/query', {
    BusinessShortCode: cfg.shortcode,
    Password: btoa(`${cfg.shortcode}${cfg.passkey}${ts}`),
    Timestamp: ts,
    CheckoutRequestID: checkoutRequestId,
  })
  // "The transaction is being processed" comes back as an error code.
  if (!ok || body.errorCode) {
    return { state: 'pending' as const, body }
  }
  return { state: 'done' as const, resultCode: String(body.ResultCode), resultDesc: String(body.ResultDesc ?? ''), body }
}

// ── C2B: register confirmation / validation URLs for the paybill or till ───────────────
export async function registerC2B(cfg: MpesaConfig, confirmationUrl: string, validationUrl: string) {
  const { ok, body } = await call(cfg, '/mpesa/c2b/v2/registerurl', {
    ShortCode: cfg.shortcode,
    ResponseType: 'Completed', // if our validation URL is unreachable, let the payment through
    ConfirmationURL: confirmationUrl,
    ValidationURL: validationUrl,
  })
  const code = String(body.ResponseCode ?? body.responseCode ?? '')
  if (!ok || (code && code !== '0' && code !== '00000000')) {
    throw new DarajaError(body.errorMessage || body.ResponseDescription || 'M-PESA did not register the URLs', body)
  }
  return body
}
