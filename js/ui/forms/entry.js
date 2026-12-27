/*
 * Detail view for one ledger entry, showing its impact on the cumulative
 * outstanding balance, with Edit / Delete for payments and adjustments.
 */

import { html, frag, $, openSheet } from '../dom.js';
import { COMPANIES, buildLedger, ledgerHorizon } from '../../engine/ledger.js';
import { money, signed, formatDate, formatMonth } from '../format.js';
import { openPaymentForm } from './payment.js';
import { openAdjustmentForm } from './adjustment.js';
import * as store from '../../state.js';

const TITLES = { opening: 'Opening Balance', salary: 'Salary Accrued', payment: 'Payment Received', adjustment: 'Balance Adjustment' };

/** Open the detail sheet for a ledger entry id (or an entry object). */
export function openEntry(idOrEntry) {
  const state = store.getState();
  const id = typeof idOrEntry === 'string' ? idOrEntry : idOrEntry.id;
  // Build far enough ahead to include future-dated records too.
  const ledger = buildLedger(state, ledgerHorizon(state, store.today()));
  const e = ledger.find((x) => x.id === id);
  if (!e) return null;

  const rows = [];
  const row = (label, value, cls = '') => rows.push(html`<div class="row"><span class="label">${label}</span><span class="value ${cls}">${value}</span></div>`);

  row('Date', formatDate(e.date));
  if (e.type === 'salary') {
    row('Salary month', formatMonth(e.month));
    row('Due', 'Last day of the month');
  }
  if (e.type === 'payment') {
    if (e.smartOfficeCents) row(COMPANIES.smartOffice, money(e.smartOfficeCents), 'figure');
    if (e.classSolutionCents) row(COMPANIES.classSolution, money(e.classSolutionCents), 'figure');
    if (e.unspecifiedCents) row(COMPANIES.unspecified, money(e.unspecifiedCents), 'figure');
    if (e.reference) row('Reference', e.reference);
    row('Received in advance', e.advanceCents ? money(e.advanceCents) : 'No', e.advanceCents ? 'figure is-positive' : '');
  }
  if (e.type === 'adjustment') row('Reason', e.reason);

  const content = frag(html`
    <div class="sheet-hero">
      <p class="eyebrow">${TITLES[e.type]}</p>
      <p class="figure-hero figure-medium">${e.type === 'opening' ? money(e.amountCents) : money(Math.abs(e.amountCents))}</p>
      <p class="muted">${formatDate(e.date)}</p>
    </div>
    <div class="group">${rows}</div>
    ${e.type === 'payment' && e.notes ? html`<p class="group-label">Notes</p><div class="group"><div class="row notes">${e.notes}</div></div>` : ''}

    <p class="group-label">Impact on outstanding balance</p>
    <div class="group">
      <div class="row"><span class="label">Before</span><span class="value figure">${money(e.balanceBeforeCents)}</span></div>
      <div class="row"><span class="label">${e.type === 'payment' ? 'Received' : 'Change'}</span><span class="value figure ${e.effectCents < 0 ? 'is-positive' : ''}">${signed(e.effectCents)}</span></div>
      <div class="row row-total"><span class="label">After</span><span class="value figure">${money(e.balanceCents)}</span></div>
    </div>
    ${e.type === 'salary' ? html`<p class="footnote">Salary is added automatically on the last calendar day of each month.</p>` : ''}
    ${e.type === 'opening' ? html`<p class="footnote">To change the opening balance, use Adjust Balance. The change is recorded as its own entry.</p>` : ''}
  `);

  const editable = (e.type === 'payment' || e.type === 'adjustment') && !store.isDemo();
  const sheet = openSheet({
    title: TITLES[e.type],
    content,
    actionLabel: editable ? 'Edit' : undefined,
    onAction: () => {
      sheet.close();
      if (e.type === 'payment') openPaymentForm(e.source);
      else openAdjustmentForm(e.source);
    },
  });
  return sheet;
}
