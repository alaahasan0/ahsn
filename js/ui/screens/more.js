/*
 * More: configuration summary, appearance, demo mode and data management.
 */

import { html, frag, $, confirmSheet, toast } from '../dom.js';
import { COMPANIES, salaryForMonth } from '../../engine/ledger.js';
import { monthOf, monthEnd } from '../../engine/dates.js';
import { money, formatDate } from '../format.js';
import { describeOpening } from './setup.js';
import { getTheme, setTheme } from '../theme.js';
import * as store from '../../state.js';
import { isMacApp, dataFileInfo, revealDataFile } from '../../platform.js';
import { openSalarySettings } from '../forms/settings.js';
import { openAdjustBalance } from '../forms/adjustment.js';
import { openChangeHistory } from '../forms/history.js';
import { openCompanyReport } from './companies.js';
import {
  exportBackupFile, restoreBackupFile, exportExcel, exportFullPdf, exportLedgerCsv, exportMonthlyCsv, exportPaymentsCsv,
} from '../../export/actions.js';

const chev = html`<svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`;

export function renderMore({ version }) {
  const { config } = store.getState();
  const theme = getTheme();
  const demo = store.isDemo();
  const currentSalary = salaryForMonth(config, monthOf(store.today()));

  const node = frag(html`
    <h1 class="title-large">More</h1>

    <p class="group-label">Reports</p>
    <div class="group">
      <button class="row row-button" type="button" data-act="pdf"><span class="label">Statement of Account</span><span class="value subtle">PDF</span></button>
      <button class="row row-button" type="button" data-act="xlsx"><span class="label">Full Workbook</span><span class="value subtle">Excel</span></button>
      <button class="row row-button" type="button" data-act="company"><span class="label">Company Report</span>${chev}</button>
      <button class="row row-button" type="button" data-act="csv-ledger"><span class="label">Ledger</span><span class="value subtle">CSV</span></button>
      <button class="row row-button" type="button" data-act="csv-months"><span class="label">Monthly Statements</span><span class="value subtle">CSV</span></button>
      <button class="row row-button" type="button" data-act="csv-payments"><span class="label">Payments</span><span class="value subtle">CSV</span></button>
    </div>
    <p class="footnote">Monthly PDF statements are in the Months tab: select a month, then PDF Statement.</p>

    <p class="group-label">Backup</p>
    <div class="group">
      <button class="row row-button" type="button" data-act="backup"><span class="label accent">Export Backup…</span></button>
      <button class="row row-button" type="button" data-act="restore" ${demo ? 'disabled' : ''}><span class="label accent">Restore from Backup…</span></button>
    </div>
    <p class="footnote">A backup is one file holding all your settings, payments, adjustments and change history. Keep a copy somewhere safe, such as iCloud Drive or a USB drive. Restoring replaces everything in the app.</p>

    <p class="group-label">Salary configuration</p>
    <div class="group">
      <div class="row"><span class="label">Monthly salary</span><span class="value figure">${money(currentSalary)}</span></div>
      <div class="row"><span class="label">Salary due</span><span class="value">Last day of each month</span></div>
      <div class="row"><span class="label">Tracking started</span><span class="value">${formatDate(config.startDate)}</span></div>
      <div class="row"><span class="label">First salary due</span><span class="value">${formatDate(monthEnd(monthOf(config.startDate)))}</span></div>
      <div class="row"><span class="label">Opening balance</span><span class="value">${describeOpening(config.openingBalanceCents)}</span></div>
      <div class="row"><span class="label">Currency</span><span class="value">USD</span></div>
      ${config.salarySchedule.length > 1 ? html`<div class="row"><span class="label">Salary changes</span><span class="value">${config.salarySchedule.length - 1}</span></div>` : ''}
      <button class="row row-button" type="button" data-act="settings" ${demo ? 'disabled' : ''}><span class="label accent">Edit Salary Settings…</span></button>
      <button class="row row-button" type="button" data-act="adjust" ${demo ? 'disabled' : ''}><span class="label accent">Adjust Balance…</span></button>
      <button class="row row-button" type="button" data-act="history"><span class="label accent">Change History</span>${chev}</button>
    </div>
    <p class="footnote">To change the opening balance, use Adjust Balance. Adjustments are recorded as their own entries, so your history stays intact.</p>

    <p class="group-label">Companies</p>
    <div class="group">
      <div class="row"><span class="label">${COMPANIES.smartOffice}</span></div>
      <div class="row"><span class="label">${COMPANIES.classSolution}</span></div>
    </div>

    <p class="group-label">Appearance</p>
    <div class="group">
      <div class="row">
        <div class="segmented segmented-3" role="radiogroup" aria-label="Appearance">
          ${['system', 'light', 'dark'].map((t) => html`
            <label><input type="radio" name="theme" value="${t}" ${theme === t ? 'checked' : ''}><span>${t[0].toUpperCase() + t.slice(1)}</span></label>`)}
        </div>
      </div>
    </div>

    <p class="group-label">Preview</p>
    <div class="group">
      <label class="row">
        <span class="label">Show sample data</span>
        <input type="checkbox" class="switch" id="demo-toggle" ${demo ? 'checked' : ''}>
      </label>
    </div>
    <p class="footnote">See how the app looks with a few months of example transfers. Your real data is not changed, and nothing is saved while this is on.</p>

    <p class="group-label">Data</p>
    <div class="group">
      ${isMacApp ? html`
        <div class="row"><span class="label">Stored</span><span class="value">On this Mac only</span></div>
        <div class="row"><span class="label">Data file</span><span class="value" id="file-status">—</span></div>
        <button class="row row-button" type="button" id="reveal"><span class="label accent">Show Data File in Finder</span></button>
      ` : html`
        <div class="row"><span class="label">Stored</span><span class="value">On this device only</span></div>
        <div class="row"><span class="label">Persistent storage</span><span class="value" id="persist-status">—</span></div>
      `}
      <button class="row row-button row-destructive" type="button" id="erase" ${demo ? 'disabled' : ''}>Erase All Data…</button>
    </div>
    <p class="footnote">${isMacApp
      ? html`Every change is saved straight away to a file on your Mac, with a dated copy kept each day. Time Machine backs it up with the rest of your Mac. <span class="path" id="file-path"></span>`
      : 'Use Export Backup regularly: browser storage can be cleared.'}</p>

    <p class="group-label">About</p>
    <div class="group">
      <div class="row"><span class="label">Version</span><span class="value">${version}</span></div>
    </div>
  `);

  const actions = {
    pdf: () => exportFullPdf(),
    xlsx: () => exportExcel(),
    company: () => openCompanyReport(store.today()),
    'csv-ledger': () => exportLedgerCsv(),
    'csv-months': () => exportMonthlyCsv(),
    'csv-payments': () => exportPaymentsCsv(),
    backup: () => exportBackupFile(),
    restore: () => restoreBackupFile(),
    settings: () => openSalarySettings(),
    adjust: () => openAdjustBalance(),
    history: () => openChangeHistory(),
  };
  node.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.act]()));

  node.querySelectorAll('input[name=theme]').forEach((r) => r.addEventListener('change', () => setTheme(r.value)));

  $('#demo-toggle', node).addEventListener('change', (e) => {
    store.setDemo(e.target.checked);
    toast(e.target.checked ? 'Showing sample data' : 'Back to your data');
  });

  $('#erase', node).addEventListener('click', async () => {
    const ok = await confirmSheet({
      title: 'Erase all data?',
      message: 'This permanently deletes your configuration, payments, adjustments and history from this device. It cannot be undone.',
      confirmLabel: 'Erase Everything',
      destructive: true,
    });
    if (!ok) return;
    const sure = await confirmSheet({
      title: 'Are you absolutely sure?',
      message: 'Unless you have a backup, your records will be gone for good.',
      confirmLabel: 'Yes, Erase',
      destructive: true,
    });
    if (!sure) return;
    await store.eraseAll();
    toast('All data erased');
  });

  if (isMacApp) {
    const fs = store.getFileStatus();
    const status = $('#file-status', node);
    status.textContent = fs.ok === false ? 'Not saved' : fs.savedAt ? `Saved ${fs.savedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Ready';
    status.classList.toggle('is-negative', fs.ok === false);
    status.classList.toggle('is-positive', fs.ok === true);
    if (fs.ok === false) status.title = fs.error;
    $('#reveal', node).addEventListener('click', () => revealDataFile());
    const pathEl = $('#file-path', node); // grab now: the fragment empties once it is on the page
    dataFileInfo().then((info) => { if (info) pathEl.textContent = info.dataFile; }).catch(() => {});
  } else {
    const ps = $('#persist-status', node);
    navigator.storage?.persisted?.().then((granted) => { ps.textContent = granted ? 'Granted' : 'Best effort'; })
      .catch(() => { ps.textContent = 'Unknown'; });
  }

  return node;
}
