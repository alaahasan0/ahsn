# QA results — web application and faculty availability

Run on 29 November 2026 against the final code on branch `claude/programmeos-mobile-ui-eip09e`.
The app's fixed demo date is Monday 29 March 2027.

## Static checks

| Check | Command | Result |
| --- | --- | --- |
| TypeScript (strict) | `npm run typecheck` | Pass — 0 errors |
| ESLint (Expo flat config + React Compiler rules) | `npm run lint`, `npx eslint src` | Pass — 0 problems |
| Sample-data integrity | `npm run validate:data` | Pass — every reference resolves (12 programmes, 13 faculty, 60 learners, 34 notifications…) |
| Availability engine | `npm run test:availability` | Pass — 26 of 26 checks |
| Web build | `npx expo export --platform web` | Pass |
| iOS bundle | `npx expo export --platform ios` | Pass (compiles; not run on a device or simulator) |
| Android bundle | `npx expo export --platform android` | Pass (compiles; not run on a device or emulator) |

Engine checks cover: London / New York / Sydney DST transition dates for 2027; Dubai without DST;
London→Dubai conversion either side of the 28 March change; gap and ambiguous local times;
exception-over-pattern resolution; undeclared days stay undeclared; outlook counts; releasing a
hold leaves declared availability unchanged (including a day declared unavailable); seeded
confirmed-vs-confirmed (blocking), time-zone and tentative-overlap (warning) conflicts;
de-duplicated pairs; no info-level items counted; a clean slot has no conflicts; a booking over a
confirmed booking is blocking; a remote slot outside working hours raises a time-zone conflict;
workload has counts only; booking statuses are separate from availability statuses; every
availability record has a time zone.

## Route sweep (Playwright, Chromium, static web export)

Each route is loaded fresh with a stored session; the sweep fails a route on any console error,
uncaught exception, error boundary, not-found page or horizontal page overflow.

| Persona | Width | Theme | Routes | Issues |
| --- | --- | --- | --- | --- |
| Staff (Programme Manager) | 1440 | light | 92 (all staff routes) | 0 |
| Staff (Programme Manager) | 390 | light | 92 | 0 |
| Faculty (Prof. Elena Vasquez) | 1440 | light | 18 (all faculty routes) | 0 |
| Faculty | 390 | light | 18 | 0 |
| Learner (Mariam Al Khatib) | 1440 | light | 18 (all learner routes) | 0 |
| Learner | 390 | light | 18 | 0 |
| Staff | 1280 | light | 24 key routes | 0 |
| Staff | 768 | light | 24 | 0 |
| Staff | 1440 / 390 | dark | 24 each | 0 |
| Faculty | 768 · 1440 dark · 390 dark | | 5 each | 0 |
| Learner | 768 · 1440 dark · 390 dark | | 3 each | 0 |

**376 route loads, 0 issues.** Route guard: a faculty session opening `/home`, `/programmes`,
`/faculty/availability`, `/finance` or `/learner-mode` lands on `/faculty-mode`; a learner session
is kept in `/learner-mode`; a staff session opening Faculty or Learner Mode routes lands on `/home`.

Found and fixed during QA: tables sized to their longest text inside the horizontal scroller
(now pinned to the container width, with truncation); the Inbox overflowed at 768 px (folders now
collapse into a menu on tablet); the command palette needed an arrow key before Enter would open a
result (key handling moved to the capture phase); pipeline programmes inflated portfolio margin
(now excluded from contracted totals and given draft budgets).

## Interactive flows

Desktop (1440 px) — `qa/web-flows.cjs`, 16 of 16 pass:

1. Create a tentative hold from the hold form (Prof. Amara Nwosu, HPL, 8 June) — opens the new booking.
2. The new hold is shown as *Tentative hold*, not confirmed.
3. **Confirm Faculty Booking** through the review sheet — status *Confirmed*, history entry written.
4. A hold over a confirmed booking (Dr. Thorne, 14 April) shows the conflict and the save button is disabled.
5. Release a hold — the dialog states declared availability is not changed; a reason is required and recorded in history; status *Released*.
6. Bulk-extend a hold from Assignments — confirmation toast.
7. Availability dashboard search filters the faculty list.
8. Faculty marks a day unavailable from the desktop calendar (date exception).
9. Faculty adds a recurring pattern on mobile (390 px) — saved and listed.
10. Programme Coordinator can extend but not confirm a booking.
11. Finance Officer sees a restricted state on Faculty → Availability.
12. Tasks: a row opens the detail pane; Esc closes it.
13. Inbox: a message opens in the reading pane.
14. Programme workspace tabs change the URL (`/programme/p-elp/participants`).
15. Ctrl+K search → Enter opens Dr. Marcus Thorne's profile.
16. Programmes table sorts A→Z by column.

Mobile (390 px) — `qa/mobile-flows.cjs`, 10 of 10 pass (readiness update, Go / No-Go, finance
approval completing a readiness item, programme filters, role switcher, Faculty Mode isolation,
create-programme wizard, task completion with undo, assistant, simulated error recovery).

## Not verified here

- Running the native apps on a physical device, simulator or emulator.
- Browsers other than Chromium; screen readers beyond accessible names and roles.
- Real back-end behaviour (none exists — see [SIMULATED_AND_BACKEND.md](SIMULATED_AND_BACKEND.md)).
