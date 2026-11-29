/**
 * Invariant checks for the faculty availability and booking engine (no UI, no network).
 * Run: npm run test:availability
 */
import { allConflicts, availabilityOutlook, conflictsForBooking, facultyWorkload, resolveDay, resolveRange } from '@/data/availability';
import { createInitialDB } from '@/data/mock';
import type { BookingSlot, FacultyBooking } from '@/data/models';
import { localToUtc, transitionsInYear, utcToLocal } from '@/utils/timezones';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const db = createInitialDB();
const fac = (id: string) => db.faculty.find((f) => f.id === id)!;
const slot = (date: string, start: string, end: string, timeZone: BookingSlot['timeZone'], delivery: BookingSlot['delivery'] = 'in_person'): BookingSlot => ({ id: `t-${date}-${start}`, date, start, end, timeZone, delivery });

// ─── Time zones and daylight saving ───────────────────────────────────────────
const london = transitionsInYear('Europe/London', 2027).map((t) => t.date);
check('London DST 2027 starts 28 Mar and ends 31 Oct', london.join(',') === '2027-03-28,2027-10-31', london.join(','));
const ny = transitionsInYear('America/New_York', 2027).map((t) => t.date);
check('New York DST 2027 starts 14 Mar and ends 7 Nov', ny.join(',') === '2027-03-14,2027-11-07', ny.join(','));
const syd = transitionsInYear('Australia/Sydney', 2027).map((t) => t.date);
check('Sydney DST 2027 ends 4 Apr and starts 3 Oct', syd.join(',') === '2027-04-04,2027-10-03', syd.join(','));
check('Dubai has no DST', transitionsInYear('Asia/Dubai', 2027).length === 0);
const before = utcToLocal(localToUtc('2027-03-26', '09:00', 'Europe/London'), 'Asia/Dubai');
const after = utcToLocal(localToUtc('2027-03-29', '09:00', 'Europe/London'), 'Asia/Dubai');
check('09:00 London is 13:00 Dubai before the clocks change', before.time === '13:00', before.time);
check('09:00 London is 12:00 Dubai after the clocks change', after.time === '12:00', after.time);
const gap = utcToLocal(localToUtc('2027-03-28', '01:30', 'Europe/London'), 'Europe/London');
check('A time in the spring-forward gap resolves forward', gap.time === '02:30', gap.time);
const back = utcToLocal(localToUtc('2027-10-31', '01:30', 'Europe/London'), 'Europe/London');
check('An ambiguous autumn time resolves to its first occurrence (BST)', back.abbr === 'BST', back.abbr);

// ─── Availability resolution ──────────────────────────────────────────────────
const vasquez = fac('f-vasquez');
const apr5 = resolveDay(db, vasquez, '2027-04-05');
check('Exception overrides the recurring pattern (Vasquez 5 Apr is tentative in the afternoon)', apr5.segments.some((s) => s.status === 'tentative'), apr5.status);
const range = resolveRange(db, vasquez, '2027-04-01', '2027-04-30');
check('resolveRange returns one summary per day', range.length === 30, String(range.length));
const undeclared = db.faculty.map((f) => resolveDay(db, f, '2027-12-25')).filter((d) => d.status === 'undeclared').length;
check('Days with no declaration stay "not declared" (never assumed available)', undeclared > 0, `${undeclared} faculty undeclared on 25 Dec`);
const outlook = availabilityOutlook(db, vasquez, '2027-03-29', 30);
check('Outlook counts declared days and keeps bookings separate', outlook.availableDays + outlook.tentativeDays + outlook.unavailableDays <= 30 && outlook.bookedDays >= 0, `${outlook.label}: ${outlook.availableDays} available, ${outlook.bookedDays} booked`);

// ─── Releasing a booking never changes declared availability ──────────────────
const hold = db.facultyBookings.find((b) => b.id === 'bk-hpl-2')!;
const goldberg = fac(hold.facultyId);
const dates = hold.slots.map((s) => s.date);
const beforeRelease = dates.map((d) => JSON.stringify(resolveDay(db, goldberg, d)));
const released = { ...db, facultyBookings: db.facultyBookings.map((b): FacultyBooking => (b.id === hold.id ? { ...b, status: 'released', releaseReason: 'test' } : b)) };
const afterRelease = dates.map((d) => JSON.stringify(resolveDay(released, goldberg, d)));
check('Releasing a hold leaves declared availability unchanged', beforeRelease.join() === afterRelease.join());
const unavailableFaculty = db.faculty.find((f) => db.availabilityBlocks.some((b) => b.facultyId === f.id && b.status === 'unavailable'));
if (unavailableFaculty) {
  const block = db.availabilityBlocks.find((b) => b.facultyId === unavailableFaculty.id && b.status === 'unavailable')!;
  const d = block.startDate;
  const withBooking = { ...db, facultyBookings: [...db.facultyBookings, { id: 'bk-test', facultyId: unavailableFaculty.id, programmeId: 'p-hpl', role: 'Faculty', status: 'released', slots: [slot(d, '09:00', '17:00', unavailableFaculty.timeZone)], createdBy: 's-daniel', createdAt: '2027-03-29T08:00', overrides: [] } as FacultyBooking] };
  check('A released booking on an unavailable day stays unavailable', resolveDay(withBooking, unavailableFaculty, d).status === 'unavailable', `${unavailableFaculty.id} ${d}`);
}

// ─── Conflict detection ───────────────────────────────────────────────────────
const all = allConflicts(db);
const thorne = all.conflicts.filter((c) => c.facultyId === 'f-thorne' && c.kind === 'confirmed_booking');
check('Seeded confirmed-vs-confirmed conflict is detected (Thorne, 14 Apr)', thorne.length > 0 && thorne.every((c) => c.severity === 'blocking'), thorne.map((c) => c.date).join(','));
check('Booking pairs are reported once', new Set(all.conflicts.map((c) => c.id)).size === all.conflicts.length);
check('Info-level items are not counted as conflicts', all.conflicts.every((c) => c.severity !== 'info'));
const tz = all.conflicts.filter((c) => c.kind === 'time_zone' && c.facultyId === 'f-watanabe');
check('Time-zone conflict detected for a remote session at night (Watanabe)', tz.length > 0, tz.map((c) => c.date).join(','));
const holdOverlap = all.conflicts.filter((c) => c.kind === 'tentative_booking' && c.facultyId === 'f-vasquez');
check('Tentative overlap is a warning, not a block (Vasquez HPL vs PSL)', holdOverlap.length > 0 && holdOverlap.every((c) => c.severity === 'warning'));
const clean = conflictsForBooking(db, { facultyId: 'f-nwosu', programmeId: 'p-hpl', slots: [slot('2027-06-08', '09:00', '17:00', 'Asia/Dubai')] }).filter((c) => c.severity !== 'info');
check('A free, available slot has no conflicts', clean.length === 0, clean.map((c) => c.kind).join(','));
const thorneElp = db.facultyBookings.find((b) => b.facultyId === 'f-thorne' && b.status === 'confirmed')!;
const proposal = conflictsForBooking(db, { facultyId: 'f-thorne', programmeId: 'p-psl', slots: thorneElp.slots.slice(0, 1) });
check('A new booking over a confirmed booking is blocking', proposal.some((c) => c.kind === 'confirmed_booking' && c.severity === 'blocking'));
const outsideHours = conflictsForBooking(db, { facultyId: 'f-watanabe', programmeId: 'p-cfo', slots: [slot('2027-09-13', '15:00', '17:00', 'Europe/London', 'remote')] });
check('Remote slot outside working hours raises a time-zone conflict', outsideHours.some((c) => c.kind === 'time_zone'));

// ─── Workload is counts only ──────────────────────────────────────────────────
const w = facultyWorkload(db, vasquez, '2027-03-29', '2027-09-30', all);
const keys = Object.keys(w);
check('Workload exposes counts, not ratings', !keys.some((k) => /rating|score|quality/i.test(k)), keys.join(','));
check('Workload separates confirmed and tentative days', typeof w.confirmedDays === 'number' && typeof w.tentativeDays === 'number', `${w.confirmedDays} confirmed / ${w.tentativeDays} tentative`);

// ─── Data model separation ────────────────────────────────────────────────────
const bookingStatuses = new Set(db.facultyBookings.map((b) => b.status));
check('Booking lifecycle uses its own statuses', [...bookingStatuses].every((s) => ['tentative_hold', 'confirmed', 'released', 'cancelled'].includes(s)), [...bookingStatuses].join(','));
check('Every availability record carries a time zone', [...db.availabilityRules, ...db.availabilityExceptions, ...db.availabilityBlocks].every((r) => !!r.timeZone));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
