// Device intelligence profile, shown in a slide-over panel from any page.

import { api } from '../api.js';
import {
  catLabel, put, h, clear, fmt, fv, fact, factList, card, table, empty, errorBox, loading, icon, deviceName,
  riskPill, pill, severity, requires, unavailableBox, closeDevice, toggle, toast, meter, statusDot,
} from '../components.js';

const CATEGORIES = ['phone', 'tablet', 'laptop', 'desktop', 'computer', 'tv', 'streamer', 'speaker', 'camera', 'printer', 'iot', 'console', 'nas', 'router', 'access_point', 'wearable', 'hub', 'unknown'];

export function renderDevicePanel(panel, id) {
  let alive = true;
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Close device profile', onclick: closeDevice }, '✕');
  put(panel, h('div', { class: 'panel-head' }, h('div', { class: 'li-icon' }, icon('unknown', 22)), h('div', { style: { flex: '1', minWidth: '0' } }, h('div', { class: 'panel-title' }, 'Device')), closeBtn),
    h('div', { class: 'panel-body' }, loading()));

  async function load() {
    try {
      const data = await api.get(`/api/devices/${encodeURIComponent(id)}`);
      if (alive) draw(data);
    } catch (e) {
      if (!alive) return;
      const body = panel.querySelector('.panel-body');
      put(clear(body), e.status === 404 ? empty('Device not found', 'It may have been forgotten or the link is out of date.') : errorBox(e, load));
    }
  }

  function draw(data) {
    const d = data.device;
    clear(panel);
    const cat = fv(d.category) || 'unknown';
    put(panel, h('div', { class: 'panel-head' },
      h('div', { class: `li-icon ${d.risk && ['high', 'critical'].includes(d.risk.level) ? 'alert' : ''}` }, icon(cat, 22)),
      h('div', { style: { flex: '1', minWidth: '0' } },
        h('div', { class: 'panel-title' }, deviceName(d)),
        h('div', { class: 'row small muted', style: { gap: '8px', marginTop: '2px' } },
          statusDot(d.online ? 'good' : 'off', d.online ? 'Online' : `Offline · seen ${fmt.rel(d.last_seen)}`),
          d.ip ? h('span', { class: 'mono' }, d.ip) : null,
          d.is_self ? pill('This computer', 'accent') : null,
          d.is_gateway ? pill('Gateway') : null)),
      closeBtn));

    const body = h('div', { class: 'panel-body' });
    put(panel, body);

    // Label / known / category override
    const labelInput = h('input', { class: 'input', value: d.label || '', placeholder: deviceName(d), 'aria-label': 'Device label', maxlength: '80' });
    const catSel = h('select', { class: 'input', 'aria-label': 'Category override' },
      h('option', { value: '' }, 'Automatic'),
      CATEGORIES.map((c) => h('option', { value: c, selected: d.category && d.category.source === 'user' && fv(d.category) === c }, catLabel(c))));
    const save = async (patch) => {
      try {
        await api.patch(`/api/devices/${encodeURIComponent(id)}`, patch);
        toast('Saved', 'ok', 1800);
        document.dispatchEvent(new CustomEvent('device-updated'));
        load();
      } catch (e) { toast(e.detail || e.message, 'error'); }
    };
    labelInput.addEventListener('change', () => save({ label: labelInput.value.trim() || null }));
    catSel.addEventListener('change', () => save({ category: catSel.value || null }));
    put(body, card(null, {},
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', null, 'Your label'), labelInput),
        h('div', { class: 'field' }, h('label', null, 'Category'), catSel)),
      h('div', { class: 'setting', style: { borderTop: '1px solid var(--border)', marginTop: '14px', paddingTop: '14px' } },
        h('div', { class: 'setting-text' }, h('div', { class: 'setting-title' }, 'Known device'), h('div', { class: 'setting-desc' }, 'Known devices are not reported as “unknown device” findings.')),
        h('div', { class: 'setting-control' }, toggle(d.known, (v) => save({ known: v }), 'Known device')))));

    // Identity
    const names = d.names || {};
    put(body, card('Identity', {},
      factList([
        ['Hostname', d.hostname],
        ...Object.entries(names).filter(([, v]) => v).map(([k, v]) => [`Name (${k.toUpperCase()})`, v]),
        ['IPv4', d.ip ? h('span', { class: 'mono' }, d.ip) : '—'],
        d.ipv6 && d.ipv6.length ? ['IPv6', h('span', { class: 'mono small' }, d.ipv6.join('\n'))] : null,
        ['MAC', h('span', null, h('span', { class: 'mono' }, d.mac || '—'), d.randomized_mac ? h('span', null, ' ', pill('Private / randomised')) : null)],
        ['Vendor', d.vendor],
        ['Model', d.model],
        ['Operating system', d.os],
        ['Category', d.category, { format: catLabel }],
        ['Possible role', d.role],
        ['Connection', d.connection_type],
        ['Wi-Fi band', d.wifi_band],
        ['Access point', d.access_point],
        ['First seen', fmt.dateTime(d.first_seen)],
        ['Last seen', fmt.dateTime(d.last_seen)],
        ['Seen via', (d.sources || []).join(', ') || '—'],
      ]),
      d.randomized_mac ? h('p', { class: 'small muted', style: { marginTop: '12px' } }, 'This device uses a private (locally administered) MAC address, so its manufacturer cannot be identified from the address. Modern phones, tablets and laptops do this by default on each Wi-Fi network.') : null));

    // Classification
    const cl = d.classification || {};
    put(body, card('Classification evidence', { subtitle: 'How NetIntel decided what this device is.' },
      h('div', { class: 'row', style: { marginBottom: '10px' } }, h('span', { class: 'small muted' }, 'Confidence'), h('div', { style: { flex: '1' } }, meter(cl.confidence || 0)), h('b', null, `${Math.round((cl.confidence || 0) * 100)}%`)),
      cl.evidence && cl.evidence.length ? h('ul', { class: 'unavail-list', style: { marginTop: '0' } }, cl.evidence.map((e) => h('li', null, e))) : h('p', { class: 'small muted' }, 'No classification evidence collected yet.'),
      cl.uncertain_reason ? h('div', { class: 'notice', style: { marginTop: '12px' } }, h('div', null, h('strong', null, 'Why it is uncertain: '), cl.uncertain_reason)) : null));

    // Ports & services
    put(body, card('Open ports & services', { pills: requires('active') },
      d.ports && d.ports.length
        ? table([
          { label: 'Port', class: 'nowrap', render: (p) => h('span', { class: 'mono' }, `${p.port}/${p.proto || 'tcp'}`) },
          { label: 'Service', render: (p) => p.service || '—' },
          { label: 'Banner', render: (p) => (p.banner ? h('span', { class: 'mono small' }, p.banner) : '—') },
        ], d.ports)
        : empty('No open ports recorded', 'Run a port & service scan (with consent) to check the common ports on this device.'),
      d.services && d.services.length
        ? h('div', { style: { marginTop: '14px' } }, h('div', { class: 'section-title', style: { marginBottom: '8px' } }, 'Announced services'),
          table([
            { label: 'Service', render: (s) => h('span', { class: 'mono small' }, s.type) },
            { label: 'Name', render: (s) => s.name || '—' },
            { label: 'Source', render: (s) => (s.source || '').toUpperCase() },
          ], d.services))
        : null));

    // Risk
    const findings = data.findings || [];
    put(body, card('Risk assessment', { pills: riskPill(d.risk && d.risk.level) },
      h('div', { class: 'row', style: { marginBottom: '10px' } }, h('span', { class: 'small muted' }, 'Device risk score'), h('div', { style: { flex: '1' } }, meter((d.risk?.score || 0) / 100, { alert: true })), h('b', null, d.risk?.score != null ? `${d.risk.score}/100` : '—')),
      findings.length
        ? h('div', { class: 'list' }, findings.map((f) => h('div', { class: 'list-item' },
          h('div', { class: 'li-body' }, h('div', { class: 'li-title', style: { whiteSpace: 'normal' } }, f.title), h('div', { class: 'li-sub', style: { whiteSpace: 'normal' } }, f.recommendation || '')),
          severity(f.severity))))
        : h('p', { class: 'small muted' }, 'No findings for this device.')));

    // Traffic
    const tr = data.traffic || {};
    put(body, card('Bandwidth', {},
      tr.available
        ? h('div', { class: 'kv-inline' }, h('span', null, 'Downloaded ', h('b', null, fmt.bytes(tr.rx_bytes))), h('span', null, 'Uploaded ', h('b', null, fmt.bytes(tr.tx_bytes))))
        : unavailableBox(tr.reason || 'Per-device traffic is not visible from this computer: on a switched or Wi-Fi network it only sees its own traffic.', null, [requires('router'), requires('agent')])));

    // DNS
    const dns = data.dns || {};
    put(body, card('DNS activity', { subtitle: 'Domains this device looked up', pills: requires('dns') },
      dns.available
        ? (dns.top_domains && dns.top_domains.length
          ? table([
            { label: 'Domain', render: (r) => h('span', { class: 'mono small' }, r.domain) },
            { label: 'Service', render: (r) => r.service || '—' },
            { label: 'Category', render: (r) => (r.category ? fmt.title(r.category) : '—') },
            { label: 'Queries', class: 'num', render: (r) => fmt.num(r.count) },
          ], dns.top_domains.slice(0, 15))
          : empty('No DNS queries logged for this device yet'))
        : unavailableBox(dns.reason || 'DNS queries are only visible when this device uses the NetIntel DNS logger (or a router/Pi-hole that exposes query logs).')));

    // Agent
    const ag = data.agent;
    put(body, card('Device agent', { subtitle: 'Applications, processes and per-app bandwidth', pills: requires('agent') },
      ag ? agentView(ag)
        : unavailableBox('A router or network scanner cannot see which apps are open on another device, its screen, browser tabs or processes. That needs the optional NetIntel agent, installed by you on a device you own or administer.',
          ['Generate a pairing token in Settings → Device agent.', 'Run the agent on this device with the command shown.', 'It reports running apps, processes, connections, CPU and memory to this dashboard only.'])));

    // History
    const events = data.events || [];
    put(body, card('History', { subtitle: 'Joins, departures and changes' },
      events.length
        ? h('ul', { class: 'timeline' }, events.slice(0, 40).map((e) => h('li', { class: e.kind === 'left' ? 'muted-li' : '' },
          h('div', null, fmt.title(e.kind), e.detail ? h('span', { class: 'muted' }, ` — ${typeof e.detail === 'string' ? e.detail : JSON.stringify(e.detail)}`) : null),
          h('div', { class: 'tl-time' }, fmt.dateTime(e.ts)))))
        : empty('No history yet')));

    // Forget
    const forget = h('button', { class: 'btn btn-danger btn-small' }, 'Forget this device');
    forget.addEventListener('click', async () => {
      if (!window.confirm(`Forget ${deviceName(d)}? Its history in NetIntel will be deleted. It will reappear if it is discovered again.`)) return;
      try { await api.del(`/api/devices/${encodeURIComponent(id)}`); toast('Device forgotten', 'ok'); document.dispatchEvent(new CustomEvent('device-updated')); closeDevice(); } catch (e) { toast(e.detail || e.message, 'error'); }
    });
    put(body, h('div', { class: 'row' }, forget));
  }

  load();
  return () => { alive = false; };
}

export function agentView(ag) {
  const sys = ag.system || {};
  const mem = ag.mem || {};
  const procs = (ag.processes || []).slice().sort((a, b) => (b.cpu_pct || 0) - (a.cpu_pct || 0)).slice(0, 12);
  const bw = ag.app_bandwidth || {};
  return h('div', { class: 'stack' },
    h('div', { class: 'kv-inline' },
      h('span', null, 'Reported ', h('b', null, fmt.rel(ag.ts))),
      ag.cpu_pct != null ? h('span', null, 'CPU ', h('b', null, fmt.pct(ag.cpu_pct, 0))) : null,
      mem.percent != null ? h('span', null, 'Memory ', h('b', null, fmt.pct(mem.percent, 0))) : null),
    Object.keys(sys).length ? factList(Object.entries(sys).slice(0, 10).map(([k, v]) => [fmt.title(k), v])) : null,
    h('div', { class: 'section-title' }, 'Top processes'),
    table([
      { label: 'Process', render: (p) => p.name },
      { label: 'CPU', class: 'num', render: (p) => fmt.pct(p.cpu_pct, 1) },
      { label: 'Memory', class: 'num', render: (p) => fmt.pct(p.mem_pct, 1) },
      { label: 'Connections', class: 'num', render: (p) => fmt.num(p.connections) },
    ], procs, { empty: 'No processes reported' }),
    h('div', { class: 'section-title' }, 'Per-application bandwidth'),
    bw.available
      ? table([
        { label: 'Application', render: (r) => r.name },
        { label: 'Down', class: 'num', render: (r) => fmt.bytes(r.rx_bytes) },
        { label: 'Up', class: 'num', render: (r) => fmt.bytes(r.tx_bytes) },
      ], (bw.items || []).slice(0, 12), { empty: 'No application traffic reported' })
      : unavailableBox(bw.reason || 'This device’s operating system does not expose per-application byte counters to the agent.'));
}
