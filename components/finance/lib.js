// Shared plumbing for the bursar / finance screens.
import { useCallback, useEffect, useRef, useState } from 'react';
import supabase from '../../app/supabase';
import { exportCsv } from '../../utils/director';

export const METHODS = ['M-PESA', 'Cash', 'Bank', 'Cheque', 'Other'];
export const SOURCE_LABEL = { desk: 'Fee desk', stk: 'Paid in app', c2b: 'Paybill (auto)' };

export const formatKes = (n) => {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? '-' : ''}KES ${Math.abs(v).toLocaleString('en-KE')}`;
};
export const num = (v) => {
  const n = Number(String(v ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

// ── Dates (Nairobi) ───────────────────────────────────────────────────────────
export const todayISO = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
export const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const monthStart = (iso = todayISO()) => `${iso.slice(0, 8)}01`;
export const weekStart = (iso = todayISO()) => {
  const d = new Date(`${iso}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return addDays(iso, -dow);
};
export const yearStart = (iso = todayISO()) => `${iso.slice(0, 4)}-01-01`;
export const isISODate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
export const fmtDate = (v) => {
  if (!v) return '—';
  const d = new Date(String(v).length === 10 ? `${v}T12:00:00` : v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const fmtDateTime = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-KE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
  { value: 'custom', label: 'Custom' },
];
export function rangeDates(key, custom = {}) {
  const t = todayISO();
  if (key === 'today') return { from: t, to: t };
  if (key === 'week') return { from: weekStart(t), to: t };
  if (key === 'month') return { from: monthStart(t), to: t };
  if (key === 'year') return { from: yearStart(t), to: t };
  return { from: isISODate(custom.from) ? custom.from : monthStart(t), to: isISODate(custom.to) ? custom.to : t };
}

// ── Amount in words (receipts) ────────────────────────────────────────────────────
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function under1000(n) {
  const h = Math.floor(n / 100); const r = n % 100;
  const parts = [];
  if (h) parts.push(`${ONES[h]} hundred`);
  if (r) parts.push(`${h ? 'and ' : ''}${r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? `-${ONES[r % 10]}` : ''}`}`);
  return parts.join(' ');
}
export function amountInWords(value) {
  let n = Math.round(Math.abs(Number(value) || 0));
  if (n === 0) return 'Zero shillings only';
  const scales = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
  const parts = [];
  for (const [size, name] of scales) {
    if (n >= size) { parts.push(`${under1000(Math.floor(n / size))} ${name}`); n %= size; }
  }
  if (n) parts.push(under1000(n));
  const s = parts.join(' ');
  return `${s.charAt(0).toUpperCase()}${s.slice(1)} shillings only`;
}

// ── Server calls ────────────────────────────────────────────────────────────────
export function friendlyError(err) {
  const msg = err?.message || String(err || 'Something went wrong');
  if (/permission denied|42501/i.test(msg)) return 'You do not have permission to do this.';
  if (/Could not find the function|PGRST202/i.test(msg)) return 'The finance update has not been installed on the server yet.';
  return msg.replace(/^APPROVAL_REQUIRED:\s*/, '');
}

export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    const e = new Error(friendlyError(error));
    e.code = error.code;
    e.approvalRequired = /APPROVAL_REQUIRED/.test(error.message || '');
    throw e;
  }
  return data;
}

export async function invokeFn(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* not json */ }
    throw new Error(msg);
  }
  return data;
}

/** Load something, with refresh + error state. `deps` re-run it. */
export function useLoad(loader, deps = []) {
  const [data, setData] = useState(undefined);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(async () => {
    try {
      const v = await loader();
      if (alive.current) { setData(v); setError(''); }
    } catch (err) {
      if (alive.current) { setError(friendlyError(err)); setData((d) => (d === undefined ? null : d)); }
    }
  }, deps);
  useEffect(() => { run(); }, [run]);
  const refresh = useCallback(async () => { setRefreshing(true); await run(); setRefreshing(false); }, [run]);
  return { data, error, loading: data === undefined, refreshing, refresh, reload: run, setData };
}

let permsCache = null;
export function useFinancePerms() {
  const [perms, setPerms] = useState(permsCache);
  useEffect(() => {
    let on = true;
    rpc('finance_permissions').then((p) => { permsCache = p; if (on) setPerms(p || {}); }).catch(() => on && setPerms({}));
    return () => { on = false; };
  }, []);
  return perms;
}
export const clearPermsCache = () => { permsCache = null; };

// School terms from the calendar (for billing pickers).
export async function loadTerms() {
  const sid = await rpc('current_school_id');
  const { data } = await supabase.from('school_calendar').select('id, term_name, academic_year, opening_date, closing_date, status')
    .eq('school_id', sid).in('status', ['active', 'archived']).order('opening_date', { ascending: false });
  return { schoolId: sid, terms: data || [] };
}

let rosterCache = { at: 0, rows: [] };
export async function loadRoster(force = false) {
  if (!force && Date.now() - rosterCache.at < 60_000 && rosterCache.rows.length) return rosterCache.rows;
  const sid = await rpc('current_school_id');
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('students').select('adm_no, name, class').eq('school_id', sid)
      .order('class').order('adm_no').range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  rosterCache = { at: Date.now(), rows: out };
  return out;
}
export const classesOf = (roster) => [...new Set(roster.map((s) => s.class).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));

export async function exportTable(fileBase, columns, rows) {
  await exportCsv(fileBase, columns, rows.map((r) => r.map((v) => (v == null ? '' : v))));
}

export const STATUS_TONE = {
  valid: 'success', void: 'danger', pending: 'warning', approved: 'info', paid: 'success', rejected: 'danger',
  cancelled: 'neutral', confirmed: 'success', cleared: 'success', bounced: 'danger', matched: 'success',
  missing: 'warning', mismatch: 'danger', posted: 'info', ignored: 'neutral', not_income: 'neutral',
  on_track: 'success', overdue: 'danger', completed: 'success', active: 'info', scheduled: 'info', sent: 'success',
  failed: 'danger', queued: 'warning', open: 'info',
};

// School letterhead for documents built on the client (certificates, vouchers, reports).
let schoolDocCache = null;
export async function loadSchoolDoc(force = false) {
  if (schoolDocCache && !force) return schoolDocCache;
  const sid = await rpc('current_school_id');
  const [{ data: s }, { data: f }] = await Promise.all([
    supabase.from('schools').select('school_name, contact_info').eq('id', sid).maybeSingle(),
    supabase.from('finance_settings').select('*').eq('school_id', sid).maybeSingle(),
  ]);
  schoolDocCache = {
    id: sid, name: s?.school_name, contact_info: s?.contact_info, address: f?.address, phone: f?.phone, email: f?.email,
    logo_url: f?.logo_url, kra_pin: f?.kra_pin, footer: f?.receipt_footer,
  };
  return schoolDocCache;
}
export const clearSchoolDocCache = () => { schoolDocCache = null; docBrandCache = { at: 0, v: null }; };

// Group name / logo for letterheads (null when the school is not in a group, or the group hides it).
let docBrandCache = { at: 0, v: null };
export async function loadDocBrand() {
  if (Date.now() - docBrandCache.at < 60_000) return docBrandCache.v;
  let v = null;
  try { const { data, error } = await supabase.rpc('doc_branding'); if (!error) v = data || null; } catch { /* offline or not installed */ }
  docBrandCache = { at: Date.now(), v };
  return v;
}

// Report cells: counts and percentages are plain numbers, everything else numeric is money.
export const isPlainNumberColumn = (label) => /receipts|students|vouchers|count|share|rate|%|days|lines/i.test(String(label));
