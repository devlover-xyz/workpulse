import AppKit
import SwiftUI
import WorkPulseCore

/// Test-only automation channel, enabled by setting WP_E2E_DIR.
///
/// The end-to-end suite writes `command.json` ({"id", "cmd", ...}); the hook runs it through the
/// same AppModel methods the buttons call and writes `state.json` (including "ack": last command
/// id) so the test can assert on what the user would see. Never active in normal use.
@MainActor
final class AutomationHook {
    private let model: AppModel
    private let updater: Updater
    private let dir: URL
    private var timer: Timer?
    private var ack = ""
    private var busy = false
    /// Why the last "addManual" was refused (the form shows it under the fields).
    private var manualError: String?
    /// How many entries the last "addManual" clashed with (the form asks to replace them).
    private var manualConflicts: Int?

    private let openURL: (URL) -> Void

    private let idleWindowSize: () -> NSSize?

    init?(model: AppModel, updater: Updater, openURL: @escaping (URL) -> Void, idleWindowSize: @escaping () -> NSSize?) {
        guard let path = ProcessInfo.processInfo.environment["WP_E2E_DIR"] else { return nil }
        self.model = model
        self.updater = updater
        self.openURL = openURL
        self.idleWindowSize = idleWindowSize
        dir = URL(fileURLWithPath: path, isDirectory: true)
        let t = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.poll() } }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    private struct Command: Decodable {
        let id: String
        let cmd: String
        var email: String?
        var password: String?
        var server: String?
        var project: String?
        var file: String?
        var view: String?
        var url: String?
        var from: String?
        var to: String?
        var note: String?
        var overwrite: Bool?
    }

    private func poll() {
        writeState()
        guard !busy else { return }
        let file = dir.appendingPathComponent("command.json")
        guard let data = try? Data(contentsOf: file) else { return }
        try? FileManager.default.removeItem(at: file)
        guard let c = try? JSONDecoder().decode(Command.self, from: data) else { return }
        busy = true
        Task {
            await run(c)
            ack = c.id
            busy = false
            writeState()
        }
    }

    private func run(_ c: Command) async {
        switch c.cmd {
        case "login":
            if let s = c.server { model.serverURL = s }
            await model.login(email: c.email ?? "", password: c.password ?? "")
        case "select":
            model.selectedProjectId = model.projects.first { $0.name == c.project }?.id ?? ""
            model.projectChanged()
        case "start": model.start()
        case "stop": await model.stop()
        case "openManual": model.manualFormOpen = true
        case "addManual":
            // from / to are ISO times on the same local day, as picked in the form.
            let from = c.from.flatMap(ISO.parse).map { Date(timeIntervalSince1970: $0) } ?? Date()
            let to = c.to.flatMap(ISO.parse).map { Date(timeIntervalSince1970: $0) } ?? Date()
            let project = model.projects.first { $0.name == c.project }?.id
            manualError = nil
            manualConflicts = nil
            switch await model.addManualTime(projectId: project, day: from, from: from, to: to, note: c.note ?? "", overwrite: c.overwrite ?? false) {
            case .failed(let msg): manualError = msg
            case .overlaps(let list): manualConflicts = list.count
            default: break
            }
        case "keep": model.resolveIdle(keep: true)
        case "discard": model.resolveIdle(keep: false)
        case "sync": await model.syncNow()
        case "syncNow": await model.manualSync()
        case "openURL": if let url = c.url.flatMap(URL.init(string:)) { openURL(url) }
        case "logout": await model.logout()
        case "checkUpdate": await updater.check()
        case "installUpdate": await updater.install()
        case "snapshot": if let file = c.file { snapshot(to: file, idleWindow: c.view == "idle") }
        case "quit":
            // Run outside this MainActor job, so applicationShouldTerminate can await the shutdown.
            DispatchQueue.main.async { NSApp.terminate(nil) }
        default: break
        }
    }

    /// Renders the window's UI to a PNG, so the suite can keep screenshots of what the user sees.
    private func snapshot(to file: String, idleWindow: Bool) {
        let root = idleWindow ? AnyView(IdleWindowView()) : AnyView(ContentView())
        let view = NSHostingView(rootView: root.environmentObject(model).environmentObject(updater))
        view.frame = NSRect(origin: .zero, size: view.fittingSize)
        let window = NSWindow(contentRect: view.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .darkAqua)
        window.isOpaque = false
        window.backgroundColor = .clear
        window.contentView = view
        view.layoutSubtreeIfNeeded()
        guard let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: file))
    }

    private func writeState() {
        let s = model.state
        var dict: [String: Any] = [
            "ack": ack,
            "screen": model.screen.rawValue,
            "user": model.user?.name ?? NSNull(),
            "org": model.org?.name ?? NSNull(),
            "serverURL": model.serverURL,
            "loginError": model.loginError ?? NSNull(),
            "signOutNotice": model.signOutNotice ?? NSNull(),
            "projects": model.projects.map(\.name),
            "selectedProject": model.projects.first { $0.id == model.selectedProjectId }?.name ?? NSNull(),
            "running": s.running,
            "timer": Format.clock(s.elapsedSeconds),
            "elapsed": s.elapsedSeconds,
            "idle": s.idle != nil,
            "idleReturned": s.idle?.returned ?? false,
            "today": Format.hm(s.todaySeconds),
            "month": Format.hm(s.monthSeconds),
            "monthSeconds": s.monthSeconds,
            "activity": s.activityPct ?? NSNull(),
            "online": s.online,
            "queued": s.queued,
            "currentProject": model.currentProjectName ?? NSNull(),
            "card": s.cardTitle ?? NSNull(),
            "cardId": s.cardId ?? NSNull(),
            "linkNotice": model.linkNotice ?? NSNull(),
            "manualForm": model.manualFormOpen,
            "manualError": manualError ?? NSNull(),
            "manualConflicts": manualConflicts ?? NSNull(),
            "manualNotice": {
                switch model.manualNotice {
                case .added: return "added"
                case .pending: return "pending"
                default: return NSNull()
                }
            }() as Any,
            "idleWindow": idleWindowSize().map { ["width": Int($0.width), "height": Int($0.height)] as Any } ?? NSNull(),
            "menuBar": model.menuBarTitle,
            "appVersion": updater.currentVersion,
            "appBuild": updater.currentBuild,
            "pid": Int(ProcessInfo.processInfo.processIdentifier),
        ]
        switch updater.status {
        case .idle: dict["update"] = "idle"
        case .checking: dict["update"] = "checking"
        case .upToDate: dict["update"] = "upToDate"
        case .available(let m): dict["update"] = "available"; dict["updateVersion"] = m.version
        case .installing(let m): dict["update"] = "installing"; dict["updateVersion"] = m.version
        case .failed(let msg): dict["update"] = "failed"; dict["updateError"] = msg
        }
        if let data = try? JSONSerialization.data(withJSONObject: dict) {
            try? data.write(to: dir.appendingPathComponent("state.json"), options: .atomic)
        }
    }
}
