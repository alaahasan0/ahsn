/*
 * Salary settings: tracking start date and monthly salary (with changes over
 * time). The opening balance is changed only through Adjust Balance.
 */

import { html, frag, $, $$, openSheet, toast } from '../dom.js';
import { moneyRow, monthRow, dateRow, showErrors } from '../fields.js';
import { parseToCents } from '../../engine/money.js';
import { validateConfig, positionAsOf } from '../../engine/ledger.js';
import { monthOf, monthEnd } from '../../engine/dates.js';
import { money, formatDate, formatMonth } from '../format.js';
import * as store from '../../state.js';

export function openSalarySettings() {
  const state = store.getState();
  const { config } = state;
  let schedule = config.salarySchedule.map((s) => ({ ...s }));

  const content = frag(html`
    <form class="entry-form" novalidate>
      <p class="group-label">Tracking</p>
      <div class="group">
        ${dateRow('startDate', 'Start date', config.startDate)}
        <div class="row"><span class="label">First salary due</span><span class="value" id="first-due"></span></div>
      </div>
      <p class="footnote">Salary accrues from the month of the start date. Payments and adjustments cannot be dated before it.</p>

      <p class="group-label">Monthly salary</p>
      <div class="group" id="schedule"></div>
      <p class="footnote">Add a change when the salary goes up or down. Months before the change keep the old amount.</p>

      <p class="group-label">Add a salary change</p>
      <div class="group">
        ${monthRow('fromMonth', 'From month', monthOf(store.today()))}
        ${moneyRow('amount', 'New monthly salary', null)}
        <button type="button" class="row row-button" id="add-change"><span class="label accent">Add Change</span></button>
      </div>

      <div class="impact" id="impact"></div>
      <p class="form-error" id="form-error" role="alert" hidden></p>
    </form>
  `);
  const form = $('form', content);
  const errorBox = $('#form-error', content);
  const sheet = openSheet({ title: 'Salary Settings', content, actionLabel: 'Save', onAction: () => save() });

  function next() {
    const sorted = [...schedule].sort((a, b) => (a.fromMonth < b.fromMonth ? -1 : 1));
    // The first rate always applies from the start month.
    if (sorted.length) sorted[0] = { ...sorted[0], fromMonth: sorted[0].fromMonth > monthOf(form.startDate.value || config.startDate) ? monthOf(form.startDate.value || config.startDate) : sorted[0].fromMonth };
    return { ...config, startDate: form.startDate.value, salarySchedule: sorted };
  }

  function errorsFor(c) {
    const errors = validateConfig(c);
    if (errors.length) return errors;
    const early = [...state.payments, ...state.adjustments].filter((x) => x.date < c.startDate).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (early.length) errors.push(`There are records dated before ${formatDate(c.startDate)} (the earliest is ${formatDate(early[0].date)}). Choose an earlier start date.`);
    return errors;
  }

  function draw() {
    const c = next();
    $('#first-due', form).textContent = c.startDate ? formatDate(monthEnd(monthOf(c.startDate))) : '—';
    $('#schedule', form).replaceChildren(frag(html`${c.salarySchedule.map((s, i) => html`
      <div class="row">
        <span class="label">${i === 0 ? `From ${formatMonth(monthOf(c.startDate))}` : `From ${formatMonth(s.fromMonth)}`}</span>
        <span class="value figure">${money(s.amountCents)}</span>
        ${c.salarySchedule.length > 1 ? html`<button type="button" class="link-btn small danger" data-remove="${s.fromMonth}">Remove</button>` : ''}
      </div>`)}`));
    $$('[data-remove]', form).forEach((b) => b.addEventListener('click', () => {
      schedule = schedule.filter((s) => s.fromMonth !== b.dataset.remove);
      draw();
    }));
    const errors = errorsFor(c);
    const box = $('#impact', form);
    if (errors.length) { box.replaceChildren(); return; }
    const today = store.today();
    const before = positionAsOf(state, today).balanceCents;
    const after = positionAsOf({ ...state, config: c }, today).balanceCents;
    box.replaceChildren(frag(before === after ? html`` : html`
      <div class="impact-row"><span>Outstanding today now</span><span class="figure">${money(before)}</span></div>
      <div class="impact-row impact-total"><span>Outstanding today after saving</span><span class="figure">${money(after)}</span></div>`));
  }

  $('#add-change', form).addEventListener('click', () => {
    const amount = parseToCents(form.amount.value);
    const fromMonth = form.fromMonth.value;
    if (amount === null || amount < 0) { showErrors(errorBox, ['Enter the new monthly salary.']); return; }
    if (!/^\d{4}-\d{2}$/.test(fromMonth)) { showErrors(errorBox, ['Choose the month the change starts.']); return; }
    schedule = schedule.filter((s) => s.fromMonth !== fromMonth).concat({ fromMonth, amountCents: amount });
    form.amount.value = '';
    showErrors(errorBox, []);
    draw();
  });
  form.startDate.addEventListener('change', draw);
  form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
  draw();

  async function save() {
    const c = next();
    const errors = errorsFor(c);
    showErrors(errorBox, errors);
    if (errors.length) return;
    await store.saveConfig(c);
    sheet.close('saved');
    toast('Salary settings saved');
  }
  return sheet;
}
