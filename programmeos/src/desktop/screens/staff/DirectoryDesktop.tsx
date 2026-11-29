import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar, Icon, StatusPill, Text } from '@/components';
import type { Client, DocumentRecord, Learner } from '@/data/models';
import { getClient, getProgramme, learnerName, personName, programmePhase } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canSeeFinancials } from '@/navigation/access';
import { formatDate } from '@/utils/dates';
import { moneyCompact, searchMatch } from '@/utils/format';

import ClientScreen from '../../../features/clients/ClientScreen';
import DocumentScreen from '../../../features/documents/DocumentScreen';
import LearnerProfileScreen from '../../../features/learners/LearnerProfileScreen';
import { Cell, DataTable } from '../../DataTable';
import { RecordPane, SplitView } from '../../SplitView';
import { DButton, DPage, DTabs, KPI, SearchInput, SelectMenu, Toolbar } from '../../ui';

const pad = { padding: 28, paddingTop: 16, paddingBottom: 40, gap: 16 } as const;

// ─── Learners ─────────────────────────────────────────────────────────────────

export function LearnersDesktop() {
  const db = useDB();
  const [q, setQ] = useState('');
  const [programme, setProgramme] = useState('any');
  const [client, setClient] = useState('any');
  const [status, setStatus] = useState('any');
  const [needs, setNeeds] = useState<'any' | 'dietary' | 'access'>('any');
  const [sel, setSel] = useState<string | null>(null);
  const latest = (l: Learner) => db.enrollments.filter((e) => e.learnerId === l.id).sort((a, b) => (getProgramme(db, b.programmeId)?.startDate ?? '').localeCompare(getProgramme(db, a.programmeId)?.startDate ?? ''))[0];
  const rows = db.learners
    .filter((l) => programme === 'any' || db.enrollments.some((e) => e.learnerId === l.id && e.programmeId === programme))
    .filter((l) => client === 'any' || l.clientId === client)
    .filter((l) => status === 'any' || latest(l)?.status === status)
    .filter((l) => (needs === 'dietary' ? !!l.dietary : needs === 'access' ? !!l.accessibility : true))
    .filter((l) => searchMatch(q, l.firstName, l.lastName, l.jobTitle, l.organisation, l.country, l.email));
  const nominations = db.enrollments.filter((e) => e.status === 'Nominated' || e.status === 'Waitlisted').length;
  const invited = db.enrollments.filter((e) => e.status === 'Invited').length;
  const statuses = [...new Set(db.enrollments.map((e) => e.status))];

  const list = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={pad}>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Learners" value={String(db.learners.length)} detail={`${db.enrollments.length} programme enrolments`} icon="graduation-cap" />
        <KPI label="Nominations to review" value={String(nominations)} detail="Nominated or waitlisted" tone={nominations ? 'warning' : undefined} icon="user-plus" onPress={() => router.push('/learners/nominations')} />
        <KPI label="Invitations outstanding" value={String(invited)} detail="Invited, not yet registered" tone={invited ? 'accent' : undefined} icon="mail" />
        <KPI label="Accessibility needs" value={String(db.learners.filter((l) => l.accessibility).length)} detail="Shared with venues and faculty" icon="accessibility" />
      </View>
      <DataTable
        rows={rows}
        rowKey={(l) => l.id}
        selectedKey={sel ?? undefined}
        onRowPress={(l) => setSel(l.id)}
        initialSort={{ key: 'name', dir: 'asc' }}
        minTableWidth={sel ? 640 : 960}
        empty={<Text tone="secondary">No learners match these filters.</Text>}
        columns={[
          {
            key: 'name',
            header: 'Learner',
            flex: 1.6,
            minWidth: 200,
            sort: (l) => l.lastName,
            render: (l) => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Avatar name={learnerName(l)} hue={l.avatarHue} size={28} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Cell title={learnerName(l)} subtitle={l.jobTitle} />
                </View>
              </View>
            ),
          },
          { key: 'org', header: 'Organisation', flex: 1.2, sort: (l) => l.organisation, render: (l) => <Cell title={l.organisation} subtitle={l.country} strong={false} /> },
          { key: 'prog', header: 'Latest programme', width: 150, sort: (l) => getProgramme(db, latest(l)?.programmeId)?.shortName ?? '', render: (l) => <Text variant="footnote">{getProgramme(db, latest(l)?.programmeId)?.shortName ?? '—'}</Text> },
          { key: 'status', header: 'Status', width: 130, sort: (l) => latest(l)?.status ?? '', render: (l) => (latest(l) ? <StatusPill label={latest(l)!.status} /> : <Text variant="footnote" tone="tertiary">—</Text>) },
          ...(sel
            ? []
            : [
                { key: 'enrol', header: 'Programmes', width: 100, align: 'right' as const, sort: (l: Learner) => db.enrollments.filter((e) => e.learnerId === l.id).length, render: (l: Learner) => <Text variant="footnote" tabular>{db.enrollments.filter((e) => e.learnerId === l.id).length}</Text> },
                {
                  key: 'needs',
                  header: 'Needs',
                  width: 80,
                  render: (l: Learner) => (
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {l.dietary ? <Icon name="utensils" size={15} tone="warning" /> : null}
                      {l.accessibility ? <Icon name="accessibility" size={15} tone="accent" /> : null}
                    </View>
                  ),
                },
              ]),
        ]}
      />
    </ScrollView>
  );
  return (
    <DPage
      title="Learners"
      subtitle="Participants across every programme, with their requirements"
      scroll={false}
      actions={
        <>
          <DButton label="Nominations" icon="user-plus" onPress={() => router.push('/learners/nominations')} />
          <DButton label="Import CSV" icon="upload" onPress={() => router.push('/learners/import')} />
          <DButton label="Register learner" icon="plus" variant="primary" onPress={() => router.push('/learners/register')} />
        </>
      }
      below={
        <Toolbar style={{ paddingBottom: 4 }}>
          <SearchInput value={q} onChange={setQ} placeholder="Search name, role, organisation" width={300} />
          <SelectMenu label="Programme" value={programme} onChange={setProgramme} width={300} options={[{ value: 'any', label: 'Any' }, ...db.programmes.filter((p) => db.enrollments.some((e) => e.programmeId === p.id)).map((p) => ({ value: p.id, label: p.name }))]} />
          <SelectMenu label="Client" value={client} onChange={setClient} width={260} options={[{ value: 'any', label: 'Any' }, ...db.clients.map((c) => ({ value: c.id, label: c.name }))]} />
          <SelectMenu label="Status" value={status} onChange={setStatus} options={[{ value: 'any', label: 'Any' }, ...statuses.map((s) => ({ value: s, label: s }))]} />
          <SelectMenu label="Needs" value={needs} onChange={setNeeds} options={[{ value: 'any', label: 'Any' }, { value: 'dietary', label: 'Dietary requirements' }, { value: 'access', label: 'Accessibility needs' }]} />
        </Toolbar>
      }>
      <SplitView
        onCloseDetail={() => setSel(null)}
        list={list}
        detail={
          sel ? (
            <RecordPane key={sel} id={sel} onClose={() => setSel(null)}>
              <LearnerProfileScreen />
            </RecordPane>
          ) : undefined
        }
      />
    </DPage>
  );
}

// ─── Clients ──────────────────────────────────────────────────────────────────

export function ClientsDesktop() {
  const db = useDB();
  const { role } = useSession();
  const seeFin = canSeeFinancials(role);
  const [q, setQ] = useState('');
  const [type, setType] = useState('any');
  const [status, setStatus] = useState('any');
  const [sel, setSel] = useState<string | null>(null);
  const rows = db.clients.filter((c) => (type === 'any' || c.type === type) && (status === 'any' || c.status === status) && searchMatch(q, c.name, c.sector, c.headquarters, c.type));
  const progs = (c: Client) => db.programmes.filter((p) => p.clientId === c.id);
  const active = (c: Client) => progs(c).filter((p) => ['upcoming', 'in_delivery'].includes(programmePhase(p))).length;
  const list = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={pad}>
      <DataTable
        rows={rows}
        rowKey={(c) => c.id}
        selectedKey={sel ?? undefined}
        onRowPress={(c) => setSel(c.id)}
        initialSort={{ key: 'name', dir: 'asc' }}
        minTableWidth={sel ? 640 : 900}
        empty={<Text tone="secondary">No clients match these filters.</Text>}
        columns={[
          {
            key: 'name',
            header: 'Client',
            flex: 1.6,
            minWidth: 220,
            sort: (c) => c.name,
            render: (c) => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 28, height: 28, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: `hsla(${c.logoHue}, 60%, 50%, 0.16)` }}>
                  <Text variant="caption" weight="bold" color={`hsl(${c.logoHue}, 55%, 40%)`}>
                    {c.shortName.slice(0, 2).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Cell title={c.name} subtitle={`${c.sector} · ${c.headquarters}`} />
                </View>
              </View>
            ),
          },
          { key: 'type', header: 'Type', width: 140, sort: (c) => c.type, render: (c) => <Text variant="footnote">{c.type}</Text> },
          { key: 'status', header: 'Status', width: 110, sort: (c) => c.status, render: (c) => <StatusPill label={c.status} /> },
          { key: 'active', header: 'Active progs', width: 104, align: 'right', sort: active, render: (c) => <Text variant="footnote" tabular>{active(c)} / {progs(c).length}</Text> },
          ...(sel
            ? []
            : [
                { key: 'owner', header: 'Relationship owner', width: 160, sort: (c: Client) => personName(db, c.relationshipOwnerId), render: (c: Client) => <Text variant="footnote">{personName(db, c.relationshipOwnerId)}</Text> },
                { key: 'sat', header: 'Satisfaction', width: 104, align: 'right' as const, sort: (c: Client) => c.satisfaction, render: (c: Client) => <Text variant="footnote" tabular>{c.satisfaction.toFixed(1)} / 5</Text> },
              ]),
          ...(seeFin && !sel ? [{ key: 'ltv', header: 'Lifetime value', width: 120, align: 'right' as const, sort: (c: Client) => c.lifetimeValue, render: (c: Client) => <Text variant="footnote" tabular>{moneyCompact(c.lifetimeValue)}</Text> }] : []),
        ]}
      />
    </ScrollView>
  );
  return (
    <DPage
      title="Clients"
      subtitle="Organisations, contracts and their programmes"
      scroll={false}
      below={
        <Toolbar style={{ paddingBottom: 4 }}>
          <SearchInput value={q} onChange={setQ} placeholder="Search clients" />
          <SelectMenu label="Type" value={type} onChange={setType} options={[{ value: 'any', label: 'Any' }, ...[...new Set(db.clients.map((c) => c.type))].map((t) => ({ value: t, label: t }))]} />
          <SelectMenu label="Status" value={status} onChange={setStatus} options={[{ value: 'any', label: 'Any' }, { value: 'Active', label: 'Active' }, { value: 'Prospect', label: 'Prospect' }, { value: 'Dormant', label: 'Dormant' }]} />
        </Toolbar>
      }>
      <SplitView
        onCloseDetail={() => setSel(null)}
        detailWidth={560}
        list={list}
        detail={
          sel ? (
            <RecordPane key={sel} id={sel} onClose={() => setSel(null)}>
              <ClientScreen />
            </RecordPane>
          ) : undefined
        }
      />
    </DPage>
  );
}

// ─── Documents ────────────────────────────────────────────────────────────────

type DocTab = 'all' | 'programme' | 'client' | 'faculty' | 'review';

export function DocumentsDesktop() {
  const db = useDB();
  const [tab, setTab] = useState<DocTab>('all');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('any');
  const [programme, setProgramme] = useState('any');
  const [sel, setSel] = useState<string | null>(null);
  const inTab = (d: DocumentRecord, t: DocTab) => (t === 'programme' ? !!d.programmeId : t === 'client' ? !!d.clientId && !d.programmeId : t === 'faculty' ? !!d.facultyId : t === 'review' ? d.status === 'Under Review' || d.status === 'Draft' : true);
  const rows = db.documents
    .filter((d) => inTab(d, tab))
    .filter((d) => kind === 'any' || d.kind === kind)
    .filter((d) => programme === 'any' || d.programmeId === programme)
    .filter((d) => searchMatch(q, d.title, d.kind, d.summary, ...d.tags, getProgramme(db, d.programmeId)?.shortName));
  const list = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={pad}>
      <DataTable
        rows={rows}
        rowKey={(d) => d.id}
        selectedKey={sel ?? undefined}
        onRowPress={(d) => setSel(d.id)}
        initialSort={{ key: 'date', dir: 'desc' }}
        minTableWidth={sel ? 640 : 960}
        empty={<Text tone="secondary">No documents match these filters.</Text>}
        columns={[
          {
            key: 'title',
            header: 'Document',
            flex: 2,
            minWidth: 240,
            sort: (d) => d.title,
            render: (d) => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name={d.format === 'XLSX' || d.format === 'CSV' ? 'file-spreadsheet' : d.format === 'JPG' ? 'file-image' : 'file-text'} size={18} tone="tertiary" />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Cell title={d.title} subtitle={`${d.format} · ${d.version} · ${d.pages} page${d.pages === 1 ? '' : 's'}`} />
                </View>
              </View>
            ),
          },
          { key: 'kind', header: 'Type', width: 130, sort: (d) => d.kind, render: (d) => <Text variant="footnote">{d.kind}</Text> },
          { key: 'link', header: 'Linked to', width: 150, sort: (d) => getProgramme(db, d.programmeId)?.shortName ?? getClient(db, d.clientId)?.shortName ?? '', render: (d) => <Text variant="footnote" numberOfLines={1}>{getProgramme(db, d.programmeId)?.shortName ?? getClient(db, d.clientId)?.shortName ?? (d.facultyId ? 'Faculty record' : '—')}</Text> },
          { key: 'status', header: 'Status', width: 120, sort: (d) => d.status, render: (d) => <StatusPill label={d.status} /> },
          ...(sel
            ? []
            : [
                { key: 'by', header: 'Uploaded by', width: 140, sort: (d: DocumentRecord) => personName(db, d.uploadedBy), render: (d: DocumentRecord) => <Text variant="footnote" numberOfLines={1}>{personName(db, d.uploadedBy)}</Text> },
                {
                  key: 'vis',
                  header: 'Shared with',
                  width: 110,
                  render: (d: DocumentRecord) => (
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {d.visibleToFaculty ? <Icon name="users" size={15} tone="accent" /> : null}
                      {d.visibleToLearners ? <Icon name="graduation-cap" size={15} tone="success" /> : null}
                      {!d.visibleToFaculty && !d.visibleToLearners ? <Text variant="caption" tone="tertiary">Staff only</Text> : null}
                    </View>
                  ),
                },
              ]),
          { key: 'date', header: 'Uploaded', width: 100, sort: (d) => d.uploadedOn, render: (d) => <Text variant="footnote" tone="secondary">{formatDate(d.uploadedOn, { year: false })}</Text> },
        ]}
      />
    </ScrollView>
  );
  return (
    <DPage
      title="Documents"
      subtitle="Contracts, rooming lists, itineraries and materials — each linked to its programme"
      scroll={false}
      actions={<DButton label="Upload" icon="upload" variant="primary" onPress={() => router.push('/document/upload' as Href)} />}
      below={
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <DTabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'all', label: 'All', count: db.documents.length },
              { value: 'programme', label: 'Programme', count: db.documents.filter((d) => inTab(d, 'programme')).length },
              { value: 'client', label: 'Client', count: db.documents.filter((d) => inTab(d, 'client')).length },
              { value: 'faculty', label: 'Faculty', count: db.documents.filter((d) => inTab(d, 'faculty')).length },
              { value: 'review', label: 'Drafts & review', count: db.documents.filter((d) => inTab(d, 'review')).length },
            ]}
          />
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search title, tags, summary" width={300} />
            <SelectMenu label="Type" value={kind} onChange={setKind} options={[{ value: 'any', label: 'Any' }, ...[...new Set(db.documents.map((d) => d.kind))].map((k) => ({ value: k, label: k }))]} />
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
              <DocumentScreen />
            </RecordPane>
          ) : undefined
        }
      />
    </DPage>
  );
}
