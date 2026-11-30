import { api, watchJob } from '../api.js';
import {
  put, h, clear, fmt, card, pageHeader, table, empty, errorBox, loading, toggle, toast, segmented, pill, factList, statusDot,
} from '../components.js';
import { setTheme, currentTheme } from '../app.js';

const LEVELS = [
  ['passive', 'Passive', 'Reads what this computer already knows or hears. Sends nothing unusual.'],
  ['active', 'Active (with consent)', 'Sends gentle probes to devices on your network.'],
  ['external', 'External services', 'Contacts a service on the internet.'],
  ['router', 'Router', 'Reads from the router over a supported interface.'],
  ['agent', 'Device agent', 'Requires the NetIntel agent on a device you own.'],
];

export async function render(root) {
  const head = pageHeader('Settings', 'Consent, monitoring, integrations and the capabilities detected on this computer.');
  const err = h('div');
  const consent = card('Privacy & consent');
  const plan = card('Your internet plan', { subtitle: 'Used to judge speed test results. Leave empty if unknown.' });
  const monitor = card('Monitoring');
  const dns = card('DNS logger', { subtitle: 'Optional local DNS forwarder that records which domains devices look up' });
  const agents = card('Device agent', { subtitle: 'Explicitly installed agents on devices you own or administer' });
  const agentsBody = h('div', null, loading());
  put(agents, agentsBody);
  const oui = card('Vendor (MAC OUI) database');
  const ouiBody = h('div', null, loading());
  put(oui, ouiBody);
  const appearance = card('Appearance');
  const data = card('Stored data');
  const caps = card('Capabilities on this computer', { subtitle: 'Detected at start-up. Determines what NetIntel can and cannot show.' });
  const capsBody = h('div', null, loading());
  put(caps, capsBody);
  put(root, head, err, consent, plan, monitor, dns, agents, oui, appearance, data, caps);

  let settings;
  try {
    settings = await api.get('/api/settings');
  } catch (e) {
    put(err, errorBox(e, () => { location.reload(); }));
    settings = null;
  }

  async function save(patch, quiet) {
    try {
      settings = await api.put('/api/settings', patch) || { ...settings, ...patch };
      if (!quiet) toast('Saved', 'ok', 1500);
      return true;
    } catch (e) {
      toast(e.detail || e.message, 'error');
      return false;
    }
  }

  const row = (title, desc, control) => h('div', { class: 'setting' },
    h('div', { class: 'setting-text' }, h('div', { class: 'setting-title' }, title), desc ? h('div', { class: 'setting-desc' }, desc) : null),
    h('div', { class: 'setting-control' }, control));

  const switchFor = (key, label) => toggle(settings && settings[key], async (v, input) => { if (!(await save({ [key]: v }))) input.checked = !v; }, label);

  const numberInput = (key, opts = {}) => {
    const input = h('input', { class: 'input', type: 'number', min: opts.min ?? '0', step: opts.step || 'any', value: settings && settings[key] != null ? String(settings[key]) : '', placeholder: opts.placeholder || '', style: { width: opts.width || '130px' }, 'aria-label': opts.label || key });
    input.addEventListener('change', () => {
      const v = input.value === '' ? null : Number(input.value);
      if (v != null && Number.isNaN(v)) return;
      save({ [key]: v });
    });
    return input;
  };
  const textInput = (key, opts = {}) => {
    const input = h('input', { class: 'input', type: 'text', value: settings && settings[key] != null ? String(settings[key]) : '', placeholder: opts.placeholder || '', style: { width: opts.width || '200px' }, spellcheck: 'false', 'aria-label': opts.label || key });
    input.addEventListener('change', () => save({ [key]: input.value.trim() || null }));
    return input;
  };

  if (settings) {
    put(consent, 
      row('Allow active scanning',
        h('div', null, 'Lets NetIntel send a gentle ping sweep across your subnet and check a short list of common TCP ports on discovered devices (connect-only, rate-limited, no exploitation or password guessing). Only scan networks you own or administer.',
          h('ul', null, h('li', null, 'Discovery: one ICMP/TCP probe per address in your subnet'), h('li', null, 'Port & service scan: ~30 common ports per device; nmap service detection only if installed'))),
        switchFor('consent_active_scan', 'Allow active scanning')),
      row('Allow external lookups',
        h('div', null, 'Needed for public IP, ISP, NAT type and speed tests. Your device list and traffic are never uploaded. Services contacted:',
          h('ul', null,
            h('li', null, 'Cloudflare speed test & trace (speed.cloudflare.com, 1.1.1.1) — speed tests, public IP, nearest server'),
            h('li', null, 'RDAP (rdap.org → regional internet registries) — ISP / network owner of your public IP'),
            h('li', null, 'STUN (Google / Cloudflare STUN servers) — NAT type'),
            h('li', null, 'Google DNS “whoami” (o-o.myaddr.l.google.com) — which resolver your DNS really exits from (DNS leak check)'))),
        switchFor('consent_external_lookups', 'Allow external lookups')),
      row('Allow vendor database download', 'Downloads the public IEEE OUI registry (standards-oui.ieee.org) once, so more device manufacturers can be identified.', switchFor('consent_oui_download', 'Allow vendor database download')));

    put(plan, 
      row('Download speed (Mbps)', 'As advertised by your ISP', numberInput('plan_download_mbps', { placeholder: 'e.g. 500', label: 'Plan download Mbps' })),
      row('Upload speed (Mbps)', null, numberInput('plan_upload_mbps', { placeholder: 'e.g. 50', label: 'Plan upload Mbps' })));

    put(monitor, 
      row('Throughput sample interval', 'Seconds between interface counter samples', numberInput('monitor_interval_s', { min: '1', step: '1', label: 'Throughput interval' })),
      row('Quality check interval', 'Seconds between latency / loss / DNS checks', numberInput('quality_interval_s', { min: '2', step: '1', label: 'Quality interval' })),
      row('Passive discovery interval', 'Seconds between reading the neighbour table and refreshing mDNS/SSDP', numberInput('discovery_interval_s', { min: '30', step: '1', label: 'Discovery interval' })),
      row('Latency test target', 'Host pinged for internet latency', textInput('ping_target', { placeholder: '1.1.1.1', label: 'Ping target' })),
      row('Keep history for (days)', 'Older data is deleted automatically', numberInput('retention_days', { min: '1', step: '1', label: 'Retention days' })),
      row('Allow access from other devices', 'Listen on the local network so phones can open the dashboard and run the LAN test. Off means this computer only. May require a restart.', switchFor('bind_lan', 'Allow access from other devices')));

    put(dns, 
      row('Enable DNS logger', h('div', null, 'Runs a small DNS forwarder on this computer. Devices that use it as their DNS server will have their lookups logged locally — domain names only, never page content. Point a single device at it, or set it as your router’s DHCP DNS server to cover the whole network. Port 53 usually needs administrator rights.'), switchFor('dns_logger_enabled', 'Enable DNS logger')),
      row('Listen port', 'Devices normally require port 53', numberInput('dns_logger_port', { min: '1', step: '1', label: 'DNS logger port' })),
      row('Upstream resolver', 'Where queries are forwarded. Empty = your current DNS servers.', textInput('dns_upstream', { placeholder: 'e.g. 1.1.1.1', label: 'DNS upstream' })));

    const themeSeg = segmented([['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], currentTheme(), (v) => setTheme(v));
    put(appearance, row('Theme', 'Follows your system setting unless you choose otherwise. Stored in this browser only.', themeSeg));

    const purge = (what, label, text) => {
      const b = h('button', { class: 'btn btn-danger btn-small' }, label);
      b.addEventListener('click', async () => {
        if (!window.confirm(text)) return;
        try { await api.post('/api/data/purge', { what }); toast('Deleted', 'ok'); } catch (e) { toast(e.detail || e.message, 'error'); }
      });
      return b;
    };
    put(data, 
      row('Database location', 'All history is stored in a local SQLite file on this computer.', null),
      row('Delete DNS logs', 'Removes all logged DNS queries.', purge('dns', 'Delete DNS logs', 'Delete all logged DNS queries?')),
      row('Delete history', 'Traffic, quality samples, speed tests and events. Devices are kept.', purge('history', 'Delete history', 'Delete all historical measurements and events?')),
      row('Delete everything', 'Devices, history, findings, agents and settings.', purge('all', 'Delete everything', 'Delete ALL NetIntel data, including devices and settings? This cannot be undone.')));
  } else {
    [consent, plan, monitor, dns, appearance, data].forEach((c) => put(c, empty('Settings could not be loaded')));
  }

  // ---- Agents -------------------------------------------------------------
  async function loadAgents() {
    try {
      const a = await api.get('/api/agents');
      const tokenOut = h('div');
      const gen = h('button', { class: 'btn btn-primary btn-small' }, 'Generate pairing token');
      gen.addEventListener('click', async () => {
        gen.disabled = true;
        try {
          const t = await api.post('/api/agents/token', {});
          const cmd = h('div', { class: 'code-block' }, t.command || t.token);
          const copy = h('button', { class: 'btn btn-small' }, 'Copy command');
          copy.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(t.command || t.token); toast('Copied', 'ok', 1500); } catch { toast('Select the text and copy it manually', 'warn'); }
          });
          put(clear(tokenOut), h('div', { class: 'stack', style: { marginTop: '12px' } },
            h('div', { class: 'notice' }, h('div', null, h('strong', null, 'Shown once. '), 'Run this on the device you want to monitor (Python 3 and psutil required). The token authorises that agent to send reports to this dashboard only.')),
            cmd, h('div', { class: 'row' }, copy)));
        } catch (e) { toast(e.detail || e.message, 'error'); } finally { gen.disabled = false; }
      });
      put(clear(agentsBody), 
        h('p', { class: 'prose', style: { marginBottom: '12px' } }, 'The agent (agent/netintel_agent.py) reports running applications, processes, network connections, CPU, memory and system information — and per-application bandwidth where the OS exposes it. It never reads content, screens, keystrokes or passwords.'),
        settings ? row('Allow new agents to pair', null, switchFor('agent_pairing_enabled', 'Allow agent pairing')) : null,
        h('div', { class: 'row', style: { marginTop: '6px' } }, gen), tokenOut,
        h('div', { style: { marginTop: '16px' } }, table([
          { label: 'Agent', primary: true, render: (r) => h('div', null, h('div', { class: 'cell-main' }, r.hostname || r.id), h('div', { class: 'cell-sub' }, r.os || '')) },
          { label: 'Status', render: (r) => statusDot(r.online ? 'good' : 'off', r.online ? 'Reporting' : 'Offline') },
          { label: 'Last report', class: 'nowrap', render: (r) => fmt.rel(r.last_report) },
          { label: '', render: (r) => {
            const b = h('button', { class: 'btn btn-small btn-danger' }, 'Remove');
            b.addEventListener('click', async (e) => { e.stopPropagation(); if (!window.confirm('Remove this agent? Its token stops working.')) return; try { await api.del(`/api/agents/${encodeURIComponent(r.id)}`); loadAgents(); } catch (er) { toast(er.detail || er.message, 'error'); } });
            return b;
          } },
        ], a.items || [], { class: 'stack-mobile', empty: 'No agents paired yet' })));
    } catch (e) {
      put(clear(agentsBody), errorBox(e, loadAgents));
    }
  }

  // ---- OUI ----------------------------------------------------------------
  async function loadOui() {
    try {
      const o = await api.get('/api/settings/oui');
      const upd = h('button', { class: 'btn btn-small' }, 'Download / update IEEE registry');
      upd.addEventListener('click', async () => {
        upd.disabled = true; upd.textContent = 'Downloading…';
        try {
          const { job_id: jobId } = await api.post('/api/settings/oui/update', {});
          await watchJob(jobId, (j) => { if (j.progress != null) upd.textContent = `Downloading… ${Math.round(j.progress * 100)}%`; });
          toast('Vendor database updated', 'ok');
          loadOui();
        } catch (e) {
          if (e.status === 403) toast(e.detail || 'Allow the vendor database download above first.', 'warn', 6000);
          else toast(e.detail || e.message, 'error');
        } finally { upd.disabled = false; upd.textContent = 'Download / update IEEE registry'; }
      });
      put(clear(ouiBody), factList([
        ['Entries', fmt.num(o.entries)],
        ['Source', o.source === 'ieee' ? 'IEEE registry (downloaded)' : 'Built-in list of common vendors'],
        ['Updated', o.updated ? fmt.dateTime(o.updated) : '—'],
      ]), h('div', { class: 'row', style: { marginTop: '12px' } }, upd));
    } catch (e) {
      put(clear(ouiBody), errorBox(e, loadOui));
    }
  }

  // ---- Capabilities -------------------------------------------------------
  async function loadCaps() {
    try {
      const c = await api.get('/api/capabilities');
      const p = c.platform || {};
      const methods = c.methods || [];
      put(clear(capsBody), 
        factList([
          ['Operating system', [p.os, p.os_version].filter(Boolean).join(' ') || '—'],
          ['Hostname', p.hostname || '—'],
          ['Architecture', p.arch || '—'],
          ['Python', p.python || '—'],
          ['Administrator rights', p.privileged ? 'Yes' : 'No — some passive capture and port-53 DNS logging are unavailable'],
        ]),
        h('div', { class: 'section-title', style: { margin: '20px 0 10px' } }, 'Discovery & monitoring methods'),
        h('div', { class: 'grid g-2' }, LEVELS.map(([lvl, label, desc]) => {
          const list = methods.filter((m) => m.level === lvl);
          if (!list.length) return null;
          return h('div', { class: 'card tint' },
            h('div', { class: 'row-between', style: { marginBottom: '4px' } }, h('b', null, label), pill(`${list.filter((m) => m.available).length}/${list.length} available`)),
            h('p', { class: 'small muted', style: { marginBottom: '8px' } }, desc),
            h('ul', { class: 'check-list' }, list.map((m) => h('li', null,
              h('span', { class: `mark ${m.available ? 'mark-yes' : 'mark-no'}` }, m.available ? '✓' : '–'),
              h('div', null, h('div', null, m.name), m.detail ? h('div', { class: 'small muted' }, m.detail) : null, !m.available && m.requires ? h('div', { class: 'small muted' }, `Requires: ${m.requires}`) : null)))));
        })),
        h('div', { class: 'section-title', style: { margin: '20px 0 10px' } }, 'System tools'),
        table([
          { label: 'Tool', render: (t) => h('span', { class: 'mono' }, t.name) },
          { label: 'Status', render: (t) => statusDot(t.available ? 'good' : 'off', t.available ? 'Installed' : 'Not found') },
          { label: 'Used for', render: (t) => t.purpose || '—' },
        ], c.tools || [], { class: 'stack-mobile', empty: 'No tools reported' }));
    } catch (e) {
      put(clear(capsBody), errorBox(e, loadCaps));
    }
  }

  await Promise.all([loadAgents(), loadOui(), loadCaps()]);
  return null;
}
