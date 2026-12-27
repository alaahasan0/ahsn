/*
 * Ledger: every salary accrual, payment and adjustment in date order, with
 * filters and the running outstanding balance after each entry.
 */

import { html, raw, frag, $, $$ } from '../dom.js';
import { buildLedger, filterLedger, ledgerTotals, ledgerHorizon, COMPANIES } from '../../engine/ledger.js';
import { monthOf } from '../../engine/dates.js';
import { money, signed, formatDate, formatMonth } from '../format.js';
import { openEntry } from '../forms/entry.js';
import { openPaymentForm } from '../forms/payment.js';
import { openAdjustBalance } from '../forms/adjustment.js';
import { exportLedgerCsv } from '../../export/actions.js';
import * as store from '../../state.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const TYPES = [['', 'All'], ['payment', 'Payments'], ['salary', 'Salary'], ['adjustment', 'Adjustments']];

// Filters survive switching tabs during the session.
const filters = { type: '', company: '', year: '', month: '', from: '', to: '', text: '', order: 'newest' };

/** Pre-set the ledger filters (e.g. from a monthly statement), then open the tab. */
export function showLedgerFor(partial) {
  Object.assign(filters, { type: '', company: '', year: '', month: '', from: '', to: '', text: '' }, partial);
  location.hash = 'ledger';
}

const isFiltered = () => ['type', 'company', 'year', 'month', 'from', 'to', 'text'].some((k) => filters[k]);

export function renderLedger() {
  const state = store.getState();
  const today = store.today();
  const all = buildLedger(state, ledgerHorizon(state, today)).filter((e) => e.type !== 'salary' || e.date <= today);
  const years = [...new Set(all.map((e) => e.date.slice(0, 4)))].sort().reverse();

  const shown = filterLedger(all, {
    types: filters.type ? [filters.type] : null,
    company: filters.company || null,
    year: filters.year,
    month: filters.month,
    from: filters.from,
    to: filters.to,
    text: filters.text,
  });
  const totals = ledgerTotals(shown);
  const ordered = filters.order === 'newest' ? [...shown].reverse() : shown;

  // Group by month for readability.
  const groups = [];
  for (const e of ordered) {
    const m = monthOf(e.date);
    if (!groups.length || groups[groups.length - 1].month !== m) groups.push({ month: m, entries: [] });
    groups[groups.length - 1].entries.push(e);
  }

  const node = frag(html`
    <header class="page-header">
      <h1 class="title-large">Ledger</h1>
      <div class="page-actions">
        <button class="btn btn-small btn-secondary" type="button" id="export-csv" title="Export the entries shown as CSV">Export CSV</button>
        <button class="btn btn-small btn-secondary" type="button" id="adjust">Adjust Balance</button>
        <button class="btn btn-small" type="button" id="add-payment">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add Payment</button>
      </div>
    </header>

    <div class="filters">
      <div class="chips" role="radiogroup" aria-label="Transaction type">
        ${TYPES.map(([v, l]) => html`<label class="chip"><input type="radio" name="type" value="${v}" ${filters.type === v ? 'checked' : ''}><span>${l}</span></label>`)}
      </div>
      <div class="filter-row">
        <select name="company" class="select" aria-label="Company">
          <option value="">All companies</option>
          ${Object.entries(COMPANIES).map(([k, l]) => html`<option value="${k}" ${filters.company === k ? 'selected' : ''}>${l}</option>`)}
        </select>
        <select name="year" class="select" aria-label="Year">
          <option value="">All years</option>
          ${years.map((y) => html`<option ${filters.year === y ? 'selected' : ''}>${y}</option>`)}
        </select>
        <select name="month" class="select" aria-label="Month">
          <option value="">All months</option>
          ${MONTHS.map((m, i) => { const v = String(i + 1).padStart(2, '0'); return html`<option value="${v}" ${filters.month === v || filters.month.endsWith(`-${v}`) ? 'selected' : ''}>${m}</option>`; })}
        </select>
        <select name="order" class="select" aria-label="Order">
          <option value="newest" ${filters.order === 'newest' ? 'selected' : ''}>Newest first</option>
          <option value="oldest" ${filters.order === 'oldest' ? 'selected' : ''}>Oldest first</option>
        </select>
      </div>
      <div class="filter-row">
        <label class="date-filter"><span>From</span><input type="date" name="from" class="select" value="${filters.from}"></label>
        <label class="date-filter"><span>To</span><input type="date" name="to" class="select" value="${filters.to}"></label>
        <input type="search" name="text" class="select search" placeholder="Search notes, references, reasons" value="${filters.text}">
        ${isFiltered() ? html`<button type="button" class="link-btn" id="clear">Clear</button>` : ''}
      </div>
    </div>

    <div class="summary-strip">
      <div><span class="subtle">Entries</span><span class="figure">${totals.count}</span></div>
      ${!filters.type || filters.type === 'salary' ? html`<div><span class="subtle">Salary</span><span class="figure">${money(totals.salaryCents)}</span></div>` : ''}
      ${!filters.type || filters.type === 'payment' ? html`<div><span class="subtle">Received</span><span class="figure is-positive">${money(totals.paidCents)}</span></div>` : ''}
      ${totals.adjustmentsCents ? html`<div><span class="subtle">Adjustments</span><span class="figure">${signed(totals.adjustmentsCents)}</span></div>` : ''}
      ${filters.company ? html`<div><span class="subtle">${COMPANIES[filters.company]}</span><span class="figure">${money(totals[`${filters.company}Cents`])}</span></div>` : ''}
    </div>

    ${groups.length ? groups.map((g) => html`
      <p class="group-label">${formatMonth(g.month)}</p>
      <div class="group timeline">${g.entries.map(ledgerRow)}</div>
    `) : html`<div class="placeholder">${isFiltered() ? 'No entries match these filters.' : 'No entries yet. Add your first payment.'}</div>`}
  `);

  const root = node;
  root.querySelectorAll('.filters input, .filters select').forEach((input) => {
    const ev = input.name === 'text' ? 'input' : 'change';
    input.addEventListener(ev, () => {
      filters[input.name] = input.value;
      if (input.name === 'text') {
        clearTimeout(renderLedger.t);
        renderLedger.t = setTimeout(() => store.refreshView(), 250);
      } else store.refreshView();
    });
  });
  $('#clear', root)?.addEventListener('click', () => { showLedgerFor({}); store.refreshView(); });
  $('#add-payment', root).addEventListener('click', () => openPaymentForm());
  $('#adjust', root).addEventListener('click', () => openAdjustBalance());
  $('#export-csv', root).addEventListener('click', () => exportLedgerCsv(shown, isFiltered() ? '(filtered)' : ''));
  $$('[data-entry]', root).forEach((b) => b.addEventListener('click', () => openEntry(b.dataset.entry)));
  if (store.isDemo()) { $('#add-payment', root).disabled = true; $('#adjust', root).disabled = true; }
  return node;
}

const DOT = { opening: 'dot-opening', salary: 'dot-salary', payment: 'dot-payment', adjustment: 'dot-adjustment' };

export function ledgerRow(e) {
  let title = 'Opening balance';
  let detail = '';
  if (e.type === 'salary') { title = `Salary · ${formatMonth(e.month)}`; detail = 'Salary due'; }
  if (e.type === 'adjustment') { title = 'Adjustment'; detail = e.reason; }
  if (e.type === 'payment') {
    title = 'Payment received';
    const parts = [];
    if (e.smartOfficeCents) parts.push(`Smart Office ${money(e.smartOfficeCents)}`);
    if (e.classSolutionCents) parts.push(`The Class ${money(e.classSolutionCents)}`);
    if (e.unspecifiedCents) parts.push('company not recorded');
    if (e.reference) parts.push(e.reference);
    if (e.notes) parts.push(e.notes);
    detail = parts.join(' · ');
  }
  return html`
    <button type="button" class="row row-button tl-row" data-entry="${e.id}">
      <span class="dot ${DOT[e.type]}" aria-hidden="true"></span>
      <span class="tl-main">
        <span class="label">${title}</span>
        <span class="subtle">${formatDate(e.date)}${detail ? raw(' · ') : ''}${detail}</span>
      </span>
      <span class="tl-amounts">
        <span class="figure ${e.effectCents < 0 ? 'is-positive' : ''}">${e.type === 'opening' ? money(e.effectCents) : signed(e.effectCents)}</span>
        <span class="subtle">Bal. ${money(e.balanceCents)}</span>
      </span>
    </button>`;
}

