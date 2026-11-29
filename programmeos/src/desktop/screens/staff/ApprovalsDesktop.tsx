import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { StatusPill, Text, useDialog, useToast } from '@/components';
import type { Approval } from '@/data/models';
import { getProgramme, personName } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useActions, useDB } from '@/data/store';
import { dueLabel, formatDate } from '@/utils/dates';
import { money, searchMatch } from '@/utils/format';

import ApprovalDetailScreen from '../../../features/approvals/ApprovalDetailScreen';
import { Cell, DataTable, type BulkAction } from '../../DataTable';
import { useGlobalFilters } from '../../layout';
import { RecordPane, SplitView } from '../../SplitView';
import { DPage, DTabs, SearchInput, SelectMenu, Toolbar } from '../../ui';

type Tab = 'mine' | 'pending' | 'decided' | 'all';

/** Approvals queue with a decision pane; bulk approval is limited to items waiting on you. */
export default function ApprovalsDesktop() {
  const db = useDB();
  const actions = useActions();
  const dialog = useDialog();
  const toast = useToast();
  const { userId } = useSession();
  const { scope } = useGlobalFilters();
  const [tab, setTab] = useState<Tab>('mine');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('any');
  const [sel, setSel] = useState<string | null>(null);

  const scoped = db.approvals.filter((a) => scope !== 'mine' || getProgramme(db, a.programmeId)?.managerId === userId || a.approverIds.includes(userId) || a.requestedBy === userId);
  const inTab = (a: Approval, t: Tab) => (t === 'mine' ? a.status === 'Pending' && a.approverIds.includes(userId) : t === 'pending' ? a.status === 'Pending' : t === 'decided' ? a.status !== 'Pending' : true);
  const rows = scoped
    .filter((a) => inTab(a, tab))
    .filter((a) => kind === 'any' || a.kind === kind)
    .filter((a) => searchMatch(q, a.title, a.detail, a.kind, getProgramme(db, a.programmeId)?.shortName, personName(db, a.requestedBy)));
  const kinds = [...new Set(db.approvals.map((a) => a.kind))];

  const bulk: BulkAction<Approval>[] =
    tab === 'mine'
      ? [
          {
            label: 'Approve',
            icon: 'check',
            variant: 'primary',
            onPress: async (list) => {
              const total = list.reduce((s, a) => s + (a.amount ?? 0), 0);
              const { confirmed } = await dialog.confirm({ title: `Approve ${list.length} request${list.length === 1 ? '' : 's'}?`, message: `${list.map((a) => a.title).join(', ')}${total ? ` · ${money(total)} in total` : ''}. Each decision is recorded in the approval chain.`, confirmLabel: 'Approve', icon: 'stamp' });
              if (!confirmed) return;
              list.forEach((a) => actions.decideApproval(a.id, 'Approved'));
              toast.show({ message: `${list.length} approved`, icon: 'stamp', tone: 'success' });
            },
          },
        ]
      : [];

  const table = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 28, paddingTop: 16, paddingBottom: 40 }}>
      <DataTable
        rows={rows}
        rowKey={(a) => a.id}
        selectable={bulk.length > 0}
        bulkActions={bulk}
        selectedKey={sel ?? undefined}
        onRowPress={(a) => setSel(a.id)}
        initialSort={{ key: 'due', dir: 'asc' }}
        rowTone={(a) => (a.urgent && a.status === 'Pending' ? 'warning' : undefined)}
        minTableWidth={sel ? 700 : 980}
        empty={<Text tone="secondary">{tab === 'mine' ? 'Nothing is waiting for your decision.' : 'No approvals match these filters.'}</Text>}
        columns={[
          { key: 'title', header: 'Request', flex: 2, minWidth: 220, sort: (a) => a.title, render: (a) => <Cell title={`${a.urgent && a.status === 'Pending' ? '⚑ ' : ''}${a.title}`} subtitle={a.detail} /> },
          { key: 'kind', header: 'Type', width: 120, sort: (a) => a.kind, render: (a) => <Text variant="footnote">{a.kind}</Text> },
          { key: 'programme', header: 'Programme', width: 100, sort: (a) => getProgramme(db, a.programmeId)?.shortName ?? '', render: (a) => <Text variant="footnote">{getProgramme(db, a.programmeId)?.shortName}</Text> },
          { key: 'amount', header: 'Amount', width: 104, align: 'right', sort: (a) => a.amount ?? 0, render: (a) => <Text variant="footnote" tabular>{a.amount ? money(a.amount) : '—'}</Text> },
          ...(sel
            ? []
            : [
                { key: 'by', header: 'Requested by', width: 150, sort: (a: Approval) => personName(db, a.requestedBy), render: (a: Approval) => <Cell title={personName(db, a.requestedBy)} subtitle={formatDate(a.requestedOn, { year: false })} strong={false} /> },
                { key: 'chain', header: 'Chain', width: 90, render: (a: Approval) => <Text variant="footnote" tone="secondary" tabular>{a.chain.filter((c) => c.status === 'Approved').length}/{a.chain.length} signed</Text> },
              ]),
          { key: 'due', header: 'Due', width: 110, sort: (a) => a.dueDate, render: (a) => (a.status === 'Pending' ? <Text variant="footnote" tone={dueLabel(a.dueDate).tone === 'neutral' ? 'secondary' : dueLabel(a.dueDate).tone}>{dueLabel(a.dueDate).text}</Text> : <Text variant="footnote" tone="tertiary">{formatDate(a.dueDate, { year: false })}</Text>) },
          { key: 'status', header: 'Status', width: 140, sort: (a) => a.status, render: (a) => <StatusPill label={a.status} /> },
        ]}
      />
    </ScrollView>
  );

  return (
    <DPage
      title="Approvals"
      subtitle="Budgets, payments, purchase orders, materials and Go / No-Go decisions"
      scroll={false}
      below={
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <DTabs
            value={tab}
            onChange={(t) => {
              setTab(t);
              setSel(null);
            }}
            tabs={[
              { value: 'mine', label: 'Waiting for me', count: scoped.filter((a) => inTab(a, 'mine')).length, icon: 'stamp' },
              { value: 'pending', label: 'All pending', count: scoped.filter((a) => inTab(a, 'pending')).length },
              { value: 'decided', label: 'Decided', count: scoped.filter((a) => inTab(a, 'decided')).length },
              { value: 'all', label: 'All', count: scoped.length },
            ]}
          />
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search approvals" />
            <SelectMenu label="Type" value={kind} onChange={setKind} options={[{ value: 'any', label: 'Any' }, ...kinds.map((k) => ({ value: k, label: k }))]} />
          </Toolbar>
        </View>
      }>
      <SplitView
        onCloseDetail={() => setSel(null)}
        list={table}
        detail={
          sel ? (
            <RecordPane key={sel} id={sel} onClose={() => setSel(null)}>
              <ApprovalDetailScreen />
            </RecordPane>
          ) : undefined
        }
      />
    </DPage>
  );
}
