import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Avatar, RestrictedState, Text } from '@/components';
import { allConflicts, facultyWorkload } from '@/data/availability';
import { facultyName, getProgramme } from '@/data/selectors';
import { useDB } from '@/data/store';
import { addDays, DEMO_TODAY, formatDate, formatRange } from '@/utils/dates';

import { useBookingPermissions } from '../../../features/availability/bookingUi';
import { WorkloadBars } from '../../../features/availability/WorkloadScreen';
import { Cell, DataTable, NumCell } from '../../DataTable';
import { DButton, DPage, KPI, SelectMenu } from '../../ui';

type Range = '90' | '180' | '365';

/** Faculty workload: commitments and declared availability. Counts only — no ratings or judgements. */
export default function WorkloadDesktop() {
  const db = useDB();
  const perms = useBookingPermissions();
  const [range, setRange] = useState<Range>('180');
  const to = addDays(DEMO_TODAY, Number(range) - 1);
  const conflicts = useMemo(() => allConflicts(db), [db]);
  const rows = useMemo(() => db.faculty.map((f) => ({ f, w: facultyWorkload(db, f, DEMO_TODAY, to, conflicts) })), [db, to, conflicts]);
  if (!perms.view) return <DPage title="Faculty workload"><RestrictedState module="Faculty availability" /></DPage>;
  const sum = (k: 'confirmedDays' | 'tentativeDays') => rows.reduce((s, r) => s + r.w[k], 0);
  const busiest = [...rows].sort((a, b) => b.w.confirmedDays + b.w.tentativeDays - (a.w.confirmedDays + a.w.tentativeDays))[0];
  return (
    <DPage
      title="Faculty workload"
      subtitle={`${formatRange(DEMO_TODAY, to)} · teaching days confirmed and held, declared availability and conflicts`}
      actions={
        <>
          <SelectMenu<Range> label="Period" value={range} onChange={setRange} options={[{ value: '90', label: 'Next 3 months' }, { value: '180', label: 'Next 6 months' }, { value: '365', label: 'Next 12 months' }]} />
          <DButton label="Availability" icon="calendar-check" onPress={() => router.push('/faculty/availability')} />
        </>
      }>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Confirmed teaching days" value={String(sum('confirmedDays'))} detail={`Across ${rows.filter((r) => r.w.confirmedDays).length} faculty`} tone="accent" icon="badge-check" />
        <KPI label="Tentative teaching days" value={String(sum('tentativeDays'))} detail="Held while clients decide" tone="violet" icon="hourglass" />
        <KPI label="Open conflicts" value={String(conflicts.conflicts.length)} detail="Availability, holds, bookings, time zones" tone={conflicts.conflicts.length ? 'danger' : 'success'} icon="triangle-alert" />
        <KPI label="Most committed" value={busiest ? busiest.f.name.split(' ').slice(-1)[0] : '—'} detail={busiest ? `${busiest.w.confirmedDays + busiest.w.tentativeDays} days confirmed or held` : undefined} icon="users" />
      </View>
      <DataTable
        rows={rows}
        rowKey={(r) => r.f.id}
        onRowPress={(r) => router.push(`/faculty/${r.f.id}/availability`)}
        initialSort={{ key: 'confirmed', dir: 'desc' }}
        minTableWidth={1100}
        columns={[
          { key: 'name', header: 'Faculty', flex: 1.4, sort: (r) => r.f.name, render: (r) => <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><Avatar name={r.f.name} hue={r.f.avatarHue} initials={r.f.initials} size={26} /><Cell title={facultyName(r.f)} subtitle={r.f.location.split(',')[0]} /></View> },
          { key: 'cprog', header: 'Conf. progs', width: 100, align: 'right', sort: (r) => r.w.confirmedProgrammes, render: (r) => <NumCell value={String(r.w.confirmedProgrammes)} /> },
          { key: 'tprog', header: 'Tent. progs', width: 100, align: 'right', sort: (r) => r.w.tentativeProgrammes, render: (r) => <NumCell value={String(r.w.tentativeProgrammes)} tone={r.w.tentativeProgrammes ? 'accent' : undefined} /> },
          { key: 'confirmed', header: 'Conf. days', width: 100, align: 'right', sort: (r) => r.w.confirmedDays, render: (r) => <NumCell value={String(r.w.confirmedDays)} /> },
          { key: 'tentative', header: 'Tent. days', width: 100, align: 'right', sort: (r) => r.w.tentativeDays, render: (r) => <NumCell value={String(r.w.tentativeDays)} /> },
          { key: 'avail', header: 'Avail. days', width: 100, align: 'right', sort: (r) => r.w.availableDays, render: (r) => <NumCell value={String(r.w.availableDays)} tone="success" /> },
          { key: 'unavail', header: 'Unavail.', width: 90, align: 'right', sort: (r) => r.w.unavailableDays, render: (r) => <NumCell value={String(r.w.unavailableDays)} /> },
          { key: 'conf', header: 'Conflicts', width: 90, align: 'right', sort: (r) => r.w.conflicts.length, render: (r) => <NumCell value={String(r.w.conflicts.length)} tone={r.w.conflicts.length ? 'danger' : undefined} /> },
          { key: 'trend', header: 'By month (confirmed / held)', width: 220, render: (r) => <View style={{ width: 200 }}><WorkloadBars w={r.w} height={22} /></View> },
          { key: 'next', header: 'Next commitment', flex: 1.2, sort: (r) => r.w.upcoming[0]?.startDate ?? '9', render: (r) => { const n = r.w.upcoming[0]; return n ? <Cell title={`${getProgramme(db, n.programmeId)?.shortName} · ${formatDate(n.startDate, { weekday: true, year: false })}`} subtitle={n.status === 'confirmed' ? 'Confirmed' : 'Tentative hold'} strong={false} /> : <Text variant="footnote" tone="tertiary">—</Text>; } },
        ]}
      />
      <Text variant="caption" tone="tertiary">
        Workload counts commitments and declared availability only. It does not rate faculty or judge the quality of their teaching.
      </Text>
    </DPage>
  );
}
