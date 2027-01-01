import { api } from '../api.js';
import {
  put, h, clear, fmt, card, pageHeader, table, empty, errorBox, loading, openDevice, requires,
  unavailableBox, poller, pill, severity, segmented,
} from '../components.js';

const KIND_LABEL = { streaming: 'Video streaming', gaming: 'Gaming', conferencing: 'Video conferencing', sync: 'Background sync', cloud: 'Cloud platform', social: 'Social', ads: 'Ads & tracking' };

export async function render(root) {
  const head = pageHeader('Network Activity', 'What devices are doing on the network — limited to what can honestly be observed.');
  const levels = h('div', { class: 'grid g-2' });
  const indicators = card('Activity indicators', { subtitle: 'Streaming, gaming, calls and sync inferred from DNS lookups and connections' });
  const indBody = h('div', null, loading());
  put(indicators, indBody);
  const unusual = card('Unusual outbound activity');
  const unBody = h('div', null, loading());
  put(unusual, unBody);
  const host = card('Active connections from this computer', { subtitle: 'Read from the operating system’s socket table' });
  const hostBody = h('div', null, loading());
  put(host, hostBody);
  const dns = card('DNS queries', { pills: requires('dns') });
  const dnsBody = h('div', null, loading());
  put(dns, dnsBody);
  const tl = card('Timeline');
  const tlBody = h('div', null, loading());
  put(tl, tlBody);
  const err = h('div');
  put(root, head, err, levels, h('div', { class: 'grid g-2' }, indicators, unusual), host, dns, tl);

  let hostFilter = 'established';
  let data = null;

  function capList(items, ok) {
    return h('ul', { class: 'check-list' }, (items || []).map((t) => h('li', null, h('span', { class: `mark ${ok ? 'mark-yes' : 'mark-no'}` }, ok ? '✓' : '–'), h('span', null, t))));
  }

  function drawLevels(d) {
    const lv = d.levels || {};
    const net = lv.network || {};
    const ag = lv.agent || {};
    put(clear(levels), 
      card(null, { class: 'level-card' },
        h('div', { class: 'row-between', style: { marginBottom: '8px' } }, h('h3', null, 'A · Network-only intelligence'), pill('No install needed', 'accent')),
        h('p', { class: 'small muted', style: { marginBottom: '10px' } }, 'From discovery, the router, DNS monitoring and this computer’s own traffic. It cannot see apps, screens, browser tabs or processes on other devices.'),
        net.available && net.available.length ? capList(net.available, true) : null,
        net.unavailable && net.unavailable.length ? h('div', { style: { marginTop: '8px' } }, h('div', { class: 'small muted', style: { marginBottom: '2px' } }, 'Not available right now:'), capList(net.unavailable, false)) : null),
      card(null, { class: 'level-card' },
        h('div', { class: 'row-between', style: { marginBottom: '8px' } }, h('h3', null, 'B · Device-agent intelligence'), requires('agent')),
        h('p', { class: 'small muted', style: { marginBottom: '10px' } }, `An optional agent you install on devices you own or administer. ${ag.connected_agents ? `${ag.connected_agents} agent${ag.connected_agents === 1 ? '' : 's'} connected.` : 'No agents connected yet.'}`),
        capList(ag.provides || ['Running applications', 'Active processes', 'Established connections per app', 'Application-level bandwidth (where the OS exposes it)', 'CPU and memory usage', 'System information'], !!ag.connected_agents),
        !ag.connected_agents ? h('a', { class: 'btn btn-small', href: '#/settings', style: { marginTop: '12px' } }, 'Set up an agent') : null));
  }

  function drawIndicators(d) {
    const items = d.indicators || [];
    put(clear(indBody), items.length
      ? h('div', { class: 'list' }, items.map((i) => h('div', { class: `list-item ${i.device_id ? 'clickable' : ''}`, onclick: i.device_id ? () => openDevice(i.device_id) : null },
        h('div', { class: 'li-body' },
          h('div', { class: 'li-title' }, `${KIND_LABEL[i.kind] || fmt.title(i.kind)} · ${i.service || 'unknown service'}`),
          h('div', { class: 'li-sub' }, [i.device_name || i.device_id, i.evidence].filter(Boolean).join(' — '))),
        h('div', { class: 'li-meta' }, pill(`${(i.source || '').toUpperCase()} · inferred`), h('div', { class: 'small muted', style: { marginTop: '4px' } }, fmt.rel(i.last_ts))))))
      : empty('No activity indicators yet', 'Indicators appear from this computer’s connections, the DNS logger or connected agents. They are inferred from destinations, not from content.'));
    const un = d.unusual || [];
    put(clear(unBody), un.length
      ? h('div', { class: 'list' }, un.map((u) => h('div', { class: `list-item ${u.device_id ? 'clickable' : ''}`, onclick: u.device_id ? () => openDevice(u.device_id) : null },
        h('div', { class: 'li-body' }, h('div', { class: 'li-title', style: { whiteSpace: 'normal' } }, u.text), u.evidence ? h('div', { class: 'li-sub', style: { whiteSpace: 'normal' } }, Array.isArray(u.evidence) ? u.evidence.join('; ') : u.evidence) : null),
        severity(u.severity || 'low'))))
      : empty('Nothing unusual detected', 'No unusual outbound activity was reported from the data sources currently available. Coverage grows with the DNS logger, router access and agents.'));
  }

  function drawHost(d) {
    const hs = d.host || {};
    const conns = (hs.connections || []).filter((c) => hostFilter === 'all' || (c.status || '').toUpperCase() === 'ESTABLISHED' || (c.proto || '').toLowerCase() === 'udp');
    put(clear(hostBody), 
      h('div', { class: 'row-between', style: { marginBottom: '10px' } },
        h('span', { class: 'small muted' }, hs.note || `${(hs.connections || []).length} sockets`),
        segmented([['established', 'Established'], ['all', 'All sockets']], hostFilter, (v) => { hostFilter = v; drawHost(data); })),
      table([
        { label: 'Process', primary: true, render: (c) => h('div', null, h('div', { class: 'cell-main' }, c.process || '—'), c.pid ? h('div', { class: 'cell-sub' }, `PID ${c.pid}`) : null) },
        { label: 'Remote', render: (c) => h('div', null, h('div', { class: 'mono small' }, c.rhost || c.raddr || '—'), c.rhost && c.raddr ? h('div', { class: 'cell-sub mono' }, c.raddr) : null) },
        { label: 'Port', class: 'num', render: (c) => (c.rport != null ? String(c.rport) : '—') },
        { label: 'Proto', render: (c) => (c.proto || '').toUpperCase() },
        { label: 'State', render: (c) => c.status || '—' },
        { label: 'Service', render: (c) => (c.service ? h('span', null, c.service, c.category ? h('span', { class: 'cell-sub' }, ` · ${fmt.title(c.category)}`) : null) : '—') },
      ], conns.slice(0, 200), { class: 'stack-mobile', empty: 'No active connections reported. On some systems listing other processes’ sockets needs administrator rights.' }));
  }

  function drawDns(d) {
    const dn = d.dns || {};
    clear(dnsBody);
    if (!dn.enabled) {
      put(dnsBody, unavailableBox(dn.reason || 'DNS monitoring is off.', dn.how_to_enable || [
        'Turn on the DNS logger in Settings.',
        'Point a device’s DNS server at this computer (or set it as the router’s DHCP DNS server for the whole network).',
        'Alternatively, connect a router or Pi-hole that exposes query logs.',
      ]));
      return;
    }
    put(dnsBody, h('div', { class: 'row small muted', style: { marginBottom: '10px' } }, 'Source: ', pill(dn.source || 'logger')),
      h('div', { class: 'grid g-wide' },
        table([
          { label: 'Time', class: 'nowrap', render: (q) => fmt.time(q.ts) },
          { label: 'Device', render: (q) => q.device_name || q.client_ip },
          { label: 'Query', render: (q) => h('span', { class: 'mono small' }, q.qname) },
          { label: 'Type', render: (q) => q.qtype || '—' },
          { label: 'Service', render: (q) => q.service || '—' },
        ], (dn.recent || []).slice(0, 100), { onRow: (q) => q.device_id && openDevice(q.device_id), class: 'stack-mobile', empty: 'No queries logged yet' }),
        table([
          { label: 'Top domains', render: (r) => h('span', { class: 'mono small' }, r.domain) },
          { label: 'Count', class: 'num', render: (r) => fmt.num(r.count) },
        ], (dn.top || []).slice(0, 20), { empty: 'No data' })));
  }

  function drawTimeline(d) {
    const items = d.timeline || [];
    put(clear(tlBody), items.length
      ? h('ul', { class: 'timeline' }, items.slice(0, 60).map((e) => h('li', { class: e.severity && e.severity !== 'info' ? 'sev-li' : '' },
        h('div', null, e.device_id ? h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); openDevice(e.device_id); } }, e.text) : e.text),
        h('div', { class: 'tl-time' }, `${fmt.dateTime(e.ts)} · ${fmt.title(e.kind)}`))))
      : empty('No activity recorded yet'));
  }

  async function refresh() {
    try {
      data = await api.get('/api/activity');
      clear(err);
      drawLevels(data); drawIndicators(data); drawHost(data); drawDns(data); drawTimeline(data);
    } catch (e) {
      put(clear(err), errorBox(e, refresh));
      if (!data) [levels, indBody, unBody, hostBody, dnsBody, tlBody].forEach((b) => clear(b));
    }
  }
  await refresh();
  return poller(refresh, 8000);
}
