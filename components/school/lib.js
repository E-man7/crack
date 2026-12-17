// Shared helpers for school operations (messages, exams, boarding).
import { useEffect, useState } from 'react';
import { invokeFn, rpc } from '../finance/lib';

export { rpc, invokeFn };

let toolsCache = null;
/** What the signed-in staff member may open: staff_tools() from the server. */
export function useStaffTools() {
  const [tools, setTools] = useState(toolsCache);
  useEffect(() => {
    let on = true;
    rpc('staff_tools').then((t) => { toolsCache = t || {}; if (on) setTools(toolsCache); }).catch(() => on && setTools({}));
    return () => { on = false; };
  }, []);
  return tools;
}
export const clearStaffToolsCache = () => { toolsCache = null; };

/** Send queued SMS now (best effort; the daily job retries). */
export async function flushSms() {
  try { return await invokeFn('sms-send', {}); } catch { return null; }
}

/** SMS parts for a text: 160 chars for one, 153 each when split. */
export function smsParts(text) {
  const n = String(text || '').length;
  if (!n) return 0;
  return n <= 160 ? 1 : Math.ceil(n / 153);
}
export const SMS_UNIT_COST = 0.8; // KES per part, Africa's Talking bulk estimate

export const nairobiNow = () => new Date(Date.now() + 3 * 3600e3);
export const todayKE = () => nairobiNow().toISOString().slice(0, 10);

/** "YYYY-MM-DD" + "HH:MM" in Nairobi time → ISO timestamp (UTC). */
export function keToIso(date, time = '00:00') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{1,2}:\d{2}$/.test(time || '')) return null;
  const [h, m] = time.split(':').map(Number);
  if (h > 23 || m > 59) return null;
  const d = new Date(`${date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+03:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
export const fmtWhen = (v) => (v ? new Date(v).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

export const sortClasses = (list) => [...new Set((list || []).filter(Boolean))]
  .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));

export const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
