import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Avatar, Button, Checkbox, DatePickerSheet, Icon, Sheet, Text, TextField, Touchable, useDialog, useToast } from '@/components';
import { allConflicts, bookingView, conflictsForBooking, type BookingView } from '@/data/availability';
import type { ConflictKind, ConflictOverride, FacultyBooking, ID } from '@/data/models';
import { facultyName, getFaculty, getProgramme } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useActions, useDB } from '@/data/store';
import { canFaculty } from '@/navigation/access';
import { useTheme } from '@/theme';
import { addDays, DEMO_NOW, DEMO_TODAY, formatDate, formatRange } from '@/utils/dates';

import { BookingBadge, ConflictBadge, ConflictCard } from './visuals';

/** Compact booking row for lists (staff). */
export function BookingRow({ b, show = 'faculty', onPress }: { b: BookingView; show?: 'faculty' | 'programme' | 'both'; onPress?: () => void }) {
  const db = useDB();
  const { colors } = useTheme();
  const f = getFaculty(db, b.facultyId);
  const p = getProgramme(db, b.programmeId);
  const conflicts = allConflicts(db).byBooking[b.id] ?? [];
  const title = show === 'programme' ? (p?.name ?? '') : facultyName(f);
  const subtitle = show === 'faculty' ? `${p?.shortName ?? ''} · ${b.role}` : show === 'both' ? `${facultyName(f)} · ${b.role}` : b.role;
  return (
    <Touchable onPress={onPress ?? (() => router.push(`/faculty-booking/${b.id}`))} feedback="highlight" pressedStyle={{ backgroundColor: colors.surfacePressed }} style={{ flexDirection: 'row', gap: 12, padding: 12, alignItems: 'center' }} accessibilityLabel={`${title}, ${subtitle}, ${formatRange(b.startDate, b.endDate)}`} hitSlop={0}>
      {show === 'programme' ? (
        <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: `hsl(${p?.accentHue ?? 220}, 60%, 92%)`, alignItems: 'center', justifyContent: 'center' }}>
          <Text variant="caption" weight="bold" color={`hsl(${p?.accentHue ?? 220}, 55%, 35%)`}>
            {p?.shortName.slice(0, 4)}
          </Text>
        </View>
      ) : (
        <Avatar name={f?.name ?? ''} hue={f?.avatarHue} initials={f?.initials} size={38} />
      )}
      <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {title}
        </Text>
        <Text variant="footnote" tone="secondary" numberOfLines={1}>
          {subtitle} · {formatRange(b.startDate, b.endDate)}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <BookingBadge status={b.status} expired={b.expired} />
          {conflicts.length ? <ConflictBadge conflicts={conflicts} /> : null}
          {b.status === 'tentative_hold' && b.holdExpiresOn && !b.expired ? (
            <Text variant="caption" tone={b.expiringSoon ? 'warning' : 'tertiary'} style={{ alignSelf: 'center' }}>
              {b.expiringSoon ? `Expires in ${b.daysToExpiry} day${b.daysToExpiry === 1 ? '' : 's'}` : `Held until ${formatDate(b.holdExpiresOn, { year: false })}`}
            </Text>
          ) : null}
        </View>
      </View>
      <Icon name="chevron-right" size={16} tone="tertiary" />
    </Touchable>
  );
}

// ─── Confirm: resolve conflicts explicitly, then confirm ─────────────────────

export function ConfirmBookingSheet({ bookingId, visible, onClose }: { bookingId: ID; visible: boolean; onClose: () => void }) {
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const b = db.facultyBookings.find((x) => x.id === bookingId);
  const conflicts = useMemo(() => (b ? conflictsForBooking(db, { id: b.id, facultyId: b.facultyId, programmeId: b.programmeId, slots: b.slots }) : []), [db, b]);
  const [reason, setReason] = useState('');
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [releaseOthers, setReleaseOthers] = useState<Record<string, boolean>>({});
  if (!b) return null;
  const f = getFaculty(db, b.facultyId);
  const p = getProgramme(db, b.programmeId);
  const blocking = conflicts.filter((c) => c.severity === 'blocking');
  const warnings = conflicts.filter((c) => c.severity === 'warning' && !b.overrides.some((o) => o.kind === c.kind));
  const infos = conflicts.filter((c) => c.severity === 'info');
  const holdOverlaps = warnings.filter((c) => c.kind === 'tentative_booking' && c.otherBookingId);
  const mustAccept = warnings.filter((c) => !(c.kind === 'tentative_booking' && releaseOthers[c.otherBookingId!]));
  const allAccepted = mustAccept.every((c) => accepted[c.id]);
  const needsReason = mustAccept.length > 0;
  const canConfirm = !blocking.length && allAccepted && (!needsReason || reason.trim().length >= 4);

  const confirm = () => {
    const kinds = [...new Set(mustAccept.map((c) => c.kind))] as ConflictKind[];
    const overrides: ConflictOverride[] = kinds.map((k) => ({ kind: k, reason: reason.trim(), by: '', at: DEMO_NOW }));
    for (const c of holdOverlaps) if (releaseOthers[c.otherBookingId!]) actions.releaseBooking(c.otherBookingId!, `Released so ${p?.shortName ?? 'this programme'} could be confirmed (confirmed bookings take precedence)`);
    actions.confirmBooking(b.id, overrides);
    toast.show({ message: 'Faculty booking confirmed', detail: `${facultyName(f)} · ${p?.shortName}`, icon: 'badge-check', tone: 'success' });
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Confirm faculty booking" subtitle={`${facultyName(f)} · ${p?.name}`} size="large" footer={<Button title="Confirm Faculty Booking" icon="badge-check" variant="success" disabled={!canConfirm} onPress={confirm} style={{ flex: 1 }} />}>
      <View style={{ gap: 14 }}>
        <Text variant="callout" tone="secondary">
          Use this when the client has confirmed the programme. The hold becomes a confirmed booking on the faculty calendar, the programme workspace and the faculty member’s assignments, and they are notified. The change is recorded in the booking history.
        </Text>
        {blocking.length ? (
          <View style={{ gap: 8 }}>
            {blocking.map((c) => (
              <ConflictCard key={c.id} conflict={c} action={c.otherBookingId ? { label: 'Open the other booking', onPress: () => { onClose(); router.push(`/faculty-booking/${c.otherBookingId}`); } } : undefined} />
            ))}
            <Text variant="footnote" tone="danger">
              A confirmed booking cannot overlap another confirmed booking. Change the dates or release the other booking first.
            </Text>
          </View>
        ) : null}
        {warnings.map((c) => (
          <View key={c.id} style={{ gap: 8 }}>
            <ConflictCard conflict={c} />
            {c.kind === 'tentative_booking' && c.otherBookingId ? (
              <CheckLine checked={!!releaseOthers[c.otherBookingId]} onChange={(v) => setReleaseOthers((s) => ({ ...s, [c.otherBookingId!]: v }))} label={`Release the other hold (${getProgramme(db, db.facultyBookings.find((x) => x.id === c.otherBookingId)?.programmeId)?.shortName ?? ''}) when confirming`} />
            ) : null}
            {!(c.kind === 'tentative_booking' && releaseOthers[c.otherBookingId!]) ? <CheckLine checked={!!accepted[c.id]} onChange={(v) => setAccepted((s) => ({ ...s, [c.id]: v }))} label="I’ve reviewed this and want to confirm anyway" /> : null}
          </View>
        ))}
        {needsReason ? <TextField label="Reason (recorded in the booking history)" value={reason} onChangeText={setReason} placeholder="e.g. Faculty confirmed by phone they can teach both" multiline /> : null}
        {infos.map((c) => (
          <ConflictCard key={c.id} conflict={c} compact />
        ))}
        {!conflicts.length ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Icon name="circle-check" size={18} tone="success" />
            <Text variant="callout">No conflicts with availability or other bookings.</Text>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

function CheckLine({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <Touchable onPress={() => onChange(!checked)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={label}>
      <Checkbox checked={checked} onChange={onChange} tone="accent" size={22} />
      <Text variant="callout" style={{ flex: 1 }}>
        {label}
      </Text>
    </Touchable>
  );
}

// ─── Extend / release ─────────────────────────────────────────────────────────

export function useBookingActions() {
  const actions = useActions();
  const dialog = useDialog();
  const toast = useToast();
  const db = useDB();
  return {
    release: async (b: FacultyBooking, mode: 'released' | 'cancelled' = 'released') => {
      const f = getFaculty(db, b.facultyId);
      const p = getProgramme(db, b.programmeId);
      const confirmedBooking = b.status === 'confirmed';
      const { confirmed, text } = await dialog.confirm({
        title: confirmedBooking ? 'Cancel this confirmed booking?' : mode === 'cancelled' ? 'Cancel this hold?' : 'Release this hold?',
        message: `${facultyName(f)} · ${p?.shortName}. The reserved time is freed. ${f?.honorific} ${f?.name.split(' ').slice(-1)[0]}’s declared availability is not changed — if they marked these dates unavailable, they stay unavailable.`,
        confirmLabel: confirmedBooking ? 'Cancel booking' : mode === 'cancelled' ? 'Cancel hold' : 'Release hold',
        destructive: true,
        icon: 'circle-x',
        input: { placeholder: 'Reason (shared with the faculty member)', required: true },
      });
      if (!confirmed) return false;
      actions.releaseBooking(b.id, text?.trim() || (confirmedBooking ? 'Programme change' : 'Client did not confirm'), confirmedBooking ? 'cancelled' : mode);
      toast.show({ message: confirmedBooking ? 'Booking cancelled' : 'Hold released', detail: `${facultyName(f)} · ${p?.shortName}`, icon: 'circle-x', tone: 'neutral' });
      return true;
    },
  };
}

export function ExtendHoldSheet({ booking, visible, onClose }: { booking: FacultyBooking; visible: boolean; onClose: () => void }) {
  const actions = useActions();
  const toast = useToast();
  const base = booking.holdExpiresOn && booking.holdExpiresOn > DEMO_TODAY ? booking.holdExpiresOn : DEMO_TODAY;
  return (
    <DatePickerSheet
      visible={visible}
      onClose={onClose}
      title="Hold until"
      value={addDays(base, 14)}
      minDate={addDays(DEMO_TODAY, 1)}
      onChange={(d) => {
        actions.extendHold(booking.id, d);
        toast.show({ message: 'Hold extended', detail: `Until ${formatDate(d)}`, icon: 'hourglass' });
      }}
    />
  );
}

/** Capability flags for the active staff role. */
export function useBookingPermissions() {
  const { role, mode } = useSession();
  const staff = mode === 'staff';
  return {
    view: staff && canFaculty(role, 'viewAvailability'),
    manage: staff && canFaculty(role, 'manageBookings'),
    confirm: staff && canFaculty(role, 'confirmBookings'),
    editAvailability: staff && canFaculty(role, 'editAvailability'),
  };
}

export function bookingViews(db: ReturnType<typeof useDB>, ids: ID[]) {
  return ids.map((id) => db.facultyBookings.find((b) => b.id === id)).filter((b): b is FacultyBooking => !!b).map((b) => bookingView(b));
}
