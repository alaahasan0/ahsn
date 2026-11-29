import type { IconName } from '@/components';
import type { DB } from '@/data/mock';
import type { AppMode } from '@/data/session';
import { facultyName, getClient, getFaculty, getLearner, getProgramme, getSession, groupTasks, inboxUnread, pendingApprovalsFor, unreadCount } from '@/data/selectors';
import type { ModuleKey } from '@/navigation/access';

export type NavItem = {
  label: string;
  href: string;
  icon: IconName;
  module?: ModuleKey;
  badge?: (db: DB, userId: string) => number;
  /** Extra path prefixes that should highlight this item */
  match?: string[];
  children?: NavItem[];
};

export type NavSection = { title?: string; items: NavItem[] };

/** Internal staff — all twelve modules, grouped for a working day in the app. */
export const STAFF_NAV: NavSection[] = [
  {
    items: [
      { label: 'Dashboard', href: '/home', icon: 'layout-dashboard' },
      { label: 'Inbox', href: '/inbox', icon: 'inbox', badge: (db) => inboxUnread(db), match: ['/message', '/notifications'] },
      { label: 'Tasks', href: '/tasks', icon: 'square-check-big', badge: (db, me) => { const g = groupTasks(db.tasks.filter((t) => t.ownerId === me)); return g.overdue.length + g.today.length; }, match: ['/task/', '/workflow/'] },
      { label: 'Approvals', href: '/approvals', icon: 'stamp', module: 'approvals', badge: (db, me) => pendingApprovalsFor(db, me).length, match: ['/approval/'] },
      { label: 'Calendar', href: '/calendar', icon: 'calendar-days', module: 'calendar', match: ['/session/', '/attendance/'] },
    ],
  },
  {
    title: 'Delivery',
    items: [
      { label: 'Programmes', href: '/programmes', icon: 'layers', module: 'programmes', match: ['/programme/', '/onsite/'] },
      { label: 'Academics', href: '/academics', icon: 'book-open', module: 'academics', match: ['/module/', '/material/'] },
      {
        label: 'Logistics',
        href: '/logistics',
        icon: 'plane',
        module: 'logistics',
        children: [
          { label: 'Overview', href: '/logistics', icon: 'layout-grid', module: 'logistics', match: ['/logistics/checklist/', '/rooming/'] },
          { label: 'Travel', href: '/travel', icon: 'plane-takeoff', module: 'logistics', match: ['/travel/'] },
          { label: 'Hotels', href: '/hotels', icon: 'hotel', module: 'logistics', match: ['/hotel/', '/booking/', '/hotel-booking/'] },
          { label: 'Venues', href: '/venues', icon: 'building', module: 'logistics', match: ['/venue/', '/venue-booking/'] },
        ],
      },
      { label: 'Clients', href: '/clients', icon: 'building-2', module: 'clients', match: ['/client/', '/contract/'] },
    ],
  },
  {
    title: 'People',
    items: [
      {
        label: 'Faculty',
        href: '/faculty',
        icon: 'users',
        module: 'faculty',
        children: [
          { label: 'Directory', href: '/faculty', icon: 'contact', module: 'faculty', match: ['/faculty/f-', '/faculty/assign'] },
          { label: 'Availability', href: '/faculty/availability', icon: 'calendar-check', module: 'facultyAvailability' },
          { label: 'Assignments', href: '/faculty/assignments', icon: 'hourglass', module: 'facultyAvailability', match: ['/faculty-booking/'] },
          { label: 'Workload', href: '/faculty/workload', icon: 'chart-column', module: 'facultyAvailability' },
        ],
      },
      { label: 'Learners', href: '/learners', icon: 'graduation-cap', module: 'learners', match: ['/learner/', '/enrollment/'] },
      { label: 'People', href: '/people', icon: 'users-round', module: 'people', match: ['/person/'] },
    ],
  },
  {
    title: 'Finance & insight',
    items: [
      {
        label: 'Finance',
        href: '/finance',
        icon: 'wallet',
        module: 'finance',
        children: [
          { label: 'Overview', href: '/finance', icon: 'chart-pie', module: 'finance' },
          { label: 'Transactions', href: '/finance/transactions', icon: 'receipt', module: 'finance', match: ['/finance/transaction/', '/expense/'] },
          { label: 'Invoices', href: '/finance/invoices', icon: 'file-text', module: 'finance' },
        ],
      },
      { label: 'Reports', href: '/reports', icon: 'chart-column', module: 'reports', match: ['/report/'] },
      { label: 'Documents', href: '/documents', icon: 'folder', module: 'documents', match: ['/document/'] },
    ],
  },
  {
    title: 'Automation',
    items: [
      { label: 'Workflows', href: '/workflows', icon: 'workflow', module: 'workflows' },
      { label: 'Smart alerts', href: '/alerts', icon: 'zap' },
      { label: 'Assistant', href: '/assistant', icon: 'sparkles', module: 'assistant', match: ['/voice'] },
    ],
  },
];

export const STAFF_FOOTER: NavItem[] = [
  { label: 'Settings', href: '/settings', icon: 'settings', match: ['/profile'] },
  { label: 'UI states', href: '/states', icon: 'layout-list' },
];

/** Faculty — a personal workspace: calendar and commitments first. */
export const FACULTY_NAV: NavSection[] = [
  {
    items: [
      { label: 'Dashboard', href: '/faculty-mode', icon: 'layout-dashboard' },
      { label: 'My calendar', href: '/faculty-mode/schedule', icon: 'calendar-days', match: ['/fm/availability', '/fm/session/'] },
      { label: 'Assignments', href: '/fm/assignments', icon: 'hourglass' },
      { label: 'My programmes', href: '/faculty-mode/programmes', icon: 'layers', match: ['/fm/programme/'] },
      { label: 'Inbox', href: '/faculty-mode/inbox', icon: 'inbox', badge: (db, me) => unreadCount(db, 'faculty', me) },
    ],
  },
  {
    title: 'Teaching',
    items: [
      { label: 'Materials', href: '/fm/materials', icon: 'book-open', match: ['/fm/upload'] },
      { label: 'Travel & hotel', href: '/fm/travel', icon: 'plane', match: ['/fm/hotel'] },
      { label: 'Feedback', href: '/fm/feedback', icon: 'star' },
    ],
  },
  {
    title: 'Account',
    items: [
      { label: 'Contracts', href: '/fm/contracts', icon: 'file-signature' },
      { label: 'Payments', href: '/fm/payments', icon: 'wallet' },
      { label: 'Documents', href: '/fm/documents', icon: 'folder' },
      { label: 'Profile', href: '/faculty-mode/profile', icon: 'user-round' },
    ],
  },
];

/** Learners — their programme only; no internal or financial data. */
export const LEARNER_NAV: NavSection[] = [
  {
    items: [
      { label: 'Home', href: '/learner-mode', icon: 'house' },
      { label: 'My programme', href: '/learner-mode/programme', icon: 'layers', match: ['/lm/overview'] },
      { label: 'Schedule', href: '/learner-mode/schedule', icon: 'calendar-days', match: ['/lm/session/', '/lm/attendance'] },
      { label: 'Materials', href: '/learner-mode/materials', icon: 'book-open', match: ['/lm/material/'] },
    ],
  },
  {
    title: 'Learning',
    items: [
      { label: 'Assignments', href: '/lm/assignments', icon: 'square-pen', match: ['/lm/assignment/', '/lm/submit'] },
      { label: 'Assessments', href: '/lm/assessments', icon: 'list-checks' },
      { label: 'Feedback', href: '/lm/feedback', icon: 'message-square', match: ['/lm/feedback-form'] },
      { label: 'Certificates', href: '/lm/certificates', icon: 'award', match: ['/lm/certificate/'] },
    ],
  },
  {
    title: 'Account',
    items: [
      { label: 'Notifications', href: '/lm/notifications', icon: 'bell' },
      { label: 'Profile', href: '/learner-mode/profile', icon: 'user-round' },
    ],
  },
];

export function navFor(mode: AppMode) {
  return mode === 'faculty' ? FACULTY_NAV : mode === 'learner' ? LEARNER_NAV : STAFF_NAV;
}

const flatten = (sections: NavSection[]) => sections.flatMap((s) => s.items.flatMap((i) => [i, ...(i.children ?? [])]));

/** Best match: exact, then the longest prefix (including `match` prefixes). */
export function activeHref(pathname: string, mode: AppMode): string | undefined {
  const items = [...flatten(navFor(mode)), ...(mode === 'staff' ? STAFF_FOOTER : [])];
  let best: { href: string; len: number } | undefined;
  for (const i of items) {
    const prefixes = [i.href, ...(i.match ?? [])];
    for (const p of prefixes) {
      const hit = pathname === p || (p !== '/' && pathname.startsWith(p.endsWith('/') ? p : `${p}/`)) || (p.endsWith('/') && pathname.startsWith(p));
      if (hit && (!best || p.length > best.len)) best = { href: i.href, len: p.length };
    }
  }
  return best?.href;
}

// ─── Breadcrumbs ──────────────────────────────────────────────────────────────

export type Crumb = { label: string; href?: string };

const TAB_LABEL: Record<string, string> = {
  timeline: 'Timeline', faculty: 'Faculty', participants: 'Participants', sessions: 'Sessions', academics: 'Academics', logistics: 'Logistics',
  finance: 'Finance', readiness: 'Readiness', tasks: 'Tasks', documents: 'Documents', discussion: 'Discussion', activity: 'Activity', edit: 'Edit',
};

/** Breadcrumb trail for a URL, resolving record ids to names. */
export function breadcrumbs(pathname: string, mode: AppMode, db: DB): Crumb[] {
  const seg = pathname.split('/').filter(Boolean);
  const home: Crumb = mode === 'faculty' ? { label: 'Dashboard', href: '/faculty-mode' } : mode === 'learner' ? { label: 'Home', href: '/learner-mode' } : { label: 'Dashboard', href: '/home' };
  const navItem = flatten(navFor(mode)).find((i) => i.href === activeHref(pathname, mode));
  if (!seg.length) return [home];
  const out: Crumb[] = [];
  const s0 = seg[0];
  if (s0 === 'programme' && seg[1] && seg[1] !== 'new') {
    const p = getProgramme(db, seg[1]);
    out.push({ label: 'Programmes', href: '/programmes' }, { label: p?.shortName ?? 'Programme', href: `/programme/${seg[1]}` });
    if (seg[2]) out.push({ label: TAB_LABEL[seg[2]] ?? seg[2] });
    return out;
  }
  if (s0 === 'faculty' && seg[1]?.startsWith('f-')) {
    const f = getFaculty(db, seg[1]);
    out.push({ label: 'Faculty', href: '/faculty' }, { label: facultyName(f), href: `/faculty/${seg[1]}` });
    if (seg[2] === 'availability') out.push({ label: 'Availability' });
    return out;
  }
  if (s0 === 'faculty-booking') {
    out.push({ label: 'Faculty', href: '/faculty' }, { label: 'Assignments', href: '/faculty/assignments' });
    if (seg[1] === 'new') out.push({ label: 'New tentative hold' });
    else {
      const b = db.facultyBookings.find((x) => x.id === seg[1]);
      out.push({ label: b ? `${facultyName(getFaculty(db, b.facultyId))} · ${getProgramme(db, b.programmeId)?.shortName ?? ''}` : 'Booking' });
    }
    return out;
  }
  if (s0 === 'faculty' && seg[1]) {
    out.push({ label: 'Faculty', href: '/faculty' }, { label: navItem?.label ?? seg[1] });
    return out;
  }
  if (s0 === 'client' && seg[1]) return [{ label: 'Clients', href: '/clients' }, { label: getClient(db, seg[1])?.shortName ?? 'Client' }];
  if (s0 === 'learner' && seg[1]) {
    const l = getLearner(db, seg[1]);
    return [{ label: 'Learners', href: '/learners' }, { label: l ? `${l.firstName} ${l.lastName}` : 'Learner' }];
  }
  if (s0 === 'session' && seg[1] && seg[1] !== 'new') return [{ label: 'Calendar', href: '/calendar' }, { label: getSession(db, seg[1])?.title ?? 'Session' }];
  if (s0 === 'fm' && seg[1] === 'programme' && seg[2]) return [home, { label: 'My programmes', href: '/faculty-mode/programmes' }, { label: getProgramme(db, seg[2])?.shortName ?? 'Programme' }];
  // Generic: section from nav, then a readable last segment
  if (navItem && navItem.href !== pathname) out.push({ label: navItem.label, href: navItem.href });
  else if (navItem) return navItem.href === home.href ? [home] : [home, { label: navItem.label }];
  const last = seg[seg.length - 1];
  out.push({ label: TAB_LABEL[last] ?? (last.length > 18 || last.includes('-') ? 'Details' : last.charAt(0).toUpperCase() + last.slice(1)) });
  return [home, ...out];
}
