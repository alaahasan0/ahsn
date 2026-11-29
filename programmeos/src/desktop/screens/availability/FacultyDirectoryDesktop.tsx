import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Avatar, StatusPill, Tag, Text } from '@/components';
import { allConflicts, availabilityOutlook, bookingsFor } from '@/data/availability';
import { facultyName, getProgramme } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canAccess } from '@/navigation/access';
import { DEMO_NOW, formatDate, splitDateTime } from '@/utils/dates';
import { searchMatch } from '@/utils/format';
import { utcToLocal, localToUtc } from '@/utils/timezones';

import { useBookingPermissions } from '../../../features/availability/bookingUi';
import { ConflictBadge } from '../../../features/availability/visuals';
import { Cell, DataTable } from '../../DataTable';
import { DButton, DPage, SearchInput, SelectMenu, Toolbar } from '../../ui';

/** Faculty directory: search and filter by expertise, location, language, availability and assignment. */
export default function FacultyDirectoryDesktop() {
  const db = useDB();
  const { role } = useSession();
  const perms = useBookingPermissions();
  const [q, setQ] = useState('');
  const [expertise, setExpertise] = useState('any');
  const [language, setLanguage] = useState('any');
  const [location, setLocation] = useState('any');
  const [availability, setAvailability] = useState('any');
  const [programme, setProgramme] = useState('any');
  const conflicts = useMemo(() => allConflicts(db), [db]);
  const outlooks = useMemo(() => Object.fromEntries(db.faculty.map((f) => [f.id, availabilityOutlook(db, f)])), [db]);
  const now = splitDateTime(DEMO_NOW);
  const nowUtc = localToUtc(now.date, now.time, db.organization.defaultTimeZone);
  const countries = [...new Set(db.faculty.map((f) => f.location.split(',').pop()!.trim()))].sort();
  const rows = db.faculty
    .filter((f) => searchMatch(q, f.name, f.title, f.institution, f.location, ...f.expertise))
    .filter((f) => expertise === 'any' || f.expertise.includes(expertise))
    .filter((f) => language === 'any' || f.languages.includes(language))
    .filter((f) => location === 'any' || f.location.endsWith(location))
    .filter((f) => availability === 'any' || outlooks[f.id].label === availability)
    .filter((f) => programme === 'any' || db.facultyBookings.some((b) => b.facultyId === f.id && b.programmeId === programme && (b.status === 'confirmed' || b.status === 'tentative_hold')));

  return (
    <DPage
      title="Faculty directory"
      subtitle={`${db.faculty.length} faculty · availability is what each person last declared, for the next 30 days`}
      actions={
        <>
          {canAccess(role, 'facultyAvailability') ? <DButton label="Availability dashboard" icon="calendar-check" onPress={() => router.push('/faculty/availability')} /> : null}
          <DButton label="Assign to session" icon="user-plus" onPress={() => router.push('/faculty/assign')} />
          {perms.manage ? <DButton label="New tentative hold" icon="plus" variant="primary" onPress={() => router.push('/faculty-booking/new')} /> : null}
        </>
      }
      below={
        <Toolbar style={{ paddingBottom: 4 }}>
          <SearchInput value={q} onChange={setQ} placeholder="Search name, title, institution" />
          <SelectMenu label="Expertise" value={expertise} onChange={setExpertise} width={240} options={[{ value: 'any', label: 'Any' }, ...[...new Set(db.faculty.flatMap((f) => f.expertise))].sort().map((e) => ({ value: e, label: e }))]} />
          <SelectMenu label="Location" value={location} onChange={setLocation} options={[{ value: 'any', label: 'Any' }, ...countries.map((c) => ({ value: c, label: c }))]} />
          <SelectMenu label="Language" value={language} onChange={setLanguage} options={[{ value: 'any', label: 'Any' }, ...[...new Set(db.faculty.flatMap((f) => f.languages))].sort().map((l) => ({ value: l, label: l }))]} />
          <SelectMenu label="Availability" value={availability} onChange={setAvailability} options={[{ value: 'any', label: 'Any' }, ...['Available', 'Limited', 'Unavailable', 'Not declared'].map((l) => ({ value: l, label: l }))]} />
          <SelectMenu label="Programme" value={programme} onChange={setProgramme} width={300} options={[{ value: 'any', label: 'Any' }, ...db.programmes.filter((p) => !p.archived && !p.cancelled).map((p) => ({ value: p.id, label: p.name }))]} />
        </Toolbar>
      }>
      <DataTable
        rows={rows}
        rowKey={(f) => f.id}
        onRowPress={(f) => router.push(`/faculty/${f.id}`)}
        initialSort={{ key: 'name', dir: 'asc' }}
        minTableWidth={1120}
        columns={[
          { key: 'name', header: 'Faculty', flex: 1.6, sort: (f) => f.name, render: (f) => <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}><Avatar name={f.name} hue={f.avatarHue} initials={f.initials} size={30} /><Cell title={facultyName(f)} subtitle={f.title} /></View> },
          { key: 'expertise', header: 'Expertise', flex: 1.5, render: (f) => <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap' }}>{f.expertise.slice(0, 2).map((e) => <Tag key={e} label={e} />)}{f.expertise.length > 2 ? <Tag label={`+${f.expertise.length - 2}`} /> : null}</View> },
          { key: 'location', header: 'Location · local time', width: 190, sort: (f) => f.location, render: (f) => { const l = utcToLocal(nowUtc, f.timeZone); return <Cell title={f.location.split(',')[0]} subtitle={`${l.time} ${l.abbr} now`} strong={false} />; } },
          { key: 'lang', header: 'Languages', width: 150, render: (f) => <Text variant="footnote" tone="secondary" numberOfLines={1}>{f.languages.join(', ')}</Text> },
          { key: 'avail', header: 'Availability · 30 days', width: 170, sort: (f) => outlooks[f.id].freeDays, render: (f) => <View style={{ gap: 2 }}><StatusPill label={outlooks[f.id].label} tone={outlooks[f.id].tone} /><Text variant="caption" tone="tertiary">{outlooks[f.id].freeDays} free · {outlooks[f.id].bookedDays} booked</Text></View> },
          { key: 'next', header: 'Next commitment', flex: 1.2, sort: (f) => bookingsFor(db, { facultyId: f.id, statuses: ['confirmed', 'tentative_hold'] }).filter((b) => !b.past)[0]?.startDate ?? '9', render: (f) => { const n = bookingsFor(db, { facultyId: f.id, statuses: ['confirmed', 'tentative_hold'] }).filter((b) => !b.past)[0]; return n ? <Cell title={`${getProgramme(db, n.programmeId)?.shortName} · ${formatDate(n.startDate, { year: false })}`} subtitle={n.status === 'confirmed' ? 'Confirmed' : 'Tentative hold'} strong={false} /> : <Text variant="footnote" tone="tertiary">—</Text>; } },
          { key: 'conflicts', header: 'Conflicts', width: 160, sort: (f) => conflicts.byFaculty[f.id]?.length ?? 0, render: (f) => <ConflictBadge conflicts={conflicts.byFaculty[f.id] ?? []} /> },
          { key: 'contract', header: 'Contract', width: 130, sort: (f) => f.contractStatus, render: (f) => <StatusPill label={f.contractStatus} tone={f.contractStatus === 'Active' ? 'success' : 'warning'} /> },
        ]}
      />
    </DPage>
  );
}
