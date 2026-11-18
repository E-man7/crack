// Date/time helpers for transport screens.
//
// All "calendar" values (trip_date, departure times) are in the SCHOOL's
// timezone, never UTC and never the device's timezone. Plain dates are
// handled as 'YYYY-MM-DD' strings and shifted with UTC arithmetic so no
// timezone can move them by a day.

export const DEFAULT_SCHOOL_TZ = 'Africa/Nairobi';

function parts(date: Date, tz: string) {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)) {
    out[p.type] = p.value;
  }
  return out;
}

/** Today's date in the given timezone, as 'YYYY-MM-DD'. */
export function localDateISO(tz: string = DEFAULT_SCHOOL_TZ, at: Date = new Date()): string {
  const p = parts(at, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Current wall-clock time in the given timezone, as 'HH:MM'. */
export function localTimeHM(tz: string = DEFAULT_SCHOOL_TZ, at: Date = new Date()): string {
  const p = parts(at, tz);
  return `${p.hour}:${p.minute}`;
}

/** Wall-clock 'HH:MM' of an ISO timestamp in the given timezone. */
export function formatTimeInTz(iso: string | null | undefined, tz: string = DEFAULT_SCHOOL_TZ): string {
  if (!iso) return '—';
  const p = parts(new Date(iso), tz);
  return `${p.hour}:${p.minute}`;
}

/** Shift a 'YYYY-MM-DD' date by n days. */
export function addDaysISO(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 'Wed 18 Nov' for a 'YYYY-MM-DD' date. */
export function formatDisplayDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-KE', {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
  });
}

/** Consecutive 'YYYY-MM-DD' dates starting at `from`. */
export function dateRange(from: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDaysISO(from, i));
}
