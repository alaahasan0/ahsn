import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar, Checkbox, Icon, RestrictedState, Text } from '@/components';
import { toneColors } from '@/components/ui/StatusPill';
import { allConflicts, availabilityMatrix, availabilityOutlook, AVAILABILITY_SHORT, BOOKING_LABEL, compactHours, type DaySummaryStatus, type MatrixCell } from '@/data/availability';
import type { Faculty } from '@/data/models';
import { facultyName, getProgramme, getStaff } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, convertZone, DEMO_TODAY, formatDate, formatDateLong, formatRange, MONTHS_SHORT, parseDate, startOfWeek, timeFromMinutes, tzAbbr, WEEKDAYS_SHORT, weekday } from '@/utils/dates';
import { searchMatch } from '@/utils/format';

import { useBookingPermissions } from '../../../features/availability/bookingUi';
import { AVAILABILITY_ICON, AVAILABILITY_TONE, AvailabilityBadge, AvailabilityLegend, BookingBadge, ConflictCard, DayBar, minutesRange } from '../../../features/availability/visuals';
import { useGlobalFilters } from '../../layout';
import { DButton, DPage, Hoverable, SearchInput, SelectMenu, SidePanel, Toolbar } from '../../ui';

type Span = 'week' | 'fortnight' | 'month';
const SPAN_DAYS: Record<Span, number> = { week: 7, fortnight: 14, month: 35 };
const CELL_W: Record<Span, number> = { week: 128, fortnight: 64, month: 40 };
type StatusFilter = 'any' | DaySummaryStatus;

/**
 * Emeritus faculty availability dashboard: faculty list on the left, a day-by-day timeline on
 * the right with declared availability, tentative holds and confirmed bookings, conflict
 * markers, filters and side-by-side comparison. Everything shown is what faculty last
 * declared; Available never means booked.
 */
export default function AvailabilityDashboard() {
  const db = useDB();
  const { colors } = useTheme();
  const { userId } = useSession();
  const perms = useBookingPermissions();
  const { scope } = useGlobalFilters();
  const viewerTz = getStaff(db, userId)?.timeZone ?? db.organization.defaultTimeZone;
  const [span, setSpan] = useState<Span>('fortnight');
  const [start, setStart] = useState(startOfWeek(DEMO_TODAY, 1));
  const [q, setQ] = useState('');
  const [expertise, setExpertise] = useState('any');
  const [language, setLanguage] = useState('any');
  const [region, setRegion] = useState('any');
  const [programme, setProgramme] = useState('any');
  const [status, setStatus] = useState<StatusFilter>('any');
  const [focus, setFocus] = useState(DEMO_TODAY);
  const [selected, setSelected] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const [cell, setCell] = useState<{ f: Faculty; c: MatrixCell } | null>(null);

  const days = useMemo(() => Array.from({ length: SPAN_DAYS[span] }, (_, i) => addDays(start, i)), [span, start]);
  const conflicts = useMemo(() => allConflicts(db), [db]);
  const matrix = useMemo(() => availabilityMatrix(db, db.faculty.map((f) => f.id), days, conflicts), [db, days, conflicts]);
  const focusIdx = Math.max(0, days.indexOf(focus));

  if (!perms.view) return <DPage title="Faculty availability"><RestrictedState module="Faculty availability" /></DPage>;

  const expertiseOptions = [...new Set(db.faculty.flatMap((f) => f.expertise))].sort();
  const languageOptions = [...new Set(db.faculty.flatMap((f) => f.languages))].sort();
  const regionOf = (f: Faculty) => (f.timeZone.startsWith('Europe') || f.timeZone.startsWith('Africa') ? 'Europe & Africa' : f.timeZone.startsWith('America') ? 'Americas' : f.timeZone === 'Asia/Dubai' || f.timeZone === 'Asia/Riyadh' ? 'Middle East' : 'Asia-Pacific');
  const programmeOptions = db.programmes.filter((p) => !p.archived && !p.cancelled && p.endDate >= DEMO_TODAY && (scope !== 'mine' || p.managerId === userId));
  const onProgramme = (f: Faculty) => programme === 'any' || db.facultyBookings.some((b) => b.facultyId === f.id && b.programmeId === programme && (b.status === 'tentative_hold' || b.status === 'confirmed'));

  const rows = db.faculty
    .filter((f) => searchMatch(q, f.name, f.location, f.institution, ...f.expertise))
    .filter((f) => expertise === 'any' || f.expertise.includes(expertise))
    .filter((f) => language === 'any' || f.languages.includes(language))
    .filter((f) => region === 'any' || regionOf(f) === region)
    .filter(onProgramme)
    .filter((f) => {
      if (status === 'any') return true;
      const s = matrix[f.id][focusIdx]?.day.status;
      return s === status || (status === 'available' && s === 'partial');
    })
    .filter((f) => !compare || selected.includes(f.id));

  const availableCount = (i: number) => db.faculty.filter((f) => ['available', 'partial'].includes(matrix[f.id][i].day.status) && !matrix[f.id][i].bookings.some((b) => b.status === 'confirmed')).length;
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const cw = compare ? Math.max(CELL_W[span], 110) : CELL_W[span];
  const ROW_H = compare ? 64 : 48;

  return (
    <DPage
      title="Faculty availability"
      subtitle="The latest availability each faculty member has declared, with tentative holds and confirmed bookings. Available is not a booking."
      scroll={false}
      actions={
        <>
          <DButton label="Assignments" icon="hourglass" onPress={() => router.push('/faculty/assignments')} />
          <DButton label="Workload" icon="chart-column" onPress={() => router.push('/faculty/workload')} />
          {perms.manage ? <DButton label="New tentative hold" icon="plus" variant="primary" onPress={() => router.push(selected.length === 1 ? `/faculty-booking/new?faculty=${selected[0]}&date=${focus}` : '/faculty-booking/new')} /> : null}
        </>
      }
      below={
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <Toolbar>
            <DButton icon="chevron-left" onPress={() => setStart(addDays(start, -SPAN_DAYS[span] + (span === 'month' ? 7 : 0)))} accessibilityLabel="Earlier" />
            <DButton label="Today" onPress={() => { setStart(startOfWeek(DEMO_TODAY, 1)); setFocus(DEMO_TODAY); }} />
            <DButton icon="chevron-right" onPress={() => setStart(addDays(start, SPAN_DAYS[span] - (span === 'month' ? 7 : 0)))} accessibilityLabel="Later" />
            <Text variant="headline" style={{ marginHorizontal: 6 }}>
              {formatRange(days[0], days[days.length - 1])}
            </Text>
            <View style={{ flex: 1 }} />
            <SelectMenu<Span> label="View" value={span} onChange={setSpan} options={[{ value: 'week', label: 'Week' }, { value: 'fortnight', label: '2 weeks' }, { value: 'month', label: 'Month' }]} width={160} />
            <DButton label={compare ? `Exit compare` : `Compare${selected.length ? ` (${selected.length})` : ''}`} icon="columns-3" variant={compare ? 'tinted' : 'secondary'} disabled={!compare && selected.length < 2} onPress={() => setCompare(!compare)} />
          </Toolbar>
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search faculty" width={220} />
            <SelectMenu label="Status" value={status} onChange={setStatus} width={260} options={[{ value: 'any', label: 'Any' }, ...(['available', 'tentative', 'unavailable', 'undeclared'] as const).map((s) => ({ value: s, label: AVAILABILITY_SHORT[s], detail: `On ${formatDate(focus, { weekday: true, year: false })} (click a date to change)` }))]} />
            <SelectMenu label="Expertise" value={expertise} onChange={setExpertise} width={240} options={[{ value: 'any', label: 'Any' }, ...expertiseOptions.map((e) => ({ value: e, label: e }))]} />
            <SelectMenu label="Language" value={language} onChange={setLanguage} options={[{ value: 'any', label: 'Any' }, ...languageOptions.map((e) => ({ value: e, label: e }))]} />
            <SelectMenu label="Location" value={region} onChange={setRegion} options={[{ value: 'any', label: 'Any' }, ...['Middle East', 'Europe & Africa', 'Americas', 'Asia-Pacific'].map((e) => ({ value: e, label: e }))]} />
            <SelectMenu label="Programme" value={programme} onChange={setProgramme} width={300} options={[{ value: 'any', label: 'Any' }, ...programmeOptions.map((p) => ({ value: p.id, label: p.name, detail: `Faculty held or booked on ${p.shortName}` }))]} />
          </Toolbar>
        </View>
      }>
      <View style={{ flex: 1, marginHorizontal: 28, marginBottom: 16, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface, overflow: 'hidden' }}>
        <ScrollView style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row' }}>
            {/* Faculty list */}
            <View style={{ width: 280, borderRightWidth: 1, borderRightColor: colors.border }}>
              <View style={{ height: 58, justifyContent: 'flex-end', paddingHorizontal: 12, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surfaceAlt }}>
                <Text variant="caption" tone="tertiary" style={{ textTransform: 'uppercase', letterSpacing: 0.5 }}>
                  {rows.length} faculty · {selected.length} selected
                </Text>
              </View>
              {rows.map((f) => {
                const o = availabilityOutlook(db, f);
                const sel = selected.includes(f.id);
                return (
                  <Hoverable key={f.id} onPress={() => router.push(`/faculty/${f.id}/availability`)} accessibilityLabel={`${facultyName(f)} calendar`} style={{ height: ROW_H, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: colors.separator, backgroundColor: sel ? colors.accentSoft : undefined }}>
                    <Checkbox checked={sel} onChange={() => toggle(f.id)} tone="accent" size={18} accessibilityLabel={`Select ${facultyName(f)}`} />
                    <Avatar name={f.name} hue={f.avatarHue} initials={f.initials} size={28} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text variant="footnote" weight="semibold" numberOfLines={1}>
                        {facultyName(f)}
                      </Text>
                      <Text variant="caption" tone="tertiary" numberOfLines={1}>
                        {f.location.split(',')[0]} · {tzAbbr(f.timeZone, focus)} · {o.label}
                      </Text>
                    </View>
                    {conflicts.byFaculty[f.id]?.length ? <Icon name="triangle-alert" size={14} tone="danger" /> : null}
                  </Hoverable>
                );
              })}
            </View>
            {/* Timeline */}
            <ScrollView horizontal style={{ flex: 1 }}>
              <View>
                <View style={{ flexDirection: 'row', height: 58, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surfaceAlt }}>
                  {days.map((d, i) => {
                    const wd = weekday(d);
                    const isFocus = d === focus;
                    return (
                      <Hoverable key={d} onPress={() => setFocus(d)} accessibilityLabel={`Focus ${formatDateLong(d, true)}`} style={{ width: cw, alignItems: 'center', justifyContent: 'center', borderLeftWidth: i ? 1 : 0, borderLeftColor: colors.separator, backgroundColor: isFocus ? colors.accentSoft : wd === 0 || wd === 6 ? colors.background : undefined }}>
                        {parseDate(d).day === 1 || i === 0 ? (
                          <Text variant="caption" tone="tertiary" style={{ fontSize: 9 }}>
                            {MONTHS_SHORT[parseDate(d).m - 1].toUpperCase()}
                          </Text>
                        ) : null}
                        <Text variant="caption" tone={d === DEMO_TODAY ? 'accent' : 'tertiary'}>
                          {span === 'month' ? WEEKDAYS_SHORT[wd].slice(0, 2) : WEEKDAYS_SHORT[wd]}
                        </Text>
                        <Text variant="footnote" weight="semibold" tone={d === DEMO_TODAY ? 'accent' : 'primary'} tabular>
                          {parseDate(d).day}
                        </Text>
                        {span !== 'month' ? (
                          <Text variant="caption" tone="success" style={{ fontSize: 9 }}>
                            {availableCount(i)} free
                          </Text>
                        ) : null}
                      </Hoverable>
                    );
                  })}
                </View>
                {rows.map((f) => (
                  <View key={f.id} style={{ flexDirection: 'row', height: ROW_H, borderBottomWidth: 1, borderBottomColor: colors.separator }}>
                    {matrix[f.id].map((c, i) => (
                      <MatrixCellView key={c.date} c={c} width={cw} first={i === 0} compare={compare || span === 'week'} focus={c.date === focus} onPress={() => setCell({ f, c })} name={f.name} />
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          </View>
          {!rows.length ? (
            <Text tone="secondary" align="center" style={{ padding: 32 }}>
              No faculty match these filters.
            </Text>
          ) : null}
        </ScrollView>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
          <AvailabilityLegend />
          <View style={{ flex: 1 }} />
          <Text variant="caption" tone="tertiary">
            Cells show each faculty member’s own local day. Click a cell for hours in your time ({tzAbbr(viewerTz)}).
          </Text>
        </View>
      </View>
      <CellPanel cell={cell} onClose={() => setCell(null)} viewerTz={viewerTz} canHold={perms.manage} />
    </DPage>
  );
}

function MatrixCellView({ c, width, first, compare, focus, onPress, name }: { c: MatrixCell; width: number; first: boolean; compare: boolean; focus: boolean; onPress: () => void; name: string }) {
  const { colors } = useTheme();
  const t = toneColors(AVAILABILITY_TONE[c.day.status], colors);
  const hold = c.bookings.find((b) => b.status === 'tentative_hold');
  const conf = c.bookings.find((b) => b.status === 'confirmed');
  const label = `${name}, ${formatDate(c.date, { weekday: true, year: false })}: ${AVAILABILITY_SHORT[c.day.status]}${conf ? `, confirmed ${conf.programmeShort}` : ''}${hold ? `, tentative hold ${hold.programmeShort}` : ''}${c.conflict ? ', conflict' : ''}`;
  return (
    <Hoverable onPress={onPress} accessibilityLabel={label} style={{ width, padding: 3, borderLeftWidth: first ? 0 : 1, borderLeftColor: colors.separator, backgroundColor: focus ? colors.accentSoft : undefined }} hoverStyle={{ backgroundColor: colors.surfacePressed }}>
      <View style={{ flex: 1, borderRadius: 6, backgroundColor: c.day.status === 'undeclared' ? 'transparent' : t.bg, borderWidth: 1, borderColor: c.day.status === 'undeclared' ? colors.border : 'transparent', borderStyle: c.day.status === 'tentative' || c.day.status === 'undeclared' ? 'dashed' : 'solid', padding: 3, gap: 2, justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          <Icon name={AVAILABILITY_ICON[c.day.status]} size={11} color={c.day.status === 'undeclared' ? colors.textTertiary : t.fg} strokeWidth={2.3} />
          {width >= 64 ? (
            <Text variant="caption" color={c.day.status === 'undeclared' ? colors.textTertiary : t.fg} numberOfLines={1} style={{ fontSize: 9.5, flex: 1 }}>
              {c.day.status === 'unavailable' ? (c.day.note ?? 'Unavailable') : c.day.status === 'undeclared' ? '—' : compactHours(c.day.availableLabel ?? c.day.tentativeLabel)}
            </Text>
          ) : null}
          {c.conflict ? <Icon name="triangle-alert" size={10} color={colors.danger} strokeWidth={2.4} /> : null}
        </View>
        {compare ? <DayBar segments={c.day.segments} height={10} overlays={c.bookings.flatMap((b) => b.booking.slots.filter((s) => s.date === c.date).map((s) => ({ ...minutesRange(s.start, s.end), status: b.status })))} /> : null}
        {conf || hold ? (
          <View style={{ height: 13, borderRadius: 3, backgroundColor: conf ? colors.accent : colors.violetSoft, borderWidth: 1, borderColor: conf ? colors.accent : colors.violet, borderStyle: conf ? 'solid' : 'dashed', justifyContent: 'center', paddingHorizontal: 3 }}>
            {width >= 64 ? (
              <Text variant="caption" color={conf ? '#FFFFFF' : colors.violetText} numberOfLines={1} style={{ fontSize: 9 }}>
                {conf ? conf.programmeShort : `${hold!.programmeShort} · hold`}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </Hoverable>
  );
}

function CellPanel({ cell, onClose, viewerTz, canHold }: { cell: { f: Faculty; c: MatrixCell } | null; onClose: () => void; viewerTz: Faculty['timeZone']; canHold: boolean }) {
  const db = useDB();
  if (!cell) return null;
  const { f, c } = cell;
  const conflicts = (allConflicts(db).byFaculty[f.id] ?? []).filter((x) => x.date === c.date);
  const conv = (m: number) => convertZone(c.date, timeFromMinutes(Math.min(m, 1439)), f.timeZone, viewerTz);
  return (
    <SidePanel
      visible
      onClose={onClose}
      title={facultyName(f)}
      subtitle={`${formatDateLong(c.date, true)} · ${f.location.split(',')[0]} (${tzAbbr(f.timeZone, c.date)})`}
      footer={
        <>
          <DButton label="Open calendar" icon="calendar-days" onPress={() => { onClose(); router.push(`/faculty/${f.id}/availability`); }} />
          {canHold ? <DButton label="Tentative hold on this date" icon="hourglass" variant="primary" onPress={() => { onClose(); router.push(`/faculty-booking/new?faculty=${f.id}&date=${c.date}`); }} /> : null}
        </>
      }>
      <View style={{ gap: 8 }}>
        <AvailabilityBadge status={c.day.status} size="md" />
        {c.day.segments.length ? (
          c.day.segments.map((s, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Text variant="callout" style={{ width: 150 }}>
                {timeFromMinutes(s.start)}–{s.end >= 1440 ? '24:00' : timeFromMinutes(s.end)} {tzAbbr(f.timeZone, c.date)}
              </Text>
              <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>
                {AVAILABILITY_SHORT[s.status]}
                {f.timeZone !== viewerTz ? ` · ${conv(s.start).time}–${s.end >= 1440 ? '24:00' : conv(s.end).time} ${conv(s.start).abbr} your time` : ''}
                {s.label ? ` · ${s.label}` : ''}
              </Text>
            </View>
          ))
        ) : (
          <Text tone="secondary">Nothing declared for this day. Ask {f.name.split(' ')[0]} to update their calendar before relying on it.</Text>
        )}
        <DayBar segments={c.day.segments} overlays={c.bookings.flatMap((b) => b.booking.slots.filter((s) => s.date === c.date).map((s) => ({ ...minutesRange(s.start, s.end), status: b.status })))} from={0} to={1440} height={22} showHours />
      </View>
      <View style={{ gap: 8 }}>
        <Text variant="headline">Holds & bookings</Text>
        {c.bookings.length ? (
          c.bookings.map((b) => {
            const p = getProgramme(db, b.booking.programmeId);
            return (
              <Hoverable key={b.booking.id} onPress={() => { onClose(); router.push(`/faculty-booking/${b.booking.id}`); }} accessibilityLabel={`${BOOKING_LABEL[b.status]} ${p?.name}`} style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#0000', gap: 4 }}>
                <BookingBadge status={b.status} />
                <Text variant="label" weight="semibold">
                  {p?.name}
                </Text>
                {b.booking.slots.filter((s) => s.date === c.date).map((s) => (
                  <Text key={s.id} variant="footnote" tone="secondary">
                    {s.start}–{s.end} {tzAbbr(s.timeZone, s.date)} programme time · {s.delivery === 'remote' ? 'remote' : 'in person'}
                  </Text>
                ))}
              </Hoverable>
            );
          })
        ) : (
          <Text tone="secondary">No holds or bookings on this day.</Text>
        )}
      </View>
      {conflicts.length ? (
        <View style={{ gap: 8 }}>
          <Text variant="headline">Conflicts</Text>
          {conflicts.map((x) => (
            <ConflictCard key={x.id} conflict={x} compact />
          ))}
        </View>
      ) : null}
    </SidePanel>
  );
}
