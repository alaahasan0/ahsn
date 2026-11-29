import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, Text, Touchable, type IconName } from '@/components';
import { toneColors, type Tone } from '@/components/ui/StatusPill';
import { AVAILABILITY_SHORT, BOOKING_LABEL, CONFLICT_LABEL, type DaySegment, type DaySummary, type DaySummaryStatus } from '@/data/availability';
import type { BookingLifecycleStatus, ConflictKind, ConflictSeverity, SchedulingConflict } from '@/data/models';
import { useTheme } from '@/theme';
import { minutesOf, monthMatrix, parseDate, sameMonth, WEEKDAYS_MIN } from '@/utils/dates';

/**
 * Visual language for availability and bookings, shared by web and mobile.
 * Status is never colour alone: every state has an icon, a label and (for holds) a dashed
 * outline, so it reads in greyscale and for colour-blind users.
 */

export const AVAILABILITY_TONE: Record<DaySummaryStatus, Tone> = {
  available: 'success',
  partial: 'success',
  tentative: 'warning',
  unavailable: 'danger',
  undeclared: 'neutral',
};

export const AVAILABILITY_ICON: Record<DaySummaryStatus, IconName> = {
  available: 'circle-check',
  partial: 'circle-dot',
  tentative: 'circle-help',
  unavailable: 'ban',
  undeclared: 'circle-dashed',
};

export const BOOKING_TONE: Record<BookingLifecycleStatus, Tone> = { tentative_hold: 'violet', confirmed: 'accent', released: 'neutral', cancelled: 'neutral' };
export const BOOKING_ICON: Record<BookingLifecycleStatus, IconName> = { tentative_hold: 'hourglass', confirmed: 'badge-check', released: 'circle-x', cancelled: 'ban' };
export const CONFLICT_ICON: Record<ConflictKind, IconName> = { availability: 'calendar-x', tentative_booking: 'hourglass', confirmed_booking: 'lock', time_zone: 'globe' };
export const SEVERITY_TONE: Record<ConflictSeverity, Tone> = { blocking: 'danger', warning: 'warning', info: 'info' };

type BadgeProps = { label: string; tone: Tone; icon: IconName; dashed?: boolean; size?: 'sm' | 'md'; style?: StyleProp<ViewStyle>; strike?: boolean };

export function Badge({ label, tone, icon, dashed, size = 'sm', style, strike }: BadgeProps) {
  const { colors } = useTheme();
  const t = toneColors(tone, colors);
  return (
    <View
      accessibilityLabel={label}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: 5,
          backgroundColor: t.bg,
          borderRadius: 6,
          paddingHorizontal: size === 'sm' ? 7 : 9,
          paddingVertical: size === 'sm' ? 2 : 4,
          borderWidth: 1,
          borderColor: dashed ? t.solid : 'transparent',
          borderStyle: dashed ? 'dashed' : 'solid',
        },
        style,
      ]}>
      <Icon name={icon} size={size === 'sm' ? 12 : 14} color={t.fg} strokeWidth={2.2} />
      <Text variant={size === 'sm' ? 'caption' : 'label'} color={t.fg} numberOfLines={1} style={strike ? { textDecorationLine: 'line-through' } : undefined}>
        {label}
      </Text>
    </View>
  );
}

export function AvailabilityBadge({ status, label, size }: { status: DaySummaryStatus; label?: string; size?: 'sm' | 'md' }) {
  return <Badge label={label ?? AVAILABILITY_SHORT[status]} tone={AVAILABILITY_TONE[status]} icon={AVAILABILITY_ICON[status]} dashed={status === 'tentative' || status === 'undeclared'} size={size} />;
}

export function BookingBadge({ status, expired, size }: { status: BookingLifecycleStatus; expired?: boolean; size?: 'sm' | 'md' }) {
  if (expired) return <Badge label="Hold expired" tone="danger" icon="hourglass" dashed size={size} />;
  return <Badge label={BOOKING_LABEL[status]} tone={BOOKING_TONE[status]} icon={BOOKING_ICON[status]} dashed={status === 'tentative_hold'} size={size} strike={status === 'cancelled'} />;
}

export function ConflictBadge({ conflicts, size }: { conflicts: SchedulingConflict[]; size?: 'sm' | 'md' }) {
  if (!conflicts.length) return <Badge label={CONFLICT_LABEL.none} tone="neutral" icon="circle-check" size={size} />;
  const blocking = conflicts.find((c) => c.severity === 'blocking');
  const first = blocking ?? conflicts[0];
  return <Badge label={conflicts.length > 1 ? `${conflicts.length} conflicts` : CONFLICT_LABEL[first.kind]} tone={SEVERITY_TONE[first.severity]} icon={blocking ? 'triangle-alert' : CONFLICT_ICON[first.kind]} size={size} />;
}

/** Legend that shows icon + label for every state (never colour alone). */
export function AvailabilityLegend({ bookings = true, style }: { bookings?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, style]}>
      <AvailabilityBadge status="available" />
      <AvailabilityBadge status="tentative" />
      <AvailabilityBadge status="unavailable" />
      <AvailabilityBadge status="undeclared" />
      {bookings ? (
        <>
          <BookingBadge status="tentative_hold" />
          <BookingBadge status="confirmed" />
        </>
      ) : null}
    </View>
  );
}

/** One conflict with its explanation and suggested resolutions. */
export function ConflictCard({ conflict: c, action, compact }: { conflict: SchedulingConflict; action?: { label: string; onPress: () => void }; compact?: boolean }) {
  const { colors } = useTheme();
  const t = toneColors(SEVERITY_TONE[c.severity], colors);
  return (
    <View style={{ flexDirection: 'row', gap: 10, padding: compact ? 10 : 12, borderRadius: 12, backgroundColor: t.bg, borderLeftWidth: 3, borderLeftColor: t.solid }} accessibilityRole="alert">
      <Icon name={c.severity === 'blocking' ? 'triangle-alert' : CONFLICT_ICON[c.kind]} size={18} color={t.fg} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text variant="caption" color={t.fg} style={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>
          {CONFLICT_LABEL[c.kind]} · {c.severity === 'blocking' ? 'blocks this action' : c.severity === 'warning' ? 'needs a decision' : 'for information'}
        </Text>
        <Text variant="headline">{c.title}</Text>
        <Text variant="subhead" tone="secondary">
          {c.detail}
        </Text>
        {!compact && c.suggestions.length ? (
          <View style={{ marginTop: 4, gap: 2 }}>
            {c.suggestions.map((s) => (
              <Text key={s} variant="footnote" tone="secondary">
                → {s}
              </Text>
            ))}
          </View>
        ) : null}
        {action ? (
          <Touchable onPress={action.onPress} style={{ marginTop: 6, alignSelf: 'flex-start' }} accessibilityRole="button">
            <Text variant="label" color={t.fg}>
              {action.label} →
            </Text>
          </Touchable>
        ) : null}
      </View>
    </View>
  );
}

// ─── Day timeline bar (06:00–22:00 by default) ────────────────────────────────

export type BarOverlay = { start: number; end: number; status: BookingLifecycleStatus | 'session'; label?: string };

/**
 * Horizontal day bar: declared availability as tinted bands, bookings and sessions as
 * outlined blocks on top. Hours are in the faculty member's own zone.
 */
export function DayBar({ segments, overlays = [], from = 6 * 60, to = 22 * 60, height = 18, showHours = false }: { segments: DaySegment[]; overlays?: BarOverlay[]; from?: number; to?: number; height?: number; showHours?: boolean }) {
  const { colors } = useTheme();
  const span = to - from;
  const pct = (m: number) => `${(Math.max(0, Math.min(span, m - from)) / span) * 100}%` as const;
  const width = (a: number, b: number) => `${(Math.max(0, Math.min(to, b) - Math.max(from, a)) / span) * 100}%` as const;
  return (
    <View>
      <View style={{ height, borderRadius: 5, backgroundColor: colors.surfaceAlt, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed' }}>
        {segments.map((s, i) => {
          if (s.end <= from || s.start >= to) return null;
          const t = toneColors(AVAILABILITY_TONE[s.status], colors);
          return <View key={i} style={{ position: 'absolute', top: 0, bottom: 0, left: pct(s.start), width: width(s.start, s.end), backgroundColor: s.status === 'unavailable' ? t.bg : t.bg, borderLeftWidth: 0 }} />;
        })}
        {segments.map((s, i) => {
          if (s.end <= from || s.start >= to || s.status !== 'unavailable') return null;
          const t = toneColors('danger', colors);
          return <View key={`u${i}`} style={{ position: 'absolute', top: height / 2 - 1, height: 2, left: pct(s.start), width: width(s.start, s.end), backgroundColor: t.solid, opacity: 0.6 }} />;
        })}
        {overlays.map((o, i) => {
          if (o.end <= from || o.start >= to) return null;
          const tone = o.status === 'session' ? 'accent' : BOOKING_TONE[o.status as BookingLifecycleStatus];
          const t = toneColors(tone, colors);
          return (
            <View
              key={`o${i}`}
              style={{ position: 'absolute', top: 2, bottom: 2, left: pct(o.start), width: width(o.start, o.end), borderRadius: 4, borderWidth: 1.5, borderColor: t.solid, borderStyle: o.status === 'tentative_hold' ? 'dashed' : 'solid', backgroundColor: o.status === 'confirmed' || o.status === 'session' ? t.solid : t.bg }}
            />
          );
        })}
      </View>
      {showHours ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
          {[from, from + span / 4, from + span / 2, from + (3 * span) / 4, to].map((m) => (
            <Text key={m} variant="caption" tone="tertiary" style={{ fontSize: 9 }}>
              {String(Math.floor(m / 60)).padStart(2, '0')}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function minutesRange(start: string, end: string) {
  return { start: minutesOf(start), end: end === '00:00' ? 1440 : minutesOf(end) };
}

// ─── Month grid ───────────────────────────────────────────────────────────────

export type MonthCellInfo = { day: DaySummary; holds: number; confirmed: number; sessions: number; conflict?: boolean };

/**
 * Month grid with availability per day. Each cell shows the status icon (not just colour),
 * markers for holds (dashed violet), confirmed bookings (solid blue) and conflicts.
 */
export function AvailabilityMonthGrid({ month, info, selected, onSelect, today, cellHeight = 52, showLabels = false }: { month: string; info: (date: string) => MonthCellInfo; selected?: string; onSelect?: (d: string) => void; today?: string; cellHeight?: number; showLabels?: boolean }) {
  const { colors } = useTheme();
  const weeks = monthMatrix(month);
  const order = [1, 2, 3, 4, 5, 6, 0];
  return (
    <View accessibilityRole="grid">
      <View style={{ flexDirection: 'row', marginBottom: 4 }}>
        {order.map((d) => (
          <Text key={d} variant="caption" tone="tertiary" align="center" style={{ flex: 1 }}>
            {showLabels ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d] : WEEKDAYS_MIN[d]}
          </Text>
        ))}
      </View>
      {weeks.map((w) => (
        <View key={w[0]} style={{ flexDirection: 'row', gap: 3, marginBottom: 3 }}>
          {w.map((d) => {
            const inMonth = sameMonth(d, month);
            const i = info(d);
            const t = toneColors(AVAILABILITY_TONE[i.day.status], colors);
            const isSel = d === selected;
            const label = `${parseDate(d).day}, ${AVAILABILITY_SHORT[i.day.status]}${i.confirmed ? `, ${i.confirmed} confirmed` : ''}${i.holds ? `, ${i.holds} tentative hold` : ''}${i.conflict ? ', conflict' : ''}`;
            return (
              <Touchable
                key={d}
                onPress={onSelect ? () => onSelect(d) : undefined}
                feedback="opacity"
                accessibilityLabel={label}
                accessibilityState={{ selected: isSel }}
                style={{
                  flex: 1,
                  height: cellHeight,
                  borderRadius: 8,
                  padding: 4,
                  opacity: inMonth ? 1 : 0.35,
                  backgroundColor: i.day.status === 'undeclared' ? colors.surface : t.bg,
                  borderWidth: isSel ? 2 : 1,
                  borderColor: isSel ? colors.accent : i.day.status === 'undeclared' ? colors.border : 'transparent',
                  borderStyle: i.day.status === 'tentative' && !isSel ? 'dashed' : 'solid',
                }}
                hitSlop={0}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text variant="footnote" weight={d === today ? 'bold' : 'medium'} tone={d === today ? 'accent' : 'primary'} tabular>
                    {parseDate(d).day}
                  </Text>
                  <Icon name={AVAILABILITY_ICON[i.day.status]} size={11} color={i.day.status === 'undeclared' ? colors.textTertiary : t.fg} strokeWidth={2.2} />
                </View>
                {showLabels && i.day.status !== 'undeclared' ? (
                  <Text variant="caption" color={t.fg} numberOfLines={1} style={{ fontSize: 10 }}>
                    {i.day.status === 'unavailable' ? (i.day.note ?? 'Unavailable') : (i.day.availableLabel ?? i.day.tentativeLabel ?? '')}
                  </Text>
                ) : null}
                <View style={{ flex: 1 }} />
                <View style={{ flexDirection: 'row', gap: 2, alignItems: 'center' }}>
                  {i.confirmed ? <View style={{ height: 5, flex: 1, borderRadius: 3, backgroundColor: colors.accent }} /> : null}
                  {i.holds ? <View style={{ height: 5, flex: 1, borderRadius: 3, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.violet, backgroundColor: colors.violetSoft }} /> : null}
                  {i.sessions && !i.confirmed ? <View style={{ height: 5, flex: 1, borderRadius: 3, backgroundColor: colors.accent, opacity: 0.6 }} /> : null}
                  {i.conflict ? <Icon name="triangle-alert" size={10} color={colors.danger} strokeWidth={2.4} /> : null}
                </View>
              </Touchable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
