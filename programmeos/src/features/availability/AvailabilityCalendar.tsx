import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { ActionSheet, Button, Card, Icon, IconButton, ListGroup, Section, SegmentedControl, Text, Touchable } from '@/components';
import { allConflicts, AVAILABILITY_LABEL, weekdaysLabel } from '@/data/availability';
import type { Faculty } from '@/data/models';
import { useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, addMonths, DEMO_TODAY, formatDate, formatDateLong, formatMonthYear, formatRange, minutesOf, startOfMonth, startOfWeek, tzAbbr } from '@/utils/dates';

import { calendarDays, daySourceLabel, type CalendarDay, type CalendarItem } from './calendarData';
import { DayEditSheet, PatternSheet, PeriodSheet } from './editors';
import { AvailabilityBadge, AvailabilityLegend, AvailabilityMonthGrid, BookingBadge, ConflictCard, DayBar, type BarOverlay } from './visuals';

export type CalendarView = 'agenda' | 'month' | 'week' | 'day';

type Props = {
  faculty: Faculty;
  perspective: 'faculty' | 'staff';
  /** Can declare/change availability (the faculty member, or staff with permission) */
  editable: boolean;
  /** Staff can place holds from a day */
  canHold?: boolean;
  initialView?: CalendarView;
  onOpenItem?: (item: CalendarItem) => void;
};

const overlaysFor = (items: CalendarItem[]): BarOverlay[] => items.map((i) => ({ start: minutesOf(i.start), end: i.end === '24:00' ? 1440 : minutesOf(i.end), status: i.kind === 'session' ? 'session' : i.status }));

/**
 * Faculty availability calendar for phones. The same component serves the faculty member's
 * own calendar and the staff view of any faculty member; everything is shown in the faculty
 * member's local time, with programme times alongside.
 */
export function AvailabilityCalendar({ faculty, perspective, editable, canHold, initialView = 'agenda', onOpenItem }: Props) {
  const db = useDB();
  const { colors } = useTheme();
  const [view, setView] = useState<CalendarView>(initialView);
  const [selected, setSelected] = useState(DEMO_TODAY);
  const [month, setMonth] = useState(startOfMonth(DEMO_TODAY));
  const [dayOpen, setDayOpen] = useState(false);
  const [patternOpen, setPatternOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const abbr = tzAbbr(faculty.timeZone, selected);
  const you = perspective === 'faculty';

  const conflicts = useMemo(() => allConflicts(db).byFaculty[faculty.id] ?? [], [db, faculty.id]);
  const rules = db.availabilityRules.filter((r) => r.facultyId === faculty.id && (!r.validTo || r.validTo >= DEMO_TODAY)).sort((a, b) => Math.min(...a.weekdays) - Math.min(...b.weekdays));

  // Range covered by the active view
  const range = useMemo(() => {
    if (view === 'agenda') return { from: showPast ? addDays(DEMO_TODAY, -60) : DEMO_TODAY, to: addDays(DEMO_TODAY, 180) };
    if (view === 'month') return { from: startOfWeek(month, 1), to: addDays(startOfWeek(month, 1), 41) };
    if (view === 'week') {
      const w = startOfWeek(selected, 1);
      return { from: w, to: addDays(w, 6) };
    }
    return { from: selected, to: selected };
  }, [view, month, selected, showPast]);
  const days = useMemo(() => calendarDays(db, faculty, range.from, range.to), [db, faculty, range.from, range.to]);
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);
  const conflictDates = new Set(conflicts.map((c) => c.date));
  const sel: CalendarDay = byDate.get(selected) ?? calendarDays(db, faculty, selected, selected)[0];

  const selectDay = (d: string) => {
    setSelected(d);
    if (view === 'month' && d.slice(0, 7) !== month.slice(0, 7)) setMonth(startOfMonth(d));
  };

  const addActions = [
    { label: `Set availability for ${formatDate(selected, { weekday: true, year: false })}`, icon: 'calendar-check' as const, onPress: () => setDayOpen(true) },
    { label: 'Recurring availability', icon: 'repeat' as const, detail: 'e.g. every Monday 09:00–15:00', onPress: () => setPatternOpen(true) },
    { label: 'Vacation, travel or blocked time', icon: 'calendar-x' as const, onPress: () => setPeriodOpen(true) },
  ];

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <SegmentedControl<CalendarView>
          value={view}
          onChange={setView}
          size="sm"
          style={{ flex: 1 }}
          options={[
            { value: 'agenda', label: 'Agenda' },
            { value: 'month', label: 'Month' },
            { value: 'week', label: 'Week' },
            { value: 'day', label: 'Day' },
          ]}
        />
        {editable ? <IconButton icon="plus" variant="tinted" accessibilityLabel="Add availability" onPress={() => setAddOpen(true)} /> : null}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="globe" size={14} tone="tertiary" />
        <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>
          {you ? 'Your local time' : `${faculty.honorific} ${faculty.name.split(' ').slice(-1)[0]}’s local time`} · {faculty.location.split(',')[0]} ({abbr})
        </Text>
      </View>

      {conflicts.length ? (
        <View style={{ gap: 8 }}>
          {conflicts.slice(0, view === 'agenda' ? 3 : 1).map((c) => (
            <ConflictCard key={c.id} conflict={c} compact={!!you} action={!you && c.bookingId ? { label: 'Open booking', onPress: () => router.push(`/faculty-booking/${c.bookingId}`) } : undefined} />
          ))}
          {you ? (
            <Text variant="footnote" tone="tertiary">
              The programme team has been told and will resolve this with you.
            </Text>
          ) : null}
        </View>
      ) : null}

      {view === 'agenda' ? (
        <>
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text variant="headline" style={{ flex: 1 }}>
                {you ? 'Your usual week' : 'Usual week'}
              </Text>
              <Button title={editable ? 'Edit' : 'View'} variant="plain" size="sm" icon="repeat" onPress={() => setPatternOpen(true)} />
            </View>
            {rules.length ? (
              rules.map((r) => (
                <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <AvailabilityBadge status={r.status} />
                  <Text variant="callout" style={{ flex: 1 }} numberOfLines={1}>
                    {weekdaysLabel(r.weekdays)} · {r.start}–{r.end}
                  </Text>
                </View>
              ))
            ) : (
              <Text variant="subhead" tone="secondary">
                No recurring availability declared. {editable ? 'Add the days you usually teach.' : 'Days show as “Not declared” until it is.'}
              </Text>
            )}
          </Card>
          <AgendaList days={days} conflictDates={conflictDates} onOpenItem={onOpenItem} onSelectDay={(d) => {
            setSelected(d);
            if (editable) setDayOpen(true);
          }} editable={editable} />
          <Button title={showPast ? 'Hide past 60 days' : 'Show past 60 days'} variant="plain" size="sm" onPress={() => setShowPast(!showPast)} />
        </>
      ) : null}

      {view === 'month' ? (
        <Card style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconButton icon="chevron-left" accessibilityLabel="Previous month" onPress={() => setMonth(addMonths(month, -1))} />
            <Text variant="title3" align="center" style={{ flex: 1 }}>
              {formatMonthYear(month)}
            </Text>
            <IconButton icon="chevron-right" accessibilityLabel="Next month" onPress={() => setMonth(addMonths(month, 1))} />
          </View>
          <AvailabilityMonthGrid
            month={month}
            selected={selected}
            today={DEMO_TODAY}
            onSelect={selectDay}
            info={(d) => {
              const cd = byDate.get(d);
              return { day: cd!.day, holds: cd!.items.filter((i) => i.kind === 'hold').length, confirmed: cd!.items.filter((i) => i.kind === 'confirmed').length, sessions: cd!.items.filter((i) => i.kind === 'session').length, conflict: conflictDates.has(d) };
            }}
          />
          <AvailabilityLegend />
        </Card>
      ) : null}

      {view === 'week' ? (
        <Card padding="none">
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: 8 }}>
            <IconButton icon="chevron-left" accessibilityLabel="Previous week" onPress={() => setSelected(addDays(selected, -7))} />
            <Text variant="headline" align="center" style={{ flex: 1 }}>
              {formatRange(range.from, range.to)}
            </Text>
            <IconButton icon="chevron-right" accessibilityLabel="Next week" onPress={() => setSelected(addDays(selected, 7))} />
          </View>
          {days.map((d) => (
            <Touchable key={d.date} onPress={() => setSelected(d.date)} feedback="highlight" pressedStyle={{ backgroundColor: colors.surfacePressed }} style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 6, borderTopWidth: 0.5, borderTopColor: colors.separator, backgroundColor: d.date === selected ? colors.accentSoft : undefined }} accessibilityLabel={`${formatDateLong(d.date, true)}, ${AVAILABILITY_LABEL[d.day.status as 'available'] ?? d.day.status}`} hitSlop={0}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text variant="headline" style={{ width: 74 }} tone={d.date === DEMO_TODAY ? 'accent' : 'primary'}>
                  {formatDate(d.date, { weekday: true, year: false })}
                </Text>
                <AvailabilityBadge status={d.day.status} />
                <Text variant="footnote" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
                  {d.day.status === 'unavailable' ? (d.day.note ?? '') : (d.day.availableLabel ?? d.day.tentativeLabel ?? '')}
                </Text>
                {conflictDates.has(d.date) ? <Icon name="triangle-alert" size={14} tone="danger" /> : null}
              </View>
              <DayBar segments={d.day.segments} overlays={overlaysFor(d.items)} />
              {d.items.map((i) => (
                <Text key={i.key} variant="footnote" tone="secondary" numberOfLines={1}>
                  {i.start}–{i.end} · {i.kind === 'hold' ? 'Tentative hold' : i.kind === 'confirmed' ? 'Confirmed' : 'Teaching'} · {i.programmeShort} {i.title ? `· ${i.title}` : ''}
                </Text>
              ))}
            </Touchable>
          ))}
          <View style={{ padding: 12 }}>
            <AvailabilityLegend />
          </View>
        </Card>
      ) : null}

      {view === 'day' ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconButton icon="chevron-left" accessibilityLabel="Previous day" onPress={() => setSelected(addDays(selected, -1))} />
            <Text variant="headline" align="center" style={{ flex: 1 }}>
              {formatDateLong(selected, true)}
            </Text>
            <IconButton icon="chevron-right" accessibilityLabel="Next day" onPress={() => setSelected(addDays(selected, 1))} />
          </View>
          <DayBar segments={sel.day.segments} overlays={overlaysFor(sel.items)} height={28} from={0} to={1440} showHours />
        </Card>
      ) : null}

      {view !== 'agenda' ? (
        <Section title={formatDateLong(selected, true)}>
          <DayPanel day={sel} editable={editable} canHold={canHold} faculty={faculty} onEdit={() => setDayOpen(true)} onOpenItem={onOpenItem} />
        </Section>
      ) : null}

      <ActionSheet visible={addOpen} onClose={() => setAddOpen(false)} title="Update availability" subtitle={`Times in ${abbr}`} actions={addActions} />
      <DayEditSheet visible={dayOpen} onClose={() => setDayOpen(false)} faculty={faculty} date={selected} />
      <PatternSheet visible={patternOpen} onClose={() => setPatternOpen(false)} faculty={faculty} editable={editable} />
      <PeriodSheet visible={periodOpen} onClose={() => setPeriodOpen(false)} faculty={faculty} initialFrom={selected > DEMO_TODAY ? selected : undefined} editable={editable} />
    </View>
  );
}

// ─── Pieces ───────────────────────────────────────────────────────────────────

export function ItemRow({ item, onPress }: { item: CalendarItem; onPress?: () => void }) {
  const { colors } = useTheme();
  const city = item.source.timeZone.split('/')[1].replace('_', ' ');
  return (
    <Touchable onPress={onPress} feedback="highlight" pressedStyle={{ backgroundColor: colors.surfacePressed }} style={{ flexDirection: 'row', gap: 12, padding: 12, alignItems: 'flex-start' }} accessibilityLabel={`${item.title}, ${item.programmeName}, ${item.start} to ${item.end}`} hitSlop={0}>
      <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: item.kind === 'hold' ? colors.violet : colors.accent, opacity: item.kind === 'hold' ? 0.8 : 1 }} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {item.kind === 'session' ? <BookingBadge status="confirmed" /> : <BookingBadge status={item.status as 'tentative_hold' | 'confirmed'} expired={item.expired} />}
          <Text variant="caption" tone="tertiary">
            {item.programmeShort} · {item.delivery === 'remote' ? 'Remote' : 'In person'}
          </Text>
        </View>
        <Text variant="bodyStrong" numberOfLines={2}>
          {item.title}
        </Text>
        <Text variant="footnote" tone="secondary">
          {item.start}–{item.end} {item.abbr}
          {item.shownIn === 'venue' ? ` in ${city} · ${item.home.start}–${item.home.end} ${item.home.abbr} at home` : item.source.abbr !== item.abbr || item.source.start !== item.start ? ` · ${item.source.start}–${item.source.end} ${item.source.abbr} programme time` : ''}
        </Text>
        {item.kind === 'hold' && item.holdExpiresOn ? (
          <Text variant="footnote" tone={item.expired ? 'danger' : 'tertiary'}>
            {item.expired ? `Hold expired ${formatDate(item.holdExpiresOn, { year: false })}` : `Held until ${formatDate(item.holdExpiresOn, { year: false })} · not confirmed yet`}
          </Text>
        ) : null}
      </View>
      {onPress ? <Icon name="chevron-right" size={16} tone="tertiary" /> : null}
    </Touchable>
  );
}

function DayPanel({ day, editable, canHold, faculty, onEdit, onOpenItem }: { day: CalendarDay; editable: boolean; canHold?: boolean; faculty: Faculty; onEdit: () => void; onOpenItem?: (i: CalendarItem) => void }) {
  const db = useDB();
  const d = day.day;
  return (
    <View style={{ gap: 10 }}>
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AvailabilityBadge status={d.status} size="md" />
          <View style={{ flex: 1 }} />
          {editable ? <Button title="Change" size="sm" variant="tinted" icon="pencil" onPress={onEdit} /> : null}
        </View>
        {d.availableLabel ? <Text variant="callout">Available {d.availableLabel}</Text> : null}
        {d.tentativeLabel ? <Text variant="callout">Tentatively available {d.tentativeLabel}</Text> : null}
        {d.unavailableLabel ? <Text variant="callout">Unavailable {d.unavailableLabel}</Text> : null}
        <Text variant="footnote" tone="tertiary">
          {daySourceLabel(db, d)}
        </Text>
      </Card>
      {day.items.length ? (
        <ListGroup>
          {day.items.map((i) => (
            <ItemRow key={i.key} item={i} onPress={onOpenItem ? () => onOpenItem(i) : undefined} />
          ))}
        </ListGroup>
      ) : (
        <Text variant="subhead" tone="secondary">
          No teaching, holds or bookings on this day.
        </Text>
      )}
      {canHold ? <Button title="Place a tentative hold on this day" variant="secondary" icon="hourglass" onPress={() => router.push(`/faculty-booking/new?faculty=${faculty.id}&date=${day.date}`)} /> : null}
    </View>
  );
}

function AgendaList({ days, conflictDates, onOpenItem, onSelectDay, editable }: { days: CalendarDay[]; conflictDates: Set<string>; onOpenItem?: (i: CalendarItem) => void; onSelectDay: (d: string) => void; editable: boolean }) {
  const shown = days.filter((d) => d.items.length || d.changed || conflictDates.has(d.date));
  if (!shown.length) {
    return (
      <Card style={{ alignItems: 'center', gap: 6, paddingVertical: 24 }}>
        <Icon name="calendar-check" size={26} tone="tertiary" />
        <Text variant="headline">Nothing coming up</Text>
        <Text variant="subhead" tone="secondary" align="center">
          No teaching, holds or changes to the usual week in this period.
        </Text>
      </Card>
    );
  }
  return (
    <View style={{ gap: 14 }}>
      {shown.map((d) => (
        <View key={d.date} style={{ gap: 6 }}>
          <Touchable onPress={() => onSelectDay(d.date)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityRole="button" accessibilityLabel={`${formatDateLong(d.date, true)}${editable ? ', change availability' : ''}`}>
            <Text variant="headline" tone={d.date === DEMO_TODAY ? 'accent' : 'primary'}>
              {formatDate(d.date, { weekday: true, year: false })}
            </Text>
            <AvailabilityBadge status={d.day.status} />
            <Text variant="footnote" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
              {d.day.status === 'unavailable' ? (d.day.note ?? d.day.unavailableLabel ?? '') : (d.day.availableLabel ?? d.day.tentativeLabel ?? d.day.note ?? '')}
            </Text>
            {conflictDates.has(d.date) ? <Icon name="triangle-alert" size={14} tone="danger" /> : null}
          </Touchable>
          {d.items.length ? (
            <ListGroup>
              {d.items.map((i) => (
                <ItemRow key={i.key} item={i} onPress={onOpenItem ? () => onOpenItem(i) : undefined} />
              ))}
            </ListGroup>
          ) : null}
        </View>
      ))}
    </View>
  );
}
