import { api, watchJob } from '../api.js';
import {
  put, h, clear, fmt, fv, fact, factOk, card, stat, pageHeader, table, empty, errorBox, loading,
  requires, toast, pill, factList,
} from '../components.js';
import { timeChart } from '../charts.js';

const isLoopback = () => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname);

export async function render(root) {
  const runBtn = h('button', { class: 'btn btn-primary' }, 'Run speed test');
  const head = pageHeader('Internet Performance', 'Controlled speed tests, and an honest separation of Wi-Fi link rate, local network throughput and real internet speed.',
    [runBtn, requires('external')]);
  const progress = h('div', { class: 'card', hidden: true });
  const latest = card('Latest speed test');
  const latestBody = h('div', null, loading());
  put(latest, latestBody);
  const compare = card('Three different “speeds”', { subtitle: 'They measure different things. Only the last one is your internet speed.' });
  const compareBody = h('div', null, loading());
  put(compare, compareBody);
  const diag = card('Diagnosis', { subtitle: 'Where a slowdown is most likely coming from' });
  const diagBody = h('div', null, loading());
  put(diag, diagBody);
  const histCard = card('Speed test history');
  const histChart = timeChart({
    label: 'Speed history chart',
    series: [
      { key: 'download_mbps', label: 'Download', color: 'accent', format: fmt.mbps },
      { key: 'upload_mbps', label: 'Upload', color: 'muted', format: fmt.mbps },
    ],
    yFormat: (v) => `${Math.round(v)}`, height: 200,
    timeFormat: (t) => new Date(t * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    emptyText: 'No speed tests yet',
  });
  const histTable = h('div');
  put(histCard, histChart.el, h('div', { style: { height: '12px' } }), histTable);
  const lan = card('Local network (LAN / Wi-Fi) throughput test', { subtitle: 'Measures the path between a browser and this computer — no internet involved.' });
  const lanBody = h('div');
  put(lan, lanBody);

  put(root, head, progress, h('div', { class: 'grid g-2' }, latest, diag), compare, lan, histCard);

  let network = null;
  let history = [];
  let lanHistory = [];
  let settings = null;

  function drawLatest() {
    const r = history[0];
    clear(latestBody);
    if (!r) {
      put(latestBody, empty('No speed test yet', 'A test downloads and uploads data to Cloudflare’s speed test servers for about 20–30 seconds. It contacts an external service.', runBtn.cloneNode(true)));
      latestBody.querySelector('button')?.addEventListener('click', run);
      return;
    }
    const plan = settings || {};
    put(latestBody, 
      h('div', { class: 'hero-speeds' },
        stat(h('span', null, h('span', { class: 'arrow arrow-down' }, '↓'), 'Download'), fmt.mbps(r.download_mbps), plan.plan_download_mbps ? `${Math.round((r.download_mbps / plan.plan_download_mbps) * 100)}% of your ${plan.plan_download_mbps} Mbps plan` : null, { class: 'big' }),
        stat(h('span', null, h('span', { class: 'arrow arrow-up' }, '↑'), 'Upload'), fmt.mbps(r.upload_mbps), plan.plan_upload_mbps ? `${Math.round((r.upload_mbps / plan.plan_upload_mbps) * 100)}% of your ${plan.plan_upload_mbps} Mbps plan` : null, { class: 'big' })),
      h('hr', { class: 'divider' }),
      h('div', { class: 'grid g-3', style: { gap: '14px' } },
        stat('Idle latency', fmt.ms(r.idle_latency_ms)),
        stat('Jitter', fmt.ms(r.idle_jitter_ms)),
        stat('Packet loss', fmt.pct(r.packet_loss_pct)),
        stat('Loaded latency ↓', fmt.ms(r.loaded_latency_down_ms), r.idle_latency_ms && r.loaded_latency_down_ms ? `+${fmt.ms(r.loaded_latency_down_ms - r.idle_latency_ms)} under load` : null),
        stat('Loaded latency ↑', fmt.ms(r.loaded_latency_up_ms), r.idle_latency_ms && r.loaded_latency_up_ms ? `+${fmt.ms(r.loaded_latency_up_ms - r.idle_latency_ms)} under load` : null),
        stat('Tested', fmt.rel(r.ts), fmt.dateTime(r.ts))),
      h('hr', { class: 'divider' }),
      factList([
        ['Server', [r.server?.provider, r.server?.city, r.server?.country, r.server?.colo ? `(${r.server.colo})` : null].filter(Boolean).join(' ') || '—'],
        ['ISP', [r.isp, r.asn ? `AS${String(r.asn).replace(/^AS/i, '')}` : null].filter(Boolean).join(' · ') || '—'],
        ['Public IP', r.public_ip ? h('span', { class: 'mono' }, r.public_ip) : '—'],
        ['Tested over', [r.interface, r.wifi_link_mbps ? `Wi-Fi link ${fmt.mbps(r.wifi_link_mbps)}` : null].filter(Boolean).join(' · ') || '—'],
      ]),
      h('p', { class: 'small muted', style: { marginTop: '10px' } }, 'Loaded latency (“bufferbloat”) is the delay while the connection is busy. A large increase makes calls and games feel laggy even when speed is high.'));
  }

  function drawCompare() {
    const wifi = network && network.wifi ? network.wifi.tx_rate_mbps : null;
    const linkSpeed = network && network.interface ? network.interface.link_speed_mbps : null;
    const lanLast = lanHistory[0];
    const net = history[0];
    const typeVal = network && network.interface ? fv(network.interface.type) : null;
    put(clear(compareBody), h('div', { class: 'compare' },
      h('div', null,
        stat(typeVal === 'ethernet' ? 'Ethernet link rate' : 'Wi-Fi link rate', factOk(wifi) ? fact(wifi, { format: fmt.mbps }) : fact(linkSpeed || wifi || { status: 'unavailable', value: null, note: 'Not reported by the OS' }, { format: fmt.mbps }), 'Negotiated PHY rate between this computer and the access point'),
        h('p', { class: 'small muted', style: { marginTop: '8px' } }, 'A theoretical maximum for the radio link. Real throughput is usually 50–70% of this, shared with other devices.')),
      h('div', null,
        stat('Local network throughput', lanLast ? `${fmt.mbps(lanLast.download_mbps)} ↓` : 'Not measured', lanLast ? `${fmt.mbps(lanLast.upload_mbps)} ↑ · ${fmt.rel(lanLast.ts)}` : 'Run the LAN test below from another device'),
        h('p', { class: 'small muted', style: { marginTop: '8px' } }, 'Measured between a browser on your network and this computer. Shows what Wi-Fi and the router deliver locally.')),
      h('div', null,
        stat('Internet throughput', net ? `${fmt.mbps(net.download_mbps)} ↓` : 'Not measured', net ? `${fmt.mbps(net.upload_mbps)} ↑ · ${fmt.rel(net.ts)}` : 'Run a speed test'),
        h('p', { class: 'small muted', style: { marginTop: '8px' } }, 'Measured end-to-end to a speed test server on the internet. Limited by the slowest of Wi-Fi, router and ISP.'))));
  }

  async function loadDiagnosis() {
    try {
      const d = await api.get('/api/diagnosis');
      clear(diagBody);
      const causeText = { wifi: 'Wi-Fi', router: 'the router', isp: 'your ISP / internet connection', host: 'this computer', none: 'nothing — performance looks good', unknown: 'not enough data yet', dns: 'DNS' };
      put(diagBody, 
        h('div', { class: 'row', style: { marginBottom: '10px' } },
          h('span', { class: `pill ${d.verdict === 'good' ? 'pill-good' : d.verdict === 'poor' ? 'pill-alert' : d.verdict === 'degraded' ? 'pill-alert-soft' : ''}` }, fmt.title(d.verdict || 'unknown')),
          h('span', null, 'Likely cause: ', h('b', null, causeText[d.likely_cause] || fmt.title(d.likely_cause || 'unknown')))),
        d.summary ? h('p', { class: 'prose', style: { marginBottom: '12px' } }, d.summary) : null,
        h('div', null, (d.layers || []).map((l) => h('div', { class: 'layer' },
          h('div', { class: 'layer-name' }, ({ isp: 'ISP', lan: 'LAN', dns: 'DNS', wifi: 'Wi-Fi' })[l.layer] || fmt.title(l.layer)),
          h('div', null, h('div', { class: 'layer-metric' }, l.metric || '—'), l.detail ? h('div', { class: 'layer-detail' }, l.detail) : null),
          h('span', { class: `dot-wrap small` }, h('span', { class: `dot ${l.status === 'good' ? 'dot-good' : l.status === 'bad' ? 'dot-bad' : l.status === 'warn' ? 'dot-warn' : 'dot-unknown'}` }), fmt.title(l.status || 'unknown'))))),
        d.reasons && d.reasons.length ? h('ul', { class: 'unavail-list' }, d.reasons.map((r) => h('li', null, r))) : null);
    } catch (e) {
      put(clear(diagBody), errorBox(e, loadDiagnosis));
    }
  }

  function drawHistory() {
    histChart.setData(history.map((r) => ({ ts: r.ts, download_mbps: r.download_mbps, upload_mbps: r.upload_mbps })));
    put(clear(histTable), table([
      { label: 'When', class: 'nowrap', render: (r) => fmt.dateTime(r.ts) },
      { label: 'Download', class: 'num', render: (r) => fmt.mbps(r.download_mbps) },
      { label: 'Upload', class: 'num', render: (r) => fmt.mbps(r.upload_mbps) },
      { label: 'Latency', class: 'num', render: (r) => fmt.ms(r.idle_latency_ms) },
      { label: 'Loaded', class: 'num', render: (r) => fmt.ms(r.loaded_latency_down_ms) },
      { label: 'Loss', class: 'num', render: (r) => fmt.pct(r.packet_loss_pct) },
      { label: 'Server', render: (r) => r.server?.city || r.server?.colo || '—' },
      { label: 'Verdict', render: (r) => (r.diagnosis ? fmt.title(r.diagnosis.verdict) : '—') },
    ], history.slice(0, 20), { class: 'stack-mobile', empty: 'No speed tests yet' }));
  }

  async function loadAll() {
    const [net, hist, lanH, st] = await Promise.allSettled([
      api.get('/api/network'), api.get('/api/speedtest/history?limit=100'), api.get('/api/lan-test/history'), api.get('/api/settings')]);
    network = net.status === 'fulfilled' ? net.value : null;
    settings = st.status === 'fulfilled' ? st.value : null;
    if (hist.status === 'fulfilled') {
      history = (hist.value.items || []).slice().sort((a, b) => b.ts - a.ts);
      drawLatest(); drawHistory();
    } else {
      put(clear(latestBody), errorBox(hist.reason, loadAll));
      put(clear(histTable), errorBox(hist.reason));
    }
    lanHistory = lanH.status === 'fulfilled' ? (lanH.value.items || lanH.value || []).slice().sort((a, b) => b.ts - a.ts) : [];
    drawCompare();
    drawLan();
  }

  // ---- Speed test -------------------------------------------------------

  async function run() {
    runBtn.disabled = true;
    progress.hidden = false;
    const bar = h('div', { class: 'progress-bar', style: { width: '2%' } });
    const msg = h('div', { class: 'small muted' }, 'Starting…');
    put(clear(progress), h('div', { class: 'row-between', style: { marginBottom: '10px' } }, h('b', null, 'Speed test running'), msg), h('div', { class: 'progress' }, bar),
      h('p', { class: 'small muted', style: { marginTop: '10px' } }, 'For the most accurate result, pause large downloads and streams on this computer.'));
    try {
      const { job_id: jobId } = await api.post('/api/speedtest', {});
      const job = await watchJob(jobId, (j) => {
        if (j.progress != null) bar.style.width = `${Math.max(2, j.progress * 100)}%`;
        if (j.message) msg.textContent = j.message;
      });
      toast('Speed test complete', 'ok');
      if (job.result && job.result.ts) history.unshift(job.result);
      await loadAll();
      loadDiagnosis();
    } catch (e) {
      if (e.status === 403) toast(h('span', null, e.detail || 'External lookups are turned off.', ' ', h('a', { href: '#/settings' }, 'Open Settings')), 'warn', 7000);
      else toast(e.detail || e.message || 'Speed test failed', 'error');
    } finally {
      runBtn.disabled = false;
      progress.hidden = true;
    }
  }
  runBtn.addEventListener('click', run);

  // ---- LAN test ---------------------------------------------------------

  let access = null;
  function lanUrl() {
    if (access && access.url) return access.url;
    const ip = network && network.interface ? fv(network.interface.ipv4) : null;
    return ip ? `http://${ip}:${location.port || '8640'}/` : null;
  }
  if (isLoopback()) {
    api.get('/api/access').then((a) => { access = a; drawLan(); }).catch(() => {});
  }

  function drawLan() {
    const url = lanUrl();
    const btn = h('button', { class: 'btn btn-primary' }, 'Run LAN test from this browser');
    const out = h('div');
    btn.addEventListener('click', () => runLan(btn, out));
    put(clear(lanBody), 
      isLoopback()
        ? h('div', { class: 'notice', style: { marginBottom: '14px' } }, h('div', null,
          h('strong', null, 'You are viewing the dashboard on the same computer that runs NetIntel. '),
          'A LAN test from here would only measure the loopback interface. Open the dashboard from a phone or laptop on the same Wi-Fi instead',
          url ? h('span', null, ': ', h('span', { class: 'mono', style: { wordBreak: 'break-all' } }, url)) : '.',
          access && access.lan_enabled && !access.restart_needed
            ? ' The link includes this dashboard\'s access key, so share it only with your own devices.'
            : access && access.restart_needed
              ? ' Restart NetIntel to start listening on the local network.'
              : ' Listening on the local network must be enabled in Settings (“Allow access from other devices”) and NetIntel restarted.'))
        : h('p', { class: 'prose', style: { marginBottom: '14px' } }, 'This browser is on another device. The test downloads and uploads data to the NetIntel computer to measure your local Wi-Fi/LAN path.'),
      h('div', { class: 'row' }, btn, h('span', { class: 'small muted' }, 'About 10 seconds, ~25–150 MB transferred locally.')),
      out,
      lanHistory.length ? h('div', { style: { marginTop: '16px' } }, table([
        { label: 'When', class: 'nowrap', render: (r) => fmt.dateTime(r.ts) },
        { label: 'Download', class: 'num', render: (r) => fmt.mbps(r.download_mbps) },
        { label: 'Upload', class: 'num', render: (r) => fmt.mbps(r.upload_mbps) },
        { label: 'Latency', class: 'num', render: (r) => fmt.ms(r.latency_ms) },
        { label: 'From', render: (r) => h('span', { class: 'small' }, r.client_ip || shortUA(r.user_agent)) },
      ], lanHistory.slice(0, 8), { class: 'stack-mobile' })) : null);
  }

  async function runLan(btn, out) {
    btn.disabled = true;
    const status = h('div', { class: 'small muted', style: { marginTop: '10px' } }, 'Measuring latency…');
    put(clear(out), status);
    try {
      const lat = [];
      for (let i = 0; i < 6; i++) {
        const t0 = performance.now();
        const r = await fetch(`/api/lan-test/download?bytes=1&n=${Math.random()}`, { cache: 'no-store' });
        await r.arrayBuffer();
        lat.push(performance.now() - t0);
      }
      lat.sort((a, b) => a - b);
      const latency = lat[Math.floor(lat.length / 2)];

      status.textContent = 'Measuring download…';
      let size = 4e6; let dl = 0;
      for (let i = 0; i < 4; i++) {
        const t0 = performance.now();
        const r = await fetch(`/api/lan-test/download?bytes=${Math.round(size)}&n=${Math.random()}`, { cache: 'no-store' });
        const buf = await r.arrayBuffer();
        const sec = (performance.now() - t0) / 1000;
        dl = (buf.byteLength * 8) / sec / 1e6;
        if (sec > 1.5) break;
        size = Math.min(100e6, size * Math.max(2, 2.5 / Math.max(sec, 0.05)));
      }

      status.textContent = 'Measuring upload…';
      let usize = 2e6; let ul = 0;
      for (let i = 0; i < 4; i++) {
        const payload = randomBytes(Math.round(usize));
        const t0 = performance.now();
        const r = await fetch(`/api/lan-test/upload?n=${Math.random()}`, { method: 'POST', body: payload, headers: { 'Content-Type': 'application/octet-stream' } });
        await r.text();
        const sec = (performance.now() - t0) / 1000;
        ul = (payload.byteLength * 8) / sec / 1e6;
        if (sec > 1.5) break;
        usize = Math.min(50e6, usize * Math.max(2, 2.5 / Math.max(sec, 0.05)));
      }

      const result = { download_mbps: +dl.toFixed(1), upload_mbps: +ul.toFixed(1), latency_ms: +latency.toFixed(1), user_agent: navigator.userAgent };
      try { await api.post('/api/lan-test/result', result); } catch (e) { console.warn(e); }
      put(clear(out), h('div', { class: 'grid g-3', style: { marginTop: '14px' } },
        stat('LAN download', fmt.mbps(result.download_mbps)), stat('LAN upload', fmt.mbps(result.upload_mbps)), stat('LAN latency', fmt.ms(result.latency_ms))),
        isLoopback() ? h('p', { class: 'small muted', style: { marginTop: '8px' } }, 'Measured over loopback (same computer) — not representative of Wi-Fi.') : null);
      try { const lh = await api.get('/api/lan-test/history'); lanHistory = (lh.items || lh || []).slice().sort((a, b) => b.ts - a.ts); drawCompare(); } catch { /* ignore */ }
    } catch (e) {
      put(clear(out), errorBox(e));
    } finally {
      btn.disabled = false;
    }
  }

  await loadAll();
  loadDiagnosis();
  return () => { histChart.destroy(); };
}

function randomBytes(n) {
  const buf = new Uint8Array(n);
  // Fill a 64 KB block randomly and repeat it: random enough to defeat compression, cheap to generate.
  const block = new Uint8Array(65536);
  crypto.getRandomValues(block);
  for (let i = 0; i < n; i += 65536) buf.set(block.subarray(0, Math.min(65536, n - i)), i);
  return buf;
}

function shortUA(ua) {
  if (!ua) return '—';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Linux/.test(ua)) return 'Linux';
  return ua.slice(0, 24);
}
