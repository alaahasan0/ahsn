// Live topology: Internet → Router → Devices, drawn as SVG.
// The router sits in the centre; devices sit on one or two rings around it,
// leaving the top of the circle free for the uplink to the Internet.

import { s, h, openDevice, CATEGORY_ICON } from './components.js';

const W = 760;

function truncate(str, n) {
  str = String(str || '');
  return str.length > n ? `${str.slice(0, n - 1)}…` : str;
}

function nodeIcon(kind, x, y, size) {
  const d = CATEGORY_ICON[kind] || CATEGORY_ICON.unknown;
  const scale = size / 24;
  return s('path', {
    d,
    transform: `translate(${x - size / 2} ${y - size / 2}) scale(${scale})`,
    fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    class: 'topo-icon',
  });
}

export function topology(data, opts = {}) {
  const nodes = (data && data.nodes) || [];
  const internet = nodes.find((n) => n.kind === 'internet') || { id: 'internet', kind: 'internet', label: 'Internet', online: null };
  const router = nodes.find((n) => n.kind === 'router') || { id: 'router', kind: 'router', label: 'Router' };
  const devices = nodes.filter((n) => n.kind !== 'internet' && n.kind !== 'router')
    .sort((a, b) => (b.online === true) - (a.online === true) || String(a.label).localeCompare(String(b.label)));

  const max = opts.max || 40;
  const shown = devices.slice(0, max);
  const hidden = devices.length - shown.length;

  const ringCap = 14;
  const rings = shown.length > ringCap ? 2 : 1;
  const r1 = rings === 2 ? 170 : 190;
  const r2 = 280;
  const none = devices.length === 0;
  const H = none ? 300 : rings === 2 ? 700 : 560;
  const cx = W / 2;
  const cy = none ? 190 : rings === 2 ? 380 : 320;
  const ix = cx; const iy = 50;

  // Arc from 210° to 510° (i.e. skip the top 60° wedge reserved for the uplink)
  const startA = (-90 + 35) * (Math.PI / 180);
  const span = (360 - 70) * (Math.PI / 180);
  const place = (list, r) => list.map((n, i) => {
    const t = list.length === 1 ? 0.5 : i / (list.length - 1);
    const a = startA + t * span;
    return { n, x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
  let placed;
  if (rings === 2) {
    const inner = shown.slice(0, Math.ceil(shown.length * 0.42));
    const outer = shown.slice(inner.length);
    placed = [...place(inner, r1), ...place(outer, r2)];
  } else {
    placed = place(shown, r1);
  }

  const svg = s('svg', { class: 'topo', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Network topology with ${devices.length} devices` });
  const links = s('g', { class: 'topo-links' });
  const nodesG = s('g', { class: 'topo-nodes' });
  svg.append(links, nodesG);

  const inetUp = internet.online;
  links.append(s('line', { x1: ix, y1: iy + 26, x2: cx, y2: cy - 34, class: `topo-link topo-uplink ${inetUp === false ? 'down' : ''} ${inetUp ? 'flow' : ''}` }));

  for (const p of placed) {
    links.append(s('line', { x1: cx, y1: cy, x2: p.x, y2: p.y, class: `topo-link ${p.n.online ? 'on' : 'off'}` }));
  }

  // Internet node
  const inet = s('g', { class: `topo-node topo-internet ${inetUp === false ? 'down' : ''}`, transform: '' },
    s('circle', { cx: ix, cy: iy, r: 24, class: 'topo-circle' }),
    nodeIcon('internet', ix, iy, 24),
    s('text', { x: ix + 36, y: iy + 5, class: 'topo-label topo-label-strong', 'text-anchor': 'start' },
      inetUp === false ? 'Internet — offline' : inetUp ? 'Internet' : 'Internet — unknown'));
  nodesG.append(inet);

  const rt = s('g', { class: 'topo-node topo-router' },
    s('circle', { cx, cy, r: 34, class: 'topo-circle' }),
    nodeIcon('router', cx, cy, 30),
    s('text', { x: cx, y: cy + 54, class: 'topo-label topo-label-strong', 'text-anchor': 'middle' }, truncate(router.label || 'Router', 24)));
  if (router.id && router.id !== 'router') {
    rt.classList.add('clickable');
    rt.addEventListener('click', () => openDevice(router.id));
  }
  nodesG.append(rt);

  for (const p of placed) {
    const n = p.n;
    const risky = n.risk === 'high' || n.risk === 'critical';
    const g = s('g', {
      class: `topo-node topo-device clickable ${n.online ? 'on' : 'off'} ${risky ? 'risky' : ''} ${n.is_self ? 'self' : ''}`,
      tabindex: '0', role: 'button', 'aria-label': `${n.label || 'Device'}${n.online ? '' : ' (offline)'}`,
    });
    const title = s('title');
    title.textContent = `${n.label || n.id}${n.online ? '' : ' — offline'}${n.risk ? ` — ${n.risk} risk` : ''}${n.is_self ? ' — this computer' : ''}`;
    g.append(title,
      s('circle', { cx: p.x, cy: p.y, r: 20, class: 'topo-circle' }),
      nodeIcon(n.category || 'unknown', p.x, p.y, 20));
    const below = p.y >= cy - 10;
    const lx = p.x;
    const ly = below ? p.y + 36 : p.y - (n.is_self ? 41 : 28);
    g.append(s('text', { x: lx, y: ly, class: 'topo-label', 'text-anchor': 'middle' }, truncate(n.label || n.id, 16)));
    if (n.is_self) g.append(s('text', { x: lx, y: ly + 13, class: 'topo-label topo-sub', 'text-anchor': 'middle' }, 'This computer'));
    g.addEventListener('click', () => openDevice(n.id));
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDevice(n.id); } });
    nodesG.append(g);
  }

  if (!devices.length) {
    nodesG.append(s('text', { x: cx, y: cy + 84, class: 'topo-label topo-empty', 'text-anchor': 'middle' }, 'No devices discovered yet'));
  }

  const legend = h('div', { class: 'topo-legend' },
    h('span', { class: 'legend-item' }, h('span', { class: 'legend-dot on' }), 'Online'),
    h('span', { class: 'legend-item' }, h('span', { class: 'legend-dot off' }), 'Offline'),
    h('span', { class: 'legend-item' }, h('span', { class: 'legend-dot risky' }), 'High risk'),
    hidden > 0 ? h('span', { class: 'legend-item' }, `+${hidden} more — see Connected Devices`) : null);

  return h('div', { class: 'topo-wrap' }, svg, legend);
}
