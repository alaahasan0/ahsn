// App shell: navigation, hash router, theme and the device profile panel.

import { h, clear, errorBox, loading, closeDevice } from './components.js';
import { live } from './api.js';
import { renderDevicePanel } from './pages/device.js';

const NAV = [
  ['overview', 'Overview', 'M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10'],
  ['devices', 'Connected Devices', 'M4 5h16v11H4zM8 20h8M12 16v4'],
  ['live', 'Live Traffic', 'M3 12h4l3-8 4 16 3-8h4'],
  ['performance', 'Internet Performance', 'M12 14l4-4M4 18a8 8 0 1 1 16 0'],
  ['activity', 'Network Activity', 'M4 6h16M4 12h10M4 18h6'],
  ['security', 'Security Center', 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'],
  ['router', 'Router Intelligence', 'M3 14h18v6H3zM7 17h.01M11 17h.01M8 14l-2-6M16 14l2-6'],
  ['history', 'History & Analytics', 'M4 20V10M10 20V4M16 20v-7M22 20H2'],
  ['settings', 'Settings', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'],
];

const PAGES = {
  overview: () => import('./pages/overview.js'),
  devices: () => import('./pages/devices.js'),
  live: () => import('./pages/live.js'),
  performance: () => import('./pages/performance.js'),
  activity: () => import('./pages/activity.js'),
  security: () => import('./pages/security.js'),
  router: () => import('./pages/router.js'),
  history: () => import('./pages/history.js'),
  settings: () => import('./pages/settings.js'),
};

// ---- Theme ----------------------------------------------------------------

const THEME_KEY = 'netintel.theme';
function storedTheme() { try { return localStorage.getItem(THEME_KEY); } catch { return null; } }
export function setTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme; else delete root.dataset.theme;
  try { if (theme === 'light' || theme === 'dark') localStorage.setItem(THEME_KEY, theme); else localStorage.removeItem(THEME_KEY); } catch { /* storage unavailable */ }
  document.dispatchEvent(new CustomEvent('themechange'));
}
export function currentTheme() { return storedTheme() || 'system'; }
function effectiveDark() {
  const t = document.documentElement.dataset.theme;
  if (t) return t === 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

// ---- Shell ----------------------------------------------------------------

function navIcon(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); svg.append(p);
  return svg;
}

const main = h('main', { class: 'main', id: 'main', tabindex: '-1' });
const navLinks = new Map();
const connDot = h('span', { class: 'dot dot-unknown' });
const connText = h('span', null, 'Connecting…');

function themeButton() {
  const btn = h('button', { class: 'icon-btn theme-btn', 'aria-label': 'Toggle dark mode', title: 'Toggle dark mode' });
  const draw = () => {
    clear(btn).append(navIcon(effectiveDark()
      ? 'M12 4V2M12 22v-2M4.9 4.9 3.5 3.5M20.5 20.5l-1.4-1.4M4 12H2M22 12h-2M4.9 19.1l-1.4 1.4M20.5 3.5l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z'
      : 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'));
  };
  btn.addEventListener('click', () => { setTheme(effectiveDark() ? 'light' : 'dark'); draw(); });
  document.addEventListener('themechange', draw);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', draw);
  draw();
  return btn;
}

function buildShell() {
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' },
    NAV.map(([id, label, d]) => {
      const a = h('a', { href: `#/${id}`, class: 'nav-link', 'data-page': id }, navIcon(d), h('span', { class: 'nav-text' }, label));
      navLinks.set(id, a);
      return a;
    }));

  const drawerToggle = h('button', { class: 'icon-btn menu-btn', 'aria-label': 'Open menu', 'aria-expanded': 'false' },
    navIcon('M4 7h16M4 12h16M4 17h16'));
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar' },
    h('div', { class: 'brand' },
      h('div', { class: 'brand-mark', 'aria-hidden': 'true' }),
      h('div', { class: 'brand-text' }, h('div', { class: 'brand-name' }, 'NetIntel'), h('div', { class: 'brand-sub' }, 'Home Network Intelligence'))),
    nav,
    h('div', { class: 'sidebar-foot' },
      h('div', { class: 'conn' }, connDot, connText),
      h('div', { class: 'local-note' }, 'Runs locally. Your network data stays on this machine.')));
  const scrim = h('div', { class: 'scrim', hidden: true });
  const close = () => { document.body.classList.remove('drawer-open'); drawerToggle.setAttribute('aria-expanded', 'false'); scrim.hidden = true; };
  drawerToggle.addEventListener('click', () => {
    const open = !document.body.classList.contains('drawer-open');
    document.body.classList.toggle('drawer-open', open);
    drawerToggle.setAttribute('aria-expanded', String(open));
    scrim.hidden = !open;
  });
  scrim.addEventListener('click', close);
  nav.addEventListener('click', close);

  const topbar = h('div', { class: 'topbar' },
    drawerToggle,
    h('div', { class: 'topbar-title', id: 'topbar-title' }, 'NetIntel'),
    h('div', { class: 'topbar-actions' }, themeButton()));

  const panel = h('div', { class: 'panel-host', id: 'panel-host' });
  document.body.append(h('a', { href: '#main', class: 'skip' }, 'Skip to content'),
    h('div', { class: 'app' }, sidebar, scrim, h('div', { class: 'content' }, topbar, main)), panel);

  live.onStatus((ok) => {
    connDot.className = `dot ${ok ? 'dot-good' : 'dot-bad'}`;
    connText.textContent = ok ? 'Live' : 'Reconnecting…';
  });
}

// ---- Router ---------------------------------------------------------------

let currentPath = null;
let cleanup = null;
let panelCleanup = null;
let renderToken = 0;

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/overview';
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { path, parts, params: new URLSearchParams(qs || '') };
}

async function renderPage(parts, params) {
  const pageId = PAGES[parts[0]] ? parts[0] : 'overview';
  navLinks.forEach((a, id) => a.classList.toggle('active', id === pageId));
  const label = NAV.find((n) => n[0] === pageId)[1];
  document.title = `${label} · NetIntel`;
  document.getElementById('topbar-title').textContent = label;
  if (cleanup) { try { cleanup(); } catch (e) { console.warn(e); } cleanup = null; }
  const token = ++renderToken;
  clear(main).append(loading());
  main.classList.remove('enter');
  try {
    const mod = await PAGES[pageId]();
    if (token !== renderToken) return;
    const root = h('div', { class: 'page' });
    clear(main).append(root);
    const result = await mod.render(root, { parts, params });
    if (token !== renderToken) { if (typeof result === 'function') result(); return; }
    cleanup = typeof result === 'function' ? result : null;
    requestAnimationFrame(() => main.classList.add('enter'));
  } catch (err) {
    console.error(err);
    if (token === renderToken) clear(main).append(errorBox(err, () => renderPage(parts, params)));
  }
}

function renderPanel(deviceId) {
  const host = document.getElementById('panel-host');
  if (panelCleanup) { try { panelCleanup(); } catch (e) { console.warn(e); } panelCleanup = null; }
  if (!deviceId) {
    host.classList.remove('open');
    setTimeout(() => { if (!host.classList.contains('open')) clear(host); }, 260);
    document.body.classList.remove('panel-open');
    return;
  }
  clear(host);
  const scrim = h('div', { class: 'panel-scrim', onclick: closeDevice });
  const panel = h('aside', { class: 'panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Device profile', tabindex: '-1' });
  host.append(scrim, panel);
  document.body.classList.add('panel-open');
  requestAnimationFrame(() => { host.classList.add('open'); panel.focus({ preventScroll: true }); });
  panelCleanup = renderDevicePanel(panel, deviceId);
}

function route() {
  const { path, parts, params } = parseHash();
  let deviceId = params.get('device');
  // #/devices/<id> deep link opens the devices page with the profile.
  if (parts[0] === 'devices' && parts[1]) deviceId = decodeURIComponent(parts.slice(1).join('/'));
  const basePath = parts[0] === 'devices' ? '/devices' : path;
  const pageParams = new URLSearchParams(params); pageParams.delete('device');
  const key = `${basePath}?${pageParams}`;
  if (key !== currentPath) {
    currentPath = key;
    renderPage(basePath.split('/').filter(Boolean), pageParams);
  }
  renderPanel(deviceId);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('panel-open')) closeDevice();
});

// ---- Boot -----------------------------------------------------------------

const saved = storedTheme();
if (saved) document.documentElement.dataset.theme = saved;
buildShell();
live.start();
window.addEventListener('hashchange', route);
route();
