import { api } from '../api.js';
import {
  put, h, clear, fmt, card, stat, pageHeader, table, empty, errorBox, loading, openDevice, segmented, severity,
} from '../components.js';
import { barChart, timeChart } from '../charts.js';

const DATASETS = [
  ['devices', 'Devices', ['csv', 'xlsx', 'pdf']],
  ['device_events', 'Device events', ['csv', 'xlsx', 'pdf']],
  ['traffic', 'Bandwidth history', ['csv', 'xlsx', 'pdf']],
  ['speedtests', 'Speed tests', ['csv', 'xlsx', 'pdf']],
  ['security', 'Security findings', ['csv', 'xlsx', 'pdf']],
  ['report', 'Full report', ['pdf', 'xlsx']],
];

export async function render(root) {
  let days = 30;
  let view = 'daily';
  const head = pageHeader('History & Analytics', 'Stored locally in SQLite on this computer. Export anything as CSV, Excel or PDF.',
    segmented([[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']], days, (v) => { days = v; load(); }));
  const err = h('div');
  const summary = h('div', { class: 'grid g-auto' });
  const bwCard = card('Bandwidth consumption', { subtitle: 'This computer’s interface (and router WAN totals when available)' });
  const bwBody = h('div');
  put(bwCard, bwBody);
  const availCard = card('Internet availability');
  const availBody = h('div');
  put(availCard, availBody);
  const speedCard = card('Internet speed history');
  const speedChart = timeChart({
    series: [{ key: 'download_mbps', label: 'Download', color: 'accent', format: fmt.mbps }, { key: 'upload_mbps', label: 'Upload', color: 'muted', format: fmt.mbps }],
    yFormat: (v) => `${Math.round(v)}`, height: 180, timeFormat: (t) => new Date(t * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), emptyText: 'No speed tests in this period',
  });
  put(speedCard, speedChart.el);
  const devEvCard = card('Device connection history');
  const devEvBody = h('div');
  put(devEvCard, devEvBody);
  const newCard = card('New devices detected');
  const newBody = h('div');
  put(newCard, newBody);
  const secCard = card('Security events');
  const secBody = h('div');
  put(secCard, secBody);
  const statsCard = card('Statistics');
  const statsBody = h('div');
  put(statsCard, statsBody);
  const exportCard = card('Export', { subtitle: 'Files are generated locally. Excel and PDF need the optional Python packages (openpyxl, reportlab).' });
  put(exportCard, h('div', { class: 'list' }, DATASETS.map(([id, label, formats]) => h('div', { class: 'list-item' },
    h('div', { class: 'li-body' }, h('div', { class: 'li-title' }, label)),
    h('div', { class: 'row' }, formats.map((f) => {
      const a = h('a', { class: 'btn btn-small', href: '#', download: '' }, f === 'xlsx' ? 'Excel' : f.toUpperCase());
      a.addEventListener('click', () => { a.href = `/api/export/${id}?format=${f}&days=${days}`; });
      a.href = `/api/export/${id}?format=${f}&days=${days}`;
      return a;
    }))))));

  put(root, head, err, summary, h('div', { class: 'grid g-wide' }, bwCard, availCard), statsCard, speedCard,
    h('div', { class: 'grid g-2' }, devEvCard, newCard), secCard, exportCard);

  let data = null;
  let showAll = false;

  function drawStats() {
    const rows = view === 'daily' ? (data.daily || []) : (data.monthly || []);
    put(clear(statsBody), 
      h('div', { style: { marginBottom: '12px' } }, segmented([['daily', 'Daily'], ['monthly', 'Monthly']], view, (v) => { view = v; drawStats(); })),
      table([
        { label: view === 'daily' ? 'Date' : 'Month', class: 'nowrap', render: (r) => r.date || r.month },
        { label: 'Downloaded', class: 'num', render: (r) => fmt.bytes(r.rx_bytes) },
        { label: 'Uploaded', class: 'num', render: (r) => fmt.bytes(r.tx_bytes) },
        { label: 'Avg latency', class: 'num', render: (r) => fmt.ms(r.avg_latency_ms) },
        { label: 'Avg loss', class: 'num', render: (r) => fmt.pct(r.avg_loss_pct) },
        { label: 'Availability', class: 'num', render: (r) => fmt.pct(r.availability_pct, 2) },
        { label: 'Devices', class: 'num', render: (r) => fmt.num(r.devices_seen) },
        { label: 'New', class: 'num', render: (r) => fmt.num(r.new_devices) },
        { label: 'Security', class: 'num', render: (r) => fmt.num(r.security_events) },
      ], rows.slice().reverse().slice(0, showAll ? undefined : 14), { class: 'stack-mobile', empty: 'No statistics for this period yet' }),
      rows.length > 14 ? h('button', { class: 'btn btn-small btn-ghost', style: { marginTop: '10px' }, onclick: () => { showAll = !showAll; drawStats(); } }, showAll ? 'Show fewer' : `Show all ${rows.length}`) : null);
  }

  function draw() {
    const daily = data.daily || [];
    const sum = (k) => daily.reduce((a, r) => a + (r[k] || 0), 0);
    const lat = daily.filter((r) => r.avg_latency_ms != null);
    const av = data.availability || {};
    const tile = (l, v, s2) => h('div', { class: 'stat-tile' }, stat(l, v, s2));
    put(clear(summary), 
      tile('Downloaded', fmt.bytes(sum('rx_bytes')), `Last ${days} days`),
      tile('Uploaded', fmt.bytes(sum('tx_bytes')), `Last ${days} days`),
      tile('Availability', fmt.pct(av.pct, 2), `${(av.outages || []).length} outage${(av.outages || []).length === 1 ? '' : 's'}`),
      tile('Average latency', lat.length ? fmt.ms(lat.reduce((a, r) => a + r.avg_latency_ms, 0) / lat.length) : '—', 'Daily mean'),
      tile('New devices', fmt.num(sum('new_devices')), `Last ${days} days`));

    const items = daily.map((r) => ({ label: r.date, short: r.date ? r.date.slice(5) : '', values: { rx: r.rx_bytes || 0, tx: r.tx_bytes || 0 } }));
    put(clear(bwBody), barChart({
      items: items.slice(-Math.min(items.length, 45)),
      series: [{ key: 'rx', label: 'Downloaded', color: 'accent' }, { key: 'tx', label: 'Uploaded', color: 'muted' }],
      format: fmt.bytes, height: 200, emptyText: 'No bandwidth history yet',
    }));

    const outages = av.outages || [];
    put(clear(availBody), 
      h('div', { class: 'row', style: { marginBottom: '12px' } }, h('span', { class: 'big-grade', style: { fontSize: '34px' } }, fmt.pct(av.pct, 2)), h('span', { class: 'muted small' }, 'of measured time online')),
      outages.length
        ? table([
          { label: 'Outage start', class: 'nowrap', render: (o) => fmt.dateTime(o.start) },
          { label: 'Duration', class: 'num', render: (o) => fmt.duration(o.seconds ?? (o.end - o.start)) },
        ], outages.slice().reverse().slice(0, 12))
        : empty('No outages recorded', 'Availability is measured only while NetIntel is running.'));

    speedChart.setData((data.speedtests || []).map((r) => ({ ts: r.ts, download_mbps: r.download_mbps, upload_mbps: r.upload_mbps })));

    put(clear(devEvBody), table([
      { label: 'When', class: 'nowrap', render: (e) => fmt.dateTime(e.ts) },
      { label: 'Device', render: (e) => e.device_name || e.device_id },
      { label: 'Event', render: (e) => fmt.title(e.kind) },
    ], (data.device_events || []).slice(0, 50), { onRow: (e) => openDevice(e.device_id), empty: 'No device events in this period' }));

    put(clear(newBody), table([
      { label: 'First seen', class: 'nowrap', render: (e) => fmt.dateTime(e.ts) },
      { label: 'Device', render: (e) => e.device_name || e.device_id },
      { label: 'Vendor', render: (e) => e.vendor || '—' },
    ], (data.new_devices || []).slice(0, 50), { onRow: (e) => openDevice(e.device_id), empty: 'No new devices in this period' }));

    put(clear(secBody), table([
      { label: 'When', class: 'nowrap', render: (e) => fmt.dateTime(e.ts) },
      { label: 'Severity', render: (e) => severity(e.severity) },
      { label: 'Event', render: (e) => e.title },
    ], (data.security_events || []).slice(0, 50), { onRow: (e) => e.device_id && openDevice(e.device_id), class: 'stack-mobile', empty: 'No security events in this period' }));

    drawStats();
  }

  async function load() {
    clear(err);
    if (!data) [summary, bwBody, availBody, devEvBody, newBody, secBody, statsBody].forEach((b) => put(clear(b), loading('')));
    try {
      data = await api.get(`/api/history?days=${days}`);
      draw();
    } catch (e) {
      put(clear(err), errorBox(e, load));
      if (!data) [summary, bwBody, availBody, devEvBody, newBody, secBody, statsBody].forEach((b) => clear(b));
    }
    exportCard.querySelectorAll('a.btn').forEach((a) => { a.href = a.href.replace(/days=\d+/, `days=${days}`); });
  }

  await load();
  return () => speedChart.destroy();
}
