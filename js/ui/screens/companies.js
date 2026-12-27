/*
 * Company reports: totals and payment history per company, and totals by year.
 */

import { html, frag, $$, openSheet } from '../dom.js';
import { companyHistory, companyByYear, positionAsOf, COMPANIES } from '../../engine/ledger.js';
import { money, formatDate, plural } from '../format.js';
import { openEntry } from '../forms/entry.js';
import * as store from '../../state.js';

/** One company's payment history up to `asOf`. */
export function openCompany(key, asOf = store.asOf()) {
  const hist = companyHistory(store.getState(), key, asOf);
  const byYear = companyByYear(store.getState(), asOf).filter((y) => y[`${key}Cents`] > 0);
  const sheet = openSheet({
    title: hist.label,
    content: frag(html`
      <div class="sheet-hero">
        <p class="eyebrow">Total received</p>
        <p class="figure-hero figure-medium">${money(hist.totalCents)}</p>
        <p class="muted">${plural(hist.rows.length, 'transfer')} up to ${formatDate(asOf)}</p>
      </div>
      ${byYear.length > 1 ? html`
        <p class="group-label">By year</p>
        <div class="group">${byYear.map((y) => html`<div class="row"><span class="label">${y.year}</span><span class="value figure">${money(y[`${key}Cents`])}</span></div>`)}</div>` : ''}
      ${hist.rows.length ? html`
        <p class="group-label">Transfers</p>
        <div class="group">
          ${hist.rows.map((r) => html`
            <button type="button" class="row row-button" data-entry="${r.id}">
              <span class="tl-main">
                <span class="label">${formatDate(r.date)}</span>
                <span class="subtle">${[r.amountCents !== r.totalCents ? `part of ${money(r.totalCents)} transfer` : '', r.reference, r.notes].filter(Boolean).join(' · ')}</span>
              </span>
              <span class="value figure">${money(r.amountCents)}</span>
            </button>`)}
        </div>` : html`<p class="placeholder">No payments received through ${hist.label} yet.</p>`}
    `),
  });
  $$('[data-entry]', sheet.body).forEach((b) => b.addEventListener('click', () => openEntry(b.dataset.entry)));
  return sheet;
}

/** All companies side by side, per year. */
export function openCompanyReport(asOf = store.asOf()) {
  const state = store.getState();
  const years = companyByYear(state, asOf);
  const pos = positionAsOf(state, asOf);
  const keys = ['smartOffice', 'classSolution', ...(pos.byCompany.unspecified ? ['unspecified'] : [])];
  const sheet = openSheet({
    title: 'Company Report',
    content: frag(html`
      <p class="sheet-intro">Everything received up to ${formatDate(asOf)}, by the company the transfer came through.</p>
      <div class="group">
        ${keys.map((k) => html`
          <button type="button" class="row row-button" data-company="${k}">
            <span class="label">${COMPANIES[k]}</span>
            <span class="value figure">${money(pos.byCompany[k])}</span>
            <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
          </button>`)}
        <div class="row row-total"><span class="label">Total received</span><span class="value figure">${money(pos.paidCents)}</span></div>
      </div>
      ${years.map((y) => html`
        <p class="group-label">${y.year} <span class="subtle">· ${plural(y.count, 'payment')}</span></p>
        <div class="group">
          ${keys.map((k) => (y[`${k}Cents`] ? html`<div class="row"><span class="label">${COMPANIES[k]}</span><span class="value figure">${money(y[`${k}Cents`])}</span></div>` : ''))}
          <div class="row row-total"><span class="label">Total</span><span class="value figure">${money(y.totalCents)}</span></div>
        </div>`)}
    `),
  });
  $$('[data-company]', sheet.body).forEach((b) => b.addEventListener('click', () => openCompany(b.dataset.company, asOf)));
  return sheet;
}
