import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { ProgressBar, RestrictedState, StatusPill, Text } from '@/components';
import type { CostCategory, Transaction } from '@/data/models';
import { getProgramme, personName, portfolioFinance } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canAccess } from '@/navigation/access';
import { useTheme } from '@/theme';
import { DEMO_TODAY, dueLabel, formatDate } from '@/utils/dates';
import { money, moneyCompact, searchMatch } from '@/utils/format';

import { CATEGORY_SHORT } from '../../../features/finance/components';
import TransactionDetailScreen from '../../../features/finance/TransactionDetailScreen';
import { Cell, DataTable } from '../../DataTable';
import { useGlobalFilters, useLayoutMode } from '../../layout';
import { RecordPane, SplitView } from '../../SplitView';
import { DButton, DPage, DTabs, KPI, Panel, SearchInput, SelectMenu, Toolbar } from '../../ui';

// ─── Finance overview ─────────────────────────────────────────────────────────

export function FinanceDesktop() {
  const db = useDB();
  const { colors } = useTheme();
  const { role, userId } = useSession();
  const { tier } = useLayoutMode();
  const { scope } = useGlobalFilters();
  if (!canAccess(role, 'finance'))
    return (
      <DPage title="Finance">
        <RestrictedState module="Finance" />
      </DPage>
    );
  const ids = db.programmes.filter((p) => !p.archived && (scope !== 'mine' || p.managerId === userId)).map((p) => p.id);
  const pf = portfolioFinance(db, ids);
  const byCat = new Map<CostCategory, { budget: number; committed: number; actual: number }>();
  db.budgetLines
    .filter((l) => ids.includes(l.programmeId))
    .forEach((l) => {
      const c = byCat.get(l.category) ?? { budget: 0, committed: 0, actual: 0 };
      byCat.set(l.category, { budget: c.budget + l.budget, committed: c.committed + l.committed, actual: c.actual + l.actual });
    });
  const pendingTx = db.transactions.filter((t) => ['Pending Approval', 'Submitted', 'Overdue'].includes(t.status) && ids.includes(t.programmeId));
  const dueSoon = db.transactions
    .filter((t) => t.dueDate && t.status !== 'Paid' && t.status !== 'Rejected' && ids.includes(t.programmeId))
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
    .slice(0, 6);
  const invoices = db.clientInvoices.filter((i) => ids.includes(i.programmeId) && i.status !== 'Paid' && i.status !== 'Draft');

  const table = (
    <Panel title="Programme budgets" subtitle="Budget vs committed vs actual · illustrative figures" padded={false} actions={<DButton label="Transactions" variant="ghost" size="sm" onPress={() => router.push('/finance/transactions')} />}>
      <DataTable
        rows={pf.programmes}
        rowKey={(f) => f.programme.id}
        onRowPress={(f) => router.push(`/programme/${f.programme.id}/finance` as Href)}
        initialSort={{ key: 'variance', dir: 'asc' }}
        minTableWidth={760}
        rowTone={(f) => (f.overLines.length ? 'warning' : undefined)}
        columns={[
          { key: 'name', header: 'Programme', flex: 1.6, sort: (f) => f.programme.name, render: (f) => <Cell title={f.programme.shortName} subtitle={f.programme.name} /> },
          {
            key: 'contract',
            header: 'Contract',
            width: 92,
            align: 'right',
            sort: (f) => f.programme.contractValue,
            render: (f) => (
              <Text variant="footnote" tabular>
                {moneyCompact(f.programme.contractValue)}
              </Text>
            ),
          },
          {
            key: 'budget',
            header: 'Budget',
            width: 88,
            align: 'right',
            sort: (f) => f.budget,
            render: (f) =>
              f.budget ? (
                <Text variant="footnote" tabular>
                  {moneyCompact(f.budget)}
                </Text>
              ) : (
                <Text variant="footnote" tone="tertiary">
                  Not set
                </Text>
              ),
          },
          {
            key: 'used',
            header: 'Committed',
            width: 150,
            sort: (f) => (f.budget ? f.committed / f.budget : 0),
            render: (f) =>
              !f.budget ? (
                <Text variant="caption" tone="tertiary">
                  Pipeline · no budget yet
                </Text>
              ) : (
                <View style={{ gap: 3, width: 130 }}>
                  <Text variant="footnote" tabular>
                    {moneyCompact(f.committed)}{' '}
                    <Text variant="caption" tone="tertiary">
                      · {f.budget ? Math.round((f.committed / f.budget) * 100) : 0}%
                    </Text>
                  </Text>
                  <ProgressBar value={f.budget ? (f.committed / f.budget) * 100 : 0} color={f.committed > f.budget ? colors.danger : colors.accent} />
                </View>
              ),
          },
          {
            key: 'variance',
            header: 'Headroom',
            width: 96,
            align: 'right',
            sort: (f) => f.variance,
            render: (f) =>
              f.budget ? (
                <Text variant="footnote" tabular tone={f.variance < 0 ? 'danger' : 'success'}>
                  {f.variance < 0 ? '−' : ''}
                  {moneyCompact(Math.abs(f.variance))}
                </Text>
              ) : (
                <Text variant="footnote" tone="tertiary">
                  —
                </Text>
              ),
          },
          {
            key: 'margin',
            header: 'Margin',
            width: 76,
            align: 'right',
            sort: (f) => f.marginPct,
            render: (f) =>
              f.budget ? (
                <Text variant="footnote" tabular tone={f.marginPct >= 30 ? 'success' : 'warning'}>
                  {f.marginPct.toFixed(1)}%
                </Text>
              ) : (
                <Text variant="footnote" tone="tertiary">
                  —
                </Text>
              ),
          },
          { key: 'status', header: 'Financial', width: 124, sort: (f) => f.programme.status.financial, render: (f) => <StatusPill label={f.programme.status.financial} /> },
        ]}
      />
    </Panel>
  );
  const side = (
    <View style={{ gap: 16 }}>
      <Panel title="Spend by category" subtitle="Committed against budget">
        <View style={{ gap: 10 }}>
          {[...byCat.entries()]
            .sort((a, b) => b[1].budget - a[1].budget)
            .map(([cat, v]) => (
              <View key={cat} style={{ gap: 4 }}>
                <View style={{ flexDirection: 'row' }}>
                  <Text variant="footnote" style={{ flex: 1 }}>
                    {CATEGORY_SHORT[cat]}
                  </Text>
                  <Text variant="footnote" tone={v.committed > v.budget ? 'danger' : 'secondary'} tabular>
                    {moneyCompact(v.committed)} / {moneyCompact(v.budget)}
                  </Text>
                </View>
                <ProgressBar value={v.budget ? (v.committed / v.budget) * 100 : 0} color={v.committed > v.budget ? colors.danger : colors.accent} />
              </View>
            ))}
        </View>
      </Panel>
      <Panel title="Payments due" subtitle="Supplier and faculty payments, soonest first" padded={false}>
        {dueSoon.map((t) => (
          <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text variant="footnote" weight="semibold" numberOfLines={1}>
                {t.payee}
              </Text>
              <Text variant="caption" tone="secondary" numberOfLines={1}>
                {getProgramme(db, t.programmeId)?.shortName} · {t.kind} · {t.status}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text variant="footnote" tabular>
                {money(t.amount)}
              </Text>
              {t.dueDate ? (
                <Text variant="caption" tone={dueLabel(t.dueDate).tone === 'neutral' ? 'tertiary' : dueLabel(t.dueDate).tone}>
                  {dueLabel(t.dueDate).text}
                </Text>
              ) : null}
            </View>
          </View>
        ))}
      </Panel>
      <Panel title="Client receivables" subtitle={`${invoices.length} open invoices`} padded={false} actions={<DButton label="Invoices" variant="ghost" size="sm" onPress={() => router.push('/finance/invoices')} />}>
        {invoices.map((i) => (
          <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text variant="footnote" weight="semibold" numberOfLines={1}>
                {i.reference} · {getProgramme(db, i.programmeId)?.shortName}
              </Text>
              <Text variant="caption" tone="secondary" numberOfLines={1}>
                {i.milestone} · due {formatDate(i.dueDate, { year: false })}
              </Text>
            </View>
            <Text variant="footnote" tabular tone={i.status === 'Overdue' ? 'danger' : undefined}>
              {moneyCompact(i.amount - i.paid)}
            </Text>
          </View>
        ))}
      </Panel>
    </View>
  );

  return (
    <DPage
      title="Finance"
      subtitle={`Active portfolio${scope === 'mine' ? ' you manage' : ''} · illustrative figures, not connected to an accounting system`}
      actions={
        <>
          <DButton label="Invoices" icon="file-text" onPress={() => router.push('/finance/invoices')} />
          <DButton label="Transactions" icon="receipt" onPress={() => router.push('/finance/transactions')} />
          <DButton label="Log expense" icon="plus" variant="primary" onPress={() => router.push('/expense/new')} />
        </>
      }>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Contracted" value={moneyCompact(pf.contract)} detail={`${pf.programmes.length} programmes`} icon="handshake" />
        <KPI label="Committed" value={moneyCompact(pf.committed)} detail={`${pf.budget ? Math.round((pf.committed / pf.budget) * 100) : 0}% of ${moneyCompact(pf.budget)} budget`} tone="accent" icon="file-check" />
        <KPI label="Actual spend" value={moneyCompact(pf.actual)} detail="Paid to date" icon="banknote" />
        <KPI label="Receivable" value={moneyCompact(pf.receivable)} detail="Invoiced, not yet received" tone="warning" icon="hourglass" onPress={() => router.push('/finance/invoices')} />
        <KPI label="Forecast margin" value={`${pf.marginPct.toFixed(1)}%`} detail={moneyCompact(pf.margin)} tone={pf.marginPct >= 30 ? 'success' : 'warning'} icon="percent" />
        <KPI label="Awaiting action" value={String(pendingTx.length)} detail="Submitted, pending approval or overdue" tone={pendingTx.length ? 'warning' : undefined} icon="stamp" onPress={() => router.push('/finance/transactions')} />
      </View>
      {tier === 'tablet' ? (
        <View style={{ gap: 16 }}>
          {table}
          {side}
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
          <View style={{ flex: 1.8, minWidth: 0 }}>{table}</View>
          <View style={{ flex: 1, minWidth: 0 }}>{side}</View>
        </View>
      )}
    </DPage>
  );
}

// ─── Transactions ─────────────────────────────────────────────────────────────

type TxTab = 'action' | 'scheduled' | 'paid' | 'all';
const TX_TABS: Record<TxTab, Transaction['status'][]> = {
  action: ['Draft', 'Submitted', 'Pending Approval', 'Overdue', 'Rejected'],
  scheduled: ['Approved', 'Scheduled'],
  paid: ['Paid'],
  all: ['Draft', 'Submitted', 'Pending Approval', 'Approved', 'Rejected', 'Scheduled', 'Paid', 'Overdue'],
};

export function TransactionsDesktop() {
  const db = useDB();
  const { role } = useSession();
  const [tab, setTab] = useState<TxTab>('action');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('any');
  const [programme, setProgramme] = useState('any');
  const [category, setCategory] = useState('any');
  const [sel, setSel] = useState<string | null>(null);
  if (!canAccess(role, 'finance'))
    return (
      <DPage title="Transactions">
        <RestrictedState module="Finance" />
      </DPage>
    );
  const rows = db.transactions
    .filter((t) => TX_TABS[tab].includes(t.status))
    .filter((t) => kind === 'any' || t.kind === kind)
    .filter((t) => programme === 'any' || t.programmeId === programme)
    .filter((t) => category === 'any' || t.category === category)
    .filter((t) => searchMatch(q, t.reference, t.payee, t.description, t.kind, getProgramme(db, t.programmeId)?.shortName));
  const total = rows.reduce((s, t) => s + t.amount, 0);
  const list = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 28, paddingTop: 16, paddingBottom: 40, gap: 10 }}>
      <Text variant="footnote" tone="secondary">
        {rows.length} transaction{rows.length === 1 ? '' : 's'} · {money(total)}
      </Text>
      <DataTable
        rows={rows}
        rowKey={(t) => t.id}
        selectedKey={sel ?? undefined}
        onRowPress={(t) => setSel(t.id)}
        initialSort={{ key: 'date', dir: 'desc' }}
        rowTone={(t) => (t.status === 'Overdue' ? 'danger' : undefined)}
        minTableWidth={sel ? 680 : 1000}
        empty={<Text tone="secondary">No transactions match these filters.</Text>}
        columns={[
          { key: 'ref', header: 'Transaction', flex: 1.7, minWidth: 220, sort: (t) => t.reference, render: (t) => <Cell title={t.payee} subtitle={`${t.reference} · ${t.description}`} /> },
          { key: 'kind', header: 'Type', width: 130, sort: (t) => t.kind, render: (t) => <Text variant="footnote">{t.kind}</Text> },
          { key: 'programme', header: 'Programme', width: 96, sort: (t) => getProgramme(db, t.programmeId)?.shortName ?? '', render: (t) => <Text variant="footnote">{getProgramme(db, t.programmeId)?.shortName}</Text> },
          ...(sel
            ? []
            : [
                {
                  key: 'cat',
                  header: 'Category',
                  width: 110,
                  sort: (t: Transaction) => t.category,
                  render: (t: Transaction) => (
                    <Text variant="footnote" tone="secondary">
                      {CATEGORY_SHORT[t.category]}
                    </Text>
                  ),
                },
                {
                  key: 'by',
                  header: 'Requested by',
                  width: 130,
                  sort: (t: Transaction) => personName(db, t.requestedBy),
                  render: (t: Transaction) => (
                    <Text variant="footnote" numberOfLines={1}>
                      {personName(db, t.requestedBy)}
                    </Text>
                  ),
                },
              ]),
          {
            key: 'amount',
            header: 'Amount',
            width: 110,
            align: 'right',
            sort: (t) => t.amount,
            render: (t) => (
              <Text variant="footnote" weight="semibold" tabular>
                {money(t.amount)}
              </Text>
            ),
          },
          {
            key: 'date',
            header: 'Date',
            width: 100,
            sort: (t) => t.date,
            render: (t) => <Cell title={formatDate(t.date, { year: false })} subtitle={t.dueDate && t.status !== 'Paid' ? (t.dueDate < DEMO_TODAY ? 'Past due' : `Due ${formatDate(t.dueDate, { year: false })}`) : undefined} strong={false} />,
          },
          { key: 'status', header: 'Status', width: 140, sort: (t) => t.status, render: (t) => <StatusPill label={t.status} /> },
        ]}
      />
    </ScrollView>
  );
  return (
    <DPage
      title="Transactions"
      subtitle="Purchase requests, orders, supplier and faculty invoices, payments"
      scroll={false}
      actions={<DButton label="Log expense" icon="plus" variant="primary" onPress={() => router.push('/expense/new')} />}
      below={
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <DTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'action', label: 'Needs action', count: db.transactions.filter((t) => TX_TABS.action.includes(t.status)).length },
              { value: 'scheduled', label: 'Approved & scheduled', count: db.transactions.filter((t) => TX_TABS.scheduled.includes(t.status)).length },
              { value: 'paid', label: 'Paid', count: db.transactions.filter((t) => t.status === 'Paid').length },
              { value: 'all', label: 'All', count: db.transactions.length },
            ]}
          />
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search payee, reference" />
            <SelectMenu label="Type" value={kind} onChange={setKind} width={220} options={[{ value: 'any', label: 'Any' }, ...[...new Set(db.transactions.map((t) => t.kind))].map((k) => ({ value: k, label: k }))]} />
            <SelectMenu label="Category" value={category} onChange={setCategory} options={[{ value: 'any', label: 'Any' }, ...[...new Set(db.transactions.map((t) => t.category))].map((c) => ({ value: c, label: CATEGORY_SHORT[c] }))]} />
            <SelectMenu label="Programme" value={programme} onChange={setProgramme} width={300} options={[{ value: 'any', label: 'Any' }, ...db.programmes.map((p) => ({ value: p.id, label: p.name }))]} />
          </Toolbar>
        </View>
      }>
      <SplitView
        onCloseDetail={() => setSel(null)}
        list={list}
        detail={
          sel ? (
            <RecordPane key={sel} id={sel} onClose={() => setSel(null)}>
              <TransactionDetailScreen />
            </RecordPane>
          ) : undefined
        }
      />
    </DPage>
  );
}
