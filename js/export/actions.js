/*
 * Export / import actions used by the screens: backup, restore, CSV, Excel, PDF.
 */

import * as store from '../state.js';
import { saveFile, openFile, toBase64, isMacApp } from '../platform.js';
import { buildLedger } from '../engine/ledger.js';
import { formatDate, formatMonth } from '../engine/dates.js';
import { formatCents } from '../engine/money.js';
import { buildXlsx } from './xlsx.js';
import {
  ledgerTable, monthlyTable, cumulativeTable, paymentsTable, adjustmentsTable, companiesTable, summaryTable, toCsv,
} from './reports.js';
import { monthStatementPdf, fullStatementPdf } from './statements.js';
import { toast, confirmSheet } from '../ui/dom.js';

const MIME = {
  json: 'application/json',
  csv: 'text/csv;charset=utf-8',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

async function deliver(name, { text, bytes }, kind) {
  try {
    const saved = await saveFile({ name, text, base64: bytes ? toBase64(bytes) : undefined, mime: MIME[kind] });
    if (saved) toast(isMacApp ? `Saved ${name}` : `Downloaded ${name}`);
    return saved;
  } catch (err) {
    toast(`Could not save: ${err.message || err}`);
    return false;
  }
}

const stamp = () => store.today();

/* ---------- Backup & restore ---------- */

export async function exportBackupFile() {
  const backup = await store.backup();
  return deliver(`Salary Tracker Backup ${stamp()}.json`, { text: JSON.stringify(backup, null, 2) }, 'json');
}

/** Pick a backup file, show what it contains, and restore it after confirmation. */
export async function restoreBackupFile() {
  if (store.isDemo()) { toast('Turn off sample data before restoring a backup'); return false; }
  let file;
  try { file = await openFile(); } catch (err) { toast(`Could not open file: ${err.message || err}`); return false; }
  if (!file) return false;
  let backup;
  try { backup = JSON.parse(file.text); } catch { toast('That file is not a Salary Tracker backup'); return false; }
  const problems = store.checkBackup(backup);
  if (!problems.length && !backup.data.config) problems.push('This backup has no salary settings.');
  if (problems.length) { toast(problems[0]); return false; }
  const d = backup.data;
  const total = (d.payments || []).reduce((s, p) => s + p.totalCents, 0);
  const ok = await confirmSheet({
    title: 'Restore this backup?',
    message: `${file.name}: ${d.payments.length} payments (${formatCents(total)}), ${d.adjustments.length} adjustments, tracking from ${formatDate(d.config.startDate)}. `
      + 'This replaces everything currently in the app. Export a backup first if you might want today’s data back.',
    confirmLabel: 'Replace and Restore',
    destructive: true,
  });
  if (!ok) return false;
  await store.restore(backup);
  location.hash = 'home';
  toast('Backup restored');
  return true;
}

/* ---------- CSV ---------- */

export function exportLedgerCsv(entries = null, label = '') {
  const state = store.getState();
  const rows = entries || buildLedger(state, store.today());
  return deliver(`Salary Ledger${label ? ` ${label}` : ''} ${stamp()}.csv`, { text: toCsv(ledgerTable(rows)) }, 'csv');
}
export const exportMonthlyCsv = () => deliver(`Salary Monthly Statements ${stamp()}.csv`, { text: toCsv(monthlyTable(store.getState(), store.today())) }, 'csv');
export const exportPaymentsCsv = () => deliver(`Salary Payments ${stamp()}.csv`, { text: toCsv(paymentsTable(store.getState())) }, 'csv');

/* ---------- Excel ---------- */

export function workbook(state, today) {
  const summary = summaryTable(state, today);
  // The summary sheet mixes dates and money in one column; give each its own type.
  const summarySheet = {
    name: 'Summary',
    columns: [{ header: 'Item', width: 34 }, { header: 'Value', type: 'money', width: 18 }, { header: 'Date', type: 'date', width: 14 }],
    rows: summary.items.map((i) => (i.type === 'date' ? [i.label, null, i.value] : [i.label, i.value, null])),
  };
  return buildXlsx([
    summarySheet,
    monthlyTable(state, today),
    cumulativeTable(state, today),
    ledgerTable(buildLedger(state, today)),
    paymentsTable(state),
    companiesTable(state, today),
    adjustmentsTable(state),
  ]);
}

export const exportExcel = () => deliver(`Salary Tracker ${stamp()}.xlsx`, { bytes: workbook(store.getState(), store.today()) }, 'xlsx');

/* ---------- PDF ---------- */

export function exportMonthPdf(month) {
  const bytes = monthStatementPdf(store.getState(), month, store.today());
  return deliver(`Salary Statement ${formatMonth(month)}.pdf`, { bytes }, 'pdf');
}

export function exportFullPdf(asOf = store.today()) {
  const bytes = fullStatementPdf(store.getState(), asOf, store.today());
  return deliver(`Salary Statement of Account ${asOf}.pdf`, { bytes }, 'pdf');
}
