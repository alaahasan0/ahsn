import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Avatar, EmptyState, RestrictedState, Text, Timeline, useDialog, useToast } from '@/components';
import { BOOKING_LABEL, bookingView, conflictsForBooking } from '@/data/availability';
import { facultyName, getFaculty, getProgramme, personName } from '@/data/selectors';
import { useActions, useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { activityStamp, convertZone, formatDate, formatDateLong, formatRange } from '@/utils/dates';

import { ConfirmBookingSheet, ExtendHoldSheet, useBookingActions, useBookingPermissions } from '../../../features/availability/bookingUi';
import { BookingBadge, ConflictCard } from '../../../features/availability/visuals';
import { Cell, DataTable } from '../../DataTable';
import { DButton, DPage, Panel } from '../../ui';

/** Desktop booking record: details, reserved time in both zones, conflicts, notes, audit trail. */
export default function BookingDetailDesktop() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDB();
  const { colors } = useTheme();
  const actions = useActions();
  const dialog = useDialog();
  const toast = useToast();
  const perms = useBookingPermissions();
  const { release } = useBookingActions();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [extendOpen, setExtendOpen] = useState(false);
  const raw = db.facultyBookings.find((b) => b.id === id);
  const conflicts = useMemo(() => (raw ? conflictsForBooking(db, { id: raw.id, facultyId: raw.facultyId, programmeId: raw.programmeId, slots: raw.slots }) : []), [db, raw]);
  if (!perms.view) return <DPage title="Faculty booking"><RestrictedState module="Faculty availability" /></DPage>;
  if (!raw) return <DPage title="Faculty booking"><EmptyState icon="calendar-x" title="Booking not found" /></DPage>;
  const b = bookingView(raw);
  const f = getFaculty(db, b.facultyId)!;
  const p = getProgramme(db, b.programmeId)!;
  const history = db.bookingHistory.filter((h) => h.bookingId === b.id).sort((x, y) => y.at.localeCompare(x.at));
  const hold = b.status === 'tentative_hold';
  const active = hold || b.status === 'confirmed';

  const editNotes = async () => {
    const { confirmed, text } = await dialog.confirm({ title: 'Internal notes', message: 'Visible to Emeritus staff only — never shown to the faculty member.', confirmLabel: 'Save notes', icon: 'notebook-pen', input: { placeholder: b.notes ?? 'Add a note' } });
    if (!confirmed || text === undefined) return;
    actions.updateBookingNotes(b.id, text);
    toast.show({ message: 'Notes saved', icon: 'notebook-pen', tone: 'neutral' });
  };

  return (
    <DPage
      title={`${facultyName(f)} · ${p.shortName}`}
      eyebrow={`${BOOKING_LABEL[b.status]} · ${p.code}`}
      subtitle={`${b.role} · ${formatRange(b.startDate, b.endDate)} · ${b.days} day${b.days === 1 ? '' : 's'}`}
      actions={
        active ? (
          <>
            {perms.manage && hold ? <DButton label="Extend hold" icon="hourglass" onPress={() => setExtendOpen(true)} /> : null}
            {perms.manage ? <DButton label={hold ? 'Release hold' : 'Cancel booking'} icon="circle-x" variant="danger" onPress={() => release(raw)} /> : null}
            {perms.confirm && hold ? <DButton label="Confirm Faculty Booking" icon="badge-check" variant="success" onPress={() => setConfirmOpen(true)} /> : null}
          </>
        ) : undefined
      }>
      <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 16, minWidth: 0 }}>
          <Panel>
            <View style={{ flexDirection: 'row', gap: 24, flexWrap: 'wrap' }}>
              <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', minWidth: 260 }}>
                <Avatar name={f.name} hue={f.avatarHue} initials={f.initials} size={44} />
                <View>
                  <Text variant="headline">{facultyName(f)}</Text>
                  <Text variant="footnote" tone="secondary">
                    {f.location} · {f.timeZone}
                  </Text>
                  <DButton label="Calendar" icon="calendar-days" size="sm" variant="ghost" onPress={() => router.push(`/faculty/${f.id}/availability`)} />
                </View>
              </View>
              <View style={{ gap: 6, flex: 1, minWidth: 260 }}>
                <BookingBadge status={b.status} expired={b.expired} size="md" />
                <Text variant="footnote" tone="secondary">
                  Programme: <Text variant="footnote" weight="semibold">{p.name}</Text> · {p.status.commercial}
                </Text>
                {p.clientDecisionDue ? <Text variant="footnote" tone="secondary">Client decision expected {formatDate(p.clientDecisionDue)}</Text> : null}
                {hold ? <Text variant="footnote" tone={b.expired ? 'danger' : b.expiringSoon ? 'warning' : 'secondary'}>{b.holdExpiresOn ? `Hold expires ${formatDateLong(b.holdExpiresOn)}${b.expired ? ' — expired' : b.expiringSoon ? ` — in ${b.daysToExpiry} days` : ''}` : 'No hold expiry set'}</Text> : null}
                {b.confirmedAt ? <Text variant="footnote" tone="secondary">Confirmed {activityStamp(b.confirmedAt)} by {personName(db, b.confirmedBy)}</Text> : null}
                {b.releasedAt ? <Text variant="footnote" tone="secondary">{b.status === 'released' ? 'Released' : 'Cancelled'} {activityStamp(b.releasedAt)} · {b.releaseReason}</Text> : null}
                <Text variant="footnote" tone="tertiary">Created {activityStamp(b.createdAt)} by {personName(db, b.createdBy)}</Text>
                <DButton label="Open programme workspace" icon="layers" size="sm" variant="ghost" onPress={() => router.push(`/programme/${p.id}/faculty`)} />
              </View>
            </View>
          </Panel>
          <Panel title="Reserved time" subtitle="Programme time and the faculty member’s local time" padded={false}>
            <DataTable
              rows={b.slots}
              rowKey={(s) => s.id}
              minTableWidth={560}
              columns={[
                { key: 'date', header: 'Date', width: 150, render: (s) => <Cell title={formatDate(s.date, { weekday: true })} subtitle={s.label} />, sort: (s) => s.date },
                { key: 'prog', header: 'Programme time', flex: 1, render: (s) => <Text variant="footnote">{s.start}–{s.end} {convertZone(s.date, s.start, s.timeZone, s.timeZone).abbr}</Text> },
                {
                  key: 'local', header: `${f.name.split(' ')[0]}’s local time`, flex: 1, render: (s) => {
                    const a = convertZone(s.date, s.start, s.timeZone, f.timeZone);
                    const e = convertZone(s.date, s.end, s.timeZone, f.timeZone);
                    return <Text variant="footnote">{a.date !== s.date ? `${formatDate(a.date, { weekday: true, year: false })} ` : ''}{a.time}–{e.time} {a.abbr}</Text>;
                  },
                },
                { key: 'del', header: 'Delivery', width: 110, render: (s) => <Text variant="footnote" tone="secondary">{s.delivery === 'remote' ? 'Remote' : 'In person'}</Text> },
              ]}
            />
          </Panel>
          <Panel title="Internal notes" subtitle="Staff only" actions={perms.manage ? <DButton label="Edit" icon="pencil" size="sm" variant="ghost" onPress={editNotes} /> : undefined}>
            <Text variant="callout" tone={b.notes ? 'primary' : 'tertiary'}>
              {b.notes || 'No notes yet.'}
            </Text>
          </Panel>
        </View>
        <View style={{ width: 400, gap: 16 }}>
          <Panel title="Conflicts" subtitle="Availability, other holds, confirmed bookings, time zones">
            <View style={{ gap: 8 }}>
              {conflicts.length ? (
                conflicts.map((c) => <ConflictCard key={c.id} conflict={c} action={c.otherBookingId ? { label: 'Open the other booking', onPress: () => router.push(`/faculty-booking/${c.otherBookingId}`) } : undefined} />)
              ) : (
                <Text variant="callout" tone="success">No conflicts.</Text>
              )}
              {b.overrides.map((o) => (
                <Text key={o.at + o.kind} variant="caption" tone="tertiary">
                  Accepted {o.kind.replace('_', ' ')} conflict: “{o.reason}” — {personName(db, o.by)}, {activityStamp(o.at)}
                </Text>
              ))}
            </View>
          </Panel>
          <Panel title="History" subtitle="Every change is recorded">
            <Timeline dense steps={history.map((h, i) => ({ key: h.id, title: h.detail, meta: `${activityStamp(h.at)} · ${personName(db, h.actorId)}`, state: i === 0 ? 'current' : 'done', icon: h.action === 'confirmed' ? 'badge-check' : h.action === 'released' || h.action === 'cancelled' ? 'circle-x' : h.action === 'extended' ? 'hourglass' : h.action === 'conflict_override' ? 'triangle-alert' : 'history' }))} />
          </Panel>
          <View style={{ padding: 12, borderRadius: 10, backgroundColor: colors.surfaceAlt }}>
            <Text variant="caption" tone="secondary">
              Releasing or cancelling frees the reserved time only. What {f.name.split(' ')[0]} declared as available or unavailable is never changed by a booking.
            </Text>
          </View>
        </View>
      </View>
      <ConfirmBookingSheet bookingId={b.id} visible={confirmOpen} onClose={() => setConfirmOpen(false)} />
      <ExtendHoldSheet booking={raw} visible={extendOpen} onClose={() => setExtendOpen(false)} />
    </DPage>
  );
}
