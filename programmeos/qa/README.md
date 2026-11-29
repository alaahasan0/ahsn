# QA scripts

Browser checks used for [docs/QA_RESULTS.md](../docs/QA_RESULTS.md). They drive the static web
export with Playwright (not a project dependency — install it separately or use a machine that has
it).

```bash
npx expo export --platform web --output-dir /tmp/programmeos-web
node qa/serve.cjs /tmp/programmeos-web 8790 &          # static server with SPA fallback

source qa/routes.sh                                     # route lists and demo sessions
node qa/route-sweep.cjs staff-1440 - 1440 900 light "$PM" $STAFF   # label, screenshot dir or -, width, height, theme, session, routes…
node qa/web-flows.cjs                                   # 16 desktop flows (holds, conflicts, permissions, split panes…)
node qa/mobile-flows.cjs                                # 10 mobile flows (390 px)
```

The sweep reports console errors, error boundaries, not-found pages, horizontal page overflow and
redirects for each route.
