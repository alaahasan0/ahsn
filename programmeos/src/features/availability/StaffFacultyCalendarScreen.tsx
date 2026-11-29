import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { View } from 'react-native';

import { Button, Card, EmptyState, ListGroup, RestrictedState, Screen, Section, Text } from '@/components';
import { availabilityOutlook, bookingsFor, facultyWorkload } from '@/data/availability';
import { facultyName, getFaculty } from '@/data/selectors';
import { useDB } from '@/data/store';
import { addDays, DEMO_TODAY, tzAbbr, tzOffsetLabel } from '@/utils/dates';

import { AvailabilityCalendar } from './AvailabilityCalendar';
import { BookingRow, useBookingPermissions } from './bookingUi';
import type { CalendarItem } from './calendarData';

/**
 * Staff view of one faculty member's calendar: the same availability model the faculty member
 * edits, with holds and bookings on top. Editing on their behalf requires permission and is
 * recorded (the faculty member is notified).
 */
export default function StaffFacultyCalendarScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDB();
  const perms = useBookingPermissions();
  const f = getFaculty(db, id);
  const work = useMemo(() => (f ? facultyWorkload(db, f, DEMO_TODAY, addDays(DEMO_TODAY, 90)) : null), [db, f]);

  if (!perms.view) {
    return (
      <Screen title="Availability">
        <RestrictedState module="Faculty availability" />
      </Screen>
    );
  }
  if (!f || !work) {
    return (
      <Screen title="Availability">
        <EmptyState icon="user-x" title="Faculty member not found" />
      </Screen>
    );
  }
  const outlook = availabilityOutlook(db, f);
  const active = bookingsFor(db, { facultyId: f.id, statuses: ['tentative_hold', 'confirmed'] }).filter((b) => !b.past);
  const openItem = (i: CalendarItem) => (i.bookingId ? router.push(`/faculty-booking/${i.bookingId}`) : i.sessionId ? router.push(`/session/${i.sessionId}`) : undefined);

  return (
    <Screen
      title="Availability"
      eyebrow={facultyName(f)}
      subtitle={`${f.location} · ${tzAbbr(f.timeZone)} (${tzOffsetLabel(f.timeZone)}) · ${outlook.label} in the next 30 days`}
      footer={perms.manage ? <Button title="Place a tentative hold" icon="hourglass" onPress={() => router.push(`/faculty-booking/new?faculty=${f.id}`)} style={{ flex: 1 }} /> : undefined}>
      <Card style={{ flexDirection: 'row', gap: 8 }}>
        {[
          { label: 'Confirmed days', value: work.confirmedDays },
          { label: 'Tentative days', value: work.tentativeDays },
          { label: 'Available days', value: work.availableDays },
          { label: 'Conflicts', value: work.conflicts.length },
        ].map((s) => (
          <View key={s.label} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            <Text variant="metricSm" tone={s.label === 'Conflicts' && s.value ? 'danger' : 'primary'}>
              {s.value}
            </Text>
            <Text variant="caption" tone="tertiary" align="center">
              {s.label}
            </Text>
          </View>
        ))}
      </Card>
      <Text variant="footnote" tone="tertiary" style={{ marginTop: 6, marginBottom: 12 }}>
        Next 90 days. Shows what {f.name.split(' ')[0]} has declared — not a confirmation of any booking.
        {perms.editAvailability ? ' You can update it on their behalf; they will be notified.' : ''}
      </Text>
      <AvailabilityCalendar faculty={f} perspective="staff" editable={perms.editAvailability} canHold={perms.manage} initialView="month" onOpenItem={openItem} />
      <Section title="Holds & bookings">
        {active.length ? (
          <ListGroup>
            {active.map((b) => (
              <BookingRow key={b.id} b={b} show="programme" />
            ))}
          </ListGroup>
        ) : (
          <EmptyState icon="calendar-check" title="No upcoming holds or bookings" compact />
        )}
      </Section>
    </Screen>
  );
}
