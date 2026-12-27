// End-to-end check of the everyday flows on a desktop-size window, using a
// made-up multi-year history (tests/fixtures). Needs: python3 -m http.server 8765
// Run: node tests/browser/flows.check.cjs [screenshotDir]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const URL = `${BASE}?today=2026-12-27`;
const shots = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'salary-flows-'));

(async () => {
  const { sampleBackup } = await import('../fixtures/sample-history.mjs');
  const backupFile = path.join(tmp, 'sample.json');
  fs.writeFileSync(backupFile, JSON.stringify(sampleBackup()));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = async (name) => { if (!shots) return; await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png` }); };
  const hero = () => page.textContent('#hero-figure');
  const sheet = '.sheet.is-open';
  const closeSheet = async () => { await page.click(`${sheet} .sheet-header [data-close]`); await page.waitForTimeout(350); };
  const save = async () => { await page.click(`${sheet} [data-action]`); await page.waitForTimeout(500); };

  // Start from the default setup (Nov 2026 start, no data).
  await page.goto(URL);
  await page.evaluate(async () => { const db = await import('./js/db/store.js'); await db.resetAll(); sessionStorage.clear(); });
  await page.reload();
  await page.waitForSelector('#setup-form');
  await page.fill('input[name=salary]', '800');
  await page.click('button[type=submit]');
  await page.waitForSelector('#hero-figure');
  assert.equal(await hero(), '$800.00', 'Scenario A: Nov salary due, nothing received');

  // Restore a multi-year history from a backup file.
  await page.click('.tab[data-route=more]');
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-act=restore]');
  await (await chooser).setFiles(backupFile);
  await page.waitForSelector(`${sheet} [data-confirm]`);
  assert.match(await page.textContent(`${sheet} .confirm-text`), /12 payments \(\$12,100\.00\)/);
  await page.click(`${sheet} [data-confirm]`);
  await page.waitForSelector('#hero-figure');
  await page.waitForTimeout(300);
  assert.equal(await hero(), '$15,900.00', 'history: 35 months due, $12,100 received');
  assert.match(await page.textContent('.group:has([data-company=unspecified])'), /Company not recorded\s*\$6,600\.00/);
  await shot('flow-1-overview');

  // Historical as-of date
  await page.fill('#asof-input', '2024-12-31');
  await page.dispatchEvent('#asof-input', 'change');
  await page.waitForTimeout(200);
  assert.equal(await hero(), '$3,000.00', 'as of 31 Dec 2024');
  await page.click('#asof-reset');

  // New payment: validation, split, autofill, impact preview
  await page.click('#home-add-payment');
  await page.waitForSelector(`${sheet} form`);
  assert.equal(await page.isVisible('input[name=so]'), false, 'split amounts hidden unless Split is chosen');
  await save();
  assert.match(await page.textContent('#form-error'), /total amount/i);
  await page.fill('input[name=date]', '2023-01-15');
  await page.fill('input[name=total]', '100');
  await save();
  assert.match(await page.textContent('#form-error'), /before the tracking start/i);
  await page.fill('input[name=date]', '2026-12-20');
  await page.fill('input[name=total]', '1000');
  await page.click(`${sheet} label:has(input[value=split])`);
  await page.fill('input[name=so]', '600');
  assert.equal(await page.inputValue('input[name=cs]'), '400.00', 'other company is filled with the remainder');
  await page.fill('input[name=cs]', '300');
  await page.fill('input[name=so]', '600'); // so typed last → cs refilled
  await page.fill('input[name=cs]', '300');
  assert.equal(await page.inputValue('input[name=so]'), '700.00');
  await page.fill('input[name=reference]', 'TX-1');
  await page.fill('textarea[name=notes]', 'November + $200 December 2025');
  assert.match(await page.textContent('#impact'), /Outstanding after · 20 Dec 2026\s*\$14,900\.00/);
  await shot('flow-2-payment');
  await save();
  assert.equal(await hero(), '$14,900.00');

  // Edit it from the ledger, then delete it.
  await page.click('.tab[data-route=ledger]');
  await page.fill('input[name=text]', 'TX-1');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-entry]').count(), 1);
  await page.click('[data-entry]');
  await page.waitForSelector(`${sheet} .sheet-hero`);
  assert.match(await page.textContent(sheet), /Smart Office\s*\$700\.00/);
  assert.match(await page.textContent(sheet), /Before\s*\$15,900\.00/);
  await page.click(`${sheet} [data-action]`); // Edit
  await page.waitForTimeout(400);
  await page.fill('input[name=total]', '1200');
  await page.fill('input[name=so]', '900');
  await save();
  await page.waitForTimeout(300);
  assert.match(await page.textContent('.summary-strip'), /Received\s*\$1,200\.00/);
  await page.click('[data-entry]');
  await page.waitForTimeout(300);
  await page.click(`${sheet} [data-action]`);
  await page.waitForTimeout(400);
  await page.click(`${sheet} #delete`);
  await page.waitForSelector(`${sheet} [data-confirm]`);
  await page.click(`${sheet} [data-confirm]`);
  await page.waitForTimeout(600);
  assert.equal(await page.locator('[data-entry]').count(), 0);
  await page.click('#clear');
  await page.waitForTimeout(300);

  // Ledger filters
  await page.selectOption('select[name=company]', 'classSolution');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-entry]').count(), 4);
  assert.match(await page.textContent('.summary-strip'), /The Class Solution\s*\$1,900\.00/);
  await page.selectOption('select[name=company]', '');
  await page.selectOption('select[name=year]', '2025');
  await page.click('label.chip:has(input[value=salary])');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-entry]').count(), 12);
  await shot('flow-3-ledger');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.click('#export-csv')]);
  assert.match(csv.suggestedFilename(), /filtered/);
  const csvPath = path.join(tmp, 'filtered.csv');
  await csv.saveAs(csvPath);
  assert.equal(fs.readFileSync(csvPath, 'utf8').trim().split('\r\n').length, 13, 'header + 12 salary rows');
  await page.click('#clear');
  await page.waitForTimeout(300);

  // Adjust balance (and the opening-balance-style correction)
  await page.click('#adjust');
  await page.click(`${sheet} #new-adjustment`);
  await page.waitForTimeout(400);
  await page.click(`${sheet} label:has(input[value=decrease])`);
  await page.fill('input[name=amount]', '100');
  await save();
  assert.match(await page.textContent('#form-error'), /reason/i);
  await page.fill('textarea[name=reason]', 'Agreed deduction');
  await save();
  await page.click('.tab[data-route=home]');
  await page.waitForTimeout(300);
  assert.equal(await hero(), '$15,800.00');

  // Months: statement for May 2026, PDF download
  await page.click('.tab[data-route=months]');
  await page.waitForSelector('.table');
  assert.equal(await page.locator('.table-monthly [data-month]').count(), 36);
  await page.click('[data-month="2026-06"]');
  await page.waitForSelector(`${sheet} #month-pdf`);
  assert.match(await page.textContent(sheet), /Closing balance\s*\$11,900\.00/);
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('#month-pdf')]);
  const pdfPath = path.join(tmp, 'm.pdf');
  await pdf.saveAs(pdfPath);
  assert.equal(fs.readFileSync(pdfPath).subarray(0, 5).toString(), '%PDF-');
  await shot('flow-4-month');
  await closeSheet();
  await page.click('label:has(input[value=cumulative])');
  await page.waitForTimeout(300);
  assert.match(await page.textContent('[data-month="2026-11"]'), /\$28,000\.00\s*\$12,100\.00/);

  // Reports and backup downloads
  await page.click('.tab[data-route=more]');
  for (const [act, ext, magic] of [['pdf', 'pdf', '%PDF-'], ['xlsx', 'xlsx', 'PK'], ['csv-ledger', 'csv', '\ufeffDate'], ['csv-months', 'csv', '\ufeffMonth'], ['csv-payments', 'csv', '\ufeffTransfer'], ['backup', 'json', '{']]) {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(`[data-act=${act}]`)]);
    assert.ok(d.suggestedFilename().endsWith(`.${ext}`), d.suggestedFilename());
    const file = path.join(tmp, `${act}.${ext}`);
    await d.saveAs(file);
    assert.ok(fs.readFileSync(file, 'utf8').startsWith(magic) || fs.readFileSync(file).subarray(0, 2).toString() === magic, act);
  }
  const exported = JSON.parse(fs.readFileSync(path.join(tmp, 'backup.json'), 'utf8'));
  assert.equal(exported.data.payments.length, 12);
  assert.equal(exported.data.adjustments.length, 1);
  assert.ok(exported.data.audit.length >= 4, 'change history is in the backup');

  // Change history and salary settings
  await page.click('[data-act=history]');
  await page.waitForTimeout(400);
  assert.match(await page.textContent(sheet), /Deleted payment/);
  assert.match(await page.textContent(sheet), /Edited payment/);
  await closeSheet();
  await page.click('[data-act=settings]');
  await page.waitForTimeout(400);
  await page.fill('input[name=startDate]', '2024-06-01');
  await page.dispatchEvent('input[name=startDate]', 'change');
  await save();
  assert.match(await page.textContent('#form-error'), /records dated before/);
  await page.fill('input[name=startDate]', '2024-01-01');
  await page.dispatchEvent('input[name=startDate]', 'change');
  await page.fill('input[name=fromMonth]', '2027-01');
  await page.fill(`${sheet} input[name=amount]`, '900');
  await page.click('#add-change');
  await shot('flow-5-settings');
  await save();
  assert.match(await page.textContent('.view'), /Salary changes\s*1/);

  assert.deepEqual(errors, [], 'no page errors');
  await browser.close();
  console.log('Flow checks passed ✓');
})().catch((e) => { console.error(e); process.exit(1); });
