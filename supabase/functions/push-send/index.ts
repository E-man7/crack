// Sends queued push notifications (push_outbox, migration …0013) through Expo.
//
// The database calls this whenever a notice or chat message is queued, and once a
// minute while anything is waiting. It proves who it is with the shared secret in
// push_config (header x-push-secret), so nobody else can trigger a send.
// Optional secret: EXPO_ACCESS_TOKEN (only if "enhanced push security" is on in Expo).

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { json, serviceClient } from '../_shared/daraja.ts'

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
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
    const delivered = new Set<number>()
    const stale = new Set<string>()
    const errors = new Map<number, string>()
    for (let i = 0; i < queue.length; i += BATCH) {
      const part = queue.slice(i, i + BATCH)
      try {
        const tickets = await postBatch(part.map((p) => p.m))
        part.forEach((p, idx) => {
          const t = tickets[idx]
          if (t?.status === 'ok') { delivered.add(p.id); sent++ }
          else if (t?.details?.error === 'DeviceNotRegistered') { stale.add(p.m.to); delivered.add(p.id) }
          else errors.set(p.id, String(t?.details?.error ?? t?.message ?? 'No ticket'))
        })
      } catch (e) {
        part.forEach((p) => errors.set(p.id, (e as Error).message))
      }
    }

    // A notice that reached at least one phone is not sent again, so nobody gets it twice.
    const ok = rows.map((r) => r.id).filter((id) => delivered.has(id) || !errors.has(id))
    const done = async (ids: number[], err: string | null) => {
      const { error: e } = await admin.rpc('push_done', { p_ids: ids, p_error: err, p_stale: err ? null : [...stale] })
      if (e) console.error('push_done:', e.message)
    }
    await done(ok, null)
    const failed = rows.map((r) => r.id).filter((id) => !ok.includes(id))
    for (const id of failed) await done([id], errors.get(id) ?? 'Failed')
    if (failed.length) console.warn('Push failed for', failed.length, 'notices:', errors.get(failed[0]))
  }
  return sent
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
  const runtime = (globalThis as any).EdgeRuntime
  if (runtime?.waitUntil) { runtime.waitUntil(work); return json(202, { ok: true }) }
  return json(200, { ok: true, sent: await work })
})
