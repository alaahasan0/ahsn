import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Icon, ProgressBar, StatusPill, Text, toneColors } from '@/components';
import type { Programme } from '@/data/models';
import { getClient, getStaff, isAtRisk, programmeHealth, programmePhase } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canSeeFinancials } from '@/navigation/access';
import { useTheme } from '@/theme';
import { countdown, formatRange } from '@/utils/dates';
import { moneyCompact, searchMatch } from '@/utils/format';

import { DELIVERY_ICON } from '../../../features/shared/helpers';
import { Cell, DataTable, type Column } from '../../DataTable';
import { useGlobalFilters } from '../../layout';
import { DButton, DPage, DTabs, SearchInput, SelectMenu, Toolbar } from '../../ui';

type Tab = 'active' | 'upcoming' | 'delivery' | 'completed' | 'archived' | 'all';

const inTab = (p: Programme, tab: Tab) => {
  const ph = programmePhase(p);
  if (tab === 'active') return ph === 'upcoming' || ph === 'in_delivery';
  if (tab === 'upcoming') return ph === 'upcoming';
  if (tab === 'delivery') return ph === 'in_delivery';
  if (tab === 'completed') return ph === 'completed' || ph === 'cancelled';
  if (tab === 'archived') return ph === 'archived';
  return true;
};

/** Programme portfolio as a sortable, filterable table. */
export default function ProgrammesDesktop() {
  const db = useDB();
  const { colors } = useTheme();
  const { role, userId } = useSession();
  const { scope } = useGlobalFilters();
  const seeFin = canSeeFinancials(role);
  const [tab, setTab] = useState<Tab>('active');
  const [q, setQ] = useState('');
  const [client, setClient] = useState('any');
  const [mode, setMode] = useState('any');
  const [type, setType] = useState('any');
  const [risk, setRisk] = useState<'any' | 'risk'>('any');

  const scoped = db.programmes.filter((p) => (scope === 'mine' ? p.managerId === userId || p.coordinatorId === userId : scope === 'upcoming' ? programmePhase(p) === 'upcoming' : true));
  const rows = scoped
    .filter((p) => inTab(p, tab))
    .filter((p) => client === 'any' || p.clientId === client)
    .filter((p) => mode === 'any' || p.deliveryMode === mode)
    .filter((p) => type === 'any' || p.type === type)
    .filter((p) => risk === 'any' || isAtRisk(db, p))
    .filter((p) => searchMatch(q, p.name, p.shortName, p.code, getClient(db, p.clientId)?.name, p.location, ...p.tags));
  const count = (t: Tab) => scoped.filter((p) => inTab(p, t)).length;
  const modes = [...new Set(db.programmes.map((p) => p.deliveryMode))];
  const types = [...new Set(db.programmes.map((p) => p.type))];

  const columns: Column<Programme>[] = [
    {
      key: 'name',
      header: 'Programme',
      flex: 2,
      minWidth: 220,
      sort: (p) => p.name,
      render: (p) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: `hsl(${p.accentHue}, 62%, 52%)` }} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Cell title={p.name} subtitle={`${p.code} · ${p.shortName}`} />
          </View>
          {isAtRisk(db, p) ? <Icon name="triangle-alert" size={14} tone="warning" /> : null}
        </View>
      ),
    },
    { key: 'client', header: 'Client', flex: 1.1, sort: (p) => getClient(db, p.clientId)?.name ?? '', render: (p) => <Cell title={getClient(db, p.clientId)?.shortName ?? ''} subtitle={p.type} strong={false} /> },
    {
      key: 'mode',
      header: 'Delivery',
      width: 128,
      sort: (p) => p.deliveryMode,
      render: (p) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name={DELIVERY_ICON[p.deliveryMode]} size={14} tone="tertiary" />
          <Text variant="footnote" numberOfLines={1} style={{ flex: 1 }}>
            {p.deliveryMode}
          </Text>
        </View>
      ),
    },
    { key: 'dates', header: 'Dates', width: 150, sort: (p) => p.startDate, render: (p) => <Cell title={formatRange(p.startDate, p.endDate)} subtitle={programmePhase(p) === 'upcoming' ? countdown(p.startDate) : programmePhase(p) === 'in_delivery' ? 'In delivery' : p.location.split(',')[0]} strong={false} /> },
    { key: 'manager', header: 'Manager', width: 140, sort: (p) => getStaff(db, p.managerId)?.name ?? '', render: (p) => <Text variant="footnote" numberOfLines={1}>{getStaff(db, p.managerId)?.name}</Text> },
    {
      key: 'health',
      header: 'Readiness / progress',
      width: 160,
      sort: (p) => programmeHealth(db, p).value,
      render: (p) => {
        const h = programmeHealth(db, p);
        const tc = toneColors(h.tone as never, colors);
        return (
          <View style={{ gap: 4, width: 140 }}>
            <Text variant="footnote" tabular>
              <Text variant="footnote" weight="semibold" color={tc.fg}>
                {h.value}%
              </Text>{' '}
              <Text variant="caption" tone="tertiary">
                {h.label.toLowerCase()}
              </Text>
            </Text>
            <ProgressBar value={h.value} color={tc.solid} />
          </View>
        );
      },
    },
    { key: 'commercial', header: 'Commercial', width: 140, sort: (p) => p.status.commercial, render: (p) => <StatusPill label={p.status.commercial} /> },
    { key: 'operational', header: 'Operational', width: 140, sort: (p) => p.status.operational, render: (p) => <StatusPill label={p.status.operational} /> },
  ];
  if (seeFin) {
    columns.push({ key: 'financial', header: 'Financial', width: 120, sort: (p) => p.status.financial, render: (p) => <StatusPill label={p.status.financial} /> });
    columns.push({ key: 'value', header: 'Contract', width: 96, align: 'right', sort: (p) => p.contractValue, render: (p) => <Text variant="footnote" tabular>{moneyCompact(p.contractValue)}</Text> });
  }
  columns.push({
    key: 'pax',
    header: 'Participants',
    width: 100,
    align: 'right',
    sort: (p) => db.enrollments.filter((e) => e.programmeId === p.id && e.status !== 'Withdrawn').length,
    render: (p) => (
      <Text variant="footnote" tabular>
        {db.enrollments.filter((e) => e.programmeId === p.id && e.status !== 'Withdrawn').length} / {p.capacity}
      </Text>
    ),
  });

  return (
    <DPage
      title="Programmes"
      subtitle={`${scoped.length} programmes${scope === 'mine' ? ' you manage or coordinate' : ''} · each status dimension is tracked separately`}
      actions={
        <>
          <DButton label="Calendar" icon="calendar-days" onPress={() => router.push('/calendar')} />
          <DButton label="New programme" icon="plus" variant="primary" onPress={() => router.push('/programme/new')} />
        </>
      }
      below={
        <View style={{ gap: 10 }}>
          <DTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'active', label: 'Active', count: count('active') },
              { value: 'upcoming', label: 'Upcoming', count: count('upcoming') },
              { value: 'delivery', label: 'In delivery', count: count('delivery') },
              { value: 'completed', label: 'Completed', count: count('completed') },
              { value: 'archived', label: 'Archived', count: count('archived') },
              { value: 'all', label: 'All', count: scoped.length },
            ]}
          />
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search name, code, client, location" width={300} />
            <SelectMenu label="Client" value={client} onChange={setClient} width={280} options={[{ value: 'any', label: 'Any' }, ...db.clients.map((c) => ({ value: c.id, label: c.name }))]} />
            <SelectMenu label="Delivery" value={mode} onChange={setMode} options={[{ value: 'any', label: 'Any' }, ...modes.map((m) => ({ value: m, label: m }))]} />
            <SelectMenu label="Type" value={type} onChange={setType} options={[{ value: 'any', label: 'Any' }, ...types.map((t) => ({ value: t, label: t }))]} />
            <SelectMenu label="Show" value={risk} onChange={setRisk} options={[{ value: 'any', label: 'Everything' }, { value: 'risk', label: 'Needs attention', detail: 'Behind on readiness or financially at risk' }]} />
            {client !== 'any' || mode !== 'any' || type !== 'any' || risk !== 'any' || q ? (
              <DButton
                label="Clear filters"
                variant="ghost"
                icon="x"
                onPress={() => {
                  setClient('any');
                  setMode('any');
                  setType('any');
                  setRisk('any');
                  setQ('');
                }}
              />
            ) : null}
          </Toolbar>
        </View>
      }>
      <DataTable
        rows={rows}
        rowKey={(p) => p.id}
        columns={columns}
        onRowPress={(p) => router.push(`/programme/${p.id}` as Href)}
        initialSort={{ key: 'dates', dir: tab === 'completed' || tab === 'archived' ? 'desc' : 'asc' }}
        minTableWidth={seeFin ? 1380 : 1160}
        rowTone={(p) => (isAtRisk(db, p) ? 'warning' : undefined)}
        empty={
          <View style={{ alignItems: 'center', gap: 6, padding: 20 }}>
            <Icon name="search" size={22} tone="tertiary" />
            <Text tone="secondary">No programmes match these filters.</Text>
          </View>
        }
      />
    </DPage>
  );
}
