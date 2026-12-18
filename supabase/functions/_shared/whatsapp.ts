// WhatsApp Cloud API (Meta) helpers.
//
// Secrets (Edge Functions → Secrets):
//   WA_TOKEN            permanent access token of the WhatsApp Business system user
//   WA_PHONE_NUMBER_ID  the sending number's ID (WhatsApp Manager → Phone numbers)
//   WA_APP_SECRET       the Meta app secret (checks that webhooks really come from Meta)
//   WA_VERIFY_TOKEN     any text; type the same text in the Meta webhook settings
//   WA_TEMPLATE         approved Utility template with one body variable {{1}} (default: school_notice)
//   WA_TEMPLATE_LANG    the template's language code (default: en)

const GRAPH = 'https://graph.facebook.com/v21.0'

export const waConfigured = () => !!(Deno.env.get('WA_TOKEN') && Deno.env.get('WA_PHONE_NUMBER_ID'))

async function send(payload: Record<string, unknown>) {
  const res = await fetch(`${GRAPH}/${Deno.env.get('WA_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('WA_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body?.messages?.[0]?.id) {
    return { ok: false as const, error: body?.error?.message || `HTTP ${res.status}` }
  }
  return { ok: true as const, id: String(body.messages[0].id) }
}

// Free-form reply: only allowed within 24 hours of the parent's last message.
export const waText = (to: string, text: string) =>
  send({ to, type: 'text', text: { body: text.slice(0, 4000), preview_url: false } })

// School notices (outside the 24-hour window) must use an approved template.
export const waTemplate = (to: string, text: string) =>
  send({
    to, type: 'template',
    template: {
      name: Deno.env.get('WA_TEMPLATE') || 'school_notice',
      language: { code: Deno.env.get('WA_TEMPLATE_LANG') || 'en' },
      // Template variables may not contain new lines, tabs or more than 4 spaces in a row.
      components: [{ type: 'body', parameters: [{ type: 'text', text: text.replace(/\s+/g, ' ').trim().slice(0, 1000) }] }],
    },
  })

export async function validSignature(raw: string, header: string | null) {
  const secret = Deno.env.get('WA_APP_SECRET')
  if (!secret || !header?.startsWith('sha256=')) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))
  const hex = Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('')
  const given = header.slice(7)
  if (given.length !== hex.length) return false
  let diff = 0
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i)
  return diff === 0
}
