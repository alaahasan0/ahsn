import { api, live } from '../api.js';
import {
  put, h, clear, fmt, card, stat, pageHeader, segmented, errorBox, loading, table, openDevice,
  unavailableBox, requires, poller, pill,
} from '../components.js';
import { timeChart } from '../charts.js';

const RANGES = { '1m': 60, '5m': 300, '1h': 3600, '24h': 86400 };

export async function render(root) {
  let range = '5m';
  const head = pageHeader('Live Traffic', 'Interface throughput and connection quality measured on this computer, updated every second.',
    segmented([['1m', '1 min'], ['5m', '5 min'], ['1h', '1 hour'], ['24h', '24 hours']], range, (v) => { range = v; loadHistory(); }));

  const hero = h('div', { class: 'card' });
  const quality = h('div', { class: 'grid tiles' });
  const tf = card('Throughput', { subtitle: 'This computer’s network interface (all traffic in and out of it)' });
  const tfChart = timeChart({
    label: 'Throughput chart',
    series: [
      { key: 'rx_bps', label: 'Download', color: 'accent', area: true, format: (v) => fmt.bits(v) },
      { key: 'tx_bps', label: 'Upload', color: 'muted', format: (v) => fmt.bits(v) },
    ],
    yFormat: (v) => fmt.bits(v, 0).replace(' ', ' '),
    height: 240, gapSec: 30, emptyText: 'Collecting samples…',
  });
  put(tf, tfChart.el);
  const qc = card('Latency, jitter & loss', { subtitle: `Round-trip time to the internet test target` });
  const qChart = timeChart({
    label: 'Latency chart',
    series: [
      { key: 'latency_ms', label: 'Latency', color: 'accent', format: (v) => fmt.ms(v) },
      { key: 'jitter_ms', label: 'Jitter', color: 'muted', format: (v) => fmt.ms(v) },
      { key: 'dns_ms', label: 'DNS lookup', color: 'muted', dashed: true, format: (v) => fmt.ms(v) },
    ],
    yFormat: (v) => `${Math.round(v)} ms`, height: 200, gapSec: 60, emptyText: 'Collecting samples…',
  });
  const lossChart = timeChart({
    label: 'Packet loss chart',
    series: [{ key: 'loss_pct', label: 'Packet loss', color: 'alert', area: true, format: (v) => fmt.pct(v) }],
    yFormat: (v) => `${Math.round(v)}%`, height: 110, gapSec: 60, emptyText: 'No loss data yet', yDefaultMax: 5,
  });
  put(qc, qChart.el, h('div', { style: { height: '14px' } }), lossChart.el);

  const perDev = card('Bandwidth per device', { subtitle: 'Only shown when a real per-device data source exists' });
  const perDevBody = h('div', null, loading());
  put(perDev, perDevBody);
  const histErr = h('div');

  put(root, head, hero, quality, histErr, tf, qc, perDev);

  function drawLive(lv) {
    put(clear(hero), 
      h('div', { class: 'row-between' },
        h('div', { class: 'hero-speeds' },
          stat(h('span', null, h('span', { class: 'arrow arrow-down' }, '↓'), 'Download'), fmt.bits(lv.rx_bps), `Total ${fmt.bytes(lv.rx_total)}`, { class: 'big' }),
          stat(h('span', null, h('span', { class: 'arrow arrow-up' }, '↑'), 'Upload'), fmt.bits(lv.tx_bps), `Total ${fmt.bytes(lv.tx_total)}`, { class: 'big' })),
        h('div', { class: 'stack', style: { gap: '6px' } },
          h('span', { class: 'dot-wrap' }, h('span', { class: `dot ${lv.internet_up === true ? 'dot-good pulse' : lv.internet_up === false ? 'dot-bad' : 'dot-unknown'}` }),
            lv.internet_up === true ? 'Internet available' : lv.internet_up === false ? 'Internet unavailable' : 'Checking internet…'),
          h('span', { class: 'small muted' }, `Interface ${lv.interface || '—'}${lv.counters_since ? ` · totals since ${fmt.time(lv.counters_since)}` : ''}`))),
      h('p', { class: 'small muted', style: { marginTop: '12px' } }, 'These are the interface counters of the computer running NetIntel, not of the whole network. See “Bandwidth per device” below for what is and isn’t visible.'));

    const tile = (label, value, sub, alert) => h('div', { class: 'stat-tile' }, stat(label, value, sub, { class: alert ? 'alert' : '' }));
    put(clear(quality), 
      tile('Latency (internet)', fmt.ms(lv.latency_internet_ms), 'Round-trip to test target'),
      tile('Latency (router)', fmt.ms(lv.latency_gateway_ms), 'Round-trip to default gateway'),
      tile('Jitter', fmt.ms(lv.jitter_ms), 'Variation between pings', lv.jitter_ms > 30),
      tile('Packet loss', fmt.pct(lv.loss_pct), 'Recent window', lv.loss_pct > 1),
      tile('DNS response', fmt.ms(lv.dns_ms), 'Configured resolver', lv.dns_ms > 150),
      tile('Stability', lv.stability != null ? `${Math.round(lv.stability)}` : '—', 'Score out of 100 (latency, jitter, loss, uptime)', lv.stability != null && lv.stability < 60));
  }

  function pointFromLive(lv) {
    return { ts: lv.ts, rx_bps: lv.rx_bps, tx_bps: lv.tx_bps, latency_ms: lv.latency_internet_ms, jitter_ms: lv.jitter_ms, loss_pct: lv.loss_pct, dns_ms: lv.dns_ms };
  }

  let lastQualityTs = 0;
  function appendLive(lv) {
    drawLive(lv);
    const p = pointFromLive(lv);
    const max = RANGES[range];
    if (range === '1m' || range === '5m') {
      tfChart.push({ ts: p.ts, rx_bps: p.rx_bps, tx_bps: p.tx_bps }, max);
      // Quality metrics change at the quality interval; avoid flat duplicate points every second.
      if (p.ts - lastQualityTs >= 4) {
        lastQualityTs = p.ts;
        qChart.push(p, max);
        lossChart.push(p, max);
      }
    }
  }

  async function loadHistory() {
    clear(histErr);
    try {
      const data = await api.get(`/api/live/history?range=${range}`);
      const pts = data.points || [];
      tfChart.setData(pts);
      const q = pts.filter((p) => p.latency_ms != null || p.loss_pct != null || p.dns_ms != null);
      qChart.setData(q);
      lossChart.setData(q);
    } catch (e) {
      put(histErr, errorBox(e, loadHistory));
    }
  }

  async function loadPerDevice() {
    try {
      const d = await api.get('/api/traffic/per-device');
      clear(perDevBody);
      if (!d.available) {
        put(perDevBody, unavailableBox(d.reason || 'No per-device traffic source is available.', d.how_to_enable, [requires('router'), requires('agent')]),
          h('p', { class: 'small muted', style: { marginTop: '10px' } }, 'NetIntel does not estimate or invent per-device numbers from total interface traffic.'));
        return;
      }
      put(perDevBody, h('div', { class: 'row small muted', style: { marginBottom: '8px' } }, 'Source: ', pill(d.source || 'unknown')),
        table([
          { label: 'Device', primary: true, render: (r) => r.name || r.id },
          { label: 'Down now', class: 'num', render: (r) => fmt.bits(r.rx_bps) },
          { label: 'Up now', class: 'num', render: (r) => fmt.bits(r.tx_bps) },
          { label: 'Downloaded', class: 'num', render: (r) => fmt.bytes(r.rx_bytes) },
          { label: 'Uploaded', class: 'num', render: (r) => fmt.bytes(r.tx_bytes) },
          { label: 'Via', render: (r) => r.source || '—' },
        ], (d.items || []).slice().sort((a, b) => ((b.rx_bps || 0) + (b.tx_bps || 0)) - ((a.rx_bps || 0) + (a.tx_bps || 0))), { onRow: (r) => openDevice(r.id), class: 'stack-mobile', empty: 'No traffic recorded yet' }));
    } catch (e) {
      put(clear(perDevBody), errorBox(e, loadPerDevice));
    }
  }

  put(hero, loading());
  try { drawLive(await api.get('/api/live')); } catch (e) { put(clear(hero), errorBox(e)); }
  await Promise.all([loadHistory(), loadPerDevice()]);
  const off = live.on('live', appendLive);
  const stopHist = poller(() => { if (range === '1h' || range === '24h') return loadHistory(); return null; }, 30000);
  const stopDev = poller(loadPerDevice, 10000);
  return () => { off(); stopHist(); stopDev(); tfChart.destroy(); qChart.destroy(); lossChart.destroy(); };
}
