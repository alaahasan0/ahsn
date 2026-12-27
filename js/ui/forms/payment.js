/*
 * Payment entry: add, edit and delete an incoming transfer.
 */

import { html, frag, $, openSheet, confirmSheet, toast } from '../dom.js';
import { moneyRow, dateRow, textRow, textareaRow, segmented, showErrors } from '../fields.js';
import { parseToCents } from '../../engine/money.js';
import { validatePayment, positionAsOf, buildLedger, COMPANIES } from '../../engine/ledger.js';
import { money, formatDate } from '../format.js';
import * as store from '../../state.js';

const MODES = [['smartOffice', 'Smart Office'], ['classSolution', 'The Class'], ['split', 'Split'], ['unspecified', 'Not recorded']];

function modeOf(p) {
  if (!p) return 'smartOffice';
  const un = p.unspecifiedCents || 0;
  if (p.totalCents > 0 && un === p.totalCents) return 'unspecified';
  if (p.totalCents > 0 && p.smartOfficeCents === p.totalCents) return 'smartOffice';
  if (p.totalCents > 0 && p.classSolutionCents === p.totalCents) return 'classSolution';
  return 'split';
}

/** Open the payment form. Pass an existing payment record to edit it. */
export function openPaymentForm(existing = null) {
  const editing = !!existing;
  const state = store.getState();
  const mode = modeOf(existing);

  const content = frag(html`
    <form class="entry-form" novalidate>
      <div class="group">
        ${dateRow('date', 'Transfer date', existing?.date || store.today())}
        ${moneyRow('total', 'Total received', existing?.totalCents)}
      </div>

      <p class="group-label">Received through</p>
      <div class="group">
        <div class="row">${segmented('mode', MODES, mode, 'Received through')}</div>
        ${moneyRow('so', COMPANIES.smartOffice, existing?.smartOfficeCents, { hidden: mode !== 'split' })}
        ${moneyRow('cs', COMPANIES.classSolution, existing?.classSolutionCents, { hidden: mode !== 'split' })}
        <div class="row" data-remaining hidden><span class="label">Left to allocate</span><span class="value figure" id="remaining"></span></div>
      </div>
      <p class="footnote" id="mode-help"></p>

      <div class="group">
        ${textRow('reference', 'Reference', existing?.reference || '')}
        ${textareaRow('notes', existing?.notes || '')}
      </div>

      <div class="impact" id="impact" aria-live="polite"></div>
      <p class="form-error" id="form-error" role="alert" hidden></p>
      ${editing ? html`<button type="button" class="btn btn-block btn-destructive-plain" id="delete">Delete Payment</button>` : ''}
    </form>
  `);

  const form = $('form', content);
  const errorBox = $('#form-error', content);

  const sheet = openSheet({
    title: editing ? 'Edit Payment' : 'New Payment',
    content,
    actionLabel: 'Save',
    onAction: () => save(),
  });
  setTimeout(() => { if (!editing) form.total.focus(); }, 320);

  /** Read the form into a payment record (amounts may be null when invalid). */
  function read() {
    const total = parseToCents(form.total.value);
    const m = form.mode.value;
    let so = 0, cs = 0, un = 0;
    if (m === 'smartOffice') so = total;
    else if (m === 'classSolution') cs = total;
    else if (m === 'unspecified') un = total;
    else {
      so = form.so.value.trim() === '' ? 0 : parseToCents(form.so.value);
      cs = form.cs.value.trim() === '' ? 0 : parseToCents(form.cs.value);
    }
    return {
      ...(existing || {}),
      date: form.date.value,
      totalCents: total,
      smartOfficeCents: so,
      classSolutionCents: cs,
      unspecifiedCents: un,
      reference: form.reference.value,
      notes: form.notes.value,
    };
  }

  function errorsFor(p) {
    if (p.totalCents === null) return ['Enter the total amount received, for example 800 or 1,250.50.'];
    if (p.smartOfficeCents === null || p.classSolutionCents === null) return ['Enter valid company amounts.'];
    return validatePayment(p, state.config);
  }

  let lastEdited = null;
  function update() {
    const m = form.mode.value;
    const split = m === 'split';
    $('[data-field=so]', form).hidden = !split;
    $('[data-field=cs]', form).hidden = !split;
    $('[data-remaining]', form).hidden = !split;
    const help = {
      smartOffice: `The whole amount came through ${COMPANIES.smartOffice}.`,
      classSolution: `The whole amount came through ${COMPANIES.classSolution}.`,
      split: 'Enter how much came through each company. The two must add up to the total.',
      unspecified: 'Use this for older transfers where you did not record which company paid.',
    };
    $('#mode-help', form).textContent = help[m];

    const p = read();
    if (split && p.totalCents !== null) {
      // Fill the other company with the remainder as you type.
      if (lastEdited === 'so' && p.smartOfficeCents !== null && p.smartOfficeCents <= p.totalCents) {
        form.cs.value = String(((p.totalCents - p.smartOfficeCents) / 100).toFixed(2));
      } else if (lastEdited === 'cs' && p.classSolutionCents !== null && p.classSolutionCents <= p.totalCents) {
        form.so.value = String(((p.totalCents - p.classSolutionCents) / 100).toFixed(2));
      }
      const q = read();
      const left = q.totalCents - (q.smartOfficeCents || 0) - (q.classSolutionCents || 0);
      const rem = $('#remaining', form);
      rem.textContent = money(left);
      rem.classList.toggle('is-negative', left !== 0);
      rem.classList.toggle('is-positive', left === 0);
    }
    renderImpact();
  }

  function renderImpact() {
    const p = read();
    const box = $('#impact', form);
    if (errorsFor(p).length) { box.replaceChildren(); return; }
    const candidate = { ...p, id: p.id || '__new__', createdAt: p.createdAt || '9999' };
    const others = state.payments.filter((x) => x.id !== candidate.id);
    const next = { ...state, payments: [...others, candidate] };
    const entry = buildLedger(next, p.date).find((e) => e.id === candidate.id);
    const after = positionAsOf(next, p.date).balanceCents;
    box.replaceChildren(frag(html`
      <div class="impact-row"><span>Outstanding before</span><span class="figure">${money(entry.balanceBeforeCents)}</span></div>
      <div class="impact-row"><span>This payment</span><span class="figure is-positive">${money(-p.totalCents)}</span></div>
      <div class="impact-row impact-total"><span>Outstanding after · ${formatDate(p.date)}</span><span class="figure">${money(after)}</span></div>
      ${entry.advanceCents > 0 ? html`<p class="impact-note">${money(entry.advanceCents)} of this was received before salary fell due, so it counts as an advance.</p>` : ''}
    `));
  }

  form.addEventListener('input', (e) => {
    if (e.target.name === 'so' || e.target.name === 'cs') lastEdited = e.target.name;
    else if (e.target.name === 'total') lastEdited = form.so.value ? 'so' : null;
    update();
  });
  form.addEventListener('change', update);
  form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
  update();

  async function save() {
    const p = read();
    const errors = errorsFor(p);
    showErrors(errorBox, errors);
    if (errors.length) return;
    try {
      await store.savePayment(p);
      sheet.close('saved');
      toast(editing ? 'Payment updated' : `Payment of ${money(p.totalCents)} saved`);
    } catch (err) {
      showErrors(errorBox, [err.message]);
    }
  }

  $('#delete', form)?.addEventListener('click', async () => {
    const ok = await confirmSheet({
      title: 'Delete this payment?',
      message: `${money(existing.totalCents)} received on ${formatDate(existing.date)} will be removed and all balances recalculated. The deletion is kept in the change history.`,
      confirmLabel: 'Delete Payment',
      destructive: true,
    });
    if (!ok) return;
    await store.deletePayment(existing.id);
    sheet.close('deleted');
    toast('Payment deleted');
  });

  return sheet;
}
