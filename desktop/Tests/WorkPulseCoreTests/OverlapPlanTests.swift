import XCTest
@testable import WorkPulseCore

final class OverlapPlanTests: XCTestCase {
    private let day = ISO.parse("2026-12-15T00:00:00.000Z")!
    private func at(_ h: Double, _ m: Double = 0) -> Double { day + h * 3600 + m * 60 }
    private func conflict(_ id: String, _ s: Double, _ e: Double, _ source: String = "tracker") -> EntryConflict {
        let json = #"{"id":"\#(id)","start_at":"\#(ISO.string(s))","end_at":"\#(ISO.string(e))","source":"\#(source)","status":"approved"}"#
        return try! JSONDecoder().decode(EntryConflict.self, from: Data(json.utf8))
    }

    func testTrackedThenLaterManual() {
        // Tracked 10:00-11:40, manual 10:30-11:50.
        let plan = OverlapPlan(start: at(10, 30), end: at(11, 50), conflicts: [conflict("t", at(10), at(11, 40))])
        XCTAssertEqual(plan.changes.first?.result, .trimmed)
        XCTAssertEqual(plan.changes.first?.keep, [.init(start: at(10), end: at(10, 30))])
        XCTAssertEqual(plan.after.map(\.source), ["tracker", "new"])
        XCTAssertEqual(plan.from, at(10))
        XCTAssertEqual(plan.to, at(11, 50))
        XCTAssertEqual(plan.secondsBefore, 100 * 60)
        XCTAssertEqual(plan.secondsReplaced, 70 * 60)
        XCTAssertEqual(plan.secondsAfter, 110 * 60)
    }

    func testSplitAndRemoved() {
        let plan = OverlapPlan(start: at(11), end: at(12), conflicts: [
            conflict("a", at(10), at(13)),
            conflict("b", at(11, 15), at(11, 45), "manual"),
        ])
        XCTAssertEqual(plan.changes.map(\.result), [.split, .removed])
        XCTAssertEqual(plan.after.map(\.source), ["tracker", "new", "tracker"])
        XCTAssertEqual(plan.secondsAfter, 3 * 3600)
    }
}
