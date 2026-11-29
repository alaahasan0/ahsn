import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Avatar, Card, Icon, RestrictedState, Screen, SegmentedControl, Text } from '@/components';
import { allConflicts, facultyWorkload, type Workload } from '@/data/availability';
import type { Faculty } from '@/data/models';
import { facultyName } from '@/data/selectors';
import { useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { addDays, DEMO_TODAY, formatDate, formatRange } from '@/utils/dates';

import { useBookingPermissions } from './bookingUi';

type Range = '90' | '180' | '365';

/**
 * Faculty workload: confirmed and tentative commitments, declared availability and conflicts.
 * Counts only — it makes no judgement about the person or the quality of their teaching.
 */
export default function WorkloadScreen() {
  const db = useDB();
  const perms = useBookingPermissions();
  const [range, setRange] = useState<Range>('180');
  const to = addDays(DEMO_TODAY, Number(range) - 1);
  const conflicts = useMemo(() => allConflicts(db), [db]);
  const rows = useMemo(() => db.faculty.map((f) => ({ f, w: facultyWorkload(db, f, DEMO_TODAY, to, conflicts) })).sort((a, b) => b.w.confirmedDays + b.w.tentativeDays - (a.w.confirmedDays + a.w.tentativeDays)), [db, to, conflicts]);
  if (!perms.view) {
    return (
      <Screen title="Faculty workload">
        <RestrictedState module="Faculty availability" />
      </Screen>
    );
  }
  const totals = rows.reduce((s, r) => ({ c: s.c + r.w.confirmedDays, t: s.t + r.w.tentativeDays, x: s.x + r.w.conflicts.length }), { c: 0, t: 0, x: 0 });
  return (
    <Screen
      title="Faculty workload"
      subtitle={`${formatRange(DEMO_TODAY, to)} · teaching days committed and held`}
      headerBelow={
        <SegmentedControl<Range>
          value={range}
          onChange={setRange}
          options={[
            { value: '90', label: '3 months' },
            { value: '180', label: '6 months' },
            { value: '365', label: '12 months' },
          ]}
        />
      }>
      <Card style={{ flexDirection: 'row', marginBottom: 12 }}>
        {[
          { label: 'Confirmed days', value: totals.c, tone: 'accent' as const },
          { label: 'Tentative days', value: totals.t, tone: 'violet' as const },
          { label: 'Conflicts', value: totals.x, tone: totals.x ? ('danger' as const) : ('primary' as const) },
        ].map((s) => (
          <View key={s.label} style={{ flex: 1, alignItems: 'center' }}>
            <Text variant="metric" tone={s.tone}>
              {s.value}
            </Text>
            <Text variant="caption" tone="tertiary">
              {s.label}
            </Text>
          </View>
        ))}
      </Card>
      <View style={{ gap: 10 }}>
        {rows.map(({ f, w }) => (
          <WorkloadCard key={f.id} f={f} w={w} />
        ))}
      </View>
    </Screen>
  );
}

export function WorkloadBars({ w, height = 46 }: { w: Workload; height?: number }) {
  const { colors } = useTheme();
  const max = Math.max(4, ...w.months.map((m) => m.confirmed + m.tentative));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: height + 14 }}>
      {w.months.map((m) => (
        <View key={m.key} style={{ flex: 1, alignItems: 'center', gap: 2 }} accessibilityLabel={`${m.label}: ${m.confirmed} confirmed, ${m.tentative} tentative days`}>
          <View style={{ width: '100%', height, justifyContent: 'flex-end', borderRadius: 4, backgroundColor: colors.surfaceAlt, overflow: 'hidden' }}>
            {m.tentative ? <View style={{ height: (m.tentative / max) * height, backgroundColor: colors.violetSoft, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.violet }} /> : null}
            {m.confirmed ? <View style={{ height: (m.confirmed / max) * height, backgroundColor: colors.accent }} /> : null}
          </View>
          <Text variant="caption" tone="tertiary" style={{ fontSize: 9 }}>
            {m.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

function WorkloadCard({ f, w }: { f: Faculty; w: Workload }) {
  const db = useDB();
  const next = w.upcoming[0];
  const nextProgramme = next ? db.programmes.find((p) => p.id === next.programmeId) : undefined;
  return (
    <Card onPress={() => router.push(`/faculty/${f.id}/availability`)} style={{ gap: 10 }} accessibilityLabel={`${facultyName(f)}: ${w.confirmedDays} confirmed days, ${w.tentativeDays} tentative days`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Avatar name={f.name} hue={f.avatarHue} initials={f.initials} size={36} />
        <View style={{ flex: 1 }}>
          <Text variant="headline" numberOfLines={1}>
            {facultyName(f)}
          </Text>
          <Text variant="footnote" tone="secondary">
            {w.confirmedProgrammes} confirmed programme{w.confirmedProgrammes === 1 ? '' : 's'} · {w.tentativeProgrammes} tentative
          </Text>
        </View>
        {w.conflicts.length ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Icon name="triangle-alert" size={14} tone="danger" />
            <Text variant="caption" tone="danger">
              {w.conflicts.length}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Text variant="footnote">
          <Text variant="footnote" weight="semibold" tone="accent">
            {w.confirmedDays}
          </Text>{' '}
          confirmed days
        </Text>
        <Text variant="footnote">
          <Text variant="footnote" weight="semibold" tone="violet">
            {w.tentativeDays}
          </Text>{' '}
          tentative
        </Text>
        <Text variant="footnote" tone="secondary">
          {w.availableDays} available · {w.unavailableDays} unavailable
        </Text>
      </View>
      <WorkloadBars w={w} />
      {next ? (
        <Text variant="footnote" tone="tertiary">
          Next: {nextProgramme?.shortName} · {formatDate(next.startDate, { weekday: true, year: false })} ({next.status === 'confirmed' ? 'confirmed' : 'tentative'})
        </Text>
      ) : (
        <Text variant="footnote" tone="tertiary">
          Nothing booked in this period.
        </Text>
      )}
    </Card>
  );
}
