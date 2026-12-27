/*
 * Adjust Balance: increase or decrease the outstanding balance with a dated,
 * explained ledger entry. Adjustments never change payment records.
 */

import { html, frag, $, $$, openSheet, confirmSheet, toast } from '../dom.js';
import { moneyRow, dateRow, textareaRow, segmented, showErrors } from '../fields.js';
import { parseToCents } from '../../engine/money.js';
import { validateAdjustment, positionAsOf } from '../../engine/ledger.js';
import { money, signed, formatDate } from '../format.js';
import * as store from '../../state.js';

/** The Adjust Balance sheet: a new-adjustment form plus every previous adjustment. */
export function openAdjustBalance() {
  const state = store.getState();
  const current = positionAsOf(state, store.today()).balanceCents;
  const previous = [...state.adjustments].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));

  const content = frag(html`
    <p class="sheet-intro">Use an adjustment to correct the outstanding balance, for example a deduction you agreed to,
      or an amount owed from before tracking began. It is saved as its own entry, so your payment history is never changed.</p>
    <div class="group">
      <div class="row"><span class="label">Outstanding today</span><span class="value figure">${money(current)}</span></div>
    </div>
    <button type="button" class="btn btn-block" id="new-adjustment">New Adjustment</button>

    <p class="group-label" style="margin-top:28px">Previous adjustments</p>
    ${previous.length ? html`
      <div class="group">
        ${previous.map((a) => html`
          <button type="button" class="row row-button" data-adjustment="${a.id}">
            <span class="tl-main"><span class="label">${a.reason}</span><span class="subtle">${formatDate(a.date)}</span></span>
            <span class="value figure">${signed(a.amountCents)}</span>
            <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
          </button>`)}
      </div>` : html`<p class="placeholder small">No adjustments yet.</p>`}
  `);

  const sheet = openSheet({ title: 'Adjust Balance', content });
  $('#new-adjustment', sheet.body).addEventListener('click', () => { sheet.close(); openAdjustmentForm(); });
  $$('[data-adjustment]', sheet.body).forEach((b) => b.addEventListener('click', () => {
    sheet.close();
    openAdjustmentForm(state.adjustments.find((a) => a.id === b.dataset.adjustment));
  }));
  return sheet;
}

/** Form for one adjustment (new, or edit when `existing` is given). */
export function openAdjustmentForm(existing = null) {
  const editing = !!existing;
  const state = store.getState();
  const direction = existing && existing.amountCents < 0 ? 'decrease' : 'increase';

  const content = frag(html`
    <form class="entry-form" novalidate>
      <div class="group">
        <div class="row">${segmented('direction', [['increase', 'Increase balance'], ['decrease', 'Decrease balance']], direction, 'Direction')}</div>
        ${dateRow('date', 'Adjustment date', existing?.date || store.today())}
        ${moneyRow('amount', 'Amount', existing ? Math.abs(existing.amountCents) : null)}
      </div>
      <p class="footnote" id="direction-help"></p>
      <p class="group-label">Reason</p>
      <div class="group">${textareaRow('reason', existing?.reason || '', 'Why is the balance changing? (required)')}</div>
      <div class="impact" id="impact"></div>
      <p class="form-error" id="form-error" role="alert" hidden></p>
      ${editing ? html`<button type="button" class="btn btn-block btn-destructive-plain" id="delete">Delete Adjustment</button>` : ''}
    </form>
  `);
  const form = $('form', content);
  const errorBox = $('#form-error', content);
  const sheet = openSheet({ title: editing ? 'Edit Adjustment' : 'New Adjustment', content, actionLabel: 'Save', onAction: () => save() });

  function read() {
    const abs = parseToCents(form.amount.value);
    return {
      ...(existing || {}),
      date: form.date.value,
      amountCents: abs === null ? null : (form.direction.value === 'decrease' ? -Math.abs(abs) : Math.abs(abs)),
      reason: form.reason.value,
    };
  }
  const errorsFor = (a) => (a.amountCents === null ? ['Enter the adjustment amount, for example 200.'] : validateAdjustment(a, state.config));

  function update() {
    $('#direction-help', form).textContent = form.direction.value === 'increase'
      ? 'Increase: more money is owed to you (e.g. an unpaid amount from before tracking began).'
      : 'Decrease: less money is owed to you (e.g. an agreed deduction or a correction).';
    const a = read();
    const box = $('#impact', form);
    if (errorsFor(a).length) { box.replaceChildren(); return; }
    const others = state.adjustments.filter((x) => x.id !== a.id);
    const next = { ...state, adjustments: [...others, { ...a, id: a.id || '__new__' }] };
    const before = positionAsOf({ ...state, adjustments: others }, a.date).balanceCents;
    const after = positionAsOf(next, a.date).balanceCents;
    box.replaceChildren(frag(html`
      <div class="impact-row"><span>Outstanding before</span><span class="figure">${money(before)}</span></div>
      <div class="impact-row"><span>Adjustment</span><span class="figure">${signed(a.amountCents)}</span></div>
      <div class="impact-row impact-total"><span>Outstanding after · ${formatDate(a.date)}</span><span class="figure">${money(after)}</span></div>
    `));
  }
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
  update();
  setTimeout(() => { if (!editing) form.amount.focus(); }, 320);

  async function save() {
    const a = read();
    const errors = errorsFor(a);
    showErrors(errorBox, errors);
    if (errors.length) return;
    try {
      await store.saveAdjustment(a);
      sheet.close('saved');
      toast(editing ? 'Adjustment updated' : 'Adjustment saved');
    } catch (err) { showErrors(errorBox, [err.message]); }
  }

  $('#delete', form)?.addEventListener('click', async () => {
    const ok = await confirmSheet({
      title: 'Delete this adjustment?',
      message: `The ${signed(existing.amountCents)} adjustment on ${formatDate(existing.date)} will be removed and balances recalculated. The deletion is kept in the change history.`,
      confirmLabel: 'Delete Adjustment',
      destructive: true,
    });
    if (!ok) return;
    await store.deleteAdjustment(existing.id);
    sheet.close('deleted');
    toast('Adjustment deleted');
  });
  return sheet;
}
