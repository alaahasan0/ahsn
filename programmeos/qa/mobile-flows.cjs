const { chromium } = require('playwright');
const BASE = 'http://localhost:8790';
const results = [];
async function newPage(browser, session) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript((s) => localStorage.setItem('programmeos.session.v1', s), JSON.stringify({ signedIn: true, mode: 'staff', role: 'programme_manager', themePreference: 'light', ...session }));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  return page;
}
const text = (page) => page.evaluate(() => document.body.innerText);
async function step(name, fn) {
  try { const detail = await fn(); results.push(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  catch (e) { results.push(`FAIL ${name} — ${e.message.split('\n')[0]}`); }
}
(async () => {
  const browser = await chromium.launch();

  await step('Readiness: resolve a travel item updates the score', async () => {
    const page = await newPage(browser, {});
    await page.goto(`${BASE}/programme/p-elp/readiness`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const before = (await text(page)).match(/(\d+)\s*%\s*ready/)?.[1];
    await page.getByText('Mark ticketed').first().click();
    await page.waitForTimeout(1200);
    const t = await text(page);
    const after = t.match(/(\d+)\s*%\s*ready/)?.[1];
    if (!/Travel now 70%/.test(t)) throw new Error('toast not shown');
    if (!(Number(after) > Number(before))) throw new Error(`score ${before} -> ${after}`);
    await page.screenshot({ path: 'shots/flow_readiness.png' });
    return `overall ${before}% → ${after}%, toast "Travel now 70%"`;
  });

  await step('Go / No-Go decision is recorded', async () => {
    const page = await newPage(browser, {});
    await page.goto(`${BASE}/programme/p-elp/readiness`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await page.getByText('Record decision').first().click();
    await page.waitForTimeout(700);
    await page.getByText('Conditional Go').last().click();
    await page.getByRole('button', { name: 'Record decision' }).last().click();
    await page.waitForTimeout(1000);
    if (!/Decision recorded/.test(await text(page))) throw new Error('decision not shown');
    await page.screenshot({ path: 'shots/flow_gonogo.png' });
  });

  await step('Finance Approver approves deposit → ELP finance readiness item completes', async () => {
    const page = await newPage(browser, { role: 'finance_approver' });
    await page.goto(`${BASE}/approval/a-01`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /^Approve/ }).first().click();
    await page.waitForTimeout(600);
    const confirm = page.getByRole('button', { name: /^Approve/ }).last();
    await confirm.click();
    await page.waitForTimeout(1000);
    // navigate in-app (state is in memory) via the history API used by the router
    await page.evaluate(() => { window.history.pushState({}, '', '/programme/p-elp/readiness'); window.dispatchEvent(new PopStateEvent('popstate')); });
    await page.waitForTimeout(1200);
    const t = await text(page);
    const fin = t.match(/Financial\s*\n?\s*(\d+)%/)?.[1];
    await page.screenshot({ path: 'shots/flow_approval_readiness.png' });
    if (fin !== '80') throw new Error(`Financial readiness is ${fin}%`);
    return 'Financial Preparation 60% → 80%';
  });

  await step('Programmes filter sheet narrows the list', async () => {
    const page = await newPage(browser, {});
    await page.goto(`${BASE}/programmes`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    await page.getByLabel('Filters').click();
    await page.waitForTimeout(600);
    await page.getByText('Virtual', { exact: true }).last().click();
    await page.waitForTimeout(300);
    const btn = await page.getByText(/^Show \d+ programme/).textContent();
    await page.getByText(/^Show \d+ programme/).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: 'shots/flow_filter.png' });
    if (!/Show 1 programme/.test(btn)) throw new Error(btn);
    return btn;
  });

  await step('Role switcher changes the Home experience', async () => {
    const page = await newPage(browser, {});
    await page.goto(`${BASE}/role-switcher`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    await page.getByText('Logistics Coordinator').click();
    await page.waitForTimeout(1500);
    const t = await text(page);
    if (!/Good morning, Sofia/.test(t)) throw new Error('home did not switch');
    return 'now “Good morning, Sofia” with logistics focus';
  });

  await step('Faculty Mode is separate from staff (no internal modules)', async () => {
    const page = await newPage(browser, { mode: 'faculty' });
    await page.goto(`${BASE}/home`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const url = page.url();
    if (!/faculty-mode/.test(url)) throw new Error(`staff route not redirected: ${url}`);
    const t = await text(page);
    if (/Finance|Approvals/.test(t.split('\n').slice(-12).join(' '))) throw new Error('internal nav visible');
    return 'staff route redirects to /faculty-mode';
  });

  await step('Create programme wizard generates workspace and tasks', async () => {
    const page = await newPage(browser, {});
    await page.goto(`${BASE}/programme/new`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await page.getByPlaceholder('e.g. Executive Leadership Programme').fill('Board Leadership Intensive');
    await page.getByText('Choose client').click();
    await page.waitForTimeout(500);
    await page.getByText('Atlas Bank').last().click();
    await page.waitForTimeout(500);
    for (let i = 0; i < 3; i++) {
      if (i === 0) {} 
      await page.getByText('Continue', { exact: true }).click();
      await page.waitForTimeout(500);
      if (i === 0) { await page.getByPlaceholder('City and venue').fill('The Guildhall Rooms, London'); }
    }
    await page.getByText('Create programme', { exact: true }).click();
    await page.waitForTimeout(3200);
    const t = await text(page);
    await page.screenshot({ path: 'shots/flow_create.png' });
    const m = t.match(/Operational checklist generated · (\d+) tasks/);
    if (!m) throw new Error('success state missing');
    return `${m[1]} tasks generated`;
  });

  await step('Completing a task from Home shows undo toast', async () => {
    const page = await newPage(browser, {});
    await page.goto(`${BASE}/home`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
    await page.getByLabel(/^Mark Approve rooming list v3/).click();
    await page.waitForTimeout(700);
    if (!/Task completed/.test(await text(page))) throw new Error('no toast');
  });

  await step('Assistant answers from live data', async () => {
    const page = await newPage(browser, {});
    await page.goto(`${BASE}/assistant`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    await page.getByText('Show me faculty with scheduling conflicts.').click();
    await page.waitForTimeout(1600);
    if (!/double-booked/.test(await text(page))) throw new Error('no conflict answer');
  });

  await step('Simulated errors show error state then recover', async () => {
    const page = await newPage(browser, { simulateErrors: true });
    await page.goto(`${BASE}/documents`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    if (!/Couldn’t load this/.test(await text(page))) throw new Error('no error state');
    await page.getByText('Try again').click();
    await page.waitForTimeout(1200);
    if (/Couldn’t load this/.test(await text(page))) throw new Error('did not recover');
  });

  console.log(results.join('\n'));
  await browser.close();
})();
