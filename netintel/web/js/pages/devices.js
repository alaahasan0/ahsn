import { api, live } from '../api.js';
import {
  catLabel, put, h, clear, fmt, fv, fact, card, pageHeader, table, empty, errorBox, loading, openDevice, deviceCell,
  riskPill, pill, scanButton, requires, segmented, poller, statusDot,
} from '../components.js';

export async function render(root) {
  const head = pageHeader('Connected Devices', 'Everything discovered on your local network, with the evidence behind each classification.',
    [scanButton('discovery', 'Discovery scan', () => refresh(), 'btn btn-primary'), scanButton('ports', 'Port & service scan', () => refresh())]);
  const methods = h('div', { class: 'row small muted' });
  const summary = h('div', { class: 'grid g-4' });
  const controls = h('div', { class: 'row-between' });
  const listCard = card(null, { class: 'flush' });
  const listBody = h('div', { style: { padding: '0 0 6px' } }, loading());
  put(listCard, listBody);
  const unclassCard = card('Devices that could not be confidently classified', { subtitle: 'Why NetIntel is unsure, and what would help.' });
  const unclassBody = h('div');
  put(unclassCard, unclassBody);
  put(root, head, methods, summary, controls, listCard, unclassCard);

  let items = [];
  let filter = 'all';
  let query = '';
  let sortKey = 'status';

  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Search name, IP, MAC, vendor…', 'aria-label': 'Search devices' });
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); draw(); });
  const sortSel = h('select', { class: 'input', style: { width: 'auto' }, 'aria-label': 'Sort devices' },
    [['status', 'Sort: Online first'], ['name', 'Sort: Name'], ['ip', 'Sort: IP address'], ['risk', 'Sort: Risk'], ['first_seen', 'Sort: Newest']].map(([v, l]) => h('option', { value: v }, l)));
  sortSel.addEventListener('change', () => { sortKey = sortSel.value; draw(); });
  put(controls, segmented([['all', 'All'], ['online', 'Online'], ['offline', 'Offline'], ['unknown', 'Unknown'], ['risky', 'At risk']], filter, (v) => { filter = v; draw(); }),
    h('div', { class: 'row' }, search, sortSel));

  const ipNum = (ip) => (ip || '').split('.').reduce((a, p) => a * 256 + (parseInt(p, 10) || 0), 0);
  const riskRank = { critical: 4, high: 3, medium: 2, low: 1 };

  function draw() {
    let rows = items.slice();
    if (filter === 'online') rows = rows.filter((d) => d.online);
    if (filter === 'offline') rows = rows.filter((d) => !d.online);
    if (filter === 'unknown') rows = rows.filter((d) => !d.known);
    if (filter === 'risky') rows = rows.filter((d) => d.risk && (riskRank[d.risk.level] || 0) >= 2);
    if (query) {
      rows = rows.filter((d) => [d.name, d.label, d.ip, d.mac, fv(d.vendor), fv(d.hostname), fv(d.category), fv(d.os), fv(d.model)]
        .filter(Boolean).some((x) => String(x).toLowerCase().includes(query)));
    }
    rows.sort((a, b) => {
      if (sortKey === 'name') return String(a.name).localeCompare(String(b.name));
      if (sortKey === 'ip') return ipNum(a.ip) - ipNum(b.ip);
      if (sortKey === 'risk') return (b.risk?.score || 0) - (a.risk?.score || 0);
      if (sortKey === 'first_seen') return (b.first_seen || 0) - (a.first_seen || 0);
      return (b.online - a.online) || ipNum(a.ip) - ipNum(b.ip);
    });

    put(clear(listBody), table([
      { label: 'Device', primary: true, render: (d) => deviceCell(d, [d.is_self ? 'This computer' : null, d.is_gateway ? 'Gateway' : null, d.known ? null : 'Not marked as known'].filter(Boolean).join(' · ') || null) },
      { label: 'Category', render: (d) => fact(d.category, { compact: true, format: catLabel }) },
      { label: 'IP address', class: 'nowrap', hideMobile: true, render: (d) => h('span', { class: 'mono' }, d.ip || '—') },
      { label: 'MAC / Vendor', hideMobile: true, render: (d) => h('div', null,
        h('div', { class: 'mono small' }, d.mac || '—', d.randomized_mac ? h('span', { title: 'Locally administered (private/randomised) address: the vendor cannot be looked up.' }, ' ', pill('Private MAC')) : null),
        h('div', { class: 'cell-sub' }, fact(d.vendor, { compact: true }))) },
      { label: 'Connection', hideMobile: true, render: (d) => fact(d.connection_type, { compact: true }) },
      { label: 'Status', class: 'nowrap', render: (d) => h('div', null, statusDot(d.online ? 'good' : 'off', d.online ? 'Online' : 'Offline'), h('div', { class: 'cell-sub' }, d.online ? `Since ${fmt.rel(d.first_seen)}` : `Seen ${fmt.rel(d.last_seen)}`)) },
      { label: 'Ports', class: 'num', hideMobile: true, render: (d) => (d.ports && d.ports.length ? String(d.ports.length) : '—') },
      { label: 'Risk', render: (d) => riskPill(d.risk && d.risk.level) },
    ], rows, {
      class: 'stack-mobile',
      onRow: (d) => openDevice(d.id),
      empty: items.length
        ? empty('No devices match', 'Try a different filter or search.')
        : empty('No devices discovered yet', 'Passive discovery reads this computer’s ARP/neighbour table and listens for mDNS and SSDP announcements. A discovery scan sends a gentle ping sweep so every device answers.',
          h('div', { class: 'row', style: { justifyContent: 'center' } }, scanButton('discovery', 'Run a discovery scan', () => refresh(), 'btn btn-primary'), requires('active'))),
    }));

    const unclear = items.filter((d) => d.classification && d.classification.uncertain_reason);
    put(clear(unclassBody), unclear.length
      ? table([
        { label: 'Device', primary: true, render: (d) => deviceCell(d) },
        { label: 'Confidence', class: 'nowrap', render: (d) => `${Math.round((d.classification.confidence || 0) * 100)}%` },
        { label: 'Why it is uncertain', render: (d) => h('span', { class: 'small' }, d.classification.uncertain_reason) },
      ], unclear, { onRow: (d) => openDevice(d.id), class: 'stack-mobile' })
      : empty('Every discovered device has a confident classification', null));
    unclassCard.hidden = !items.length;
  }

  function drawSummary(data) {
    const on = items.filter((d) => d.online).length;
    const unknown = items.filter((d) => !d.known).length;
    const priv = items.filter((d) => d.randomized_mac).length;
    const risky = items.filter((d) => d.risk && (riskRank[d.risk.level] || 0) >= 3).length;
    const tile = (label, value, sub) => h('div', { class: 'stat-tile' }, h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null));
    put(clear(summary), 
      tile('Online now', String(on), `${items.length} known to NetIntel`),
      tile('Not marked as known', String(unknown), 'Mark trusted devices in their profile'),
      tile('Private MAC addresses', String(priv), 'Phones and laptops hide their real MAC'),
      tile('High risk', String(risky), 'See Security Center'));
    put(clear(methods), 'Discovery methods used: ', (data.methods_used && data.methods_used.length ? data.methods_used : ['none yet']).map((m) => pill(m)),
      data.updated ? h('span', null, ` · updated ${fmt.rel(data.updated)}`) : null);
  }

  async function refresh() {
    try {
      const data = await api.get('/api/devices');
      items = data.items || [];
      drawSummary(data);
      draw();
    } catch (e) {
      put(clear(listBody), h('div', { style: { padding: '16px' } }, errorBox(e, refresh)));
    }
  }

  await refresh();
  const off = live.on('device_event', refresh);
  const stop = poller(refresh, 20000);
  const onUpdate = () => refresh();
  document.addEventListener('device-updated', onUpdate);
  return () => { off(); stop(); document.removeEventListener('device-updated', onUpdate); };
}
