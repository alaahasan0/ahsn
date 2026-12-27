/*
 * PDF statements: a one-month statement and a full statement of account.
 */

import { PdfDoc, fit, wrap } from './pdf.js';
import { buildLedger, positionAsOf, monthlyStatements, companyByYear, COMPANIES } from '../engine/ledger.js';
import { formatCents } from '../engine/money.js';
import { formatDate, formatMonth } from '../engine/dates.js';
import { describeEntry } from './reports.js';

const M = 48; // page margin
const INK = [29, 29, 31];
const GREY = [110, 110, 115];
const RULE = [210, 210, 215];
const BAND = [245, 245, 247];
const GREEN = [36, 138, 61];
const AMBER = [178, 80, 0];

const $ = (c) => formatCents(c);
const signed = (c) => formatCents(c, { sign: 'always' });

/** Page flow helper: tracks the cursor and starts new pages as needed. */
class Flow {
  constructor(doc, heading) {
    this.doc = doc;
    this.heading = heading;
    this.bottom = doc.height - 60;
    this.newPage();
  }

  get width() { return this.doc.width - 2 * M; }

  newPage() {
    this.page = this.doc.addPage();
    this.y = M;
    if (this.doc.pages.length > 1) {
      this.page.text(M, this.y + 8, this.heading, { size: 8.5, color: GREY });
      this.y += 30;
    }
  }

  need(h) { if (this.y + h > this.bottom) this.newPage(); }

  title(text, sub) {
    this.page.text(M, this.y + 24, text, { size: 22, bold: true, color: INK });
    this.y += 34;
    if (sub) { this.page.text(M, this.y + 10, sub, { size: 10, color: GREY }); this.y += 18; }
    this.y += 10;
  }

  section(text) {
    this.need(48);
    this.y += 14;
    this.page.text(M, this.y + 9, text.toUpperCase(), { size: 8, bold: true, color: GREY });
    this.y += 16;
  }

  /** Large highlighted figure. */
  hero(label, value, note, color = INK) {
    this.need(80);
    this.page.rect(M, this.y, this.width, 70, { fill: BAND });
    this.page.text(M + 16, this.y + 22, label, { size: 9, color: GREY });
    this.page.text(M + 16, this.y + 50, value, { size: 24, bold: true, color });
    if (note) this.page.text(M + this.width - 16, this.y + 50, note, { size: 10, color: GREY, align: 'right' });
    this.y += 82;
  }

  /** Two-column label / value list. rows: [label, value, { bold, color }] */
  pairs(rows) {
    for (const [label, value, opt = {}] of rows) {
      this.need(18);
      if (opt.total) this.page.line(M, this.y + 1, M + this.width, this.y + 1, { width: 0.8, color: INK });
      this.page.text(M, this.y + 13, label, { size: 10, bold: !!opt.total, color: INK });
      this.page.text(M + this.width, this.y + 13, value, { size: 10, bold: !!opt.total, color: opt.color || INK, align: 'right' });
      this.y += 18;
      if (!opt.total) this.page.line(M, this.y, M + this.width, this.y, { width: 0.4, color: RULE });
    }
  }

  /** Table with repeated header. cols: [{ label, w (fraction), align }]; rows: [[…cells], …] (row.bold optional) */
  table(cols, rows, { size = 8.5 } = {}) {
    const total = cols.reduce((s, c) => s + c.w, 0);
    const xs = [];
    let x = M;
    for (const c of cols) { const w = (c.w / total) * this.width; xs.push({ x, w, align: c.align || 'left' }); x += w; }
    const pad = 4;
    const header = () => {
      this.page.rect(M, this.y, this.width, 18, { fill: BAND });
      cols.forEach((c, i) => {
        const { x: cx, w, align } = xs[i];
        this.page.text(align === 'right' ? cx + w - pad : cx + pad, this.y + 12, fit(c.label, w - 2 * pad, 7.5, true), { size: 7.5, bold: true, color: GREY, align });
      });
      this.y += 18;
    };
    this.need(40);
    header();
    for (const r of rows) {
      if (this.y + 16 > this.bottom) { this.newPage(); header(); }
      r.forEach((v, i) => {
        const { x: cx, w, align } = xs[i];
        const color = r.colors?.[i] || INK;
        this.page.text(align === 'right' ? cx + w - pad : cx + pad, this.y + 11, fit(v ?? '', w - 2 * pad, size, !!r.bold), { size, bold: !!r.bold, color, align });
      });
      this.y += 16;
      this.page.line(M, this.y, M + this.width, this.y, { width: 0.3, color: RULE });
    }
  }

  paragraph(text, { size = 9, color = GREY } = {}) {
    for (const line of wrap(text, this.width, size)) {
      this.need(14);
      this.page.text(M, this.y + 10, line, { size, color });
      this.y += 13;
    }
  }

  /** Footer on every page, once all pages exist. */
  finish(generated) {
    const n = this.doc.pages.length;
    this.doc.pages.forEach((p, i) => {
      const y = this.doc.height - 32;
      p.line(M, y - 12, this.doc.width - M, y - 12, { width: 0.4, color: RULE });
      p.text(M, y, `Generated ${formatDate(generated)} · Salary Tracker`, { size: 7.5, color: GREY });
      p.text(this.doc.width - M, y, `Page ${i + 1} of ${n}`, { size: 7.5, color: GREY, align: 'right' });
    });
    return this.doc.toBytes();
  }
}

const statusOf = (c) => (c > 0 ? ['Owed to you', AMBER] : c < 0 ? ['Advance credit', GREEN] : ['Fully settled', GREY]);

function entryRows(entries) {
  return entries.map((e) => {
    const row = [formatDate(e.date), describeEntry(e), e.reference || (e.type === 'payment' ? e.notes : '') || '', signed(e.effectCents), $(e.balanceCents)];
    row.colors = [null, null, GREY, e.effectCents < 0 ? GREEN : INK, INK];
    return row;
  });
}
const ENTRY_COLS = [
  { label: 'Date', w: 12 }, { label: 'Description', w: 33 }, { label: 'Reference / notes', w: 29 },
  { label: 'Amount', w: 13, align: 'right' }, { label: 'Balance', w: 13, align: 'right' },
];

/** PDF statement for one month, as of its final day. */
export function monthStatementPdf(state, month, today) {
  const m = monthlyStatements(state, `${month}-01`, today).find((r) => r.month === month);
  if (!m) throw new Error(`No statement for ${month}`);
  const pos = positionAsOf(state, m.dueDate);
  const doc = new PdfDoc({ title: `Salary statement ${formatMonth(month)}` });
  const f = new Flow(doc, `Salary statement · ${formatMonth(month)}`);

  f.title('Salary Statement', `${formatMonth(month)} · position as of ${formatDate(m.dueDate)}${m.isComplete ? '' : ' (month in progress)'}`);
  const [status, color] = statusOf(m.closingCents);
  f.hero('Closing balance', $(Math.abs(m.closingCents)), status, color);

  f.section('This month');
  f.pairs([
    ['Opening balance', $(m.openingCents)],
    [`Salary accrued (due ${formatDate(m.dueDate)})`, signed(m.salaryCents)],
    [`Payments received (${m.paymentCount})`, signed(-m.paymentsCents)],
    ['Adjustments', signed(m.adjustmentsCents)],
    ['Closing balance', $(m.closingCents), { total: true }],
  ]);

  if (m.paymentsCents) {
    f.section('Received by company');
    const list = [];
    if (m.smartOfficeCents) list.push([COMPANIES.smartOffice, $(m.smartOfficeCents)]);
    if (m.classSolutionCents) list.push([COMPANIES.classSolution, $(m.classSolutionCents)]);
    if (m.unspecifiedCents) list.push([COMPANIES.unspecified, $(m.unspecifiedCents)]);
    f.pairs(list);
  }

  f.section(`Cumulative position on ${formatDate(m.dueDate)}`);
  f.pairs([
    ['Opening balance', $(pos.openingCents)],
    [`Salary accrued since ${formatDate(state.config.startDate)} (${pos.salaryMonths} months)`, $(pos.accruedCents)],
    ['Adjustments', signed(pos.adjustmentsCents)],
    [`Received since start (${pos.paymentCount} payments)`, signed(-pos.paidCents)],
    ['Outstanding balance', $(pos.balanceCents), { total: true }],
  ]);

  if (m.entries.length) {
    f.section('Entries this month');
    f.table(ENTRY_COLS, entryRows(m.entries));
  }
  f.y += 12;
  f.paragraph('Outstanding = opening balance + salary accrued − payments received + adjustments. Salary accrues on the last calendar day of each month. A positive balance is owed to you; a negative balance is an advance credit.');
  return f.finish(today);
}

/** Full statement of account from the tracking start to `asOf`. */
export function fullStatementPdf(state, asOf, today) {
  const p = positionAsOf(state, asOf);
  const doc = new PdfDoc({ title: `Statement of account to ${formatDate(asOf)}` });
  const f = new Flow(doc, `Statement of account · ${formatDate(asOf)}`);

  f.title('Statement of Account', `Salary from ${formatDate(state.config.startDate)} to ${formatDate(asOf)}`);
  const [status, color] = statusOf(p.balanceCents);
  f.hero(`Outstanding as of ${formatDate(asOf)}`, $(Math.abs(p.balanceCents)), status, color);

  f.section('Overall position');
  f.pairs([
    ['Opening balance', $(p.openingCents)],
    [`Salary accrued (${p.salaryMonths} months)`, $(p.accruedCents)],
    ['Adjustments', signed(p.adjustmentsCents)],
    ['Total due to date', $(p.openingCents + p.accruedCents + p.adjustmentsCents), { total: true }],
    [`Cash received (${p.paymentCount} payments)`, $(p.paidCents)],
    ['Outstanding balance', $(p.balanceCents), { total: true }],
  ]);

  f.section('Received by company');
  f.pairs([
    [COMPANIES.smartOffice, $(p.byCompany.smartOffice)],
    [COMPANIES.classSolution, $(p.byCompany.classSolution)],
    ...(p.byCompany.unspecified ? [[COMPANIES.unspecified, $(p.byCompany.unspecified)]] : []),
    ['Total received', $(p.paidCents), { total: true }],
  ]);

  f.section('Received by company and year');
  const years = companyByYear(state, asOf).map((y) => [y.year, $(y.smartOfficeCents), $(y.classSolutionCents), $(y.unspecifiedCents), $(y.totalCents), String(y.count)]);
  f.table([
    { label: 'Year', w: 10 }, { label: 'Smart Office', w: 18, align: 'right' }, { label: 'The Class Solution', w: 20, align: 'right' },
    { label: 'Not recorded', w: 18, align: 'right' }, { label: 'Total', w: 18, align: 'right' }, { label: 'Payments', w: 12, align: 'right' },
  ], years);

  f.newPage();
  f.section('Monthly statements');
  const months = monthlyStatements(state, asOf, today).map((m) => {
    const r = [formatMonth(m.month), $(m.openingCents), m.salaryCents ? signed(m.salaryCents) : '—', m.paymentsCents ? signed(-m.paymentsCents) : '—', m.adjustmentsCents ? signed(m.adjustmentsCents) : '—', $(m.closingCents)];
    r.colors = [null, null, null, m.paymentsCents ? GREEN : GREY, null, null];
    return r;
  });
  f.table([
    { label: 'Month', w: 20 }, { label: 'Opening', w: 16, align: 'right' }, { label: 'Salary', w: 16, align: 'right' },
    { label: 'Received', w: 16, align: 'right' }, { label: 'Adjustments', w: 15, align: 'right' }, { label: 'Closing', w: 17, align: 'right' },
  ], months);

  f.newPage();
  f.section('All transactions');
  f.table(ENTRY_COLS, entryRows(buildLedger(state, asOf)));
  f.y += 12;
  f.paragraph('Outstanding = opening balance + salary accrued − payments received + adjustments. Salary accrues on the last calendar day of each month. A positive balance is owed to you; a negative balance is an advance credit.');
  return f.finish(today);
}
