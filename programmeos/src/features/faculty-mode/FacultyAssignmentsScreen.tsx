import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Card, EmptyState, Icon, Screen, Section, SegmentedControl, Text } from '@/components';
import { allConflicts, bookingView, type BookingView } from '@/data/availability';
import { getProgramme } from '@/data/selectors';
import { useDB } from '@/data/store';
import { convertZone, formatDate, formatRange } from '@/utils/dates';

import { BookingBadge, ConflictCard } from '../availability/visuals';
import { useFacultyScope } from './data';

type Tab = 'upcoming' | 'past';

/**
 * Tentative and confirmed assignments for the signed-in faculty member. Shows dates in their
 * own time zone, hold expiry and conflicts — never internal notes or other faculty's data.
 */
export default function FacultyAssignmentsScreen() {
  const db = useDB();
  const { me } = useFacultyScope();
  const [tab, setTab] = useState<Tab>('upcoming');
  const conflicts = useMemo(() => allConflicts(db).byFaculty[me.id] ?? [], [db, me.id]);
  const mine = db.facultyBookings.filter((b) => b.facultyId === me.id).map((b) => bookingView(b));
  const upcoming = mine.filter((b) => !b.past && (b.status === 'tentative_hold' || b.status === 'confirmed'));
  const holds = upcoming.filter((b) => b.status === 'tentative_hold');
  const confirmed = upcoming.filter((b) => b.status === 'confirmed');
  const past = mine.filter((b) => b.past || b.status === 'released' || b.status === 'cancelled').sort((a, b) => b.startDate.localeCompare(a.startDate));

  return (
    <Screen title="Assignments" subtitle="Programmes you are tentatively held for and confirmed to teach.">
      <SegmentedControl<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'upcoming', label: 'Upcoming', count: upcoming.length },
          { value: 'past', label: 'Past & released', count: past.length },
        ]}
      />
      {tab === 'upcoming' ? (
        <>
          {conflicts.length ? (
            <Section title="Needs the programme team" first>
              <View style={{ gap: 8 }}>
                {conflicts.map((c) => (
                  <ConflictCard key={c.id} conflict={c} compact />
                ))}
              </View>
            </Section>
          ) : null}
          <Section title="Tentative holds" subtitle="Reserved while the client decides — not confirmed yet" first={!conflicts.length}>
            {holds.length ? holds.map((b) => <AssignmentCard key={b.id} b={b} />) : <EmptyState icon="hourglass" title="No tentative holds" message="When Emeritus reserves you for a programme that isn’t confirmed yet, it appears here." compact />}
          </Section>
          <Section title="Confirmed">
            {confirmed.length ? confirmed.map((b) => <AssignmentCard key={b.id} b={b} />) : <EmptyState icon="badge-check" title="No confirmed assignments coming up" compact />}
          </Section>
        </>
      ) : (
        <Section first>{past.length ? past.map((b) => <AssignmentCard key={b.id} b={b} />) : <EmptyState icon="history" title="Nothing here yet" compact />}</Section>
      )}
    </Screen>
  );
}

function AssignmentCard({ b }: { b: BookingView }) {
  const db = useDB();
  const { me } = useFacultyScope();
  const p = getProgramme(db, b.programmeId);
  const first = b.slots[0];
  const local = first ? convertZone(first.date, first.start, first.timeZone, me.timeZone) : null;
  const localEnd = first ? convertZone(first.date, first.end, first.timeZone, me.timeZone) : null;
  const differs = first && local && (local.time !== first.start || first.timeZone !== me.timeZone);
  return (
    <Card onPress={() => router.push(`/fm/programme/${b.programmeId}`)} style={{ gap: 8, marginBottom: 10 }} accessibilityLabel={`${p?.name}, ${b.status === 'tentative_hold' ? 'tentative hold' : b.status}, ${formatRange(b.startDate, b.endDate)}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <BookingBadge status={b.status} expired={b.expired} />
        <Text variant="caption" tone="tertiary" style={{ flex: 1 }} numberOfLines={1}>
          {b.role} · {b.days} day{b.days === 1 ? '' : 's'}
        </Text>
        <Icon name="chevron-right" size={16} tone="tertiary" />
      </View>
      <Text variant="headline">{p?.name}</Text>
      <Text variant="subhead" tone="secondary">
        {formatRange(b.startDate, b.endDate)} · {first?.delivery === 'remote' ? 'Remote' : (p?.location ?? '')}
      </Text>
      {first && local && localEnd ? (
        first.delivery === 'in_person' && first.timeZone !== me.timeZone ? (
          <Text variant="footnote" tone="secondary">
            {first.start}–{first.end} {convertZone(first.date, first.start, first.timeZone, first.timeZone).abbr} in {first.timeZone.split('/')[1].replace('_', ' ')} · {local.time}–{localEnd.time} {local.abbr} at home
          </Text>
        ) : (
          <Text variant="footnote" tone="secondary">
            {local.time}–{localEnd.time} {local.abbr} your time{differs ? ` · ${first.start}–${first.end} programme time` : ''}
          </Text>
        )
      ) : null}
      {b.status === 'tentative_hold' && b.holdExpiresOn ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="hourglass" size={13} tone={b.expired ? 'danger' : 'violet'} />
          <Text variant="footnote" tone={b.expired ? 'danger' : 'secondary'}>
            {b.expired ? `Hold expired ${formatDate(b.holdExpiresOn, { year: false })} — the team will extend or release it` : `Held until ${formatDate(b.holdExpiresOn, { year: false })}${p?.clientDecisionDue ? ` · client decision expected ${formatDate(p.clientDecisionDue, { year: false })}` : ''}`}
          </Text>
        </View>
      ) : null}
      {b.status === 'released' || b.status === 'cancelled' ? (
        <Text variant="footnote" tone="tertiary">
          {b.status === 'released' ? 'Released' : 'Cancelled'}
          {b.releasedAt ? ` on ${formatDate(b.releasedAt.slice(0, 10), { year: false })}` : ''}. Your declared availability was not changed.
        </Text>
      ) : null}
    </Card>
  );
}
