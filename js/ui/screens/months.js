/*
 * Monthly statements: every month from the tracking start, with opening
 * balance, salary accrued, payments, adjustments and closing balance, plus a
 * cumulative view. Selecting a month shows the position as of its final day.
 */

import { html, frag, $, $$, openSheet } from '../dom.js';
import { monthlyStatements, cumulativeStatements, positionAsOf, COMPANIES } from '../../engine/ledger.js';
import { money, signed, formatDate, formatMonth, plural } from '../format.js';
import { ledgerRow, showLedgerFor } from './ledger.js';
import { openEntry } from '../forms/entry.js';
import { exportMonthPdf } from '../../export/actions.js';
import * as store from '../../state.js';

let view = 'monthly';
let yearFilter = '';

export function renderMonths() {
  const state = store.getState();
  const today = store.today();
  const monthly = monthlyStatements(state, today, today);
  const cumulative = cumulativeStatements(state, today, today);
  const years = [...new Set(monthly.map((m) => m.month.slice(0, 4)))].reverse();
  const keep = (m) => !yearFilter || m.month.startsWith(yearFilter);

  const node = frag(html`
    <header class="page-header">
      <h1 class="title-large">Monthly Statements</h1>
    </header>
    <div class="filters">
      <div class="filter-row">
        <div class="segmented seg-inline">
          ${[['monthly', 'Monthly'], ['cumulative', 'Cumulative']].map(([v, l]) => html`<label><input type="radio" name="view" value="${v}" ${view === v ? 'checked' : ''}><span>${l}</span></label>`)}
        </div>
        <select name="year" class="select" aria-label="Year">
          <option value="">All years</option>
          ${years.map((y) => html`<option ${yearFilter === y ? 'selected' : ''}>${y}</option>`)}
        </select>
      </div>
    </div>

    ${view === 'monthly' ? html`
      <div class="table table-monthly" role="table">
        <div class="tr th" role="row">
          <span>Month</span><span>Opening</span><span>Salary</span><span>Received</span><span>Adjust.</span><span>Closing</span>
        </div>
        ${[...monthly].reverse().filter(keep).map((m) => html`
          <button type="button" class="tr" role="row" data-month="${m.month}">
            <span class="td-month">${formatMonth(m.month)}${m.isComplete ? '' : html` <span class="pill pill-settled">In progress</span>`}</span>
            <span class="figure" data-label="Opening">${money(m.openingCents)}</span>
            <span class="figure" data-label="Salary">${m.salaryCents ? signed(m.salaryCents) : '—'}</span>
            <span class="figure ${m.paymentsCents ? 'is-positive' : ''}" data-label="Received">${m.paymentsCents ? signed(-m.paymentsCents) : '—'}</span>
            <span class="figure" data-label="Adjust.">${m.adjustmentsCents ? signed(m.adjustmentsCents) : '—'}</span>
            <span class="figure td-strong" data-label="Closing">${money(m.closingCents)}</span>
          </button>`)}
      </div>` : html`
      <div class="table table-cumulative" role="table">
        <div class="tr th" role="row">
          <span>Month end</span><span>Salary to date</span><span>Received to date</span><span>Adjustments</span><span>Outstanding</span>
        </div>
        ${[...cumulative].reverse().filter(keep).map((m) => html`
          <button type="button" class="tr" role="row" data-month="${m.month}">
            <span class="td-month">${formatMonth(m.month)}${m.isComplete ? '' : html` <span class="pill pill-settled">In progress</span>`}</span>
            <span class="figure" data-label="Salary to date">${money(m.cumulativeAccruedCents)}</span>
            <span class="figure" data-label="Received to date">${money(m.cumulativePaidCents)}</span>
            <span class="figure" data-label="Adjustments">${m.cumulativeAdjustmentsCents ? signed(m.cumulativeAdjustmentsCents) : '—'}</span>
            <span class="figure td-strong" data-label="Outstanding">${money(m.closingCents)}</span>
          </button>`)}
      </div>`}
    <p class="footnote center">Select a month to see the position at the end of its final day.</p>
  `);

  node.querySelectorAll('input[name=view]').forEach((r) => r.addEventListener('change', () => { view = r.value; store.refreshView(); }));
  $('select[name=year]', node).addEventListener('change', (e) => { yearFilter = e.target.value; store.refreshView(); });
  $$('[data-month]', node).forEach((b) => b.addEventListener('click', () => openMonth(b.dataset.month)));
  return node;
}

/** Statement sheet for one month, as of its final day. */
export function openMonth(month) {
  const state = store.getState();
  const today = store.today();
  const m = monthlyStatements(state, `${month}-01`, today).find((x) => x.month === month);
  if (!m) return null;
  const pos = positionAsOf(state, m.dueDate);

  const content = frag(html`
    <div class="sheet-hero">
      <p class="eyebrow">Closing balance · ${formatDate(m.dueDate)}</p>
      <p class="figure-hero figure-medium">${money(m.closingCents)}</p>
      <p class="muted">${m.isComplete ? (m.closingCents > 0 ? 'Owed to you at month end' : m.closingCents < 0 ? 'Advance credit at month end' : 'Fully settled at month end') : 'Month in progress: shown as of its final day'}</p>
    </div>

    <p class="group-label">${formatMonth(month)}</p>
    <div class="group">
      <div class="row"><span class="label">Opening balance</span><span class="value figure">${money(m.openingCents)}</span></div>
      <div class="row"><span class="label">Salary accrued</span><span class="value figure">${signed(m.salaryCents)}</span></div>
      <div class="row"><span class="label">Payments received <span class="subtle">· ${m.paymentCount}</span></span><span class="value figure">${signed(-m.paymentsCents)}</span></div>
      ${m.adjustmentsCents ? html`<div class="row"><span class="label">Adjustments</span><span class="value figure">${signed(m.adjustmentsCents)}</span></div>` : ''}
      <div class="row row-total"><span class="label">Closing balance</span><span class="value figure">${money(m.closingCents)}</span></div>
    </div>

    ${m.paymentsCents ? html`
      <p class="group-label">Received by company</p>
      <div class="group">
        ${m.smartOfficeCents ? html`<div class="row"><span class="label">${COMPANIES.smartOffice}</span><span class="value figure">${money(m.smartOfficeCents)}</span></div>` : ''}
        ${m.classSolutionCents ? html`<div class="row"><span class="label">${COMPANIES.classSolution}</span><span class="value figure">${money(m.classSolutionCents)}</span></div>` : ''}
        ${m.unspecifiedCents ? html`<div class="row"><span class="label">${COMPANIES.unspecified}</span><span class="value figure">${money(m.unspecifiedCents)}</span></div>` : ''}
      </div>` : ''}

    <p class="group-label">Position on ${formatDate(m.dueDate)}</p>
    <div class="group">
      <div class="row"><span class="label">Salary accrued since start <span class="subtle">· ${plural(pos.salaryMonths, 'month')}</span></span><span class="value figure">${money(pos.accruedCents)}</span></div>
      <div class="row"><span class="label">Received since start</span><span class="value figure">${money(pos.paidCents)}</span></div>
      <div class="row row-total"><span class="label">Outstanding</span><span class="value figure">${money(pos.balanceCents)}</span></div>
    </div>

    ${m.entries.length ? html`
      <p class="group-label">Entries this month</p>
      <div class="group timeline">${m.entries.map(ledgerRow)}</div>` : ''}

    <div class="button-row">
      <button type="button" class="btn btn-secondary" id="month-ledger">Show in Ledger</button>
      <button type="button" class="btn" id="month-pdf">PDF Statement</button>
    </div>
  `);

  const sheet = openSheet({ title: formatMonth(month), content });
  $$('[data-entry]', sheet.body).forEach((b) => b.addEventListener('click', () => openEntry(b.dataset.entry)));
  $('#month-ledger', sheet.body).addEventListener('click', () => { sheet.close(); showLedgerFor({ month, order: 'oldest' }); });
  $('#month-pdf', sheet.body).addEventListener('click', () => exportMonthPdf(month));
  return sheet;
}
