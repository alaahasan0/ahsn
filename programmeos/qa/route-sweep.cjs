// node sweep2.cjs <label> <outdir|-> <width> <height> <theme> <session-json> routes...
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
(async () => {
  const [label, out, w, h, theme, sess, ...routes] = process.argv.slice(2);
  if (out !== '-') fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const mobile = +w < 600;
  const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, colorScheme: theme });
  const s = JSON.parse(sess); s.themePreference = theme;
  await ctx.addInitScript((x) => localStorage.setItem('programmeos.session.v1', x), JSON.stringify(s));
  const page = await ctx.newPage();
  let errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push('console: ' + m.text()); });
  let bad = 0;
  for (const r of routes) {
    errors = [];
    try {
      await page.goto('http://localhost:8790' + r, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForTimeout(900);
      const info = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, text: document.body.innerText.slice(0, 4000), path: location.pathname }));
      const issues = [];
      if (errors.length) issues.push('errors: ' + errors.slice(0, 2).join(' | ').slice(0, 300));
      if (info.sw > info.cw + 2) issues.push(`h-overflow ${info.sw}>${info.cw}`);
      if (/Unmatched Route|This screen doesn't exist|Page not found/i.test(info.text)) issues.push('not-found');
      if (/Something went wrong/i.test(info.text)) issues.push('error-boundary');
      const redirected = info.path !== r.split('?')[0] ? ` -> ${info.path}` : '';
      if (issues.length) bad++;
      console.log(`${label} ${r}${redirected} ${issues.length ? 'ISSUE ' + issues.join('; ') : 'ok'}`);
      if (out !== '-') await page.screenshot({ path: path.join(out, r.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') + '.png') });
    } catch (e) { bad++; console.log(`${label} ${r} ISSUE exception ${e.message.split('\n')[0]}`); }
  }
  console.log(`${label} DONE ${routes.length} routes, ${bad} with issues`);
  await browser.close();
})();
