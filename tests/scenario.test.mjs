// Realistic multi-year scenario (made-up sample data, see tests/fixtures).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_CONFIG, samplePayments, sampleBackup } from './fixtures/sample-history.mjs';
import {
  positionAsOf, monthlyStatements, validatePayment, companyByYear, filterLedger, ledgerTotals, buildLedger, ledgerHorizon,
} from '../js/engine/ledger.js';

const state = { config: SAMPLE_CONFIG, payments: samplePayments(), adjustments: [] };
const $ = (d) => d * 100;

test('every transfer is valid and the company split adds up', () => {
  for (const p of state.payments) assert.deepEqual(validatePayment(p, SAMPLE_CONFIG), [], p.date);
  assert.equal(state.payments.length, 12);
});

test('totals received by company', () => {
  const p = positionAsOf(state, '2026-12-27');
  assert.equal(p.paidCents, $(12100));
  assert.deepEqual(p.byCompany, { smartOffice: $(3600), classSolution: $(1900), unspecified: $(6600) });
});

test('outstanding balance at historical dates', () => {
  // 35 salaries (Jan 2024 – Nov 2026) = $28,000 due; $12,100 received
  assert.equal(positionAsOf(state, '2026-12-27').balanceCents, $(15900));
  assert.equal(positionAsOf(state, '2026-12-31').balanceCents, $(16700));
  assert.equal(positionAsOf(state, '2024-02-19').balanceCents, $(800));
  // February paid before its due date → advance credit until 29 Feb
  assert.equal(positionAsOf(state, '2024-02-20').balanceCents, $(-800));
  assert.equal(positionAsOf(state, '2024-02-29').balanceCents, 0);
  assert.equal(positionAsOf(state, '2024-12-31').balanceCents, $(3000));
});

test('advance portion of a payment made before salary fell due', () => {
  const first = buildLedger(state, '2024-02-20').find((e) => e.id === 'sample-01');
  assert.equal(first.balanceBeforeCents, $(800));
  assert.equal(first.advanceCents, $(800));
});

test('monthly statements chain and match the position', () => {
  const months = monthlyStatements(state, '2026-12-27', '2026-12-27');
  assert.equal(months[0].month, '2024-01');
  assert.equal(months.length, 36);
  for (let i = 1; i < months.length; i++) assert.equal(months[i].openingCents, months[i - 1].closingCents);
  for (const m of months.filter((x) => x.isComplete)) assert.equal(m.closingCents, positionAsOf(state, m.dueDate).balanceCents, m.month);
  const jun26 = months.find((m) => m.month === '2026-06');
  assert.equal(jun26.paymentsCents, $(1200));
  assert.equal(jun26.smartOfficeCents, $(700));
  assert.equal(jun26.classSolutionCents, $(500));
  assert.equal(jun26.closingCents, $(11900));
});

test('company totals by year', () => {
  const years = companyByYear(state, '2026-12-31');
  assert.deepEqual(years.map((y) => [y.year, y.smartOfficeCents, y.classSolutionCents, y.unspecifiedCents, y.count]), [
    ['2024', 0, 0, $(6600), 5],
    ['2025', $(1900), $(1400), 0, 4],
    ['2026', $(1700), $(500), 0, 3],
  ]);
});

test('ledger filters', () => {
  const all = buildLedger(state, '2026-12-27');
  const so = filterLedger(all, { company: 'smartOffice' });
  assert.equal(so.length, 4);
  assert.equal(ledgerTotals(so).smartOfficeCents, $(3600));
  assert.equal(filterLedger(all, { company: 'unspecified' }).length, 5);
  assert.equal(ledgerTotals(filterLedger(all, { year: '2024', types: ['payment'] })).paidCents, $(6600));
  assert.equal(filterLedger(all, { year: '2025', types: ['salary'] }).length, 12);
  assert.deepEqual(filterLedger(all, { month: '03', types: ['salary'] }).map((e) => e.date), ['2024-03-31', '2025-03-31', '2026-03-31']);
  assert.equal(filterLedger(all, { month: '2025-03' }).length, 3);
  assert.equal(filterLedger(all, { text: 'june 2024' }).length, 2);
  assert.equal(filterLedger(all, { from: '2025-03-05', to: '2025-03-05' }).length, 2);
});

test('ledger horizon stops at today or the latest record', () => {
  assert.equal(ledgerHorizon(state, '2026-12-27'), '2026-12-27');
  assert.equal(ledgerHorizon(state, '2025-01-01'), '2026-06-18');
});

test('backup file shape', () => {
  const b = sampleBackup();
  assert.equal(b.format, 'salary-tracker-backup');
  assert.equal(b.data.payments.length, 12);
});
