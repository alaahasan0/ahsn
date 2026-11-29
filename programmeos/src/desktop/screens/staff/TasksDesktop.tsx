import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar, StatusPill, Text, useToast } from '@/components';
import type { Task, TaskStatus } from '@/data/models';
import { getProgramme, getStaff, isOverdue } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useActions, useDB } from '@/data/store';
import { useTheme } from '@/theme';
import { DEMO_TODAY, diffDays, dueLabel } from '@/utils/dates';
import { searchMatch } from '@/utils/format';

import { PriorityFlag } from '../../../features/shared/Rows';
import TaskDetailScreen from '../../../features/tasks/TaskDetailScreen';
import { CATEGORIES, PRIORITIES, STATUSES } from '../../../features/tasks/taskFilters';
import { Cell, DataTable, type BulkAction } from '../../DataTable';
import { useGlobalFilters } from '../../layout';
import { RecordPane, SplitView } from '../../SplitView';
import { DButton, DPage, DTabs, Hoverable, MenuButton, SearchInput, SelectMenu, Toolbar } from '../../ui';

type Who = 'mine' | 'team' | 'all';
type View_ = 'table' | 'board';
type Due = 'any' | 'overdue' | 'today' | 'week';

const RANK = { Urgent: 0, High: 1, Medium: 2, Low: 3 } as const;

/** Tasks: table or board, filters, bulk status changes and a detail pane. */
export default function TasksDesktop() {
  const db = useDB();
  const actions = useActions();
  const toast = useToast();
  const { userId } = useSession();
  const { scope } = useGlobalFilters();
  const [who, setWho] = useState<Who>('mine');
  const [view, setView] = useState<View_>('table');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'open' | TaskStatus | 'any'>('open');
  const [priority, setPriority] = useState('any');
  const [category, setCategory] = useState('any');
  const [programme, setProgramme] = useState('any');
  const [owner, setOwner] = useState('any');
  const [due, setDue] = useState<Due>('any');
  const [sel, setSel] = useState<string | null>(null);

  const inScope = (t: Task) => {
    const p = getProgramme(db, t.programmeId);
    if (scope === 'mine') return p?.managerId === userId || p?.coordinatorId === userId || t.ownerId === userId;
    if (scope === 'upcoming') return !!p && p.startDate > DEMO_TODAY;
    return true;
  };
  const base = db.tasks.filter(inScope).filter((t) => (who === 'mine' ? t.ownerId === userId : who === 'team' ? t.ownerId !== userId : true));
  const rows = base
    .filter((t) => (status === 'any' ? true : status === 'open' ? t.status !== 'Done' : t.status === status))
    .filter((t) => priority === 'any' || t.priority === priority)
    .filter((t) => category === 'any' || t.category === category)
    .filter((t) => programme === 'any' || t.programmeId === programme)
    .filter((t) => owner === 'any' || t.ownerId === owner)
    .filter((t) => (due === 'overdue' ? isOverdue(t) : due === 'today' ? t.dueDate === DEMO_TODAY : due === 'week' ? diffDays(t.dueDate, DEMO_TODAY) <= 7 && t.status !== 'Done' : true))
    .filter((t) => searchMatch(q, t.title, t.description, getProgramme(db, t.programmeId)?.shortName, getStaff(db, t.ownerId)?.name));
  const openCount = (w: Who) => db.tasks.filter(inScope).filter((t) => t.status !== 'Done' && (w === 'mine' ? t.ownerId === userId : w === 'team' ? t.ownerId !== userId : true)).length;

  const setMany = (list: Task[], s: TaskStatus) => {
    list.forEach((t) => actions.setTaskStatus(t.id, s));
    toast.show({ message: `${list.length} task${list.length === 1 ? '' : 's'} moved to ${s}`, icon: s === 'Done' ? 'circle-check-big' : 'square-check-big', tone: s === 'Done' ? 'success' : 'neutral' });
  };
  const bulk: BulkAction<Task>[] = [
    { label: 'Mark done', icon: 'circle-check-big', variant: 'primary', onPress: (l) => setMany(l, 'Done') },
    { label: 'In progress', icon: 'loader', onPress: (l) => setMany(l, 'In Progress') },
    { label: 'Blocked', icon: 'octagon-alert', onPress: (l) => setMany(l, 'Blocked') },
  ];
  const owners = [...new Set(db.tasks.map((t) => t.ownerId))].map((id) => ({ value: id, label: getStaff(db, id)?.name ?? id }));

  const table = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 28, paddingTop: 16, paddingBottom: 40 }}>
      <DataTable
        rows={rows}
        rowKey={(t) => t.id}
        selectable
        bulkActions={bulk}
        selectedKey={sel ?? undefined}
        onRowPress={(t) => setSel(t.id)}
        initialSort={{ key: 'due', dir: 'asc' }}
        rowTone={(t) => (isOverdue(t) ? 'danger' : undefined)}
        minTableWidth={sel ? 760 : 980}
        empty={<Text tone="secondary">No tasks match these filters.</Text>}
        columns={[
          { key: 'title', header: 'Task', flex: 2.2, minWidth: 240, sort: (t) => t.title, render: (t) => <Cell title={t.title} subtitle={t.description} /> },
          { key: 'programme', header: 'Programme', width: 104, sort: (t) => getProgramme(db, t.programmeId)?.shortName ?? '', render: (t) => <Text variant="footnote">{getProgramme(db, t.programmeId)?.shortName}</Text> },
          {
            key: 'owner',
            header: 'Owner',
            width: 150,
            sort: (t) => getStaff(db, t.ownerId)?.name ?? '',
            render: (t) => {
              const o = getStaff(db, t.ownerId);
              return (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Avatar name={o?.name ?? ''} hue={o?.avatarHue} size={22} />
                  <Text variant="footnote" numberOfLines={1} style={{ flex: 1 }}>
                    {o?.name}
                  </Text>
                </View>
              );
            },
          },
          { key: 'due', header: 'Due', width: 112, sort: (t) => t.dueDate, render: (t) => (t.status === 'Done' ? <Text variant="footnote" tone="tertiary">Done</Text> : <Text variant="footnote" tone={dueLabel(t.dueDate).tone === 'neutral' ? 'secondary' : dueLabel(t.dueDate).tone}>{dueLabel(t.dueDate).text}</Text>) },
          {
            key: 'priority',
            header: 'Priority',
            width: 100,
            sort: (t) => RANK[t.priority],
            render: (t) => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <PriorityFlag priority={t.priority} />
                <Text variant="footnote">{t.priority}</Text>
              </View>
            ),
          },
          { key: 'status', header: 'Status', width: 116, sort: (t) => STATUSES.indexOf(t.status), render: (t) => <StatusPill label={t.status} /> },
          ...(sel ? [] : [{ key: 'category', header: 'Category', width: 104, sort: (t: Task) => t.category, render: (t: Task) => <Text variant="footnote" tone="secondary">{t.category}</Text> }]),
        ]}
      />
    </ScrollView>
  );

  return (
    <DPage
      title="Tasks"
      subtitle="Operational tasks across every programme"
      scroll={false}
      actions={
        <>
          <SelectMenu<View_> value={view} onChange={setView} icon={view === 'table' ? 'table' : 'columns-3'} options={[{ value: 'table', label: 'Table' }, { value: 'board', label: 'Board' }]} label="View" width={160} />
          <DButton label="New task" icon="plus" variant="primary" onPress={() => router.push('/task/new')} />
        </>
      }
      below={
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <DTabs
            value={who}
            onChange={setWho}
            tabs={[
              { value: 'mine', label: 'My tasks', count: openCount('mine') },
              { value: 'team', label: 'Team', count: openCount('team') },
              { value: 'all', label: 'All', count: openCount('all') },
            ]}
          />
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search tasks" />
            <SelectMenu label="Status" value={status} onChange={(v) => setStatus(v as typeof status)} options={[{ value: 'open', label: 'Open' }, { value: 'any', label: 'Any' }, ...STATUSES.map((s) => ({ value: s, label: s }))]} width={180} />
            <SelectMenu label="Due" value={due} onChange={setDue} options={[{ value: 'any', label: 'Any time' }, { value: 'overdue', label: 'Overdue' }, { value: 'today', label: 'Today' }, { value: 'week', label: 'Next 7 days' }]} width={180} />
            <SelectMenu label="Priority" value={priority} onChange={setPriority} options={[{ value: 'any', label: 'Any' }, ...PRIORITIES.map((p) => ({ value: p, label: p }))]} width={170} />
            <SelectMenu label="Category" value={category} onChange={setCategory} options={[{ value: 'any', label: 'Any' }, ...CATEGORIES.map((c) => ({ value: c, label: c }))]} width={190} />
            <SelectMenu label="Programme" value={programme} onChange={setProgramme} width={300} options={[{ value: 'any', label: 'Any' }, ...db.programmes.filter((p) => !p.archived).map((p) => ({ value: p.id, label: p.name }))]} />
            {who !== 'mine' ? <SelectMenu label="Owner" value={owner} onChange={setOwner} width={220} options={[{ value: 'any', label: 'Anyone' }, ...owners]} /> : null}
          </Toolbar>
        </View>
      }>
      <SplitView
        onCloseDetail={() => setSel(null)}
        list={view === 'table' ? table : <Board tasks={rows} selected={sel} onSelect={setSel} />}
        detail={
          sel ? (
            <RecordPane key={sel} id={sel} onClose={() => setSel(null)} onSelect={setSel}>
              <TaskDetailScreen />
            </RecordPane>
          ) : undefined
        }
      />
    </DPage>
  );
}

/** Kanban board by status; each card has a "Move to" menu for keyboard and mouse users. */
function Board({ tasks, selected, onSelect }: { tasks: Task[]; selected: string | null; onSelect: (id: string) => void }) {
  const db = useDB();
  const actions = useActions();
  const { colors } = useTheme();
  return (
    <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={{ padding: 28, paddingTop: 16, gap: 12, alignItems: 'flex-start' }}>
      {STATUSES.map((s) => {
        const list = tasks.filter((t) => t.status === s).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        return (
          <View key={s} style={{ width: 280, backgroundColor: colors.surfaceAlt, borderRadius: 12, padding: 10, gap: 8, maxHeight: '100%' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingVertical: 2 }}>
              <StatusPill label={s} />
              <Text variant="footnote" tone="tertiary" tabular>
                {list.length}
              </Text>
            </View>
            <ScrollView style={{ maxHeight: 620 }} contentContainerStyle={{ gap: 8 }}>
              {list.map((t) => {
                const o = getStaff(db, t.ownerId);
                const d = dueLabel(t.dueDate);
                return (
                  <Hoverable key={t.id} onPress={() => onSelect(t.id)} selected={selected === t.id} accessibilityLabel={t.title} style={{ backgroundColor: colors.surface, borderRadius: 10, borderWidth: 1, borderColor: selected === t.id ? colors.accent : colors.border, padding: 12, gap: 8 }} hoverStyle={{ borderColor: colors.borderStrong }}>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <PriorityFlag priority={t.priority} />
                      <Text variant="footnote" weight="semibold" numberOfLines={3} style={{ flex: 1 }}>
                        {t.title}
                      </Text>
                      <MenuButton accessibilityLabel={`Move ${t.title}`} width={200} items={STATUSES.filter((x) => x !== s).map((x) => ({ label: `Move to ${x}`, onPress: () => actions.setTaskStatus(t.id, x) }))} />
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text variant="caption" tone="secondary" style={{ flex: 1 }} numberOfLines={1}>
                        {getProgramme(db, t.programmeId)?.shortName} · {t.category}
                      </Text>
                      {t.status !== 'Done' ? (
                        <Text variant="caption" tone={d.tone === 'neutral' ? 'tertiary' : d.tone}>
                          {d.text}
                        </Text>
                      ) : null}
                      <Avatar name={o?.name ?? ''} hue={o?.avatarHue} size={20} />
                    </View>
                  </Hoverable>
                );
              })}
              {!list.length ? (
                <Text variant="caption" tone="tertiary" style={{ padding: 8 }}>
                  Nothing here
                </Text>
              ) : null}
            </ScrollView>
          </View>
        );
      })}
    </ScrollView>
  );
}
