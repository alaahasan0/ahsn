import { api, watchJob, live } from '../api.js';
import {
  put, h, clear, fmt, card, pageHeader, table, empty, errorBox, loading, openDevice, ring, severity,
  SEV_ORDER, toast, riskPill, segmented,
} from '../components.js';

export async function render(root) {
  const runBtn = h('button', { class: 'btn btn-primary' }, 'Run assessment');
  const head = pageHeader('Security Center', 'A defensive, read-only assessment. No exploitation, brute-forcing, credential testing or disruptive scans.', runBtn);
  const top = h('div', { class: 'grid g-wide' });
  const findingsCard = card('Findings');
  const findingsBody = h('div', null, loading());
  put(findingsCard, findingsBody);
  const devCard = card('Device risk scores', { subtitle: 'Higher means more exposure' });
  const devBody = h('div', null, loading());
  put(devCard, devBody);
  const checksCard = card('Checks performed', { subtitle: 'What was evaluated, and what could not be' });
  const checksBody = h('div', null, loading());
  put(checksCard, checksBody);
  const err = h('div');
  put(root, head, err, top, findingsCard, h('div', { class: 'grid g-2' }, devCard, checksCard));

  let data = null;
  let showAcked = false;
  const open = new Set();

  function drawTop(d) {
    const counts = {};
    (d.findings || []).filter((f) => f.status !== 'acknowledged').forEach((f) => { counts[f.severity] = (counts[f.severity] || 0) + 1; });
    put(clear(top), 
      card(null, {},
        h('div', { class: 'score-row' },
          ring(d.score, { size: 136, caption: 'out of 100', label: `Network security score ${d.score ?? 'unknown'}` }),
          h('div', { class: 'stack', style: { gap: '6px', flex: '1', minWidth: '200px' } },
            h('div', { class: 'row' }, h('span', { class: 'big-grade' }, d.grade || '—'), h('span', { class: 'grade' }, 'Overall grade')),
            d.summary ? h('p', { class: 'prose' }, d.summary) : null,
            h('div', { class: 'small muted' }, d.last_run ? `Last assessed ${fmt.rel(d.last_run)}` : 'Not assessed yet — run an assessment.')))),
      card('Open findings by severity', {},
        h('div', { class: 'stack', style: { gap: '8px' } }, SEV_ORDER.map((s) => h('div', { class: 'row-between' }, severity(s), h('b', null, String(counts[s] || 0)))))));
  }

  function findingEl(f) {
    const isOpen = open.has(f.id);
    const el = h('div', { class: `finding ${isOpen ? 'open' : ''} ${f.status === 'acknowledged' ? 'acked' : ''}` });
    const headEl = h('div', { class: 'finding-head', role: 'button', tabindex: '0', 'aria-expanded': String(isOpen) },
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'),
      h('div', { class: 'finding-title' }, f.title,
        h('div', { class: 'finding-meta' }, [f.device_name, fmt.title(f.category), `first seen ${fmt.rel(f.first_seen)}`, f.status === 'acknowledged' ? 'acknowledged' : null].filter(Boolean).join(' · '))),
      severity(f.severity));
    const toggleOpen = () => { if (open.has(f.id)) open.delete(f.id); else open.add(f.id); el.replaceWith(findingEl(f)); };
    headEl.addEventListener('click', toggleOpen);
    headEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleOpen(); } });
    put(el, headEl);
    if (isOpen) {
      const ack = h('button', { class: 'btn btn-small' }, 'Acknowledge');
      ack.addEventListener('click', async () => {
        try { await api.post(`/api/security/findings/${encodeURIComponent(f.id)}/ack`, {}); toast('Acknowledged', 'ok', 1800); refresh(); } catch (e) { toast(e.detail || e.message, 'error'); }
      });
      put(el, h('div', { class: 'finding-body' },
        f.evidence && f.evidence.length ? h('div', null, h('h4', null, 'Evidence'), h('ul', null, f.evidence.map((x) => h('li', null, h('code', null, x))))) : null,
        f.explanation ? h('div', null, h('h4', null, 'Why it matters'), h('p', { class: 'prose' }, f.explanation)) : null,
        f.recommendation ? h('div', null, h('h4', null, 'Recommended action'), h('p', { class: 'prose' }, f.recommendation)) : null,
        h('div', { class: 'row' },
          f.status !== 'acknowledged' ? ack : null,
          f.device_id ? h('button', { class: 'btn btn-small btn-ghost', onclick: () => openDevice(f.device_id) }, 'Open device') : null)));
    }
    return el;
  }

  function drawFindings(d) {
    const all = (d.findings || []).slice().sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || (b.last_seen || 0) - (a.last_seen || 0));
    const shown = showAcked ? all : all.filter((f) => f.status !== 'acknowledged');
    const acked = all.length - all.filter((f) => f.status !== 'acknowledged').length;
    put(clear(findingsBody), 
      acked ? h('div', { style: { marginBottom: '12px' } }, segmented([['open', 'Open'], ['all', `All (${acked} acknowledged)`]], showAcked ? 'all' : 'open', (v) => { showAcked = v === 'all'; drawFindings(data); })) : null,
      shown.length
        ? h('div', null, SEV_ORDER.map((sev) => {
          const group = shown.filter((f) => f.severity === sev);
          if (!group.length) return null;
          return h('div', { style: { marginBottom: '8px' } }, h('div', { class: 'section-title', style: { margin: '10px 0 8px' } }, `${fmt.title(sev)} · ${group.length}`), group.map(findingEl));
        }))
        : empty(d.last_run ? 'No open findings' : 'No assessment yet', d.last_run ? 'Nothing was flagged with the data sources available. See “Checks performed” for what could not be evaluated.' : 'Run an assessment to check exposed ports, unknown devices, Wi-Fi security, DNS and connection patterns.'));
  }

  function drawDevices(d) {
    put(clear(devBody), table([
      { label: 'Device', render: (r) => r.name || r.id },
      { label: 'Score', class: 'num', render: (r) => (r.score != null ? String(r.score) : '—') },
      { label: 'Risk', render: (r) => riskPill(r.level) },
    ], (d.devices || []).slice().sort((a, b) => (b.score || 0) - (a.score || 0)), { onRow: (r) => openDevice(r.id), empty: 'No devices assessed yet' }));
  }

  function drawChecks(d) {
    const mark = { pass: ['mark-yes', '✓'], fail: ['mark-warn', '!'], warn: ['mark-warn', '!'], unavailable: ['mark-no', '–'] };
    put(clear(checksBody), (d.checks || []).length
      ? h('ul', { class: 'check-list' }, d.checks.map((c) => {
        const [cls, sym] = mark[c.status] || mark.unavailable;
        return h('li', null, h('span', { class: `mark ${cls}`, title: fmt.title(c.status) }, sym),
          h('div', null, h('div', null, c.name, h('span', { class: 'muted small' }, ` · ${fmt.title(c.status)}`)), c.detail ? h('div', { class: 'small muted' }, c.detail) : null));
      }))
      : empty('No checks run yet'));
  }

  async function refresh() {
    try {
      data = await api.get('/api/security');
      clear(err);
      drawTop(data); drawFindings(data); drawDevices(data); drawChecks(data);
    } catch (e) {
      put(clear(err), errorBox(e, refresh));
      if (!data) [findingsBody, devBody, checksBody].forEach((b) => clear(b));
    }
  }

  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    runBtn.textContent = 'Assessing…';
    try {
      const { job_id: jobId } = await api.post('/api/security/run', {});
      await watchJob(jobId, (j) => { if (j.progress != null) runBtn.textContent = `Assessing… ${Math.round(j.progress * 100)}%`; });
      toast('Assessment complete', 'ok');
      await refresh();
    } catch (e) {
      toast(e.detail || e.message || 'Assessment failed', 'error');
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = 'Run assessment';
    }
  });

  await refresh();
  const off = live.on('alert', () => refresh());
  return off;
}
