import type { StaffRoleKey } from '@/data/models';

/**
 * Role-based access for the internal staff experience. The prototype shows a designed
 * "Permission restricted" state instead of hiding modules entirely, so a reviewer can see
 * how access control will behave once real permissions exist.
 */
export type ModuleKey =
  | 'programmes'
  | 'people'
  | 'faculty'
  | 'learners'
  | 'clients'
  | 'calendar'
  | 'finance'
  | 'academics'
  | 'logistics'
  | 'approvals'
  | 'documents'
  | 'reports'
  | 'workflows'
  | 'assistant'
  | 'settings'
  | 'admin'
  | 'facultyAvailability';

const ALL: StaffRoleKey[] = [
  'programme_manager',
  'programme_coordinator',
  'academic_coordinator',
  'faculty_operations',
  'logistics_coordinator',
  'finance_officer',
  'finance_approver',
  'learner_support',
  'senior_management',
  'administrator',
];

export const moduleAccess: Record<ModuleKey, StaffRoleKey[]> = {
  programmes: ALL,
  people: ALL,
  faculty: ALL,
  learners: ALL,
  clients: ['programme_manager', 'programme_coordinator', 'senior_management', 'finance_officer', 'finance_approver', 'administrator'],
  calendar: ALL,
  finance: ['programme_manager', 'finance_officer', 'finance_approver', 'senior_management', 'administrator'],
  academics: ALL,
  logistics: ['programme_manager', 'programme_coordinator', 'logistics_coordinator', 'faculty_operations', 'learner_support', 'senior_management', 'administrator', 'finance_officer', 'finance_approver'],
  approvals: ALL,
  documents: ALL,
  reports: ['programme_manager', 'senior_management', 'finance_officer', 'finance_approver', 'administrator', 'academic_coordinator'],
  workflows: ALL,
  assistant: ALL,
  settings: ALL,
  admin: ['administrator'],
  // Faculty calendars are operational data: visible to the teams that plan teaching, not to
  // finance or learner-support roles.
  facultyAvailability: ['programme_manager', 'programme_coordinator', 'academic_coordinator', 'faculty_operations', 'logistics_coordinator', 'senior_management', 'administrator'],
};

export function canAccess(role: StaffRoleKey, module: ModuleKey) {
  return moduleAccess[module].includes(role);
}

/** Financial figures (contract value, margin) are hidden from roles without finance access. */
export function canSeeFinancials(role: StaffRoleKey) {
  return canAccess(role, 'finance');
}

/**
 * Faculty booking capabilities (same on web and mobile).
 *   viewAvailability    — see faculty calendars, the availability dashboard and workload
 *   manageBookings      — create, extend and release tentative holds
 *   confirmBookings     — convert a tentative hold into a confirmed booking
 *   editAvailability    — change a faculty member's declared availability on their behalf
 */
export type FacultyCapability = 'viewAvailability' | 'manageBookings' | 'confirmBookings' | 'editAvailability';

const facultyCapabilities: Record<FacultyCapability, StaffRoleKey[]> = {
  viewAvailability: moduleAccess.facultyAvailability,
  manageBookings: ['programme_manager', 'programme_coordinator', 'faculty_operations', 'administrator'],
  confirmBookings: ['programme_manager', 'faculty_operations', 'administrator'],
  editAvailability: ['faculty_operations', 'administrator'],
};

export function canFaculty(role: StaffRoleKey, cap: FacultyCapability) {
  return facultyCapabilities[cap].includes(role);
}

/** Which experience a URL belongs to, so a session can never open another experience's pages. */
export type RouteExperience = 'staff' | 'faculty' | 'learner' | 'shared';

export function routeExperience(pathname: string): RouteExperience {
  if (pathname === '/' || pathname.startsWith('/welcome') || pathname.startsWith('/role-switcher') || pathname.startsWith('/states') || pathname.startsWith('/settings')) return 'shared';
  if (pathname.startsWith('/faculty-mode') || pathname.startsWith('/fm/')) return 'faculty';
  if (pathname.startsWith('/learner-mode') || pathname.startsWith('/lm/')) return 'learner';
  return 'staff';
}
