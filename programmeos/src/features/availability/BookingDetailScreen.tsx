import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { ActionSheet, Avatar, Button, Card, EmptyState, KeyValue, ListGroup, RestrictedState, Screen, Section, Text, Timeline, useDialog, useToast } from '@/components';
import { BOOKING_LABEL, bookingView, conflictsForBooking } from '@/data/availability';
import { facultyName, getFaculty, getProgramme, personName } from '@/data/selectors';
import { useActions, useDB } from '@/data/store';
import { activityStamp, convertZone, formatDate, formatDateLong, formatRange } from '@/utils/dates';

import { ConfirmBookingSheet, ExtendHoldSheet, useBookingActions, useBookingPermissions } from './bookingUi';
import { BookingBadge, ConflictCard } from './visuals';

/** One faculty booking: slots in both time zones, conflicts, internal notes, actions and audit trail. */
export default function BookingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const dialog = useDialog();
  const perms = useBookingPermissions();
  const { release } = useBookingActions();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [extendOpen, setExtendOpen] = useState(false);
  const [more, setMore] = useState(false);
  const raw = db.facultyBookings.find((b) => b.id === id);
  const conflicts = useMemo(() => (raw ? conflictsForBooking(db, { id: raw.id, facultyId: raw.facultyId, programmeId: raw.programmeId, slots: raw.slots }) : []), [db, raw]);

  if (!perms.view) return <Screen title="Faculty booking"><RestrictedState module="Faculty availability" /></Screen>;
  if (!raw) {
    return (
      <Screen title="Faculty booking">
        <EmptyState icon="calendar-x" title="Booking not found" message="It may have been removed." />
      </Screen>
    );
  }
  const b = bookingView(raw);
  const f = getFaculty(db, b.facultyId)!;
  const p = getProgramme(db, b.programmeId)!;
  const history = db.bookingHistory.filter((h) => h.bookingId === b.id).sort((x, y) => y.at.localeCompare(x.at));
  const active = b.status === 'tentative_hold' || b.status === 'confirmed';

  const editNotes = async () => {
    const { confirmed, text } = await dialog.confirm({ title: 'Internal notes', message: 'Visible to Emeritus staff only — never shown to the faculty member.', confirmLabel: 'Save', icon: 'notebook-pen', input: { placeholder: b.notes ?? 'Add a note' } });
    if (!confirmed || text === undefined) return;
    actions.updateBookingNotes(b.id, text);
    toast.show({ message: 'Notes saved', icon: 'notebook-pen', tone: 'neutral' });
  };

  const footer = active && (perms.manage || perms.confirm) ? (
    <>
      {b.status === 'tentative_hold' && perms.confirm ? <Button title="Confirm Faculty Booking" icon="badge-check" variant="success" onPress={() => setConfirmOpen(true)} style={{ flex: 1 }} /> : null}
      {perms.manage ? <Button title={b.status === 'tentative_hold' ? 'More' : 'Cancel booking'} icon={b.status === 'tentative_hold' ? 'ellipsis' : 'circle-x'} variant={b.status === 'tentative_hold' ? 'secondary' : 'destructiveTinted'} onPress={() => (b.status === 'tentative_hold' ? setMore(true) : release(raw))} style={{ flex: b.status === 'tentative_hold' && perms.confirm ? 0 : 1, minWidth: 110 }} /> : null}
    </>
  ) : undefined;

  return (
    <Screen title={BOOKING_LABEL[b.status]} eyebrow={`${p.code} · ${p.shortName}`} subtitle={`${facultyName(f)} · ${b.role}`} footer={footer}>
      <Card style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Avatar name={f.name} hue={f.avatarHue} initials={f.initials} size={44} />
          <View style={{ flex: 1 }}>
            <Text variant="headline">{facultyName(f)}</Text>
            <Text variant="footnote" tone="secondary">
              {f.location} · {f.timeZone.replace('_', ' ')}
            </Text>
          </View>
          <BookingBadge status={b.status} expired={b.expired} size="md" />
        </View>
        <View>
          <KeyValue icon="layers" label="Programme" value={p.name} onPress={() => router.push(`/programme/${p.id}`)} />
          <KeyValue icon="calendar-range" label="Dates" value={`${formatRange(b.startDate, b.endDate)} · ${b.days} day${b.days === 1 ? '' : 's'}`} />
          {p.clientDecisionDue ? <KeyValue icon="building-2" label="Client decision" value={`Expected ${formatDate(p.clientDecisionDue)} · ${p.status.commercial}`} /> : null}
          {b.status === 'tentative_hold' ? <KeyValue icon="hourglass" label="Hold expires" value={b.holdExpiresOn ? `${formatDateLong(b.holdExpiresOn)}${b.expired ? ' · expired' : b.expiringSoon ? ` · in ${b.daysToExpiry} days` : ''}` : 'No expiry set'} valueTone={b.expired ? 'danger' : b.expiringSoon ? 'warning' : undefined} /> : null}
          {b.status === 'confirmed' && b.confirmedAt ? <KeyValue icon="badge-check" label="Confirmed" value={`${activityStamp(b.confirmedAt)} by ${personName(db, b.confirmedBy)}`} /> : null}
          {(b.status === 'released' || b.status === 'cancelled') && b.releasedAt ? <KeyValue icon="circle-x" label={b.status === 'released' ? 'Released' : 'Cancelled'} value={`${activityStamp(b.releasedAt)} · ${b.releaseReason ?? ''}`} multiline /> : null}
          <KeyValue icon="user-round" label="Created" value={`${activityStamp(b.createdAt)} by ${personName(db, b.createdBy)}`} last />
        </View>
      </Card>

      <Section title="Conflicts" subtitle={conflicts.length ? 'Checked against declared availability, other bookings and time zones' : undefined}>
        {conflicts.length ? (
          <View style={{ gap: 8 }}>
            {conflicts.map((c) => (
              <ConflictCard key={c.id} conflict={c} action={c.otherBookingId ? { label: 'Open the other booking', onPress: () => router.push(`/faculty-booking/${c.otherBookingId}`) } : undefined} />
            ))}
            {b.overrides.map((o) => (
              <Text key={o.at + o.kind} variant="footnote" tone="tertiary">
                Accepted {o.kind.replace('_', ' ')} conflict · “{o.reason}” — {personName(db, o.by)}, {activityStamp(o.at)}
              </Text>
            ))}
          </View>
        ) : (
          <Card style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Text variant="callout" tone="success">✓</Text>
            <Text variant="callout" style={{ flex: 1 }}>
              No conflict with availability, other bookings or time zones.
            </Text>
          </Card>
        )}
      </Section>

      <Section title="Reserved time" subtitle={`Programme time (${p.timeZone.split('/')[1].replace('_', ' ')}) and ${f.name.split(' ').slice(-1)[0]}’s local time`}>
        <ListGroup>
          {b.slots.map((s) => {
            const a = convertZone(s.date, s.start, s.timeZone, f.timeZone);
            const e = convertZone(s.date, s.end, s.timeZone, f.timeZone);
            return (
              <View key={s.id} style={{ padding: 12, gap: 3 }}>
                <Text variant="bodyStrong">{formatDate(s.date, { weekday: true })}</Text>
                <Text variant="footnote" tone="secondary">
                  {s.start}–{s.end} {convertZone(s.date, s.start, s.timeZone, s.timeZone).abbr} programme · {a.date !== s.date ? `${formatDate(a.date, { weekday: true, year: false })} ` : ''}
                  {a.time}–{e.time} {a.abbr} for {f.name.split(' ')[0]}
                </Text>
                <Text variant="footnote" tone="tertiary">
                  {s.delivery === 'remote' ? 'Remote' : 'In person'}
                  {s.label ? ` · ${s.label}` : ''}
                </Text>
              </View>
            );
          })}
        </ListGroup>
      </Section>

      <Section title="Internal notes" action={perms.manage ? 'Edit' : undefined} onAction={editNotes}>
        <Card>
          <Text variant="callout" tone={b.notes ? 'primary' : 'tertiary'}>
            {b.notes || 'No notes. Notes are visible to Emeritus staff only.'}
          </Text>
        </Card>
      </Section>

      <Section title="History" subtitle="Every change to this booking is recorded">
        <Card>
          <Timeline dense steps={history.map((h, i) => ({ key: h.id, title: h.detail, meta: `${activityStamp(h.at)} · ${personName(db, h.actorId)}`, state: i === 0 ? 'current' : 'done', icon: h.action === 'confirmed' ? 'badge-check' : h.action === 'released' || h.action === 'cancelled' ? 'circle-x' : h.action === 'extended' ? 'hourglass' : h.action === 'conflict_override' ? 'triangle-alert' : 'history' }))} />
        </Card>
      </Section>
      <Button title="Open faculty calendar" variant="plain" icon="calendar-days" onPress={() => router.push(`/faculty/${f.id}/availability`)} style={{ marginTop: 12, alignSelf: 'center' }} />

      <ConfirmBookingSheet bookingId={b.id} visible={confirmOpen} onClose={() => setConfirmOpen(false)} />
      <ExtendHoldSheet booking={raw} visible={extendOpen} onClose={() => setExtendOpen(false)} />
      <ActionSheet
        visible={more}
        onClose={() => setMore(false)}
        title="Tentative hold"
        actions={[
          { label: 'Extend hold', icon: 'hourglass', detail: b.holdExpiresOn ? `Currently until ${formatDate(b.holdExpiresOn, { year: false })}` : undefined, onPress: () => setExtendOpen(true) },
          { label: 'Release hold', icon: 'circle-x', detail: 'Client did not confirm', destructive: true, onPress: () => release(raw) },
          { label: 'Cancel hold', icon: 'ban', detail: 'Programme cancelled', destructive: true, onPress: () => release(raw, 'cancelled') },
        ]}
      />
    </Screen>
  );
}
