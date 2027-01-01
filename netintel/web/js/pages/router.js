import { api, watchJob } from '../api.js';
import {
  put, h, clear, fmt, fv, fact, factList, card, pageHeader, table, empty, errorBox, loading, requires,
  unavailableBox, toast, pill, statusDot, isFact,
} from '../components.js';

const DATA_LABELS = {
  clients: 'Connected clients list', dhcp_leases: 'DHCP leases', arp: 'ARP table', wifi_clients: 'Wi-Fi clients',
  guest_network: 'Guest network', port_forwards: 'Port forwarding', upnp_status: 'UPnP status', dns_config: 'DNS configuration',
  firewall: 'Firewall status', firmware: 'Firmware version', parental_controls: 'Parental controls',
  bandwidth_per_device: 'Bandwidth per device', signal_per_client: 'Signal & link quality per client',
};

export async function render(root) {
  const refreshBtn = h('button', { class: 'btn' }, 'Refresh from router');
  const head = pageHeader('Router Intelligence', 'Read-only information from officially supported router interfaces. NetIntel never changes router settings.', refreshBtn);
  const top = h('div', { class: 'grid g-2' });
  const upnpCard = card('UPnP Internet Gateway Device', { pills: requires('upnp'), subtitle: 'Standard protocol many home routers answer without credentials' });
  const upnpBody = h('div', null, loading());
  put(upnpCard, upnpBody);
  const dataCard = card('What the router exposes', { subtitle: 'Each item says where it came from, or why it is unavailable' });
  const dataBody = h('div', null, loading());
  put(dataCard, dataBody);
  const integCard = card('Authorized router access', { pills: requires('router'), subtitle: 'Use your router’s documented API with your admin credentials' });
  const integBody = h('div', null, loading());
  put(integCard, integBody);
  const limitsCard = card('Limitations & alternatives');
  const limitsBody = h('div', null, loading());
  put(limitsCard, limitsBody);
  const err = h('div');
  put(root, head, err, top, upnpCard, dataCard, h('div', { class: 'grid g-2' }, integCard, limitsCard));

  let data = null;

  function drawTop(d) {
    const det = d.detected || {};
    const adminUrl = fv(det.admin_url);
    put(clear(top), 
      card('Router', { subtitle: d.gateway ? `Default gateway ${d.gateway}` : null },
        factList([
          ['Vendor', det.vendor], ['Model', det.model], ['Firmware', det.firmware],
          ['Admin interface', adminUrl ? h('span', null, h('a', { href: adminUrl, target: '_blank', rel: 'noopener noreferrer' }, adminUrl), ' ', det.admin_https && fv(det.admin_https) === false ? pill('HTTP only', 'alert-soft') : null) : fact(det.admin_url)],
          ['HTTPS admin', det.admin_https],
          ['Server header', det.server_header],
          ['Admin page title', det.page_title],
        ])),
      card('WAN (from UPnP)', {}, d.upnp && d.upnp.available && d.upnp.wan ? factList([
        ['External IP', d.upnp.wan.external_ip ? h('span', { class: 'mono' }, d.upnp.wan.external_ip) : '—'],
        ['Connection', d.upnp.wan.connection_status || '—'],
        ['Uptime', fmt.duration(d.upnp.wan.uptime_s)],
        ['Received (router total)', fmt.bytes(d.upnp.wan.bytes_received)],
        ['Sent (router total)', fmt.bytes(d.upnp.wan.bytes_sent)],
        ['WAN link', d.upnp.wan.link_down_mbps || d.upnp.wan.link_up_mbps ? `${fmt.mbps(d.upnp.wan.link_down_mbps)} ↓ / ${fmt.mbps(d.upnp.wan.link_up_mbps)} ↑` : '—'],
      ]) : unavailableBox(d.upnp?.reason || 'The router did not answer UPnP IGD requests.')));
  }

  function drawUpnp(d) {
    const u = d.upnp || {};
    clear(upnpBody);
    if (!u.available) {
      put(upnpBody, unavailableBox(u.reason || 'No UPnP IGD response from the router. UPnP may be disabled — which is good for security.'));
      return;
    }
    const dev = u.device || {};
    put(upnpBody, 
      Object.keys(dev).length ? factList(Object.entries(dev).slice(0, 10).map(([k, v]) => [fmt.title(k), v])) : null,
      h('div', { class: 'section-title', style: { margin: '16px 0 8px' } }, `Port mappings · ${(u.port_mappings || []).length}`),
      table([
        { label: 'External', class: 'nowrap', render: (m) => h('span', { class: 'mono' }, `${m.external_port}/${m.protocol}`) },
        { label: 'Internal client', render: (m) => h('span', { class: 'mono' }, `${m.internal_client}:${m.internal_port}`) },
        { label: 'Description', render: (m) => m.description || '—' },
        { label: 'Enabled', render: (m) => (m.enabled === false ? 'No' : 'Yes') },
        { label: 'Lease', class: 'num', render: (m) => (m.lease_s ? fmt.duration(m.lease_s) : 'Permanent') },
      ], u.port_mappings || [], { class: 'stack-mobile', empty: 'No UPnP port mappings. Nothing has opened ports through UPnP.' }));
  }

  function drawData(d) {
    const entries = Object.entries(d.data || {});
    put(clear(dataBody), entries.length
      ? h('div', { class: 'grid g-2', style: { gap: '0 28px' } }, entries.map(([k, v]) => h('div', { class: 'setting', style: { padding: '12px 0' } },
        h('div', { class: 'setting-text' }, h('div', { class: 'setting-title' }, DATA_LABELS[k] || fmt.title(k)),
          h('div', { class: 'setting-desc' }, isFact(v) ? (v.status === 'unavailable' ? v.note || 'Unavailable' : [summarize(v.value), v.source ? `via ${v.source}` : null].filter(Boolean).join(' · ')) : summarize(v))),
        h('div', { class: 'setting-control' }, isFact(v) ? statusDot(v.status === 'unavailable' ? 'off' : 'good', v.status === 'unavailable' ? 'Unavailable' : fmt.title(v.status)) : null))))
      : empty('No router data yet'));
  }

  function drawIntegrations(d) {
    const ints = d.integrations || [];
    const connected = ints.find((i) => i.connected);
    const adapterSel = h('select', { class: 'input', name: 'adapter', 'aria-label': 'Router integration' }, ints.map((i) => h('option', { value: i.id }, i.name)));
    const url = h('input', { class: 'input', name: 'url', type: 'url', placeholder: `http://${d.gateway || '192.168.1.1'}`, value: d.gateway ? `http://${d.gateway}` : '', autocomplete: 'off', spellcheck: 'false' });
    const user = h('input', { class: 'input', name: 'username', type: 'text', placeholder: 'admin', autocomplete: 'off', spellcheck: 'false' });
    const pass = h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'off' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Connect');
    const form = h('form', { class: 'stack', autocomplete: 'off' },
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', null, 'Integration'), adapterSel),
        h('div', { class: 'field' }, h('label', null, 'Router URL'), url),
        h('div', { class: 'field' }, h('label', null, 'Username'), user),
        h('div', { class: 'field' }, h('label', null, 'Password'), pass)),
      h('div', { class: 'row' }, submit, h('span', { class: 'small muted' }, 'Credentials are kept in memory only — never written to disk, logs or this browser.')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      submit.disabled = true; submit.textContent = 'Connecting…';
      try {
        const res = await api.post('/api/router/connect', { adapter: adapterSel.value, url: url.value.trim(), username: user.value, password: pass.value });
        pass.value = '';
        toast(res.message || (res.ok ? 'Connected' : 'Could not connect'), res.ok ? 'ok' : 'warn');
        refresh();
      } catch (er) {
        toast(er.detail || er.message, 'error');
      } finally {
        pass.value = '';
        submit.disabled = false; submit.textContent = 'Connect';
      }
    });
    put(clear(integBody), 
      h('div', { class: 'list', style: { marginBottom: '14px' } }, ints.map((i) => h('div', { class: 'list-item' },
        h('div', { class: 'li-body' }, h('div', { class: 'li-title' }, i.name), i.detail ? h('div', { class: 'li-sub', style: { whiteSpace: 'normal' } }, i.detail) : null),
        statusDot(i.connected ? 'good' : 'off', i.connected ? 'Connected' : 'Not connected')))),
      connected
        ? h('button', { class: 'btn btn-small', onclick: async () => { try { await api.post('/api/router/disconnect', {}); toast('Disconnected; credentials discarded', 'ok'); refresh(); } catch (er) { toast(er.detail || er.message, 'error'); } } }, 'Disconnect and forget credentials')
        : (ints.length ? form : empty('No integrations available')));
  }

  function drawLimits(d) {
    put(clear(limitsBody), 
      d.limitations && d.limitations.length ? h('div', null, h('div', { class: 'section-title', style: { marginBottom: '6px' } }, 'Limitations'), h('ul', { class: 'unavail-list' }, d.limitations.map((x) => h('li', null, x)))) : null,
      d.alternatives && d.alternatives.length ? h('div', { style: { marginTop: '14px' } }, h('div', { class: 'section-title', style: { marginBottom: '6px' } }, 'Alternatives'), h('ul', { class: 'unavail-list' }, d.alternatives.map((x) => h('li', null, x)))) : null,
      !(d.limitations || []).length && !(d.alternatives || []).length ? empty('Nothing to note') : null);
  }

  async function refresh() {
    try {
      data = await api.get('/api/router');
      clear(err);
      drawTop(data); drawUpnp(data); drawData(data); drawIntegrations(data); drawLimits(data);
    } catch (e) {
      put(clear(err), errorBox(e, refresh));
      if (!data) [upnpBody, dataBody, integBody, limitsBody].forEach((b) => clear(b));
    }
  }

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.disabled = true; refreshBtn.textContent = 'Refreshing…';
    try {
      const { job_id: jobId } = await api.post('/api/router/refresh', {});
      await watchJob(jobId);
      await refresh();
      toast('Router data refreshed', 'ok', 1800);
    } catch (e) {
      toast(e.detail || e.message, 'error');
    } finally {
      refreshBtn.disabled = false; refreshBtn.textContent = 'Refresh from router';
    }
  });

  await refresh();
  return null;
}

function summarize(v) {
  if (v == null) return '—';
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? '' : 's'}`;
  if (typeof v === 'boolean') return v ? 'Enabled' : 'Disabled';
  if (typeof v === 'object') return Object.entries(v).slice(0, 4).map(([k, x]) => `${fmt.title(k)}: ${typeof x === 'object' ? '…' : x}`).join(' · ');
  return String(v);
}
