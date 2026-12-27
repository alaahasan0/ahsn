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
js/ui/                  Screens (setup, overview, more) and shared components
js/app.js               Bootstrap + router
macos/Sources/main.swift  Native Mac shell (window, menus, data file, file dialogs)
macos/Info.plist        App bundle metadata
macos/build.sh          Builds and installs "Salary Tracker.app"
tests/                  Engine tests (Node) and browser tests (Playwright)
```

The web files also still work in a browser (with an offline service worker),
which is how the browser tests run.

## Phases

1. ✅ Environment & project structure
2. ✅ Financial calculation engine & database
3. ✅ Dashboard & initial configuration
4. Payment entry, transaction history, balance adjustments
5. Monthly statements & company breakdowns
6. Backup, restore & exports
7. Financial scenario testing
8. ✅ Packaging: native, offline Mac app

## Tests

```
npm test               # engine tests (Node, no dependencies)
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
