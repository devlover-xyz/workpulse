import XCTest
@testable import WorkPulseCore

final class FakeAPI: TrackerAPI, @unchecked Sendable {
    var offline = false
    var entries: [String: EntryBody] = [:]
    var activity: [String: ActivitySample] = [:]
    var apps: [String: Int] = [:]
    var screenshots: [ScreenshotUpload] = []
    var heartbeats: [String?] = []
    var screenshotError: APIError?
    var entryError: APIError?

    func guardOnline() throws { if offline { throw APIError(status: 0, message: "offline") } }
    func putEntry(_ id: String, _ body: EntryBody) async throws {
        try guardOnline()
        if let e = entryError { throw e }
        entries[id] = body
    }
    func postActivity(_ samples: [ActivitySample]) async throws { try guardOnline(); for s in samples { activity[s.minuteAt] = s } }
    func postApps(_ usage: [AppUsage]) async throws { try guardOnline(); for u in usage { apps["\(u.app)|\(u.domain)"] = u.seconds } }
    func postScreenshot(_ shot: ScreenshotUpload) async throws {
        try guardOnline()
        if let e = screenshotError { throw e }
        screenshots.append(shot)
    }
    func heartbeat(_ id: String?) async throws -> TrackerSettings? {
        try guardOnline()
        heartbeats.append(id)
        var s = TrackerSettings(); s.idleTimeoutMin = 5
        return s
    }
    var serverTotals: [String: Double] = [:] // keyed by "from"
    func todaySeconds(from: String, to: String, tz: Int) async throws -> Double { serverTotals[from] ?? 0 }
}

let T0 = ISO.parse("2026-11-10T02:00:00.000Z")!

@MainActor
final class Harness {
    var now = T0
    var idle = 0.0
    var window: WindowInfo? = WindowInfo(app: "Code")
    let api: FakeAPI
    let store: MemoryStore
    var tracker: Tracker!

    init(api: FakeAPI = FakeAPI(), store: MemoryStore = MemoryStore(), settings: (inout TrackerSettings) -> Void = { _ in }) {
        self.api = api
        self.store = store
        tracker = Tracker(
            api: api, store: store,
            clock: { [unowned self] in self.now },
            idleSeconds: { [unowned self] in self.idle },
            captureScreen: { level in "data:image/png;base64,\(level == "none" ? "U0hBUlA=" : "QkxVUg==")" },
            activeWindow: { [unowned self] done in done(self.window) },
            random: { 0.5 },
            tzOffset: { 0 }
        )
        var s = TrackerSettings()
        s.idleTimeoutMin = 5
        s.screenshotIntervalMin = 10
        settings(&s)
        tracker.configure(settings: s)
    }

    /// Advances the fake clock second by second, calling tick() like the real 1 Hz timer.
    func run(_ seconds: Int, idle idleFn: ((Int) -> Double)? = nil, awaitShots: Bool = false) async {
        for i in 0..<seconds {
            now += 1
            if let idleFn { idle = idleFn(i) }
            tracker.tick()
            if awaitShots, let shot = tracker.pendingShot { await shot.value }
        }
    }
}

func sum(_ a: [String: ActivitySample], _ key: KeyPath<ActivitySample, Int>) -> Int { a.values.reduce(0) { $0 + $1[keyPath: key] } }

@MainActor
final class TrackerTests: XCTestCase {
    func testTracksActiveTimeIntoMinuteBucketsAndSyncs() async {
        let h = Harness()
        let id = h.tracker.start("proj-1")
        await h.run(120)
        await h.run(60, idle: { Double($0 + 1) }) // reading: idle grows but stays under the timeout
        h.tracker.stop()
        await h.tracker.flush()
        XCTAssertEqual(h.api.entries[id]?.startAt, "2026-11-10T02:00:00.000Z")
        XCTAssertEqual(h.api.entries[id]?.endAt, "2026-11-10T02:03:00.000Z")
        XCTAssertEqual(h.api.entries[id]?.running, false)
        XCTAssertEqual(h.api.entries[id]?.projectId, "proj-1")
        XCTAssertEqual(h.api.activity.count, 3)
        XCTAssertEqual(sum(h.api.activity, \.totalSeconds), 180)
        XCTAssertEqual(sum(h.api.activity, \.activeSeconds), 120)
        XCTAssertEqual(h.tracker.todaySeconds(), 180)
        XCTAssertEqual(h.tracker.queuedCount, 0)
    }

    func testIdleFreezesTimerAndDiscardRestarts() async {
        let h = Harness()
        let first = h.tracker.start("p")
        await h.run(60)
        var idleEvents: [IdleInfo] = []
        h.tracker.onIdle = { idleEvents.append($0) }
        await h.run(300, idle: { Double($0 + 1) })
        XCTAssertTrue(h.tracker.isIdle)
        XCTAssertEqual(idleEvents.first?.since, Date(timeIntervalSince1970: T0 + 60))
        await h.run(120, idle: { Double(301 + $0) }) // still away, frozen
        XCTAssertEqual(h.tracker.state.elapsedSeconds, 359)
        h.idle = 0
        await h.run(1)
        XCTAssertEqual(h.tracker.state.idle?.returned, true)
        XCTAssertEqual(h.tracker.state.idle?.minutes, 7)

        h.tracker.resolveIdle(keep: false)
        XCTAssertNotEqual(h.tracker.state.entryId, first)
        XCTAssertEqual(h.tracker.state.projectId, "p")
        await h.run(30)
        h.tracker.stop()
        await h.tracker.flush()
        XCTAssertEqual(h.api.entries[first]?.endAt, "2026-11-10T02:01:00.000Z")
        XCTAssertEqual(h.api.activity.values.filter { $0.entryId == first }.reduce(0) { $0 + $1.totalSeconds }, 60)
        XCTAssertEqual(h.tracker.todaySeconds(), 90)
    }

    func testKeepingIdleCountsItAsInactiveWork() async {
        let h = Harness()
        let id = h.tracker.start(nil)
        await h.run(60)
        await h.run(300, idle: { Double($0 + 1) })
        h.idle = 0
        await h.run(1)
        h.tracker.resolveIdle(keep: true)
        await h.run(60)
        h.tracker.stop()
        await h.tracker.flush()
        let e = h.api.entries[id]!
        let secs = Int(ISO.parse(e.endAt)! - ISO.parse(e.startAt)!)
        XCTAssertEqual(secs, 60 + 300 + 1 + 60)
        XCTAssertEqual(sum(h.api.activity, \.totalSeconds), secs)
        XCTAssertEqual(sum(h.api.activity, \.activeSeconds), 120)
    }

    func testSleepLongerThanTimeoutIsIdle() async {
        let h = Harness()
        h.tracker.start(nil)
        await h.run(10)
        h.now += 30 * 60
        h.tracker.tick()
        XCTAssertTrue(h.tracker.isIdle)
        h.tracker.stop() // stopping from the prompt discards the idle time
        XCTAssertEqual(h.tracker.todaySeconds(), 10)
    }

    func testOfflineQueueIsPersistedAndReplayed() async {
        let h = Harness()
        h.api.offline = true
        let id = h.tracker.start("p")
        await h.run(150)
        await h.tracker.flush()
        XCTAssertFalse(h.tracker.online)
        XCTAssertGreaterThan(h.tracker.queuedCount, 0)
        XCTAssertNotNil(h.store.state?.outbox.entries[id], "outbox persisted")
        h.tracker.stop()
        h.api.offline = false
        await h.tracker.flush()
        XCTAssertTrue(h.tracker.online)
        XCTAssertEqual(h.tracker.queuedCount, 0)
        XCTAssertEqual(h.api.entries[id]?.running, false)
        XCTAssertEqual(sum(h.api.activity, \.totalSeconds), 150)
    }

    func testPermanentErrorsDropItemInsteadOfBlocking() async {
        let api = FakeAPI()
        api.screenshotError = APIError(status: 403, message: "Screenshots are disabled")
        let h = Harness(api: api)
        var warnings: [String] = []
        h.tracker.onWarning = { warnings.append($0) }
        h.tracker.start(nil)
        await h.run(601, awaitShots: true)
        h.tracker.stop()
        await h.tracker.flush()
        XCTAssertEqual(h.tracker.queuedCount, 0)
        XCTAssertTrue(warnings.joined().contains("Screenshots are disabled"))
    }

    func testOneBlurredScreenshotPerIntervalAtRandomMoment() async {
        let h = Harness()
        h.tracker.start(nil)
        await h.run(25 * 60, awaitShots: true)
        h.tracker.stop()
        await h.tracker.flush()
        XCTAssertEqual(h.api.screenshots.map(\.takenAt), [
            "2026-11-10T02:05:00.000Z", "2026-11-10T02:15:00.000Z", "2026-11-10T02:25:00.000Z",
        ])
        XCTAssertTrue(h.api.screenshots.allSatisfy { $0.blurred && $0.image.contains("QkxVUg==") })
        XCTAssertEqual(h.api.screenshots.first?.activityPct, 100)
        XCTAssertEqual(h.api.screenshots.first?.app, "Code")
    }

    func testScreenshotWindowsFollowTheDashboardsTenMinuteSlots() async {
        // Timer started mid-slot (02:03): the first shot falls in the rest of 02:00–02:10, then one per slot.
        let h = Harness()
        h.now = T0 + 3 * 60
        h.tracker.start(nil)
        await h.run(37 * 60, awaitShots: true)
        h.tracker.stop()
        await h.tracker.flush()
        XCTAssertEqual(h.api.screenshots.map(\.takenAt), [
            "2026-11-10T02:06:30.000Z", "2026-11-10T02:15:00.000Z", "2026-11-10T02:25:00.000Z", "2026-11-10T02:35:00.000Z",
        ])
    }

    func testSwitchingProjectDoesNotAddASecondScreenshotToTheSameSlot() async {
        let h = Harness()
        h.tracker.start("a")
        await h.run(7 * 60, awaitShots: true) // shot at 02:05
        h.tracker.switchProject("b") // 02:07, same slot
        await h.run(10 * 60, awaitShots: true) // next slot: shot at 02:15
        h.tracker.stop()
        h.tracker.start("a") // 02:17, same slot again
        await h.run(10 * 60, awaitShots: true) // shot at 02:25
        h.tracker.stop()
        await h.tracker.flush()
        XCTAssertEqual(h.api.screenshots.map(\.takenAt), [
            "2026-11-10T02:05:00.000Z", "2026-11-10T02:15:00.000Z", "2026-11-10T02:25:00.000Z",
        ])
    }

    func testRespectsDisabledAndUnblurredScreenshots() async {
        let off = Harness(settings: { $0.screenshotsEnabled = false })
        off.tracker.start(nil)
        await off.run(1200, awaitShots: true)
        XCTAssertEqual(off.tracker.outbox.screenshots.count, 0)

        let sharp = Harness(settings: { $0.screenshotBlur = "none"; $0.screenshotIntervalMin = 1 })
        sharp.tracker.start(nil)
        await sharp.run(31, awaitShots: true)
        XCTAssertEqual(sharp.tracker.outbox.screenshots.first?.blurred, false)
    }

    func testRecordsAppAndWebsiteUsage() async {
        let h = Harness()
        h.tracker.start(nil)
        await h.run(60)
        h.window = WindowInfo(app: "Google Chrome", url: "https://www.github.com/acme/repo")
        await h.run(30)
        h.window = WindowInfo(app: "Slack")
        await h.run(10)
        h.tracker.stop()
        await h.tracker.flush()
        // Sampled every 5 s, so totals are accurate to one sample.
        let code = h.api.apps["Code|"] ?? 0, chrome = h.api.apps["Google Chrome|github.com"] ?? 0, slack = h.api.apps["Slack|"] ?? 0
        XCTAssertLessThanOrEqual(abs(code - 60), 5)
        XCTAssertLessThanOrEqual(abs(chrome - 30), 5)
        XCTAssertLessThanOrEqual(abs(slack - 10), 5)
        XCTAssertEqual(code + chrome + slack, 100)
    }

    func testRecoversTimerAfterCrash() async {
        let store = MemoryStore()
        let first = Harness(store: store)
        let id = first.tracker.start("p")
        await first.run(90) // persisted at the 60 s mark, then the app dies
        let second = Harness(api: first.api, store: store)
        XCTAssertFalse(second.tracker.isRunning)
        await second.tracker.flush()
        XCTAssertEqual(first.api.entries[id]?.running, false)
        XCTAssertEqual(first.api.entries[id]?.endAt, "2026-11-10T02:01:00.000Z")
    }

    func testHeartbeatReportsRunningEntryAndRefreshesSettings() async {
        let h = Harness(settings: { $0.idleTimeoutMin = 9 })
        let id = h.tracker.start(nil)
        await h.tracker.heartbeat()
        XCTAssertEqual(h.api.heartbeats, [id])
        XCTAssertEqual(h.tracker.settings.idleTimeoutMin, 5)
    }

    func testUnauthorizedIsReported() async {
        let api = FakeAPI()
        api.entryError = APIError(status: 401, message: "expired")
        let h = Harness(api: api)
        var unauthorized = false
        h.tracker.onUnauthorized = { _ in unauthorized = true }
        h.tracker.start(nil)
        await h.tracker.flush()
        XCTAssertTrue(unauthorized)
        XCTAssertGreaterThan(h.tracker.queuedCount, 0, "data is kept for the next sign-in")
    }

    func testMonthTotalCombinesServerAndLocalWork() async {
        let h = Harness()
        // Server already has 10 h this month (e.g. earlier days + approved manual time) and 1 h today.
        h.api.serverTotals["2026-11-01T00:00:00.000Z"] = 36000
        h.api.serverTotals["2026-11-10T00:00:00.000Z"] = 3600
        await h.tracker.loadTotalsFromServer()
        XCTAssertEqual(h.tracker.monthSeconds(), 36000)
        XCTAssertEqual(h.tracker.todaySeconds(), 3600)
        h.tracker.start(nil)
        await h.run(120)
        XCTAssertEqual(h.tracker.state.monthSeconds, 36120)
        h.tracker.stop()
        XCTAssertEqual(h.tracker.monthSeconds(), 36120)
        XCTAssertEqual(h.tracker.todaySeconds(), 3720)
        // A new month starts from zero.
        h.now = ISO.parse("2026-12-01T00:00:05.000Z")!
        XCTAssertEqual(h.tracker.monthSeconds(), 0)
    }

    func testOldStateFilesWithoutMonthStillLoad() throws {
        let json = #"{"outbox":{"entries":{},"activity":{},"apps":{},"screenshots":[]},"appTotals":{},"today":{"seconds":5}}"#
        let state = try JSONDecoder().decode(PersistedState.self, from: json.data(using: .utf8)!)
        XCTAssertNil(state.month)
        XCTAssertEqual(state.today.seconds, 5)
    }

    func testDomainOf() {
        XCTAssertEqual(domainOf("https://www.Example.com/a?b"), "example.com")
        XCTAssertEqual(domainOf("not a url"), "")
        XCTAssertEqual(domainOf(nil), "")
    }

    func testSettingsDecodeIgnoresUnknownAndMissingKeys() throws {
        let s = try JSONDecoder().decode(TrackerSettings.self, from: #"{"idleTimeoutMin":3,"currency":"IDR"}"#.data(using: .utf8)!)
        XCTAssertEqual(s.idleTimeoutMin, 3)
        XCTAssertTrue(s.blurScreenshots)
        XCTAssertEqual(s.screenshotBlur, "medium")
        let legacy = try JSONDecoder().decode(TrackerSettings.self, from: #"{"blurScreenshots":false}"#.data(using: .utf8)!)
        XCTAssertEqual(legacy.screenshotBlur, "none")
        let light = try JSONDecoder().decode(TrackerSettings.self, from: #"{"screenshotBlur":"light"}"#.data(using: .utf8)!)
        XCTAssertEqual(light.screenshotBlur, "light")
    }
}
