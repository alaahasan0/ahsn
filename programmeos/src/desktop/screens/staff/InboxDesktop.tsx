import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Card, Icon, StateView, Text, useToast, type IconName } from '@/components';
import type { Channel, CommunicationRef } from '@/data/models';
import { getProgramme } from '@/data/selectors';
import { useActions, useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { inboxStamp } from '@/utils/dates';
import { searchMatch } from '@/utils/format';

import { MessageScreen } from '../../../features/communications/CommsScreens';
import { CHANNEL_META, NotificationRow } from '../../../features/communications/InboxScreen';
import { ActivityFeed } from '../../../features/shared/Rows';
import { RecordPane } from '../../SplitView';
import { useLayoutMode } from '../../layout';
import { DButton, DPage, Hoverable, SearchInput, SelectMenu, useEscape } from '../../ui';

type Folder = 'all' | 'unread' | 'mentions' | 'open' | Channel | 'notifications' | 'activity';

/**
 * Three-pane inbox: folders, message list, reading pane. Messages are references to
 * conversations held in email / WhatsApp / internal tools (integrations are simulated).
 */
export default function InboxDesktop() {
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const { colors } = useTheme();
  const [folder, setFolder] = useState<Folder>('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  useEscape(!!sel, () => setSel(null));
  // Tablet widths: folders collapse into a menu and the reading pane replaces the list.
  const compact = useLayoutMode().tier === 'tablet';

  const comms = db.communications;
  const match = (c: CommunicationRef) => (folder === 'all' ? true : folder === 'unread' ? c.unread : folder === 'mentions' ? !!c.mentionsMe : folder === 'open' ? !c.resolved : c.channel === folder);
  const list = comms
    .filter(match)
    .filter((c) => searchMatch(q, c.subject, c.excerpt, c.counterpart.name, c.counterpart.org, getProgramme(db, c.programmeId)?.name))
    .sort((a, b) => b.date.localeCompare(a.date));
  const notes = db.notifications.filter((n) => n.audience === 'staff' && searchMatch(q, n.title, n.body)).sort((a, b) => b.date.localeCompare(a.date));
  const unreadNotes = db.notifications.filter((n) => n.audience === 'staff' && !n.read).length;

  const folders: {
    key: Folder;
    label: string;
    icon: IconName;
    count?: number;
    header?: string;
  }[] = [
    {
      key: 'all',
      label: 'All messages',
      icon: 'inbox',
      count: comms.filter((c) => c.unread).length,
      header: 'Messages',
    },
    {
      key: 'unread',
      label: 'Unread',
      icon: 'mail',
      count: comms.filter((c) => c.unread).length,
    },
    {
      key: 'mentions',
      label: 'Mentions',
      icon: 'at-sign',
      count: comms.filter((c) => c.mentionsMe).length,
    },
    {
      key: 'open',
      label: 'Open threads',
      icon: 'circle-dot',
      count: comms.filter((c) => !c.resolved).length,
    },
    ...(Object.keys(CHANNEL_META) as Channel[]).map((ch, i) => ({
      key: ch as Folder,
      label: CHANNEL_META[ch].label,
      icon: CHANNEL_META[ch].icon,
      count: comms.filter((c) => c.channel === ch).length,
      header: i === 0 ? 'Channels' : undefined,
    })),
    {
      key: 'notifications',
      label: 'Notifications',
      icon: 'bell',
      count: unreadNotes,
      header: 'Updates',
    },
    { key: 'activity', label: 'Activity', icon: 'history' },
  ];

  const rail = (
    <View
      style={{
        width: 220,
        borderRightWidth: 1,
        borderRightColor: colors.border,
      }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 2 }}>
        {folders.map((f) => (
          <View key={f.key}>
            {f.header ? (
              <Text
                variant="overline"
                tone="tertiary"
                style={{
                  paddingHorizontal: 10,
                  paddingTop: 12,
                  paddingBottom: 4,
                }}>
                {f.header}
              </Text>
            ) : null}
            <Hoverable
              onPress={() => {
                setFolder(f.key);
                setSel(null);
              }}
              selected={folder === f.key}
              accessibilityRole="tab"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 9,
                paddingHorizontal: 10,
                height: 34,
                borderRadius: 8,
                backgroundColor: folder === f.key ? colors.accentSoft : 'transparent',
              }}
              hoverStyle={folder === f.key ? undefined : { backgroundColor: colors.surfaceAlt }}>
              <Icon name={f.icon} size={16} tone={folder === f.key ? 'accent' : 'secondary'} />
              <Text variant="label" tone={folder === f.key ? 'accent' : 'primary'} weight={folder === f.key ? 'semibold' : 'medium'} style={{ flex: 1 }} numberOfLines={1}>
                {f.label}
              </Text>
              {f.count ? (
                <Text variant="caption" tone="tertiary" tabular>
                  {f.count}
                </Text>
              ) : null}
            </Hoverable>
          </View>
        ))}
        <Text variant="caption" tone="tertiary" style={{ padding: 10, marginTop: 8 }}>
          Email and WhatsApp threads are linked references. Sending from ProgrammeOS is simulated in this prototype.
        </Text>
      </ScrollView>
    </View>
  );

  const messageList = (
    <View
      style={{
        width: compact ? undefined : 400,
        flex: compact ? 1 : undefined,
        borderRightWidth: 1,
        borderRightColor: colors.border,
        backgroundColor: colors.surface,
      }}>
      <View
        style={{
          padding: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}>
        <SearchInput value={q} onChange={setQ} placeholder="Search messages" width={compact ? 300 : 374} />
      </View>
      <ScrollView style={{ flex: 1 }}>
        {list.map((c) => {
          const meta = CHANNEL_META[c.channel];
          const on = sel === c.id;
          return (
            <Hoverable
              key={c.id}
              onPress={() => setSel(c.id)}
              selected={on}
              accessibilityLabel={`${c.unread ? 'Unread. ' : ''}${c.counterpart.name}: ${c.subject}`}
              style={{
                flexDirection: 'row',
                gap: 10,
                paddingHorizontal: 14,
                paddingVertical: 12,
                borderBottomWidth: 1,
                borderBottomColor: colors.separator,
                backgroundColor: on ? colors.accentSoft : 'transparent',
                borderRadius: 0,
              }}
              hoverStyle={on ? undefined : { backgroundColor: colors.surfaceAlt }}>
              <View style={{ width: 8, paddingTop: 7 }}>
                {c.unread ? (
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: colors.accent,
                    }}
                  />
                ) : null}
              </View>
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: `hsla(${meta.hue}, 70%, 50%, 0.14)`,
                }}>
                <Icon name={meta.icon} size={15} color={`hsl(${meta.hue}, 60%, 42%)`} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Text variant="footnote" weight={c.unread ? 'semibold' : 'medium'} numberOfLines={1} style={{ flex: 1 }}>
                    {c.counterpart.name}
                    {c.counterpart.org ? (
                      <Text variant="footnote" tone="tertiary">
                        {' '}
                        · {c.counterpart.org}
                      </Text>
                    ) : null}
                  </Text>
                  <Text variant="caption" tone="tertiary">
                    {inboxStamp(c.date)}
                  </Text>
                </View>
                <Text variant="footnote" weight={c.unread ? 'semibold' : 'regular'} numberOfLines={1}>
                  {c.subject}
                </Text>
                <Text variant="caption" tone="secondary" numberOfLines={2}>
                  {c.excerpt}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                  {c.programmeId ? (
                    <Text variant="caption" tone="tertiary">
                      {getProgramme(db, c.programmeId)?.shortName}
                    </Text>
                  ) : null}
                  {c.mentionsMe ? (
                    <Text variant="caption" tone="accent">
                      @ you
                    </Text>
                  ) : null}
                  {!c.resolved ? (
                    <Text variant="caption" tone="warning">
                      Open
                    </Text>
                  ) : null}
                </View>
              </View>
            </Hoverable>
          );
        })}
        {!list.length ? <StateView icon="inbox" title="Nothing here" message="No messages match this folder or search." /> : null}
      </ScrollView>
    </View>
  );

  const reading = sel ? (
    <View style={{ flex: 1, minWidth: 0 }}>
      <RecordPane key={sel} id={sel} onClose={() => setSel(null)}>
        <MessageScreen />
      </RecordPane>
    </View>
  ) : (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 40,
      }}>
      <StateView icon="mail-open" title="Select a message" message="Pick a conversation to read it, add internal notes, link it to a programme or turn it into a task." />
    </View>
  );

  const updates =
    folder === 'notifications' ? (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24, gap: 12, maxWidth: 860 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text variant="title3">Notifications</Text>
            <Text variant="footnote" tone="secondary">
              {unreadNotes} unread · generated locally on this device
            </Text>
          </View>
          <SearchInput value={q} onChange={setQ} placeholder="Search notifications" />
          <DButton
            label="Mark all read"
            icon="check-check"
            disabled={!unreadNotes}
            onPress={() => {
              actions.markAllNotificationsRead('staff');
              toast.show({
                message: 'All notifications marked as read',
                tone: 'neutral',
                icon: 'check',
              });
            }}
          />
        </View>
        <Card padding="none" style={{ overflow: 'hidden' }}>
          {notes.map((n) => (
            <NotificationRow key={n.id} n={n} />
          ))}
        </Card>
      </ScrollView>
    ) : (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24, gap: 12, maxWidth: 860 }}>
        <Text variant="title3">Activity</Text>
        <Text variant="footnote" tone="secondary">
          Changes across all programmes, newest first.
        </Text>
        <Card padding="lg">
          <ActivityFeed items={db.activity} showProgramme limit={60} />
        </Card>
        <DButton label="Open programmes" icon="layers" variant="ghost" onPress={() => router.push('/programmes' as Href)} />
      </ScrollView>
    );

  return (
    <DPage
      title="Inbox"
      subtitle="Client, faculty and supplier conversations, notifications and activity in one place"
      scroll={false}
      below={
        compact ? (
          <View style={{ paddingBottom: 10 }}>
            <SelectMenu<Folder>
              label="Folder"
              value={folder}
              onChange={(v) => {
                setFolder(v);
                setSel(null);
              }}
              width={300}
              options={folders.map((f) => ({ value: f.key, label: f.label, detail: f.count ? String(f.count) : undefined }))}
            />
          </View>
        ) : undefined
      }>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          borderTopWidth: 1,
          borderTopColor: colors.border,
          minHeight: 0,
        }}>
        {compact ? null : rail}
        {folder === 'notifications' || folder === 'activity' ? (
          updates
        ) : (
          <>
            {compact && sel ? null : messageList}
            {compact && !sel ? null : reading}
          </>
        )}
      </View>
    </DPage>
  );
}
