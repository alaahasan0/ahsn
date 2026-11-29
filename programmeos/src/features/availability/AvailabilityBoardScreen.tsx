import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar, Button, Card, Chip, ChipRow, EmptyState, Icon, IconButton, RestrictedState, Screen, SearchField, Text, Touchable } from '@/components';
import { toneColors } from '@/components/ui/StatusPill';
import { allConflicts, availabilityMatrix, AVAILABILITY_SHORT, type DaySummaryStatus } from '@/data/availability';
import { facultyName, getStaff } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, convertZone, DEMO_TODAY, formatDate, formatDateLong, parseDate, tzAbbr, WEEKDAYS_SHORT, weekday } from '@/utils/dates';
import { searchMatch } from '@/utils/format';

import { useBookingPermissions } from './bookingUi';
import { AVAILABILITY_ICON, AVAILABILITY_TONE, AvailabilityBadge, AvailabilityLegend, BookingBadge } from './visuals';

type Filter = 'all' | DaySummaryStatus;

/**
 * Who is available on a given day, from what faculty have declared (no need to ask them
 * again). Select several people to compare their next 7 days side by side.
 */
export default function AvailabilityBoardScreen() {
  const db = useDB();
  const { colors } = useTheme();
  const { userId } = useSession();
  const perms = useBookingPermissions();
  const viewerTz = getStaff(db, userId)?.timeZone ?? db.organization.defaultTimeZone;
  const [date, setDate] = useState(DEMO_TODAY);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [compare, setCompare] = useState<string[]>([]);
  const strip = useMemo(() => Array.from({ length: 28 }, (_, i) => addDays(DEMO_TODAY, i)), []);
  const conflicts = useMemo(() => allConflicts(db), [db]);
  const matrix = useMemo(() => availabilityMatrix(db, db.faculty.map((f) => f.id), [date], conflicts), [db, date, conflicts]);

  if (!perms.view) {
    return (
      <Screen title="Faculty availability">
        <RestrictedState module="Faculty availability" />
      </Screen>
    );
  }
  const rows = db.faculty
    .filter((f) => searchMatch(q, f.name, f.location, ...f.expertise, ...f.languages))
    .map((f) => ({ f, cell: matrix[f.id][0] }))
    .filter((r) => filter === 'all' || r.cell.day.status === filter || (filter === 'available' && r.cell.day.status === 'partial'));
  const counts = (s: DaySummaryStatus) => db.faculty.filter((f) => matrix[f.id][0].day.status === s || (s === 'available' && matrix[f.id][0].day.status === 'partial')).length;
  const toggle = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length >= 4 ? c : [...c, id]));

  return (
    <Screen
      title="Faculty availability"
      subtitle="Latest availability each faculty member has declared. Available is not a booking."
      headerRight={perms.manage ? <IconButton icon="plus" accessibilityLabel="New tentative hold" onPress={() => router.push('/faculty-booking/new')} /> : undefined}
      headerBelow={
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {strip.map((d) => {
              const sel = d === date;
              return (
                <Touchable key={d} onPress={() => setDate(d)} style={{ width: 46, paddingVertical: 8, borderRadius: 12, alignItems: 'center', backgroundColor: sel ? colors.accent : colors.surface, borderWidth: 1, borderColor: sel ? colors.accent : colors.border }} accessibilityRole="button" accessibilityState={{ selected: sel }} accessibilityLabel={formatDateLong(d, true)}>
                  <Text variant="caption" color={sel ? colors.textOnAccent : colors.textTertiary}>
                    {WEEKDAYS_SHORT[weekday(d)]}
                  </Text>
                  <Text variant="headline" color={sel ? colors.textOnAccent : colors.text} tabular>
                    {parseDate(d).day}
                  </Text>
                </Touchable>
              );
            })}
          </ScrollView>
          <SearchField value={q} onChangeText={setQ} placeholder="Search name, expertise, language, location" />
          <ChipRow>
            <Chip label="All" selected={filter === 'all'} onPress={() => setFilter('all')} count={db.faculty.length} />
            {(['available', 'tentative', 'unavailable', 'undeclared'] as const).map((s) => (
              <Chip key={s} label={AVAILABILITY_SHORT[s]} icon={AVAILABILITY_ICON[s]} selected={filter === s} onPress={() => setFilter(filter === s ? 'all' : s)} count={counts(s)} />
            ))}
          </ChipRow>
        </>
      }>
      <Text variant="headline" style={{ marginBottom: 8 }}>
        {formatDateLong(date, true)}
      </Text>
      {compare.length ? <CompareStrip ids={compare} from={date} onClear={() => setCompare([])} /> : null}
      {rows.length ? (
        <Card padding="none">
          {rows.map(({ f, cell }, i) => {
            const d = cell.day;
            const hours = d.status === 'unavailable' ? (d.note ?? d.unavailableLabel ?? '') : (d.availableLabel ?? d.tentativeLabel ?? '');
            const first = d.segments.find((s) => s.status !== 'unavailable');
            const viewer = first && f.timeZone !== viewerTz ? convertZone(date, `${String(Math.floor(first.start / 60)).padStart(2, '0')}:${String(first.start % 60).padStart(2, '0')}`, f.timeZone, viewerTz) : null;
            const selected = compare.includes(f.id);
            return (
              <Touchable key={f.id} onPress={() => router.push(`/faculty/${f.id}/availability`)} onLongPress={() => toggle(f.id)} feedback="highlight" pressedStyle={{ backgroundColor: colors.surfacePressed }} style={{ flexDirection: 'row', gap: 12, padding: 12, alignItems: 'center', borderTopWidth: i ? 0.5 : 0, borderTopColor: colors.separator, backgroundColor: selected ? colors.accentSoft : undefined }} accessibilityLabel={`${facultyName(f)}, ${AVAILABILITY_SHORT[d.status]} ${hours}`} hitSlop={0}>
                <Avatar name={f.name} hue={f.avatarHue} initials={f.initials} size={38} />
                <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {facultyName(f)}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <AvailabilityBadge status={d.status} />
                    <Text variant="footnote" tone="secondary" numberOfLines={1}>
                      {hours ? `${hours} ${tzAbbr(f.timeZone, date)}` : ''}
                    </Text>
                  </View>
                  {viewer ? (
                    <Text variant="caption" tone="tertiary">
                      From {viewer.time} {viewer.abbr} your time · {f.location.split(',')[0]}
                    </Text>
                  ) : (
                    <Text variant="caption" tone="tertiary">
                      {f.location.split(',')[0]}
                    </Text>
                  )}
                  {cell.bookings.length ? (
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      {cell.bookings.map((b) => (
                        <View key={b.booking.id} style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
                          <BookingBadge status={b.status} />
                          <Text variant="caption" tone="secondary">
                            {b.programmeShort}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
                {cell.conflict ? <Icon name="triangle-alert" size={16} tone="danger" /> : null}
                <Touchable onPress={() => toggle(f.id)} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} accessibilityLabel={`Compare ${facultyName(f)}`} hitSlop={8}>
                  <Icon name={selected ? 'square-check' : 'square'} size={20} tone={selected ? 'accent' : 'tertiary'} />
                </Touchable>
              </Touchable>
            );
          })}
        </Card>
      ) : (
        <EmptyState icon="users" title="No faculty match" message="Try another status or search." />
      )}
      <AvailabilityLegend style={{ marginTop: 12 }} />
      <Text variant="footnote" tone="tertiary" style={{ marginTop: 8 }}>
        Tick up to four people (or long-press a row) to compare their next 7 days.
      </Text>
    </Screen>
  );
}

function CompareStrip({ ids, from, onClear }: { ids: string[]; from: string; onClear: () => void }) {
  const db = useDB();
  const { colors } = useTheme();
  const dates = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const m = availabilityMatrix(db, ids, dates);
  return (
    <Card style={{ gap: 8, marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text variant="headline" style={{ flex: 1 }}>
          Compare · next 7 days
        </Text>
        <Button title="Clear" variant="plain" size="sm" onPress={onClear} />
      </View>
      <View style={{ flexDirection: 'row', paddingLeft: 92 }}>
        {dates.map((d) => (
          <Text key={d} variant="caption" tone="tertiary" align="center" style={{ flex: 1 }}>
            {WEEKDAYS_SHORT[weekday(d)].slice(0, 2)} {parseDate(d).day}
          </Text>
        ))}
      </View>
      {ids.map((id) => {
        const f = db.faculty.find((x) => x.id === id)!;
        return (
          <View key={id} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text variant="footnote" numberOfLines={1} style={{ width: 92 }}>
              {f.name.split(' ').slice(-1)[0]}
            </Text>
            {m[id].map((c) => {
              const t = toneColors(AVAILABILITY_TONE[c.day.status], colors);
              const hold = c.bookings.find((b) => b.status === 'tentative_hold');
              const conf = c.bookings.find((b) => b.status === 'confirmed');
              return (
                <View key={c.date} accessibilityLabel={`${f.name} ${formatDate(c.date, { weekday: true, year: false })}: ${AVAILABILITY_SHORT[c.day.status]}${conf ? ', confirmed booking' : ''}${hold ? ', tentative hold' : ''}`} style={{ flex: 1, height: 30, marginHorizontal: 1, borderRadius: 6, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', borderWidth: hold ? 1.5 : conf ? 2 : 0, borderColor: hold ? colors.violet : colors.accent, borderStyle: hold ? 'dashed' : 'solid' }}>
                  <Icon name={AVAILABILITY_ICON[c.day.status]} size={12} color={t.fg} strokeWidth={2.2} />
                </View>
              );
            })}
          </View>
        );
      })}
    </Card>
  );
}
