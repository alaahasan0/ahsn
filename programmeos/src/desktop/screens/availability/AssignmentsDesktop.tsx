import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Avatar, Banner, RestrictedState, Text, useDialog, useToast } from '@/components';
import { allConflicts, bookingsFor, conflictsForBooking, type BookingView } from '@/data/availability';
import type { BookingLifecycleStatus } from '@/data/models';
import { facultyName, getFaculty, getProgramme, personName } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useActions, useDB } from '@/data/store';
import { addDays, DEMO_TODAY, formatDate, formatRange } from '@/utils/dates';
import { searchMatch } from '@/utils/format';

import { useBookingPermissions } from '../../../features/availability/bookingUi';
import { BookingBadge, ConflictBadge } from '../../../features/availability/visuals';
import { useGlobalFilters } from '../../layout';
import { Cell, DataTable, type BulkAction } from '../../DataTable';
import { DButton, DPage, DTabs, SearchInput, SelectMenu, Toolbar } from '../../ui';

type Tab = 'holds' | 'confirmed' | 'closed' | 'all';
const TAB_STATUSES: Record<Tab, BookingLifecycleStatus[]> = { holds: ['tentative_hold'], confirmed: ['confirmed'], closed: ['released', 'cancelled'], all: ['tentative_hold', 'confirmed', 'released', 'cancelled'] };

/** Faculty assignments: every tentative hold and booking, with bulk extend / release / confirm. */
export default function AssignmentsDesktop() {
  const params = useLocalSearchParams<{ faculty?: string; programme?: string }>();
  const db = useDB();
  const actions = useActions();
  const dialog = useDialog();
  const toast = useToast();
  const perms = useBookingPermissions();
  const { scope } = useGlobalFilters();
  const { userId } = useSession();
  const [tab, setTab] = useState<Tab>('holds');
  const [q, setQ] = useState('');
  const [faculty, setFaculty] = useState(params.faculty ?? 'any');
  const [programme, setProgramme] = useState(params.programme ?? 'any');
  const [attention, setAttention] = useState<'any' | 'attention'>('any');
  const conflicts = useMemo(() => allConflicts(db), [db]);
  if (!perms.view) return <DPage title="Faculty assignments"><RestrictedState module="Faculty availability" /></DPage>;

  const all = bookingsFor(db).filter((b) => scope !== 'mine' || getProgramme(db, b.programmeId)?.managerId === userId);
  const rows = all
    .filter((b) => TAB_STATUSES[tab].includes(b.status))
    .filter((b) => tab !== 'confirmed' || !b.past)
    .filter((b) => faculty === 'any' || b.facultyId === faculty)
    .filter((b) => programme === 'any' || b.programmeId === programme)
    .filter((b) => searchMatch(q, getFaculty(db, b.facultyId)?.name, getProgramme(db, b.programmeId)?.name, getProgramme(db, b.programmeId)?.shortName, b.role))
    .filter((b) => attention === 'any' || b.expired || b.expiringSoon || (conflicts.byBooking[b.id]?.length ?? 0) > 0);
  const holds = all.filter((b) => b.status === 'tentative_hold');
  const expiring = holds.filter((b) => b.expired || b.expiringSoon);

  const bulk: BulkAction<BookingView>[] = [];
  if (perms.manage && tab === 'holds') {
    bulk.push({
      label: 'Extend 14 days',
      icon: 'hourglass',
      onPress: (sel) => {
        sel.forEach((b) => actions.extendHold(b.id, addDays(b.holdExpiresOn && b.holdExpiresOn > DEMO_TODAY ? b.holdExpiresOn : DEMO_TODAY, 14)));
        toast.show({ message: `${sel.length} hold${sel.length === 1 ? '' : 's'} extended by 14 days`, icon: 'hourglass' });
      },
    });
    bulk.push({
      label: 'Release',
      icon: 'circle-x',
      variant: 'danger',
      onPress: async (sel) => {
        const { confirmed, text } = await dialog.confirm({ title: `Release ${sel.length} hold${sel.length === 1 ? '' : 's'}?`, message: 'The reserved time is freed. Faculty members are notified; their declared availability is not changed.', confirmLabel: 'Release', destructive: true, icon: 'circle-x', input: { placeholder: 'Reason (shared with faculty)', required: true } });
        if (!confirmed) return;
        sel.forEach((b) => actions.releaseBooking(b.id, text ?? 'Client did not confirm'));
        toast.show({ message: `${sel.length} hold${sel.length === 1 ? '' : 's'} released`, icon: 'circle-x', tone: 'neutral' });
      },
    });
  }
  if (perms.confirm && tab === 'holds') {
    bulk.push({
      label: 'Confirm',
      icon: 'badge-check',
      variant: 'primary',
      onPress: (sel) => {
        const ok = sel.filter((b) => !conflictsForBooking(db, { id: b.id, facultyId: b.facultyId, programmeId: b.programmeId, slots: b.slots }).some((c) => c.severity !== 'info' && !b.overrides.some((o) => o.kind === c.kind)));
        ok.forEach((b) => actions.confirmBooking(b.id));
        const skipped = sel.length - ok.length;
        toast.show({ message: `${ok.length} booking${ok.length === 1 ? '' : 's'} confirmed`, detail: skipped ? `${skipped} skipped — they have conflicts to resolve individually` : undefined, icon: 'badge-check', tone: skipped ? 'accent' : 'success' });
      },
    });
  }

  return (
    <DPage
      title="Faculty assignments"
      subtitle="Tentative holds and confirmed bookings across all programmes. Holds reserve time while a client decides; they are never treated as confirmed."
      actions={
        <>
          <DButton label="Availability" icon="calendar-check" onPress={() => router.push('/faculty/availability')} />
          {perms.manage ? <DButton label="New tentative hold" icon="plus" variant="primary" onPress={() => router.push('/faculty-booking/new')} /> : null}
        </>
      }
      below={
        <View style={{ gap: 10 }}>
          <DTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'holds', label: 'Tentative holds', count: holds.length, icon: 'hourglass' },
              { value: 'confirmed', label: 'Confirmed', count: all.filter((b) => b.status === 'confirmed' && !b.past).length, icon: 'badge-check' },
              { value: 'closed', label: 'Released & cancelled', count: all.filter((b) => b.status === 'released' || b.status === 'cancelled').length, icon: 'circle-x' },
              { value: 'all', label: 'All', count: all.length },
            ]}
          />
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search faculty or programme" />
            <SelectMenu label="Faculty" value={faculty} onChange={setFaculty} width={260} options={[{ value: 'any', label: 'Anyone' }, ...db.faculty.map((f) => ({ value: f.id, label: facultyName(f) }))]} />
            <SelectMenu label="Programme" value={programme} onChange={setProgramme} width={320} options={[{ value: 'any', label: 'Any' }, ...db.programmes.filter((p) => !p.archived).map((p) => ({ value: p.id, label: p.name, detail: p.status.commercial }))]} />
            <SelectMenu label="Show" value={attention} onChange={setAttention} options={[{ value: 'any', label: 'Everything' }, { value: 'attention', label: 'Needs attention', detail: 'Expiring, expired or in conflict' }]} />
          </Toolbar>
        </View>
      }>
      {tab === 'holds' && expiring.length ? <Banner tone="warning" icon="hourglass" title={`${expiring.length} hold${expiring.length === 1 ? '' : 's'} expired or expiring within 5 days`} message="Extend or release them so faculty calendars stay accurate." /> : null}
      <DataTable
        rows={rows}
        rowKey={(b) => b.id}
        onRowPress={(b) => router.push(`/faculty-booking/${b.id}`)}
        selectable={bulk.length > 0}
        bulkActions={bulk}
        initialSort={{ key: 'dates', dir: 'asc' }}
        rowTone={(b) => (b.expired || conflicts.byBooking[b.id]?.some((c) => c.severity === 'blocking') ? 'danger' : b.expiringSoon || conflicts.byBooking[b.id]?.length ? 'warning' : undefined)}
        minTableWidth={1040}
        empty={<Text tone="secondary">Nothing matches these filters.</Text>}
        columns={[
          {
            key: 'faculty', header: 'Faculty', flex: 1.3, sort: (b) => getFaculty(db, b.facultyId)?.name ?? '', render: (b) => {
              const f = getFaculty(db, b.facultyId);
              return (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Avatar name={f?.name ?? ''} hue={f?.avatarHue} initials={f?.initials} size={26} />
                  <Cell title={facultyName(f)} subtitle={f?.location.split(',')[0]} />
                </View>
              );
            },
          },
          { key: 'programme', header: 'Programme', flex: 1.4, sort: (b) => getProgramme(db, b.programmeId)?.name ?? '', render: (b) => { const p = getProgramme(db, b.programmeId); return <Cell title={p?.name ?? ''} subtitle={`${p?.code} · ${p?.status.commercial}`} />; } },
          { key: 'role', header: 'Role', width: 120, sort: (b) => b.role, render: (b) => <Text variant="footnote">{b.role}</Text> },
          { key: 'dates', header: 'Dates', width: 150, sort: (b) => b.startDate, render: (b) => <Cell title={formatRange(b.startDate, b.endDate)} subtitle={`${b.days} day${b.days === 1 ? '' : 's'}`} strong={false} /> },
          { key: 'status', header: 'Status', width: 140, sort: (b) => b.status, render: (b) => <BookingBadge status={b.status} expired={b.expired} /> },
          { key: 'expires', header: 'Hold expires', width: 120, sort: (b) => b.holdExpiresOn ?? '9', render: (b) => (b.status === 'tentative_hold' && b.holdExpiresOn ? <Text variant="footnote" tone={b.expired ? 'danger' : b.expiringSoon ? 'warning' : 'secondary'}>{formatDate(b.holdExpiresOn, { year: false })}{b.expired ? ' · expired' : b.expiringSoon ? ` · ${b.daysToExpiry}d` : ''}</Text> : <Text variant="footnote" tone="tertiary">—</Text>) },
          { key: 'conflicts', header: 'Conflicts', width: 170, sort: (b) => conflicts.byBooking[b.id]?.length ?? 0, render: (b) => (b.status === 'tentative_hold' || b.status === 'confirmed' ? <ConflictBadge conflicts={conflicts.byBooking[b.id] ?? []} /> : <Text variant="footnote" tone="tertiary">—</Text>) },
          { key: 'by', header: 'Created by', width: 130, sort: (b) => personName(db, b.createdBy), render: (b) => <Cell title={personName(db, b.createdBy)} subtitle={formatDate(b.createdAt.slice(0, 10), { year: false })} strong={false} /> },
        ]}
      />
    </DPage>
  );
}
