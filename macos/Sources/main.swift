// Salary Tracker — native macOS shell.
//
// A small Cocoa app that shows the app's own HTML/CSS/JS (bundled inside
// Salary.app/Contents/Resources/web) in a WebKit view. It never touches the
// network: every file is served from inside the app through the private
// "salary://" URL scheme.
//
// Data: the web app stores records in WebKit's IndexedDB and, after every
// change, sends a full copy here. That copy is written to
//   ~/Library/Application Support/Salary Tracker/salary-data.json
// (plus one dated snapshot per day in the Backups folder). If WebKit storage
// is ever empty, the web app restores itself from that file.

import Cocoa
import WebKit

let appName = "Salary Tracker"
let scheme = "salary"
let startURL = URL(string: "\(scheme)://app/index.html")!
let env = ProcessInfo.processInfo.environment
let isSelfTest = env["SALARY_SELFTEST"] == "1"

// MARK: - Data files

enum DataFiles {
    static var folder: URL = {
        if let custom = env["SALARY_DATA_DIR"], !custom.isEmpty {
            return URL(fileURLWithPath: custom, isDirectory: true)
        }
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent(appName, isDirectory: true)
    }()
    static var dataFile: URL { folder.appendingPathComponent("salary-data.json") }
    static var backups: URL { folder.appendingPathComponent("Backups", isDirectory: true) }

    static func read() -> String? {
        guard let data = try? Data(contentsOf: dataFile) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func write(_ json: String) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: backups, withIntermediateDirectories: true)
        let data = Data(json.utf8)
        try data.write(to: dataFile, options: .atomic)

        // One snapshot per day; keep the most recent 60. An empty dataset
        // (after "Erase All Data") never replaces a snapshot.
        if json.contains("\"config\":null") { return }
        let day = ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withFullDate])
        try data.write(to: backups.appendingPathComponent("salary-\(day).json"), options: .atomic)
        let snapshots = (try? fm.contentsOfDirectory(at: backups, includingPropertiesForKeys: nil))?
            .filter { $0.lastPathComponent.hasPrefix("salary-") && $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent > $1.lastPathComponent } ?? []
        for old in snapshots.dropFirst(60) { try? fm.removeItem(at: old) }
    }
}

// MARK: - Serving bundled files

final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    let root: URL
    init(root: URL) { self.root = root.standardizedFileURL }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        let inside = file.path.hasPrefix(root.path + "/")

        guard inside, let data = try? Data(contentsOf: file) else {
            let response = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!
            task.didReceive(response)
            task.didReceive(Data())
            task.didFinish()
            return
        }
        let headers = [
            "Content-Type": Self.mimeType(file.pathExtension),
            "Content-Length": String(data.count),
            "Cache-Control": "no-store",
        ]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    static func mimeType(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "webmanifest": return "application/json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        default: return "application/octet-stream"
        }
    }
}

// MARK: - JavaScript bridge

/// Messages from the web app: window.webkit.messageHandlers.salary.postMessage({...})
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var window: NSWindow?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else {
            replyHandler(nil, "Bad message"); return
        }
        switch type {
        case "readData":
            replyHandler(DataFiles.read(), nil)

        case "writeData":
            guard let json = body["json"] as? String else { replyHandler(nil, "Missing data"); return }
            do { try DataFiles.write(json); replyHandler(true, nil) }
            catch { replyHandler(nil, error.localizedDescription) }

        case "info":
            replyHandler(["dataFile": DataFiles.dataFile.path, "folder": DataFiles.folder.path], nil)

        case "revealData":
            let fm = FileManager.default
            try? fm.createDirectory(at: DataFiles.folder, withIntermediateDirectories: true)
            if fm.fileExists(atPath: DataFiles.dataFile.path) {
                NSWorkspace.shared.activateFileViewerSelecting([DataFiles.dataFile])
            } else {
                NSWorkspace.shared.open(DataFiles.folder)
            }
            replyHandler(true, nil)

        case "saveFile":
            // Save an export (backup, CSV, PDF…) where the user chooses.
            let name = body["name"] as? String ?? "export.txt"
            let panel = NSSavePanel()
            panel.nameFieldStringValue = name
            panel.canCreateDirectories = true
            let finish: (NSApplication.ModalResponse) -> Void = { response in
                guard response == .OK, let url = panel.url else { replyHandler(false, nil); return }
                do {
                    if let base64 = body["base64"] as? String, let data = Data(base64Encoded: base64) {
                        try data.write(to: url, options: .atomic)
                    } else {
                        try Data((body["text"] as? String ?? "").utf8).write(to: url, options: .atomic)
                    }
                    replyHandler(true, nil)
                } catch { replyHandler(nil, error.localizedDescription) }
            }
            if let w = window { panel.beginSheetModal(for: w, completionHandler: finish) }
            else { finish(panel.runModal()) }

        case "openFile":
            // Pick a file to import (e.g. a backup). Returns its text.
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = false
            panel.canChooseDirectories = false
            let finish: (NSApplication.ModalResponse) -> Void = { response in
                guard response == .OK, let url = panel.url,
                      let data = try? Data(contentsOf: url) else { replyHandler(nil, nil); return }
                replyHandler(["name": url.lastPathComponent, "text": String(data: data, encoding: .utf8) ?? ""], nil)
            }
            if let w = window { panel.beginSheetModal(for: w, completionHandler: finish) }
            else { finish(panel.runModal()) }

        default:
            replyHandler(nil, "Unknown message \(type)")
        }
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    let bridge = Bridge()

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()

        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleSchemeHandler(root: webRoot), forURLScheme: scheme)
        config.websiteDataStore = isSelfTest ? .nonPersistent() : .default()
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "salary")
        config.userContentController.addUserScript(WKUserScript(
            source: "document.documentElement.classList.add('mac-app');",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        if #available(macOS 13.3, *) { webView.isInspectable = true }

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1080, height: 780),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = appName
        window.minSize = NSSize(width: 420, height: 560)
        window.backgroundColor = .windowBackgroundColor
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("SalaryMainWindow")
        bridge.window = window

        webView.load(URLRequest(url: startURL))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // Only the app's own pages may load inside the window; anything else opens in the browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.scheme != scheme {
            if url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto" { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if isSelfTest { runSelfTest() }
    }

    // Native fallbacks for window.alert / window.confirm (the app uses its own sheets).
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert(); alert.messageText = message; alert.runModal(); completionHandler()
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert(); alert.messageText = message
        alert.addButton(withTitle: "OK"); alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    // MARK: Self-test (used to verify a build: SALARY_SELFTEST=1)

    func runSelfTest() {
        let js = """
        const out = {};
        const { positionAsOf, DEFAULT_CONFIG } = await import('./js/engine/ledger.js');
        const db = await import('./js/db/store.js');
        const s = { config: DEFAULT_CONFIG, adjustments: [], payments: [
          { id: 'p', date: '2026-12-15', totalCents: 50000, smartOfficeCents: 50000, classSolutionCents: 0 } ] };
        out.scenarioD = positionAsOf(s, '2026-12-31').balanceCents;
        await db.saveConfig({ ...DEFAULT_CONFIG, openingBalanceCents: 12345 });
        out.idbOpening = (await db.getConfig()).openingBalanceCents;
        const platform = await import('./js/platform.js');
        out.isMacApp = platform.isMacApp;
        await platform.writeDataFile(JSON.stringify(await db.exportBackup()));
        const back = JSON.parse(await platform.readDataFile());
        out.fileOpening = back.data.config.openingBalanceCents;
        out.ui = !!document.querySelector('#setup-form, #hero-figure');
        out.macClass = document.documentElement.classList.contains('mac-app');
        const { fullStatementPdf } = await import('./js/export/statements.js');
        const { workbook } = await import('./js/export/actions.js');
        const pdf = fullStatementPdf(s, '2026-12-31', '2026-12-31');
        out.pdf = String.fromCharCode(...pdf.slice(0, 5)) === '%PDF-' && pdf.length > 2000;
        const xlsx = workbook(s, '2026-12-31');
        out.xlsx = xlsx[0] === 0x50 && xlsx[1] === 0x4b && xlsx.length > 2000;
        return JSON.stringify(out);
        """
        // Give the app a moment to boot before testing.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            self.webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
                var ok = false
                switch result {
                case .success(let value):
                    let text = value as? String ?? "\(String(describing: value))"
                    print("SELFTEST RESULT \(text)")
                    ok = text.contains("\"scenarioD\":110000") && text.contains("\"idbOpening\":12345")
                        && text.contains("\"fileOpening\":12345") && text.contains("\"isMacApp\":true")
                        && text.contains("\"ui\":true") && text.contains("\"macClass\":true")
                        && text.contains("\"pdf\":true") && text.contains("\"xlsx\":true")
                case .failure(let error):
                    print("SELFTEST ERROR \(error)")
                }
                print(ok ? "SELFTEST PASSED" : "SELFTEST FAILED")
                exit(ok ? 0 : 1)
            }
        }
    }

    // MARK: Menu

    func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem(); main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About \(appName)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        // Edit menu: required for copy / paste / undo in text fields.
        let editItem = NSMenuItem(); main.addItem(editItem)
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit

        // File menu: commands handled by the web app (window.salaryCommand).
        let fileItem = NSMenuItem(); main.addItem(fileItem)
        let file = NSMenu(title: "File")
        func command(_ title: String, _ name: String, _ key: String, _ mods: NSEvent.ModifierFlags = [.command]) {
            let item = file.addItem(withTitle: title, action: #selector(runCommand(_:)), keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            item.representedObject = name
            item.target = self
        }
        command("New Payment…", "newPayment", "n")
        file.addItem(.separator())
        command("Export Statement of Account (PDF)…", "exportPdf", "p", [.command, .shift])
        command("Export Workbook (Excel)…", "exportExcel", "e", [.command, .shift])
        file.addItem(.separator())
        command("Export Backup…", "exportBackup", "s", [.command, .shift])
        command("Restore from Backup…", "restoreBackup", "")
        file.addItem(.separator())
        file.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        fileItem.submenu = file

        let viewItem = NSMenuItem(); main.addItem(viewItem)
        let view = NSMenu(title: "View")
        for (i, (title, name)) in [("Overview", "overview"), ("Ledger", "ledger"), ("Months", "months"), ("More", "more")].enumerated() {
            let item = view.addItem(withTitle: title, action: #selector(runCommand(_:)), keyEquivalent: "\(i + 1)")
            item.representedObject = name
            item.target = self
        }
        view.addItem(.separator())
        view.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r").target = self
        view.addItem(.separator())
        let fullScreen = view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        viewItem.submenu = view

        let windowItem = NSMenuItem(); main.addItem(windowItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = main
    }

    @objc func reload() { webView.reload() }

    @objc func runCommand(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        webView.evaluateJavaScript("window.salaryCommand && window.salaryCommand('\(name)')", completionHandler: nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
