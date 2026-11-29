import { ACTIVE_BOOKING, availabilityRecords, bookingView, resolveDay, type DaySummary } from '@/data/availability';
import type { DB } from '@/data/mock';
import type { BookingLifecycleStatus, Faculty, ID, ISODate, TimeOfDay, TimeZoneId } from '@/data/models';
import { addDays, convertZone, tzAbbr } from '@/utils/dates';

/**
 * One faculty member's calendar, expressed in their own time zone: teaching sessions, tentative
 * holds and confirmed bookings, plus the original programme time for reference.
 */
export type CalendarItem = {
  key: string;
  date: ISODate; // faculty-local date
  start: TimeOfDay; // faculty-local
  end: TimeOfDay;
  abbr: string; // faculty-local zone abbreviation on that date
  kind: 'hold' | 'confirmed' | 'session';
  status: BookingLifecycleStatus | 'session';
  title: string;
  programmeId: ID;
  programmeName: string;
  programmeShort: string;
  bookingId?: ID;
  sessionId?: ID;
  delivery: 'in_person' | 'remote';
  /** Time as scheduled by the programme (venue time for in-person teaching) */
  source: { date: ISODate; start: TimeOfDay; end: TimeOfDay; timeZone: TimeZoneId; abbr: string };
  /** The same moment at the faculty member's home location */
  home: { date: ISODate; start: TimeOfDay; end: TimeOfDay; abbr: string };
  /** In-person teaching is shown in venue time (where they will be); remote in home time. */
  shownIn: 'venue' | 'home';
  expired?: boolean;
  holdExpiresOn?: ISODate;
  location?: string;
};

export function calendarItems(db: DB, faculty: Faculty, from: ISODate, to: ISODate, opts: { includeReleased?: boolean } = {}): CalendarItem[] {
  const tz = faculty.timeZone;
  const out: CalendarItem[] = [];
  const bookedSessions = new Set<string>();
  const lo = addDays(from, -1);
  const hi = addDays(to, 1);
  for (const b of db.facultyBookings) {
    if (b.facultyId !== faculty.id) continue;
    if (!ACTIVE_BOOKING.includes(b.status) && !opts.includeReleased) continue;
    const p = db.programmes.find((x) => x.id === b.programmeId);
    const v = bookingView(b);
    for (const s of b.slots) {
      if (s.date < lo || s.date > hi) continue;
      if (s.sessionId && ACTIVE_BOOKING.includes(b.status)) bookedSessions.add(`${s.sessionId}|${s.date}`);
      const h = convertZone(s.date, s.start, s.timeZone, tz);
      const he = convertZone(s.date, s.end, s.timeZone, tz);
      const venue = s.delivery === 'in_person' && s.timeZone !== tz;
      const a = venue ? { date: s.date, time: s.start, abbr: tzAbbr(s.timeZone, s.date, s.start) } : h;
      const e = venue ? { date: s.date, time: s.end } : he;
      if (a.date < from || a.date > to) continue;
      const session = s.sessionId ? db.sessions.find((x) => x.id === s.sessionId) : undefined;
      out.push({
        key: `${b.id}-${s.id}`,
        date: a.date,
        start: a.time,
        end: e.date === a.date ? e.time : '24:00',
        abbr: a.abbr,
        home: { date: h.date, start: h.time, end: he.time, abbr: h.abbr },
        shownIn: venue ? 'venue' : 'home',
        kind: b.status === 'confirmed' ? 'confirmed' : 'hold',
        status: b.status,
        title: session?.title ?? s.label ?? `${b.role} · ${p?.shortName ?? ''}`,
        programmeId: b.programmeId,
        programmeName: p?.name ?? '',
        programmeShort: p?.shortName ?? '',
        bookingId: b.id,
        sessionId: s.sessionId,
        delivery: s.delivery,
        source: { date: s.date, start: s.start, end: s.end, timeZone: s.timeZone, abbr: tzAbbr(s.timeZone, s.date, s.start) },
        expired: v.expired,
        holdExpiresOn: b.holdExpiresOn,
        location: session?.location ?? p?.location,
      });
    }
  }
  // Teaching sessions that have no booking record (e.g. guest slots added directly).
  for (const s of db.sessions) {
    if (!s.facultyIds.includes(faculty.id) || s.status === 'Cancelled') continue;
    for (let d = s.date; d <= s.endDate; d = addDays(d, 1)) {
      if (d < lo || d > hi || bookedSessions.has(`${s.id}|${d}`)) continue;
      const h = convertZone(d, s.start, s.timeZone, tz);
      const he = convertZone(d, s.end, s.timeZone, tz);
      const venue = s.deliveryMode !== 'Virtual' && s.timeZone !== tz;
      const a = venue ? { date: d, time: s.start, abbr: tzAbbr(s.timeZone, d, s.start) } : h;
      const e = venue ? { date: d, time: s.end } : he;
      if (a.date < from || a.date > to) continue;
      const p = db.programmes.find((x) => x.id === s.programmeId);
      out.push({
        key: `${s.id}-${d}`,
        date: a.date,
        start: a.time,
        end: e.date === a.date ? e.time : '24:00',
        abbr: a.abbr,
        home: { date: h.date, start: h.time, end: he.time, abbr: h.abbr },
        shownIn: venue ? 'venue' : 'home',
        kind: 'session',
        status: 'session',
        title: s.title,
        programmeId: s.programmeId,
        programmeName: p?.name ?? '',
        programmeShort: p?.shortName ?? '',
        sessionId: s.id,
        delivery: s.deliveryMode === 'Virtual' ? 'remote' : 'in_person',
        source: { date: d, start: s.start, end: s.end, timeZone: s.timeZone, abbr: tzAbbr(s.timeZone, d, s.start) },
        location: s.location,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

export type CalendarDay = { date: ISODate; day: DaySummary; items: CalendarItem[]; changed: boolean };

/** Day summaries + items for a range; `changed` marks days that differ from the weekly pattern. */
export function calendarDays(db: DB, faculty: Faculty, from: ISODate, to: ISODate): CalendarDay[] {
  const idx = availabilityRecords(db, faculty.id);
  const items = calendarItems(db, faculty, from, to);
  const out: CalendarDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = resolveDay(db, faculty, d, idx);
    out.push({ date: d, day, items: items.filter((i) => i.date === d), changed: day.segments.some((s) => s.source.kind !== 'rule') || idx.exceptions.some((x) => x.date === d) });
  }
  return out;
}

/** Plain-language description of where a day's availability comes from. */
export function daySourceLabel(db: DB, day: DaySummary) {
  const kinds = new Set(day.segments.map((s) => s.source.kind));
  if (!day.segments.length) return day.note ? `Pattern removed: ${day.note}` : 'Nothing declared for this day';
  if (kinds.has('block')) {
    const b = db.availabilityBlocks.find((x) => day.segments.some((s) => s.source.kind === 'block' && s.source.id === x.id));
    return b ? `${b.title ?? 'Declared period'}` : 'Declared period';
  }
  if (kinds.has('exception')) return `Exception to the weekly pattern${day.note ? `: ${day.note}` : ''}`;
  const r = db.availabilityRules.find((x) => day.segments.some((s) => s.source.kind === 'rule' && s.source.id === x.id));
  return r ? `Weekly pattern${r.label ? `: ${r.label}` : ''}` : 'Weekly pattern';
}
