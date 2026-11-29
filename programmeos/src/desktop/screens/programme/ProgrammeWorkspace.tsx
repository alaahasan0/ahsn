import { router, type Href } from 'expo-router';
import { type ComponentType, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar, Banner, Icon, KeyValue, ProgressBar, ProgressRing, StageDots, StatusPill, Text, toneColors, useDialog, useToast, type IconName } from '@/components';
import { bookingsFor } from '@/data/availability';
import type { Programme } from '@/data/models';
import {
  deliveryProgress,
  facultyName,
  getClient,
  getFaculty,
  getStaff,
  LIFECYCLE,
  lifecycleIndex,
  programmeFinance,
  programmePhase,
  readinessFor,
  sessionsOnDate,
  sortByPriority,
} from '@/data/selectors';
import { useSession } from '@/data/session';
import { useActions, useDB } from '@/data/store';
import { canAccess, canSeeFinancials } from '@/navigation/access';
import { useTheme } from '@/theme';
import { countdown, durationLabel, formatDate, formatRange, TIMEZONES, tzOffsetLabel } from '@/utils/dates';
import { moneyCompact } from '@/utils/format';

import { BookingBadge } from '../../../features/availability/visuals';
import { ProgrammeNotFound, useProgrammeParam } from '../../../features/programmes/useProgrammeParam';
import { DELIVERY_ICON, READINESS_ICON, readinessTone, readinessToneColor } from '../../../features/shared/helpers';
import { ActivityFeed, SessionRow, TaskRow } from '../../../features/shared/Rows';
import { adaptive, DesktopChromeProvider, useLayoutMode } from '../../layout';
import { DButton, DTabs, MenuButton, Panel } from '../../ui';

export type ProgrammeTab = 'overview' | 'readiness' | 'sessions' | 'faculty' | 'participants' | 'academics' | 'logistics' | 'finance' | 'tasks' | 'documents' | 'timeline' | 'discussion' | 'activity';

const TABS: { key: ProgrammeTab; label: string; icon: IconName }[] = [
  { key: 'overview', label: 'Overview', icon: 'layout-dashboard' },
  { key: 'readiness', label: 'Readiness', icon: 'gauge' },
  { key: 'sessions', label: 'Schedule', icon: 'calendar-days' },
  { key: 'faculty', label: 'Faculty', icon: 'users' },
  { key: 'participants', label: 'Participants', icon: 'graduation-cap' },
  { key: 'academics', label: 'Academics', icon: 'book-open' },
  { key: 'logistics', label: 'Logistics', icon: 'bed-double' },
  { key: 'finance', label: 'Finance', icon: 'wallet' },
  { key: 'tasks', label: 'Tasks', icon: 'square-check-big' },
  { key: 'documents', label: 'Documents', icon: 'folder' },
  { key: 'timeline', label: 'Timeline', icon: 'route' },
  { key: 'discussion', label: 'Discussion', icon: 'message-square' },
  { key: 'activity', label: 'Activity', icon: 'history' },
];

const tabHref = (id: string, tab: ProgrammeTab) => (tab === 'overview' ? `/programme/${id}` : `/programme/${id}/${tab}`) as Href;

/**
 * Desktop programme workspace: a persistent header (identity, six status dimensions, key
 * facts, actions) and a tab bar over every programme section. Section screens shared with
 * mobile render inside it with a compact header.
 */
export function ProgrammeFrame({ tab, children }: { tab: ProgrammeTab; children: ReactNode }) {
  const p = useProgrammeParam();
  if (!p) return <ProgrammeNotFound />;
  return (
    <Frame p={p} tab={tab}>
      {children}
    </Frame>
  );
}

function Frame({ p, tab, children }: { p: Programme; tab: ProgrammeTab; children: ReactNode }) {
  const db = useDB();
  const { colors } = useTheme();
  const { role } = useSession();
  const actions = useActions();
  const dialog = useDialog();
  const toast = useToast();
  const client = getClient(db, p.clientId);
  const seeFin = canSeeFinancials(role);
  const openTasks = db.tasks.filter((t) => t.programmeId === p.id && t.status !== 'Done').length;
  const tabs = TABS.filter((t) => t.key !== 'finance' || seeFin).map((t) => ({
    value: t.key,
    label: t.label,
    icon: t.icon,
    count: t.key === 'tasks' ? openTasks : t.key === 'documents' ? db.documents.filter((d) => d.programmeId === p.id).length : undefined,
  }));

  const archive = async () => {
    const { confirmed } = await dialog.confirm({
      title: p.archived ? 'Restore programme?' : 'Archive programme?',
      message: p.archived ? 'It will reappear in active lists.' : 'The workspace becomes read-only and moves to the archive. You can restore it at any time.',
      confirmLabel: p.archived ? 'Restore' : 'Archive',
      icon: 'archive',
      destructive: !p.archived,
    });
    if (confirmed) {
      actions.archiveProgramme(p.id, !p.archived);
      toast.show({ message: p.archived ? 'Programme restored' : 'Programme archived', icon: 'archive' });
    }
  };

  const facts: { icon: IconName; text: string }[] = [
    { icon: 'calendar', text: `${formatRange(p.startDate, p.endDate)} · ${durationLabel(p.startDate, p.endDate)}` },
    { icon: DELIVERY_ICON[p.deliveryMode], text: p.deliveryMode },
    { icon: 'map-pin', text: p.location.split(',').slice(0, 2).join(',') },
    { icon: 'globe', text: `${TIMEZONES[p.timeZone].city} · ${TIMEZONES[p.timeZone].abbr}` },
    { icon: 'user-round', text: getStaff(db, p.managerId)?.name ?? '' },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingHorizontal: 28, paddingTop: 18, gap: 10, backgroundColor: colors.background }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
          <View style={{ width: 6, height: 52, borderRadius: 3, backgroundColor: `hsl(${p.accentHue}, 62%, 52%)`, marginTop: 2 }} />
          <View style={{ flex: 1, minWidth: 280, gap: 2 }}>
            <Text variant="overline" tone="tertiary" numberOfLines={1}>
              {p.code} · {client?.name}
            </Text>
            <Text variant="title1" accessibilityRole="header" numberOfLines={1}>
              {p.name}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 4 }}>
              {facts.map((f) => (
                <View key={f.icon + f.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Icon name={f.icon} size={13} tone="tertiary" />
                  <Text variant="footnote" tone="secondary" numberOfLines={1}>
                    {f.text}
                  </Text>
                </View>
              ))}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <DButton label="Edit" icon="pencil" onPress={() => router.push(`/programme/${p.id}/edit` as Href)} disabled={p.archived} />
            <MenuButton
              label="Add"
              icon="plus"
              variant="primary"
              items={[
                { label: 'Task', icon: 'square-check-big', onPress: () => router.push(`/task/new?programme=${p.id}` as Href) },
                { label: 'Session', icon: 'calendar-plus', onPress: () => router.push(`/session/new?programme=${p.id}` as Href) },
                ...(canAccess(role, 'facultyAvailability') ? [{ label: 'Tentative faculty hold', icon: 'hourglass' as const, onPress: () => router.push(`/faculty-booking/new?programme=${p.id}` as Href) }] : []),
                { label: 'Assign faculty', icon: 'user-plus', onPress: () => router.push(`/faculty/assign?programme=${p.id}` as Href) },
                { label: 'Participants', icon: 'graduation-cap', onPress: () => router.push(`/learners/register?programme=${p.id}` as Href) },
                { label: 'Upload document', icon: 'upload', onPress: () => router.push(`/document/upload?programme=${p.id}` as Href) },
                ...(seeFin ? [{ label: 'Expense', icon: 'receipt' as const, onPress: () => router.push(`/expense/new?programme=${p.id}` as Href) }] : []),
              ]}
            />
            <MenuButton
              accessibilityLabel="More programme actions"
              items={[
                { label: 'Ask the assistant', icon: 'sparkles', onPress: () => router.push(`/assistant?q=${encodeURIComponent(`What is still pending before ${p.shortName}?`)}` as Href) },
                { label: 'Duplicate as new programme', icon: 'copy', onPress: () => router.push(`/programme/new?from=${p.id}` as Href) },
                { label: 'Copy workspace link', icon: 'link-2', onPress: () => toast.show({ message: 'Link copied (simulated)', detail: `programmeos.app/p/${p.code}`, icon: 'link-2' }) },
                { label: '', divider: true },
                { label: p.archived ? 'Restore from archive' : 'Archive programme', icon: 'archive', onPress: archive, destructive: !p.archived },
              ]}
            />
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {DIMENSIONS.map((d) => (
            <View key={d.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 8, paddingRight: 4, paddingVertical: 3, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }} accessibilityLabel={`${d.label}: ${p.status[d.key]}`}>
              <Icon name={d.icon} size={12} tone="tertiary" />
              <Text variant="caption" tone="secondary">
                {d.label}
              </Text>
              <StatusPill label={p.status[d.key]} />
            </View>
          ))}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
          <View style={{ flex: 1 }}>
            <DTabs value={tab} onChange={(t) => router.replace(tabHref(p.id, t))} tabs={tabs} />
          </View>
        </ScrollView>
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        {p.archived && tab !== 'overview' ? <Banner tone="neutral" icon="archive" title="Archived · read-only" style={{ marginHorizontal: 28, marginTop: 10 }} /> : null}
        <DesktopChromeProvider value={{ compactHeader: true, hideEyebrow: true }}>{children}</DesktopChromeProvider>
      </View>
    </View>
  );
}

const DIMENSIONS: { key: keyof Programme['status']; label: string; icon: IconName }[] = [
  { key: 'commercial', label: 'Commercial', icon: 'handshake' },
  { key: 'operational', label: 'Operational', icon: 'clipboard-list' },
  { key: 'academic', label: 'Academic', icon: 'book-open' },
  { key: 'logistics', label: 'Logistics', icon: 'plane' },
  { key: 'financial', label: 'Financial', icon: 'wallet' },
  { key: 'delivery', label: 'Delivery', icon: 'presentation' },
];

/** Wrap a shared section screen so desktop shows it inside the programme workspace. */
export function programmeTab<P extends object>(Mobile: ComponentType<P>, tab: ProgrammeTab) {
  function InWorkspace(props: P) {
    return (
      <ProgrammeFrame tab={tab}>
        <Mobile {...props} />
      </ProgrammeFrame>
    );
  }
  return adaptive(Mobile, InWorkspace);
}

// ─── Overview tab ─────────────────────────────────────────────────────────────

export function ProgrammeOverviewDesktop() {
  return (
    <ProgrammeFrame tab="overview">
      <OverviewBody />
    </ProgrammeFrame>
  );
}

function OverviewBody() {
  const p = useProgrammeParam()!;
  const db = useDB();
  const { colors } = useTheme();
  const { role } = useSession();
  const { tier } = useLayoutMode();
  const seeFin = canSeeFinancials(role);
  const phase = programmePhase(p);
  const r = readinessFor(db, p.id);
  const fin = programmeFinance(db, p.id);
  const stageIdx = lifecycleIndex(p.stage);
  const openTasks = db.tasks.filter((t) => t.programmeId === p.id && t.status !== 'Done').sort(sortByPriority);
  const sessions = db.sessions.filter((s) => s.programmeId === p.id && s.status !== 'Cancelled').sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const nextSessions = (phase === 'completed' ? sessions.slice(-3) : sessions.filter((s) => s.date >= (phase === 'upcoming' ? p.startDate : '0'))).slice(0, 4);
  const enrol = db.enrollments.filter((e) => e.programmeId === p.id && e.status !== 'Withdrawn');
  const registered = enrol.filter((e) => ['Registered', 'Confirmed', 'Attending', 'Completed'].includes(e.status)).length;
  const bookings = bookingsFor(db).filter((b) => b.programmeId === p.id && (b.status === 'tentative_hold' || b.status === 'confirmed'));
  const assignments = db.facultyAssignments.filter((a) => a.programmeId === p.id && a.status !== 'Declined' && a.status !== 'Withdrawn');
  const activity = db.activity.filter((a) => a.programmeId === p.id);
  const ringValue = phase === 'upcoming' ? r.overall : phase === 'in_delivery' ? deliveryProgress(p) : phase === 'cancelled' ? 0 : 100;
  const ringTone = phase === 'upcoming' ? readinessTone(r.overall, r.threshold) : phase === 'in_delivery' ? 'violet' : phase === 'cancelled' ? 'neutral' : 'success';
  const tc = toneColors(ringTone as never, colors);
  const todayCount = sessionsOnDate(db, '2027-03-29', (s) => s.programmeId === p.id).length;

  const col1 = (
    <View style={{ gap: 16 }}>
      <Panel>
        <View style={{ flexDirection: 'row', gap: 18, alignItems: 'center' }}>
          <ProgressRing value={ringValue} size={92} stroke={8} color={tc.solid}>
            {phase === 'cancelled' ? (
              <Icon name="ban" size={26} tone="tertiary" />
            ) : (
              <Text variant="title2" tabular>
                {Math.round(ringValue)}%
              </Text>
            )}
          </ProgressRing>
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="overline" tone="tertiary">
              {phase === 'upcoming' ? 'Readiness' : phase === 'in_delivery' ? 'Delivery progress' : phase === 'cancelled' ? 'Cancelled' : 'Completed'}
            </Text>
            <Text variant="title3">{phase === 'upcoming' ? `${countdown(p.startDate)} · Go / No-Go ${formatDate(r.goNoGoDate, { year: false })}` : phase === 'in_delivery' ? `In delivery now${todayCount ? ` · ${todayCount} session${todayCount === 1 ? '' : 's'} today` : ''}` : formatRange(p.startDate, p.endDate)}</Text>
            <Text variant="callout" tone="secondary">
              {phase === 'upcoming' ? `${r.pendingCount} open items · ${r.criticalCount} critical · threshold ${r.threshold}%` : p.cancelled ? p.cancellationReason : `${formatRange(p.startDate, p.endDate)} · ${durationLabel(p.startDate, p.endDate)}`}
            </Text>
            <View style={{ gap: 5, marginTop: 6 }}>
              <Text variant="footnote" tone="secondary">
                Stage {stageIdx + 1} of {LIFECYCLE.length} · <Text variant="footnote" weight="semibold">{LIFECYCLE[stageIdx]?.label}</Text>
              </Text>
              <StageDots total={LIFECYCLE.length} current={stageIdx} />
            </View>
          </View>
          {phase === 'upcoming' ? <DButton label="Open readiness" iconRight="arrow-right" variant="tinted" onPress={() => router.replace(tabHref(p.id, 'readiness'))} /> : null}
        </View>
      </Panel>
      {phase === 'upcoming' ? (
        <Panel title="Readiness by area" subtitle="Each area has an owner and a due date" actions={<DButton label="Details" variant="ghost" size="sm" onPress={() => router.replace(tabHref(p.id, 'readiness'))} />}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 12 }}>
            {r.categories
              .filter((c) => c.applicable)
              .map((c) => {
                const ctc = toneColors(readinessToneColor(c.tone), colors);
                return (
                  <View key={c.key} style={{ flexBasis: '45%', flexGrow: 1, gap: 5 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Icon name={READINESS_ICON[c.key]} size={14} tone="tertiary" />
                      <Text variant="footnote" style={{ flex: 1 }} numberOfLines={1}>
                        {c.label}
                      </Text>
                      <Text variant="footnote" weight="semibold" color={ctc.fg} tabular>
                        {c.done}/{c.total}
                      </Text>
                    </View>
                    <ProgressBar value={c.percent} color={ctc.solid} />
                  </View>
                );
              })}
          </View>
        </Panel>
      ) : null}
      <Panel title="Next actions" subtitle={`${openTasks.length} open tasks`} padded={false} actions={<DButton label="All tasks" variant="ghost" size="sm" onPress={() => router.replace(tabHref(p.id, 'tasks'))} />}>
        {openTasks.length ? openTasks.slice(0, 5).map((t) => <TaskRow key={t.id} task={t} showProgramme={false} showOwner />) : <Text tone="secondary" style={{ padding: 16 }}>No open tasks.</Text>}
      </Panel>
      <Panel title="Schedule" subtitle={`${sessions.length} sessions · times in ${TIMEZONES[p.timeZone].abbr} (${tzOffsetLabel(p.timeZone, p.startDate)})`} padded={false} actions={<DButton label="Full schedule" variant="ghost" size="sm" onPress={() => router.replace(tabHref(p.id, 'sessions'))} />}>
        {nextSessions.length ? nextSessions.map((s) => <SessionRow key={s.id} session={s} showProgramme={false} showDate viewerTz={p.timeZone} />) : <Text tone="secondary" style={{ padding: 16 }}>No sessions scheduled yet.</Text>}
      </Panel>
    </View>
  );

  const col2 = (
    <View style={{ gap: 16 }}>
      {seeFin ? (
        <Panel title="Financials" subtitle="Illustrative figures" actions={<DButton label="Finance" variant="ghost" size="sm" onPress={() => router.replace(tabHref(p.id, 'finance'))} />}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
            {[
              ['Contract', moneyCompact(p.contractValue)],
              ['Budget', moneyCompact(fin.budget)],
              ['Committed', moneyCompact(fin.committed)],
              ['Actual', moneyCompact(fin.actual)],
              ['Revenue', moneyCompact(p.revenue)],
              ['Margin', `${fin.marginPct.toFixed(1)}%`],
            ].map(([k, v]) => (
              <View key={k} style={{ flexBasis: '28%', flexGrow: 1 }}>
                <Text variant="caption" tone="secondary">
                  {k}
                </Text>
                <Text variant="headline" tabular color={k === 'Margin' ? colors[fin.marginPct >= 30 ? 'success' : 'warning'] : undefined}>
                  {v}
                </Text>
              </View>
            ))}
          </View>
          <View style={{ gap: 4, marginTop: 12 }}>
            <Text variant="caption" tone="tertiary">
              Budget used (committed + actual)
            </Text>
            <ProgressBar value={fin.budget ? ((fin.committed + fin.actual) / fin.budget) * 100 : 0} color={colors[(fin.committed + fin.actual) / Math.max(1, fin.budget) > 1 ? 'danger' : 'accent']} />
          </View>
        </Panel>
      ) : null}
      <Panel title="Faculty" subtitle={bookings.length ? `${bookings.filter((b) => b.status === 'confirmed').length} confirmed · ${bookings.filter((b) => b.status === 'tentative_hold').length} on tentative hold` : `${assignments.length} assigned`} padded={false} actions={<DButton label="Manage" variant="ghost" size="sm" onPress={() => router.replace(tabHref(p.id, 'faculty'))} />}>
        {assignments.length ? (
          assignments.map((a) => {
            const f = getFaculty(db, a.facultyId);
            const b = bookings.find((x) => x.facultyId === a.facultyId);
            return (
              <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border }}>
                <Avatar name={f?.name ?? ''} hue={f?.avatarHue} initials={f?.initials} size={30} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text variant="footnote" weight="semibold" numberOfLines={1}>
                    {facultyName(f)}
                  </Text>
                  <Text variant="caption" tone="secondary" numberOfLines={1}>
                    {a.role} · {a.status}
                  </Text>
                </View>
                {b ? <BookingBadge status={b.status} expired={b.expired} /> : null}
              </View>
            );
          })
        ) : (
          <Text tone="secondary" style={{ padding: 16 }}>
            No faculty assigned yet.
          </Text>
        )}
      </Panel>
      <Panel title="Participants" subtitle={`${registered} registered of ${p.capacity} places`} actions={<DButton label="Open" variant="ghost" size="sm" onPress={() => router.replace(tabHref(p.id, 'participants'))} />}>
        <ProgressBar value={(registered / Math.max(1, p.capacity)) * 100} color={colors.success} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          {Object.entries(enrol.reduce<Record<string, number>>((m, e) => ({ ...m, [e.status]: (m[e.status] ?? 0) + 1 }), {})).map(([k, v]) => (
            <StatusPill key={k} label={`${k} · ${v}`} tone={undefined} />
          ))}
        </View>
      </Panel>
    </View>
  );

  const col3 = (
    <View style={{ gap: 16 }}>
      <Panel title="Programme details" padded={false}>
        <View style={{ paddingHorizontal: 12 }}>
          <KeyValue label="Client" value={getClient(db, p.clientId)?.name ?? ''} icon="building-2" onPress={() => router.push(`/client/${p.clientId}` as Href)} />
          <KeyValue label="Manager" value={getStaff(db, p.managerId)?.name ?? ''} icon="user-round" onPress={() => router.push(`/person/${p.managerId}` as Href)} />
          <KeyValue label="Owner" value={getStaff(db, p.ownerId)?.name ?? ''} icon="briefcase" />
          <KeyValue label="Coordinator" value={getStaff(db, p.coordinatorId)?.name ?? ''} icon="clipboard-list" />
          <KeyValue label="Type" value={p.type} icon="layers" />
          <KeyValue label="Time zone" value={`${TIMEZONES[p.timeZone].city} · ${TIMEZONES[p.timeZone].abbr} (${tzOffsetLabel(p.timeZone, p.startDate)})`} icon="globe" />
          <KeyValue label="Location" value={p.location} icon="map-pin" multiline />
          <KeyValue label="Capacity" value={`${p.capacity} participants`} icon="users" last />
        </View>
      </Panel>
      <Panel title="About">
        <Text variant="callout" tone="secondary">
          {p.description}
        </Text>
        <View style={{ gap: 8, marginTop: 10 }}>
          {p.objectives.map((o) => (
            <View key={o} style={{ flexDirection: 'row', gap: 8 }}>
              <Icon name="target" size={15} tone="accent" />
              <Text variant="footnote" style={{ flex: 1 }}>
                {o}
              </Text>
            </View>
          ))}
        </View>
      </Panel>
      {activity.length ? (
        <Panel title="Recent activity" actions={<DButton label="History" variant="ghost" size="sm" onPress={() => router.replace(tabHref(p.id, 'activity'))} />}>
          <ActivityFeed items={activity} limit={5} />
        </Panel>
      ) : null}
    </View>
  );

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 28, paddingTop: 16, gap: 16 }}>
      {p.cancelled ? <Banner tone="neutral" icon="ban" title="Programme cancelled" message={p.cancellationReason} /> : null}
      {p.archived ? <Banner tone="neutral" icon="archive" title="Archived · read-only" message="This programme completed financial closure and was archived." /> : null}
      {p.clientDecisionDue && (p.status.commercial === 'Proposal' || p.status.commercial === 'Negotiation') ? <Banner tone="info" icon="hourglass" title={`Awaiting client decision · expected ${formatDate(p.clientDecisionDue, { year: false })}`} message="Faculty can be held tentatively now and confirmed when the client approves." /> : null}
      {tier === 'desktop' ? (
        <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
          <View style={{ flex: 1.5, minWidth: 0 }}>{col1}</View>
          <View style={{ flex: 1, minWidth: 0 }}>{col2}</View>
          <View style={{ flex: 1, minWidth: 0 }}>{col3}</View>
        </View>
      ) : (
        <View style={{ flexDirection: tier === 'tablet' ? 'column' : 'row', gap: 16, alignItems: 'flex-start' }}>
          <View style={{ flex: 1.4, minWidth: 0, alignSelf: 'stretch' }}>{col1}</View>
          <View style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', gap: 16 }}>
            {col2}
            {col3}
          </View>
        </View>
      )}
    </ScrollView>
  );
}
