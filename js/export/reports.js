/*
 * Report builders: turn the ledger into tables for CSV, Excel and PDF.
 * Pure functions (no DOM, no storage).
 */

import {
  buildLedger, ledgerHorizon, positionAsOf, monthlyStatements, cumulativeStatements, companyByYear, COMPANIES,
} from '../engine/ledger.js';
import { centsToPlain, formatCents } from '../engine/money.js';
import { formatMonth, formatDate } from '../engine/dates.js';

export const TYPE_LABELS = { opening: 'Opening balance', salary: 'Salary accrued', payment: 'Payment received', adjustment: 'Adjustment' };

/** One-line description of a ledger entry. */
export function describeEntry(e) {
  if (e.type === 'opening') return 'Opening balance';
  if (e.type === 'salary') return `Salary for ${formatMonth(e.month)}`;
  if (e.type === 'adjustment') return `Adjustment: ${e.reason}`;
  const parts = [];
  if (e.smartOfficeCents) parts.push(`${COMPANIES.smartOffice} ${formatCents(e.smartOfficeCents)}`);
  if (e.classSolutionCents) parts.push(`${COMPANIES.classSolution} ${formatCents(e.classSolutionCents)}`);
  if (e.unspecifiedCents) parts.push('company not recorded');
  return `Payment received${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

/* ---------- Tables (columns + rows), shared by Excel and CSV ---------- */

export function ledgerTable(entries) {
  return {
    name: 'Ledger',
    columns: [
      { header: 'Date', type: 'date', width: 13 },
      { header: 'Type', width: 17 },
      { header: 'Description', width: 46 },
      { header: 'Salary month', width: 15 },
      { header: 'Change in balance', type: 'money', width: 17 },
      { header: 'Smart Office', type: 'money', width: 14 },
      { header: 'The Class Solution', type: 'money', width: 18 },
      { header: 'Company not recorded', type: 'money', width: 20 },
      { header: 'Advance portion', type: 'money', width: 15 },
      { header: 'Reference', width: 14 },
      { header: 'Notes / reason', width: 44 },
      { header: 'Outstanding after', type: 'money', width: 17 },
    ],
    rows: entries.map((e) => [
      e.date,
      TYPE_LABELS[e.type],
      describeEntry(e),
      e.type === 'salary' ? formatMonth(e.month) : '',
      e.effectCents,
      e.type === 'payment' ? e.smartOfficeCents : null,
      e.type === 'payment' ? e.classSolutionCents : null,
      e.type === 'payment' ? e.unspecifiedCents || 0 : null,
      e.type === 'payment' ? e.advanceCents : null,
      e.reference || '',
      e.type === 'adjustment' ? e.reason : e.notes || '',
      e.balanceCents,
    ]),
  };
}

export function monthlyTable(state, today) {
  const rows = monthlyStatements(state, today, today);
  return {
    name: 'Monthly Statements',
    columns: [
      { header: 'Month', width: 16 },
      { header: 'Salary due date', type: 'date', width: 15 },
      { header: 'Opening balance', type: 'money', width: 16 },
      { header: 'Salary accrued', type: 'money', width: 15 },
      { header: 'Payments received', type: 'money', width: 18 },
      { header: 'Number of payments', type: 'number', width: 12 },
      { header: 'Smart Office', type: 'money', width: 14 },
      { header: 'The Class Solution', type: 'money', width: 18 },
      { header: 'Company not recorded', type: 'money', width: 20 },
      { header: 'Adjustments', type: 'money', width: 13 },
      { header: 'Closing balance', type: 'money', width: 16 },
      { header: 'Status', width: 13 },
    ],
    rows: rows.map((m) => [
      formatMonth(m.month), m.dueDate, m.openingCents, m.salaryCents, m.paymentsCents, m.paymentCount,
      m.smartOfficeCents, m.classSolutionCents, m.unspecifiedCents, m.adjustmentsCents, m.closingCents,
      m.isComplete ? 'Complete' : 'In progress',
    ]),
  };
}

export function cumulativeTable(state, today) {
  const rows = cumulativeStatements(state, today, today);
  return {
    name: 'Cumulative',
    columns: [
      { header: 'Month', width: 16 },
      { header: 'As of', type: 'date', width: 13 },
      { header: 'Opening balance', type: 'money', width: 16 },
      { header: 'Salary accrued to date', type: 'money', width: 21 },
      { header: 'Received to date', type: 'money', width: 17 },
      { header: 'Adjustments to date', type: 'money', width: 19 },
      { header: 'Smart Office to date', type: 'money', width: 19 },
      { header: 'The Class Solution to date', type: 'money', width: 24 },
      { header: 'Not recorded to date', type: 'money', width: 20 },
      { header: 'Outstanding', type: 'money', width: 15 },
    ],
    rows: rows.map((m) => [
      formatMonth(m.month), m.dueDate, state.config.openingBalanceCents, m.cumulativeAccruedCents, m.cumulativePaidCents,
      m.cumulativeAdjustmentsCents, m.cumulativeSmartOfficeCents, m.cumulativeClassSolutionCents, m.cumulativeUnspecifiedCents, m.closingCents,
    ]),
  };
}

export function paymentsTable(state, asOf = ledgerHorizon(state, '0000-01-01')) {
  const entries = buildLedger(state, asOf).filter((e) => e.type === 'payment');
  return {
    name: 'Payments',
    columns: [
      { header: 'Transfer date', type: 'date', width: 14 },
      { header: 'Total', type: 'money', width: 13 },
      { header: 'Smart Office', type: 'money', width: 14 },
      { header: 'The Class Solution', type: 'money', width: 18 },
      { header: 'Company not recorded', type: 'money', width: 20 },
      { header: 'Advance portion', type: 'money', width: 15 },
      { header: 'Reference', width: 14 },
      { header: 'Notes', width: 48 },
      { header: 'Outstanding after', type: 'money', width: 17 },
    ],
    rows: entries.map((e) => [
      e.date, e.amountCents, e.smartOfficeCents, e.classSolutionCents, e.unspecifiedCents || 0, e.advanceCents,
      e.reference || '', e.notes || '', e.balanceCents,
    ]),
  };
}

export function adjustmentsTable(state) {
  const entries = buildLedger(state, ledgerHorizon(state, '0000-01-01')).filter((e) => e.type === 'adjustment');
  return {
    name: 'Adjustments',
    columns: [
      { header: 'Date', type: 'date', width: 13 },
      { header: 'Amount', type: 'money', width: 13 },
      { header: 'Reason', width: 50 },
      { header: 'Outstanding before', type: 'money', width: 18 },
      { header: 'Outstanding after', type: 'money', width: 17 },
    ],
    rows: entries.map((e) => [e.date, e.amountCents, e.reason, e.balanceBeforeCents, e.balanceCents]),
  };
}

export function companiesTable(state, asOf) {
  const years = companyByYear(state, asOf);
  const rows = years.map((y) => [y.year, y.smartOfficeCents, y.classSolutionCents, y.unspecifiedCents, y.totalCents, y.count]);
  const t = positionAsOf(state, asOf);
  const total = ['Total', t.byCompany.smartOffice, t.byCompany.classSolution, t.byCompany.unspecified, t.paidCents, t.paymentCount];
  total.bold = true;
  rows.push(total);
  return {
    name: 'Companies by Year',
    columns: [
      { header: 'Year', width: 10 },
      { header: 'Smart Office', type: 'money', width: 14 },
      { header: 'The Class Solution', type: 'money', width: 18 },
      { header: 'Company not recorded', type: 'money', width: 20 },
      { header: 'Total received', type: 'money', width: 15 },
      { header: 'Payments', type: 'number', width: 10 },
    ],
    rows,
  };
}

export function summaryTable(state, asOf) {
  const p = positionAsOf(state, asOf);
  const c = state.config;
  const row = (label, value, type = 'money') => ({ label, value, type });
  const items = [
    row('Position as of', asOf, 'date'),
    row('Tracking start date', c.startDate, 'date'),
    row('Monthly salary', c.salarySchedule.at(-1).amountCents),
    row('Opening balance', p.openingCents),
    row(`Salary accrued (${p.salaryMonths} months)`, p.accruedCents),
    row('Adjustments', p.adjustmentsCents),
    row('Total due to date', p.openingCents + p.accruedCents + p.adjustmentsCents),
    row(`Received (${p.paymentCount} payments)`, p.paidCents),
    row(`  through ${COMPANIES.smartOffice}`, p.byCompany.smartOffice),
    row(`  through ${COMPANIES.classSolution}`, p.byCompany.classSolution),
    row(`  ${COMPANIES.unspecified.toLowerCase()}`, p.byCompany.unspecified),
    row('Outstanding balance', p.balanceCents),
    row('Owed to you', p.owedCents),
    row('Advance credit', p.advanceCreditCents),
  ];
  return {
    name: 'Summary',
    columns: [{ header: 'Item', width: 34 }, { header: 'Value', type: 'mixed', width: 18 }],
    items,
    rows: items.map((i) => [i.label, i.value]),
  };
}

/* ---------- CSV ---------- */

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV text for a table (money as plain decimals, dates as YYYY-MM-DD). */
export function toCsv(table) {
  const lines = [table.columns.map((c) => csvCell(c.header)).join(',')];
  for (const r of table.rows) {
    lines.push(table.columns.map((c, i) => {
      const v = r[i];
      if (v === null || v === undefined) return '';
      if (c.type === 'money') return centsToPlain(v);
      return csvCell(v);
    }).join(','));
  }
  // BOM so Excel opens UTF-8 correctly.
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

export { formatDate };
