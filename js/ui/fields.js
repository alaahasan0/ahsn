/* Form building blocks shared by the entry forms (grouped-list style rows). */

import { html } from './dom.js';
import { centsToPlain } from '../engine/money.js';

/** Input value for an amount field: blank for null/0 when `blankZero`. */
export const moneyValue = (cents, blankZero = true) =>
  cents == null || (blankZero && cents === 0) ? '' : centsToPlain(Math.abs(cents));

export const moneyRow = (name, label, cents, { placeholder = '0.00', hidden = false } = {}) => html`
  <label class="row field" data-field="${name}" ${hidden ? 'hidden' : ''}>
    <span class="label">${label}</span>
    <span class="input-wrap"><span class="prefix">$</span>
      <input name="${name}" class="input input-money" inputmode="decimal" autocomplete="off"
        placeholder="${placeholder}" value="${moneyValue(cents)}">
    </span>
  </label>`;

export const dateRow = (name, label, value) => html`
  <label class="row field">
    <span class="label">${label}</span>
    <input name="${name}" type="date" class="input input-date" value="${value}" required>
  </label>`;

export const monthRow = (name, label, value) => html`
  <label class="row field">
    <span class="label">${label}</span>
    <input name="${name}" type="month" class="input input-date" value="${value}" placeholder="YYYY-MM" pattern="\d{4}-\d{2}" required>
  </label>`;

export const textRow = (name, label, value = '', placeholder = 'Optional') => html`
  <label class="row field">
    <span class="label">${label}</span>
    <input name="${name}" class="input input-text" autocomplete="off" placeholder="${placeholder}" value="${value}">
  </label>`;

export const textareaRow = (name, value = '', placeholder = 'Notes (optional)') => html`
  <label class="row field field-area">
    <textarea name="${name}" class="input input-area" rows="3" placeholder="${placeholder}">${value}</textarea>
  </label>`;

/** Segmented control. options: [[value, label], …] */
export const segmented = (name, options, value, label = '') => html`
  <div class="segmented" style="grid-template-columns:repeat(${options.length},1fr)" role="radiogroup" aria-label="${label}">
    ${options.map(([v, l]) => html`<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}><span>${l}</span></label>`)}
  </div>`;

/** Show a list of errors in an error box (or hide it). */
export function showErrors(box, errors) {
  box.textContent = errors[0] || '';
  box.hidden = !errors.length;
}
