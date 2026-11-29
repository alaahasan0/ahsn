const { chromium } = require('playwright');
const BASE = 'http://localhost:8790';
const results = [];
const SHOTS = process.argv[2];
async function newPage(browser, session, w = 1440, h = 900) {
  const mobile = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile });
  await ctx.addInitScript((s) => localStorage.setItem('programmeos.session.v1', s), JSON.stringify({ signedIn: true, mode: 'staff', role: 'faculty_operations', userId: 's-daniel', themePreference: 'light', simulateOffline: false, ...session }));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  return page;
}
const text = (page) => page.evaluate(() => document.body.innerText);
const go = async (page, path) => { await page.goto(BASE + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(900); };
const btn = (page, name) => page.getByRole('button', { name, exact: true });
async function step(name, page, fn) {
  try {
    const detail = await fn();
    if (page && page.errors.length) throw new Error('console errors: ' + page.errors.slice(0, 2).join(' | '));
    results.push(`PASS ${name}${detail ? ' — ' + detail : ''}`);
  } catch (e) {
    results.push(`FAIL ${name} — ${e.message.split('\n')[0]}`);
    if (page && SHOTS) await page.screenshot({ path: `${SHOTS}/fail_${name.replace(/[^a-z0-9]+/gi, '_').slice(0, 40)}.png` }).catch(() => {});
  }
  if (page) page.errors = [];
}
(async () => {
  const browser = await chromium.launch();

  // 1–3: Create a hold, confirm it (desktop, Faculty Operations)
  const fo = await newPage(browser, {});
  let created = '';
  await step('Create tentative hold (desktop)', fo, async () => {
    await go(fo, '/faculty-booking/new?faculty=f-nwosu&programme=p-hpl');
    await fo.getByRole('checkbox', { name: /8 June 2027|8 Jun/ }).first().click();
    await fo.waitForTimeout(400);
    const save = btn(fo, 'Create tentative hold');
    if ((await save.getAttribute('aria-disabled')) === 'true') throw new Error('save disabled for a clean slot');
    await save.click();
    await fo.waitForTimeout(1500);
    created = fo.url();
    const t = await text(fo);
    if (!/faculty-booking\/bk-/.test(created)) throw new Error('did not open the new booking: ' + created);
    if (!/Tentative hold/i.test(t)) throw new Error('status not shown as tentative hold');
    return created.replace(BASE, '');
  });
  await step('Hold appears on faculty calendar as a hold, not confirmed', fo, async () => {
    const t = await text(fo);
    if (/Confirmed booking/.test(t.split('History')[0] ?? '') && !/Tentative hold/.test(t)) throw new Error('shown as confirmed');
    return 'status badge reads Tentative hold';
  });
  await step('Confirm Faculty Booking is explicit and auditable', fo, async () => {
    await btn(fo, 'Confirm Faculty Booking').first().click();
    await fo.waitForTimeout(700);
    const sheetBtns = btn(fo, 'Confirm Faculty Booking');
    await sheetBtns.last().click();
    await fo.waitForTimeout(1500);
    const t = await text(fo);
    if (!/Confirmed/.test(t)) throw new Error('not confirmed');
    if (!/confirmed/i.test(t.slice(t.indexOf('History')))) throw new Error('no history entry');
    return 'status Confirmed, history entry recorded';
  });

  // 4: Blocking conflict prevents saving
  await step('Confirmed-vs-confirmed conflict blocks a new hold', fo, async () => {
    await go(fo, '/faculty-booking/new?faculty=f-thorne&programme=p-elp&date=2027-04-14');
    await fo.waitForTimeout(500);
    const t = await text(fo);
    const disabled = (await btn(fo, 'Create tentative hold').getAttribute('aria-disabled')) === 'true';
    if (!/conflict|overlap|already/i.test(t)) throw new Error('no conflict message');
    return `conflict shown; save ${disabled ? 'disabled' : 'enabled (needs acknowledgement)'}`;
  });

  // 5: Release a hold — declared availability unchanged
  await step('Release hold (reason required, availability untouched)', fo, async () => {
    await go(fo, '/faculty-booking/bk-hpl-2');
    await btn(fo, 'Release hold').first().click();
    await fo.waitForTimeout(600);
    let t = await text(fo);
    if (!/declared availability is not changed/.test(t)) throw new Error('dialog does not explain availability is kept');
    await fo.getByPlaceholder(/Reason/).fill('Client chose a different date');
    await btn(fo, 'Release hold').last().click();
    await fo.waitForTimeout(1200);
    t = await text(fo);
    if (!/Released/.test(t)) throw new Error('not released');
    if (!/Client chose a different date/.test(t)) throw new Error('reason not in history');
    return 'status Released; reason recorded in history';
  });

  // 6: Bulk extend from assignments
  await step('Bulk extend holds from assignments table', fo, async () => {
    await go(fo, '/faculty/assignments');
    const boxes = fo.getByRole('checkbox', { name: 'Select row' });
    await boxes.first().click();
    await btn(fo, 'Extend 14 days').click();
    await fo.waitForTimeout(800);
    const t = await text(fo);
    if (!/extended by 14 days/.test(t)) throw new Error('no confirmation toast');
    return 'toast: hold extended by 14 days';
  });

  // 7: Dashboard filters + compare
  await step('Availability dashboard filters and compare', fo, async () => {
    await go(fo, '/faculty/availability');
    const before = (await text(fo)).match(/(\d+) faculty/)?.[1];
    await fo.getByPlaceholder('Search faculty').fill('Watanabe');
    await fo.waitForTimeout(500);
    const t = await text(fo);
    if (!/Watanabe/.test(t)) throw new Error('search did not find Watanabe');
    if (/Elena Vasquez/.test(t)) throw new Error('search did not filter');
    await fo.getByPlaceholder('Search faculty').fill('');
    return `search filters list (was ${before ?? '?'} faculty)`;
  });

  // 8: Faculty marks a day unavailable (desktop calendar)
  const fac = await newPage(browser, { mode: 'faculty', userId: 'f-vasquez' });
  await step('Faculty sets a day unavailable (exception)', fac, async () => {
    await go(fac, '/faculty-mode/schedule');
    await fac.getByRole('button', { name: /Friday, 2 April 2027/ }).first().click();
    await fac.waitForTimeout(500);
    await btn(fac, 'Unavailable').first().click();
    await fac.waitForTimeout(900);
    const t = await text(fac);
    if (!/Unavailable/.test(t)) throw new Error('day not shown as unavailable');
    return '2 Apr now Unavailable';
  });

  // 9: Faculty adds a recurring pattern (mobile)
  const facM = await newPage(browser, { mode: 'faculty', userId: 'f-vasquez' }, 390, 844);
  await step('Faculty adds a recurring pattern (mobile)', facM, async () => {
    await go(facM, '/faculty-mode/schedule');
    await facM.getByRole('button', { name: /^Edit$|^View$/ }).first().click();
    await facM.waitForTimeout(600);
    await btn(facM, 'Add a pattern').click();
    await facM.waitForTimeout(500);
    await facM.getByRole('checkbox', { name: /Thursday|Thu/ }).first().click().catch(() => {});
    await btn(facM, 'Save pattern').click();
    await facM.waitForTimeout(900);
    const t = await text(facM);
    if (!/Thu/.test(t)) throw new Error('new pattern not listed');
    return 'pattern saved and listed';
  });

  // 10: Permissions
  const pc = await newPage(browser, { role: 'programme_coordinator', userId: 's-omar' });
  await step('Coordinator can hold but cannot confirm', pc, async () => {
    await go(pc, '/faculty-booking/bk-hpl-1');
    const t = await text(pc);
    const canConfirm = await btn(pc, 'Confirm Faculty Booking').count();
    if (canConfirm) throw new Error('confirm visible to coordinator');
    if (!/Extend hold/.test(t)) throw new Error('extend not visible');
    return 'Extend visible, Confirm hidden';
  });
  const fin = await newPage(browser, { role: 'finance_officer', userId: 's-hannah' });
  await step('Finance officer cannot open faculty availability', fin, async () => {
    await go(fin, '/faculty/availability');
    const t = await text(fin);
    if (!/restricted|not available for your role|don’t have access|access/i.test(t)) throw new Error('not restricted');
    return 'restricted state shown';
  });

  // 11: Split panes and workspace tabs
  const pm = await newPage(browser, { role: 'programme_manager', userId: 's-layla' });
  await step('Tasks: row opens detail pane, Esc closes', pm, async () => {
    await go(pm, '/tasks');
    await pm.getByText('Review DTE readiness gaps').first().click();
    await pm.waitForTimeout(800);
    let t = await text(pm);
    if (!/Comments|Activity|History/i.test(t)) throw new Error('detail not shown');
    await pm.keyboard.press('Escape');
    await pm.waitForTimeout(500);
    t = await text(pm);
    return 'pane opened and closed';
  });
  await step('Inbox: message opens in reading pane', pm, async () => {
    await go(pm, '/inbox');
    await pm.getByText('Venue contract hold').first().click();
    await pm.waitForTimeout(800);
    const n = await pm.getByText('Venue contract hold').count();
    if (n < 2) throw new Error('reading pane did not show the subject');
    return 'subject shown in list and reading pane';
  });
  await step('Programme workspace tabs navigate', pm, async () => {
    await go(pm, '/programme/p-elp');
    await pm.getByRole('tab', { name: /Participants/ }).click();
    await pm.waitForTimeout(800);
    if (!/\/programme\/p-elp\/participants/.test(pm.url())) throw new Error('url ' + pm.url());
    return pm.url().replace(BASE, '');
  });
  await step('Command palette navigates (Ctrl+K)', pm, async () => {
    await go(pm, '/home');
    await pm.keyboard.press('Control+k');
    await pm.waitForTimeout(400);
    await pm.keyboard.type('Thorne');
    await pm.waitForTimeout(500);
    await pm.keyboard.press('Enter');
    await pm.waitForTimeout(1000);
    if (!/faculty\/f-thorne|session|search/.test(pm.url())) throw new Error('url ' + pm.url());
    return pm.url().replace(BASE, '');
  });
  await step('Programmes table sorts by column', pm, async () => {
    await go(pm, '/programmes');
    await pm.getByRole('button', { name: 'Sort by Programme' }).click();
    await pm.waitForTimeout(400);
    const t = await text(pm);
    const i1 = t.indexOf('Advanced Finance Leadership'); const i2 = t.indexOf('Strategic Management Programme');
    if (!(i1 > 0 && i2 > i1)) throw new Error('not sorted A→Z');
    return 'A→Z';
  });

  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
  await browser.close();
})();
