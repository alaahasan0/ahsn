// Shared UI helpers. Everything is built with DOM APIs and textContent, never
// innerHTML with data: device names, mDNS names and DNS queries come from the
// network and must be treated as untrusted.

import { api, watchJob } from './api.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

export function s(tag, props, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.setAttribute('class', v);
      else el.setAttribute(k, v);
    }
  }
  append(el, children);
  return el;
}

function applyProps(el, props) {
  if (!props) return;
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && k !== 'list' && k !== 'form' && typeof v !== 'string') el[k] = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === true) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

// Null-safe, array-flattening append (Element.append would print "null" or "[object …]").
export function put(el, ...children) { append(el, children); return el; }

// ---- Formatting -----------------------------------------------------------

export const fmt = {
  bits(bps, digits) {
    if (bps == null || Number.isNaN(bps)) return '—';
    const v = Math.abs(bps);
    if (v >= 1e9) return `${(bps / 1e9).toFixed(digits ?? 2)} Gbps`;
    if (v >= 1e6) return `${(bps / 1e6).toFixed(digits ?? (v >= 1e8 ? 0 : 1))} Mbps`;
    if (v >= 1e3) return `${(bps / 1e3).toFixed(digits ?? 0)} kbps`;
    return `${Math.round(bps)} bps`;
  },
  mbps(m) {
    if (m == null || Number.isNaN(m)) return '—';
    return m >= 100 ? `${Math.round(m)} Mbps` : `${Number(m).toFixed(1)} Mbps`;
  },
  bytes(b) {
    if (b == null || Number.isNaN(b)) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let i = 0;
    let v = Math.abs(b);
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
    const sign = b < 0 ? '-' : '';
    return `${sign}${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
  },
  ms(v) {
    if (v == null || Number.isNaN(v)) return '—';
    return v < 10 ? `${Number(v).toFixed(1)} ms` : `${Math.round(v)} ms`;
  },
  pct(v, digits = 1) {
    if (v == null || Number.isNaN(v)) return '—';
    return `${Number(v).toFixed(digits)}%`;
  },
  num(v) {
    if (v == null || Number.isNaN(v)) return '—';
    return Number(v).toLocaleString();
  },
  duration(sec) {
    if (sec == null || Number.isNaN(sec)) return '—';
    sec = Math.round(sec);
    const d = Math.floor(sec / 86400);
    const hh = Math.floor((sec % 86400) / 3600);
    const mm = Math.floor((sec % 3600) / 60);
    const ss = sec % 60;
    if (d) return `${d}d ${hh}h`;
    if (hh) return `${hh}h ${mm}m`;
    if (mm) return `${mm}m ${ss}s`;
    return `${ss}s`;
  },
  // Timestamps from the API are Unix seconds.
  rel(ts) {
    if (!ts) return '—';
    const diff = Date.now() / 1000 - ts;
    if (diff < 0) return 'just now';
    if (diff < 45) return 'just now';
    if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
    if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
    if (diff < 86400 * 30) return `${Math.round(diff / 86400)} d ago`;
    return fmt.date(ts);
  },
  date(ts) {
    if (!ts) return '—';
    return new Date(ts * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  },
  time(ts) {
    if (!ts) return '—';
    return new Date(ts * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  },
  dateTime(ts) {
    if (!ts) return '—';
    return new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  },
  title(str) {
    if (!str) return '';
    return String(str).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  },
};

// ---- Facts ----------------------------------------------------------------

export const isFact = (x) => x != null && typeof x === 'object' && !Array.isArray(x) && 'status' in x;
export const fv = (x) => (isFact(x) ? x.value : x);
export const factOk = (x) => isFact(x) ? x.status !== 'unavailable' && x.value != null : x != null;

function valueToText(value, format) {
  if (format) return format(value);
  if (value == null) return '—';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${k}: ${v}`).join(', ');
  return String(value);
}

export function statusBadge(status) {
  if (status === 'inferred') return h('span', { class: 'badge badge-inferred', title: 'Inferred: derived by rules, may be wrong' }, 'Inferred');
  if (status === 'measured') return h('span', { class: 'badge badge-measured', title: 'Measured directly' }, 'Measured');
  return null;
}

// Renders a Fact as an inline value with provenance. opts: {format, showMeasured, compact}
export function fact(x, opts = {}) {
  if (!isFact(x)) {
    return h('span', { class: 'fact' }, valueToText(x, opts.format));
  }
  const src = x.source ? `Source: ${x.source}` : '';
  if (x.status === 'unavailable' || x.value == null) {
    return h('span', { class: 'fact fact-unavailable', title: [x.note, src].filter(Boolean).join('\n') || 'Unavailable' },
      h('span', { class: 'fact-na' }, 'Unavailable'),
      !opts.compact && x.note ? h('span', { class: 'fact-note' }, x.note) : null);
  }
  const tip = [src, x.note].filter(Boolean).join('\n');
  return h('span', { class: `fact fact-${x.status}`, title: tip || null },
    h('span', { class: 'fact-value' }, valueToText(x.value, opts.format)),
    x.status === 'inferred' ? statusBadge('inferred') : null,
    opts.showMeasured && x.status === 'measured' ? statusBadge('measured') : null);
}

// Definition-list rows: [[label, Fact|value, opts]]
export function factList(rows) {
  return h('dl', { class: 'facts' }, rows.filter(Boolean).map(([label, value, opts]) => [
    h('dt', null, label),
    h('dd', null, value instanceof Node ? value : fact(value, opts || {})),
  ]));
}

// ---- Building blocks ------------------------------------------------------

export function card(title, opts = {}, ...children) {
  const head = title || opts.actions || opts.pills
    ? h('div', { class: 'card-head' },
      h('div', { class: 'card-titles' },
        title ? h('h2', { class: 'card-title' }, title) : null,
        opts.subtitle ? h('p', { class: 'card-sub' }, opts.subtitle) : null),
      h('div', { class: 'card-actions' }, opts.pills || null, opts.actions || null))
    : null;
  return h('section', { class: `card ${opts.class || ''}`.trim(), id: opts.id || null }, head, ...children);
}

export function stat(label, value, sub, opts = {}) {
  return h('div', { class: `stat ${opts.class || ''}`.trim() },
    h('div', { class: 'stat-label' }, label, opts.pill || null),
    h('div', { class: 'stat-value' }, value instanceof Node ? value : String(value ?? '—')),
    sub ? h('div', { class: 'stat-sub' }, sub) : null);
}

export function pill(text, kind = '') {
  return h('span', { class: `pill ${kind ? `pill-${kind}` : ''}`.trim() }, text);
}

const REQUIRES = {
  agent: ['Requires agent', 'Install the NetIntel agent on a device you own to unlock this.'],
  router: ['Requires router access', 'Connect a supported router integration on the Router page.'],
  dns: ['Requires DNS logger', 'Enable the DNS logger in Settings and point devices at it.'],
  active: ['Requires active scan', 'Allow active scanning in Settings first.'],
  external: ['Uses external service', 'Contacts an external service; can be turned off in Settings.'],
  upnp: ['Via UPnP', 'Read from the router over UPnP IGD (no credentials).'],
  root: ['Requires admin rights', 'Run NetIntel with administrator/root privileges.'],
};

export function requires(kind) {
  const [text, tip] = REQUIRES[kind] || [kind, ''];
  return h('span', { class: 'pill pill-requires', title: tip }, text);
}

export function severity(sev) {
  const label = sev ? fmt.title(sev) : 'Info';
  return h('span', { class: `sev sev-${sev || 'info'}` }, label);
}

export const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'info'];

export function statusDot(state, label) {
  return h('span', { class: `dot-wrap` }, h('span', { class: `dot dot-${state}` }), label ? h('span', null, label) : null);
}

export function loading(text = 'Loading…') {
  return h('div', { class: 'loading' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, text));
}

export function empty(title, text, action) {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-title' }, title),
    text ? h('p', { class: 'empty-text' }, text) : null,
    action || null);
}

export function errorBox(err, retry) {
  const msg = err && (err.detail || err.message) ? (err.detail || err.message) : String(err || 'Something went wrong');
  return h('div', { class: 'error-box', role: 'alert' },
    h('div', { class: 'error-title' }, 'Could not load this section'),
    h('p', { class: 'error-text' }, msg),
    retry ? h('button', { class: 'btn btn-small', onclick: retry }, 'Try again') : null);
}

export function unavailableBox(reason, howTo, pills) {
  return h('div', { class: 'unavail' },
    h('div', { class: 'unavail-head' }, h('span', { class: 'unavail-title' }, 'Not available'), pills || null),
    reason ? h('p', { class: 'unavail-text' }, reason) : null,
    howTo && howTo.length ? h('ul', { class: 'unavail-list' }, howTo.map((t) => h('li', null, t))) : null);
}

// table(columns, rows, opts). columns: [{key, label, render(row), class, align}]
export function table(columns, rows, opts = {}) {
  if (!rows || !rows.length) {
    return opts.empty instanceof Node ? opts.empty : empty(opts.empty || 'Nothing to show yet');
  }
  const thead = h('thead', null, h('tr', null, columns.map((c) => h('th', { class: [c.class, c.hideMobile ? 'hide-mobile' : null].filter(Boolean).join(' ') || null, style: c.align ? { textAlign: c.align } : null }, c.label))));
  const tbody = h('tbody', null, rows.map((r) => h('tr', {
    class: opts.onRow ? 'clickable' : null,
    tabindex: opts.onRow ? '0' : null,
    onclick: opts.onRow ? () => opts.onRow(r) : null,
    onkeydown: opts.onRow ? (e) => { if (e.key === 'Enter') opts.onRow(r); } : null,
  }, columns.map((c) => {
    const v = c.render ? c.render(r) : r[c.key];
    const cls = [c.class, c.hideMobile ? 'hide-mobile' : null, c.primary ? 'cell-primary' : null].filter(Boolean).join(' ');
    return h('td', { class: cls || null, 'data-label': c.label, style: c.align ? { textAlign: c.align } : null }, v instanceof Node ? v : (v == null ? '—' : String(v)));
  }))));
  return h('div', { class: `table-wrap ${opts.class || ''}`.trim() }, h('table', { class: 'table' }, thead, tbody));
}

export function segmented(options, value, onChange) {
  const wrap = h('div', { class: 'segmented', role: 'tablist' });
  const render = (val) => {
    clear(wrap);
    options.forEach(([v, label]) => wrap.append(h('button', {
      class: `seg ${v === val ? 'active' : ''}`,
      role: 'tab',
      'aria-selected': v === val ? 'true' : 'false',
      onclick: () => { render(v); onChange(v); },
    }, label)));
  };
  render(value);
  return wrap;
}

export function toggle(checked, onChange, label) {
  const input = h('input', { type: 'checkbox', class: 'switch-input', checked: !!checked, 'aria-label': label || null });
  input.addEventListener('change', () => onChange(input.checked, input));
  return h('label', { class: 'switch' }, input, h('span', { class: 'switch-track' }, h('span', { class: 'switch-thumb' })));
}

// Score ring (0-100). Higher is better.
export function ring(score, opts = {}) {
  const size = opts.size || 120;
  const stroke = opts.stroke || 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = score == null ? 0 : Math.max(0, Math.min(100, score));
  const tone = score == null ? 'none' : v >= 80 ? 'good' : v >= 60 ? 'warn' : 'bad';
  const svg = s('svg', { class: `ring ring-${tone}`, width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': opts.label || `Score ${score ?? 'unknown'}` },
    s('circle', { class: 'ring-bg', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke, fill: 'none' }),
    s('circle', { class: 'ring-fg', cx: size / 2, cy: size / 2, r, 'stroke-width': stroke, fill: 'none', 'stroke-dasharray': `${c}`, 'stroke-dashoffset': `${c * (1 - v / 100)}`, transform: `rotate(-90 ${size / 2} ${size / 2})`, 'stroke-linecap': 'round' }));
  return h('div', { class: 'ring-wrap', style: { width: `${size}px`, height: `${size}px` } }, svg,
    h('div', { class: 'ring-text' },
      h('div', { class: 'ring-num' }, score == null ? '—' : String(Math.round(score))),
      opts.caption ? h('div', { class: 'ring-cap' }, opts.caption) : null));
}

// Horizontal meter 0..1
export function meter(frac, opts = {}) {
  const v = frac == null ? 0 : Math.max(0, Math.min(1, frac));
  return h('div', { class: `meter ${opts.alert ? 'meter-alert' : ''}`, role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '1', 'aria-valuenow': String(v) },
    h('div', { class: 'meter-fill', style: { width: `${v * 100}%` } }));
}

// ---- Toasts ---------------------------------------------------------------

export function toast(message, kind = 'info', ms = 4200) {
  let host = document.getElementById('toasts');
  if (!host) { host = h('div', { id: 'toasts', class: 'toasts', 'aria-live': 'polite' }); document.body.append(host); }
  const t = h('div', { class: `toast toast-${kind}` }, message);
  host.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
}

// ---- Navigation helpers ---------------------------------------------------

export function openDevice(id) {
  if (!id) return;
  const [path, qs] = location.hash.replace(/^#/, '').split('?');
  const q = new URLSearchParams(qs || '');
  q.set('device', id);
  location.hash = `#${path && path !== '/' ? path : '/overview'}?${q}`;
}

export function closeDevice() {
  const [path, qs] = location.hash.replace(/^#/, '').split('?');
  const q = new URLSearchParams(qs || '');
  q.delete('device');
  const rest = q.toString();
  const base = path && path.startsWith('/devices/') ? '/devices' : (path || '/overview');
  location.hash = `#${base}${rest ? `?${rest}` : ''}`;
}

export function link(href, text, cls) {
  return h('a', { href, class: cls || null }, text);
}

// Starts a scan job, handling the consent (403) case. Returns the finished job or null.
export async function runScan(kind, button, onProgress) {
  const original = button ? button.textContent : '';
  const set = (txt, disabled) => { if (button) { button.textContent = txt; button.disabled = disabled; } };
  try {
    set('Starting…', true);
    const { job_id: jobId } = await api.post('/api/scan', { kind, confirm: true });
    const job = await watchJob(jobId, (j) => {
      set(j.progress != null ? `Scanning… ${Math.round(j.progress * 100)}%` : 'Scanning…', true);
      onProgress && onProgress(j);
    });
    toast(job.message || 'Scan complete', 'ok');
    return job;
  } catch (err) {
    if (err.status === 403) {
      toast(h('span', null, err.detail || 'Active scanning is not allowed yet.', ' ', h('a', { href: '#/settings' }, 'Open Settings')), 'warn', 7000);
    } else {
      toast(err.detail || err.message || 'Scan failed', 'error');
    }
    return null;
  } finally {
    set(original, false);
  }
}

export function scanButton(kind, label, onDone, cls = 'btn') {
  const btn = h('button', { class: cls }, label);
  btn.addEventListener('click', async () => {
    const job = await runScan(kind, btn);
    if (job && onDone) onDone(job);
  });
  return btn;
}

const CATEGORY_LABELS = { hub: 'Smart-home hub', tv: 'TV', iot: 'IoT device', nas: 'NAS', access_point: 'Access point', streamer: 'Streaming device', console: 'Game console' };
export function catLabel(c) { return c ? (CATEGORY_LABELS[c] || fmt.title(c)) : 'Unknown'; }

export const CATEGORY_ICON = {
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm3 17h2',
  tablet: 'M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm5 17h2',
  laptop: 'M5 5h14v10H5zM2 19h20',
  desktop: 'M3 4h18v12H3zM9 20h6M12 16v4',
  computer: 'M3 4h18v12H3zM9 20h6M12 16v4',
  hub: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  tv: 'M3 5h18v12H3zM8 21h8',
  streamer: 'M4 9h16v6H4zM8 12h.01',
  speaker: 'M7 3h10v18H7zM12 15a2 2 0 1 0 0-.01M12 7h.01',
  camera: 'M3 8h12v8H3zM15 11l6-3v8l-6-3',
  printer: 'M6 9V3h12v6M6 17H4v-6h16v6h-2M7 14h10v7H7z',
  iot: 'M12 3v3M12 18v3M3 12h3M18 12h3M7 7h10v10H7z',
  console: 'M6 9h12a4 4 0 0 1 0 8l-3-2H9l-3 2a4 4 0 0 1 0-8zM8 12v2M7 13h2M16 13h.01',
  nas: 'M5 3h14v18H5zM5 9h14M5 15h14M8 6h.01M8 12h.01M8 18h.01',
  router: 'M3 14h18v6H3zM7 17h.01M11 17h.01M8 14l-2-6M16 14l2-6',
  access_point: 'M4 10h16v4H4zM8 7a6 6 0 0 1 8 0M6 4a10 10 0 0 1 12 0',
  wearable: 'M8 7h8v10H8zM9 7l1-4h4l1 4M9 17l1 4h4l1-4',
  internet: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  unknown: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01',
};

export function icon(name, size = 20) {
  const d = CATEGORY_ICON[name] || CATEGORY_ICON.unknown;
  return s('svg', { class: 'icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    s('path', { d }));
}

export function riskPill(level) {
  if (!level) return pill('Unknown');
  const map = { low: '', medium: 'alert-soft', high: 'alert', critical: 'alert-strong' };
  return pill(`${fmt.title(level)} risk`, map[level] ?? '');
}

export function deviceName(d) {
  return (d && (d.label || d.name || fv(d.hostname) || d.ip || d.mac || d.id)) || 'Unknown device';
}

export function deviceCell(d, sub) {
  const cat = fv(d.category) || d.category || 'unknown';
  return h('div', { class: 'device-cell' },
    h('div', { class: `li-icon ${d.risk && (d.risk.level === 'high' || d.risk.level === 'critical') ? 'alert' : ''}` }, icon(typeof cat === 'string' ? cat : 'unknown', 18)),
    h('div', { class: 'device-cell-text' },
      h('div', { class: 'cell-main li-title' }, deviceName(d)),
      sub !== undefined ? (sub ? h('div', { class: 'cell-sub li-sub' }, sub) : null) : h('div', { class: 'cell-sub li-sub' }, [d.ip, fv(d.vendor)].filter(Boolean).join(' · ') || d.mac || '')));
}

// Poller that stops when the page cleans up.
export function poller(fn, ms) {
  let stopped = false;
  let t = null;
  const tick = async () => {
    if (stopped) return;
    try { await fn(); } catch (e) { console.warn(e); }
    if (!stopped) t = setTimeout(tick, ms);
  };
  t = setTimeout(tick, ms);
  return () => { stopped = true; clearTimeout(t); };
}

// Load data into a container with loading/error states.
export async function section(container, loader, renderFn) {
  clear(container).append(loading());
  try {
    const data = await loader();
    clear(container);
    const out = renderFn(data);
    if (out) container.append(out);
    return data;
  } catch (err) {
    clear(container).append(errorBox(err, () => section(container, loader, renderFn)));
    return null;
  }
}

export function pageHeader(title, subtitle, actions) {
  return h('header', { class: 'page-head' },
    h('div', null, h('h1', { class: 'page-title' }, title), subtitle ? h('p', { class: 'page-sub' }, subtitle) : null),
    actions ? h('div', { class: 'page-actions' }, actions) : null);
}
