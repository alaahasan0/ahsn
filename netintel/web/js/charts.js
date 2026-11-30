// Small canvas charts: time-series lines/areas and bars, DPR-aware, with a
// hover tooltip. Colours come from CSS custom properties so they follow theme.

import { h } from './components.js';

function cssVar(name, el = document.documentElement) {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

function niceMax(v) {
  if (!v || v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}

/**
 * timeChart(opts) → { el, setData(points), destroy() }
 * opts.series: [{key, label, color: 'accent'|'alert'|'muted', area: bool, format(v)}]
 * opts.height, opts.format (y-axis label), opts.timeFormat(ts), opts.yMin
 * points: [{ts, [key]: number|null}]
 */
export function timeChart(opts) {
  const height = opts.height || 220;
  const canvas = h('canvas', { class: 'chart-canvas', role: 'img', 'aria-label': opts.label || 'Chart' });
  const tip = h('div', { class: 'chart-tip', hidden: true });
  const legend = h('div', { class: 'chart-legend' }, opts.series.map((s) => h('span', { class: 'legend-item' },
    h('span', { class: `legend-swatch swatch-${s.color || 'accent'}` }), s.label)));
  const wrap = h('div', { class: 'chart', style: { height: `${height}px` } }, canvas, tip);
  const el = h('div', { class: 'chart-block' }, opts.series.length > 1 || opts.legend ? legend : null, wrap);
  let points = [];
  let hoverIdx = null;
  let raf = 0;

  const colorOf = (c) => {
    if (c === 'alert') return cssVar('--alert');
    if (c === 'muted') return cssVar('--text-3');
    return cssVar('--accent');
  };

  function draw() {
    raf = 0;
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth;
    const hgt = wrap.clientHeight;
    if (!w || !hgt) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(hgt * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${hgt}px`;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const padL = 56; const padR = 12; const padT = 10; const padB = 24;
    const cw = Math.max(10, w - padL - padR);
    const ch = Math.max(10, hgt - padT - padB);
    const font = cssVar('--font') || 'sans-serif';
    ctx.font = `11px ${font}`;
    const grid = cssVar('--grid');
    const text3 = cssVar('--text-3');

    let maxV = 0;
    let minT = Infinity; let maxT = -Infinity;
    for (const p of points) {
      if (p.ts < minT) minT = p.ts;
      if (p.ts > maxT) maxT = p.ts;
      for (const s of opts.series) {
        const v = p[s.key];
        if (v != null && v > maxV) maxV = v;
      }
    }
    const yMax = niceMax(maxV * 1.1 || opts.yDefaultMax || 1);
    const yMin = opts.yMin || 0;
    if (!Number.isFinite(minT)) { minT = Date.now() / 1000 - 60; maxT = Date.now() / 1000; }
    if (maxT === minT) maxT = minT + 1;
    const x = (t) => padL + ((t - minT) / (maxT - minT)) * cw;
    const y = (v) => padT + ch - ((v - yMin) / (yMax - yMin)) * ch;

    // grid + y labels
    ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.fillStyle = text3; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const v = yMin + ((yMax - yMin) * i) / ticks;
      const yy = Math.round(y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + cw, yy); ctx.stroke();
      ctx.fillText(opts.yFormat ? opts.yFormat(v) : String(Math.round(v)), padL - 8, yy);
    }
    // x labels
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const tf = opts.timeFormat || ((t) => new Date(t * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
    const xt = Math.max(2, Math.min(6, Math.floor(cw / 90)));
    for (let i = 0; i <= xt; i++) {
      const t = minT + ((maxT - minT) * i) / xt;
      const xx = x(t);
      ctx.textAlign = i === 0 ? 'left' : i === xt ? 'right' : 'center';
      ctx.fillText(tf(t), xx, padT + ch + 7);
    }

    if (!points.length) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = text3; ctx.font = `13px ${font}`;
      ctx.fillText(opts.emptyText || 'No data yet', padL + cw / 2, padT + ch / 2);
      return;
    }

    // series (break lines on nulls and on gaps larger than gapSec)
    const gap = opts.gapSec || Infinity;
    for (const s of opts.series) {
      const color = colorOf(s.color);
      const segs = [];
      let cur = [];
      let lastT = null;
      for (const p of points) {
        const v = p[s.key];
        if (v == null || (lastT != null && p.ts - lastT > gap)) { if (cur.length) segs.push(cur); cur = []; }
        if (v != null) cur.push([x(p.ts), y(Math.min(v, yMax))]);
        lastT = p.ts;
      }
      if (cur.length) segs.push(cur);
      for (const seg of segs) {
        if (s.area) {
          const grad = ctx.createLinearGradient(0, padT, 0, padT + ch);
          grad.addColorStop(0, hexAlpha(color, 0.22));
          grad.addColorStop(1, hexAlpha(color, 0.0));
          ctx.fillStyle = grad;
          ctx.beginPath(); ctx.moveTo(seg[0][0], padT + ch);
          seg.forEach(([px, py]) => ctx.lineTo(px, py));
          ctx.lineTo(seg[seg.length - 1][0], padT + ch); ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = color; ctx.lineWidth = s.width || 1.8; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        if (s.dashed) ctx.setLineDash([4, 4]); else ctx.setLineDash([]);
        ctx.beginPath();
        seg.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        if (seg.length === 1) { ctx.arc(seg[0][0], seg[0][1], 2, 0, Math.PI * 2); }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // hover
    if (hoverIdx != null && points[hoverIdx]) {
      const p = points[hoverIdx];
      const xx = x(p.ts);
      ctx.strokeStyle = text3; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(xx + 0.5, padT); ctx.lineTo(xx + 0.5, padT + ch); ctx.stroke(); ctx.setLineDash([]);
      for (const s of opts.series) {
        const v = p[s.key];
        if (v == null) continue;
        ctx.fillStyle = colorOf(s.color);
        ctx.beginPath(); ctx.arc(xx, y(Math.min(v, yMax)), 3.5, 0, Math.PI * 2); ctx.fill();
      }
      tip.hidden = false;
      tip.replaceChildren(
        h('div', { class: 'tip-time' }, (opts.tipTime || ((t) => new Date(t * 1000).toLocaleString()))(p.ts)),
        ...opts.series.map((s) => h('div', { class: 'tip-row' },
          h('span', { class: `legend-swatch swatch-${s.color || 'accent'}` }),
          h('span', { class: 'tip-label' }, s.label),
          h('span', { class: 'tip-val' }, p[s.key] == null ? '—' : (s.format ? s.format(p[s.key]) : String(p[s.key]))))));
      const tw = tip.offsetWidth;
      let left = xx + 12;
      if (left + tw > w) left = xx - tw - 12;
      tip.style.left = `${Math.max(0, left)}px`;
      tip.style.top = `${padT}px`;
    } else {
      tip.hidden = true;
    }
  }

  function schedule() { if (!raf) raf = requestAnimationFrame(draw); }

  function onMove(e) {
    if (!points.length) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const padL = 56; const padR = 12;
    const cw = rect.width - padL - padR;
    const minT = points[0].ts; const maxT = points[points.length - 1].ts || minT + 1;
    const t = minT + ((px - padL) / cw) * (maxT - minT);
    let lo = 0; let hi = points.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid].ts < t) lo = mid; else hi = mid; }
    hoverIdx = Math.abs(points[lo].ts - t) < Math.abs(points[hi].ts - t) ? lo : hi;
    schedule();
  }
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', () => { hoverIdx = null; schedule(); });

  const ro = new ResizeObserver(schedule);
  ro.observe(wrap);
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const themeObs = new MutationObserver(schedule);
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  mq.addEventListener?.('change', schedule);

  return {
    el,
    setData(p) { points = (p || []).slice().sort((a, b) => a.ts - b.ts); if (hoverIdx != null && hoverIdx >= points.length) hoverIdx = null; schedule(); },
    push(p, maxAgeSec) {
      points.push(p);
      if (maxAgeSec) { const cut = p.ts - maxAgeSec; while (points.length && points[0].ts < cut) points.shift(); }
      schedule();
    },
    get points() { return points; },
    destroy() { ro.disconnect(); themeObs.disconnect(); mq.removeEventListener?.('change', schedule); cancelAnimationFrame(raf); },
  };
}

function hexAlpha(color, a) {
  const c = color.trim();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map((x) => x + x).join('');
    const n = parseInt(hex.slice(0, 6), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) { const [r, g, b] = m[1].split(',').map((x) => x.trim()); return `rgba(${r}, ${g}, ${b}, ${a})`; }
  return c;
}

/**
 * barChart({items:[{label, values:{key:num}}], series:[{key,label,color}], format, height})
 * Simple grouped vertical bars, built with DOM for crispness and accessibility.
 */
export function barChart(opts) {
  const items = opts.items || [];
  const max = niceMax(Math.max(0, ...items.flatMap((it) => opts.series.map((s) => it.values[s.key] || 0))));
  const legend = opts.series.length > 1 ? h('div', { class: 'chart-legend' }, opts.series.map((s) => h('span', { class: 'legend-item' },
    h('span', { class: `legend-swatch swatch-${s.color || 'accent'}` }), s.label))) : null;
  if (!items.length) return h('div', { class: 'chart-block' }, h('div', { class: 'bars-empty' }, opts.emptyText || 'No data yet'));
  return h('div', { class: 'chart-block' }, legend,
    h('div', { class: 'bars', style: { height: `${opts.height || 180}px` } },
      items.map((it) => h('div', { class: 'bar-group', title: `${it.label}\n${opts.series.map((s) => `${s.label}: ${opts.format ? opts.format(it.values[s.key]) : it.values[s.key]}`).join('\n')}` },
        h('div', { class: 'bar-stack' }, opts.series.map((s) => h('div', {
          class: `bar bar-${s.color || 'accent'}`,
          style: { height: `${((it.values[s.key] || 0) / max) * 100}%` },
        }))),
        h('div', { class: 'bar-label' }, labelEvery(items, it))))));
}

function labelEvery(items, it) {
  const k = Math.max(1, Math.ceil(items.length / 8));
  const i = items.indexOf(it);
  return i % k === 0 ? (it.short || it.label) : '\u00a0';
}

/** sparkline(values, {color}) → small inline SVG */
export function sparkline(values, opts = {}) {
  const w = opts.width || 120; const hgt = opts.height || 32;
  const vals = values.filter((v) => v != null);
  const max = Math.max(1e-9, ...vals);
  const min = opts.zero === false ? Math.min(...vals) : 0;
  const pts = values.map((v, i) => (v == null ? null : [(i / Math.max(1, values.length - 1)) * w, hgt - 2 - ((v - min) / (max - min || 1)) * (hgt - 4)]));
  const d = pts.reduce((acc, p, i) => (p ? `${acc}${acc && pts[i - 1] ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}` : acc), '');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
  svg.setAttribute('class', `spark spark-${opts.color || 'accent'}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
