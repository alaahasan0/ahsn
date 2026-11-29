# ProgrammeOS route map

Routes live in `src/app` (Expo Router) and are shared by the web application and the mobile app —
one URL per screen on every platform. Route files are thin:

- `export { default } from '@/features/…'` — one screen for all platforms. On the web at desktop
  widths it renders inside the desktop page frame (sidebar, top bar, breadcrumbs).
- `export default adaptive(Mobile, Desktop)` — a dedicated desktop layout (**D** below) and the
  mobile screen, chosen by `useLayoutMode()` (desktop = web and ≥ 768 px wide).
- `export default programmeTab(Screen, 'tab')` — the mobile screen on phones, and the same screen
  inside the desktop programme workspace (header + tabs) on wide screens (**W** below).

Modal routes (registered in `src/app/_layout.tsx`, `MODAL_ROUTES`) slide up on mobile and open as
centred pages inside the shell on desktop. Detail screens marked **P** also open in split panes
beside their list on desktop (Inbox, Tasks, Approvals, Calendar, Learners, Clients, Documents,
Academics, Transactions) through `useRecordParam()`.

Legend: **D** dedicated desktop layout · **W** desktop programme workspace tab · **P** also shown
in a desktop split pane · **M** modal.

## Access

| Experience | Who | Home | Guard |
| --- | --- | --- | --- |
| Staff | 10 internal roles; modules gated by `src/navigation/access.ts` | `/home` | Faculty and learner routes redirect to `/home` |
| Faculty Mode | Faculty persona (Prof. Elena Vasquez in the demo) | `/faculty-mode` | Any non-faculty route redirects to `/faculty-mode` |
| Learner Mode | Learner persona (Mariam Al Khatib in the demo) | `/learner-mode` | Any non-learner route redirects to `/learner-mode` |

`/`, `/welcome`, `/role-switcher`, `/states` and `/settings` are shared. `RouteGuard` in
`src/app/_layout.tsx` enforces the experience boundaries; module permissions show a restricted
state inside the screen.

## Staff — primary

| Route | Screen | Desktop |
| --- | --- | --- |
| `/home` | Role-adaptive dashboard: KPIs, next best action, readiness table, role widgets, alerts | D |
| `/inbox` | Messages (by folder and channel), notifications, activity — three panes on desktop | D |
| `/tasks` | My / Team / All tasks — table or board, bulk status changes, detail pane | D |
| `/approvals` | Waiting for me / pending / decided, bulk approve, decision pane | D |
| `/calendar` | Day / week / month / agenda, programme and faculty filters, your time vs session time | D |
| `/programmes` | Portfolio table: tabs, search, client / delivery / type / risk filters, sortable columns | D |
| `/more` | Module launcher (desktop: all modules as a grid) | D |

## Programme workspace

| Route | Screen | Desktop |
| --- | --- | --- |
| `/programme/[id]` | Overview: readiness or delivery progress, readiness by area, next actions, schedule, finance, faculty and bookings, participants, details, activity | D |
| `/programme/[id]/readiness` | Readiness engine and Go / No-Go | W |
| `/programme/[id]/sessions` | Schedule | W |
| `/programme/[id]/faculty` | Faculty, reserved time (holds and bookings), readiness | W |
| `/programme/[id]/participants` | Participants | W |
| `/programme/[id]/academics` | Modules and materials | W |
| `/programme/[id]/logistics` | Accommodation, travel, venue, checklist | W |
| `/programme/[id]/finance` | Budget vs actual, transactions, invoices | W |
| `/programme/[id]/tasks` | Programme tasks | W |
| `/programme/[id]/documents` | Documents | W |
| `/programme/[id]/timeline` | Lifecycle milestones | W |
| `/programme/[id]/discussion` | Team discussion | W |
| `/programme/[id]/activity` | Activity history | W |
| `/programme/new`, `/programme/[id]/edit` | Create / edit programme | M |

## Faculty and availability (staff)

| Route | Screen | Desktop |
| --- | --- | --- |
| `/faculty` | Directory: search, expertise, location, language, availability outlook | D |
| `/faculty/availability` | Availability dashboard: faculty list + timeline (week / 2 weeks / month), filters, compare, conflict and booking overlays | D |
| `/faculty/assignments` | Tentative holds, confirmed, released / cancelled; bulk extend, release, confirm | D |
| `/faculty/workload` | Teaching days confirmed and held, declared availability, conflicts — counts only | D |
| `/faculty/[id]` | Faculty profile | |
| `/faculty/[id]/availability` | One faculty member's calendar (month / week / day / agenda) from the staff side | D |
| `/faculty/assign` | Assign faculty to a programme | M |
| `/faculty-booking/new` | New tentative hold with live checks (`?faculty=&programme=&date=` prefill) | D, M |
| `/faculty-booking/[id]` | Booking: slots in programme and faculty time, conflicts and resolutions, extend / release / confirm, history | D |

## Other staff modules

| Module | Routes | Desktop |
| --- | --- | --- |
| Scheduling | `/calendar/resources`, `/session/[id]` (P), `/session/new` (M), `/attendance/[sessionId]` | |
| Tasks & workflow | `/task/[id]` (P), `/task/new` (M), `/workflows`, `/workflows/[id]`, `/workflow/[key]` (`lifecycle`, `faculty`, `hotel`) | |
| Learners | `/learners` (D), `/learner/[id]` (P), `/enrollment/[id]`, `/learners/register` (M), `/learners/import` (M), `/learners/nominations` | D |
| Academics | `/academics` (D), `/module/[id]`, `/material/[id]` (P), `/material/submit` (M) | D |
| People | `/people`, `/person/[id]` | |
| Logistics | `/logistics` (D), `/travel`, `/travel/[id]`, `/hotels`, `/hotel/[id]`, `/booking/[id]`, `/rooming/[programmeId]`, `/hotel-booking/new` (M), `/venues`, `/venue/[id]`, `/venue-booking/[id]`, `/logistics/checklist/[programmeId]`, `/onsite/[programmeId]` | D |
| Clients | `/clients` (D), `/client/[id]` (P), `/contract/[id]` | D |
| Documents | `/documents` (D), `/document/[id]` (P), `/document/upload` (M) | D |
| Finance | `/finance` (D), `/finance/transactions` (D), `/finance/transaction/[id]` (P), `/finance/invoices`, `/expense/new` (M) | D |
| Approvals | `/approval/[id]` (P) | |
| Reports | `/reports` (D), `/report/[key]` (`executive`, `portfolio`, `performance`, `readiness`, `budget`, `revenue`, `profitability`, `faculty-utilisation`, `participation`, `attendance`, `evaluations`, `operations`) | D |
| Communications | `/message/[id]` (P), `/notifications`, `/alerts` | |
| Intelligence | `/assistant` (M), `/voice` (M) | |
| System | `/search`, `/settings`, `/profile`, `/states`, `/welcome`, `/role-switcher` (M) | |

## Faculty Mode (`src/app/faculty-mode/` tabs + `src/app/fm/`)

| Route | Screen | Desktop |
| --- | --- | --- |
| `/faculty-mode` | Dashboard: next session, bookings and holds, availability today, requests, trip, updates | D |
| `/faculty-mode/schedule` | **My calendar** — availability and teaching (agenda / month / week / day on mobile; month / week / day / agenda on desktop) | D |
| `/fm/availability` | Same calendar, opened from the profile | D |
| `/fm/assignments` | My bookings and tentative holds | D |
| `/faculty-mode/programmes`, `/faculty-mode/inbox`, `/faculty-mode/profile` | Programmes, inbox, profile | |
| `/fm/programme/[id]`, `/fm/session/[id]`, `/fm/materials`, `/fm/upload` (M), `/fm/travel`, `/fm/hotel`, `/fm/contracts`, `/fm/documents`, `/fm/payments`, `/fm/feedback` | Details | |

## Learner Mode (`src/app/learner-mode/` tabs + `src/app/lm/`)

| Route | Screen | Desktop |
| --- | --- | --- |
| `/learner-mode` | Home: next session, modules, assignments due, attendance, announcements | D |
| `/learner-mode/programme`, `/learner-mode/schedule`, `/learner-mode/materials`, `/learner-mode/profile` | Tabs | |
| `/lm/overview`, `/lm/session/[id]`, `/lm/material/[id]`, `/lm/assignments`, `/lm/assignment/[id]`, `/lm/submit` (M), `/lm/assessments`, `/lm/attendance`, `/lm/feedback`, `/lm/feedback-form` (M), `/lm/certificates`, `/lm/certificate/[id]`, `/lm/notifications` | Details | |

## Desktop navigation

The sidebar is defined in `src/desktop/nav.ts` (`STAFF_NAV`, `FACULTY_NAV`, `LEARNER_NAV`):
Dashboard, Inbox, Tasks, Approvals, Calendar · **Delivery**: Programmes, Academics, Logistics
(Overview, Travel, Hotels, Venues), Clients · **People**: Faculty (Directory, Availability,
Assignments, Workload), Learners, People · **Finance & insight**: Finance (Overview, Transactions,
Invoices), Reports, Documents · **Automation**: Workflows, Smart alerts, Assistant · Settings,
UI states. Restricted modules show a lock. Breadcrumbs are derived from the path.
