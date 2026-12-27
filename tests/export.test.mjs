// Exports: PDF statements, Excel workbook, CSV — checked structurally.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_CONFIG, samplePayments } from './fixtures/sample-history.mjs';
import { monthStatementPdf, fullStatementPdf } from '../js/export/statements.js';
import { buildXlsx, zip, excelDate } from '../js/export/xlsx.js';
import { ledgerTable, monthlyTable, paymentsTable, companiesTable, toCsv, describeEntry } from '../js/export/reports.js';
import { buildLedger } from '../js/engine/ledger.js';
import { textWidth, fit, wrap } from '../js/export/pdf.js';

const state = { config: SAMPLE_CONFIG, payments: samplePayments(), adjustments: [{ id: 'a1', date: '2026-06-15', amountCents: -5000, reason: 'Deduction, "agreed"' }] };
const latin1 = (bytes) => String.fromCharCode(...bytes);

function checkPdf(bytes) {
  const text = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(text.slice(xref, xref + 4), 'xref');
  // Every xref offset must point at "<n> 0 obj".
  const lines = text.slice(xref).split('\n');
  const count = Number(lines[1].split(' ')[1]);
  for (let i = 1; i < count; i++) {
    const off = Number(lines[2 + i].slice(0, 10));
    assert.ok(text.slice(off).startsWith(`${i} 0 obj`), `object ${i}`);
  }
  // Stream lengths must match.
  for (const m of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    assert.equal(text.slice(start + Number(m[1]), start + Number(m[1]) + 10), '\nendstream');
  }
  return text;
}

test('monthly PDF statement', () => {
  const text = checkPdf(monthStatementPdf(state, '2026-06', '2026-12-27'));
  assert.match(text, /\(Salary Statement\)/);
  assert.match(text, /\(\$11,850.00\)/); // closing balance June 2026 (after the −$50 adjustment)
  assert.match(text, /\/Count 1 /);
});

test('full statement of account PDF has several pages', () => {
  const text = checkPdf(fullStatementPdf(state, '2026-12-27', '2026-12-27'));
  assert.match(text, /\(Statement of Account\)/);
  assert.match(text, /\(\$15,850.00\)/); // 15,900 − 50 adjustment
  const pages = Number(text.match(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/)[1]);
  assert.ok(pages >= 4, `pages ${pages}`);
});

test('PDF text helpers', () => {
  assert.equal(textWidth('$1,000.00', 10), (556 * 7 + 278 * 2) / 100);
  assert.ok(textWidth(fit('a very long description that will not fit', 60, 9), 9) <= 60);
  assert.deepEqual(wrap('one two three', 40, 10), ['one two', 'three']);
});

function unzip(bytes) {
  const files = {};
  let p = 0;
  const u16 = (i) => bytes[i] | (bytes[i + 1] << 8);
  const u32 = (i) => (u16(i) | (u16(i + 2) << 16)) >>> 0;
  while (u32(p) === 0x04034b50) {
    const size = u32(p + 18);
    const nameLen = u16(p + 26);
    const name = latin1(bytes.subarray(p + 30, p + 30 + nameLen));
    const start = p + 30 + nameLen;
    files[name] = new TextDecoder().decode(bytes.subarray(start, start + size));
    p = start + size;
  }
  assert.equal(u32(p), 0x02014b50, 'central directory follows the files');
  return files;
}

test('zip writer round-trips', () => {
  const enc = new TextEncoder();
  const files = unzip(zip([{ name: 'a.txt', data: enc.encode('hello') }, { name: 'b/c.xml', data: enc.encode('<x/>') }]));
  assert.deepEqual(files, { 'a.txt': 'hello', 'b/c.xml': '<x/>' });
});

test('Excel workbook contains every sheet with typed cells', () => {
  const ledger = ledgerTable(buildLedger(state, '2026-12-27'));
  const files = unzip(buildXlsx([monthlyTable(state, '2026-12-27'), ledger, companiesTable(state, '2026-12-27')]));
  assert.ok(files['[Content_Types].xml'].includes('sheet3.xml'));
  assert.match(files['xl/workbook.xml'], /name="Monthly Statements"/);
  const sheet2 = files['xl/worksheets/sheet2.xml'];
  assert.match(sheet2, new RegExp(`<c r="A2" s="3"><v>${excelDate('2024-01-01')}</v></c>`));
  assert.match(sheet2, /Deduction, &quot;agreed&quot;/);
  assert.equal(excelDate('2026-12-31'), 46387);
});

test('CSV exports', () => {
  const csv = toCsv(paymentsTable(state));
  const lines = csv.replace(/\r\n$/, '').split('\r\n');
  assert.equal(lines.length, 13);
  assert.ok(lines[0].startsWith('\ufeffTransfer date,Total'));
  assert.equal(lines[1].split(',').slice(0, 5).join(','), '2024-02-20,1600.00,0.00,0.00,1600.00');
  const ledger = toCsv(ledgerTable(buildLedger(state, '2026-12-27')));
  assert.ok(ledger.includes(',"Deduction, ""agreed""",'));
});

test('entry descriptions', () => {
  const e = buildLedger(state, '2026-12-27');
  assert.equal(describeEntry(e.find((x) => x.type === 'salary')), 'Salary for January 2024');
  assert.equal(describeEntry(e.find((x) => x.id === 'sample-07')), 'Payment received (The Class Solution $300.00)');
});
