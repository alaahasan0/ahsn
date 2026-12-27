/*
 * Change history: every create, edit, delete and restore, newest first.
 */

import { html, frag, openSheet } from '../dom.js';
import { money, signed, formatDate } from '../format.js';
import * as store from '../../state.js';

const ACTION = { create: 'Added', update: 'Edited', delete: 'Deleted', restore: 'Restored backup' };
const ENTITY = { payment: 'payment', adjustment: 'adjustment', config: 'salary settings', all: '' };

function describe(a) {
  const r = a.after || a.before || {};
  if (a.entity === 'payment') return `${money(r.totalCents)} received ${formatDate(r.date)}`;
  if (a.entity === 'adjustment') return `${signed(r.amountCents)} on ${formatDate(r.date)} · ${r.reason || ''}`;
  if (a.entity === 'config') return `Start ${formatDate(r.startDate)} · salary ${money(r.salarySchedule?.at(-1)?.amountCents ?? 0)}`;
  if (a.action === 'restore') return `${a.after?.payments ?? 0} payments, ${a.after?.adjustments ?? 0} adjustments`;
  return '';
}

function changes(a) {
  if (a.action !== 'update' || !a.before || !a.after) return '';
  const fields = { date: 'date', totalCents: 'amount', amountCents: 'amount', smartOfficeCents: 'Smart Office', classSolutionCents: 'The Class', unspecifiedCents: 'not recorded', reference: 'reference', notes: 'notes', reason: 'reason', startDate: 'start date', salarySchedule: 'salary' };
  const changed = Object.keys(fields).filter((k) => JSON.stringify(a.before[k] ?? null) !== JSON.stringify(a.after[k] ?? null));
  return changed.length ? `Changed ${[...new Set(changed.map((k) => fields[k]))].join(', ')}` : '';
}

export async function openChangeHistory() {
  const log = await store.listAudit();
  openSheet({
    title: 'Change History',
    content: frag(html`
      <p class="sheet-intro">Every change to your records is kept here, including edits and deletions, so nothing is lost without a trace.</p>
      ${log.length ? html`<div class="group">${log.slice(0, 500).map((a) => html`
        <div class="row">
          <span class="tl-main">
            <span class="label">${ACTION[a.action] || a.action} ${ENTITY[a.entity] ?? a.entity}</span>
            <span class="subtle">${describe(a)}</span>
            ${changes(a) ? html`<span class="subtle">${changes(a)}</span>` : ''}
          </span>
          <span class="value subtle">${new Date(a.at).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
        </div>`)}</div>` : html`<p class="placeholder">No changes recorded yet.</p>`}
    `),
  });
}
