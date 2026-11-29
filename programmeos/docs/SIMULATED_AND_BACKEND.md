# Simulated features and backend requirements

ProgrammeOS is a frontend prototype. All data is local, fictional sample data held in memory on
the device (`src/data/mock`, `src/data/store.tsx`). This page lists what is simulated and what a
production backend must provide.

## Simulated in this prototype

| Area | What the prototype does | What is not real |
| --- | --- | --- |
| Sign-in | "Continue with Emeritus SSO" signs you in locally; the role switcher changes role / experience | No identity provider, sessions or tokens |
| Data | Changes apply instantly in memory and reset on reload (Settings → Reset sample data) | No persistence, no server, no sync between tabs, devices or people |
| Collaboration | One user on one device at a time | No multi-user editing, presence, locking or real-time updates |
| Notifications | Generated locally when records change (holds, confirmations, releases, conflicts, availability edits, approvals…) and shown in the notifications centre / inboxes | No email, push, SMS or WhatsApp is sent |
| Communications | Inbox items are references to email / WhatsApp / internal threads; notes, linking and "create task" work locally | No mail or messaging integration; nothing is sent |
| Faculty availability | Full rule / exception / block engine, holds, confirmation, release, conflicts, DST | No calendar sync (Google / Outlook / iCal), no invitations |
| Time zones | Rule-based DST for the 12 sample zones | Not the full IANA database |
| Documents | Upload shows a simulated extraction result; versions are recorded | No file storage, OCR or AI extraction |
| Assistant and voice | Answers are computed from live sample data with canned phrasing; voice shows a scripted transcript | No AI model or speech recognition |
| Finance | Budgets, commitments, transactions, approvals and invoices are illustrative figures | No accounting or payment system |
| Logistics | Hotel, flight and venue bookings change status locally | No supplier, GDS or hotel integrations |
| Imports / exports | CSV import preview and report "export" are simulated | No file parsing or generation |
| Copy link / share | Shows a toast with a sample URL | No shareable links |
| Prototype controls | Settings can simulate offline, slow loading and errors | — |

The app never claims cross-device sync or delivered messages; copy says "simulated" where an
action would reach an external system.

## Backend requirements

### Identity and access
- SSO (SAML / OIDC) for staff; invitation-based accounts for faculty and learners.
- Server-side enforcement of the role matrix in `src/navigation/access.ts` (module access and the
  faculty capabilities `viewAvailability`, `manageBookings`, `confirmBookings`,
  `editAvailability`), plus record-level rules: faculty see only their own availability and
  bookings; learners only their programmes; internal notes are never sent to faculty.
- Audit log of who did what and when (already modelled as activity and booking history).

### Data and API
- Relational store (PostgreSQL) mirroring `src/data/models`; ids only, no nested copies.
- An API exposing the named actions in `useActions()` (create hold, extend, confirm with
  overrides, release / cancel, save rule / exception / block, set day availability, decide
  approval, …) as commands, with server-side validation.
- **Faculty availability**: tables for rules, exceptions, blocks, bookings, slots, overrides and
  booking history; the resolution and conflict logic in `src/data/availability.ts` should run on
  the server as the source of truth (the client copy can stay for instant feedback).
- **Concurrency**: confirming a booking must be transactional — re-check conflicts at commit time
  and reject if a confirmed booking now overlaps (optimistic concurrency with version numbers on
  bookings and availability records).
- Scheduled jobs: hold expiry reminders and automatic expiry handling, programme date-change
  review tasks, readiness recalculation, digest notifications.
- Time zones: store all times with an IANA zone; use a maintained time-zone database (e.g. the
  platform's ICU / tzdata) for conversions and DST.

### Real-time and offline
- Push updates (WebSocket / SSE) so dashboards, calendars and inboxes refresh when others change
  data; conflict notifications to the right staff.
- Mobile offline queue with replay and conflict handling for field use.

### Integrations
- Email and WhatsApp (send, receive, thread linking), push notifications (APNs / FCM).
- Calendar sync for faculty (read busy times, publish confirmed bookings and holds as tentative).
- Document storage with virus scanning, versioning, OCR / extraction.
- Finance / ERP (purchase orders, invoices, payments), travel management and hotel systems.
- LMS for learner materials, submissions and grades.
- Optional AI service for the assistant and document extraction, with data-access controls.

### Non-functional
- Data residency and retention policies; GDPR-style export and deletion.
- Accessibility (WCAG 2.2 AA) maintained across web and mobile.
- Monitoring, rate limiting, backups, environment separation.
