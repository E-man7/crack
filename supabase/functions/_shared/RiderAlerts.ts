// Turns a GPS ping into rider alerts and delivers them as Expo push
// notifications to every device registered for the student's admission number
// (the student and their parent both sign in with it).
//
// trip_rider_alerts() (migration …0008) decides what is new and records it, so
// each alert is sent at most once per trip, student and kind, however many
// pings arrive.

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const BATCH = 100 // Expo accepts up to 100 messages per request

interface RiderAlert {
  adm_no: string
  kind: 'approaching' | 'arrived_school' | 'dropped_off'
  title: string
  body: string
}

export async function sendRiderAlerts(
  admin: any,
  tripId: string,
  point: { lat: number; lng: number },
): Promise<number> {
  const { data, error } = await admin.rpc('trip_rider_alerts', {
    p_trip_id: tripId,
    p_lat: point.lat,
    p_lng: point.lng,
  })
  if (error) throw new Error(`trip_rider_alerts: ${error.message}`)
  const alerts = (data ?? []) as RiderAlert[]
  if (alerts.length === 0) return 0

  const admNos = [...new Set(alerts.map((a) => a.adm_no))]
  const { data: tokens, error: tokenError } = await admin
    .from('push_tokens')
    .select('token, adm_no')
    .in('adm_no', admNos)
  if (tokenError) throw new Error(`push_tokens: ${tokenError.message}`)

  const messages = alerts.flatMap((a) =>
    (tokens ?? [])
      .filter((t: any) => t.adm_no === a.adm_no)
      .map((t: any) => ({
        to: t.token,
        title: a.title,
        body: a.body,
        sound: 'default',
        priority: 'high',
        channelId: 'transport',
        data: { type: 'transport', kind: a.kind, tripId },
      })),
  )
  if (messages.length === 0) return 0

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  }
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN')
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`

  const stale: string[] = []
  for (let i = 0; i < messages.length; i += BATCH) {
    const batch = messages.slice(i, i + BATCH)
    const res = await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(batch) })
    if (!res.ok) {
      console.error('Expo push failed:', res.status, await res.text())
      continue
    }
    const json = await res.json()
    ;(json?.data ?? []).forEach((ticket: any, idx: number) => {
      if (ticket?.status === 'error') {
        console.warn('Push ticket error:', ticket?.details?.error, ticket?.message)
        if (ticket?.details?.error === 'DeviceNotRegistered') stale.push(batch[idx].to)
      }
    })
  }

  // Uninstalled apps / revoked permissions: stop sending to those tokens.
  if (stale.length) {
    const { error: delError } = await admin.from('push_tokens').delete().in('token', stale)
    if (delError) console.warn('Could not remove stale push tokens:', delError.message)
  }
  return messages.length
}
