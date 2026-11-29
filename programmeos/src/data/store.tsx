import { createContext, useContext, useState, type ReactNode } from 'react';

import { addDays, DEMO_NOW, DEMO_TODAY, formatDate, formatRange } from '@/utils/dates';
import { newId } from '@/utils/format';

import { allConflicts, availabilityRecords, bookingView } from './availability';

import { createInitialDB, type CollectionKey, type DB, type RecordOf } from './mock';
import type {
  ActivityKind,
  ApprovalStatus,
  AppNotification,
  AvailabilityBlock,
  AvailabilityException,
  AvailabilityRule,
  AvailabilityStatus,
  BookingHistoryEntry,
  BookingSlot,
  BookingStatus,
  ConflictOverride,
  FacultyBooking,
  TimeOfDay,
  EnrollmentStatus,
  FacultyAssignment,
  ID,
  MaterialStatus,
  Programme,
  Session,
  Task,
  TaskStatus,
  TransactionStatus,
  TravelItinerary,
} from './models';

/**
 * Local, in-memory data store for the prototype.
 *
 * All mutations are immutable and go through named actions, mirroring the shape a future
 * API client would have (`actions.decideApproval(...)` → `POST /approvals/:id/decision`).
 * Nothing here talks to a network.
 */

type Updater<T> = Partial<T> | ((prev: T) => T);

function personLabel(db: DB, id: ID) {
  const s = db.staff.find((x) => x.id === id);
  if (s) return s.name;
  const f = db.faculty.find((x) => x.id === id);
  return f ? `${f.honorific} ${f.name}` : 'ProgrammeOS';
}

/**
 * Apply a change to a faculty member's declared availability, then tell the right people:
 * staff when the change creates a new conflict with a booking, and the faculty member when
 * staff changed their calendar on their behalf. Existing bookings are never altered.
 */
function withAvailabilityChange(db: DB, facultyId: ID, actor: ID, summary: string, mutate: (db: DB) => DB): DB {
  const before = new Set((allConflicts(db).byFaculty[facultyId] ?? []).map((c) => c.id));
  let next = mutate(db);
  const f = next.faculty.find((x) => x.id === facultyId);
  if (!f) return next;
  const fresh = (allConflicts(next).byFaculty[facultyId] ?? []).filter((c) => !before.has(c.id) && c.kind === 'availability');
  const notes: AppNotification[] = [];
  for (const c of fresh) {
    const b = next.facultyBookings.find((x) => x.id === c.bookingId);
    const p = next.programmes.find((x) => x.id === b?.programmeId);
    notes.push({ id: newId('n'), category: 'Faculty', title: `Availability change affects ${p?.shortName ?? 'a booking'}`, body: `${f.honorific} ${f.name}: ${c.detail}`, date: DEMO_NOW, read: false, programmeId: p?.id, route: b ? `/faculty-booking/${b.id}` : `/faculty/${f.id}/availability`, audience: 'staff', actorName: personLabel(next, actor) });
  }
  if (actor.startsWith('s-')) {
    notes.push({ id: newId('n'), category: 'Faculty', title: 'Your availability was updated', body: `${personLabel(next, actor)} updated your calendar: ${summary}.`, date: DEMO_NOW, read: false, route: '/fm/availability', audience: 'faculty', recipientId: facultyId, actorName: personLabel(next, actor) });
  }
  if (notes.length) next = { ...next, notifications: [...notes, ...next.notifications] };
  return next;
}

function makeActions(setDb: (fn: (db: DB) => DB) => void, getActor: () => ID) {
  const update = <K extends CollectionKey>(key: K, id: ID, patch: Updater<RecordOf<K>>) =>
    setDb((db) => ({
      ...db,
      [key]: (db[key] as RecordOf<K>[]).map((r) => (r.id === id ? (typeof patch === 'function' ? (patch as (p: RecordOf<K>) => RecordOf<K>)(r) : { ...r, ...patch }) : r)),
    }));

  const add = <K extends CollectionKey>(key: K, record: RecordOf<K>, opts: { append?: boolean } = {}) =>
    setDb((db) => ({ ...db, [key]: opts.append ? [...(db[key] as RecordOf<K>[]), record] : [record, ...(db[key] as RecordOf<K>[])] }));

  const remove = <K extends CollectionKey>(key: K, id: ID) =>
    setDb((db) => ({ ...db, [key]: (db[key] as RecordOf<K>[]).filter((r) => r.id !== id) }));

  const log = (programmeId: ID, kind: ActivityKind, text: string, actorId: ID = getActor()) =>
    add('activity', { id: newId('ac'), programmeId, kind, actorId, text, date: DEMO_NOW });

  const notify = (n: Omit<AppNotification, 'id' | 'date' | 'read'>) => add('notifications', { ...n, id: newId('n'), date: DEMO_NOW, read: false });

  return {
    update,
    add,
    remove,
    log,
    notify,

    reset: () => setDb(() => createInitialDB()),

    // ── Tasks
    setTaskStatus: (taskId: ID, status: TaskStatus) =>
      update('tasks', taskId, (t) => ({
        ...t,
        status,
        completedOn: status === 'Done' ? DEMO_TODAY : undefined,
        history: [...t.history, { id: newId('th'), date: DEMO_NOW, actorId: getActor(), text: `Status changed to ${status}` }],
      })),
    addTaskComment: (taskId: ID, text: string) =>
      update('tasks', taskId, (t) => ({ ...t, comments: [...t.comments, { id: newId('tc'), authorId: getActor(), date: DEMO_NOW, text }] })),
    createTask: (input: Pick<Task, 'title' | 'programmeId' | 'ownerId' | 'dueDate' | 'priority' | 'category'> & Partial<Task>) => {
      const id = newId('t');
      const task: Task = {
        id,
        description: '',
        status: 'To Do',
        dependsOn: [],
        attachmentIds: [],
        comments: [],
        createdOn: DEMO_TODAY,
        history: [{ id: newId('th'), date: DEMO_NOW, actorId: getActor(), text: 'Task created' }],
        ...input,
      };
      add('tasks', task);
      return id;
    },

    // ── Approvals (side effects propagate to the linked operational record)
    decideApproval: (approvalId: ID, outcome: Exclude<ApprovalStatus, 'Pending'>, note?: string) =>
      setDb((db) => {
        const actor = getActor();
        const approval = db.approvals.find((a) => a.id === approvalId);
        if (!approval) return db;
        let next: DB = {
          ...db,
          approvals: db.approvals.map((a) =>
            a.id === approvalId
              ? {
                  ...a,
                  status: outcome,
                  chain: a.chain.some((c) => c.status === 'Waiting')
                    ? a.chain.map((c, i, arr) => (i === arr.findIndex((x) => x.status === 'Waiting') ? { ...c, approverId: c.approverId, status: outcome, date: DEMO_TODAY, note } : c))
                    : [...a.chain, { approverId: actor, status: outcome, date: DEMO_TODAY, note }],
                }
              : a,
          ),
        };
        // Linked transaction
        const txId = approval.relatedRoute?.startsWith('/finance/transaction/') ? approval.relatedRoute.split('/').pop() : undefined;
        if (txId) {
          const status: TransactionStatus = outcome === 'Approved' ? 'Approved' : outcome === 'Rejected' ? 'Rejected' : 'Submitted';
          next = { ...next, transactions: next.transactions.map((t) => (t.id === txId ? { ...t, status } : t)) };
        }
        // Readiness side effects for ELP finance checklist
        if (outcome === 'Approved' && (approvalId === 'a-01' || approvalId === 'a-02')) {
          const itemId = approvalId === 'a-01' ? 'ri-elp-f4' : 'ri-elp-f5';
          next = {
            ...next,
            readiness: next.readiness.map((r) => (r.programmeId === 'p-elp' ? { ...r, categories: r.categories.map((c) => (c.items ? { ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, done: true } : it)) } : c)) } : r)),
          };
        }
        if (approval.kind === 'Material' && approval.relatedRoute?.startsWith('/material/')) {
          const mid = approval.relatedRoute.split('/').pop();
          const status: MaterialStatus = outcome === 'Approved' ? 'Approved' : 'Changes Requested';
          next = { ...next, materials: next.materials.map((m) => (m.id === mid ? { ...m, status } : m)) };
        }
        next = {
          ...next,
          activity: [{ id: newId('ac'), programmeId: approval.programmeId, kind: 'approval_granted', actorId: actor, text: `${outcome.toLowerCase()} “${approval.title}”`, date: DEMO_NOW }, ...next.activity],
        };
        return next;
      }),

    // ── Readiness
    toggleReadinessItem: (programmeId: ID, itemId: ID) =>
      setDb((db) => ({
        ...db,
        readiness: db.readiness.map((r) =>
          r.programmeId === programmeId ? { ...r, categories: r.categories.map((c) => (c.items ? { ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, done: !it.done } : it)) } : c)) } : r,
        ),
      })),
    setReadinessItem: (programmeId: ID, itemId: ID, done: boolean) =>
      setDb((db) => ({
        ...db,
        readiness: db.readiness.map((r) =>
          r.programmeId === programmeId ? { ...r, categories: r.categories.map((c) => (c.items ? { ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, done } : it)) } : c)) } : r,
        ),
      })),
    recordGoNoGo: (programmeId: ID, outcome: 'go' | 'no_go' | 'conditional', note?: string) => {
      setDb((db) => ({
        ...db,
        readiness: db.readiness.map((r) => (r.programmeId === programmeId ? { ...r, decision: { outcome, by: getActor(), date: DEMO_TODAY, note } } : r)),
        approvals: db.approvals.map((a) => (a.kind === 'Go / No-Go' && a.programmeId === programmeId ? { ...a, status: outcome === 'no_go' ? 'Rejected' : 'Approved', chain: a.chain.map((c) => ({ ...c, status: outcome === 'no_go' ? 'Rejected' : 'Approved', date: DEMO_TODAY })) } : a)),
        programmes: db.programmes.map((p) => (p.id === programmeId && outcome !== 'no_go' ? { ...p, stage: 'delivery_approval', status: { ...p.status, operational: 'Ready' } } : p)),
      }));
      log(programmeId, 'approval_granted', `recorded a ${outcome === 'go' ? 'Go' : outcome === 'no_go' ? 'No-Go' : 'Conditional Go'} decision`);
    },
    toggleLogisticsItem: (itemId: ID) => update('logisticsItems', itemId, (i) => ({ ...i, done: !i.done })),

    // ── Programmes
    createProgramme: (p: Programme) => {
      add('programmes', p);
      setDb((db) => ({
        ...db,
        readiness: [
          ...db.readiness,
          {
            programmeId: p.id,
            goNoGoDate: p.startDate,
            threshold: 90,
            categories: (['faculty', 'materials', 'hotel', 'participants', 'travel', 'venue', 'equipment'] as const).map((key) => ({
              key,
              ownerId: p.managerId,
              due: p.startDate,
              applicable: p.deliveryMode !== 'Virtual' || !['hotel', 'travel', 'venue'].includes(key),
            })).concat([
              { key: 'client' as never, ownerId: p.managerId, due: p.startDate, applicable: true, items: [{ id: newId('ri'), label: 'Programme design signed off by client', done: false, ownerId: p.managerId, due: p.startDate }] } as never,
              { key: 'finance' as never, ownerId: p.managerId, due: p.startDate, applicable: true, items: [{ id: newId('ri'), label: 'Programme budget approved', done: false, ownerId: 's-rajiv', due: p.startDate }] } as never,
            ]),
          },
        ],
      }));
      log(p.id, 'programme_created', `created the programme workspace${p.templateId ? ' from a workflow template' : ''}`);
    },
    updateProgramme: (id: ID, patch: Partial<Programme>) =>
      setDb((db) => {
        const before = db.programmes.find((p) => p.id === id);
        let next: DB = { ...db, programmes: db.programmes.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
        const datesChanged = before && ((patch.startDate && patch.startDate !== before.startDate) || (patch.endDate && patch.endDate !== before.endDate));
        if (before && datesChanged) {
          const range = formatRange(patch.startDate ?? before.startDate, patch.endDate ?? before.endDate);
          const affected = next.facultyBookings.filter((b) => b.programmeId === id && (b.status === 'tentative_hold' || b.status === 'confirmed'));
          next = {
            ...next,
            bookingHistory: [
              ...next.bookingHistory,
              ...affected.map((b): BookingHistoryEntry => ({ id: newId('bh'), bookingId: b.id, at: DEMO_NOW, actorId: getActor(), action: 'programme_dates_changed', detail: `Programme dates changed to ${range} — reserved dates need review` })),
            ],
            notifications: [
              ...affected.map((b): AppNotification => ({ id: newId('n'), category: 'Programme', title: 'Programme dates changed', body: `${before.name} now runs ${range}. Your ${b.status === 'confirmed' ? 'confirmed' : 'tentative'} dates will be reviewed with you.`, date: DEMO_NOW, read: false, programmeId: id, route: '/fm/assignments', audience: 'faculty', recipientId: b.facultyId })),
              ...next.notifications,
            ],
          };
        }
        return next;
      }),
    archiveProgramme: (id: ID, archived: boolean) => {
      update('programmes', id, { archived });
      log(id, 'status_changed', archived ? 'archived the programme' : 'restored the programme from the archive');
    },

    // ── Faculty
    assignFaculty: (a: Omit<FacultyAssignment, 'id'>) => {
      const id = newId('fa');
      add('facultyAssignments', { ...a, id });
      return id;
    },
    setAssignmentStatus: (id: ID, status: FacultyAssignment['status']) =>
      update('facultyAssignments', id, (a) => ({ ...a, status, confirmedOn: ['Confirmed', 'Contracted', 'Contract Issued'].includes(status) ? a.confirmedOn ?? DEMO_TODAY : a.confirmedOn })),

    // ── Academics
    setMaterialStatus: (id: ID, status: MaterialStatus, comment?: string) =>
      update('materials', id, (m) => ({
        ...m,
        status,
        learnerVisible: status === 'Published' ? true : m.learnerVisible,
        comments: comment ? [...m.comments, { id: newId('rc'), authorId: getActor(), date: DEMO_NOW, text: comment }] : m.comments,
      })),
    addMaterialVersion: (id: ID, stage: 'Draft' | 'Final' | 'Revised', note: string, authorName: string) =>
      update('materials', id, (m) => ({
        ...m,
        status: m.status === 'Not Submitted' || m.status === 'Changes Requested' || m.status === 'Draft' ? 'Submitted' : m.status,
        versions: [...m.versions, { id: newId('mv'), label: `v${m.versions.length + 1}`, stage, date: DEMO_TODAY, authorName, note, sizeKb: 2400 + m.versions.length * 120, pages: 24 }],
      })),

    // ── Learners
    setEnrollmentStatus: (id: ID, status: EnrollmentStatus) =>
      update('enrollments', id, (e) => ({
        ...e,
        status,
        registeredOn: ['Registered', 'Confirmed'].includes(status) ? e.registeredOn ?? DEMO_TODAY : e.registeredOn,
        requirementsComplete: ['Registered', 'Confirmed', 'Attending'].includes(status) ? true : e.requirementsComplete,
      })),
    recordAttendance: (sessionId: ID, learnerId: ID, status: 'Present' | 'Late' | 'Absent' | 'Excused') =>
      setDb((db) => {
        const existing = db.attendance.find((a) => a.sessionId === sessionId && a.learnerId === learnerId);
        return {
          ...db,
          attendance: existing
            ? db.attendance.map((a) => (a === existing ? { ...a, status } : a))
            : [...db.attendance, { id: newId('at'), sessionId, learnerId, status }],
        };
      }),

    // ── Logistics
    setBookingStatus: (id: ID, status: BookingStatus, confirmationNumber?: string) =>
      update('hotelBookings', id, (b) => ({ ...b, status, confirmationNumber: confirmationNumber ?? b.confirmationNumber })),
    setItineraryStatus: (id: ID, status: TravelItinerary['status']) => update('itineraries', id, { status }),

    // ── Scheduling
    createSession: (s: Omit<Session, 'id'>) => {
      const id = newId('ss');
      add('sessions', { ...s, id }, { append: true });
      log(s.programmeId, 'session_scheduled', `scheduled “${s.title}”`);
      return id;
    },

    // ── Finance
    setTransactionStatus: (id: ID, status: TransactionStatus) => update('transactions', id, { status }),

    // ── Faculty availability (declared by the faculty member, or by staff on their behalf)
    saveAvailabilityBlock: (input: Omit<AvailabilityBlock, 'id' | 'updatedBy' | 'updatedAt'> & { id?: ID }) =>
      setDb((db) =>
        withAvailabilityChange(db, input.facultyId, getActor(), `${input.id ? 'Updated' : 'Added'} ${input.title ?? 'an availability period'} (${formatRange(input.startDate, input.endDate)})`, (d) => {
          const rec: AvailabilityBlock = { ...input, id: input.id ?? newId('ab'), updatedBy: getActor(), updatedAt: DEMO_NOW };
          return { ...d, availabilityBlocks: input.id ? d.availabilityBlocks.map((x) => (x.id === input.id ? rec : x)) : [...d.availabilityBlocks, rec] };
        }),
      ),
    removeAvailabilityBlock: (id: ID) =>
      setDb((db) => {
        const b = db.availabilityBlocks.find((x) => x.id === id);
        if (!b) return db;
        return withAvailabilityChange(db, b.facultyId, getActor(), `Removed ${b.title ?? 'an availability period'} (${formatRange(b.startDate, b.endDate)})`, (d) => ({ ...d, availabilityBlocks: d.availabilityBlocks.filter((x) => x.id !== id) }));
      }),
    /**
     * Recurring patterns are versioned: editing a pattern that already applied in the past
     * closes it yesterday and starts the new version today, so history stays accurate.
     */
    saveAvailabilityRule: (input: Omit<AvailabilityRule, 'id' | 'updatedBy' | 'updatedAt'> & { id?: ID }) =>
      setDb((db) =>
        withAvailabilityChange(db, input.facultyId, getActor(), `${input.id ? 'Changed' : 'Added'} recurring availability`, (d) => {
          const now = { updatedBy: getActor(), updatedAt: DEMO_NOW };
          if (!input.id) return { ...d, availabilityRules: [...d.availabilityRules, { ...input, ...now, id: newId('ar') }] };
          const old = d.availabilityRules.find((r) => r.id === input.id);
          if (old && old.validFrom < DEMO_TODAY) {
            return {
              ...d,
              availabilityRules: [
                ...d.availabilityRules.map((r) => (r.id === old.id ? { ...r, validTo: addDays(DEMO_TODAY, -1) } : r)),
                { ...input, ...now, id: newId('ar'), validFrom: input.validFrom < DEMO_TODAY ? DEMO_TODAY : input.validFrom },
              ],
            };
          }
          return { ...d, availabilityRules: d.availabilityRules.map((r) => (r.id === input.id ? { ...r, ...input, ...now, id: r.id } : r)) };
        }),
      ),
    endAvailabilityRule: (id: ID) =>
      setDb((db) => {
        const r = db.availabilityRules.find((x) => x.id === id);
        if (!r) return db;
        return withAvailabilityChange(db, r.facultyId, getActor(), 'Removed a recurring availability pattern from today', (d) => ({
          ...d,
          availabilityRules: r.validFrom >= DEMO_TODAY ? d.availabilityRules.filter((x) => x.id !== id) : d.availabilityRules.map((x) => (x.id === id ? { ...x, validTo: addDays(DEMO_TODAY, -1) } : x)),
        }));
      }),
    /**
     * Set one date. If a recurring pattern applies, the change is stored as an exception that
     * overrides it; otherwise as a one-day period. 'clear' returns the date to the pattern
     * (or to "not declared").
     */
    setDayAvailability: (facultyId: ID, date: string, input: { status: AvailabilityStatus | 'clear' | 'remove_pattern'; allDay?: boolean; start?: TimeOfDay; end?: TimeOfDay; note?: string; kind?: AvailabilityBlock['kind'] }) =>
      setDb((db) => {
        const f = db.faculty.find((x) => x.id === facultyId);
        if (!f) return db;
        const label = input.status === 'clear' ? 'Reset' : input.status === 'remove_pattern' ? 'Removed the recurring pattern on' : `Marked ${input.status === 'tentative' ? 'tentatively available' : input.status}`;
        return withAvailabilityChange(db, facultyId, getActor(), `${label} ${formatDate(date, { weekday: true })}${input.allDay === false && input.start ? ` ${input.start}–${input.end}` : ''}`, (d) => {
          const idx = availabilityRecords(d, facultyId);
          const dayBlocks = idx.blocks.filter((b) => b.startDate === date && b.endDate === date);
          let next: DB = {
            ...d,
            availabilityExceptions: d.availabilityExceptions.filter((x) => !(x.facultyId === facultyId && x.date === date)),
            availabilityBlocks: d.availabilityBlocks.filter((b) => !dayBlocks.some((x) => x.id === b.id)),
          };
          if (input.status === 'clear') return next;
          const rulesToday = idx.rules.filter((r) => r.validFrom <= date && (!r.validTo || date <= r.validTo) && r.weekdays.includes(new Date(date + 'T12:00:00Z').getUTCDay()));
          const meta = { updatedBy: getActor(), updatedAt: DEMO_NOW };
          if (input.status === 'remove_pattern') {
            const ex: AvailabilityException = { id: newId('ax'), facultyId, date, kind: 'remove', timeZone: f.timeZone, note: input.note, ...meta };
            return { ...next, availabilityExceptions: [...next.availabilityExceptions, ex] };
          }
          if (rulesToday.length) {
            const ex: AvailabilityException = { id: newId('ax'), facultyId, date, kind: 'replace', status: input.status, allDay: input.allDay ?? true, start: input.start, end: input.end, timeZone: f.timeZone, note: input.note, ...meta };
            next = { ...next, availabilityExceptions: [...next.availabilityExceptions, ex] };
          } else {
            const blk: AvailabilityBlock = { id: newId('ab'), facultyId, status: input.status, kind: input.kind ?? (input.status === 'unavailable' ? 'personal' : 'availability'), startDate: date, endDate: date, allDay: input.allDay ?? true, start: input.start, end: input.end, timeZone: f.timeZone, title: input.note, ...meta };
            next = { ...next, availabilityBlocks: [...next.availabilityBlocks, blk] };
          }
          return next;
        });
      }),

    // ── Faculty bookings: Tentative Hold → Confirmed / Released / Cancelled (audited)
    createHold: (input: { facultyId: ID; programmeId: ID; role: FacultyBooking['role']; slots: BookingSlot[]; notes?: string; holdExpiresOn?: string; overrides?: ConflictOverride[] }) => {
      const id = newId('bk');
      setDb((db) => {
        const actor = getActor();
        const f = db.faculty.find((x) => x.id === input.facultyId);
        const p = db.programmes.find((x) => x.id === input.programmeId);
        if (!f || !p) return db;
        const days = new Set(input.slots.map((x) => x.date)).size;
        const assignmentId = newId('fa');
        const booking: FacultyBooking = { id, facultyId: f.id, programmeId: p.id, assignmentId, role: input.role, status: 'tentative_hold', slots: input.slots, notes: input.notes, holdExpiresOn: input.holdExpiresOn, createdBy: actor, createdAt: DEMO_NOW, overrides: (input.overrides ?? []).map((o) => ({ ...o, by: o.by || actor, at: DEMO_NOW })) };
        const v = bookingView(booking);
        const range = formatRange(v.startDate, v.endDate);
        const history: BookingHistoryEntry[] = [
          { id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: actor, action: 'created', toStatus: 'tentative_hold', detail: `Tentative hold created for ${range}${input.holdExpiresOn ? ` · expires ${formatDate(input.holdExpiresOn)}` : ''}` },
          ...(input.overrides ?? []).map((o): BookingHistoryEntry => ({ id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: actor, action: 'conflict_override', detail: `Accepted ${o.kind.replace('_', ' ')} conflict: ${o.reason}` })),
        ];
        return {
          ...db,
          facultyBookings: [...db.facultyBookings, booking],
          bookingHistory: [...db.bookingHistory, ...history],
          facultyAssignments: [
            ...db.facultyAssignments,
            { id: assignmentId, facultyId: f.id, programmeId: p.id, sessionIds: [...new Set(input.slots.map((x) => x.sessionId).filter((x): x is string => !!x))], role: input.role, status: 'Proposed', days, fee: days * f.dailyFee, requestedOn: DEMO_TODAY },
          ],
          notifications: [
            { id: newId('n'), category: 'Faculty', title: `New tentative hold: ${p.name}`, body: `You are tentatively reserved for ${range}${p.clientDecisionDue ? ` while the client decides (expected ${formatDate(p.clientDecisionDue, { year: false })})` : ''}. Nothing is confirmed yet.`, date: DEMO_NOW, read: false, programmeId: p.id, route: '/fm/assignments', audience: 'faculty', recipientId: f.id, actorName: personLabel(db, actor) },
            ...db.notifications,
          ],
          activity: [{ id: newId('ac'), programmeId: p.id, kind: 'faculty_assigned', actorId: actor, text: `placed a tentative hold on ${f.honorific} ${f.name} for ${range}`, date: DEMO_NOW }, ...db.activity],
        };
      });
      return id;
    },
    confirmBooking: (id: ID, overrides: ConflictOverride[] = []) =>
      setDb((db) => {
        const actor = getActor();
        const b = db.facultyBookings.find((x) => x.id === id);
        if (!b || b.status !== 'tentative_hold') return db;
        const p = db.programmes.find((x) => x.id === b.programmeId);
        const f = db.faculty.find((x) => x.id === b.facultyId);
        const v = bookingView(b);
        const range = formatRange(v.startDate, v.endDate);
        return {
          ...db,
          facultyBookings: db.facultyBookings.map((x) => (x.id === id ? { ...x, status: 'confirmed', confirmedBy: actor, confirmedAt: DEMO_NOW, overrides: [...x.overrides, ...overrides.map((o) => ({ ...o, by: o.by || actor, at: DEMO_NOW }))] } : x)),
          bookingHistory: [
            ...db.bookingHistory,
            ...overrides.map((o): BookingHistoryEntry => ({ id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: actor, action: 'conflict_override', detail: `Accepted ${o.kind.replace('_', ' ')} conflict: ${o.reason}` })),
            { id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: actor, action: 'confirmed', fromStatus: 'tentative_hold', toStatus: 'confirmed', detail: 'Faculty booking confirmed' },
          ],
          facultyAssignments: db.facultyAssignments.map((a) => (a.id === b.assignmentId && ['Proposed', 'Request Sent'].includes(a.status) ? { ...a, status: 'Confirmed', confirmedOn: DEMO_TODAY } : a)),
          notifications: [
            { id: newId('n'), category: 'Faculty', title: `Confirmed: ${p?.name ?? 'programme'}`, body: `Your tentative hold is now a confirmed booking for ${range}. The programme team will follow up with contract and travel details.`, date: DEMO_NOW, read: false, programmeId: b.programmeId, route: '/fm/assignments', audience: 'faculty', recipientId: b.facultyId, actorName: personLabel(db, actor) },
            ...db.notifications,
          ],
          activity: [{ id: newId('ac'), programmeId: b.programmeId, kind: 'faculty_assigned', actorId: actor, text: `confirmed the faculty booking for ${f ? `${f.honorific} ${f.name}` : 'faculty'} (${range})`, date: DEMO_NOW }, ...db.activity],
        };
      }),
    extendHold: (id: ID, until: string, reason?: string) =>
      setDb((db) => {
        const b = db.facultyBookings.find((x) => x.id === id);
        if (!b || b.status !== 'tentative_hold') return db;
        const p = db.programmes.find((x) => x.id === b.programmeId);
        return {
          ...db,
          facultyBookings: db.facultyBookings.map((x) => (x.id === id ? { ...x, holdExpiresOn: until } : x)),
          bookingHistory: [...db.bookingHistory, { id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: getActor(), action: 'extended', detail: `Hold extended ${b.holdExpiresOn ? `from ${formatDate(b.holdExpiresOn, { year: false })} ` : ''}to ${formatDate(until)}${reason ? ` — ${reason}` : ''}` }],
          notifications: [{ id: newId('n'), category: 'Faculty', title: 'Tentative hold extended', body: `Your hold for ${p?.name ?? 'the programme'} is now held until ${formatDate(until)}.`, date: DEMO_NOW, read: false, programmeId: b.programmeId, route: '/fm/assignments', audience: 'faculty', recipientId: b.facultyId, actorName: personLabel(db, getActor()) }, ...db.notifications],
        };
      }),
    /** Releasing frees the reserved time. The faculty member's declared availability is untouched. */
    releaseBooking: (id: ID, reason: string, mode: 'released' | 'cancelled' = 'released') =>
      setDb((db) => {
        const actor = getActor();
        const b = db.facultyBookings.find((x) => x.id === id);
        if (!b || (b.status !== 'tentative_hold' && b.status !== 'confirmed')) return db;
        const p = db.programmes.find((x) => x.id === b.programmeId);
        const f = db.faculty.find((x) => x.id === b.facultyId);
        const wasConfirmed = b.status === 'confirmed';
        return {
          ...db,
          facultyBookings: db.facultyBookings.map((x) => (x.id === id ? { ...x, status: mode, releasedBy: actor, releasedAt: DEMO_NOW, releaseReason: reason } : x)),
          bookingHistory: [...db.bookingHistory, { id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: actor, action: mode === 'cancelled' ? 'cancelled' : 'released', fromStatus: b.status, toStatus: mode, detail: `${mode === 'cancelled' ? 'Cancelled' : 'Released'}: ${reason}` }],
          facultyAssignments: db.facultyAssignments.map((a) => (a.id === b.assignmentId && a.status !== 'Declined' ? { ...a, status: 'Withdrawn' } : a)),
          notifications: [
            { id: newId('n'), category: 'Faculty', title: wasConfirmed ? `Booking cancelled: ${p?.name ?? 'programme'}` : `Tentative hold released: ${p?.name ?? 'programme'}`, body: `${wasConfirmed ? 'Your confirmed booking' : 'The tentative hold'} for ${formatRange(bookingView(b).startDate, bookingView(b).endDate)} has been ${mode}. ${reason}`, date: DEMO_NOW, read: false, programmeId: b.programmeId, route: '/fm/assignments', audience: 'faculty', recipientId: b.facultyId, actorName: personLabel(db, actor) },
            ...db.notifications,
          ],
          activity: [{ id: newId('ac'), programmeId: b.programmeId, kind: 'status_changed', actorId: actor, text: `${mode} the ${wasConfirmed ? 'confirmed booking' : 'tentative hold'} for ${f ? `${f.honorific} ${f.name}` : 'faculty'}`, date: DEMO_NOW }, ...db.activity],
        };
      }),
    updateBookingSlots: (id: ID, slots: BookingSlot[]) =>
      setDb((db) => {
        const b = db.facultyBookings.find((x) => x.id === id);
        if (!b) return db;
        const p = db.programmes.find((x) => x.id === b.programmeId);
        const v = bookingView({ ...b, slots });
        return {
          ...db,
          facultyBookings: db.facultyBookings.map((x) => (x.id === id ? { ...x, slots } : x)),
          bookingHistory: [...db.bookingHistory, { id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: getActor(), action: 'slots_changed', detail: `Dates changed to ${formatRange(v.startDate, v.endDate)} (${slots.length} slot${slots.length === 1 ? '' : 's'})` }],
          notifications: [
            { id: newId('n'), category: 'Faculty', title: b.status === 'confirmed' ? 'Confirmed assignment changed' : 'Tentative hold changed', body: `${p?.name ?? 'Programme'}: your reserved dates are now ${formatRange(v.startDate, v.endDate)}.`, date: DEMO_NOW, read: false, programmeId: b.programmeId, route: '/fm/assignments', audience: 'faculty', recipientId: b.facultyId, actorName: personLabel(db, getActor()) },
            ...db.notifications,
          ],
        };
      }),
    updateBookingNotes: (id: ID, notes: string) =>
      setDb((db) => ({
        ...db,
        facultyBookings: db.facultyBookings.map((x) => (x.id === id ? { ...x, notes } : x)),
        bookingHistory: [...db.bookingHistory, { id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: getActor(), action: 'note_updated', detail: 'Internal notes updated' }],
      })),
    acceptConflict: (id: ID, override: Omit<ConflictOverride, 'by' | 'at'>) =>
      setDb((db) => ({
        ...db,
        facultyBookings: db.facultyBookings.map((x) => (x.id === id ? { ...x, overrides: [...x.overrides, { ...override, by: getActor(), at: DEMO_NOW }] } : x)),
        bookingHistory: [...db.bookingHistory, { id: newId('bh'), bookingId: id, at: DEMO_NOW, actorId: getActor(), action: 'conflict_override', detail: `Accepted ${override.kind.replace('_', ' ')} conflict: ${override.reason}` }],
      })),

    // ── Communications
    markNotificationRead: (id: ID, read = true) => update('notifications', id, { read }),
    markAllNotificationsRead: (audience: AppNotification['audience']) =>
      setDb((db) => ({ ...db, notifications: db.notifications.map((n) => (n.audience === audience ? { ...n, read: true } : n)) })),
    addCommunicationNote: (id: ID, text: string) =>
      update('communications', id, (c) => ({ ...c, notes: [...c.notes, { id: newId('cn'), authorId: getActor(), date: DEMO_NOW, text }] })),
    addDiscussionPost: (programmeId: ID, text: string) =>
      add('discussions', { id: newId('dp'), programmeId, authorId: getActor(), date: DEMO_NOW, text, replies: [] }),
    replyToPost: (postId: ID, text: string) =>
      update('discussions', postId, (p) => ({ ...p, replies: [...(p.replies ?? []), { id: newId('dpr'), authorId: getActor(), date: DEMO_NOW, text }] })),
    dismissAlert: (id: ID) => update('smartAlerts', id, { dismissed: true }),
  };
}

export type Actions = ReturnType<typeof makeActions>;

const DataContext = createContext<DB | null>(null);
const ActionsContext = createContext<Actions | null>(null);

const actorRef: { current: ID } = { current: 's-layla' };
/** The session provider keeps this in sync so actions attribute changes to the active persona. */
export function setActiveActor(id: ID) {
  actorRef.current = id;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB>(createInitialDB);
  const [actions] = useState(() => makeActions((fn) => setDb(fn), () => actorRef.current));
  return (
    <ActionsContext.Provider value={actions}>
      <DataContext.Provider value={db}>{children}</DataContext.Provider>
    </ActionsContext.Provider>
  );
}

export function useDB(): DB {
  const db = useContext(DataContext);
  if (!db) throw new Error('useDB must be used inside DataProvider');
  return db;
}

export function useActions(): Actions {
  const a = useContext(ActionsContext);
  if (!a) throw new Error('useActions must be used inside DataProvider');
  return a;
}

export type { DB };
