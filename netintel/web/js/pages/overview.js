import { api, live } from '../api.js';
import {
  put, h, clear, fmt, fv, fact, factOk, card, stat, pageHeader, ring, severity, empty, errorBox, loading,
  openDevice, deviceCell, unavailableBox, poller, scanButton, requires, icon, statusDot,
} from '../components.js';
import { topology } from '../topology.js';

export async function render(root) {
  const head = pageHeader('Overview', 'Your network at a glance. Values are measured on this computer unless marked otherwise.');
  const tiles = h('div', { class: 'grid tiles' });
  const topoCard = card('Network map', { subtitle: 'Internet → Router → Devices. Select a device for its profile.' });
  const topoBody = h('div', null, loading());
  put(topoCard, topoBody);
  const secCard = card('Security', { actions: h('a', { href: '#/security', class: 'btn btn-small' }, 'Open') });
  const secBody = h('div', null, loading());
  put(secCard, secBody);
  const topCard = card('Top bandwidth', { subtitle: 'Per-device traffic' });
  const topBody = h('div', null, loading());
  put(topCard, topBody);
  const joinsCard = card('Recently joined', { actions: h('a', { href: '#/devices', class: 'btn btn-small' }, 'All devices') });
  const joinsBody = h('div', null, loading());
  put(joinsCard, joinsBody);
  const alertsCard = card('Alerts', { subtitle: 'Open security findings and suspicious activity' });
  const alertsBody = h('div', null, loading());
  put(alertsCard, alertsBody);
  const err = h('div');

  put(root, head, err, tiles,
    h('div', { class: 'grid g-wide' }, topoCard, h('div', { class: 'grid' }, secCard, alertsCard)),
    h('div', { class: 'grid g-2' }, topCard, joinsCard));

  // Tiles that update live
  const t = {
    devices: h('div', { class: 'stat-tile' }),
    down: h('div', { class: 'stat-tile' }),
    up: h('div', { class: 'stat-tile' }),
    internet: h('div', { class: 'stat-tile' }),
    latency: h('div', { class: 'stat-tile' }),
    wifi: h('div', { class: 'stat-tile' }),
  };
  put(tiles, ...Object.values(t));
  Object.values(t).forEach((el) => put(el, loading('')));

  let data = null;

  function renderLive(lv) {
    if (!lv) return;
    clear(t.down).append(stat(h('span', null, h('span', { class: 'arrow arrow-down' }, '↓'), 'Download now'), fmt.bits(lv.rx_bps), `Interface ${lv.interface || '—'} · this computer`));
    clear(t.up).append(stat(h('span', null, h('span', { class: 'arrow arrow-up' }, '↑'), 'Upload now'), fmt.bits(lv.tx_bps), `${fmt.bytes(lv.rx_total)} ↓ · ${fmt.bytes(lv.tx_total)} ↑ since start`));
    const up = lv.internet_up;
    clear(t.internet).append(stat('Internet', h('span', { class: 'dot-wrap' }, h('span', { class: `dot ${up === true ? 'dot-good pulse' : up === false ? 'dot-bad' : 'dot-unknown'}` }), up === true ? 'Online' : up === false ? 'Offline' : 'Checking…'),
      lv.stability != null ? `Stability ${Math.round(lv.stability)}/100` : 'Stability not measured yet', { class: up === false ? 'alert' : '' }));
    clear(t.latency).append(stat('Latency', fmt.ms(lv.latency_internet_ms),
      [lv.jitter_ms != null ? `Jitter ${fmt.ms(lv.jitter_ms)}` : null, lv.loss_pct != null ? `Loss ${fmt.pct(lv.loss_pct)}` : null, lv.latency_gateway_ms != null ? `Router ${fmt.ms(lv.latency_gateway_ms)}` : null].filter(Boolean).join(' · ') || 'Waiting for first measurement',
      { class: lv.loss_pct > 2 ? 'alert' : '' }));
  }

  function renderData(d) {
    data = d;
    clear(err);
    const dv = d.devices || {};
    clear(t.devices).append(stat('Connected devices', h('span', null, fmt.num(dv.online), h('span', { class: 'unit' }, `/ ${fmt.num(dv.total)}`)),
      [dv.unknown ? `${dv.unknown} unknown` : null, dv.new_24h ? `${dv.new_24h} new in 24 h` : null].filter(Boolean).join(' · ') || 'Online / known'));
    const sig = d.wifi_signal;
    const rssi = d.wifi_rssi;
    clear(t.wifi).append(stat('Wi-Fi signal',
      factOk(sig) ? fact(sig, { format: (v) => `${Math.round(v)}%` }) : (factOk(rssi) ? fact(rssi, { format: (v) => `${v} dBm` }) : fact(sig || { status: 'unavailable', value: null, note: 'No Wi-Fi data' })),
      factOk(rssi) ? `${fv(rssi)} dBm RSSI` : null));
    renderLive(d.live);

    // Topology
    put(clear(topoBody), topology(d.topology));
    const nDev = (d.topology && d.topology.nodes || []).filter((n) => n.kind === 'device').length;
    if (!nDev) {
      put(topoBody, h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '6px' } },
        scanButton('discovery', 'Run a discovery scan', () => refresh(), 'btn btn-primary'), requires('active')));
    }

    // Security
    const sec = d.security || {};
    put(clear(secBody), h('div', { class: 'score-row' },
      ring(sec.score, { caption: sec.grade ? `Grade ${sec.grade}` : 'Not assessed', label: `Security score ${sec.score ?? 'unknown'}` }),
      h('div', { class: 'stack', style: { gap: '6px' } },
        h('div', null, h('b', null, fmt.num(sec.open_findings ?? 0)), ' open findings'),
        sec.highest ? h('div', null, 'Highest: ', severity(sec.highest)) : h('div', { class: 'muted small' }, 'No open findings'),
        sec.score == null ? h('div', { class: 'muted small' }, 'Run an assessment from the Security Center.') : null)));

    // Top devices
    const top = d.top_devices || {};
    clear(topBody);
    if (!top.available) {
      put(topBody, unavailableBox(top.reason || 'Per-device bandwidth is not available with the current data sources.', null, [requires('router'), requires('agent')]));
    } else if (!top.items || !top.items.length) {
      put(topBody, empty('No traffic recorded yet'));
    } else {
      const max = Math.max(...top.items.map((i) => (i.rx_bps || 0) + (i.tx_bps || 0)), 1);
      put(topBody, h('div', { class: 'list' }, top.items.slice(0, 6).map((it) => h('div', { class: 'list-item clickable', onclick: () => openDevice(it.id) },
        h('div', { class: 'li-body' }, h('div', { class: 'li-title' }, it.name || it.id),
          h('div', { class: 'meter', style: { marginTop: '6px' } }, h('div', { class: 'meter-fill', style: { width: `${(((it.rx_bps || 0) + (it.tx_bps || 0)) / max) * 100}%` } }))),
        h('div', { class: 'li-meta' }, `↓ ${fmt.bits(it.rx_bps)}`, h('br'), `↑ ${fmt.bits(it.tx_bps)}`)))));
    }

    // Joins
    const joins = d.recent_joins || [];
    put(clear(joinsBody), joins.length
      ? h('div', { class: 'list' }, joins.slice(0, 7).map((j) => h('div', { class: 'list-item clickable', onclick: () => openDevice(j.device_id) },
        h('div', { class: 'li-icon' }, icon('unknown', 18)),
        h('div', { class: 'li-body' }, h('div', { class: 'li-title' }, j.name || j.device_id), h('div', { class: 'li-sub' }, fmt.title(j.kind || 'joined'))),
        h('div', { class: 'li-meta' }, fmt.rel(j.ts)))))
      : empty('No recent joins', 'Devices that join or leave will appear here once discovery has run for a while.'));

    // Alerts
    const alerts = d.alerts || [];
    put(clear(alertsBody), alerts.length
      ? h('div', { class: 'list' }, alerts.slice(0, 6).map((a) => h('div', { class: `list-item ${a.device_id ? 'clickable' : ''}`, onclick: a.device_id ? () => openDevice(a.device_id) : null },
        h('div', { class: 'li-body' }, h('div', { class: 'li-title' }, a.title), h('div', { class: 'li-sub' }, fmt.rel(a.ts))),
        severity(a.severity))))
      : empty('No alerts', 'Nothing suspicious has been detected with the data sources available.'));
  }

  async function refresh() {
    try {
      renderData(await api.get('/api/overview'));
    } catch (e) {
      put(clear(err), errorBox(e, refresh));
      if (!data) {
        Object.values(t).forEach((el) => put(clear(el), stat('—', '—')));
        [topoBody, secBody, topBody, joinsBody, alertsBody].forEach((b) => put(clear(b), empty('Not loaded')));
      }
    }
  }

  await refresh();
  const offLive = live.on('live', renderLive);
  const offDev = live.on('device_event', () => refresh());
  const stop = poller(refresh, 15000);
  return () => { offLive(); offDev(); stop(); };
}
