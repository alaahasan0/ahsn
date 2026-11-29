# Faculty Availability Management

Faculty declare when they can teach. Staff see that availability, hold faculty tentatively while a
client decides, and confirm bookings. **Availability** (what the faculty member declared) and
**bookings** (what the organisation reserved) are separate records with separate statuses and are
never merged into one field.

| | Availability | Booking |
| --- | --- | --- |
| Owned by | The faculty member (Faculty Operations can edit on their behalf) | Programme staff |
| Statuses | `available` · `tentative` · `unavailable` (plus derived *Not declared*) | `tentative_hold` · `confirmed` · `released` · `cancelled` |
| Stored as | Recurring rules, date exceptions, one-off blocks | Booking with slots and an append-only history |
| Means | "I could teach then" | "We have reserved / engaged you" |

*Available* is never treated as booked, and a booking never rewrites declared availability.

## Data model (`src/data/models/index.ts`)

- **AvailabilityRule** — recurring weekly pattern: weekdays, start–end, status, time zone,
  `validFrom` / optional `validTo`, label. Example: every Monday 09:00–15:00 Europe/London.
- **AvailabilityException** — one date that overrides the rules, for one rule (`ruleId`) or all of
  them: `remove` (the pattern does not apply that day) or `replace` (a different status / hours).
- **AvailabilityBlock** — a one-off period: `availability` (extra availability or a tentative
  window), `personal`, `vacation` or `travel`, all-day or with hours.
- **FacultyBooking** — faculty, programme, optional engagement (`assignmentId`), role, status,
  `slots[]`, internal notes, `holdExpiresOn`, created / confirmed / released by and at, release
  reason, and `overrides[]` (conflicts someone explicitly accepted, with reason, person and time).
- **BookingSlot** — date, start, end, the programme's time zone, `delivery` (`in_person` /
  `remote`), optional session and label.
- **BookingHistoryEntry** — created, extended, confirmed, released, cancelled, slots changed, note
  updated, conflict override, programme dates changed — each with actor, time, from/to status.
- **Faculty** gains `timeZone` and `workingHours` (the local hours they will teach remotely).
- **SchedulingConflict** is derived, never stored.

Every availability record and every slot carries a time zone. Sample data spans 12 zones,
including zones with EU, US and Australian daylight-saving rules and zones without DST.

## How a day is resolved (`src/data/availability.ts → resolveDay`)

1. Rules valid on that date, in order of last update (later updates win where they overlap).
2. Date exceptions: `remove` drops a rule (or all rules) for the day; `replace` substitutes a
   status and hours (or the whole day).
3. One-off blocks are laid on top (later updates win).
4. Anything left uncovered is **Not declared** — never assumed available.

The result is a list of segments plus a day summary: available, partial, tentative, unavailable or
not declared, with labels such as "09:00–15:00" and the reason for a block (vacation, travel).

## Time zones and daylight saving (`src/utils/timezones.ts`)

- Rule-based DST: EU (last Sunday of March → last Sunday of October, 01:00 UTC), US (second Sunday
  of March → first Sunday of November, 02:00 local), Australia (first Sunday of October → first
  Sunday of April). Times in the spring-forward gap resolve forward; ambiguous autumn times
  resolve to the first occurrence.
- Faculty see their own local time with programme time alongside where it differs. Staff see
  their own time with the faculty member's local time noted. In-person slots show venue time with
  the faculty member's home time noted.
- Calendars show a banner for any clock change in the visible range (e.g. London on 28 March 2027,
  so 09:00 London is 13:00 Dubai on Friday 26 March and 12:00 on Monday 29 March).

## Booking lifecycle

```
            create (staff)                    confirm (PM / Faculty Ops / Admin)
  ──────────▶ tentative_hold ───────────────────────────────▶ confirmed
                │   ▲ extend (expiry date)                       │
                │   └──────────┘                                 │
                ▼ release (reason required)                       ▼ cancel (reason required)
             released                                          cancelled
```

- **Create** a tentative hold: faculty, programme, role, programme days and hours (or specific
  sessions), delivery, optional expiry (defaults to the client decision date or 14 days), internal
  notes. A matching *Proposed* engagement is created and the faculty member is notified.
- **Visible everywhere**: faculty calendar (as a hold, never as confirmed), staff availability
  dashboard, programme faculty tab, assignments table, workload, dashboards.
- **Extend** a hold (single or in bulk). Holds expiring within 5 days or already expired are
  flagged on the dashboard and in Assignments.
- **Confirm Faculty Booking** is an explicit step with a review sheet: every warning must be
  acknowledged and a reason recorded; overlapping holds can be released in the same step. The
  engagement becomes *Confirmed*, history and activity are written, faculty are notified.
- **Release / cancel** requires a reason that is shared with the faculty member. The engagement
  becomes *Withdrawn*. **Declared availability is not touched** — a day the faculty member marked
  unavailable stays unavailable.
- **Programme date changes** flag affected bookings in history and notify the faculty member;
  they are reviewed, not silently moved.

## Conflict detection (`conflictsForBooking`, `allConflicts`)

| Kind | When | Severity |
| --- | --- | --- |
| Availability | A slot falls on time the faculty member declared unavailable | Warning |
| Availability (soft) | Declared *tentative*, or nothing declared | Info (shown, not counted) |
| Tentative booking | Overlaps another active hold | Warning |
| Confirmed booking | Overlaps a confirmed booking | **Blocking** — cannot be saved or confirmed |
| Time zone | A remote slot falls outside the faculty member's working hours or crosses midnight locally | Warning |

- Remote slots, and in-person slots in the faculty member's own zone, are checked hour by hour in
  the faculty member's time; in-person slots elsewhere are checked by date (they travel).
- Booking overlaps compare absolute (UTC) intervals; two in-person bookings on the same day in
  different cities also conflict.
- Confirmed bookings take precedence: a hold overlapping a confirmed booking is blocked; a hold
  overlapping another hold is a warning to resolve before confirming.
- Availability changes never silently invalidate a confirmed booking: the booking stays, the new
  conflict is shown on the booking, the dashboard and the faculty calendar, and staff are notified.
- Each conflict carries a plain-language detail and suggested resolutions (choose other dates,
  ask the faculty member to review their availability, move the session inside their working
  hours, release or reschedule the other booking, proceed only with a recorded reason).
- An accepted warning is recorded as an override (kind, reason, person, time) and appears in
  history; overrides are never applied silently.

Seeded examples (29 March 2027): Dr. Marcus Thorne double-booked on 14 April (blocking); Dr.
Kenji Watanabe teaching remotely at 21:00 JST on 19 April and 12 May (time zone); Dr. Samir
Qureshi held on 7 June while declared unavailable; Prof. Elena Vasquez held for HPL and PSL on
9 June (tentative overlap); an expired CFO hold and PSL holds expiring on 1–2 April.

## Workflows

**Faculty (web and mobile — My calendar)**: mark a whole day available / tentative / unavailable,
set hours, add or end recurring patterns (e.g. every Monday 09:00–15:00, every Wednesday
10:00–17:00, weekdays only, custom days, with start and end dates), override single dates (the
exception wins over the pattern), reset a day to the pattern, block vacation, travel or personal
time, view holds and confirmed assignments, view conflicts. Desktop favours month and week views;
mobile favours agenda and a compact month.

**Staff (web)**: Faculty → Directory (search; filter by expertise, location, language,
availability outlook, programme), Availability dashboard (faculty list left, timeline right;
week / 2 weeks / month; filters; search; conflict and booking overlays; select several faculty
and compare side by side; cell detail with hours in both zones), Assignments (holds, confirmed,
released; bulk extend / release / confirm — conflicted items are skipped and must be handled
individually), Workload, booking detail, new hold form with live checks.

**Staff (mobile)**: the same records through mobile layouts — availability board, faculty
calendar, assignments, workload, booking detail and the hold form.

## Permissions (`src/navigation/access.ts → canFaculty`)

| Capability | Roles |
| --- | --- |
| View availability and bookings | Programme Manager, Programme Coordinator, Academic Coordinator, Faculty Operations, Logistics Coordinator, Senior Management, Administrator |
| Create, extend, release holds | Programme Manager, Programme Coordinator, Faculty Operations, Administrator |
| Confirm bookings | Programme Manager, Faculty Operations, Administrator |
| Edit a faculty member's availability on their behalf | Faculty Operations, Administrator |
| Edit own availability | The faculty member (Faculty Mode) |

Finance and Learner Support roles see a restricted state. Faculty only ever see their own records;
learners have no access.

## Notifications (simulated, generated locally)

New tentative hold · hold extended · hold expiring / expired (dashboard and assignments flags) ·
booking confirmed · hold released / booking cancelled · reserved dates changed · programme dates
changed · availability change creates a conflict (to staff) · availability updated by staff (to
the faculty member). They appear in the notifications centre, the faculty inbox and dashboards.
No email, push or messaging is sent.

## Workload (`facultyWorkload`)

Counts only: confirmed and tentative programmes and teaching days, declared available /
unavailable / tentative days, open conflicts, next commitment, a monthly confirmed-vs-held bar.
There are no ratings or judgements of teaching quality.

## Tests

`npm run test:availability` checks DST transitions and conversions, resolution order,
"not declared" handling, release-preserves-availability, each conflict kind and severity,
pair de-duplication, workload fields and status separation.
