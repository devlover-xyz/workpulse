import XCTest
@testable import WorkPulseCore

final class WorkReminderTests: XCTestCase {
    /// Ticks one second at a time from `from` to `to` and collects the reminders.
    private func run(_ r: inout WorkReminder, from: Int, to: Int, running: Bool = true) -> [Int] {
        var fired: [Int] = []
        for s in from...to { if let at = r.update(todaySeconds: s, running: running) { fired.append(at) } }
        return fired
    }

    func testFiresOnEachHourWhileTracking() {
        var r = WorkReminder(intervalMinutes: 60)
        XCTAssertEqual(run(&r, from: 0, to: 3 * 3600 + 5), [3600, 7200, 10800])
    }

    func testIntervalIsConfigurable() {
        var r = WorkReminder(intervalMinutes: 30)
        XCTAssertEqual(run(&r, from: 0, to: 3600), [1800, 3600])
        r.intervalMinutes = 0
        XCTAssertEqual(run(&r, from: 3601, to: 7300), [])
    }

    func testFirstValueAfterLaunchDoesNotFire() {
        var r = WorkReminder(intervalMinutes: 60)
        XCTAssertNil(r.update(todaySeconds: 3 * 3600 + 20, running: true))
        XCTAssertEqual(run(&r, from: 3 * 3600 + 21, to: 4 * 3600), [4 * 3600])
    }

    func testJumpFromServerTotalsOnlyMovesTheBaseline() {
        var r = WorkReminder(intervalMinutes: 60)
        _ = run(&r, from: 3000, to: 3100)
        XCTAssertNil(r.update(todaySeconds: 3100 + 1800, running: true)) // manual time added
        XCTAssertEqual(run(&r, from: 4901, to: 7200), [7200])
    }

    func testStoppedTimerNeverFires() {
        var r = WorkReminder(intervalMinutes: 60)
        XCTAssertEqual(run(&r, from: 3590, to: 3610, running: false), [])
    }

    func testNewDayStartsOver() {
        var r = WorkReminder(intervalMinutes: 60)
        _ = run(&r, from: 5 * 3600, to: 5 * 3600 + 10)
        XCTAssertNil(r.update(todaySeconds: 0, running: true))
        XCTAssertEqual(run(&r, from: 1, to: 3600), [3600])
    }

    func testDescribe() {
        XCTAssertEqual(WorkReminder.describe(3600), "1 hour")
        XCTAssertEqual(WorkReminder.describe(7200), "2 hours")
        XCTAssertEqual(WorkReminder.describe(5400), "1 hour 30 minutes")
        XCTAssertEqual(WorkReminder.describe(1800), "30 minutes")
    }
}
