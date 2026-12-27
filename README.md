# Salary Tracker

A personal salary and payment tracker for macOS. It tracks a monthly salary
against the payments actually received through Smart Office and The Class
Solution.

- **Offline Mac app.** A small native app (Swift + WebKit). It never connects
  to the internet.
- **Your data stays on your Mac.** It is saved after every change to
  `~/Library/Application Support/Salary Tracker/salary-data.json`, with one
  dated copy per day in the `Backups` folder next to it.
- **Exact money maths.** Every amount is stored and calculated as whole cents.

## Build and install on your Mac

1. Open **Terminal** (press ⌘ Space, type `Terminal`, press Return).
2. Run the build script from this folder, for example:

   ```
   bash ~/Downloads/Salary-Tracker/macos/build.sh
   ```

   If Apple's free Command Line Tools are not installed yet, a window opens:
   click **Install**, wait until it finishes, then run the same command again.
3. **Salary Tracker** is installed in Applications and opens.

Running the script again installs an updated version. Your data is kept.

## Project structure

```
index.html              App page
css/app.css             Design system (light & dark, phone and desktop layouts)
js/engine/              Financial calculation engine — pure functions, integer cents
js/db/                  IndexedDB storage layer with audit log, backup & restore
js/state.js             Bridge between storage and screens; mirrors data to the file
js/platform.js          Bridge to the native Mac app
js/export/              PDF writer, Excel (.xlsx) writer, CSV and statement reports
js/ui/screens/          Overview, Ledger, Months, More, company reports, setup
js/ui/forms/            Payment, adjustment, salary settings, entry detail, change history
js/app.js               Bootstrap + router
macos/Sources/main.swift  Native Mac shell (window, menus, data file, file dialogs)
macos/Info.plist        App bundle metadata
macos/build.sh          Builds and installs "Salary Tracker.app"
tests/                  Engine, export and scenario tests (Node); browser tests (Playwright)
tests/fixtures/         Made-up multi-year sample history used by the tests
```

The web files also still work in a browser (with an offline service worker),
which is how the browser tests run.

## Phases

1. ✅ Environment & project structure
2. ✅ Financial calculation engine & database
3. ✅ Dashboard & initial configuration
4. ✅ Payment entry, transaction history, balance adjustments
5. ✅ Monthly statements & company breakdowns
6. ✅ Backup, restore & exports (JSON backup, CSV, Excel, PDF statements)
7. ✅ Financial scenario testing (scenarios A–D, historical dates, multi-year sample)
8. ✅ Packaging: native, offline Mac app

## Using the app

- **Add Payment** (Overview or Ledger, or ⌘N): transfer date, total, and which
  company it came through: Smart Office, The Class Solution, split between both,
  or "Not recorded" for older transfers. A preview shows the balance before and
  after.
- **Ledger:** every salary accrual, payment and adjustment with the running
  balance. Filter by type, company, year, month, date range or text; select an
  entry to see its impact, edit or delete it. **Export CSV** saves what is shown.
- **Adjust Balance:** increase or decrease the balance with a date and reason.
  Adjustments are separate entries and never change payments.
- **Months:** a statement for every month (opening, salary, received,
  adjustments, closing) or the cumulative view. Select a month for its position
  on the last day, and a PDF statement.
- **More:** Statement of Account (PDF), full Excel workbook, CSV exports,
  company report, backup and restore, salary settings (start date and salary
  changes) and the change history.

Your own records are never stored in this repository. To load a set of
records, use **More → Restore from Backup…** and choose a backup file. Restoring
replaces what is in the app.

## Tests

```
npm test               # engine, export and scenario tests (Node, no dependencies)
npm run test:browser   # IndexedDB, full UI flow and Mac data-file behaviour in Chromium
                       # (needs: python3 -m http.server 8765)
```

The **Mac app** workflow builds the app on macOS and runs its self-test
(`SALARY_SELFTEST=1`), which loads the bundled pages, runs the engine, saves to
IndexedDB and writes the data file.

Append `?today=YYYY-MM-DD` to the URL to view the web version as if it were
another day.

## Releasing an update

Bump the version in `js/app.js` (`APP_VERSION`), `sw.js` (`CACHE_VERSION`) and
`macos/Info.plist` (`CFBundleShortVersionString`). A test checks that they agree.
