// Sends queued push notifications (push_outbox, migration …0013) through Expo.
//
// The database calls this whenever a notice or chat message is queued, and once a
// minute while anything is waiting. It proves who it is with the shared secret in
// push_config (header x-push-secret), so nobody else can trigger a send.
// Optional secret: EXPO_ACCESS_TOKEN (only if "enhanced push security" is on in Expo).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { json, serviceClient } from '../_shared/daraja.ts'

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts'
const BATCH = 100 // Expo's limit per request
const MAX_RUN_MS = 50_000

interface Message { to: string; title: string; body: string; data: Record<string, unknown> }
interface Claimed { id: number; messages: Message[] }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function postBatch(batch: Message[]): Promise<any[]> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  const token = Deno.env.get('EXPO_ACCESS_TOKEN')
  if (token) headers.Authorization = `Bearer ${token}`
  const body = JSON.stringify(batch.map((m) => ({
    ...m,
    sound: 'default',
    priority: 'high',
    channelId: m.data?.type === 'chat' ? 'chat' : 'notices',
  })))
  let last = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(1000 * 2 ** attempt)
    try {
      const res = await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body })
      if (res.ok) return (await res.json())?.data ?? []
      last = `Expo ${res.status}: ${(await res.text()).slice(0, 200)}`
      if (res.status !== 429 && res.status < 500) break // our mistake: trying again won't help
    } catch (e) {
      last = String((e as Error)?.message ?? e)
    }
  }
  throw new Error(last || 'Expo push failed')
}

async function drain(admin: any): Promise<number> {
  const started = Date.now()
  let sent = 0
  while (Date.now() - started < MAX_RUN_MS) {
    const { data, error } = await admin.rpc('push_claim', { p_limit: 50 })
    if (error) throw new Error(`push_claim: ${error.message}`)
    const rows = (data ?? []) as Claimed[]
    if (!rows.length) break

    const queue = rows.flatMap((r) => r.messages.map((m) => ({ id: r.id, m })))
    const stale = new Set<string>()
    // Per notice: how many phones took it, which to try again, and Expo's tickets.
    const result = new Map(rows.map((r) => [r.id, { id: r.id, delivered: 0, retry: [] as string[], error: null as string | null, tickets: [] as string[][] }]))
    for (let i = 0; i < queue.length; i += BATCH) {
      const part = queue.slice(i, i + BATCH)
      let tickets: any[] = []
      let failed = ''
      try { tickets = await postBatch(part.map((p) => p.m)) } catch (e) { failed = (e as Error).message }
      part.forEach((p, idx) => {
        const r = result.get(p.id)!
        const t = tickets[idx]
        if (t?.status === 'ok') { r.delivered++; sent++; if (t.id) r.tickets.push([t.id, p.m.to]) }
        else if (t?.details?.error === 'DeviceNotRegistered') stale.add(p.m.to)
        else { r.retry.push(p.m.to); r.error = failed || String(t?.details?.error ?? t?.message ?? 'No ticket') }
      })
    }

    // Only the phones that failed are tried again, so nobody gets a notice twice.
    const out = [...result.values()]
    const { error: e } = await admin.rpc('push_done', { p_rows: out, p_stale: [...stale] })
    if (e) throw new Error(`push_done: ${e.message}`)
    const bad = out.filter((r) => r.retry.length)
    if (bad.length) console.warn('Push failed for some phones on', bad.length, 'notices:', bad[0].error)
  }
  return sent
}

// Expo accepts a message before Google or Apple does. About 15 minutes later it can say what
// really happened, and which phones no longer have the app.
async function checkReceipts(admin: any) {
  const { data, error } = await admin.rpc('push_receipts_due')
  if (error) throw new Error(`push_receipts_due: ${error.message}`)
  const ids = (data ?? []) as string[]
  if (!ids.length) return
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  const token = Deno.env.get('EXPO_ACCESS_TOKEN')
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(EXPO_RECEIPTS_URL, { method: 'POST', headers, body: JSON.stringify({ ids }) })
  if (!res.ok) throw new Error(`Expo receipts ${res.status}`)
  const receipts = ((await res.json())?.data ?? {}) as Record<string, any>
  // A ticket with no receipt yet is left for the next check.
  const errors = Object.entries(receipts).filter(([, r]) => r?.status === 'error').map(([ticket, r]) => ({
    ticket, error: String(r?.details?.error ?? r?.message ?? 'Failed'), gone: r?.details?.error === 'DeviceNotRegistered',
  }))
  const { error: e } = await admin.rpc('push_receipts_done', { p_checked: Object.keys(receipts), p_errors: errors })
  if (e) throw new Error(`push_receipts_done: ${e.message}`)
}

serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })
  const secret = req.headers.get('x-push-secret') ?? ''
  if (!secret) return json(401, { error: 'Not allowed' })
  const admin = serviceClient()
  const { data: ok, error } = await admin.rpc('push_secret_ok', { p_secret: secret })
  if (error) { console.error('push_secret_ok:', error.message); return json(500, { error: 'Not ready' }) }
  if (!ok) return json(401, { error: 'Not allowed' })

  // Answer the database straight away and keep sending.
  const work = drain(admin).catch((e) => console.error('push-send:', e.message))
    .then((n) => checkReceipts(admin).catch((e) => console.error('push-send receipts:', e.message)).then(() => n))
  const runtime = (globalThis as any).EdgeRuntime
  if (runtime?.waitUntil) { runtime.waitUntil(work); return json(202, { ok: true }) }
  return json(200, { ok: true, sent: await work })
})
