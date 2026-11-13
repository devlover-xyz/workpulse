import Foundation

/// The tracking engine. Platform-agnostic: the app injects the idle clock, screen capture and
/// active-window probe; tests inject fakes and a manual clock. All times are Unix seconds.
///
/// Time model
///  - `tick()` runs ~1×/s and credits the elapsed span to per-minute buckets as active
///    (input during the last second) or inactive.
///  - When OS idle time reaches the org's idle timeout (or the Mac slept), the timer freezes and
///    the user decides to keep or discard the idle period.
///  - Everything the server needs lives in an outbox keyed by idempotent ids, so offline work is
///    replayed safely and repeated updates coalesce.
@MainActor
public final class Tracker {
    public typealias WindowProbe = (@escaping @MainActor (WindowInfo?) -> Void) -> Void
    /// Captures the screen blurred at `blurLevel` ("none" = sharp) and returns a data URL.
    public typealias ScreenCapture = (_ blurLevel: String) async throws -> String?

    struct Entry { var id: String; var projectId: String?; var cardId: String? = nil; var cardTitle: String? = nil; var start: Double; var end: Double }
    struct Idle { var start: Double; var frozenAt: Double; var detectedAt: Double; var returnedAt: Double? }
    struct Bucket { var active = 0.0; var total = 0.0; var entryId = ""; var projectId: String?; var dirty = false }

    static let minute = 60.0
    static let hour = 3600.0
    static let day = 86400.0
    static let bucketRetention = 2 * 3600.0
    static let appRetention = 48 * 3600.0
    static let maxQueuedScreenshots = 100
    static let batch = 200

    // Injected dependencies
    let api: TrackerAPI
    let store: StateStore
    let clock: () -> Double
    let idleSeconds: () -> Double
    let captureScreen: ScreenCapture?
    let activeWindow: WindowProbe?
    let random: () -> Double
    let appSampleInterval: Double
    let queueEvery: Double
    let tzOffset: () -> Int

    // Callbacks
    public var onChange: (() -> Void)?
    public var onIdle: ((IdleInfo) -> Void)?
    public var onWarning: ((String) -> Void)?
    /// The session was rejected (401); the argument is the server's reason, shown on the login screen.
    public var onUnauthorized: ((String) -> Void)?

    public private(set) var settings = TrackerSettings()
    public private(set) var projects: [Project] = []
    public private(set) var online = true
    public private(set) var pendingShot: Task<Void, Never>?

    var entry: Entry?
    var idle: Idle?
    var buckets: [Double: Bucket] = [:]
    var outbox: Outbox
    var appTotals: [String: Double]
    var today: TodayTotal
    var month: TodayTotal
    var lastProjectId: String?
    var lastTick = 0.0
    var lastQueued = 0.0
    var lastAppSample = 0.0
    var appSamplePending = false
    var currentWindow: (app: String, domain: String)?
    var nextShotAt: Double?
    var shotWindowEnd = 0.0
    /// End of the window the last screenshot was taken in; that window never gets a second one.
    var lastShotWindowEnd = 0.0
    private var flushTask: Task<Void, Never>?

    public init(
        api: TrackerAPI,
        store: StateStore,
        clock: @escaping () -> Double = { Date().timeIntervalSince1970 },
        idleSeconds: @escaping () -> Double = { 0 },
        captureScreen: ScreenCapture? = nil,
        activeWindow: WindowProbe? = nil,
        random: @escaping () -> Double = { Double.random(in: 0..<1) },
        appSampleInterval: Double = 5,
        queueEvery: Double = 60,
        tzOffset: @escaping () -> Int = { -TimeZone.current.secondsFromGMT() / 60 }
    ) {
        self.api = api
        self.store = store
        self.clock = clock
        self.idleSeconds = idleSeconds
        self.captureScreen = captureScreen
        self.activeWindow = activeWindow
        self.random = random
        self.appSampleInterval = appSampleInterval
        self.queueEvery = queueEvery
        self.tzOffset = tzOffset
        let saved = store.load() ?? PersistedState()
        outbox = saved.outbox
        appTotals = saved.appTotals
        today = saved.today
        month = saved.month ?? TodayTotal(date: nil, seconds: 0)
        lastProjectId = saved.lastProjectId
        if let e = saved.entry { recover(e) }
    }

    // MARK: Configuration

    public func configure(settings: TrackerSettings? = nil, projects: [Project]? = nil) {
        if let settings { self.settings = settings }
        if let projects { self.projects = projects }
        onChange?()
    }

    // MARK: Timer control

    public var isRunning: Bool { entry != nil }
    public var isIdle: Bool { idle != nil }

    @discardableResult
    public func start(_ projectId: String?, cardId: String? = nil, cardTitle: String? = nil) -> String {
        if entry != nil { stop() }
        let now = clock()
        let e = Entry(id: UUID().uuidString.lowercased(), projectId: projectId, cardId: cardId, cardTitle: cardTitle, start: now, end: now)
        entry = e
        lastTick = now
        lastQueued = now
        lastProjectId = projectId
        lastAppSample = 0
        maybeSampleApp(now)
        scheduleScreenshot(from: now)
        queueEntry(running: true)
        persist()
        onChange?()
        return e.id
    }

    public func stop() {
        guard entry != nil else { return }
        if let i = idle {
            // Stopping from the idle prompt means the idle period is not work time.
            entry!.end = max(entry!.start, i.start)
            dropSeconds(after: i.start)
            idle = nil
        } else {
            advance(to: clock(), stopping: true)
        }
        finishEntry()
    }

    @discardableResult
    public func switchProject(_ projectId: String?, cardId: String? = nil, cardTitle: String? = nil) -> String {
        guard entry != nil else { return start(projectId, cardId: cardId, cardTitle: cardTitle) }
        if idle != nil { resolveIdle(keep: false) }
        stop()
        return start(projectId, cardId: cardId, cardTitle: cardTitle)
    }

    /// keep = count the idle period as (inactive) work time; otherwise discard it and start fresh.
    public func resolveIdle(keep: Bool) {
        guard let i = idle, entry != nil else { return }
        let now = clock()
        if keep {
            addSpan(from: i.frozenAt, to: now, active: false)
            idle = nil
            lastTick = now
            entry!.end = now
            flushBuckets()
            queueEntry(running: true)
            scheduleScreenshot(from: now)
            persist()
            onChange?()
        } else {
            let (projectId, cardId, cardTitle) = (entry!.projectId, entry!.cardId, entry!.cardTitle)
            entry!.end = max(entry!.start, i.start)
            dropSeconds(after: i.start)
            idle = nil
            finishEntry()
            start(projectId, cardId: cardId, cardTitle: cardTitle)
        }
    }

    public func tick() {
        guard entry != nil else { return }
        let now = clock()
        if idle != nil {
            if idle!.returnedAt == nil && idleSeconds() < 1 {
                idle!.returnedAt = now
                onChange?()
            }
            return
        }
        advance(to: now, stopping: false)
    }

    // MARK: Time internals

    func advance(to now: Double, stopping: Bool) {
        let timeout = settings.idleTimeoutMin * Self.minute
        let gap = now - lastTick
        guard gap > 0 else { return }
        // Mac slept / user away: freeze the timer (when stopping, simply end at the last tick).
        if gap >= timeout {
            if !stopping { enterIdle(start: lastTick, now: now) }
            return
        }
        let idleSec = idleSeconds()
        if idleSec >= timeout {
            if !stopping { enterIdle(start: max(entry!.start, now - idleSec), now: now) }
            return
        }
        addSpan(from: lastTick, to: now, active: idleSec < 1)
        lastTick = now
        entry!.end = now
        if stopping { return }
        maybeSampleApp(now)
        maybeScreenshot(now)
        if now - lastQueued >= queueEvery {
            lastQueued = now
            flushBuckets()
            queueEntry(running: true)
            persist()
        }
    }

    func enterIdle(start: Double, now: Double) {
        closeAppSample(until: min(start, lastTick))
        idle = Idle(start: start, frozenAt: lastTick, detectedAt: now, returnedAt: nil)
        flushBuckets()
        queueEntry(running: true)
        persist()
        if let info = idleInfo() { onIdle?(info) }
        onChange?()
    }

    func idleInfo() -> IdleInfo? {
        guard let i = idle else { return nil }
        let mins = Int((((i.returnedAt ?? clock()) - i.start) / Self.minute).rounded())
        return IdleInfo(since: Date(timeIntervalSince1970: i.start), minutes: max(1, mins), returned: i.returnedAt != nil)
    }

    func addSpan(from: Double, to: Double, active: Bool) {
        guard let e = entry else { return }
        var cur = from
        while cur < to {
            let m = (cur / Self.minute).rounded(.down) * Self.minute
            let segEnd = min(to, m + Self.minute)
            var b = buckets[m] ?? Bucket()
            b.total += segEnd - cur
            if active { b.active += segEnd - cur }
            b.entryId = e.id
            b.projectId = e.projectId
            b.dirty = true
            buckets[m] = b
            cur = segEnd
        }
    }

    /// Removes inactive seconds recorded after `t` (they belong to a discarded idle period).
    func dropSeconds(after t: Double) {
        let until = idle?.frozenAt ?? lastTick
        for (m, var b) in buckets {
            if m >= t {
                buckets[m] = nil
                outbox.activity[ISO.string(m)] = nil
            } else if m + Self.minute > t {
                let overlap = max(0, min(m + Self.minute, until) - t)
                b.total = max(0, b.total - overlap)
                b.active = min(b.active, b.total)
                b.dirty = true
                buckets[m] = b
            }
        }
    }

    func finishEntry() {
        guard let e = entry else { return }
        closeAppSample(until: e.end)
        flushBuckets()
        queueEntry(running: false)
        let now = clock()
        ensureToday(now)
        today.seconds += max(0, e.end - max(e.start, localMidnight(now)))
        ensureMonth(now)
        month.seconds += max(0, e.end - max(e.start, localMonthStart(now)))
        entry = nil
        idle = nil
        nextShotAt = nil
        persist()
        onChange?()
    }

    func recover(_ saved: SavedEntry) {
        // The app quit or crashed while tracking: close the entry at its last saved end.
        outbox.entries[saved.id] = EntryBody(projectId: saved.projectId, cardId: saved.cardId, startAt: ISO.string(saved.start), endAt: ISO.string(saved.end), running: false)
        persist()
    }

    func queueEntry(running: Bool) {
        guard let e = entry else { return }
        outbox.entries[e.id] = EntryBody(projectId: e.projectId, cardId: e.cardId, startAt: ISO.string(e.start), endAt: ISO.string(e.end), running: running)
    }

    func flushBuckets() {
        let cutoff = clock() - Self.bucketRetention
        for (m, var b) in buckets {
            if b.dirty && b.total > 0 {
                let total = min(60, Int(b.total.rounded()))
                outbox.activity[ISO.string(m)] = ActivitySample(
                    minuteAt: ISO.string(m), entryId: b.entryId, projectId: b.projectId,
                    totalSeconds: total, activeSeconds: min(total, Int(b.active.rounded()))
                )
                b.dirty = false
                buckets[m] = b
            }
            if m < cutoff { buckets[m] = nil }
        }
    }

    func activityPct(from: Double, to: Double) -> Int? {
        var active = 0.0, total = 0.0
        for (m, b) in buckets where m + Self.minute > from && m < to {
            active += b.active
            total += b.total
        }
        return total > 0 ? Int((100 * active / total).rounded()) : nil
    }

    func localMidnight(_ now: Double) -> Double {
        let tz = Double(tzOffset()) * Self.minute
        let local = now - tz
        return (local / Self.day).rounded(.down) * Self.day + tz
    }

    func ensureToday(_ now: Double) {
        let date = String(ISO.string(now - Double(tzOffset()) * Self.minute).prefix(10))
        if today.date != date { today = TodayTotal(date: date, seconds: 0) }
    }

    func localMonthStart(_ now: Double) -> Double {
        let tz = Double(tzOffset()) * Self.minute
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let local = Date(timeIntervalSince1970: now - tz)
        let start = cal.date(from: cal.dateComponents([.year, .month], from: local))!
        return start.timeIntervalSince1970 + tz
    }

    func ensureMonth(_ now: Double) {
        let key = String(ISO.string(now - Double(tzOffset()) * Self.minute).prefix(7))
        if month.date != key { month = TodayTotal(date: key, seconds: 0) }
    }

    public func monthSeconds() -> Int {
        let now = clock()
        ensureMonth(now)
        var secs = month.seconds
        if let e = entry { secs += max(0, e.end - max(e.start, localMonthStart(now))) }
        return Int(secs.rounded(.down))
    }

    public func todaySeconds() -> Int {
        let now = clock()
        ensureToday(now)
        var secs = today.seconds
        if let e = entry { secs += max(0, e.end - max(e.start, localMidnight(now))) }
        return Int(secs.rounded(.down))
    }

    // MARK: Apps & websites

    func maybeSampleApp(_ now: Double) {
        guard settings.trackApps, let probe = activeWindow, !appSamplePending else { return }
        if lastAppSample > 0 && now - lastAppSample < appSampleInterval { return }
        closeAppSample(until: now)
        lastAppSample = now
        appSamplePending = true
        let trackUrls = settings.trackUrls
        probe { [weak self] w in
            guard let self else { return }
            self.appSamplePending = false
            // Ignore a late answer that arrives after tracking stopped / went idle.
            guard self.lastAppSample == now else { return }
            if let w, !w.app.isEmpty {
                self.currentWindow = (String(w.app.prefix(200)), trackUrls ? domainOf(w.url) : "")
            } else {
                self.currentWindow = nil
            }
        }
    }

    /// Credits the window seen at the last sample with the time elapsed since then.
    func closeAppSample(until: Double) {
        if let w = currentWindow, lastAppSample > 0, until > lastAppSample {
            let elapsed = min(until - lastAppSample, appSampleInterval * 3)
            let hour = ISO.string((lastAppSample / Self.hour).rounded(.down) * Self.hour)
            let key = "\(hour)|\(w.app)|\(w.domain)"
            let total = min(3600, (appTotals[key] ?? 0) + elapsed)
            appTotals[key] = total
            outbox.apps[key] = AppUsage(hourAt: hour, app: w.app, domain: w.domain, seconds: Int(total.rounded()))
        }
        lastAppSample = 0
        currentWindow = nil
        let cutoff = clock() - Self.appRetention
        appTotals = appTotals.filter { key, _ in
            (ISO.parse(String(key.split(separator: "|").first ?? "")) ?? 0) >= cutoff
        }
    }

    // MARK: Screenshots

    /// One screenshot at a random moment in each clock-aligned window (e.g. 18:10–18:20), so every
    /// 10-minute slot on the dashboard timeline gets exactly one. Windows that started before the
    /// timer did are shortened to the part that is left. A window that already has its screenshot
    /// (the timer was restarted or the project switched after it) is skipped.
    func scheduleScreenshot(from t: Double) {
        let interval = settings.screenshotIntervalMin * Self.minute
        var from = t
        shotWindowEnd = ((from / interval).rounded(.down) + 1) * interval
        if shotWindowEnd == lastShotWindowEnd {
            from = shotWindowEnd
            shotWindowEnd += interval
        }
        nextShotAt = from + (random() * (shotWindowEnd - from)).rounded(.down)
    }

    func maybeScreenshot(_ now: Double) {
        guard settings.screenshotsEnabled, let capture = captureScreen, let at = nextShotAt, pendingShot == nil, now >= at,
              let e = entry else { return }
        let interval = settings.screenshotIntervalMin * Self.minute
        let level = settings.screenshotBlur
        let blur = level != "none"
        let pct = activityPct(from: now - interval, to: now)
        let app = currentWindow?.app
        // The shot belongs to the window `now` is in (a late shot can land past the planned one).
        lastShotWindowEnd = ((now / interval).rounded(.down) + 1) * interval
        scheduleScreenshot(from: now)
        pendingShot = Task { [weak self] in
            do {
                if let image = try await capture(level), let self {
                    self.outbox.screenshots.append(ScreenshotUpload(
                        id: UUID().uuidString.lowercased(), entryId: e.id, takenAt: ISO.string(now),
                        image: image, blurred: blur, app: app, activityPct: pct
                    ))
                    if self.outbox.screenshots.count > Self.maxQueuedScreenshots { self.outbox.screenshots.removeFirst() }
                    self.persist()
                }
            } catch {
                self?.onWarning?("Screenshot failed: \(error.localizedDescription)")
            }
            self?.pendingShot = nil
        }
    }

    // MARK: Sync

    public var queuedCount: Int { outbox.count }

    public func setOnline(_ value: Bool) {
        if online != value {
            online = value
            onChange?()
        }
    }

    /// Permanent (4xx) errors drop the item so it can never block the queue.
    private func send(_ op: () async throws -> Void) async throws {
        do {
            try await op()
        } catch let err as APIError where err.status != 0 && err.status != 401 && !err.retryable {
            onWarning?("Server rejected data: \(err.message)")
        }
    }

    public func flush() async {
        if let running = flushTask {
            await running.value
            return
        }
        if entry != nil && idle == nil {
            flushBuckets()
            queueEntry(running: true)
        }
        let task = Task { await self.performFlush() }
        flushTask = task
        await task.value
        flushTask = nil
    }

    private func performFlush() async {
        do {
            for (id, body) in outbox.entries {
                try await send { try await api.putEntry(id, body) }
                if outbox.entries[id] == body { outbox.entries[id] = nil }
            }
            while !outbox.activity.isEmpty {
                let batch = Array(outbox.activity.sorted { $0.key < $1.key }.prefix(Self.batch))
                try await send { try await api.postActivity(batch.map(\.value)) }
                for (k, v) in batch where outbox.activity[k] == v { outbox.activity[k] = nil }
                if batch.allSatisfy({ outbox.activity[$0.key] != nil }) { break }
            }
            while !outbox.apps.isEmpty {
                let batch = Array(outbox.apps.sorted { $0.key < $1.key }.prefix(Self.batch))
                try await send { try await api.postApps(batch.map(\.value)) }
                for (k, v) in batch where outbox.apps[k] == v { outbox.apps[k] = nil }
                if batch.allSatisfy({ outbox.apps[$0.key] != nil }) { break }
            }
            while let shot = outbox.screenshots.first {
                try await send { try await api.postScreenshot(shot) }
                if outbox.screenshots.first?.id == shot.id { outbox.screenshots.removeFirst() }
            }
            setOnline(true)
        } catch let err as APIError where err.status == 401 {
            onUnauthorized?(err.message)
        } catch {
            setOnline(false)
        }
        persist()
        onChange?()
    }

    public func heartbeat() async {
        do {
            let current = (entry != nil && idle == nil) ? entry?.id : nil
            if let s = try await api.heartbeat(current) { configure(settings: s) }
            setOnline(true)
        } catch let err as APIError where err.status == 401 {
            onUnauthorized?(err.message)
        } catch {
            setOnline(false)
        }
    }

    /// Syncs today's and this month's totals with the server (includes approved manual time and
    /// work tracked on other computers). Local totals never go down, so unsynced work still counts.
    public func loadTotalsFromServer() async {
        let now = clock()
        let tz = tzOffset()
        let dayStart = localMidnight(now)
        let monthStart = localMonthStart(now)
        guard let day = try? await api.todaySeconds(from: ISO.string(dayStart), to: ISO.string(dayStart + Self.day), tz: tz),
              let mon = try? await api.todaySeconds(from: ISO.string(monthStart), to: ISO.string(dayStart + Self.day), tz: tz)
        else { return }
        ensureToday(now)
        ensureMonth(now)
        // The server's totals include the running entry; the local running part is added back in
        // todaySeconds()/monthSeconds(), so subtract it here.
        let running = { (from: Double) in self.entry.map { max(0, $0.end - max($0.start, from)) } ?? 0 }
        today.seconds = max(today.seconds, day - running(dayStart))
        month.seconds = max(month.seconds, mon - running(monthStart))
        persist()
        onChange?()
    }

    @available(*, deprecated, renamed: "loadTotalsFromServer")
    public func loadTodayFromServer() async { await loadTotalsFromServer() }

    public func shutdown(timeout: Double = 5) async {
        stop()
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.flush() }
            group.addTask { try? await Task.sleep(nanoseconds: UInt64(timeout * 1e9)) }
            await group.next()
            group.cancelAll()
        }
    }

    // MARK: State

    func persist() {
        var s = PersistedState()
        s.outbox = outbox
        s.appTotals = appTotals
        s.today = today
        s.month = month
        s.lastProjectId = lastProjectId
        s.entry = entry.map { SavedEntry(id: $0.id, projectId: $0.projectId, cardId: $0.cardId, cardTitle: $0.cardTitle, start: $0.start, end: $0.end) }
        store.save(s)
    }

    public var state: TrackerState {
        let now = clock()
        var s = TrackerState()
        s.running = entry != nil
        s.entryId = entry?.id
        s.projectId = entry?.projectId
        s.cardId = entry?.cardId
        s.cardTitle = entry?.cardTitle
        s.elapsedSeconds = entry.map { Int(($0.end - $0.start).rounded(.down)) } ?? 0
        s.idle = idleInfo()
        s.todaySeconds = todaySeconds()
        s.monthSeconds = monthSeconds()
        s.activityPct = activityPct(from: now - 10 * Self.minute, to: now)
        s.online = online
        s.queued = queuedCount
        s.lastProjectId = lastProjectId
        return s
    }
}
