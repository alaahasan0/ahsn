import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Icon, ProgressBar, StatusPill, Text } from '@/components';
import { allConflicts, bookingView, type BookingView } from '@/data/availability';
import { getProgramme, unreadCount } from '@/data/selectors';
import { useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { dueLabel, formatDate, formatDateLong, formatRange, greeting, timeAgo, tzAbbr } from '@/utils/dates';

import { BookingBadge, ConflictBadge } from '../../../features/availability/visuals';
import { inZone, localNow, modeLine, PersonaSessionRow, startsIn } from '../../../features/faculty-mode/common';
import { useFacultyScope } from '../../../features/faculty-mode/data';
import { AvailabilityCard } from '../../../features/faculty-mode/FacultyHomeScreen';
import { announcements, moduleProgress, useLearnerScope } from '../../../features/learner-mode/data';
import { NOTIFICATION_ICON } from '../../../features/shared/helpers';
import { Cell, DataTable } from '../../DataTable';
import { useLayoutMode } from '../../layout';
import { DButton, DPage, DTabs, KPI, Panel } from '../../ui';

function Columns({ cols }: { cols: React.ReactNode[] }) {
  const { tier } = useLayoutMode();
  if (tier === 'desktop')
    return (
      <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
        {cols.map((c, i) => (
          <View key={i} style={{ flex: i === 0 ? 1.35 : 1, minWidth: 0, gap: 16 }}>
            {c}
          </View>
        ))}
      </View>
    );
  return (
    <View style={{ flexDirection: tier === 'tablet' ? 'column' : 'row', gap: 16, alignItems: 'flex-start' }}>
      <View style={{ flex: 1.3, minWidth: 0, gap: 16, alignSelf: 'stretch' }}>{cols[0]}</View>
      <View style={{ flex: 1, minWidth: 0, gap: 16, alignSelf: 'stretch' }}>{cols.slice(1)}</View>
    </View>
  );
}

function NotificationList({ items, empty }: { items: { id: string; title: string; body: string; date: string; read: boolean; route?: string; category: keyof typeof NOTIFICATION_ICON }[]; empty: string }) {
  const { colors } = useTheme();
  if (!items.length)
    return (
      <Text tone="secondary" style={{ padding: 16 }}>
        {empty}
      </Text>
    );
  return (
    <>
      {items.map((n) => (
        <View key={n.id} style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Icon name={NOTIFICATION_ICON[n.category].icon} size={16} tone={n.read ? 'tertiary' : 'accent'} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text variant="footnote" weight={n.read ? 'regular' : 'semibold'} numberOfLines={2}>
              {n.title}
            </Text>
            <Text variant="caption" tone="secondary" numberOfLines={2}>
              {n.body}
            </Text>
          </View>
          <Text variant="caption" tone="tertiary">
            {timeAgo(n.date)}
          </Text>
        </View>
      ))}
    </>
  );
}

// ─── Faculty dashboard ────────────────────────────────────────────────────────

export function FacultyDashboardDesktop() {
  const db = useDB();
  const scope = useFacultyScope();
  const { me } = scope;
  const tz = me.timeZone;
  const now = localNow(tz);
  const next = scope.upcoming[0];
  const nextProg = next ? getProgramme(db, next.programmeId) : undefined;
  const z = next ? inZone(next, tz) : undefined;
  const bookings = scope.facultyBookings.map((b) => bookingView(b)).filter((b) => !b.past && (b.status === 'tentative_hold' || b.status === 'confirmed'));
  const holds = bookings.filter((b) => b.status === 'tentative_hold');
  const confirmed = bookings.filter((b) => b.status === 'confirmed');
  const requests = scope.assignments.filter((a) => a.status === 'Request Sent' || a.status === 'Proposed');
  const pendingMaterials = scope.materials.filter((m) => !['Approved', 'Published'].includes(m.status));
  const trip = scope.itineraries.filter((t) => t.segments.length && t.segments[0].date >= now.date).sort((a, b) => a.segments[0].date.localeCompare(b.segments[0].date))[0];

  return (
    <DPage
      eyebrow={`${formatDateLong(now.date, true)} · ${tzAbbr(tz)}`}
      title={`${greeting(now.time)}, ${me.name.split(' ')[0]}`}
      subtitle={`Your teaching at a glance · times in your time zone (${tzAbbr(tz)}), with programme time where it differs`}
      actions={
        <>
          <DButton label="Assignments" icon="briefcase" onPress={() => router.push('/fm/assignments')} />
          <DButton label="Update availability" icon="calendar-check" variant="primary" onPress={() => router.push('/faculty-mode/schedule')} />
        </>
      }>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Next session" value={next ? startsIn(next, tz) : '—'} detail={next ? `${nextProg?.shortName} · ${next.title}` : 'Nothing scheduled'} tone="accent" icon="clock" onPress={next ? () => router.push(`/fm/session/${next.id}` as Href) : undefined} />
        <KPI label="Confirmed bookings" value={String(confirmed.length)} detail="Programmes you are booked to teach" tone="success" icon="badge-check" onPress={() => router.push('/fm/assignments')} />
        <KPI label="Tentative holds" value={String(holds.length)} detail="Time held for you while clients decide — not yet confirmed" tone="violet" icon="hourglass" onPress={() => router.push('/fm/assignments')} />
        <KPI label="Materials to submit" value={String(pendingMaterials.length)} detail="Slides, readings and outlines" tone={pendingMaterials.length ? 'warning' : undefined} icon="file-up" onPress={() => router.push('/fm/materials')} />
        <KPI label="Unread" value={String(unreadCount(db, 'faculty', me.id))} detail="Messages and updates" icon="inbox" onPress={() => router.push('/faculty-mode/inbox')} />
      </View>
      <Columns
        cols={[
          <>
            {next && z && nextProg ? (
              <Panel>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text variant="overline" tone="accent" style={{ flex: 1 }}>
                    Next teaching session
                  </Text>
                  <StatusPill label={startsIn(next, tz)} tone="accent" icon="clock" />
                </View>
                <Text variant="title2" style={{ marginTop: 6 }}>
                  {next.title}
                </Text>
                <Text variant="callout" tone="secondary">
                  {nextProg.name}
                </Text>
                <View style={{ gap: 4, marginTop: 10 }}>
                  <Text variant="callout">
                    {formatDate(z.date, { weekday: true, year: false })} · {z.start}–{z.end} {tzAbbr(tz)}
                  </Text>
                  {next.timeZone !== tz ? (
                    <Text variant="footnote" tone="tertiary">
                      {next.start}–{next.end} {tzAbbr(next.timeZone)} programme time
                    </Text>
                  ) : null}
                  <Text variant="footnote" tone="secondary">
                    {modeLine(next)}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
                  <DButton label="View session" iconRight="arrow-right" variant="primary" onPress={() => router.push(`/fm/session/${next.id}` as Href)} />
                  <DButton label="Programme" onPress={() => router.push(`/fm/programme/${next.programmeId}` as Href)} />
                </View>
              </Panel>
            ) : null}
            <Panel title="Upcoming sessions" subtitle={`${scope.upcoming.length} scheduled`} padded={false} actions={<DButton label="Calendar" variant="ghost" size="sm" onPress={() => router.push('/faculty-mode/schedule')} />}>
              {scope.upcoming.slice(0, 6).map((s) => (
                <PersonaSessionRow key={s.id} session={s} tz={tz} route={`/fm/session/${s.id}`} />
              ))}
            </Panel>
          </>,
          <>
            <AvailabilityCard />
            <Panel title="Your bookings" subtitle="Confirmed bookings and tentative holds on your calendar" padded={false} actions={<DButton label="All" variant="ghost" size="sm" onPress={() => router.push('/fm/assignments')} />}>
              {bookings.slice(0, 6).map((b) => (
                <BookingLine key={b.id} b={b} />
              ))}
              {!bookings.length ? (
                <Text tone="secondary" style={{ padding: 16 }}>
                  Nothing booked or held yet.
                </Text>
              ) : null}
            </Panel>
            {requests.length ? (
              <Panel title="Needs your response" padded={false}>
                {requests.map((a) => {
                  const p = getProgramme(db, a.programmeId);
                  return (
                    <View key={a.id} style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}>
                      <Text variant="footnote" weight="semibold">
                        Teaching request · {p?.shortName}
                      </Text>
                      <Text variant="caption" tone="secondary">
                        {p?.name} · {p ? formatRange(p.startDate, p.endDate) : ''} · {a.role}
                      </Text>
                      <DButton label="Review request" size="sm" variant="tinted" onPress={() => router.push(`/fm/programme/${a.programmeId}` as Href)} />
                    </View>
                  );
                })}
              </Panel>
            ) : null}
          </>,
          <>
            {trip ? (
              <Panel title="Next trip" subtitle={getProgramme(db, trip.programmeId)?.name} actions={<DButton label="Travel" variant="ghost" size="sm" onPress={() => router.push('/fm/travel')} />}>
                {trip.segments.slice(0, 2).map((sg) => (
                  <View key={sg.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
                    <Icon name="plane" size={15} tone="tertiary" />
                    <Text variant="footnote" style={{ flex: 1 }}>
                      {sg.from} → {sg.to} · {sg.carrier} {sg.flightNumber}
                    </Text>
                    <Text variant="caption" tone="secondary">
                      {formatDate(sg.date, { year: false })} {sg.depart}
                    </Text>
                  </View>
                ))}
                <StatusPill label={trip.status} />
              </Panel>
            ) : null}
            {pendingMaterials.length ? (
              <Panel title="Materials" subtitle="Waiting on you or in review" padded={false} actions={<DButton label="All" variant="ghost" size="sm" onPress={() => router.push('/fm/materials')} />}>
                {pendingMaterials.slice(0, 4).map((m) => (
                  <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 9 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text variant="footnote" weight="semibold" numberOfLines={1}>
                        {m.title}
                      </Text>
                      <Text variant="caption" tone={dueLabel(m.dueDate).tone === 'neutral' ? 'secondary' : dueLabel(m.dueDate).tone}>
                        {getProgramme(db, m.programmeId)?.shortName} · {dueLabel(m.dueDate).text}
                      </Text>
                    </View>
                    <StatusPill label={m.status} />
                  </View>
                ))}
              </Panel>
            ) : null}
            <Panel title="Updates" padded={false} actions={<DButton label="Inbox" variant="ghost" size="sm" onPress={() => router.push('/faculty-mode/inbox')} />}>
              <NotificationList items={scope.notifications.slice(0, 5)} empty="No updates yet." />
            </Panel>
          </>,
        ]}
      />
    </DPage>
  );
}

function BookingLine({ b }: { b: BookingView }) {
  const db = useDB();
  const { colors } = useTheme();
  const p = getProgramme(db, b.programmeId);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="footnote" weight="semibold" numberOfLines={1}>
          {p?.shortName} · {b.role}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {formatRange(b.startDate, b.endDate)} · {b.days} day{b.days === 1 ? '' : 's'}
          {b.status === 'tentative_hold' && b.holdExpiresOn ? ` · held until ${formatDate(b.holdExpiresOn, { year: false })}` : ''}
        </Text>
      </View>
      <BookingBadge status={b.status} expired={b.expired} />
    </View>
  );
}

// ─── Faculty assignments (table) ──────────────────────────────────────────────

type FTab = 'upcoming' | 'holds' | 'confirmed' | 'past';

export function FacultyAssignmentsDesktop() {
  const db = useDB();
  const { me } = useFacultyScope();
  const [tab, setTab] = useState<FTab>('upcoming');
  const conflicts = useMemo(() => allConflicts(db).byBooking, [db]);
  const mine = db.facultyBookings.filter((b) => b.facultyId === me.id).map((b) => bookingView(b));
  const upcoming = mine.filter((b) => !b.past && (b.status === 'tentative_hold' || b.status === 'confirmed'));
  const past = mine.filter((b) => b.past || b.status === 'released' || b.status === 'cancelled');
  const rows = tab === 'upcoming' ? upcoming : tab === 'holds' ? upcoming.filter((b) => b.status === 'tentative_hold') : tab === 'confirmed' ? upcoming.filter((b) => b.status === 'confirmed') : past;
  return (
    <DPage
      title="My assignments"
      subtitle="Programmes you are booked for, and time held for you while a client decides. A tentative hold is not a confirmed engagement."
      actions={<DButton label="My calendar" icon="calendar-check" onPress={() => router.push('/faculty-mode/schedule')} />}
      below={
        <DTabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'upcoming', label: 'Upcoming', count: upcoming.length },
            { value: 'holds', label: 'Tentative holds', count: upcoming.filter((b) => b.status === 'tentative_hold').length, icon: 'hourglass' },
            { value: 'confirmed', label: 'Confirmed', count: upcoming.filter((b) => b.status === 'confirmed').length, icon: 'badge-check' },
            { value: 'past', label: 'Past & released', count: past.length },
          ]}
        />
      }>
      <DataTable
        rows={rows}
        rowKey={(b) => b.id}
        onRowPress={(b) => router.push(`/fm/programme/${b.programmeId}` as Href)}
        initialSort={{ key: 'dates', dir: tab === 'past' ? 'desc' : 'asc' }}
        minTableWidth={860}
        empty={<Text tone="secondary">Nothing here.</Text>}
        columns={[
          { key: 'programme', header: 'Programme', flex: 1.6, sort: (b) => getProgramme(db, b.programmeId)?.name ?? '', render: (b) => <Cell title={getProgramme(db, b.programmeId)?.name ?? ''} subtitle={getProgramme(db, b.programmeId)?.location} /> },
          { key: 'role', header: 'Role', width: 130, sort: (b) => b.role, render: (b) => <Text variant="footnote">{b.role}</Text> },
          { key: 'dates', header: 'Dates', width: 160, sort: (b) => b.startDate, render: (b) => <Cell title={formatRange(b.startDate, b.endDate)} subtitle={`${b.days} day${b.days === 1 ? '' : 's'} · ${b.slots[0]?.delivery === 'remote' ? 'Remote' : 'In person'}`} strong={false} /> },
          { key: 'status', header: 'Status', width: 150, sort: (b) => b.status, render: (b) => <BookingBadge status={b.status} expired={b.expired} /> },
          { key: 'expiry', header: 'Held until', width: 110, render: (b) => <Text variant="footnote" tone="secondary">{b.status === 'tentative_hold' && b.holdExpiresOn ? formatDate(b.holdExpiresOn, { year: false }) : '—'}</Text> },
          { key: 'conflicts', header: 'Conflicts', width: 170, render: (b) => (b.status === 'tentative_hold' || b.status === 'confirmed' ? <ConflictBadge conflicts={conflicts[b.id] ?? []} /> : <Text variant="footnote" tone="tertiary">—</Text>) },
        ]}
      />
      <Text variant="caption" tone="tertiary">
        Contact the programme team through your inbox to change a booking. Releasing a hold never changes the availability you declared.
      </Text>
    </DPage>
  );
}

// ─── Learner dashboard ────────────────────────────────────────────────────────

export function LearnerDashboardDesktop() {
  const db = useDB();
  const { colors } = useTheme();
  const scope = useLearnerScope();
  const { me, tz, currentProgramme: p, current } = scope;
  const now = localNow(tz);
  const next = scope.upcoming[0];
  const z = next ? inZone(next, tz) : undefined;
  const due = scope.assignments
    .map((a) => ({ a, sub: scope.submissions.find((x) => x.assignmentId === a.id) }))
    .filter(({ a, sub }) => a.dueDate >= now.date && (!sub || ['Not Started', 'Draft'].includes(sub.status)))
    .sort((x, y) => x.a.dueDate.localeCompare(y.a.dueDate));
  const modulesDone = scope.modules.filter((m) => moduleProgress(m).state === 'Completed').length;
  const news = announcements(db, p?.id);
  return (
    <DPage
      eyebrow={`${formatDateLong(now.date, true)} · ${tzAbbr(tz)}`}
      title={`${greeting(now.time)}, ${me.firstName}`}
      subtitle={p ? `${p.name} · ${formatRange(p.startDate, p.endDate)}` : 'Welcome back'}
      actions={
        <>
          <DButton label="Materials" icon="book-open" onPress={() => router.push('/learner-mode/materials')} />
          <DButton label="My programme" icon="graduation-cap" variant="primary" onPress={() => router.push('/learner-mode/programme')} />
        </>
      }>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Next session" value={next ? startsIn(next, tz) : '—'} detail={next?.title} tone="accent" icon="clock" onPress={next ? () => router.push(`/lm/session/${next.id}` as Href) : undefined} />
        <KPI label="Modules completed" value={`${modulesDone} / ${scope.modules.length}`} detail="Current programme" tone="success" icon="layers" onPress={() => router.push('/learner-mode/programme')} />
        <KPI label="Assignments due" value={String(due.length)} detail={due[0] ? `Next: ${dueLabel(due[0].a.dueDate).text.replace(/^Due /, 'due ')}` : 'All submitted'} tone={due.length ? 'warning' : 'success'} icon="file-text" onPress={() => router.push('/lm/assignments')} />
        <KPI label="Attendance" value={current?.attendanceRate != null ? `${current.attendanceRate}%` : '—'} detail="Sessions attended so far" icon="user-check" onPress={() => router.push('/lm/attendance')} />
      </View>
      <Columns
        cols={[
          <>
            {next && z ? (
              <Panel>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text variant="overline" tone="accent" style={{ flex: 1 }}>
                    Your next session
                  </Text>
                  <StatusPill label={startsIn(next, tz)} tone="accent" icon="clock" />
                </View>
                <Text variant="title2" style={{ marginTop: 6 }}>
                  {next.title}
                </Text>
                <Text variant="callout" style={{ marginTop: 6 }}>
                  {formatDate(z.date, { weekday: true, year: false })} · {z.start}–{z.end} {tzAbbr(tz)}
                </Text>
                <Text variant="footnote" tone="secondary">
                  {modeLine(next)}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                  <DButton label="Session details" iconRight="arrow-right" variant="primary" onPress={() => router.push(`/lm/session/${next.id}` as Href)} />
                  <DButton label="Schedule" onPress={() => router.push('/learner-mode/schedule')} />
                </View>
              </Panel>
            ) : null}
            <Panel title="Schedule" subtitle={`${scope.upcoming.length} upcoming sessions`} padded={false} actions={<DButton label="All" variant="ghost" size="sm" onPress={() => router.push('/learner-mode/schedule')} />}>
              {scope.upcoming.slice(0, 6).map((s) => (
                <PersonaSessionRow key={s.id} session={s} tz={tz} route={`/lm/session/${s.id}`} />
              ))}
            </Panel>
          </>,
          <>
            <Panel title="Modules" subtitle={p?.shortName} padded={false} actions={<DButton label="Programme" variant="ghost" size="sm" onPress={() => router.push('/learner-mode/programme')} />}>
              {scope.modules.map((m) => {
                const mp = moduleProgress(m);
                return (
                  <View key={m.id} style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 5, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Text variant="footnote" weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
                        {m.order}. {m.title}
                      </Text>
                      <Text variant="caption" tone={mp.state === 'Completed' ? 'success' : mp.state === 'In progress' ? 'accent' : 'tertiary'}>
                        {mp.state}
                      </Text>
                    </View>
                    <ProgressBar value={mp.value} color={mp.state === 'Completed' ? colors.success : colors.accent} />
                  </View>
                );
              })}
            </Panel>
            <Panel title="Assignments due" padded={false} actions={<DButton label="All" variant="ghost" size="sm" onPress={() => router.push('/lm/assignments')} />}>
              {due.length ? (
                due.slice(0, 4).map(({ a }) => (
                  <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <Text variant="footnote" weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
                      {a.title}
                    </Text>
                    <Text variant="caption" tone={dueLabel(a.dueDate).tone === 'neutral' ? 'secondary' : dueLabel(a.dueDate).tone}>
                      {dueLabel(a.dueDate).text}
                    </Text>
                  </View>
                ))
              ) : (
                <Text tone="secondary" style={{ padding: 16 }}>
                  Nothing due. Well done.
                </Text>
              )}
            </Panel>
          </>,
          <>
            <Panel title="Announcements" padded={false}>
              {news.slice(0, 4).map((n) => (
                <View key={n.id} style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 2, borderTopWidth: 1, borderTopColor: colors.border }}>
                  <Text variant="footnote" weight="semibold">
                    {n.title}
                  </Text>
                  <Text variant="caption" tone="secondary" numberOfLines={3}>
                    {n.body}
                  </Text>
                </View>
              ))}
            </Panel>
            <Panel title="Notifications" padded={false} actions={<DButton label="All" variant="ghost" size="sm" onPress={() => router.push('/lm/notifications')} />}>
              <NotificationList items={scope.notifications.slice(0, 4)} empty="No notifications." />
            </Panel>
          </>,
        ]}
      />
    </DPage>
  );
}
