import type { ISODate, TimeOfDay, TimeZoneId } from '@/data/models';

/**
 * Time-zone engine with daylight-saving rules.
 *
 * Every zone ProgrammeOS uses is described by its standard offset and, where it observes
 * daylight saving, the rule that governs the change. Offsets are computed for the actual
 * instant, so "every Monday 09:00 New York" maps to 17:00 in Dubai in winter and 16:00 in
 * summer. This works the same on Hermes (iOS/Android) and the web, without relying on the
 * device's ICU time-zone data.
 *
 * Rules (current law in each region):
 *   eu  — last Sunday of March 01:00 UTC → last Sunday of October 01:00 UTC
 *   us  — second Sunday of March 02:00 local → first Sunday of November 02:00 local
 *   au  — first Sunday of October 02:00 local → first Sunday of April 03:00 local (southern)
 * A production backend should use the IANA tz database; these rules match it for the zones
 * listed here.
 */

type DstRule = 'none' | 'eu' | 'us' | 'au';

export type ZoneDef = {
  id: TimeZoneId;
  city: string;
  country: string;
  /** Standard offset from UTC, minutes */
  std: number;
  /** Daylight offset from UTC, minutes (when the zone observes DST) */
  dst?: number;
  rule: DstRule;
  abbrStd: string;
  abbrDst?: string;
  /** Generic, season-independent name */
  label: string;
};

export const ZONES: Record<TimeZoneId, ZoneDef> = {
  'Asia/Dubai': { id: 'Asia/Dubai', city: 'Dubai', country: 'UAE', std: 240, rule: 'none', abbrStd: 'GST', label: 'Gulf Standard Time' },
  'Asia/Riyadh': { id: 'Asia/Riyadh', city: 'Riyadh', country: 'Saudi Arabia', std: 180, rule: 'none', abbrStd: 'AST', label: 'Arabia Standard Time' },
  'Asia/Kolkata': { id: 'Asia/Kolkata', city: 'Mumbai', country: 'India', std: 330, rule: 'none', abbrStd: 'IST', label: 'India Standard Time' },
  'Asia/Singapore': { id: 'Asia/Singapore', city: 'Singapore', country: 'Singapore', std: 480, rule: 'none', abbrStd: 'SGT', label: 'Singapore Time' },
  'Asia/Tokyo': { id: 'Asia/Tokyo', city: 'Tokyo', country: 'Japan', std: 540, rule: 'none', abbrStd: 'JST', label: 'Japan Standard Time' },
  'Europe/London': { id: 'Europe/London', city: 'London', country: 'UK', std: 0, dst: 60, rule: 'eu', abbrStd: 'GMT', abbrDst: 'BST', label: 'UK time' },
  'Europe/Paris': { id: 'Europe/Paris', city: 'Paris', country: 'France', std: 60, dst: 120, rule: 'eu', abbrStd: 'CET', abbrDst: 'CEST', label: 'Central European Time' },
  'Europe/Madrid': { id: 'Europe/Madrid', city: 'Madrid', country: 'Spain', std: 60, dst: 120, rule: 'eu', abbrStd: 'CET', abbrDst: 'CEST', label: 'Central European Time' },
  'Europe/Stockholm': { id: 'Europe/Stockholm', city: 'Stockholm', country: 'Sweden', std: 60, dst: 120, rule: 'eu', abbrStd: 'CET', abbrDst: 'CEST', label: 'Central European Time' },
  'Africa/Tunis': { id: 'Africa/Tunis', city: 'Tunis', country: 'Tunisia', std: 60, rule: 'none', abbrStd: 'CET', label: 'Central European Time (no DST)' },
  'America/New_York': { id: 'America/New_York', city: 'New York', country: 'USA', std: -300, dst: -240, rule: 'us', abbrStd: 'EST', abbrDst: 'EDT', label: 'US Eastern Time' },
  'Australia/Sydney': { id: 'Australia/Sydney', city: 'Sydney', country: 'Australia', std: 600, dst: 660, rule: 'au', abbrStd: 'AEST', abbrDst: 'AEDT', label: 'Australian Eastern Time' },
};

export const ZONE_IDS = Object.keys(ZONES) as TimeZoneId[];

// ─── Calendar arithmetic (UTC day numbers, no Date locale behaviour) ──────────

const dayNum = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);
const weekdayOfDayNum = (n: number) => new Date(n * 86400000).getUTCDay();

/** Day number of the nth (1-based) weekday of a month; n = -1 for the last one. */
function nthWeekday(y: number, m: number, wd: number, n: number) {
  if (n > 0) {
    const first = dayNum(y, m, 1);
    return first + ((wd - weekdayOfDayNum(first) + 7) % 7) + (n - 1) * 7;
  }
  const last = dayNum(y, m + 1, 0);
  return last - ((weekdayOfDayNum(last) - wd + 7) % 7);
}

/** DST window [start, end) in UTC minutes for a calendar year. */
function dstWindow(z: ZoneDef, year: number): { start: number; end: number } | null {
  if (z.rule === 'none' || z.dst === undefined) return null;
  if (z.rule === 'eu') return { start: nthWeekday(year, 3, 0, -1) * 1440 + 60, end: nthWeekday(year, 10, 0, -1) * 1440 + 60 };
  if (z.rule === 'us') return { start: nthWeekday(year, 3, 0, 2) * 1440 + 120 - z.std, end: nthWeekday(year, 11, 0, 1) * 1440 + 120 - z.dst };
  // Southern hemisphere: the window wraps the year end, so return the October start and
  // the following April end.
  return { start: nthWeekday(year, 10, 0, 1) * 1440 + 120 - z.std, end: nthWeekday(year + 1, 4, 0, 1) * 1440 + 180 - z.dst };
}

export function isDstAtUtc(tz: TimeZoneId, utcMinutes: number): boolean {
  const z = ZONES[tz];
  if (z.rule === 'none') return false;
  const year = new Date(utcMinutes * 60000).getUTCFullYear();
  if (z.rule === 'au') {
    const prev = dstWindow(z, year - 1)!;
    const cur = dstWindow(z, year)!;
    return utcMinutes < prev.end || utcMinutes >= cur.start;
  }
  const w = dstWindow(z, year)!;
  return utcMinutes >= w.start && utcMinutes < w.end;
}

/** Offset from UTC in minutes at an absolute instant. */
export function offsetAtUtc(tz: TimeZoneId, utcMinutes: number): number {
  const z = ZONES[tz];
  return isDstAtUtc(tz, utcMinutes) ? z.dst! : z.std;
}

function parse(date: ISODate) {
  const [y, m, d] = date.split('-').map(Number);
  return dayNum(y, m, d);
}
function minutes(t: TimeOfDay) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function fmtDay(n: number): ISODate {
  const dt = new Date(n * 86400000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
function fmtTime(total: number): TimeOfDay {
  const t = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/**
 * Local wall-clock time → absolute UTC minutes.
 * Times that fall in a spring-forward gap move forward by the gap (02:30 → 03:30); times
 * that occur twice at fall-back resolve to the first occurrence. Both are the conventions
 * calendar products use.
 */
export function localToUtc(date: ISODate, time: TimeOfDay, tz: TimeZoneId): number {
  const z = ZONES[tz];
  const local = parse(date) * 1440 + minutes(time);
  if (z.rule === 'none') return local - z.std;
  const asDst = local - z.dst!;
  const asStd = local - z.std;
  const dstValid = offsetAtUtc(tz, asDst) === z.dst;
  const stdValid = offsetAtUtc(tz, asStd) === z.std;
  if (dstValid && stdValid) return Math.min(asDst, asStd); // ambiguous: first occurrence
  if (dstValid) return asDst;
  if (stdValid) return asStd;
  return asStd; // in the gap: interpret with the pre-transition offset → later wall time
}

export type LocalTime = { date: ISODate; time: TimeOfDay; offset: number; abbr: string; dst: boolean };

export function utcToLocal(utcMinutes: number, tz: TimeZoneId): LocalTime {
  const z = ZONES[tz];
  const dst = isDstAtUtc(tz, utcMinutes);
  const offset = dst ? z.dst! : z.std;
  const local = utcMinutes + offset;
  const day = Math.floor(local / 1440);
  return { date: fmtDay(day), time: fmtTime(local - day * 1440), offset, abbr: dst ? z.abbrDst! : z.abbrStd, dst };
}

/** Abbreviation in force at a local date/time (defaults to midday). */
export function zoneAbbr(tz: TimeZoneId, date: ISODate, time: TimeOfDay = '12:00') {
  return utcToLocal(localToUtc(date, time, tz), tz).abbr;
}

export function zoneOffset(tz: TimeZoneId, date: ISODate, time: TimeOfDay = '12:00') {
  return utcToLocal(localToUtc(date, time, tz), tz).offset;
}

export function offsetLabelFor(minutesOffset: number) {
  const sign = minutesOffset >= 0 ? '+' : '−';
  const abs = Math.abs(minutesOffset);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

export type DstTransition = { date: ISODate; utc: number; fromAbbr: string; toAbbr: string; deltaMinutes: number };

/** Daylight-saving changes for a zone in a year (empty for zones without DST). */
export function transitionsInYear(tz: TimeZoneId, year: number): DstTransition[] {
  const z = ZONES[tz];
  if (z.rule === 'none') return [];
  const out: DstTransition[] = [];
  const add = (utc: number, toDst: boolean) => {
    const before = utcToLocal(utc - 1, tz);
    out.push({ date: utcToLocal(utc, tz).date, utc, fromAbbr: before.abbr, toAbbr: toDst ? z.abbrDst! : z.abbrStd, deltaMinutes: toDst ? z.dst! - z.std : z.std - z.dst! });
  };
  if (z.rule === 'au') {
    const prev = dstWindow(z, year - 1)!;
    const cur = dstWindow(z, year)!;
    add(prev.end, false);
    add(cur.start, true);
  } else {
    const w = dstWindow(z, year)!;
    add(w.start, true);
    add(w.end, false);
  }
  return out.sort((a, b) => a.utc - b.utc);
}

/** DST changes whose local date falls within [from, to]. */
export function transitionsBetween(tz: TimeZoneId, from: ISODate, to: ISODate): DstTransition[] {
  const y1 = Number(from.slice(0, 4));
  const y2 = Number(to.slice(0, 4));
  const out: DstTransition[] = [];
  for (let y = y1; y <= y2; y++) out.push(...transitionsInYear(tz, y));
  return out.filter((t) => t.date >= from && t.date <= to);
}
