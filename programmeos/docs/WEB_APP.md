# ProgrammeOS web application — architecture

One Expo codebase serves the web application and the iOS / Android apps. There is one data model,
one store, one set of selectors and actions, one role and permission system, and one route per
screen. Only layout and navigation differ by platform.

## Layout modes (`src/desktop/layout.tsx`)

`useLayoutMode()` returns `{ desktop, tier, width, height }`:

| Tier | Width | Experience |
| --- | --- | --- |
| desktop | ≥ 1440 px | Desktop shell, three-column dashboards |
| laptop | ≥ 1280 px | Desktop shell, two-column dashboards |
| tablet | ≥ 768 px | Desktop shell with a collapsible icon sidebar; split panes overlay the list |
| mobile | < 768 px, or any native device | Mobile tab bars and screens (unchanged) |

`desktop` is true only on web at 768 px or wider, so native apps always use the mobile layouts.

## Shell (`src/desktop/DesktopShell.tsx`)

- **Sidebar** from `src/desktop/nav.ts` per experience (staff / faculty / learner), with
  sections, nested items, unread / overdue badges and lock icons for modules the role cannot open.
  Collapsible; collapsed by default on tablet.
- **Top bar**: breadcrumbs (derived from the path and record names), global search (Ctrl/⌘ K or
  `/`, `CommandPalette.tsx`), the **Scope** filter (all programmes / mine / upcoming; read by
  dashboards and tables through `useGlobalFilters()`), a **Create** menu, the notifications
  centre (`NotificationsPanel.tsx`, a side panel with All / Unread / Faculty tabs and
  mark-all-read), theme toggle and a profile menu that switches role or experience.
- `src/app/_layout.tsx` renders `<DesktopShell><Slot/></DesktopShell>` on desktop, a bare slot
  when signed out, and the mobile stack otherwise. `RouteGuard` keeps each experience inside its
  own routes on every platform.

## Screens

- **Dedicated desktop screens** (`src/desktop/screens/…`) are wired per route with
  `adaptive(MobileScreen, DesktopScreen)`. They read the same selectors and call the same actions
  as the mobile screens. See the **D** marks in [ROUTES.md](ROUTES.md).
- **Programme workspace** (`screens/programme/ProgrammeWorkspace.tsx`): a persistent header (code,
  client, dates, delivery, time zone, manager, the six status dimensions, actions) and tabs over
  all 13 sections. Section screens shared with mobile render inside it via `programmeTab()`.
- **Embedded screens**: every other screen renders inside the desktop page frame. `Screen`
  (`src/components/layout/Screen.tsx`) switches to a desktop header (back / close, title,
  actions) and a centred content column; `Sheet` becomes a centred dialog with Esc to close.
- **Split panes** (`src/desktop/SplitView.tsx`): lists open records beside them. Detail screens
  read their id through `useRecordParam()` (`src/navigation/record.tsx`), which returns the route
  param on mobile and the selected id inside a pane, and turns "back" into "close pane".

## Component kit (`src/desktop/ui.tsx`, `DataTable.tsx`)

`DPage` (header, actions, tabs / toolbar slot, body), `Panel`, `KPI`, `DTabs`, `Toolbar`,
`SearchInput`, `SelectMenu`, `Dropdown` / `Popover` / `MenuList` / `MenuButton`, `DButton`,
`Hoverable` (hover and pressed states), `DesktopDialog`, `SidePanel`, and `DataTable` (sortable
columns, row hover, keyboard-focusable rows, selection with a bulk-action bar, row tones for
warnings, minimum widths with horizontal scroll, columns pinned to the container width so long
text truncates). Everything uses the existing tokens, typography and icon registry, in light and
dark mode.

## Interaction patterns

Tables with sort and filters; advanced search; bulk actions (tasks, approvals, faculty holds);
multi-column dashboards; split screens (inbox, tasks, approvals, calendar, learners, clients,
documents, academics, transactions); calendars with day / week / month (and agenda) views;
side panels and dialogs; keyboard shortcuts (Ctrl/⌘ K, `/`, Esc, arrows and Enter in search);
consistent empty, loading, error, restricted and offline states.

## Role-appropriate navigation

- **Staff**: all twelve modules plus Faculty availability, filtered by role (`canAccess`).
- **Faculty**: Dashboard, My calendar, Assignments, My programmes, Inbox, Materials, Travel &
  hotel, Feedback, Contracts, Payments, Documents, Profile.
- **Learner**: Home, My programme, Schedule, Materials, Assignments, Assessments, Feedback,
  Certificates, Notifications, Profile.

## Adding a desktop screen

1. Build it in `src/desktop/screens/<area>/` with the kit above, reading `useDB()` and changing data
   only through `useActions()`.
2. Point the route at `adaptive(MobileScreen, DesktopScreen)`.
3. If a detail screen should open in a pane, read the id with `useRecordParam()` and close with
   `record.close()` instead of `router.back()`.
