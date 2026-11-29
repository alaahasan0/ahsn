import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon, Text, useToast } from '@/components';
import { toneColors } from '@/components/ui/StatusPill';
import { allConflicts, AVAILABILITY_LABEL, weekdaysLabel } from '@/data/availability';
import type { AvailabilityStatus, Faculty } from '@/data/models';
import { useActions, useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, addMonths, DEMO_TODAY, formatDate, formatDateLong, formatMonthYear, formatRange, minutesOf, monthMatrix, parseDate, sameMonth, startOfMonth, startOfWeek, timeFromMinutes, tzAbbr, WEEKDAYS_SHORT, weekday } from '@/utils/dates';
import { transitionsBetween } from '@/utils/timezones';

import { calendarDays, daySourceLabel, type CalendarDay, type CalendarItem } from '../../../features/availability/calendarData';
import { DayEditSheet, PatternSheet, PeriodSheet } from '../../../features/availability/editors';
import { AVAILABILITY_ICON, AVAILABILITY_TONE, AvailabilityBadge, AvailabilityLegend, BookingBadge, ConflictCard } from '../../../features/availability/visuals';
import { DButton, Hoverable, Panel, SelectMenu, Toolbar } from '../../ui';

type View_ = 'month' | 'week' | 'day' | 'agenda';
const HOUR_H = 34;
const FROM_H = 6;
const TO_H = 22;

/**
 * Desktop faculty calendar: month / week / day / agenda with declared availability as
 * background, holds and bookings as events, and a day panel for quick changes. Shown in the
 * faculty member's local time; in-person teaching is shown in venue time with home time noted.
 */
export function DesktopFacultyCalendar({ faculty, perspective, editable, canHold, onOpenItem }: { faculty: Faculty; perspective: 'faculty' | 'staff'; editable: boolean; canHold?: boolean; onOpenItem?: (i: CalendarItem) => void }) {
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const { colors } = useTheme();
  const [view, setView] = useState<View_>('week');
  const [anchor, setAnchor] = useState(DEMO_TODAY);
  const [selected, setSelected] = useState(DEMO_TODAY);
  const [dayOpen, setDayOpen] = useState(false);
  const [patternOpen, setPatternOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const tz = faculty.timeZone;

  const range = useMemo(() => {
    if (view === 'month') {
      const g = startOfWeek(startOfMonth(anchor), 1);
      return { from: g, to: addDays(g, 41) };
    }
    if (view === 'week') {
      const w = startOfWeek(anchor, 1);
      return { from: w, to: addDays(w, 6) };
    }
    if (view === 'day') return { from: anchor, to: anchor };
    return { from: DEMO_TODAY, to: addDays(DEMO_TODAY, 120) };
  }, [view, anchor]);
  const days = useMemo(() => calendarDays(db, faculty, range.from, range.to), [db, faculty, range.from, range.to]);
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);
  const conflicts = useMemo(() => allConflicts(db).byFaculty[faculty.id] ?? [], [db, faculty.id]);
  const conflictDates = new Set(conflicts.map((c) => c.date));
  const sel = byDate.get(selected) ?? calendarDays(db, faculty, selected, selected)[0];
  const transitions = transitionsBetween(tz, range.from, range.to);
  const rules = db.availabilityRules.filter((r) => r.facultyId === faculty.id && (!r.validTo || r.validTo >= DEMO_TODAY));

  const step = (dir: 1 | -1) => setAnchor(view === 'month' ? addMonths(anchor, dir) : view === 'week' ? addDays(anchor, 7 * dir) : addDays(anchor, dir));
  const title = view === 'month' ? formatMonthYear(anchor) : view === 'week' ? formatRange(range.from, range.to) : view === 'day' ? formatDateLong(anchor, true) : 'Next 4 months';
  const quick = (status: AvailabilityStatus | 'clear') => {
    actions.setDayAvailability(faculty.id, selected, status === 'clear' ? { status: 'clear' } : { status, allDay: true });
    toast.show({ message: formatDateLong(selected, true), detail: status === 'clear' ? 'Back to the usual pattern' : `${AVAILABILITY_LABEL[status]} all day`, icon: 'calendar-check' });
  };
  const open = (d: string) => {
    setSelected(d);
  };

  return (
    <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
      <View style={{ flex: 1, minWidth: 0, gap: 12 }}>
        <Toolbar>
          <DButton icon="chevron-left" onPress={() => step(-1)} accessibilityLabel="Previous" />
          <DButton label="Today" onPress={() => { setAnchor(DEMO_TODAY); setSelected(DEMO_TODAY); }} />
          <DButton icon="chevron-right" onPress={() => step(1)} accessibilityLabel="Next" />
          <Text variant="title3" style={{ marginHorizontal: 6 }}>
            {title}
          </Text>
          <View style={{ flex: 1 }} />
          <Text variant="footnote" tone="tertiary">
            {perspective === 'faculty' ? 'Your local time' : 'Faculty local time'} · {faculty.location.split(',')[0]} ({tzAbbr(tz, anchor)})
          </Text>
          <SelectMenu<View_> label="View" value={view} onChange={setView} width={150} options={[{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }, { value: 'day', label: 'Day' }, { value: 'agenda', label: 'Agenda' }]} />
        </Toolbar>
        {transitions.map((t) => (
          <View key={t.date} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, borderRadius: 10, backgroundColor: colors.infoSoft }}>
            <Icon name="clock" size={15} tone="info" />
            <Text variant="footnote" style={{ flex: 1 }}>
              Clocks change on {formatDate(t.date, { weekday: true })} in {faculty.location.split(',')[0]}: {t.fromAbbr} → {t.toAbbr}. Recurring availability keeps its local hours, so it moves by {Math.abs(t.deltaMinutes) / 60} hour against other time zones.
            </Text>
          </View>
        ))}
        {view === 'month' ? <MonthView month={anchor} byDate={byDate} selected={selected} onSelect={open} conflictDates={conflictDates} onOpenItem={onOpenItem} /> : null}
        {view === 'week' || view === 'day' ? <TimeGrid days={view === 'day' ? days.slice(0, 1) : days} selected={selected} onSelect={open} conflictDates={conflictDates} onOpenItem={onOpenItem} tz={tz} /> : null}
        {view === 'agenda' ? <AgendaView days={days} conflictDates={conflictDates} onSelect={open} onOpenItem={onOpenItem} /> : null}
        <AvailabilityLegend />
      </View>

      {/* Day panel */}
      <View style={{ width: 330, gap: 12 }}>
        <Panel title={formatDateLong(selected, true)} subtitle={daySourceLabel(db, sel.day)}>
          <View style={{ gap: 10 }}>
            <AvailabilityBadge status={sel.day.status} size="md" />
            {sel.day.availableLabel ? <Text variant="callout">Available {sel.day.availableLabel}</Text> : null}
            {sel.day.tentativeLabel ? <Text variant="callout">Tentatively available {sel.day.tentativeLabel}</Text> : null}
            {sel.day.unavailableLabel ? <Text variant="callout">Unavailable {sel.day.unavailableLabel}</Text> : null}
            {editable ? (
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  <DButton label="Available" icon="circle-check" size="sm" onPress={() => quick('available')} />
                  <DButton label="Tentative" icon="circle-help" size="sm" onPress={() => quick('tentative')} />
                  <DButton label="Unavailable" icon="ban" size="sm" onPress={() => quick('unavailable')} />
                </View>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  <DButton label="Set hours…" icon="clock" size="sm" variant="tinted" onPress={() => setDayOpen(true)} />
                  <DButton label="Reset to pattern" icon="rotate-ccw" size="sm" variant="ghost" onPress={() => quick('clear')} />
                </View>
              </View>
            ) : null}
            {sel.items.length ? (
              <View style={{ gap: 8, marginTop: 4 }}>
                {sel.items.map((i) => (
                  <Hoverable key={i.key} onPress={onOpenItem ? () => onOpenItem(i) : undefined} accessibilityLabel={`${i.title}, ${i.programmeName}`} style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.border, gap: 3 }}>
                    {i.kind === 'session' ? <BookingBadge status="confirmed" /> : <BookingBadge status={i.status as 'tentative_hold' | 'confirmed'} expired={i.expired} />}
                    <Text variant="label" weight="semibold" numberOfLines={2}>
                      {i.title}
                    </Text>
                    <Text variant="caption" tone="secondary">
                      {i.programmeShort} · {i.start}–{i.end} {i.abbr}
                      {i.shownIn === 'venue' ? ` in ${i.source.timeZone.split('/')[1].replace('_', ' ')} · ${i.home.start}–${i.home.end} ${i.home.abbr} at home` : ''}
                    </Text>
                    {i.kind === 'hold' && i.holdExpiresOn ? (
                      <Text variant="caption" tone={i.expired ? 'danger' : 'tertiary'}>
                        {i.expired ? 'Hold expired' : 'Held until'} {formatDate(i.holdExpiresOn, { year: false })}
                      </Text>
                    ) : null}
                  </Hoverable>
                ))}
              </View>
            ) : (
              <Text variant="footnote" tone="tertiary">
                No teaching, holds or bookings.
              </Text>
            )}
            {canHold ? <DButton label="Tentative hold on this date" icon="hourglass" variant="primary" onPress={() => router.push(`/faculty-booking/new?faculty=${faculty.id}&date=${selected}`)} /> : null}
          </View>
        </Panel>
        <Panel title={perspective === 'faculty' ? 'Your usual week' : 'Usual week'} actions={<DButton label={editable ? 'Edit' : 'View'} icon="repeat" size="sm" variant="ghost" onPress={() => setPatternOpen(true)} />}>
          <View style={{ gap: 8 }}>
            {rules.length ? (
              rules.map((r) => (
                <View key={r.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <AvailabilityBadge status={r.status} />
                  <Text variant="footnote" style={{ flex: 1 }} numberOfLines={1}>
                    {weekdaysLabel(r.weekdays)} · {r.start}–{r.end}
                  </Text>
                </View>
              ))
            ) : (
              <Text variant="footnote" tone="tertiary">
                No recurring availability declared.
              </Text>
            )}
            {editable ? <DButton label="Vacation, travel or blocked time" icon="calendar-x" size="sm" onPress={() => setPeriodOpen(true)} /> : null}
          </View>
        </Panel>
        {conflicts.length ? (
          <Panel title="Conflicts" subtitle={perspective === 'faculty' ? 'The programme team will resolve these with you' : undefined}>
            <View style={{ gap: 8 }}>
              {conflicts.map((c) => (
                <ConflictCard key={c.id} conflict={c} compact action={perspective === 'staff' && c.bookingId ? { label: 'Open booking', onPress: () => router.push(`/faculty-booking/${c.bookingId}`) } : undefined} />
              ))}
            </View>
          </Panel>
        ) : null}
      </View>
      <DayEditSheet visible={dayOpen} onClose={() => setDayOpen(false)} faculty={faculty} date={selected} />
      <PatternSheet visible={patternOpen} onClose={() => setPatternOpen(false)} faculty={faculty} editable={editable} />
      <PeriodSheet visible={periodOpen} onClose={() => setPeriodOpen(false)} faculty={faculty} initialFrom={selected > DEMO_TODAY ? selected : undefined} editable={editable} />
    </View>
  );
}

function MonthView({ month, byDate, selected, onSelect, conflictDates, onOpenItem }: { month: string; byDate: Map<string, CalendarDay>; selected: string; onSelect: (d: string) => void; conflictDates: Set<string>; onOpenItem?: (i: CalendarItem) => void }) {
  const { colors } = useTheme();
  const weeks = monthMatrix(month);
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface }} accessibilityRole="grid">
      <View style={{ flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <Text key={d} variant="caption" tone="tertiary" style={{ flex: 1, paddingVertical: 6, paddingHorizontal: 8, textTransform: 'uppercase' }}>
            {WEEKDAYS_SHORT[d]}
          </Text>
        ))}
      </View>
      {weeks.map((w) => (
        <View key={w[0]} style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.separator }}>
          {w.map((d, i) => {
            const cd = byDate.get(d);
            if (!cd) return <View key={d} style={{ flex: 1 }} />;
            const t = toneColors(AVAILABILITY_TONE[cd.day.status], colors);
            const isSel = d === selected;
            return (
              <Hoverable key={d} onPress={() => onSelect(d)} accessibilityLabel={`${formatDateLong(d, true)}, ${cd.day.status}`} style={{ flex: 1, minHeight: 104, padding: 6, gap: 3, borderLeftWidth: i ? 1 : 0, borderLeftColor: colors.separator, opacity: sameMonth(d, month) ? 1 : 0.45, backgroundColor: isSel ? colors.accentSoft : undefined }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Text variant="footnote" weight={d === DEMO_TODAY ? 'bold' : 'semibold'} tone={d === DEMO_TODAY ? 'accent' : 'primary'} tabular>
                    {parseDate(d).day}
                  </Text>
                  <View style={{ flex: 1 }} />
                  {conflictDates.has(d) ? <Icon name="triangle-alert" size={11} tone="danger" /> : null}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 5, backgroundColor: cd.day.status === 'undeclared' ? 'transparent' : t.bg, borderWidth: cd.day.status === 'undeclared' || cd.day.status === 'tentative' ? 1 : 0, borderStyle: 'dashed', borderColor: cd.day.status === 'undeclared' ? colors.border : t.solid }}>
                  <Icon name={AVAILABILITY_ICON[cd.day.status]} size={10} color={cd.day.status === 'undeclared' ? colors.textTertiary : t.fg} strokeWidth={2.3} />
                  <Text variant="caption" color={cd.day.status === 'undeclared' ? colors.textTertiary : t.fg} numberOfLines={1} style={{ fontSize: 10, flex: 1 }}>
                    {cd.day.status === 'unavailable' ? (cd.day.note ?? 'Unavailable') : cd.day.status === 'undeclared' ? 'Not declared' : (cd.day.availableLabel ?? cd.day.tentativeLabel)}
                  </Text>
                </View>
                {cd.items.slice(0, 3).map((it) => (
                  <Hoverable key={it.key} onPress={onOpenItem ? () => onOpenItem(it) : undefined} accessibilityLabel={`${it.title} ${it.start}`} style={{ paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, backgroundColor: it.kind === 'hold' ? colors.violetSoft : colors.accent, borderWidth: 1, borderColor: it.kind === 'hold' ? colors.violet : colors.accent, borderStyle: it.kind === 'hold' ? 'dashed' : 'solid' }} hoverStyle={{ opacity: 0.85 }}>
                    <Text variant="caption" color={it.kind === 'hold' ? colors.violetText : '#FFFFFF'} numberOfLines={1} style={{ fontSize: 10 }}>
                      {it.start} {it.programmeShort}
                      {it.kind === 'hold' ? ' · hold' : ''}
                    </Text>
                  </Hoverable>
                ))}
                {cd.items.length > 3 ? (
                  <Text variant="caption" tone="tertiary" style={{ fontSize: 10 }}>
                    +{cd.items.length - 3} more
                  </Text>
                ) : null}
              </Hoverable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function TimeGrid({ days, selected, onSelect, conflictDates, onOpenItem, tz }: { days: CalendarDay[]; selected: string; onSelect: (d: string) => void; conflictDates: Set<string>; onOpenItem?: (i: CalendarItem) => void; tz: Faculty['timeZone'] }) {
  const { colors } = useTheme();
  const hours = Array.from({ length: TO_H - FROM_H }, (_, i) => FROM_H + i);
  const y = (m: number) => ((Math.max(FROM_H * 60, Math.min(TO_H * 60, m)) - FROM_H * 60) / 60) * HOUR_H;
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface }}>
      <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surfaceAlt }}>
        <View style={{ width: 52 }} />
        {days.map((d) => (
          <Hoverable key={d.date} onPress={() => onSelect(d.date)} accessibilityLabel={formatDateLong(d.date, true)} style={{ flex: 1, paddingVertical: 6, paddingHorizontal: 8, borderLeftWidth: 1, borderLeftColor: colors.separator, backgroundColor: d.date === selected ? colors.accentSoft : undefined, gap: 3 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text variant="footnote" weight="semibold" tone={d.date === DEMO_TODAY ? 'accent' : 'primary'}>
                {WEEKDAYS_SHORT[weekday(d.date)]} {parseDate(d.date).day}
              </Text>
              {conflictDates.has(d.date) ? <Icon name="triangle-alert" size={11} tone="danger" /> : null}
            </View>
            <AvailabilityBadge status={d.day.status} />
          </Hoverable>
        ))}
      </View>
      <ScrollView style={{ maxHeight: 560 }}>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ width: 52 }}>
            {hours.map((h) => (
              <View key={h} style={{ height: HOUR_H, alignItems: 'flex-end', paddingRight: 6 }}>
                <Text variant="caption" tone="tertiary" style={{ fontSize: 10, marginTop: -6 }}>
                  {String(h).padStart(2, '0')}:00
                </Text>
              </View>
            ))}
          </View>
          {days.map((d) => (
            <Hoverable key={d.date} onPress={() => onSelect(d.date)} accessibilityLabel={`${formatDateLong(d.date, true)} timeline`} style={{ flex: 1, height: hours.length * HOUR_H, borderLeftWidth: 1, borderLeftColor: colors.separator }} hoverStyle={{ backgroundColor: 'transparent' }}>
              {hours.map((h, i) => (
                <View key={h} style={{ position: 'absolute', left: 0, right: 0, top: i * HOUR_H, height: 1, backgroundColor: colors.separator }} />
              ))}
              {d.day.segments.map((s, i) => {
                const t = toneColors(AVAILABILITY_TONE[s.status], colors);
                const top = y(s.start);
                const h = y(s.end) - top;
                if (h <= 0) return null;
                return (
                  <View key={`s${i}`} style={{ position: 'absolute', left: 0, right: 0, top, height: h, backgroundColor: t.bg, borderLeftWidth: 3, borderLeftColor: t.solid, borderStyle: s.status === 'tentative' ? 'dashed' : 'solid', paddingHorizontal: 4, paddingTop: 2 }}>
                    {h > 18 ? (
                      <Text variant="caption" color={t.fg} style={{ fontSize: 9.5 }} numberOfLines={1}>
                        {AVAILABILITY_LABEL[s.status]} {timeFromMinutes(s.start)}–{s.end >= 1440 ? '24:00' : timeFromMinutes(s.end)}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
              {d.items.map((it) => {
                const top = y(minutesOf(it.start));
                const h = Math.max(18, y(it.end === '24:00' ? 1440 : minutesOf(it.end)) - top);
                return (
                  <Hoverable key={it.key} onPress={onOpenItem ? () => onOpenItem(it) : undefined} accessibilityLabel={`${it.kind === 'hold' ? 'Tentative hold' : 'Confirmed'}: ${it.title}, ${it.start} to ${it.end}`} style={{ position: 'absolute', left: 8, right: 4, top, height: h, borderRadius: 6, padding: 4, backgroundColor: it.kind === 'hold' ? colors.violetSoft : colors.accent, borderWidth: 1.5, borderColor: it.kind === 'hold' ? colors.violet : colors.accent, borderStyle: it.kind === 'hold' ? 'dashed' : 'solid', overflow: 'hidden' }} hoverStyle={{ opacity: 0.9 }}>
                    <Text variant="caption" weight="semibold" color={it.kind === 'hold' ? colors.violetText : '#FFFFFF'} numberOfLines={1} style={{ fontSize: 10 }}>
                      {it.kind === 'hold' ? 'Hold · ' : ''}
                      {it.programmeShort}
                    </Text>
                    {h > 30 ? (
                      <Text variant="caption" color={it.kind === 'hold' ? colors.violetText : '#FFFFFF'} numberOfLines={2} style={{ fontSize: 10, opacity: 0.9 }}>
                        {it.start}–{it.end} {it.abbr} · {it.title}
                      </Text>
                    ) : null}
                  </Hoverable>
                );
              })}
            </Hoverable>
          ))}
        </View>
      </ScrollView>
      <Text variant="caption" tone="tertiary" style={{ padding: 8 }}>
        Hours shown {String(FROM_H).padStart(2, '0')}:00–{TO_H}:00 in {tzAbbr(tz, days[0]?.date ?? DEMO_TODAY)}. In-person teaching away from home is shown in venue time.
      </Text>
    </View>
  );
}

function AgendaView({ days, conflictDates, onSelect, onOpenItem }: { days: CalendarDay[]; conflictDates: Set<string>; onSelect: (d: string) => void; onOpenItem?: (i: CalendarItem) => void }) {
  const { colors } = useTheme();
  const shown = days.filter((d) => d.items.length || d.changed || conflictDates.has(d.date));
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface }}>
      {shown.map((d, idx) => (
        <View key={d.date} style={{ flexDirection: 'row', gap: 16, padding: 12, borderTopWidth: idx ? 1 : 0, borderTopColor: colors.separator }}>
          <Hoverable onPress={() => onSelect(d.date)} accessibilityLabel={formatDateLong(d.date, true)} style={{ width: 150, gap: 4, borderRadius: 6 }}>
            <Text variant="label" weight="semibold" tone={d.date === DEMO_TODAY ? 'accent' : 'primary'}>
              {formatDate(d.date, { weekday: true, year: false })}
            </Text>
            <AvailabilityBadge status={d.day.status} />
            <Text variant="caption" tone="tertiary" numberOfLines={2}>
              {d.day.status === 'unavailable' ? d.day.note : (d.day.availableLabel ?? d.day.tentativeLabel ?? d.day.note ?? '')}
            </Text>
          </Hoverable>
          <View style={{ flex: 1, gap: 6 }}>
            {d.items.length ? (
              d.items.map((i) => (
                <Hoverable key={i.key} onPress={onOpenItem ? () => onOpenItem(i) : undefined} accessibilityLabel={i.title} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', padding: 8, borderRadius: 8, borderLeftWidth: 3, borderLeftColor: i.kind === 'hold' ? colors.violet : colors.accent }}>
                  {i.kind === 'session' ? <BookingBadge status="confirmed" /> : <BookingBadge status={i.status as 'tentative_hold' | 'confirmed'} expired={i.expired} />}
                  <Text variant="footnote" weight="semibold" style={{ width: 110 }}>
                    {i.start}–{i.end} {i.abbr}
                  </Text>
                  <Text variant="footnote" style={{ flex: 1 }} numberOfLines={1}>
                    {i.programmeShort} · {i.title}
                  </Text>
                </Hoverable>
              ))
            ) : (
              <Text variant="footnote" tone="tertiary">
                Availability changed from the usual week.
              </Text>
            )}
          </View>
        </View>
      ))}
      {!shown.length ? (
        <Text tone="secondary" align="center" style={{ padding: 24 }}>
          Nothing coming up.
        </Text>
      ) : null}
    </View>
  );
}
