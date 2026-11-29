import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar, Banner, Icon, ProgressBar, RestrictedState, StatusPill, Text, toneColors } from '@/components';
import type { Material } from '@/data/models';
import { facultyName, getFaculty, getHotel, getProgramme, getStaff, getVenue, guestName, personName, programmePhase } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canAccess } from '@/navigation/access';
import { useTheme } from '@/theme';
import { DEMO_TODAY, diffDays, dueLabel, formatDate, formatRange } from '@/utils/dates';
import { searchMatch } from '@/utils/format';

import MaterialScreen from '../../../features/academics/MaterialScreen';
import { REPORTS } from '../../../features/reports/registry';
import { Cell, DataTable } from '../../DataTable';
import { STAFF_FOOTER, STAFF_NAV, type NavItem } from '../../nav';
import { RecordPane, SplitView } from '../../SplitView';
import { DButton, DPage, DTabs, Hoverable, KPI, Panel, SearchInput, SelectMenu, Toolbar } from '../../ui';

// ─── Reports ──────────────────────────────────────────────────────────────────

export function ReportsDesktop() {
  const { colors } = useTheme();
  const { role } = useSession();
  if (!canAccess(role, 'reports')) return <DPage title="Reports"><RestrictedState module="Reports" /></DPage>;
  const groups = [...new Set(REPORTS.map((r) => r.group))];
  return (
    <DPage title="Reports" subtitle="Twelve reports computed live from programme data · figures are illustrative">
      {groups.map((g) => (
        <View key={g} style={{ gap: 10 }}>
          <Text variant="overline" tone="tertiary">
            {g}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {REPORTS.filter((r) => r.group === g).map((r) => {
              const tc = toneColors(r.tone, colors);
              return (
                <Hoverable key={r.key} onPress={() => router.push(`/report/${r.key}` as Href)} accessibilityLabel={r.title} style={{ flexBasis: 260, flexGrow: 1, maxWidth: 380, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 10 }} hoverStyle={{ borderColor: colors.borderStrong }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ width: 34, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: tc.bg }}>
                      <Icon name={r.icon} size={18} color={tc.solid} />
                    </View>
                    <Text variant="headline" style={{ flex: 1 }} numberOfLines={1}>
                      {r.title}
                    </Text>
                    <Icon name="arrow-up-right" size={15} tone="tertiary" />
                  </View>
                  <Text variant="footnote" tone="secondary" numberOfLines={2}>
                    {r.description}
                  </Text>
                </Hoverable>
              );
            })}
          </View>
        </View>
      ))}
      <Text variant="caption" tone="tertiary">
        Export to PDF / Excel is simulated in this prototype.
      </Text>
    </DPage>
  );
}

// ─── Logistics ────────────────────────────────────────────────────────────────

type LogTab = 'programmes' | 'hotels' | 'travel' | 'venues';

export function LogisticsDesktop() {
  const db = useDB();
  const { colors } = useTheme();
  const [tab, setTab] = useState<LogTab>('programmes');
  const [q, setQ] = useState('');
  const live = db.programmes.filter((p) => !p.archived && !p.cancelled && programmePhase(p) !== 'completed').sort((a, b) => a.startDate.localeCompare(b.startDate));
  const liveIds = new Set(live.map((p) => p.id));
  const bookings = db.hotelBookings.filter((b) => liveIds.has(b.programmeId) && b.status !== 'Cancelled' && b.status !== 'Checked Out');
  const itins = db.itineraries.filter((t) => liveIds.has(t.programmeId));
  const venues = db.venueBookings.filter((v) => liveIds.has(v.programmeId));
  const outstanding = itins.filter((t) => ['Missing', 'Requested', 'Options Sent', 'Changed'].includes(t.status)).length;
  const fareAlert = db.smartAlerts.find((a) => a.kind === 'itinerary_missing' && !a.dismissed);
  const ok = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 100);

  return (
    <DPage
      title="Logistics"
      subtitle="Travel, accommodation, venues and on-site operations for live programmes"
      actions={
        <>
          <DButton label="Run sheet" icon="clipboard-list" onPress={() => router.push(`/onsite/${db.runSheet[0]?.programmeId ?? 'p-elp'}` as Href)} />
          <DButton label="Book venue" icon="building-2" onPress={() => router.push('/venue-booking/new')} />
          <DButton label="Book hotel rooms" icon="bed-double" variant="primary" onPress={() => router.push('/hotel-booking/new')} />
        </>
      }>
      {fareAlert ? <Banner tone="danger" icon="plane" title={fareAlert.title} message={fareAlert.detail} action={fareAlert.actionLabel} onAction={() => router.push(fareAlert.route as Href)} /> : null}
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Rooms confirmed" value={`${bookings.filter((b) => ['Confirmed', 'Checked In'].includes(b.status)).length} / ${bookings.length}`} detail={`${db.hotels.length} partner hotels`} tone="success" icon="bed-double" onPress={() => setTab('hotels')} />
        <KPI label="Itineraries needing action" value={String(outstanding)} detail={`${itins.length} travellers in total`} tone={outstanding ? 'danger' : 'success'} icon="plane" onPress={() => setTab('travel')} />
        <KPI label="Venue holds" value={String(venues.filter((v) => v.status === 'Provisional' || v.status === 'Enquiry').length)} detail="Provisional or enquiry" tone="warning" icon="building-2" onPress={() => setTab('venues')} />
        <KPI label="Checklist items due in 7 days" value={String(db.logisticsItems.filter((i) => !i.done && liveIds.has(i.programmeId) && diffDays(i.due, DEMO_TODAY) <= 7).length)} detail="Catering, transport, AV, printing" icon="list-checks" />
      </View>
      <DTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'programmes', label: 'By programme', count: live.length },
          { value: 'hotels', label: 'Hotel bookings', count: bookings.length },
          { value: 'travel', label: 'Travel', count: itins.length },
          { value: 'venues', label: 'Venues', count: venues.length },
        ]}
      />
      {tab !== 'programmes' ? <SearchInput value={q} onChange={setQ} placeholder="Search guest, programme, hotel" width={320} /> : null}
      {tab === 'programmes' ? (
        <DataTable
          rows={live}
          rowKey={(p) => p.id}
          onRowPress={(p) => router.push(`/programme/${p.id}/logistics` as Href)}
          initialSort={{ key: 'start', dir: 'asc' }}
          minTableWidth={900}
          columns={[
            { key: 'name', header: 'Programme', flex: 1.6, sort: (p) => p.name, render: (p) => <Cell title={p.name} subtitle={`${p.deliveryMode} · ${p.location.split(',')[0]}`} /> },
            { key: 'start', header: 'Dates', width: 150, sort: (p) => p.startDate, render: (p) => <Text variant="footnote">{formatRange(p.startDate, p.endDate)}</Text> },
            ...(['rooms', 'travel', 'checklist'] as const).map((k) => ({
              key: k,
              header: k === 'rooms' ? 'Rooms' : k === 'travel' ? 'Travel' : 'Checklist',
              width: 150,
              render: (p: (typeof live)[number]) => {
                const list = k === 'rooms' ? db.hotelBookings.filter((b) => b.programmeId === p.id && b.status !== 'Cancelled') : k === 'travel' ? db.itineraries.filter((t) => t.programmeId === p.id) : db.logisticsItems.filter((i) => i.programmeId === p.id);
                const done = k === 'rooms' ? (list as typeof db.hotelBookings).filter((b) => ['Confirmed', 'Checked In', 'Checked Out'].includes(b.status)).length : k === 'travel' ? (list as typeof db.itineraries).filter((t) => ['Booked', 'Ticketed', 'Completed'].includes(t.status)).length : (list as typeof db.logisticsItems).filter((i) => i.done).length;
                if (!list.length) return <Text variant="footnote" tone="tertiary">—</Text>;
                const pct = ok(done, list.length);
                return (
                  <View style={{ gap: 3, width: 130 }}>
                    <Text variant="footnote" tabular>
                      {done} / {list.length}
                    </Text>
                    <ProgressBar value={pct} color={pct >= 100 ? colors.success : pct >= 60 ? colors.accent : colors.warning} />
                  </View>
                );
              },
            })),
            { key: 'status', header: 'Logistics status', width: 160, sort: (p) => p.status.logistics, render: (p) => <StatusPill label={p.status.logistics} /> },
          ]}
        />
      ) : tab === 'hotels' ? (
        <DataTable
          rows={bookings.filter((b) => searchMatch(q, guestName(db, b.guest), getProgramme(db, b.programmeId)?.shortName, getHotel(db, b.hotelId)?.name))}
          rowKey={(b) => b.id}
          onRowPress={(b) => router.push(`/booking/${b.id}` as Href)}
          initialSort={{ key: 'in', dir: 'asc' }}
          minTableWidth={900}
          columns={[
            { key: 'guest', header: 'Guest', flex: 1.3, sort: (b) => guestName(db, b.guest), render: (b) => <Cell title={guestName(db, b.guest)} subtitle={b.guest.kind[0].toUpperCase() + b.guest.kind.slice(1)} /> },
            { key: 'prog', header: 'Programme', width: 100, sort: (b) => getProgramme(db, b.programmeId)?.shortName ?? '', render: (b) => <Text variant="footnote">{getProgramme(db, b.programmeId)?.shortName}</Text> },
            { key: 'hotel', header: 'Hotel', flex: 1.2, sort: (b) => getHotel(db, b.hotelId)?.name ?? '', render: (b) => <Cell title={getHotel(db, b.hotelId)?.name ?? ''} subtitle={b.roomType} strong={false} /> },
            { key: 'in', header: 'Stay', width: 140, sort: (b) => b.checkIn, render: (b) => <Text variant="footnote">{formatRange(b.checkIn, b.checkOut)}</Text> },
            { key: 'release', header: 'Release date', width: 120, sort: (b) => b.cancellationDeadline, render: (b) => <Text variant="footnote" tone={b.status !== 'Confirmed' && diffDays(b.cancellationDeadline, DEMO_TODAY) <= 3 ? 'danger' : 'secondary'}>{formatDate(b.cancellationDeadline, { year: false })}</Text> },
            { key: 'status', header: 'Status', width: 120, sort: (b) => b.status, render: (b) => <StatusPill label={b.status} /> },
          ]}
        />
      ) : tab === 'travel' ? (
        <DataTable
          rows={itins.filter((t) => searchMatch(q, guestName(db, t.traveller), getProgramme(db, t.programmeId)?.shortName))}
          rowKey={(t) => t.id}
          onRowPress={(t) => router.push(`/travel/${t.id}` as Href)}
          initialSort={{ key: 'status', dir: 'asc' }}
          minTableWidth={860}
          rowTone={(t) => (t.status === 'Missing' ? 'danger' : undefined)}
          columns={[
            { key: 'who', header: 'Traveller', flex: 1.3, sort: (t) => guestName(db, t.traveller), render: (t) => <Cell title={guestName(db, t.traveller)} subtitle={t.traveller.kind[0].toUpperCase() + t.traveller.kind.slice(1)} /> },
            { key: 'prog', header: 'Programme', width: 100, sort: (t) => getProgramme(db, t.programmeId)?.shortName ?? '', render: (t) => <Text variant="footnote">{getProgramme(db, t.programmeId)?.shortName}</Text> },
            { key: 'route', header: 'Outbound', flex: 1.4, render: (t) => (t.segments[0] ? <Cell title={`${t.segments[0].from} → ${t.segments[0].to}`} subtitle={`${t.segments[0].carrier} ${t.segments[0].flightNumber} · ${formatDate(t.segments[0].date, { year: false })} ${t.segments[0].depart}`} strong={false} /> : <Text variant="footnote" tone="tertiary">Not booked</Text>) },
            { key: 'visa', header: 'Visa', width: 110, render: (t) => <Text variant="footnote" tone={t.visaRequired && t.visaStatus !== 'Issued' ? 'warning' : 'secondary'}>{t.visaRequired ? t.visaStatus ?? 'Required' : 'Not required'}</Text> },
            { key: 'status', header: 'Status', width: 120, sort: (t) => ['Missing', 'Requested', 'Options Sent', 'Changed', 'Booked', 'Ticketed', 'Completed'].indexOf(t.status), render: (t) => <StatusPill label={t.status} /> },
          ]}
        />
      ) : (
        <DataTable
          rows={venues.filter((v) => searchMatch(q, getVenue(db, v.venueId)?.name, getProgramme(db, v.programmeId)?.shortName))}
          rowKey={(v) => v.id}
          onRowPress={(v) => router.push(`/venue/${v.venueId}` as Href)}
          initialSort={{ key: 'dates', dir: 'asc' }}
          minTableWidth={820}
          columns={[
            { key: 'venue', header: 'Venue', flex: 1.4, sort: (v) => getVenue(db, v.venueId)?.name ?? '', render: (v) => <Cell title={getVenue(db, v.venueId)?.name ?? ''} subtitle={`${getVenue(db, v.venueId)?.city} · ${v.layout}`} /> },
            { key: 'prog', header: 'Programme', width: 100, sort: (v) => getProgramme(db, v.programmeId)?.shortName ?? '', render: (v) => <Text variant="footnote">{getProgramme(db, v.programmeId)?.shortName}</Text> },
            { key: 'dates', header: 'Dates', width: 140, sort: (v) => v.dates.from, render: (v) => <Text variant="footnote">{formatRange(v.dates.from, v.dates.to)}</Text> },
            { key: 'pax', header: 'Attendees', width: 96, align: 'right', sort: (v) => v.attendees, render: (v) => <Text variant="footnote" tabular>{v.attendees}</Text> },
            { key: 'av', header: 'AV confirmed', width: 110, render: (v) => <Text variant="footnote" tabular>{v.av.filter((a) => a.confirmed).length} / {v.av.length}</Text> },
            { key: 'status', header: 'Status', width: 120, sort: (v) => v.status, render: (v) => <StatusPill label={v.status} /> },
          ]}
        />
      )}
    </DPage>
  );
}

// ─── Academics ────────────────────────────────────────────────────────────────

const STAGES: Material['status'][] = ['Not Submitted', 'Draft', 'Submitted', 'Under Review', 'Changes Requested', 'Approved', 'Published'];

export function AcademicsDesktop() {
  const db = useDB();
  const { colors } = useTheme();
  const [stage, setStage] = useState<'queue' | Material['status'] | 'all'>('queue');
  const [q, setQ] = useState('');
  const [programme, setProgramme] = useState('any');
  const [sel, setSel] = useState<string | null>(null);
  const active = db.materials.filter((m) => !getProgramme(db, m.programmeId)?.archived);
  const rows = active
    .filter((m) => (stage === 'queue' ? m.status === 'Submitted' || m.status === 'Under Review' : stage === 'all' ? true : m.status === stage))
    .filter((m) => programme === 'any' || m.programmeId === programme)
    .filter((m) => searchMatch(q, m.title, m.kind, facultyName(getFaculty(db, m.ownerFacultyId)), getProgramme(db, m.programmeId)?.shortName));
  const list = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 28, paddingTop: 16, paddingBottom: 40, gap: 16 }}>
      <Panel title="Material pipeline" subtitle="Select a stage to filter the table">
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {STAGES.map((s) => {
            const n = active.filter((m) => m.status === s).length;
            const on = stage === s;
            return (
              <Hoverable key={s} onPress={() => setStage(on ? 'all' : s)} selected={on} accessibilityLabel={`${s}: ${n}`} style={{ flexBasis: 120, flexGrow: 1, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accentSoft : colors.surface, gap: 2 }} hoverStyle={on ? undefined : { borderColor: colors.borderStrong }}>
                <Text variant="metricSm" tabular>
                  {n}
                </Text>
                <Text variant="caption" tone="secondary" numberOfLines={1}>
                  {s}
                </Text>
              </Hoverable>
            );
          })}
        </View>
      </Panel>
      <DataTable
        rows={rows}
        rowKey={(m) => m.id}
        selectedKey={sel ?? undefined}
        onRowPress={(m) => setSel(m.id)}
        initialSort={{ key: 'due', dir: 'asc' }}
        minTableWidth={sel ? 640 : 900}
        empty={<Text tone="secondary">No materials at this stage.</Text>}
        columns={[
          { key: 'title', header: 'Material', flex: 1.8, minWidth: 220, sort: (m) => m.title, render: (m) => <Cell title={m.title} subtitle={`${m.kind} · ${m.format} · v${m.versions.length}`} /> },
          { key: 'prog', header: 'Programme', width: 96, sort: (m) => getProgramme(db, m.programmeId)?.shortName ?? '', render: (m) => <Text variant="footnote">{getProgramme(db, m.programmeId)?.shortName}</Text> },
          {
            key: 'owner',
            header: 'Faculty',
            width: 170,
            sort: (m) => getFaculty(db, m.ownerFacultyId)?.name ?? '',
            render: (m) => {
              const f = getFaculty(db, m.ownerFacultyId);
              return (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Avatar name={f?.name ?? ''} hue={f?.avatarHue} initials={f?.initials} size={22} />
                  <Text variant="footnote" numberOfLines={1} style={{ flex: 1 }}>
                    {facultyName(f)}
                  </Text>
                </View>
              );
            },
          },
          ...(sel ? [] : [{ key: 'rev', header: 'Reviewer', width: 130, sort: (m: Material) => getStaff(db, m.reviewerId)?.name ?? '', render: (m: Material) => <Text variant="footnote" numberOfLines={1}>{personName(db, m.reviewerId)}</Text> }]),
          { key: 'due', header: 'Due', width: 110, sort: (m) => m.dueDate, render: (m) => (['Approved', 'Published'].includes(m.status) ? <Text variant="footnote" tone="tertiary">{formatDate(m.dueDate, { year: false })}</Text> : <Text variant="footnote" tone={dueLabel(m.dueDate).tone === 'neutral' ? 'secondary' : dueLabel(m.dueDate).tone}>{dueLabel(m.dueDate).text}</Text>) },
          { key: 'status', header: 'Status', width: 150, sort: (m) => STAGES.indexOf(m.status), render: (m) => <StatusPill label={m.status} /> },
        ]}
      />
    </ScrollView>
  );
  return (
    <DPage
      title="Academics"
      subtitle="Material pipeline, review queue and module structure"
      scroll={false}
      actions={<DButton label="Submit material" icon="upload" variant="primary" onPress={() => router.push('/material/submit')} />}
      below={
        <View style={{ gap: 10, paddingBottom: 4 }}>
          <DTabs
            value={stage === 'queue' || stage === 'all' ? stage : 'all'}
            onChange={setStage}
            tabs={[
              { value: 'queue', label: 'Review queue', count: active.filter((m) => m.status === 'Submitted' || m.status === 'Under Review').length, icon: 'book-open' },
              { value: 'all', label: 'All materials', count: active.length },
            ]}
          />
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search title, faculty, programme" width={300} />
            <SelectMenu label="Programme" value={programme} onChange={setProgramme} width={300} options={[{ value: 'any', label: 'Any' }, ...db.programmes.filter((p) => db.materials.some((m) => m.programmeId === p.id)).map((p) => ({ value: p.id, label: p.name }))]} />
          </Toolbar>
        </View>
      }>
      <SplitView
        onCloseDetail={() => setSel(null)}
        detailWidth={560}
        list={list}
        detail={
          sel ? (
            <RecordPane key={sel} id={sel} onClose={() => setSel(null)}>
              <MaterialScreen />
            </RecordPane>
          ) : undefined
        }
      />
    </DPage>
  );
}

// ─── More: every module as a grid ─────────────────────────────────────────────

export function MoreDesktop() {
  const db = useDB();
  const { colors } = useTheme();
  const { role, userId } = useSession();
  const tile = (i: NavItem) => {
    const locked = i.module ? !canAccess(role, i.module) : false;
    const badge = i.badge?.(db, userId) ?? 0;
    return (
      <Hoverable key={i.href + i.label} onPress={() => router.push(i.href as Href)} accessibilityLabel={`${i.label}${locked ? ', restricted for your role' : ''}`} style={{ flexBasis: 220, flexGrow: 1, maxWidth: 320, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: locked ? 0.6 : 1 }} hoverStyle={{ borderColor: colors.borderStrong }}>
        <View style={{ width: 34, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceAlt }}>
          <Icon name={i.icon} size={18} tone="secondary" />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="headline" numberOfLines={1}>
            {i.label}
          </Text>
          <Text variant="caption" tone="tertiary">
            {locked ? 'Restricted for your role' : badge ? `${badge} need attention` : 'Open'}
          </Text>
        </View>
        {locked ? <Icon name="lock" size={15} tone="tertiary" /> : <Icon name="chevron-right" size={15} tone="tertiary" />}
      </Hoverable>
    );
  };
  return (
    <DPage title="All modules" subtitle="Everything in ProgrammeOS, grouped as in the sidebar">
      {STAFF_NAV.map((s, idx) => (
        <View key={s.title ?? idx} style={{ gap: 10 }}>
          <Text variant="overline" tone="tertiary">
            {s.title ?? 'Workspace'}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{s.items.flatMap((i) => (i.children ? i.children.map((c) => ({ ...c, label: c.label === 'Overview' || c.label === 'Directory' ? `${i.label} ${c.label.toLowerCase()}` : c.label })) : [i])).map(tile)}</View>
        </View>
      ))}
      <View style={{ gap: 10 }}>
        <Text variant="overline" tone="tertiary">
          Account
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{[...STAFF_FOOTER, { label: 'Profile', href: '/profile', icon: 'user-round' as const }, { label: 'Switch role', href: '/role-switcher', icon: 'repeat' as const }].map(tile)}</View>
      </View>
    </DPage>
  );
}
