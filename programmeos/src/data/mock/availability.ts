import type {
  AvailabilityBlock,
  AvailabilityException,
  AvailabilityRule,
  BookingHistoryEntry,
  BookingSlot,
  FacultyAssignment,
  FacultyBooking,
  ID,
  Programme,
  Session,
} from '../models';

/**
 * Declared faculty availability and programme bookings for the sample scenario
 * (today is Monday 29 March 2027).
 *
 * Availability is what each instructor has told us (recurring patterns, date exceptions and
 * one-off periods). Bookings are what Emeritus has reserved. They are separate on purpose:
 * releasing a hold never changes what the instructor declared.
 */

const R = (id: string, facultyId: string, status: AvailabilityRule['status'], weekdays: number[], start: string, end: string, timeZone: AvailabilityRule['timeZone'], label: string, extra: Partial<AvailabilityRule> = {}): AvailabilityRule => ({
  id, facultyId, status, weekdays, start, end, timeZone, label, validFrom: '2027-01-04', updatedBy: facultyId, updatedAt: '2027-01-04T09:00', ...extra,
});

export const availabilityRules: AvailabilityRule[] = [
  R('ar-vasquez-1', 'f-vasquez', 'available', [1, 2, 3, 4], '09:00', '17:00', 'Europe/London', 'Teaching days'),
  R('ar-vasquez-2', 'f-vasquez', 'tentative', [5], '09:00', '13:00', 'Europe/London', 'Friday mornings (to confirm)'),
  R('ar-thorne-1', 'f-thorne', 'available', [1, 2, 3, 4, 5], '08:00', '18:00', 'Asia/Singapore', 'Weekdays'),
  R('ar-nwosu-1', 'f-nwosu', 'available', [2, 3, 4], '09:00', '17:00', 'Europe/London', 'Tue–Thu'),
  R('ar-nwosu-2', 'f-nwosu', 'tentative', [1], '13:00', '17:00', 'Europe/London', 'Monday afternoons'),
  R('ar-watanabe-1', 'f-watanabe', 'available', [1, 2, 3, 4, 5], '09:00', '18:00', 'Asia/Tokyo', 'Weekdays'),
  R('ar-laurent-1', 'f-laurent', 'available', [1, 3, 4], '10:00', '17:00', 'Europe/Paris', 'Mon, Wed, Thu'),
  R('ar-laurent-2', 'f-laurent', 'tentative', [5], '10:00', '14:00', 'Europe/Paris', 'Friday mornings'),
  R('ar-qureshi-1', 'f-qureshi', 'available', [0, 1, 2, 3, 4], '09:00', '16:00', 'Asia/Riyadh', 'Sun–Thu'),
  // The two patterns from the brief: every Monday 09:00–15:00, every Wednesday 10:00–17:00 (New York).
  R('ar-goldberg-1', 'f-goldberg', 'available', [1], '09:00', '15:00', 'America/New_York', 'Mondays'),
  R('ar-goldberg-2', 'f-goldberg', 'available', [3], '10:00', '17:00', 'America/New_York', 'Wednesdays'),
  R('ar-goldberg-3', 'f-goldberg', 'tentative', [2, 4], '09:00', '12:00', 'America/New_York', 'Tue & Thu mornings'),
  R('ar-herrera-1', 'f-herrera', 'available', [1, 2, 3, 4, 5], '09:00', '17:00', 'Europe/Madrid', 'Weekdays only'),
  R('ar-sharma-1', 'f-sharma', 'available', [1, 2, 3, 4, 5], '10:00', '20:00', 'Asia/Kolkata', 'Weekdays'),
  R('ar-sharma-2', 'f-sharma', 'tentative', [6], '10:00', '13:00', 'Asia/Kolkata', 'Saturday mornings'),
  R('ar-bennett-1', 'f-bennett', 'available', [0, 1, 2, 3, 4], '08:00', '18:00', 'Asia/Dubai', 'Sun–Thu'),
  R('ar-lindqvist-1', 'f-lindqvist', 'available', [1, 2, 3, 4], '07:00', '16:00', 'Europe/Stockholm', 'Mon–Thu'),
  R('ar-lindqvist-2', 'f-lindqvist', 'tentative', [5], '09:00', '13:00', 'Europe/Stockholm', 'Fridays'),
  // Declared only from April — March shows as "not declared".
  R('ar-elidrissi-1', 'f-elidrissi', 'available', [1, 2, 3, 4, 5], '09:00', '17:00', 'Africa/Tunis', 'Weekdays', { validFrom: '2027-04-01', updatedAt: '2027-03-24T10:15' }),
  R('ar-liu-1', 'f-liu', 'available', [1, 2, 3, 4, 5], '08:00', '17:00', 'Australia/Sydney', 'Weekdays'),
];

const X = (id: string, facultyId: string, date: string, kind: AvailabilityException['kind'], timeZone: AvailabilityException['timeZone'], extra: Partial<AvailabilityException>): AvailabilityException => ({
  id, facultyId, date, kind, timeZone, updatedBy: facultyId, updatedAt: '2027-03-15T09:00', ...extra,
});

export const availabilityExceptions: AvailabilityException[] = [
  X('ax-vasquez-1', 'f-vasquez', '2027-04-05', 'replace', 'Europe/London', { ruleId: 'ar-vasquez-1', status: 'tentative', start: '13:00', end: '17:00', note: 'Faculty board in the morning' }),
  X('ax-vasquez-2', 'f-vasquez', '2027-06-21', 'remove', 'Europe/London', { ruleId: 'ar-vasquez-1', note: 'Graduation day at Halden' }),
  X('ax-lindqvist-1', 'f-lindqvist', '2027-04-15', 'remove', 'Europe/Stockholm', { note: 'Thesis defence' }),
  X('ax-goldberg-1', 'f-goldberg', '2027-04-21', 'replace', 'America/New_York', { ruleId: 'ar-goldberg-2', status: 'available', start: '13:00', end: '18:00', note: 'Afternoon only this week' }),
  X('ax-nwosu-1', 'f-nwosu', '2027-04-08', 'replace', 'Europe/London', { status: 'unavailable', allDay: true, note: 'Audit committee' }),
];

const B = (id: string, facultyId: string, status: AvailabilityBlock['status'], kind: AvailabilityBlock['kind'], startDate: string, endDate: string, timeZone: AvailabilityBlock['timeZone'], title: string, extra: Partial<AvailabilityBlock> = {}): AvailabilityBlock => ({
  id, facultyId, status, kind, startDate, endDate, allDay: true, timeZone, title, updatedBy: facultyId, updatedAt: '2027-02-10T09:00', ...extra,
});

export const availabilityBlocks: AvailabilityBlock[] = [
  B('ab-vasquez-1', 'f-vasquez', 'unavailable', 'personal', '2027-05-03', '2027-05-14', 'Europe/London', 'Teaching commitments at Halden'),
  B('ab-vasquez-2', 'f-vasquez', 'unavailable', 'vacation', '2027-08-02', '2027-08-20', 'Europe/London', 'Summer leave'),
  B('ab-vasquez-3', 'f-vasquez', 'available', 'availability', '2027-06-07', '2027-06-11', 'Europe/London', 'Free for Gulf programmes this week', { updatedAt: '2027-03-20T18:05' }),
  B('ab-thorne-1', 'f-thorne', 'tentative', 'personal', '2027-06-07', '2027-06-11', 'Asia/Singapore', 'Possible consulting engagement'),
  B('ab-thorne-2', 'f-thorne', 'unavailable', 'travel', '2027-07-05', '2027-07-16', 'Asia/Singapore', 'Family travel'),
  B('ab-nwosu-1', 'f-nwosu', 'unavailable', 'vacation', '2027-07-26', '2027-08-13', 'Europe/London', 'Summer leave'),
  B('ab-watanabe-1', 'f-watanabe', 'unavailable', 'travel', '2027-04-26', '2027-04-30', 'Asia/Tokyo', 'Conference keynote, Osaka'),
  B('ab-goldberg-1', 'f-goldberg', 'unavailable', 'travel', '2027-05-17', '2027-05-28', 'America/New_York', 'Sabbatical research trip'),
  B('ab-goldberg-2', 'f-goldberg', 'available', 'availability', '2027-06-07', '2027-06-11', 'America/New_York', 'Available for international travel', { updatedAt: '2027-03-18T14:30' }),
  B('ab-herrera-1', 'f-herrera', 'unavailable', 'vacation', '2027-08-02', '2027-08-27', 'Europe/Madrid', 'August leave'),
  B('ab-bennett-1', 'f-bennett', 'unavailable', 'personal', '2027-05-03', '2027-05-21', 'Asia/Dubai', 'Fully booked — coaching engagement'),
  B('ab-liu-1', 'f-liu', 'tentative', 'personal', '2027-06-07', '2027-06-11', 'Australia/Sydney', 'Possibly at a client offsite'),
  // Recent change that affects a confirmed booking (PSL opening session) — flagged for review.
  B('ab-qureshi-1', 'f-qureshi', 'unavailable', 'personal', '2027-06-07', '2027-06-07', 'Asia/Riyadh', 'Ministry briefing', { allDay: false, start: '08:00', end: '10:00', updatedAt: '2027-03-28T16:20' }),
  B('ab-sharma-1', 'f-sharma', 'tentative', 'travel', '2027-04-29', '2027-05-02', 'Asia/Kolkata', 'Possible early travel to Dubai'),
];

// ─── Pipeline programmes: tentative holds while the client decides ───────────

const slot = (id: string, date: string, start: string, end: string, timeZone: BookingSlot['timeZone'], delivery: BookingSlot['delivery'], label?: string): BookingSlot => ({ id, date, start, end, timeZone, delivery, label });

export const pipelineBookings: FacultyBooking[] = [
  {
    id: 'bk-hpl-1', facultyId: 'f-vasquez', programmeId: 'p-hpl', role: 'Lead Faculty', status: 'tentative_hold',
    slots: [slot('bs-hpl-1a', '2027-06-08', '09:00', '17:00', 'Asia/Dubai', 'in_person', 'Day 2 · Leading through uncertainty'), slot('bs-hpl-1b', '2027-06-09', '09:00', '17:00', 'Asia/Dubai', 'in_person', 'Day 3 · Executive presence')],
    notes: 'Meridian expects to confirm by 9 April. Elena prefers to arrive Monday evening. Overlaps her PSL request on 9 June — decide which takes priority before confirming.',
    holdExpiresOn: '2027-04-09', createdBy: 's-layla', createdAt: '2027-03-22T10:05', overrides: [],
  },
  {
    id: 'bk-hpl-2', facultyId: 'f-goldberg', programmeId: 'p-hpl', role: 'Faculty', status: 'tentative_hold',
    slots: [slot('bs-hpl-2a', '2027-06-09', '09:00', '13:00', 'Asia/Dubai', 'in_person', 'Negotiation lab')],
    notes: 'Rachel has kept 7–11 June open for travel.', holdExpiresOn: '2027-04-09', createdBy: 's-daniel', createdAt: '2027-03-22T11:20', overrides: [],
  },
  {
    id: 'bk-hpl-3', facultyId: 'f-bennett', programmeId: 'p-hpl', role: 'Coach', status: 'tentative_hold',
    slots: [slot('bs-hpl-3a', '2027-06-10', '13:00', '17:00', 'Asia/Dubai', 'in_person', 'Coaching circles')],
    holdExpiresOn: '2027-04-09', createdBy: 's-daniel', createdAt: '2027-03-22T11:24', overrides: [],
  },
  {
    id: 'bk-hpl-4', facultyId: 'f-liu', programmeId: 'p-hpl', role: 'Guest Speaker', status: 'tentative_hold',
    slots: [slot('bs-hpl-4a', '2027-06-07', '10:00', '11:30', 'Asia/Dubai', 'remote', 'Remote keynote: the energy transition')],
    notes: 'Remote from Sydney (16:00 AEST). Grace may be at a client offsite that week — she will confirm by 5 April.',
    holdExpiresOn: '2027-04-09', createdBy: 's-layla', createdAt: '2027-03-23T09:40', overrides: [],
  },
  {
    id: 'bk-cfo-1', facultyId: 'f-nwosu', programmeId: 'p-cfo', role: 'Lead Faculty', status: 'tentative_hold',
    slots: [slot('bs-cfo-1a', '2027-09-13', '09:00', '17:00', 'Asia/Singapore', 'in_person', 'Capital allocation'), slot('bs-cfo-1b', '2027-09-14', '09:00', '17:00', 'Asia/Singapore', 'in_person', 'The CFO as strategist')],
    notes: 'Atlas still negotiating scope. Amara is happy to hold until mid-May.', holdExpiresOn: '2027-05-14', createdBy: 's-yusuf', createdAt: '2027-03-25T08:30', overrides: [],
  },
  {
    id: 'bk-cfo-2', facultyId: 'f-lindqvist', programmeId: 'p-cfo', role: 'Faculty', status: 'tentative_hold',
    slots: [slot('bs-cfo-2a', '2027-09-15', '09:00', '13:00', 'Asia/Singapore', 'in_person', 'Financial risk across markets')],
    holdExpiresOn: '2027-03-26', createdBy: 's-yusuf', createdAt: '2027-03-12T15:00', overrides: [],
  },
];

// ─── Bookings derived from existing faculty assignments ──────────────────────

const READY: FacultyAssignment['status'][] = ['Confirmed', 'Contract Issued', 'Contracted'];

/** Explicit dates for assignments that have no sessions scheduled yet. */
const MANUAL_SLOTS: Record<ID, { date: string; start: string; end: string }[]> = {
  'fa-psl-2': [{ date: '2027-06-08', start: '09:00', end: '16:00' }, { date: '2027-06-09', start: '09:00', end: '16:00' }],
  'fa-psl-3': [{ date: '2027-06-09', start: '09:00', end: '12:00' }],
  'fa-ie-2': [{ date: '2027-02-01', start: '14:00', end: '15:30' }],
};

const HOLD_EXPIRY: Record<ID, string> = { 'fa-psl-2': '2027-04-01', 'fa-psl-3': '2027-04-02', 'fa-dte-3': '2027-04-05', 'fa-afl-2': '2027-04-07', 'fa-ai-2': '2027-04-06' };

const addDaysISO = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, dd + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
};
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDate = (d: string) => `${Number(d.slice(8, 10))} ${MONTH[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const isWeekend = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
  return w === 0 || w === 6;
};

function slotsFor(a: FacultyAssignment, sessions: Session[], p: Programme): BookingSlot[] {
  const mine = sessions.filter((s) => a.sessionIds.includes(s.id));
  const out: BookingSlot[] = [];
  if (mine.length) {
    for (const s of mine) {
      for (let d = s.date, i = 0; d <= s.endDate; d = addDaysISO(d, 1), i++) {
        out.push({ id: `bs-${a.id}-${s.id}-${i}`, date: d, start: s.start, end: s.end, timeZone: s.timeZone, delivery: s.deliveryMode === 'Virtual' ? 'remote' : 'in_person', sessionId: s.id, label: s.title });
      }
    }
    return out.sort((x, y) => x.date.localeCompare(y.date) || x.start.localeCompare(y.start));
  }
  const delivery = p.deliveryMode === 'Virtual' ? 'remote' : 'in_person';
  const manual = MANUAL_SLOTS[a.id];
  if (manual) return manual.map((m, i) => ({ id: `bs-${a.id}-${i}`, date: m.date, start: m.start, end: m.end, timeZone: p.timeZone, delivery }));
  // Otherwise reserve the first working days of the programme.
  let d = p.startDate;
  let i = 0;
  while (out.length < Math.max(1, Math.min(a.days, 5)) && d <= p.endDate) {
    if (!isWeekend(d) || p.timeZone === 'Asia/Riyadh') out.push({ id: `bs-${a.id}-${i++}`, date: d, start: '09:00', end: '17:00', timeZone: p.timeZone, delivery });
    d = addDaysISO(d, 1);
  }
  return out;
}

/** One booking per assignment: contracted/confirmed → Confirmed, requested → Tentative Hold, declined → Released. */
export function buildBookings(assignments: FacultyAssignment[], sessions: Session[], programmes: Programme[], dailyFee: (facultyId: ID) => number) {
  const bookings: FacultyBooking[] = [];
  const extraAssignments: FacultyAssignment[] = [];
  const history: BookingHistoryEntry[] = [];
  for (const a of assignments) {
    const p = programmes.find((x) => x.id === a.programmeId);
    if (!p) continue;
    const id = `bk-${a.id.replace(/^fa-/, '')}`;
    const createdAt = `${a.requestedOn}T09:00`;
    const manager = p.managerId;
    const base: FacultyBooking = { id, facultyId: a.facultyId, programmeId: a.programmeId, assignmentId: a.id, role: a.role, status: 'tentative_hold', slots: slotsFor(a, sessions, p), createdBy: 's-daniel', createdAt, overrides: [] };
    history.push({ id: `bh-${id}-1`, bookingId: id, at: createdAt, actorId: 's-daniel', action: 'created', toStatus: 'tentative_hold', detail: 'Tentative hold created from the teaching request' });
    if (READY.includes(a.status)) {
      const at = `${a.confirmedOn ?? a.requestedOn}T10:00`;
      bookings.push({ ...base, status: 'confirmed', confirmedBy: manager, confirmedAt: at });
      history.push({ id: `bh-${id}-2`, bookingId: id, at, actorId: manager, action: 'confirmed', fromStatus: 'tentative_hold', toStatus: 'confirmed', detail: 'Faculty booking confirmed' });
    } else if (a.status === 'Declined' || a.status === 'Withdrawn') {
      const at = `${addDaysISO(a.requestedOn, 3)}T12:00`;
      bookings.push({ ...base, status: 'released', releasedBy: 's-daniel', releasedAt: at, releaseReason: a.status === 'Declined' ? 'Faculty member declined the request' : 'Assignment withdrawn' });
      history.push({ id: `bh-${id}-2`, bookingId: id, at, actorId: 's-daniel', action: 'released', fromStatus: 'tentative_hold', toStatus: 'released', detail: a.status === 'Declined' ? 'Released: faculty member declined' : 'Released: assignment withdrawn' });
    } else {
      bookings.push({ ...base, holdExpiresOn: HOLD_EXPIRY[a.id] ?? addDaysISO(a.requestedOn, 14) });
    }
  }
  for (const b of pipelineBookings) {
    // Each pipeline hold has an engagement record (Proposed) so the programme's faculty list is complete.
    const days = new Set(b.slots.map((s) => s.date)).size;
    const assignmentId = `fa-${b.id.replace(/^bk-/, '')}`;
    extraAssignments.push({ id: assignmentId, facultyId: b.facultyId, programmeId: b.programmeId, sessionIds: [], role: b.role, status: 'Proposed', days, fee: days * dailyFee(b.facultyId), requestedOn: b.createdAt.slice(0, 10) });
    b.assignmentId = assignmentId;
    bookings.push(b);
    history.push({ id: `bh-${b.id}-1`, bookingId: b.id, at: b.createdAt, actorId: b.createdBy, action: 'created', toStatus: 'tentative_hold', detail: `Tentative hold created while the client decides${b.holdExpiresOn ? ` · expires ${niceDate(b.holdExpiresOn)}` : ''}` });
  }
  // A hold that has already been extended once, to show the audit trail.
  history.push({ id: 'bh-bk-cfo-1-2', bookingId: 'bk-cfo-1', at: '2027-03-27T14:10', actorId: 's-yusuf', action: 'extended', detail: 'Hold extended from 16 April to 14 May — Atlas asked for more time' });
  return { bookings, history: history.sort((x, y) => x.at.localeCompare(y.at)), extraAssignments };
}
