import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { EmptyState, RestrictedState } from '@/components';
import { availabilityOutlook, facultyWorkload } from '@/data/availability';
import { facultyName, getFaculty } from '@/data/selectors';
import { useDB } from '@/data/store';
import { addDays, DEMO_TODAY, tzAbbr, tzOffsetLabel } from '@/utils/dates';

import { useBookingPermissions } from '../../../features/availability/bookingUi';
import type { CalendarItem } from '../../../features/availability/calendarData';
import { FacultyItemSheet } from '../../../features/faculty-mode/FacultyCalendarScreen';
import { useFacultyScope } from '../../../features/faculty-mode/data';
import { DButton, DPage, KPI } from '../../ui';
import { DesktopFacultyCalendar } from './DesktopFacultyCalendar';

/** Staff: one faculty member's calendar (same model the faculty member edits). */
export function StaffFacultyCalendarDesktop() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDB();
  const perms = useBookingPermissions();
  const f = getFaculty(db, id);
  const work = useMemo(() => (f ? facultyWorkload(db, f, DEMO_TODAY, addDays(DEMO_TODAY, 89)) : null), [db, f]);
  if (!perms.view) return <DPage title="Faculty availability"><RestrictedState module="Faculty availability" /></DPage>;
  if (!f || !work) return <DPage title="Faculty availability"><EmptyState icon="user-x" title="Faculty member not found" /></DPage>;
  const outlook = availabilityOutlook(db, f);
  const openItem = (i: CalendarItem) => (i.bookingId ? router.push(`/faculty-booking/${i.bookingId}`) : i.sessionId ? router.push(`/session/${i.sessionId}`) : undefined);
  return (
    <DPage
      title={facultyName(f)}
      eyebrow="Faculty availability"
      subtitle={`${f.title} · ${f.location} · ${tzAbbr(f.timeZone)} (${tzOffsetLabel(f.timeZone)}) · usual teaching hours ${f.workingHours.start}–${f.workingHours.end}`}
      actions={
        <>
          <DButton label="Profile" icon="user-round" onPress={() => router.push(`/faculty/${f.id}`)} />
          <DButton label="Assignments" icon="hourglass" onPress={() => router.push(`/faculty/assignments?faculty=${f.id}`)} />
          {perms.manage ? <DButton label="Place tentative hold" icon="plus" variant="primary" onPress={() => router.push(`/faculty-booking/new?faculty=${f.id}`)} /> : null}
        </>
      }>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Outlook · next 30 days" value={outlook.label} detail={`${outlook.freeDays} free declared days`} tone={outlook.tone} icon="calendar-check" />
        <KPI label="Confirmed teaching days" value={String(work.confirmedDays)} detail={`${work.confirmedProgrammes} programme${work.confirmedProgrammes === 1 ? '' : 's'} · next 90 days`} tone="accent" icon="badge-check" />
        <KPI label="Tentative days" value={String(work.tentativeDays)} detail={`${work.tentativeProgrammes} programme${work.tentativeProgrammes === 1 ? '' : 's'} on hold`} tone="violet" icon="hourglass" />
        <KPI label="Conflicts" value={String(work.conflicts.length)} detail={work.conflicts.length ? 'Need a decision' : 'None'} tone={work.conflicts.length ? 'danger' : 'success'} icon="triangle-alert" />
      </View>
      <DesktopFacultyCalendar faculty={f} perspective="staff" editable={perms.editAvailability} canHold={perms.manage} onOpenItem={openItem} />
    </DPage>
  );
}

/** Faculty: my calendar — availability, holds, confirmed teaching. */
export function FacultyCalendarDesktop() {
  const { me } = useFacultyScope();
  const [item, setItem] = useState<CalendarItem | null>(null);
  return (
    <DPage
      title="My calendar"
      subtitle="Keep your availability current so Emeritus only proposes dates that work for you. Holds are reservations, not confirmations."
      actions={<DButton label="Assignments" icon="hourglass" onPress={() => router.push('/fm/assignments')} />}>
      <DesktopFacultyCalendar faculty={me} perspective="faculty" editable onOpenItem={setItem} />
      <FacultyItemSheet item={item} onClose={() => setItem(null)} />
    </DPage>
  );
}
