import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Banner, Chip, ChipRow, EmptyState, IconButton, ListGroup, RestrictedState, Screen, SearchField, SegmentedControl, Text } from '@/components';
import { allConflicts, bookingsFor } from '@/data/availability';
import type { BookingLifecycleStatus } from '@/data/models';
import { facultyName, getFaculty, getProgramme } from '@/data/selectors';
import { useDB } from '@/data/store';
import { searchMatch } from '@/utils/format';

import { BookingRow, useBookingPermissions } from './bookingUi';

type Tab = 'holds' | 'confirmed' | 'closed';
const TAB_STATUSES: Record<Tab, BookingLifecycleStatus[]> = { holds: ['tentative_hold'], confirmed: ['confirmed'], closed: ['released', 'cancelled'] };

/** Faculty assignments: tentative holds, confirmed bookings, released and cancelled. */
export default function BookingsScreen() {
  const params = useLocalSearchParams<{ faculty?: string; programme?: string }>();
  const db = useDB();
  const perms = useBookingPermissions();
  const [tab, setTab] = useState<Tab>('holds');
  const [q, setQ] = useState('');
  const [onlyAttention, setOnlyAttention] = useState(false);
  const conflicts = allConflicts(db);

  if (!perms.view) {
    return (
      <Screen title="Faculty assignments">
        <RestrictedState module="Faculty availability" />
      </Screen>
    );
  }
  const all = bookingsFor(db, { facultyId: params.faculty, programmeId: params.programme });
  const list = all
    .filter((b) => TAB_STATUSES[tab].includes(b.status))
    .filter((b) => {
      const f = getFaculty(db, b.facultyId);
      const p = getProgramme(db, b.programmeId);
      return searchMatch(q, f?.name, p?.name, p?.shortName, b.role);
    })
    .filter((b) => !onlyAttention || b.expired || b.expiringSoon || (conflicts.byBooking[b.id]?.length ?? 0) > 0)
    .filter((b) => tab !== 'confirmed' || !b.past);
  const holds = all.filter((b) => b.status === 'tentative_hold');
  const expiring = holds.filter((b) => b.expired || b.expiringSoon);
  const scopeLabel = params.faculty ? facultyName(getFaculty(db, params.faculty)) : params.programme ? getProgramme(db, params.programme)?.name : undefined;

  return (
    <Screen
      title="Faculty assignments"
      eyebrow={scopeLabel}
      subtitle="Tentative holds and confirmed bookings across programmes."
      headerRight={perms.manage ? <IconButton icon="plus" accessibilityLabel="New tentative hold" onPress={() => router.push(`/faculty-booking/new${params.faculty ? `?faculty=${params.faculty}` : params.programme ? `?programme=${params.programme}` : ''}`)} /> : undefined}
      headerBelow={
        <>
          <SearchField value={q} onChangeText={setQ} placeholder="Search faculty or programme" />
          <SegmentedControl<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'holds', label: 'Holds', count: holds.length },
              { value: 'confirmed', label: 'Confirmed', count: all.filter((b) => b.status === 'confirmed' && !b.past).length },
              { value: 'closed', label: 'Released', count: all.filter((b) => b.status === 'released' || b.status === 'cancelled').length },
            ]}
          />
          <ChipRow>
            <Chip label="Needs attention" icon="triangle-alert" selected={onlyAttention} onPress={() => setOnlyAttention(!onlyAttention)} />
          </ChipRow>
        </>
      }>
      {tab === 'holds' && expiring.length ? (
        <Banner tone="warning" icon="hourglass" title={`${expiring.length} hold${expiring.length === 1 ? '' : 's'} expired or expiring within 5 days`} message="Extend or release them so faculty calendars stay accurate." style={{ marginBottom: 12 }} />
      ) : null}
      {list.length ? (
        <ListGroup>
          {list.map((b) => (
            <BookingRow key={b.id} b={b} show={params.faculty ? 'programme' : 'both'} />
          ))}
        </ListGroup>
      ) : (
        <EmptyState icon="hourglass" title={q || onlyAttention ? 'Nothing matches' : tab === 'holds' ? 'No tentative holds' : tab === 'confirmed' ? 'No upcoming confirmed bookings' : 'Nothing released'} message={tab === 'holds' ? 'Place a hold to reserve faculty while a client decides.' : undefined} />
      )}
      <View style={{ height: 12 }} />
      <Text variant="footnote" tone="tertiary" align="center">
        Holds and bookings are separate from what faculty declare as available.
      </Text>
    </Screen>
  );
}
