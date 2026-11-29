import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Banner, Icon, Text } from '@/components';
import type { TimeZoneId } from '@/data/models';
import { facultyName, getFaculty, getProgramme, getStaff, scheduleConflicts } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, addMonths, DEMO_TODAY, formatDate, formatMonthYear, formatRange, startOfWeek, TIMEZONES, WEEKDAYS_SHORT } from '@/utils/dates';

import { AgendaView } from '../../../features/scheduling/CalendarViews';
import { layoutLanes, matchesFilter, occurrencesOn, type CalendarFilter, type Occurrence, type TzMode } from '../../../features/scheduling/occurrences';
import SessionDetailScreen from '../../../features/scheduling/SessionDetailScreen';
import { RecordPane, SplitView } from '../../SplitView';
import { DButton, DPage, DTabs, Hoverable, SelectMenu, Toolbar } from '../../ui';

type CalView = 'day' | 'week' | 'month' | 'agenda';
const START_H = 6;
const END_H = 23;
const HOUR = 52;

/** Scheduling calendar for wide screens: day / week / month grids, filters, time-zone toggle, detail pane. */
export default function CalendarDesktop() {
  const params = useLocalSearchParams<{ programme?: string; faculty?: string; view?: string }>();
  const db = useDB();
  const { colors } = useTheme();
  const { userId, mode } = useSession();
  const viewerTz: TimeZoneId = (mode === 'staff' ? getStaff(db, userId)?.timeZone : undefined) ?? 'Asia/Dubai';
  const [view, setView] = useState<CalView>((params.view as CalView) ?? 'week');
  const [cursor, setCursor] = useState(DEMO_TODAY);
  const [tzMode, setTzMode] = useState<TzMode>('viewer');
  const [filter, setFilter] = useState<CalendarFilter>(params.programme ? { kind: 'programme', id: params.programme } : params.faculty ? { kind: 'faculty', id: params.faculty } : { kind: 'all' });
  const [sel, setSel] = useState<string | null>(null);
  const conflicts = scheduleConflicts(db).filter((c) => matchesFilter(c.a, filter) || matchesFilter(c.b, filter));

  const weekStart = startOfWeek(cursor, 1);
  const step = (dir: 1 | -1) => setCursor(view === 'day' ? addDays(cursor, dir) : view === 'month' ? addMonths(cursor, dir) : addDays(cursor, dir * 7));
  const label = view === 'day' ? formatDate(cursor, { weekday: true }) : view === 'week' ? formatRange(weekStart, addDays(weekStart, 6)) : view === 'month' ? formatMonthYear(cursor) : `From ${formatDate(cursor, { year: false })}`;
  const progValue = filter.kind === 'programme' ? filter.id : 'any';
  const facValue = filter.kind === 'faculty' ? filter.id : 'any';
  const open = (o: Occurrence) => setSel(o.session.id);

  const body =
    view === 'month' ? (
      <MonthGrid cursor={cursor} filter={filter} tzMode={tzMode} viewerTz={viewerTz} onOpen={open} onDay={(d) => { setCursor(d); setView('day'); }} />
    ) : view === 'agenda' ? (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 28, paddingTop: 12, maxWidth: 900 }}>
        <AgendaView filter={filter} tzMode={tzMode} viewerTz={viewerTz} cursor={cursor} setCursor={setCursor} />
      </ScrollView>
    ) : (
      <TimeGrid days={view === 'day' ? [cursor] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))} filter={filter} tzMode={tzMode} viewerTz={viewerTz} onOpen={open} selected={sel} />
    );

  return (
    <DPage
      title="Calendar"
      subtitle={filter.kind === 'programme' ? `${getProgramme(db, filter.id)?.name}` : filter.kind === 'faculty' ? `${facultyName(getFaculty(db, filter.id))} · teaching calendar` : 'All programmes and faculty'}
      scroll={false}
      actions={
        <>
          <DButton label="Resources" icon="building-2" onPress={() => router.push('/calendar/resources')} />
          <DButton label="New session" icon="plus" variant="primary" onPress={() => router.push((filter.kind === 'programme' ? `/session/new?programme=${filter.id}` : '/session/new') as Href)} />
        </>
      }
      below={
        <View style={{ gap: 10, paddingBottom: 10 }}>
          <Toolbar>
            <View style={{ width: 300 }}>
              <DTabs<CalView>
                value={view}
                onChange={setView}
                tabs={[
                  { value: 'day', label: 'Day' },
                  { value: 'week', label: 'Week' },
                  { value: 'month', label: 'Month' },
                  { value: 'agenda', label: 'Agenda' },
                ]}
              />
            </View>
            <DButton icon="chevron-left" accessibilityLabel="Previous" onPress={() => step(-1)} />
            <DButton icon="chevron-right" accessibilityLabel="Next" onPress={() => step(1)} />
            <DButton label="Today" variant="ghost" onPress={() => setCursor(DEMO_TODAY)} disabled={cursor === DEMO_TODAY} />
            <Text variant="headline" style={{ minWidth: 180 }}>
              {label}
            </Text>
            <View style={{ flex: 1 }} />
            <SelectMenu label="Programme" value={progValue} onChange={(v) => setFilter(v === 'any' ? { kind: 'all' } : { kind: 'programme', id: v })} width={280} options={[{ value: 'any', label: 'All' }, ...db.programmes.filter((p) => db.sessions.some((s) => s.programmeId === p.id)).map((p) => ({ value: p.id, label: p.name }))]} />
            <SelectMenu label="Faculty" value={facValue} onChange={(v) => setFilter(v === 'any' ? { kind: 'all' } : { kind: 'faculty', id: v })} width={240} options={[{ value: 'any', label: 'All' }, ...db.faculty.filter((f) => db.sessions.some((s) => s.facultyIds.includes(f.id))).map((f) => ({ value: f.id, label: facultyName(f) }))]} />
            <SelectMenu<TzMode> label="Times" icon="globe" value={tzMode} onChange={setTzMode} width={240} options={[{ value: 'viewer', label: `Your time (${TIMEZONES[viewerTz].abbr})`, detail: TIMEZONES[viewerTz].city }, { value: 'local', label: 'Session local time', detail: 'Each session in its own time zone' }]} />
          </Toolbar>
          {conflicts.length ? (
            <Banner tone="danger" icon="calendar-x" title={`${conflicts.length} scheduling conflict${conflicts.length === 1 ? '' : 's'}`} message={`${conflicts[0].a.title} overlaps ${conflicts[0].b.title} for ${facultyName(getFaculty(db, conflicts[0].facultyId))}.`} action="Review" onAction={() => setSel(conflicts[0].a.id)} />
          ) : null}
        </View>
      }>
      <View style={{ flex: 1, borderTopWidth: 1, borderTopColor: colors.border, minHeight: 0 }}>
        <SplitView
          onCloseDetail={() => setSel(null)}
          detailWidth={480}
          list={body}
          detail={
            sel ? (
              <RecordPane key={sel} id={sel} onClose={() => setSel(null)}>
                <SessionDetailScreen />
              </RecordPane>
            ) : undefined
          }
        />
      </View>
    </DPage>
  );
}

type GridProps = { filter: CalendarFilter; tzMode: TzMode; viewerTz: TimeZoneId; onOpen: (o: Occurrence) => void };

function TimeGrid({ days, filter, tzMode, viewerTz, onOpen, selected }: GridProps & { days: string[]; selected: string | null }) {
  const db = useDB();
  const { colors } = useTheme();
  const hours = Array.from({ length: END_H - START_H }, (_, i) => START_H + i);
  const conflictIds = new Set(scheduleConflicts(db).flatMap((c) => [c.a.id, c.b.id]));
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flexDirection: 'row', paddingLeft: 56, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface }}>
        {days.map((d) => {
          const today = d === DEMO_TODAY;
          return (
            <View key={d} style={{ flex: 1, paddingVertical: 8, alignItems: 'center', borderLeftWidth: 1, borderLeftColor: colors.separator }}>
              <Text variant="caption" tone={today ? 'accent' : 'tertiary'} weight="semibold">
                {WEEKDAYS_SHORT[new Date(`${d}T12:00:00Z`).getUTCDay()].toUpperCase()}
              </Text>
              <View style={{ minWidth: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: today ? colors.accent : 'transparent' }}>
                <Text variant="headline" color={today ? colors.textOnAccent : undefined} tabular>
                  {Number(d.slice(8))}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
      <ScrollView style={{ flex: 1 }} contentOffset={{ x: 0, y: HOUR * 2 }}>
        <View style={{ flexDirection: 'row', height: hours.length * HOUR }}>
          <View style={{ width: 56 }}>
            {hours.map((h) => (
              <Text key={h} variant="caption" tone="tertiary" style={{ position: 'absolute', top: (h - START_H) * HOUR - 7, right: 8 }} tabular>
                {String(h).padStart(2, '0')}:00
              </Text>
            ))}
          </View>
          {days.map((d) => {
            const placed = layoutLanes(occurrencesOn(db, d, filter, tzMode, viewerTz));
            return (
              <View key={d} style={{ flex: 1, borderLeftWidth: 1, borderLeftColor: colors.separator, backgroundColor: d === DEMO_TODAY ? colors.surfaceAlt : undefined }}>
                {hours.map((h) => (
                  <View key={h} style={{ position: 'absolute', top: (h - START_H) * HOUR, left: 0, right: 0, borderTopWidth: 1, borderTopColor: colors.separator }} />
                ))}
                {placed.map(({ o, lane, count, s, e }) => {
                  const p = getProgramme(db, o.session.programmeId);
                  const hue = p?.accentHue ?? 220;
                  const top = Math.max(0, ((s - START_H * 60) / 60) * HOUR);
                  const height = Math.max(22, ((Math.min(e, END_H * 60) - Math.max(s, START_H * 60)) / 60) * HOUR - 2);
                  const clash = conflictIds.has(o.session.id);
                  const on = selected === o.session.id;
                  return (
                    <Hoverable
                      key={o.key}
                      onPress={() => onOpen(o)}
                      selected={on}
                      accessibilityLabel={`${o.session.title}, ${o.start} to ${o.end} ${o.zone}${clash ? ', conflict' : ''}`}
                      style={{ position: 'absolute', top, height, left: `${(lane / count) * 100}%`, width: `${100 / count}%`, padding: 2 }}>
                      <View style={{ flex: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, backgroundColor: `hsla(${hue}, 70%, 55%, ${on ? 0.32 : 0.16})`, borderLeftWidth: 3, borderLeftColor: clash ? colors.danger : `hsl(${hue}, 62%, 48%)`, overflow: 'hidden', borderWidth: on ? 1 : 0, borderColor: `hsl(${hue}, 62%, 48%)` }}>
                        <Text variant="caption" weight="semibold" numberOfLines={height > 40 ? 2 : 1}>
                          {clash ? '⚠ ' : ''}
                          {o.session.title}
                        </Text>
                        {height > 36 ? (
                          <Text variant="caption" tone="secondary" numberOfLines={1}>
                            {o.start}–{o.end} {o.zone} · {p?.shortName}
                          </Text>
                        ) : null}
                      </View>
                    </Hoverable>
                  );
                })}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

function MonthGrid({ cursor, filter, tzMode, viewerTz, onOpen, onDay }: GridProps & { cursor: string; onDay: (d: string) => void }) {
  const db = useDB();
  const { colors } = useTheme();
  const first = `${cursor.slice(0, 7)}-01`;
  const gridStart = startOfWeek(first, 1);
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, i) => addDays(gridStart, w * 7 + i)));
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingTop: 12 }}>
      <View style={{ flexDirection: 'row' }}>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <Text key={d} variant="caption" tone="tertiary" weight="semibold" style={{ flex: 1, paddingHorizontal: 8, paddingBottom: 6 }}>
            {d.toUpperCase()}
          </Text>
        ))}
      </View>
      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.surface }}>
        {weeks.map((wk, wi) => (
          <View key={wi} style={{ flexDirection: 'row', borderTopWidth: wi ? 1 : 0, borderTopColor: colors.separator }}>
            {wk.map((d) => {
              const inMonth = d.slice(0, 7) === cursor.slice(0, 7);
              const list = occurrencesOn(db, d, filter, tzMode, viewerTz);
              const today = d === DEMO_TODAY;
              return (
                <View key={d} style={{ flex: 1, minHeight: 112, padding: 6, gap: 3, borderLeftWidth: 1, borderLeftColor: colors.separator, backgroundColor: inMonth ? undefined : colors.surfaceAlt }}>
                  <Hoverable onPress={() => onDay(d)} accessibilityLabel={`Open ${formatDate(d, { weekday: true })}`} style={{ alignSelf: 'flex-start', minWidth: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: today ? colors.accent : 'transparent' }}>
                    <Text variant="footnote" weight="semibold" tone={inMonth ? undefined : 'tertiary'} color={today ? colors.textOnAccent : undefined} tabular>
                      {Number(d.slice(8))}
                    </Text>
                  </Hoverable>
                  {list.slice(0, 3).map((o) => {
                    const hue = getProgramme(db, o.session.programmeId)?.accentHue ?? 220;
                    return (
                      <Hoverable key={o.key} onPress={() => onOpen(o)} accessibilityLabel={`${o.session.title} ${o.start}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, paddingVertical: 2, borderRadius: 4, backgroundColor: `hsla(${hue}, 70%, 55%, 0.14)` }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: `hsl(${hue}, 62%, 48%)` }} />
                        <Text variant="caption" numberOfLines={1} style={{ flex: 1 }}>
                          <Text variant="caption" tone="secondary" tabular>
                            {o.start}{' '}
                          </Text>
                          {o.session.title}
                        </Text>
                      </Hoverable>
                    );
                  })}
                  {list.length > 3 ? (
                    <Hoverable onPress={() => onDay(d)} accessibilityLabel={`${list.length - 3} more`} style={{ paddingHorizontal: 4 }}>
                      <Text variant="caption" tone="accent" weight="semibold">
                        +{list.length - 3} more
                      </Text>
                    </Hoverable>
                  ) : null}
                </View>
              );
            })}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 }}>
        <Icon name="info" size={13} tone="tertiary" />
        <Text variant="caption" tone="tertiary">
          {tzMode === 'viewer' ? `Times shown in ${TIMEZONES[viewerTz].abbr}; sessions in other zones are converted, including daylight-saving changes.` : 'Times shown in each session’s local time zone.'} Faculty availability lives in Faculty → Availability.
        </Text>
      </View>
    </ScrollView>
  );
}
