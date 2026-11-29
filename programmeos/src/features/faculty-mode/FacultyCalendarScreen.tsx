import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, KeyValue, Screen, Sheet, Text } from '@/components';
import { formatDateLong } from '@/utils/dates';

import { AvailabilityCalendar, type CalendarView } from '../availability/AvailabilityCalendar';
import type { CalendarItem } from '../availability/calendarData';
import { BookingBadge } from '../availability/visuals';
import { useFacultyScope } from './data';

/**
 * The faculty member's own calendar: declared availability, tentative holds, confirmed
 * bookings and teaching, in their local time. Used for the Calendar tab and /fm/availability.
 */
export default function FacultyCalendarScreen({ initialView = 'agenda', tab = true }: { initialView?: CalendarView; tab?: boolean }) {
  const { me } = useFacultyScope();
  const [item, setItem] = useState<CalendarItem | null>(null);
  return (
    <Screen title={tab ? 'Calendar' : 'Availability'} subtitle="Keep your availability current so the programme team only proposes dates that work for you." back={tab ? false : undefined}>
      <AvailabilityCalendar faculty={me} perspective="faculty" editable initialView={initialView} onOpenItem={setItem} />
      <View style={{ height: 8 }} />
      <FacultyItemSheet item={item} onClose={() => setItem(null)} />
    </Screen>
  );
}

export function FacultyAvailabilityRoute() {
  return <FacultyCalendarScreen initialView="month" tab={false} />;
}

/** What the faculty member sees about a hold or booking: no internal notes, no fees here. */
export function FacultyItemSheet({ item, onClose }: { item: CalendarItem | null; onClose: () => void }) {
  if (!item) return null;
  const isHold = item.kind === 'hold';
  return (
    <Sheet visible={!!item} onClose={onClose} title={item.title} subtitle={item.programmeName} footer={<Button title={item.sessionId ? 'Open session' : 'Open programme'} variant="secondary" style={{ flex: 1 }} onPress={() => { onClose(); router.push(item.sessionId ? `/fm/session/${item.sessionId}` : `/fm/programme/${item.programmeId}`); }} />}>
      <View style={{ gap: 12 }}>
        {item.kind === 'session' ? <BookingBadge status="confirmed" size="md" /> : <BookingBadge status={item.status as 'tentative_hold' | 'confirmed'} expired={item.expired} size="md" />}
        {isHold ? (
          <Text variant="callout" tone="secondary">
            Emeritus has reserved this time for you while the programme is being confirmed. It is not a confirmed booking yet — you’ll be notified as soon as it is confirmed or released.
          </Text>
        ) : null}
        <View>
          <KeyValue icon="calendar" label="Date" value={formatDateLong(item.date, true)} />
          {item.shownIn === 'venue' ? (
            <>
              <KeyValue icon="clock" label={`Local time in ${item.source.timeZone.split('/')[1].replace('_', ' ')}`} value={`${item.source.start}–${item.source.end} ${item.source.abbr}`} />
              <KeyValue icon="house" label="At home" value={`${item.home.start}–${item.home.end} ${item.home.abbr}`} />
            </>
          ) : (
            <>
              <KeyValue icon="clock" label="Your time" value={`${item.home.start}–${item.home.end} ${item.home.abbr}`} />
              <KeyValue icon="globe" label="Programme time" value={`${item.source.start}–${item.source.end} ${item.source.abbr}`} />
            </>
          )}
          <KeyValue icon={item.delivery === 'remote' ? 'video' : 'map-pin'} label="Delivery" value={item.delivery === 'remote' ? 'Remote — from your location' : (item.location ?? 'In person')} multiline />
          {isHold && item.holdExpiresOn ? <KeyValue icon="hourglass" label="Held until" value={formatDateLong(item.holdExpiresOn)} valueTone={item.expired ? 'danger' : undefined} last /> : null}
        </View>
      </View>
    </Sheet>
  );
}
