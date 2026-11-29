import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Icon, Text } from '@/components';
import { notificationsFor } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useActions, useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { timeAgo } from '@/utils/dates';

import { NOTIFICATION_ICON } from '../features/shared/helpers';
import { DButton, DTabs, Hoverable, SidePanel } from './ui';

/** Notifications centre for the active experience (simulated, local). */
export function NotificationsPanel({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const db = useDB();
  const actions = useActions();
  const { mode, userId } = useSession();
  const { colors } = useTheme();
  const [tab, setTab] = useState<'all' | 'unread' | 'faculty'>('all');
  const all = notificationsFor(db, mode, mode === 'staff' ? undefined : userId).sort((a, b) => b.date.localeCompare(a.date));
  const list = all.filter((n) => (tab === 'unread' ? !n.read : tab === 'faculty' ? n.category === 'Faculty' : true));
  const unread = all.filter((n) => !n.read).length;
  return (
    <SidePanel
      visible={visible}
      onClose={onClose}
      title="Notifications"
      subtitle={`${unread} unread · simulated locally`}
      width={440}
      headerRight={unread ? <DButton label="Mark all read" size="sm" variant="ghost" onPress={() => actions.markAllNotificationsRead(mode)} /> : undefined}>
      <DTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'all', label: 'All', count: all.length },
          { value: 'unread', label: 'Unread', count: unread },
          { value: 'faculty', label: mode === 'staff' ? 'Faculty & bookings' : 'Availability', count: all.filter((n) => n.category === 'Faculty').length },
        ]}
      />
      <View style={{ gap: 2, marginHorizontal: -8 }}>
        {list.map((n) => (
          <Hoverable
            key={n.id}
            onPress={() => {
              actions.markNotificationRead(n.id);
              if (n.route) {
                onClose();
                router.navigate(n.route as Href);
              }
            }}
            style={{ flexDirection: 'row', gap: 12, padding: 10, borderRadius: 10, backgroundColor: n.read ? undefined : colors.accentSoft }}
            accessibilityLabel={`${n.read ? '' : 'Unread: '}${n.title}`}>
            <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={NOTIFICATION_ICON[n.category]?.icon ?? 'bell'} size={16} tone="secondary" />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label" weight={n.read ? 'medium' : 'semibold'}>
                {n.title}
              </Text>
              <Text variant="footnote" tone="secondary">
                {n.body}
              </Text>
              <Text variant="caption" tone="tertiary">
                {timeAgo(n.date)}
                {n.actorName ? ` · ${n.actorName}` : ''}
              </Text>
            </View>
            {!n.read ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent, marginTop: 6 }} /> : null}
          </Hoverable>
        ))}
        {!list.length ? (
          <Text tone="secondary" align="center" style={{ padding: 24 }}>
            You’re all caught up.
          </Text>
        ) : null}
      </View>
    </SidePanel>
  );
}
