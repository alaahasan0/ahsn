import { useState } from 'react';
import { View } from 'react-native';

import { Button, ChoiceGrid, DateField, Icon, ListGroup, ListRow, SegmentedControl, Sheet, Text, TextField, TimeField, Touchable, useDialog, useToast } from '@/components';
import { AVAILABILITY_LABEL, BLOCK_KIND_LABEL, weekdaysLabel } from '@/data/availability';
import type { AvailabilityBlock, AvailabilityRule, AvailabilityStatus, Faculty } from '@/data/models';
import { useActions, useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, DEMO_TODAY, formatDateLong, formatRange, tzAbbr } from '@/utils/dates';

import { AvailabilityBadge } from './visuals';

const STATUS_OPTIONS: { value: AvailabilityStatus; label: string; detail: string; icon: 'circle-check' | 'circle-help' | 'ban' }[] = [
  { value: 'available', label: 'Available', detail: 'Happy to be booked', icon: 'circle-check' },
  { value: 'tentative', label: 'Tentative', detail: 'Maybe — ask me first', icon: 'circle-help' },
  { value: 'unavailable', label: 'Unavailable', detail: 'Please don’t book me', icon: 'ban' },
];

/** S M T W T F S toggles. */
export function WeekdayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const { colors } = useTheme();
  const days = [1, 2, 3, 4, 5, 6, 0];
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return (
    <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="toolbar">
      {days.map((d) => {
        const on = value.includes(d);
        return (
          <Touchable
            key={d}
            onPress={() => onChange(on ? value.filter((x) => x !== d) : [...value, d])}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={names[d]}
            style={{ flex: 1, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.accent : colors.surfaceAlt, borderWidth: 1, borderColor: on ? colors.accent : colors.border }}
            hitSlop={2}>
            <Text variant="label" weight="semibold" color={on ? colors.textOnAccent : colors.textSecondary}>
              {names[d].slice(0, 2)}
            </Text>
          </Touchable>
        );
      })}
    </View>
  );
}

// ─── One day ──────────────────────────────────────────────────────────────────

export function DayEditSheet({ visible, onClose, faculty, date, onDone }: { visible: boolean; onClose: () => void; faculty: Faculty; date: string; onDone?: () => void }) {
  const actions = useActions();
  const toast = useToast();
  const [status, setStatus] = useState<AvailabilityStatus>('available');
  const [mode, setMode] = useState<'all' | 'hours'>('all');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [note, setNote] = useState('');
  const abbr = tzAbbr(faculty.timeZone, date);

  const save = () => {
    if (mode === 'hours' && end <= start) {
      toast.show({ message: 'End time must be after the start time', tone: 'danger', icon: 'clock' });
      return;
    }
    actions.setDayAvailability(faculty.id, date, { status, allDay: mode === 'all', start: mode === 'hours' ? start : undefined, end: mode === 'hours' ? end : undefined, note: note.trim() || undefined });
    toast.show({ message: `${formatDateLong(date, true)}`, detail: `${AVAILABILITY_LABEL[status]}${mode === 'hours' ? ` ${start}–${end} ${abbr}` : ' all day'}`, icon: 'calendar-check' });
    onClose();
    onDone?.();
  };
  const reset = () => {
    actions.setDayAvailability(faculty.id, date, { status: 'clear' });
    toast.show({ message: 'Back to your usual pattern', detail: formatDateLong(date, true), icon: 'rotate-ccw', tone: 'neutral' });
    onClose();
    onDone?.();
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={formatDateLong(date, true)} subtitle={`Times in ${abbr} (${faculty.location.split(',')[0]})`} footer={<Button title="Save" onPress={save} style={{ flex: 1 }} />}>
      <View style={{ gap: 16 }}>
        <ChoiceGrid label="Status" options={STATUS_OPTIONS} value={status} onChange={setStatus} columns={3} />
        <SegmentedControl
          value={mode}
          onChange={setMode}
          options={[
            { value: 'all', label: 'All day' },
            { value: 'hours', label: 'Specific hours' },
          ]}
        />
        {mode === 'hours' ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TimeField label="From" value={start} onChange={setStart} zoneLabel={abbr} style={{ flex: 1 }} />
            <TimeField label="To" value={end} onChange={setEnd} zoneLabel={abbr} style={{ flex: 1 }} />
          </View>
        ) : null}
        <TextField label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. Faculty board in the morning" />
        <Text variant="footnote" tone="tertiary">
          This overrides your weekly pattern for this date only. Programme bookings are not changed.
        </Text>
        <Button title="Reset to usual pattern" variant="plain" icon="rotate-ccw" onPress={reset} />
      </View>
    </Sheet>
  );
}

// ─── Recurring patterns ───────────────────────────────────────────────────────

const PRESETS: { label: string; weekdays: number[]; start: string; end: string }[] = [
  { label: 'Weekdays 09–17', weekdays: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' },
  { label: 'Every Monday 09–15', weekdays: [1], start: '09:00', end: '15:00' },
  { label: 'Every Wednesday 10–17', weekdays: [3], start: '10:00', end: '17:00' },
  { label: 'Sun–Thu 09–16', weekdays: [0, 1, 2, 3, 4], start: '09:00', end: '16:00' },
];

export function PatternSheet({ visible, onClose, faculty, editable = true }: { visible: boolean; onClose: () => void; faculty: Faculty; editable?: boolean }) {
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const dialog = useDialog();
  const rules = db.availabilityRules.filter((r) => r.facultyId === faculty.id && (!r.validTo || r.validTo >= DEMO_TODAY)).sort((a, b) => a.weekdays[0] - b.weekdays[0]);
  const [editing, setEditing] = useState<AvailabilityRule | 'new' | null>(null);
  const [status, setStatus] = useState<AvailabilityStatus>('available');
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [validFrom, setValidFrom] = useState(DEMO_TODAY);
  const [validTo, setValidTo] = useState<string | undefined>(undefined);
  const [label, setLabel] = useState('');
  const abbr = tzAbbr(faculty.timeZone);

  const open = (r: AvailabilityRule | 'new') => {
    setEditing(r);
    if (r === 'new') {
      setStatus('available');
      setWeekdays([1, 2, 3, 4, 5]);
      setStart('09:00');
      setEnd('17:00');
      setValidFrom(DEMO_TODAY);
      setValidTo(undefined);
      setLabel('');
    } else {
      setStatus(r.status);
      setWeekdays(r.weekdays);
      setStart(r.start);
      setEnd(r.end);
      setValidFrom(r.validFrom < DEMO_TODAY ? DEMO_TODAY : r.validFrom);
      setValidTo(r.validTo);
      setLabel(r.label ?? '');
    }
  };

  const save = () => {
    if (!weekdays.length) return toast.show({ message: 'Choose at least one day', tone: 'danger' });
    if (end <= start) return toast.show({ message: 'End time must be after the start time', tone: 'danger' });
    actions.saveAvailabilityRule({ id: editing && editing !== 'new' ? editing.id : undefined, facultyId: faculty.id, status, weekdays: [...weekdays].sort(), start, end, timeZone: faculty.timeZone, validFrom, validTo, label: label.trim() || weekdaysLabel(weekdays) });
    toast.show({ message: editing === 'new' ? 'Recurring availability added' : 'Recurring availability updated', detail: `${weekdaysLabel(weekdays)} ${start}–${end} ${abbr} · ${AVAILABILITY_LABEL[status]}`, icon: 'repeat' });
    setEditing(null);
  };
  const remove = async (r: AvailabilityRule) => {
    const { confirmed } = await dialog.confirm({ title: 'Stop this pattern?', message: `${weekdaysLabel(r.weekdays)} ${r.start}–${r.end}. It stops from today; past dates keep their history.`, confirmLabel: 'Stop pattern', destructive: true, icon: 'repeat' });
    if (!confirmed) return;
    actions.endAvailabilityRule(r.id);
    toast.show({ message: 'Pattern stopped from today', icon: 'repeat', tone: 'neutral' });
    setEditing(null);
  };

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        setEditing(null);
        onClose();
      }}
      title={editing ? (editing === 'new' ? 'New recurring availability' : 'Edit recurring availability') : 'Recurring availability'}
      subtitle={`Repeats every week · times in ${abbr}`}
      size="large"
      footer={editing && editable ? <Button title="Save pattern" onPress={save} style={{ flex: 1 }} /> : editable ? <Button title="Add a pattern" icon="plus" onPress={() => open('new')} style={{ flex: 1 }} /> : undefined}>
      {editing ? (
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {PRESETS.map((p) => (
              <Button
                key={p.label}
                title={p.label}
                size="sm"
                variant="secondary"
                onPress={() => {
                  setWeekdays(p.weekdays);
                  setStart(p.start);
                  setEnd(p.end);
                }}
              />
            ))}
          </View>
          <View style={{ gap: 6 }}>
            <Text variant="label" tone="secondary">
              Repeats on
            </Text>
            <WeekdayPicker value={weekdays} onChange={setWeekdays} />
            <Text variant="footnote" tone="tertiary">
              {weekdays.length ? weekdaysLabel(weekdays) : 'No days selected'}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TimeField label="From" value={start} onChange={setStart} zoneLabel={abbr} style={{ flex: 1 }} />
            <TimeField label="To" value={end} onChange={setEnd} zoneLabel={abbr} style={{ flex: 1 }} />
          </View>
          <ChoiceGrid label="Status" options={STATUS_OPTIONS} value={status} onChange={setStatus} columns={3} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <DateField label="Starts" value={validFrom} onChange={setValidFrom} minDate={DEMO_TODAY} style={{ flex: 1 }} />
            <DateField label="Ends (optional)" value={validTo} onChange={setValidTo} minDate={validFrom} style={{ flex: 1 }} />
          </View>
          <TextField label="Label (optional)" value={label} onChangeText={setLabel} placeholder="e.g. Teaching days" />
          <Text variant="footnote" tone="tertiary">
            Times follow your local clock in {faculty.location.split(',')[0]}, including daylight-saving changes. Change a single date from the calendar to make an exception.
          </Text>
          {editing !== 'new' ? <Button title="Stop this pattern" variant="destructiveTinted" icon="trash-2" onPress={() => remove(editing)} /> : null}
          <Button title="Back to all patterns" variant="plain" onPress={() => setEditing(null)} />
        </View>
      ) : rules.length ? (
        <View style={{ gap: 12 }}>
          <ListGroup>
            {rules.map((r) => (
              <ListRow
                key={r.id}
                icon="repeat"
                iconTone={r.status === 'available' ? 'success' : r.status === 'tentative' ? 'warning' : 'danger'}
                title={`${weekdaysLabel(r.weekdays)} · ${r.start}–${r.end}`}
                subtitle={`${AVAILABILITY_LABEL[r.status]}${r.label ? ` · ${r.label}` : ''}${r.validFrom > DEMO_TODAY ? ` · from ${formatRange(r.validFrom, r.validFrom)}` : ''}${r.validTo ? ` · until ${formatRange(r.validTo, r.validTo)}` : ''}`}
                chevron={editable}
                onPress={editable ? () => open(r) : undefined}
              />
            ))}
          </ListGroup>
          <Text variant="footnote" tone="tertiary">
            Exceptions on specific dates always override these patterns.
          </Text>
        </View>
      ) : (
        <View style={{ alignItems: 'center', gap: 8, paddingVertical: 24 }}>
          <Icon name="repeat" size={28} tone="tertiary" />
          <Text variant="headline">No recurring availability yet</Text>
          <Text variant="subhead" tone="secondary" align="center">
            Add the days and hours you can usually teach, like every Monday 09:00–15:00.
          </Text>
        </View>
      )}
    </Sheet>
  );
}

// ─── Periods: vacation, travel, personal blocks, tentative or available weeks ─

type PeriodKind = 'vacation' | 'travel' | 'personal' | 'tentative' | 'available';
const PERIOD_OPTIONS: { value: PeriodKind; label: string; detail: string; icon: 'sun' | 'plane' | 'lock' | 'circle-help' | 'circle-check' }[] = [
  { value: 'vacation', label: 'Vacation', detail: 'Unavailable', icon: 'sun' },
  { value: 'travel', label: 'Travel', detail: 'Unavailable', icon: 'plane' },
  { value: 'personal', label: 'Personal block', detail: 'Unavailable', icon: 'lock' },
  { value: 'tentative', label: 'Tentative period', detail: 'Maybe available', icon: 'circle-help' },
  { value: 'available', label: 'Available period', detail: 'Free to book', icon: 'circle-check' },
];

export function PeriodSheet({ visible, onClose, faculty, initialFrom, editable = true }: { visible: boolean; onClose: () => void; faculty: Faculty; initialFrom?: string; editable?: boolean }) {
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const dialog = useDialog();
  const [kind, setKind] = useState<PeriodKind>('vacation');
  const [from, setFrom] = useState(initialFrom ?? addDays(DEMO_TODAY, 7));
  const [to, setTo] = useState(initialFrom ?? addDays(DEMO_TODAY, 9));
  const [mode, setMode] = useState<'all' | 'hours'>('all');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('13:00');
  const [title, setTitle] = useState('');
  const abbr = tzAbbr(faculty.timeZone, from);
  const upcoming = db.availabilityBlocks.filter((b) => b.facultyId === faculty.id && b.endDate >= DEMO_TODAY).sort((a, b) => a.startDate.localeCompare(b.startDate));

  const save = () => {
    if (to < from) return toast.show({ message: 'The end date is before the start date', tone: 'danger' });
    if (mode === 'hours' && end <= start) return toast.show({ message: 'End time must be after the start time', tone: 'danger' });
    const status: AvailabilityStatus = kind === 'tentative' ? 'tentative' : kind === 'available' ? 'available' : 'unavailable';
    const blockKind: AvailabilityBlock['kind'] = kind === 'tentative' || kind === 'available' ? 'availability' : kind;
    const fallback = PERIOD_OPTIONS.find((p) => p.value === kind)!.label;
    actions.saveAvailabilityBlock({ facultyId: faculty.id, status, kind: blockKind, startDate: from, endDate: to, allDay: mode === 'all', start: mode === 'hours' ? start : undefined, end: mode === 'hours' ? end : undefined, timeZone: faculty.timeZone, title: title.trim() || fallback });
    toast.show({ message: `${fallback} added`, detail: formatRange(from, to), icon: 'calendar-check' });
    onClose();
  };
  const remove = async (b: AvailabilityBlock) => {
    const { confirmed } = await dialog.confirm({ title: 'Remove this period?', message: `${b.title ?? BLOCK_KIND_LABEL[b.kind]} · ${formatRange(b.startDate, b.endDate)}`, confirmLabel: 'Remove', destructive: true, icon: 'trash-2' });
    if (!confirmed) return;
    actions.removeAvailabilityBlock(b.id);
    toast.show({ message: 'Period removed', detail: formatRange(b.startDate, b.endDate), tone: 'neutral' });
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Add a period" subtitle={`${faculty.honorific} ${faculty.name} · times in ${abbr}`} size="large" footer={editable ? <Button title="Save period" onPress={save} style={{ flex: 1 }} /> : undefined}>
      <View style={{ gap: 16 }}>
        {editable ? (
          <>
            <ChoiceGrid options={PERIOD_OPTIONS} value={kind} onChange={setKind} columns={2} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <DateField label="From" value={from} onChange={setFrom} minDate={DEMO_TODAY} style={{ flex: 1 }} />
              <DateField label="To" value={to} onChange={setTo} minDate={from} style={{ flex: 1 }} />
            </View>
            <SegmentedControl
              value={mode}
              onChange={setMode}
              options={[
                { value: 'all', label: 'All day' },
                { value: 'hours', label: 'Same hours each day' },
              ]}
            />
            {mode === 'hours' ? (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TimeField label="From" value={start} onChange={setStart} zoneLabel={abbr} style={{ flex: 1 }} />
                <TimeField label="To" value={end} onChange={setEnd} zoneLabel={abbr} style={{ flex: 1 }} />
              </View>
            ) : null}
            <TextField label="Title (optional)" value={title} onChangeText={setTitle} placeholder="e.g. Summer leave, Conference in Osaka" />
          </>
        ) : null}
        {upcoming.length ? (
          <View style={{ gap: 8 }}>
            <Text variant="label" tone="secondary">
              Upcoming periods
            </Text>
            <ListGroup>
              {upcoming.map((b) => (
                <ListRow
                  key={b.id}
                  leading={<AvailabilityBadge status={b.status} />}
                  title={b.title ?? BLOCK_KIND_LABEL[b.kind]}
                  subtitle={`${formatRange(b.startDate, b.endDate)}${b.allDay ? '' : ` · ${b.start}–${b.end}`} · ${BLOCK_KIND_LABEL[b.kind]}`}
                  trailing={editable ? <Icon name="trash-2" size={16} tone="tertiary" /> : undefined}
                  onPress={editable ? () => remove(b) : undefined}
                  accessibilityLabel={editable ? `Remove ${b.title ?? BLOCK_KIND_LABEL[b.kind]}` : undefined}
                />
              ))}
            </ListGroup>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}
