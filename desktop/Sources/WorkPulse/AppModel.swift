import AppKit
import SwiftUI
import WorkPulseCore

/// Saved session (Application Support/WorkPulse/config.json, readable only by the user).
struct SavedConfig: Codable {
    var serverURL: String?
    var token: String?
    var user: UserInfo?
    var org: OrgInfo?
    var projects: [Project]?
    var settings: TrackerSettings?
}

@MainActor
final class AppModel: ObservableObject {
    enum Screen: String { case login, tracker }

    @Published var screen: Screen = .login
    @Published var state = TrackerState()
    @Published var projects: [Project] = []
    @Published var settings = TrackerSettings()
    @Published var user: UserInfo?
    @Published var org: OrgInfo?
    @Published var serverURL: String
    @Published var loginError: String?
    /// Why the app signed the user out on its own (deleted / deactivated account, expired session).
    @Published var signOutNotice: String?
    @Published var busy = false
    @Published var syncing = false
    /// Why a "Start tracking" link from the web could not be followed.
    @Published var linkNotice: String?
    @Published var selectedProjectId = ""   // "" = no project
    /// The "Add manual time" form is showing instead of the timer.
    @Published var manualFormOpen = false
    /// What happened to the last manual time sent from the form (shown above the timer).
    @Published var manualNotice: ManualTimeResult?
    /// Whether this server offers meetings (LiveKit configured). Hides the UI when off.
    @Published var meetEnabled = false

    private(set) var tracker: Tracker?
    private var api: APIClient?
    private var timers: [Timer] = []
    private var config: SavedConfig
    let dataDir: URL
    let syncInterval: TimeInterval
    var onIdle: (() -> Void)?
    /// Asks for the window (sign-in, or to show `linkNotice`).
    var onNeedsWindow: (() -> Void)?
    /// Asks the app delegate to open the meeting window (optionally joining a specific room).
    var onOpenMeeting: ((MeetLink?) -> Void)?
    var onLeaveMeeting: ((_ confirm: Bool) -> Void)?
    /// The room's title while a meeting is joining or under way, so the popover offers
    /// "Return to meeting" / "Leave" instead of "Start meeting".
    @Published var meetingTitle: String?
    /// "You've worked 1 hour today" notifications (interval chosen in the ⋯ menu).
    let workReminder = WorkReminderNotifier()

    init() {
        let env = ProcessInfo.processInfo.environment
        if let custom = env["WP_USER_DATA"] {
            dataDir = URL(fileURLWithPath: custom, isDirectory: true)
        } else {
            dataDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("WorkPulse", isDirectory: true)
        }
        syncInterval = (Double(env["WP_SYNC_MS"] ?? "") ?? 60000) / 1000
        let loaded = (try? Data(contentsOf: dataDir.appendingPathComponent("config.json")))
            .flatMap { try? JSONDecoder().decode(SavedConfig.self, from: $0) }
        config = loaded ?? SavedConfig()
        serverURL = config.serverURL ?? env["WP_DEFAULT_SERVER"] ?? "https://workpulse.amanahworks.com"
    }

    var hasSavedSession: Bool { config.token != nil && config.user != nil }

    func boot() async {
        if hasSavedSession { await startSession() }
    }

    private func saveConfig() {
        do {
            try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
            let url = dataDir.appendingPathComponent("config.json")
            try JSONEncoder().encode(config).write(to: url, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        } catch {
            NSLog("WorkPulse: cannot save config: \(error)")
        }
    }

    // MARK: Session

    func login(email: String, password: String) async {
        busy = true
        loginError = nil
        signOutNotice = nil
        defer { busy = false }
        let client = APIClient(baseURL: serverURL)
        do {
            let session = try await client.login(email: email.trimmingCharacters(in: .whitespaces), password: password)
            config = SavedConfig(serverURL: client.baseURL, token: session.token, user: session.user, org: session.org)
            serverURL = client.baseURL
            saveConfig()
            await startSession()
        } catch {
            loginError = error.localizedDescription
        }
    }

    func startSession() async {
        guard let token = config.token, let user = config.user, let base = config.serverURL else { return }
        let api = APIClient(baseURL: base, token: token)
        self.api = api
        self.user = user
        self.org = config.org
        let tracker = Tracker(
            api: api,
            store: JSONFileStore(url: dataDir.appendingPathComponent("tracker-\(user.id).json")),
            idleSeconds: Sensors.idleSeconds,
            captureScreen: { level in try await Sensors.captureScreen(blurLevel: level) },
            activeWindow: { [weak self] done in Sensors.activeWindow(trackUrls: self?.settings.trackUrls ?? false, done: done) },
            queueEvery: min(syncInterval, 60)
        )
        tracker.onChange = { [weak self] in self?.refresh() }
        tracker.onIdle = { [weak self] _ in self?.onIdle?() }
        tracker.onUnauthorized = { [weak self] reason in Task { await self?.logout(reason: reason) } }
        tracker.onWarning = { NSLog("WorkPulse: \($0)") }
        self.tracker = tracker

        do {
            let cfg = try await api.config()
            config.projects = cfg.projects
            config.settings = cfg.settings
            config.org = cfg.org
            org = cfg.org
            saveConfig()
            tracker.configure(settings: cfg.settings, projects: cfg.projects)
        } catch let err as APIError where err.status == 401 {
            await logout(reason: err.message)
            return
        } catch {
            // Offline start: use the last known projects / settings.
            tracker.configure(settings: config.settings ?? TrackerSettings(), projects: config.projects ?? [])
            tracker.setOnline(false)
        }
        if selectedProjectId.isEmpty, let last = tracker.state.lastProjectId, tracker.projects.contains(where: { $0.id == last }) {
            selectedProjectId = last
        }
        screen = .tracker
        refresh()
        startTimers()
        Task {
            await tracker.loadTotalsFromServer()
            await tracker.flush()
        }
        Task { [weak self] in
            if let cfg = try? await api.meetConfig() { self?.meetEnabled = cfg.enabled }
        }
    }

    /// Mints a LiveKit join token for the current session (used by the meeting window).
    func meetToken(project: String?, room: String?) async throws -> MeetGrant {
        guard let api else { throw APIError(status: 401, message: "Sign in first") }
        return try await api.meetToken(project: project, room: room)
    }

    /// Opens the meeting window, optionally joining a room straight away (from a workpulse://meet link).
    func requestMeeting(_ link: MeetLink? = nil) { onOpenMeeting?(link) }
    /// Leave pressed in the popover: asks first.
    func leaveMeeting() { onLeaveMeeting?(true) }

    private func startTimers() {
        stopTimers()
        func every(_ interval: TimeInterval, _ body: @escaping @MainActor () -> Void) {
            let t = Timer(timeInterval: interval, repeats: true) { _ in MainActor.assumeIsolated { body() } }
            RunLoop.main.add(t, forMode: .common) // keep ticking while menus are open
            timers.append(t)
        }
        every(1) { [weak self] in
            self?.tracker?.tick()
            self?.refresh()
        }
        every(syncInterval) { [weak self] in
            guard let tracker = self?.tracker else { return }
            Task {
                await tracker.flush()
                await tracker.heartbeat()
            }
        }
        every(300) { [weak self] in
            guard let self else { return }
            Task { await self.refreshFromServer() }
        }
    }

    /// Pulls the project list, settings and totals again (every 5 minutes, and on "Sync now").
    private func refreshFromServer() async {
        guard let api, let tracker else { return }
        await tracker.loadTotalsFromServer()
        if let cfg = try? await api.config() {
            tracker.configure(settings: cfg.settings, projects: cfg.projects)
            config.projects = cfg.projects
            config.settings = cfg.settings
            config.org = cfg.org
            org = cfg.org
            saveConfig()
        }
        refresh()
    }

    /// "Sync now": push pending time, then fetch new projects / settings right away.
    func manualSync() async {
        guard tracker != nil, !syncing else { return }
        syncing = true
        defer { syncing = false }
        await syncNow()
        await refreshFromServer()
    }

    private func stopTimers() {
        timers.forEach { $0.invalidate() }
        timers = []
    }

    /// Signs out. `reason` is set when the server ended the session rather than the user.
    func logout(reason: String? = nil) async {
        stopTimers()
        if let tracker {
            await tracker.shutdown(timeout: 3)
            tracker.onChange = nil
        }
        tracker = nil
        api = nil
        user = nil
        state = TrackerState()
        config = SavedConfig(serverURL: config.serverURL)
        saveConfig()
        signOutNotice = reason
        linkNotice = nil
        manualFormOpen = false
        manualNotice = nil
        meetEnabled = false
        onLeaveMeeting?(false) // signing out hangs up without asking
        screen = .login
    }

    func shutdown() async {
        stopTimers()
        await tracker?.shutdown(timeout: 3)
    }

    // MARK: Timer actions (used by the UI and the automation hook alike)

    private var selectedProject: String? { selectedProjectId.isEmpty ? nil : selectedProjectId }

    func start() {
        guard let tracker else { return }
        linkNotice = nil
        tracker.start(selectedProject)
        syncSoon()
    }

    func stop() async {
        guard let tracker else { return }
        tracker.stop()
        refresh()
        await tracker.flush()
        await tracker.heartbeat()
    }

    func toggle() {
        if state.running { Task { await stop() } } else { start() }
    }

    func projectChanged() {
        guard let tracker, state.running, tracker.state.projectId != selectedProject else { return }
        tracker.switchProject(selectedProject)
        syncSoon()
    }

    /// "Start tracking" on a board card in the web dashboard: start (or move) the timer onto that
    /// project and card.
    func open(_ link: TrackLink) async {
        guard screen == .tracker, let tracker else {
            onNeedsWindow?() // not signed in yet
            return
        }
        if !tracker.projects.contains(where: { $0.id == link.projectId }) { await refreshFromServer() }
        guard tracker.projects.contains(where: { $0.id == link.projectId }) else {
            linkNotice = "That project is not available for \(user?.name ?? "this account"). Sign in here with the same account as in the browser."
            onNeedsWindow?()
            return
        }
        linkNotice = nil
        let s = tracker.state
        if s.running, s.idle == nil, s.projectId == link.projectId, s.cardId == link.cardId { return } // already on it
        selectedProjectId = link.projectId
        tracker.switchProject(link.projectId, cardId: link.cardId, cardTitle: link.cardTitle)
        syncSoon()
    }

    func resolveIdle(keep: Bool) {
        tracker?.resolveIdle(keep: keep)
        syncSoon()
    }

    // MARK: Manual time

    /// Adds time worked away from the computer (a meeting, a call from the phone) on `day`
    /// between the clock times of `from` and `to`. Needs the server: manual time is not queued.
    @discardableResult
    func addManualTime(projectId: String?, day: Date, from: Date, to: Date, note: String, overwrite: Bool = false) async -> ManualTimeResult {
        let result = await sendManualTime(projectId: projectId, day: day, from: from, to: to, note: note, overwrite: overwrite)
        switch result {
        case .failed, .overlaps: break
        default:
            manualNotice = result
            manualFormOpen = false
            let shown = result
            Task { [weak self] in
                try? await Task.sleep(nanoseconds: 10_000_000_000)
                if self?.manualNotice == shown { self?.manualNotice = nil }
            }
        }
        return result
    }

    private func sendManualTime(projectId: String?, day: Date, from: Date, to: Date, note: String, overwrite: Bool) async -> ManualTimeResult {
        guard let api, let tracker else { return .failed("Sign in first") }
        let cal = Calendar.current
        func at(_ time: Date) -> Date? {
            let t = cal.dateComponents([.hour, .minute], from: time)
            return cal.date(bySettingHour: t.hour ?? 0, minute: t.minute ?? 0, second: 0, of: day)
        }
        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let start = at(from), let end = at(to) else { return .failed("Invalid time") }
        if text.isEmpty { return .failed("Please add a note explaining the manual time") }
        if end <= start { return .failed("The end time must be after the start time") }
        if end.timeIntervalSinceNow > 60 { return .failed("Manual time cannot be in the future") }
        if state.running {
            let runningSince = Date().addingTimeInterval(-Double(state.elapsedSeconds))
            if end > runningSince { return .failed("This time overlaps with the timer that is running") }
        }
        let project = projectId.flatMap { $0.isEmpty ? nil : $0 }
        let body = ManualEntryBody(projectId: project, startAt: ISO.string(start.timeIntervalSince1970),
                                   endAt: ISO.string(end.timeIntervalSince1970), note: String(text.prefix(500)), overwrite: overwrite)
        do {
            let status = try await api.addManualEntry(body)
            await tracker.loadTotalsFromServer()
            refresh()
            let seconds = Int(end.timeIntervalSince(start))
            let name = projects.first { $0.id == project }?.name
            return status == "pending" ? .pending(seconds: seconds, project: name) : .added(seconds: seconds, project: name)
        } catch let err as APIError where err.status == 401 {
            await logout(reason: err.message)
            return .failed(err.message)
        } catch let err as APIError where err.conflicts != nil {
            return .overlaps(err.conflicts ?? [])
        } catch {
            return .failed(error.localizedDescription)
        }
    }

    func syncNow() async {
        await tracker?.flush()
        await tracker?.heartbeat()
    }

    private func syncSoon() {
        refresh()
        Task { await syncNow() }
    }

    func openDashboard() {
        if let url = URL(string: config.serverURL ?? serverURL) { NSWorkspace.shared.open(url) }
    }

    private func refresh() {
        guard let tracker else { return }
        let s = tracker.state
        if s != state { state = s }
        workReminder.update(todaySeconds: s.todaySeconds, running: s.running && s.idle == nil)
        if tracker.projects != projects { projects = tracker.projects }
        if tracker.settings != settings { settings = tracker.settings }
        if let p = s.projectId, s.running, selectedProjectId != p { selectedProjectId = p }
    }

    // MARK: Presentation helpers

    var menuBarTitle: String { state.running ? Format.clock(state.elapsedSeconds) : "" }
    var currentProjectName: String? { projects.first { $0.id == state.projectId }?.name }
}

enum ManualTimeResult: Equatable {
    case added(seconds: Int, project: String?)
    case pending(seconds: Int, project: String?)
    case failed(String)
    /// The time clashes with these entries; sending again with `overwrite` replaces that part.
    case overlaps([EntryConflict])
}

enum Format {
    static func clock(_ s: Int) -> String {
        String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
    }

    /// The big timer in the window: always two-digit hours (00:23:14).
    static func timer(_ s: Int) -> String {
        String(format: "%02d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
    }

    /// "1h 30m", "45m", "2h".
    static func duration(_ s: Int) -> String {
        let h = s / 3600, m = (s % 3600) / 60
        if h == 0 { return "\(m)m" }
        return m == 0 ? "\(h)h" : "\(h)h \(m)m"
    }

    static func hm(_ s: Int) -> String {
        String(format: "%dh %02dm", s / 3600, (s % 3600) / 60)
    }
}
