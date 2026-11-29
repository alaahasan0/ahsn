import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { ListGroup, ListRow, ProgressBar, Section, Text, toneColors } from '@/components';
import { allConflicts, bookingsFor } from '@/data/availability';
import type { StaffRoleKey } from '@/data/models';
import { getStaff, groupTasks, inboxUnread, pendingApprovalsFor, programmePhase, readinessFor, sessionsOnDate } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canAccess, canFaculty } from '@/navigation/access';
import { useTheme } from '@/theme';
import { countdown, DEMO_TODAY, formatDate, formatDateLong, greeting } from '@/utils/dates';

import { readinessTone } from '../../../features/shared/helpers';
import { SmartAlertCard } from '../../../features/shared/Widgets';
import {
  AdminWidget,
  ApprovalsWidget,
  AssistantPrompt,
  AtRiskProgrammes,
  FacultyConfirmations,
  FinanceSnapshot,
  HeroCard,
  LogisticsWatch,
  Priorities,
  RegistrationsWidget,
  ReviewQueue,
  TodaySessions,
  useHero,
} from '../../../features/home/widgets';
import { Cell, DataTable } from '../../DataTable';
import { useGlobalFilters, useLayoutMode } from '../../layout';
import { DButton, DPage, KPI, MenuButton } from '../../ui';

const ROLE_ALERTS: Partial<Record<StaffRoleKey, string[]>> = {
  academic_coordinator: ['materials_missing', 'faculty_confirmation'],
  faculty_operations: ['schedule_conflict', 'faculty_confirmation', 'materials_missing'],
  logistics_coordinator: ['itinerary_missing', 'hotel_deadline', 'schedule_conflict'],
  finance_officer: ['budget_overrun', 'hotel_deadline'],
  finance_approver: ['budget_overrun'],
  learner_support: ['registration_incomplete', 'itinerary_missing'],
};

/** Role-specific context widgets, split for the middle and right columns. */
function roleColumns(role: StaffRoleKey): { middle: ReactNode[]; right: ReactNode[] } {
  switch (role) {
    case 'programme_manager':
      return { middle: [<TodaySessions key="s" />, <ApprovalsWidget key="a" />], right: [<FacultyAttention key="f" />, <AssistantPrompt key="ai" />] };
    case 'programme_coordinator':
      return { middle: [<TodaySessions key="s" />, <LogisticsWatch key="l" />], right: [<FacultyAttention key="f" />, <AssistantPrompt key="ai" />] };
    case 'academic_coordinator':
      return { middle: [<ReviewQueue key="r" />, <TodaySessions key="s" />], right: [<AssistantPrompt key="ai" />] };
    case 'faculty_operations':
      return { middle: [<FacultyAttention key="f" />, <FacultyConfirmations key="c" />], right: [<TodaySessions key="s" />] };
    case 'logistics_coordinator':
      return { middle: [<LogisticsWatch key="l" />, <TodaySessions key="s" />], right: [<FacultyAttention key="f" />] };
    case 'finance_officer':
      return { middle: [<FinanceSnapshot key="fs" />, <ApprovalsWidget key="a" />], right: [<AtRiskProgrammes key="r" />] };
    case 'finance_approver':
      return { middle: [<ApprovalsWidget key="a" />, <FinanceSnapshot key="fs" />], right: [<AtRiskProgrammes key="r" />] };
    case 'learner_support':
      return { middle: [<RegistrationsWidget key="rg" />], right: [<TodaySessions key="s" />] };
    case 'senior_management':
      return { middle: [<FinanceSnapshot key="fs" />, <AtRiskProgrammes key="r" />], right: [<FacultyAttention key="f" />, <AssistantPrompt key="ai" />] };
    default:
      return { middle: [<AdminWidget key="ad" />, <TodaySessions key="s" />], right: [<AssistantPrompt key="ai" />] };
  }
}

/** Staff dashboard for wide screens: KPIs, the next best action, readiness, and role context in columns. */
export default function DashboardDesktop() {
  const db = useDB();
  const { userId, role } = useSession();
  const { tier } = useLayoutMode();
  const { scope } = useGlobalFilters();
  const me = getStaff(db, userId);
  const hero = useHero(role);
  const roleLabel = db.roles.find((r) => r.key === role)?.label;
  const mine = groupTasks(db.tasks.filter((t) => t.ownerId === userId));
  const approvals = pendingApprovalsFor(db, userId);
  const facultyAccess = canAccess(role, 'facultyAvailability') && canFaculty(role, 'viewAvailability');
  const holds = facultyAccess ? bookingsFor(db).filter((b) => b.status === 'tentative_hold' && (b.expired || b.expiringSoon)) : [];
  const filter = ROLE_ALERTS[role];
  const alerts = db.smartAlerts.filter((a) => !a.dismissed && (!filter || filter.includes(a.kind)));
  const { middle, right } = roleColumns(role);
  const three = tier === 'desktop';

  const left = (
    <View style={{ gap: 4 }}>
      <HeroCard hero={hero} />
      <ReadinessTable scope={scope} />
      <Priorities />
    </View>
  );
  const alertsCol = alerts.length ? (
    <Section title="Smart alerts" subtitle={`${alerts.length} things ProgrammeOS noticed`} action="See all" onAction={() => router.push('/alerts')}>
      <View style={{ gap: 10 }}>
        {alerts.slice(0, 4).map((a) => (
          <SmartAlertCard key={a.id} alert={a} />
        ))}
      </View>
    </Section>
  ) : null;

  return (
    <DPage
      eyebrow={formatDateLong(DEMO_TODAY, true)}
      title={`${greeting()}, ${me?.name.replace(/^Dr\. /, '').split(' ')[0]}`}
      subtitle={`${roleLabel} · times shown in Gulf Standard Time (Dubai)`}
      actions={
        <>
          <DButton label="Ask ProgrammeOS" icon="sparkles" onPress={() => router.push('/assistant')} />
          <MenuButton
            label="Quick actions"
            icon="plus"
            variant="primary"
            items={[
              { label: 'New task', icon: 'square-check-big', onPress: () => router.push('/task/new') },
              { label: 'New session', icon: 'calendar-plus', onPress: () => router.push('/session/new') },
              ...(canFaculty(role, 'manageBookings') ? [{ label: 'Tentative faculty hold', icon: 'hourglass' as const, onPress: () => router.push('/faculty-booking/new') }] : []),
              { label: 'Log an expense', icon: 'receipt', onPress: () => router.push('/expense/new') },
              { label: 'Upload a document', icon: 'upload', onPress: () => router.push('/document/upload') },
              { label: 'Voice to action', icon: 'mic', onPress: () => router.push('/voice') },
            ]}
          />
        </>
      }>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Overdue tasks" value={String(mine.overdue.length)} detail="Assigned to you" tone={mine.overdue.length ? 'danger' : 'success'} icon="circle-alert" onPress={() => router.push('/tasks')} />
        <KPI label="Due today" value={String(mine.today.length)} detail={`${mine.week.length} more this week`} tone="accent" icon="square-check-big" onPress={() => router.push('/tasks')} />
        <KPI label="Sessions today" value={String(sessionsOnDate(db, DEMO_TODAY).length)} detail="Across all programmes" tone="violet" icon="calendar-days" onPress={() => router.push('/calendar')} />
        <KPI label="Awaiting your approval" value={String(approvals.length)} detail={approvals.some((a) => a.urgent) ? 'Includes urgent items' : 'Nothing urgent'} tone={approvals.length ? 'warning' : undefined} icon="stamp" onPress={() => router.push('/approvals')} />
        {facultyAccess ? <KPI label="Faculty holds to act on" value={String(holds.length)} detail="Expired or expiring within 5 days" tone={holds.length ? 'warning' : 'success'} icon="hourglass" onPress={() => router.push('/faculty/assignments')} /> : null}
        <KPI label="Unread messages" value={String(inboxUnread(db))} detail="Email, WhatsApp and internal" icon="inbox" onPress={() => router.push('/inbox')} />
      </View>
      {three ? (
        <View style={{ flexDirection: 'row', gap: 20, alignItems: 'flex-start' }}>
          <View style={{ flex: 1.35, minWidth: 0 }}>{left}</View>
          <View style={{ flex: 1, minWidth: 0 }}>{middle}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            {alertsCol}
            {right}
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: tier === 'tablet' ? 'column' : 'row', gap: 20, alignItems: 'flex-start' }}>
          <View style={{ flex: 1.3, minWidth: 0, alignSelf: 'stretch' }}>
            {left}
            {middle}
          </View>
          <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch' }}>
            {alertsCol}
            {right}
          </View>
        </View>
      )}
    </DPage>
  );
}

/** Upcoming programmes with readiness, as a compact sortable table. */
function ReadinessTable({ scope }: { scope: string }) {
  const db = useDB();
  const { colors } = useTheme();
  const { userId } = useSession();
  const rows = db.programmes
    .filter((p) => programmePhase(p) === 'upcoming' && (scope !== 'mine' || p.managerId === userId))
    .map((p) => ({ p, r: readinessFor(db, p.id) }));
  return (
    <Section title="Programme readiness" subtitle="Upcoming programmes · Go / No-Go threshold per programme" action="All programmes" onAction={() => router.push('/programmes')}>
      <DataTable
        rows={rows}
        rowKey={(x) => x.p.id}
        dense
        minTableWidth={400}
        onRowPress={(x) => router.push(`/programme/${x.p.id}/readiness` as Href)}
        initialSort={{ key: 'start', dir: 'asc' }}
        empty={<Text tone="secondary">No upcoming programmes in this scope.</Text>}
        columns={[
          { key: 'name', header: 'Programme', flex: 1.6, sort: (x) => x.p.name, render: (x) => <Cell title={x.p.shortName} subtitle={x.p.name} /> },
          { key: 'start', header: 'Starts', width: 100, sort: (x) => x.p.startDate, render: (x) => <Cell title={formatDate(x.p.startDate, { year: false })} subtitle={countdown(x.p.startDate)} strong={false} /> },
          {
            key: 'ready',
            header: 'Readiness',
            width: 118,
            sort: (x) => x.r.overall,
            render: (x) => {
              const tc = toneColors(readinessTone(x.r.overall, x.r.threshold), colors);
              return (
                <View style={{ gap: 4, width: 100 }}>
                  <Text variant="footnote" weight="semibold" color={tc.fg} tabular>
                    {Math.round(x.r.overall)}% <Text variant="caption" tone="tertiary">/ {x.r.threshold}%</Text>
                  </Text>
                  <ProgressBar value={x.r.overall} color={tc.solid} />
                </View>
              );
            },
          },
          { key: 'crit', header: 'Crit.', width: 52, align: 'right', sort: (x) => x.r.criticalCount, render: (x) => <Text variant="footnote" tone={x.r.criticalCount ? 'danger' : 'tertiary'} tabular>{x.r.criticalCount}</Text> },
        ]}
      />
    </Section>
  );
}

/** Faculty holds and conflicts that need a decision (staff with availability access only). */
function FacultyAttention() {
  const db = useDB();
  const { role } = useSession();
  if (!canAccess(role, 'facultyAvailability')) return null;
  const holds = bookingsFor(db).filter((b) => b.status === 'tentative_hold' && (b.expired || b.expiringSoon));
  const conflicts = allConflicts(db).conflicts.filter((c) => c.severity !== 'info').slice(0, 3);
  if (!holds.length && !conflicts.length) return null;
  return (
    <Section title="Faculty availability" subtitle="Holds and conflicts that need a decision" action="Assignments" onAction={() => router.push('/faculty/assignments')}>
      <ListGroup>
        {conflicts.map((c) => (
          <ListRow key={c.id} icon="triangle-alert" iconTone={c.severity === 'blocking' ? 'danger' : 'warning'} title={c.title} subtitle={c.detail} numberOfLines={2} onPress={() => router.push(c.bookingId ? (`/faculty-booking/${c.bookingId}` as Href) : '/faculty/availability')} />
        ))}
        {holds.map((b) => (
          <ListRow
            key={b.id}
            icon="hourglass"
            iconTone={b.expired ? 'danger' : 'warning'}
            title={`${db.faculty.find((f) => f.id === b.facultyId)?.name} · ${db.programmes.find((p) => p.id === b.programmeId)?.shortName}`}
            subtitle={b.expired ? 'Tentative hold expired — extend or release' : `Tentative hold expires in ${b.daysToExpiry} day${b.daysToExpiry === 1 ? '' : 's'}`}
            onPress={() => router.push(`/faculty-booking/${b.id}` as Href)}
          />
        ))}
      </ListGroup>
    </Section>
  );
}
