import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Avatar, Button, Card, Checkbox, ChipRow, Chip, DateField, Icon, RestrictedState, Screen, Section, SegmentedControl, SelectField, Text, TextField, TimeField, Touchable, useToast } from '@/components';
import { conflictsForBooking, resolveDay } from '@/data/availability';
import type { BookingSlot, ConflictKind, ConflictOverride, FacultyBooking, ID } from '@/data/models';
import { facultyName, getFaculty, getProgramme } from '@/data/selectors';
import { useActions, useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, convertZone, DEMO_NOW, DEMO_TODAY, formatDate, tzAbbr } from '@/utils/dates';

import { useBookingPermissions } from './bookingUi';
import { AvailabilityBadge, ConflictCard } from './visuals';

const ROLES: FacultyBooking['role'][] = ['Lead Faculty', 'Faculty', 'Guest Speaker', 'Coach'];

/**
 * Create a Tentative Hold: pick the faculty member, programme, dates or sessions, then review
 * conflicts. Warnings need an explicit decision and a reason; a clash with a confirmed booking
 * blocks the hold. Nothing is ever silently overwritten.
 */
/** Form state, live conflict checks and save — shared by the mobile and desktop screens. */
export function useHoldForm() {
  const params = useLocalSearchParams<{ faculty?: string; programme?: string; date?: string }>();
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const [facultyId, setFacultyId] = useState<ID | undefined>(params.faculty);
  const programmes = db.programmes.filter((p) => !p.archived && !p.cancelled && p.endDate >= DEMO_TODAY).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const initialProgramme = params.programme ?? (params.date ? programmes.find((p) => p.startDate <= params.date! && p.endDate >= params.date!)?.id : undefined) ?? programmes.find((p) => p.status.commercial === 'Proposal')?.id;
  const [programmeId, setProgrammeId] = useState<ID | undefined>(initialProgramme);
  const [role, setRole] = useState<FacultyBooking['role']>('Faculty');
  const [mode, setMode] = useState<'days' | 'sessions'>('days');
  const p = getProgramme(db, programmeId);
  const f = getFaculty(db, facultyId);
  const programmeDays = useMemo(() => {
    if (!p) return [];
    const out: string[] = [];
    for (let d = p.startDate; d <= p.endDate && out.length < 42; d = addDays(d, 1)) out.push(d);
    return out;
  }, [p]);
  const [days, setDays] = useState<string[]>(params.date ? [params.date] : []);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [delivery, setDelivery] = useState<'in_person' | 'remote'>(p?.deliveryMode === 'Virtual' ? 'remote' : 'in_person');
  const [sessionIds, setSessionIds] = useState<ID[]>([]);
  const [expires, setExpires] = useState<string | undefined>(p?.clientDecisionDue ?? addDays(DEMO_TODAY, 14));
  const [notes, setNotes] = useState('');
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');

  const sessions = p ? db.sessions.filter((s) => s.programmeId === p.id && s.status !== 'Cancelled' && s.date >= DEMO_TODAY).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)) : [];
  const validDays = days.filter((d) => programmeDays.includes(d));
  const slots: BookingSlot[] = p
    ? mode === 'days'
      ? validDays.sort().map((d, i) => ({ id: `new-${i}`, date: d, start, end, timeZone: p.timeZone, delivery }))
      : sessions.filter((s) => sessionIds.includes(s.id)).flatMap((s) => {
          const out: BookingSlot[] = [];
          for (let d = s.date, i = 0; d <= s.endDate; d = addDays(d, 1), i++) out.push({ id: `new-${s.id}-${i}`, date: d, start: s.start, end: s.end, timeZone: s.timeZone, delivery: s.deliveryMode === 'Virtual' ? 'remote' : 'in_person', sessionId: s.id, label: s.title });
          return out;
        })
    : [];
  const conflicts = f && p && slots.length ? conflictsForBooking(db, { facultyId: f.id, programmeId: p.id, slots }) : [];
  const blocking = conflicts.filter((c) => c.severity === 'blocking');
  const warnings = conflicts.filter((c) => c.severity === 'warning');
  const infos = conflicts.filter((c) => c.severity === 'info');
  const allAccepted = warnings.every((c) => accepted[c.id]);
  const timeOk = mode === 'sessions' || end > start;
  const canSave = !!f && !!p && slots.length > 0 && timeOk && !blocking.length && allAccepted && (!warnings.length || reason.trim().length >= 4);

  const save = () => {
    if (!f || !p) return;
    const kinds = [...new Set(warnings.map((c) => c.kind))] as ConflictKind[];
    const overrides: ConflictOverride[] = kinds.map((k) => ({ kind: k, reason: reason.trim(), by: '', at: DEMO_NOW }));
    const id = actions.createHold({ facultyId: f.id, programmeId: p.id, role, slots: slots.map((s, i) => ({ ...s, id: `bs-${Date.now().toString(36)}-${i}` })), notes: notes.trim() || undefined, holdExpiresOn: expires, overrides });
    toast.show({ message: 'Tentative hold created', detail: `${facultyName(f)} · ${p.shortName} · ${f.name.split(' ')[0]} has been notified`, icon: 'hourglass', tone: 'success' });
    router.replace(`/faculty-booking/${id}`);
  };

  return { db, params, facultyId, setFacultyId, programmes, programmeId, setProgrammeId, role, setRole, mode, setMode, p, f, programmeDays, days, setDays, start, setStart, end, setEnd, delivery, setDelivery, sessionIds, setSessionIds, expires, setExpires, notes, setNotes, accepted, setAccepted, reason, setReason, sessions, slots, conflicts, blocking, warnings, infos, timeOk, canSave, save };
}

export default function CreateHoldScreen() {
  const form = useHoldForm();
  const { db, facultyId, setFacultyId, programmes, programmeId, setProgrammeId, role, setRole, mode, setMode, p, f, programmeDays, days, setDays, start, setStart, end, setEnd, delivery, setDelivery, sessionIds, setSessionIds, expires, setExpires, notes, setNotes, accepted, setAccepted, reason, setReason, sessions, slots, conflicts, blocking, warnings, infos, timeOk, canSave, save } = form;
  const { colors } = useTheme();
  const perms = useBookingPermissions();

  if (!perms.manage) {
    return (
      <Screen title="Tentative hold" back="close">
        <RestrictedState module="Faculty bookings" />
      </Screen>
    );
  }

  return (
    <Screen title="Tentative hold" subtitle="Reserve a faculty member while the client decides. Not a confirmed booking." back="close" footer={<Button title="Create tentative hold" icon="hourglass" disabled={!canSave} onPress={save} style={{ flex: 1 }} />}>
      <Section title="Faculty member" first>
        <SelectField label="Faculty" value={facultyId} onChange={setFacultyId} icon="user-round" options={db.faculty.map((x) => ({ value: x.id, label: facultyName(x), detail: `${x.location} · ${tzAbbr(x.timeZone)} · ${x.expertise.slice(0, 2).join(', ')}`, leading: <Avatar name={x.name} hue={x.avatarHue} size={30} /> }))} />
      </Section>
      <Section title="Programme">
        <SelectField
          label="Programme"
          value={programmeId}
          onChange={(v) => {
            setProgrammeId(v);
            setDays([]);
            setSessionIds([]);
            const np = getProgramme(db, v);
            setExpires(np?.clientDecisionDue ?? addDays(DEMO_TODAY, 14));
            setDelivery(np?.deliveryMode === 'Virtual' ? 'remote' : 'in_person');
          }}
          icon="layers"
          options={programmes.map((x) => ({ value: x.id, label: x.name, detail: `${x.code} · ${formatDate(x.startDate, { year: false })} – ${formatDate(x.endDate, { year: false })} · ${x.status.commercial}` }))}
        />
        <View style={{ marginTop: 10 }}>
          <SelectField label="Role" value={role} onChange={setRole} icon="award" options={ROLES.map((r) => ({ value: r, label: r }))} />
        </View>
      </Section>

      {p ? (
        <Section title="Proposed dates" subtitle={`Programme time · ${p.timeZone.split('/')[1].replace('_', ' ')} (${tzAbbr(p.timeZone, p.startDate)})`}>
          <SegmentedControl
            value={mode}
            onChange={setMode}
            options={[
              { value: 'days', label: 'Days & hours' },
              { value: 'sessions', label: `Sessions (${sessions.length})` },
            ]}
          />
          {mode === 'days' ? (
            <View style={{ gap: 12, marginTop: 12 }}>
              <ChipRow>
                {programmeDays.map((d) => {
                  const day = f ? resolveDay(db, f, d) : null;
                  return <Chip key={d} label={formatDate(d, { weekday: true, year: false })} selected={days.includes(d)} onPress={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])} icon={day ? (day.status === 'unavailable' ? 'ban' : day.status === 'tentative' ? 'circle-help' : day.status === 'undeclared' ? 'circle-dashed' : 'circle-check') : undefined} />;
                })}
              </ChipRow>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TimeField label="From" value={start} onChange={setStart} zoneLabel={tzAbbr(p.timeZone, p.startDate)} style={{ flex: 1 }} />
                <TimeField label="To" value={end} onChange={setEnd} zoneLabel={tzAbbr(p.timeZone, p.startDate)} style={{ flex: 1 }} />
              </View>
              {!timeOk ? <Text variant="footnote" tone="danger">End time must be after the start time.</Text> : null}
              <SegmentedControl
                value={delivery}
                onChange={setDelivery}
                options={[
                  { value: 'in_person', label: 'In person' },
                  { value: 'remote', label: 'Remote' },
                ]}
              />
            </View>
          ) : sessions.length ? (
            <Card padding="none" style={{ marginTop: 12 }}>
              {sessions.map((s) => {
                const on = sessionIds.includes(s.id);
                return (
                  <Touchable key={s.id} onPress={() => setSessionIds(on ? sessionIds.filter((x) => x !== s.id) : [...sessionIds, s.id])} style={{ flexDirection: 'row', gap: 10, padding: 12, alignItems: 'center', borderTopWidth: 0.5, borderTopColor: colors.separator }} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={s.title}>
                    <Checkbox checked={on} tone="accent" size={22} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyStrong" numberOfLines={1}>
                        {s.title}
                      </Text>
                      <Text variant="footnote" tone="secondary">
                        {formatDate(s.date, { weekday: true, year: false })} · {s.start}–{s.end} {tzAbbr(s.timeZone, s.date)} · {s.deliveryMode}
                      </Text>
                    </View>
                  </Touchable>
                );
              })}
            </Card>
          ) : (
            <Text variant="subhead" tone="secondary" style={{ marginTop: 12 }}>
              No sessions scheduled yet — reserve days and hours instead.
            </Text>
          )}

          {f && slots.length ? (
            <Card variant="alt" style={{ gap: 6, marginTop: 12 }}>
              <Text variant="label" tone="secondary">
                {f.name.split(' ')[0]}’s local time ({f.location.split(',')[0]})
              </Text>
              {slots.slice(0, 6).map((s) => {
                const a = convertZone(s.date, s.start, s.timeZone, f.timeZone);
                const e = convertZone(s.date, s.end, s.timeZone, f.timeZone);
                const day = resolveDay(db, f, a.date);
                return (
                  <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text variant="footnote" style={{ flex: 1 }}>
                      {formatDate(s.date, { weekday: true, year: false })} {s.start}–{s.end} → {a.date !== s.date ? `${formatDate(a.date, { weekday: true, year: false })} ` : ''}
                      {a.time}–{e.time} {a.abbr}
                    </Text>
                    <AvailabilityBadge status={day.status} />
                  </View>
                );
              })}
              {slots.length > 6 ? <Text variant="caption" tone="tertiary">+{slots.length - 6} more</Text> : null}
            </Card>
          ) : null}
        </Section>
      ) : null}

      {f && p && slots.length ? (
        <Section title="Checks" subtitle="Availability, other holds, confirmed bookings and time zones">
          <View style={{ gap: 10 }}>
            {!conflicts.length ? (
              <Card style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <Icon name="circle-check" size={20} tone="success" />
                <Text variant="callout" style={{ flex: 1 }}>
                  No conflicts. {f.name.split(' ')[0]} is available and has nothing else booked at this time.
                </Text>
              </Card>
            ) : null}
            {blocking.map((c) => (
              <ConflictCard key={c.id} conflict={c} />
            ))}
            {blocking.length ? (
              <Text variant="footnote" tone="danger">
                This hold can’t be created over a confirmed booking. Choose different dates or change the other booking first.
              </Text>
            ) : null}
            {warnings.map((c) => (
              <View key={c.id} style={{ gap: 6 }}>
                <ConflictCard conflict={c} />
                <Touchable onPress={() => setAccepted((s) => ({ ...s, [c.id]: !s[c.id] }))} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }} accessibilityRole="checkbox" accessibilityState={{ checked: !!accepted[c.id] }} accessibilityLabel="Keep the hold anyway">
                  <Checkbox checked={!!accepted[c.id]} tone="accent" size={22} />
                  <Text variant="callout" style={{ flex: 1 }}>
                    {c.kind === 'tentative_booking' ? 'Keep both holds and flag them for internal review' : 'I’ve reviewed this — create the hold anyway'}
                  </Text>
                </Touchable>
              </View>
            ))}
            {warnings.length ? <TextField label="Reason (recorded in the booking history)" value={reason} onChangeText={setReason} placeholder="e.g. Client prefers Elena; we’ll decide on 9 April" multiline /> : null}
            {infos.map((c) => (
              <ConflictCard key={c.id} conflict={c} compact />
            ))}
          </View>
        </Section>
      ) : null}

      <Section title="Hold details">
        <View style={{ gap: 12 }}>
          <DateField label="Hold expires (optional)" value={expires} onChange={setExpires} minDate={addDays(DEMO_TODAY, 1)} helper={p?.clientDecisionDue ? `Client decision expected ${formatDate(p.clientDecisionDue)}` : 'After this date the team is reminded to extend or release the hold'} />
          <TextField label="Internal notes (staff only)" value={notes} onChangeText={setNotes} placeholder="Context for the team — never shown to the faculty member" multiline />
        </View>
      </Section>
    </Screen>
  );
}
