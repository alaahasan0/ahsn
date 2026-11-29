import { addDays, DEMO_TODAY, diffDays, formatDate, minutesOf, timeFromMinutes, weekday } from '@/utils/dates';
import { localToUtc, utcToLocal } from '@/utils/timezones';

import type { DB } from './mock';
import type {
  AvailabilityBlock,
  AvailabilityException,
  AvailabilityRule,
  AvailabilityStatus,
  BookingLifecycleStatus,
  BookingSlot,
  ConflictKind,
  ConflictSeverity,
  Faculty,
  FacultyBooking,
  ID,
  ISODate,
  SchedulingConflict,
  TimeOfDay,
  TimeZoneId,
} from './models';

/**
 * Faculty availability & booking engine.
 *
 * Declared availability (rules → exceptions → one-off blocks) and programme bookings
 * (Tentative Hold / Confirmed / Released / Cancelled) are resolved separately and only meet
 * here, in conflict detection. Everything is a pure function of the database, so a future
 * backend can run the same logic server-side.
 */

// ─── Labels (shared by web and mobile) ────────────────────────────────────────

export const AVAILABILITY_LABEL: Record<AvailabilityStatus, string> = {
  available: 'Available',
  tentative: 'Tentatively available',
  unavailable: 'Unavailable',
};
export const AVAILABILITY_SHORT: Record<AvailabilityStatus | 'undeclared' | 'partial', string> = {
  available: 'Available',
  tentative: 'Tentative',
  unavailable: 'Unavailable',
  partial: 'Partly available',
  undeclared: 'Not declared',
};
export const BOOKING_LABEL: Record<BookingLifecycleStatus, string> = {
  tentative_hold: 'Tentative hold',
  confirmed: 'Confirmed',
  released: 'Released',
  cancelled: 'Cancelled',
};
export const CONFLICT_LABEL: Record<ConflictKind | 'none', string> = {
  none: 'No conflict',
  availability: 'Availability conflict',
  tentative_booking: 'Tentative booking conflict',
  confirmed_booking: 'Confirmed booking conflict',
  time_zone: 'Time-zone conflict',
};
export const BLOCK_KIND_LABEL: Record<AvailabilityBlock['kind'], string> = {
  availability: 'Availability',
  personal: 'Personal block',
  vacation: 'Vacation',
  travel: 'Travel',
};
export const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const ACTIVE_BOOKING: BookingLifecycleStatus[] = ['tentative_hold', 'confirmed'];

/** "09:00–17:00" → "09–17" for dense grids. */
export function compactHours(label?: string) {
  if (!label) return '';
  if (label === 'All day') return 'All day';
  return label.replace(/(\d\d):00/g, '$1').replace(/, /g, ' · ');
}

/** "Every Monday", "Weekdays", "Mon, Wed, Thu" */
export function weekdaysLabel(days: number[]) {
  const set = [...days].sort((a, b) => a - b);
  const key = set.join(',');
  if (key === '1,2,3,4,5') return 'Weekdays';
  if (key === '0,1,2,3,4') return 'Sun–Thu';
  if (key === '0,1,2,3,4,5,6') return 'Every day';
  if (key === '0,6') return 'Weekends';
  if (set.length === 1) return `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][set[0]]}`;
  // contiguous run → "Mon–Thu"
  const contiguous = set.every((d, i) => i === 0 || d === set[i - 1] + 1);
  if (contiguous && set.length > 2) return `${WEEKDAY_SHORT[set[0]]}–${WEEKDAY_SHORT[set[set.length - 1]]}`;
  return set.map((d) => WEEKDAY_SHORT[d]).join(', ');
}

// ─── Day resolution ───────────────────────────────────────────────────────────

export type SegmentSource = { kind: 'rule' | 'exception' | 'block'; id: ID };
export type DaySegment = { start: number; end: number; status: AvailabilityStatus; source: SegmentSource; label?: string };

export type DaySummaryStatus = AvailabilityStatus | 'partial' | 'undeclared';
export type DaySummary = {
  date: ISODate;
  status: DaySummaryStatus;
  segments: DaySegment[];
  /** Hours of each status, for compact labels: "09:00–17:00" */
  availableLabel?: string;
  tentativeLabel?: string;
  unavailableLabel?: string;
  /** Short reason when a named block applies (vacation, travel, personal) */
  note?: string;
  allDayUnavailable: boolean;
};

/** Minutes in the faculty member's own zone for a record kept in another zone (rare). */
function toFacultyMinutes(date: ISODate, time: TimeOfDay, from: TimeZoneId, to: TimeZoneId) {
  if (from === to) return minutesOf(time);
  const l = utcToLocal(localToUtc(date, time, from), to);
  const shift = diffDays(l.date, date) * 1440;
  return Math.max(0, Math.min(1440, minutesOf(l.time) + shift));
}

/** Overlay [start, end) with a new segment, trimming whatever was there. */
function overlay(list: DaySegment[], seg: DaySegment): DaySegment[] {
  const out: DaySegment[] = [];
  for (const s of list) {
    if (s.end <= seg.start || s.start >= seg.end) {
      out.push(s);
      continue;
    }
    if (s.start < seg.start) out.push({ ...s, end: seg.start });
    if (s.end > seg.end) out.push({ ...s, start: seg.end });
  }
  out.push(seg);
  return out.sort((a, b) => a.start - b.start);
}

function ruleApplies(r: AvailabilityRule, date: ISODate) {
  return r.validFrom <= date && (!r.validTo || date <= r.validTo) && r.weekdays.includes(weekday(date));
}

export type AvailabilityIndex = {
  rules: AvailabilityRule[];
  exceptions: AvailabilityException[];
  blocks: AvailabilityBlock[];
};

export function availabilityRecords(db: DB, facultyId: ID): AvailabilityIndex {
  return {
    rules: db.availabilityRules.filter((r) => r.facultyId === facultyId).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)),
    exceptions: db.availabilityExceptions.filter((x) => x.facultyId === facultyId),
    blocks: db.availabilityBlocks.filter((b) => b.facultyId === facultyId).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)),
  };
}

/** Resolve one local date for a faculty member: rules, then exceptions, then one-off blocks. */
export function resolveDay(db: DB, faculty: Faculty, date: ISODate, idx: AvailabilityIndex = availabilityRecords(db, faculty.id)): DaySummary {
  const tz = faculty.timeZone;
  const dayExceptions = idx.exceptions.filter((x) => x.date === date);
  let segs: DaySegment[] = [];

  for (const r of idx.rules) {
    if (!ruleApplies(r, date)) continue;
    const overridden = dayExceptions.find((x) => !x.ruleId || x.ruleId === r.id);
    if (overridden) continue;
    segs = overlay(segs, { start: toFacultyMinutes(date, r.start, r.timeZone, tz), end: toFacultyMinutes(date, r.end, r.timeZone, tz), status: r.status, source: { kind: 'rule', id: r.id }, label: r.label });
  }
  for (const x of dayExceptions) {
    if (x.kind !== 'replace' || !x.status) continue;
    const start = x.allDay ? 0 : toFacultyMinutes(date, x.start ?? '00:00', x.timeZone, tz);
    const end = x.allDay ? 1440 : toFacultyMinutes(date, x.end ?? '23:59', x.timeZone, tz);
    segs = overlay(segs, { start, end, status: x.status, source: { kind: 'exception', id: x.id }, label: x.note });
  }
  let note: string | undefined;
  for (const b of idx.blocks) {
    if (date < b.startDate || date > b.endDate) continue;
    const start = b.allDay ? 0 : toFacultyMinutes(date, b.start ?? '00:00', b.timeZone, tz);
    const end = b.allDay ? 1440 : toFacultyMinutes(date, b.end ?? '23:59', b.timeZone, tz);
    segs = overlay(segs, { start, end, status: b.status, source: { kind: 'block', id: b.id }, label: b.title });
    if (b.kind !== 'availability' || b.status === 'unavailable') note = b.title ?? BLOCK_KIND_LABEL[b.kind];
  }
  const exNote = dayExceptions.find((x) => x.note)?.note;
  return summarise(date, segs, note ?? exNote);
}

function rangeLabel(segs: DaySegment[]) {
  if (!segs.length) return undefined;
  if (segs.length === 1 && segs[0].start === 0 && segs[0].end >= 1440) return 'All day';
  return segs.map((s) => `${timeFromMinutes(s.start)}–${s.end >= 1440 ? '24:00' : timeFromMinutes(s.end)}`).join(', ');
}

function summarise(date: ISODate, segs: DaySegment[], note?: string): DaySummary {
  const av = segs.filter((s) => s.status === 'available');
  const te = segs.filter((s) => s.status === 'tentative');
  const un = segs.filter((s) => s.status === 'unavailable');
  const allDayUnavailable = un.some((s) => s.start === 0 && s.end >= 1440);
  let status: DaySummaryStatus = 'undeclared';
  if (allDayUnavailable || (un.length && !av.length && !te.length)) status = 'unavailable';
  else if (av.length && (un.length || te.length)) status = 'partial';
  else if (av.length) status = 'available';
  else if (te.length) status = 'tentative';
  return { date, status, segments: segs, availableLabel: rangeLabel(av), tentativeLabel: rangeLabel(te), unavailableLabel: rangeLabel(un), note, allDayUnavailable };
}

export function resolveRange(db: DB, faculty: Faculty, from: ISODate, to: ISODate) {
  const idx = availabilityRecords(db, faculty.id);
  const out: DaySummary[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(resolveDay(db, faculty, d, idx));
  return out;
}

// ─── Interval coverage (exact hours, in the faculty member's zone) ────────────

export type Coverage = { available: number; tentative: number; unavailable: number; undeclared: number; total: number };

/** How an absolute UTC interval is covered by the faculty member's declarations. */
export function coverageForInterval(db: DB, faculty: Faculty, utcStart: number, utcEnd: number, idx: AvailabilityIndex = availabilityRecords(db, faculty.id)): Coverage {
  const cov: Coverage = { available: 0, tentative: 0, unavailable: 0, undeclared: 0, total: Math.max(0, utcEnd - utcStart) };
  let cursor = utcStart;
  while (cursor < utcEnd) {
    const l = utcToLocal(cursor, faculty.timeZone);
    const dayStartLocal = minutesOf(l.time);
    const remainingToday = 1440 - dayStartLocal;
    const chunkEnd = Math.min(utcEnd, cursor + remainingToday);
    const a = dayStartLocal;
    const b = a + (chunkEnd - cursor);
    const day = resolveDay(db, faculty, l.date, idx);
    let covered = 0;
    for (const s of day.segments) {
      const o = Math.max(0, Math.min(b, s.end) - Math.max(a, s.start));
      if (o > 0) {
        cov[s.status] += o;
        covered += o;
      }
    }
    cov.undeclared += b - a - covered;
    cursor = chunkEnd;
  }
  return cov;
}

// ─── Bookings ─────────────────────────────────────────────────────────────────

export function slotInterval(s: BookingSlot) {
  return { start: localToUtc(s.date, s.start, s.timeZone), end: localToUtc(s.date, s.end, s.timeZone) };
}

export type BookingView = FacultyBooking & {
  startDate: ISODate;
  endDate: ISODate;
  days: number;
  expired: boolean;
  expiringSoon: boolean;
  daysToExpiry?: number;
  past: boolean;
};

export function bookingView(b: FacultyBooking, today = DEMO_TODAY): BookingView {
  const dates = [...new Set(b.slots.map((s) => s.date))].sort();
  const startDate = dates[0] ?? today;
  const endDate = dates[dates.length - 1] ?? today;
  const daysToExpiry = b.holdExpiresOn ? diffDays(b.holdExpiresOn, today) : undefined;
  const isHold = b.status === 'tentative_hold';
  return {
    ...b,
    startDate,
    endDate,
    days: dates.length,
    expired: isHold && daysToExpiry !== undefined && daysToExpiry < 0,
    expiringSoon: isHold && daysToExpiry !== undefined && daysToExpiry >= 0 && daysToExpiry <= 5,
    daysToExpiry,
    past: endDate < today,
  };
}

export function bookingsFor(db: DB, filter: { facultyId?: ID; programmeId?: ID; statuses?: BookingLifecycleStatus[] } = {}): BookingView[] {
  return db.facultyBookings
    .filter((b) => (!filter.facultyId || b.facultyId === filter.facultyId) && (!filter.programmeId || b.programmeId === filter.programmeId) && (!filter.statuses || filter.statuses.includes(b.status)))
    .map((b) => bookingView(b))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
}

// ─── Conflict detection ───────────────────────────────────────────────────────

export type ProposedBooking = { id?: ID; facultyId: ID; programmeId: ID; slots: BookingSlot[] };

function overlaps(a: BookingSlot, b: BookingSlot, sameLocation: boolean) {
  const ai = slotInterval(a);
  const bi = slotInterval(b);
  if (ai.start < bi.end && bi.start < ai.end) return true;
  // Teaching in person in two different places on the same day is not possible either.
  return !sameLocation && a.delivery === 'in_person' && b.delivery === 'in_person' && a.date === b.date;
}

const name = (f: Faculty) => `${f.honorific} ${f.name}`;

/**
 * Every conflict for a booking (stored or proposed): availability, other holds, confirmed
 * bookings and time zones. Pure: the caller decides what blocks an action.
 */
export function conflictsForBooking(db: DB, proposal: ProposedBooking, today = DEMO_TODAY): SchedulingConflict[] {
  const faculty = db.faculty.find((f) => f.id === proposal.facultyId);
  if (!faculty) return [];
  const idx = availabilityRecords(db, faculty.id);
  const programme = db.programmes.find((p) => p.id === proposal.programmeId);
  const out: SchedulingConflict[] = [];
  const others = db.facultyBookings.filter((b) => b.facultyId === faculty.id && b.id !== proposal.id && ACTIVE_BOOKING.includes(b.status));
  const bid = proposal.id ?? 'new';

  for (const s of proposal.slots) {
    if (s.date < today) continue;
    const iv = slotInterval(s);
    const local = utcToLocal(iv.start, faculty.timeZone);
    const localEnd = utcToLocal(iv.end, faculty.timeZone);
    const localLabel = `${local.time}–${localEnd.time} ${local.abbr}`;
    const when = `${formatDate(s.date, { weekday: true, year: false })}, ${s.start}–${s.end}`;
    const sameZone = s.timeZone === faculty.timeZone;

    // 1. Declared availability
    let unavailable = false;
    let tentative = false;
    let undeclared = false;
    let note: string | undefined;
    if (s.delivery === 'remote' || sameZone) {
      const cov = coverageForInterval(db, faculty, iv.start, iv.end, idx);
      unavailable = cov.unavailable > 0;
      tentative = !unavailable && cov.tentative > 0;
      undeclared = !unavailable && !tentative && cov.undeclared > 0;
      note = resolveDay(db, faculty, local.date, idx).note;
    } else {
      // Travelling to teach in person: what matters is whether the day is free.
      const day = resolveDay(db, faculty, s.date, idx);
      unavailable = day.status === 'unavailable';
      tentative = day.status === 'tentative';
      undeclared = day.status === 'undeclared';
      note = day.note;
    }
    if (unavailable) {
      out.push({
        id: `availability:${bid}:${s.id}`, kind: 'availability', severity: 'warning', facultyId: faculty.id, bookingId: proposal.id, slotId: s.id, date: s.date,
        title: `${name(faculty)} is unavailable`,
        detail: `${when}${s.delivery === 'remote' || sameZone ? ` (${localLabel} local)` : ''} falls in a period marked unavailable${note ? ` — ${note}` : ''}.`,
        suggestions: ['Choose different dates or times', `Ask ${faculty.honorific} ${faculty.name.split(' ').slice(-1)[0]} to review their availability`, 'Proceed only with a recorded reason'],
      });
    } else if (tentative) {
      out.push({
        id: `availability:${bid}:${s.id}`, kind: 'availability', severity: 'info', facultyId: faculty.id, bookingId: proposal.id, slotId: s.id, date: s.date,
        title: 'Tentatively available only',
        detail: `${name(faculty)} marked ${when} as tentatively available${note ? ` (${note})` : ''}. Confirm with them before relying on it.`,
        suggestions: ['Confirm the time directly with the faculty member'],
      });
    } else if (undeclared) {
      out.push({
        id: `availability:${bid}:${s.id}`, kind: 'availability', severity: 'info', facultyId: faculty.id, bookingId: proposal.id, slotId: s.id, date: s.date,
        title: 'No availability declared',
        detail: `${name(faculty)} has not declared availability for ${when}${s.delivery === 'remote' ? ` (${localLabel} local)` : ''}.`,
        suggestions: ['Ask the faculty member to update their calendar'],
      });
    }

    // 2. Time zone (only when teaching remotely from home)
    if (s.delivery === 'remote') {
      const wh = faculty.workingHours;
      const crossesMidnight = local.date !== localEnd.date && localEnd.time !== '00:00';
      if (crossesMidnight || local.time < wh.start || (localEnd.time > wh.end && !crossesMidnight) || localEnd.time === '00:00') {
        out.push({
          id: `time_zone:${bid}:${s.id}`, kind: 'time_zone', severity: 'warning', facultyId: faculty.id, bookingId: proposal.id, slotId: s.id, date: s.date,
          title: `${localLabel} for ${faculty.honorific} ${faculty.name.split(' ').slice(-1)[0]}`,
          detail: `${when} ${s.timeZone.split('/')[1].replace('_', ' ')} time is ${local.date !== s.date ? `${formatDate(local.date, { weekday: true, year: false })} ` : ''}${localLabel} in ${faculty.location.split(',')[0]}, outside their usual teaching hours (${wh.start}–${wh.end}).`,
          suggestions: [`Move the session so it starts after ${wh.start} ${local.abbr}`, 'Confirm the faculty member is willing to teach at this hour'],
        });
      }
    }

    // 3. Other bookings
    for (const o of others) {
      const other = o.slots.find((x) => x.date >= today && overlaps(s, x, o.programmeId === proposal.programmeId || x.timeZone === s.timeZone));
      if (!other) continue;
      const op = db.programmes.find((p) => p.id === o.programmeId);
      const confirmed = o.status === 'confirmed';
      out.push({
        id: `${confirmed ? 'confirmed_booking' : 'tentative_booking'}:${bid}:${s.id}:${o.id}`,
        kind: confirmed ? 'confirmed_booking' : 'tentative_booking',
        severity: confirmed ? 'blocking' : 'warning',
        facultyId: faculty.id, bookingId: proposal.id, otherBookingId: o.id, slotId: s.id, date: s.date,
        title: confirmed ? `Already confirmed for ${op?.shortName ?? 'another programme'}` : `Overlaps a tentative hold for ${op?.shortName ?? 'another programme'}`,
        detail: `${when}${programme ? ` (${programme.shortName})` : ''} overlaps ${op?.name ?? 'another programme'} on ${formatDate(other.date, { weekday: true, year: false })}, ${other.start}–${other.end} ${other.timeZone.split('/')[1].replace('_', ' ')} time.`,
        suggestions: confirmed
          ? ['Choose different dates', `Change or release the ${op?.shortName ?? ''} booking first`]
          : [`Review the ${op?.shortName ?? 'other'} hold`, 'Release one of the holds', 'Keep both for internal review with a recorded reason'],
      });
    }
  }
  // Collapse duplicate availability notes for multi-day holds to one per kind+day already unique by slot id.
  return out;
}

/** Highest severity across conflicts. */
export function worstSeverity(list: SchedulingConflict[]): ConflictSeverity | 'none' {
  if (list.some((c) => c.severity === 'blocking')) return 'blocking';
  if (list.some((c) => c.severity === 'warning')) return 'warning';
  if (list.some((c) => c.severity === 'info')) return 'info';
  return 'none';
}

/** Conflicts that a person must explicitly resolve before the action can go ahead. */
export function needsResolution(list: SchedulingConflict[], overrides: { kind: ConflictKind }[] = []) {
  return list.filter((c) => c.severity === 'warning' && !overrides.some((o) => o.kind === c.kind));
}

export type ConflictSummary = { conflicts: SchedulingConflict[]; byFaculty: Record<ID, SchedulingConflict[]>; byBooking: Record<ID, SchedulingConflict[]> };

/**
 * All current conflicts across active future bookings. Booking-vs-booking pairs are
 * reported once; overrides a person recorded are hidden.
 */
export function allConflicts(db: DB, today = DEMO_TODAY): ConflictSummary {
  const conflicts: SchedulingConflict[] = [];
  const seenPairs = new Set<string>();
  for (const b of db.facultyBookings) {
    if (!ACTIVE_BOOKING.includes(b.status)) continue;
    if (!b.slots.some((s) => s.date >= today)) continue;
    for (const c of conflictsForBooking(db, { id: b.id, facultyId: b.facultyId, programmeId: b.programmeId, slots: b.slots }, today)) {
      if (c.severity === 'info') continue;
      if (b.overrides.some((o) => o.kind === c.kind)) continue;
      if (c.otherBookingId) {
        const key = [b.id, c.otherBookingId].sort().join('|') + c.date;
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
      }
      conflicts.push(c);
    }
  }
  const byFaculty: Record<ID, SchedulingConflict[]> = {};
  const byBooking: Record<ID, SchedulingConflict[]> = {};
  for (const c of conflicts) {
    (byFaculty[c.facultyId] ??= []).push(c);
    if (c.bookingId) (byBooking[c.bookingId] ??= []).push(c);
    if (c.otherBookingId) (byBooking[c.otherBookingId] ??= []).push(c);
  }
  return { conflicts, byFaculty, byBooking };
}

// ─── Outlook, matrix, workload ───────────────────────────────────────────────

export type Outlook = { label: 'Available' | 'Limited' | 'Unavailable' | 'Not declared'; tone: 'success' | 'warning' | 'danger' | 'neutral'; availableDays: number; tentativeDays: number; unavailableDays: number; bookedDays: number; freeDays: number };

/** Directory-level summary for the next N days, derived from declarations and confirmed bookings. */
export function availabilityOutlook(db: DB, faculty: Faculty, from: ISODate = DEMO_TODAY, days = 30): Outlook {
  const to = addDays(from, days - 1);
  const summaries = resolveRange(db, faculty, from, to);
  const booked = new Set(db.facultyBookings.filter((b) => b.facultyId === faculty.id && b.status === 'confirmed').flatMap((b) => b.slots.map((s) => s.date)).filter((d) => d >= from && d <= to));
  const availableDays = summaries.filter((s) => s.status === 'available' || s.status === 'partial').length;
  const tentativeDays = summaries.filter((s) => s.status === 'tentative').length;
  const unavailableDays = summaries.filter((s) => s.status === 'unavailable').length;
  const freeDays = summaries.filter((s) => (s.status === 'available' || s.status === 'partial') && !booked.has(s.date)).length;
  const declared = availableDays + tentativeDays + unavailableDays;
  let label: Outlook['label'] = 'Unavailable';
  let tone: Outlook['tone'] = 'danger';
  if (!declared) {
    label = 'Not declared';
    tone = 'neutral';
  } else if (freeDays >= Math.max(1, Math.round(days / 3))) {
    label = 'Available';
    tone = 'success';
  } else if (freeDays + tentativeDays >= Math.max(1, Math.round(days / 10))) {
    label = 'Limited';
    tone = 'warning';
  }
  return { label, tone, availableDays, tentativeDays, unavailableDays, bookedDays: booked.size, freeDays };
}

export type MatrixCell = {
  date: ISODate;
  day: DaySummary;
  bookings: { booking: FacultyBooking; status: BookingLifecycleStatus; programmeShort: string }[];
  conflict: boolean;
};

export function availabilityMatrix(db: DB, facultyIds: ID[], dates: ISODate[], conflicts = allConflicts(db)): Record<ID, MatrixCell[]> {
  const out: Record<ID, MatrixCell[]> = {};
  for (const fid of facultyIds) {
    const f = db.faculty.find((x) => x.id === fid);
    if (!f) continue;
    const idx = availabilityRecords(db, fid);
    const active = db.facultyBookings.filter((b) => b.facultyId === fid && ACTIVE_BOOKING.includes(b.status));
    const conflictDates = new Set((conflicts.byFaculty[fid] ?? []).map((c) => c.date));
    out[fid] = dates.map((d) => ({
      date: d,
      day: resolveDay(db, f, d, idx),
      bookings: active.filter((b) => b.slots.some((s) => s.date === d)).map((b) => ({ booking: b, status: b.status, programmeShort: db.programmes.find((p) => p.id === b.programmeId)?.shortName ?? '' })),
      conflict: conflictDates.has(d),
    }));
  }
  return out;
}

export type Workload = {
  confirmedProgrammes: number;
  tentativeProgrammes: number;
  confirmedDays: number;
  tentativeDays: number;
  upcoming: BookingView[];
  availableDays: number;
  unavailableDays: number;
  declaredTentativeDays: number;
  conflicts: SchedulingConflict[];
  months: { key: string; label: string; confirmed: number; tentative: number }[];
};

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Workload for a date range. Counts commitments only; never rates the person. */
export function facultyWorkload(db: DB, faculty: Faculty, from: ISODate, to: ISODate, conflicts = allConflicts(db)): Workload {
  const mine = db.facultyBookings.filter((b) => b.facultyId === faculty.id && ACTIVE_BOOKING.includes(b.status));
  const inRange = (d: ISODate) => d >= from && d <= to;
  const conf = mine.filter((b) => b.status === 'confirmed' && b.slots.some((s) => inRange(s.date)));
  const tent = mine.filter((b) => b.status === 'tentative_hold' && b.slots.some((s) => inRange(s.date)));
  const confirmedDates = new Set(conf.flatMap((b) => b.slots.map((s) => s.date)).filter(inRange));
  const tentativeDates = new Set(tent.flatMap((b) => b.slots.map((s) => s.date)).filter(inRange));
  const days = resolveRange(db, faculty, from, to);
  const monthKeys: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (!monthKeys.includes(d.slice(0, 7))) monthKeys.push(d.slice(0, 7));
  return {
    confirmedProgrammes: new Set(conf.map((b) => b.programmeId)).size,
    tentativeProgrammes: new Set(tent.map((b) => b.programmeId)).size,
    confirmedDays: confirmedDates.size,
    tentativeDays: tentativeDates.size,
    upcoming: mine.map((b) => bookingView(b)).filter((b) => b.endDate >= DEMO_TODAY).sort((a, b) => a.startDate.localeCompare(b.startDate)),
    availableDays: days.filter((d) => d.status === 'available' || d.status === 'partial').length,
    unavailableDays: days.filter((d) => d.status === 'unavailable').length,
    declaredTentativeDays: days.filter((d) => d.status === 'tentative').length,
    conflicts: conflicts.byFaculty[faculty.id] ?? [],
    months: monthKeys.map((k) => ({
      key: k,
      label: MONTH_SHORT[Number(k.slice(5, 7)) - 1],
      confirmed: [...confirmedDates].filter((d) => d.startsWith(k)).length,
      tentative: [...tentativeDates].filter((d) => d.startsWith(k)).length,
    })),
  };
}

/** Blocked (unavailable) periods that overlap a date range — replaces the old flat list. */
export function unavailablePeriods(db: DB, facultyId: ID, from: ISODate, to: ISODate) {
  return db.availabilityBlocks.filter((b) => b.facultyId === facultyId && b.status === 'unavailable' && b.startDate <= to && b.endDate >= from).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** Upcoming named blocks (vacation, travel, personal) and tentative periods for lists. */
export function upcomingBlocks(db: DB, facultyId: ID, today = DEMO_TODAY) {
  return db.availabilityBlocks.filter((b) => b.facultyId === facultyId && b.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate));
}
