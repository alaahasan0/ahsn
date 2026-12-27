// Mac-app behaviour, simulated in Chromium: a fake native bridge stands in for
// window.webkit.messageHandlers.salary (the real one lives in macos/Sources/main.swift).
// Needs: python3 -m http.server 8765        Run: node tests/browser/mac.check.cjs [screenshotDir]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const BASE = process.env.BASE_URL || 'http://localhost:8765/';
const shots = process.argv[2];

const fakeBridge = () => {
  const KEY = '__fake_data_file__';
  window.__bridgeCalls = [];
  window.webkit = { messageHandlers: { salary: { postMessage: async (msg) => {
    window.__bridgeCalls.push(msg.type);
    switch (msg.type) {
      case 'readData': return localStorage.getItem(KEY);
      case 'writeData': localStorage.setItem(KEY, msg.json); return true;
      case 'info': return { dataFile: '/Users/me/Library/Application Support/Salary Tracker/salary-data.json', folder: '…' };
      case 'revealData': return true;
      default: throw new Error('Unknown message ' + msg.type);
    }
  } } } };
  // WKUserScript (atDocumentStart) runs once the root element exists; mirror that.
  const mark = () => document.documentElement?.classList.add('mac-app');
  if (document.documentElement) mark(); else document.addEventListener('readystatechange', mark, { once: true });
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1080, height: 780 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(fakeBridge);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name) => { if (!shots) return; await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png` }); };
  const fileData = () => page.evaluate(() => JSON.parse(localStorage.getItem('__fake_data_file__') || 'null'));

  await page.goto(`${BASE}?today=2026-12-20`);
  await page.evaluate(async () => { const db = await import('./js/db/store.js'); await db.resetAll(); localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await page.waitForSelector('#setup-form');
  assert.match(await page.textContent('.setup-lead'), /this Mac/);
  await shot('mac-1-setup');

  // Setup → data file is written
  await page.fill('input[name=opening]', '150');
  await page.click('button[type=submit]');
  await page.waitForSelector('#hero-figure');
  await page.evaluate(async () => {
    const s = await import('./js/state.js');
    await s.savePayment({ date: '2026-12-15', totalCents: 50000, smartOfficeCents: 20000, classSolutionCents: 30000 });
  });
  await page.waitForTimeout(200);
  let f = await fileData();
  assert.equal(f.format, 'salary-tracker-backup');
  assert.equal(f.data.config.openingBalanceCents, 15000);
  assert.equal(f.data.payments.length, 1, 'payment mirrored to file');
  assert.equal(await page.textContent('#hero-figure'), '$450.00');
  assert.equal(await page.evaluate(() => !!navigator.serviceWorker?.controller), false, 'no service worker in Mac app');
  await shot('mac-2-dashboard-light');

  // Simulate WebKit storage being wiped → app restores from the data file
  await page.evaluate(async () => { const db = await import('./js/db/store.js'); await db.resetAll(); });
  await page.reload();
  await page.waitForSelector('#hero-figure');
  assert.equal(await page.textContent('#hero-figure'), '$450.00', 'restored from file');
  assert.match(await page.textContent('.toast'), /restored from the data file/);

  // More screen: data file row + reveal button
  await page.click('[data-route=more]');
  await page.waitForSelector('#reveal');
  assert.match(await page.textContent('#file-status'), /Saved/);
  await page.waitForFunction(() => document.querySelector('#file-path').textContent.length > 0);
  assert.match(await page.textContent('#file-path'), /salary-data\.json/);
  await page.click('#reveal');
  assert.ok((await page.evaluate(() => window.__bridgeCalls)).includes('revealData'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('mac-3-more-dark');
  await page.click('[data-route=home]');
  await shot('mac-4-dashboard-dark');
  await page.click('[data-company=smartOffice]');
  await shot('mac-5-dialog-dark');
  await page.click('.sheet [data-close]');
  await page.waitForTimeout(300);
  await page.emulateMedia({ colorScheme: 'light' });

  // Erase all → file emptied → no restore on next launch
  await page.click('[data-route=more]');
  await page.click('#erase');
  await page.click('.sheet [data-confirm]');
  await page.waitForTimeout(400);
  await page.click('.sheet.is-open [data-confirm]');
  await page.waitForSelector('#setup-form');
  f = await fileData();
  assert.equal(f.data.config, null);
  await page.reload();
  await page.waitForSelector('#setup-form');

  // Narrow window still uses the phone layout (bottom tabs)
  await page.setViewportSize({ width: 480, height: 760 });
  await page.evaluate(async () => { const s = await import('./js/state.js'); await s.saveConfig((await import('./js/engine/ledger.js')).DEFAULT_CONFIG); });
  await page.click('[data-route=home]');
  await page.waitForSelector('#hero-figure');
  const tabbar = await page.$eval('.tabbar', (el) => getComputedStyle(el).flexDirection);
  assert.equal(tabbar, 'row');

  await page.evaluate(async () => { (await import('./js/db/store.js')).resetAll(); localStorage.clear(); });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('Mac app checks passed ✓');
})().catch((e) => { console.error(e); process.exit(1); });
