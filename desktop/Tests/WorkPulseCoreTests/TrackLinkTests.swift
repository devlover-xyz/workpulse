import XCTest
@testable import WorkPulseCore

final class TrackLinkTests: XCTestCase {
    func testParsesProjectCardAndTitle() {
        let link = TrackLink(url: URL(string: "workpulse://start?project=p-1&card=c_2&title=Design%20login%20page")!)
        XCTAssertEqual(link?.projectId, "p-1")
        XCTAssertEqual(link?.cardId, "c_2")
        XCTAssertEqual(link?.cardTitle, "Design login page")
    }

    func testProjectOnlyLinkHasNoCard() {
        let link = TrackLink(url: URL(string: "workpulse://start?project=p1&title=ignored")!)
        XCTAssertEqual(link?.projectId, "p1")
        XCTAssertNil(link?.cardId)
        XCTAssertNil(link?.cardTitle)
    }

    func testRejectsOtherSchemesActionsAndBadIds() {
        XCTAssertNil(TrackLink(url: URL(string: "https://start?project=p1")!))
        XCTAssertNil(TrackLink(url: URL(string: "workpulse://stop?project=p1")!))
        XCTAssertNil(TrackLink(url: URL(string: "workpulse://start?card=c1")!))
        XCTAssertNil(TrackLink(url: URL(string: "workpulse://start?project=p1%2F..%2Fx")!))
        XCTAssertNil(TrackLink(url: URL(string: "workpulse://start?project=p1&card=bad%20id")!)?.cardId)
    }
}

final class MeetLinkTests: XCTestCase {
    func testParsesProjectRoom() {
        let link = MeetLink(url: URL(string: "workpulse://meet?project=p-1")!)
        XCTAssertEqual(link?.projectId, "p-1")
        XCTAssertNil(link?.room)
    }

    func testParsesNamedRoom() {
        let link = MeetLink(url: URL(string: "workpulse://meet?room=Daily%20Standup")!)
        XCTAssertEqual(link?.room, "Daily Standup")
        XCTAssertNil(link?.projectId)
    }

    func testBareMeetLinkOpensLobby() {
        let link = MeetLink(url: URL(string: "workpulse://meet")!)
        XCTAssertNotNil(link)
        XCTAssertNil(link?.projectId)
        XCTAssertNil(link?.room)
    }

    func testRejectsOtherHostsAndSchemes() {
        XCTAssertNil(MeetLink(url: URL(string: "workpulse://start?project=p1")!))
        XCTAssertNil(MeetLink(url: URL(string: "https://meet?room=x")!))
        // A path-traversal style project id is refused (room, which is free text, is not an id).
        XCTAssertNil(MeetLink(url: URL(string: "workpulse://meet?project=a%2F..%2Fb")!)?.projectId)
    }
}

@MainActor
final class TrackerCardTests: XCTestCase {
    func testTimeTrackedOnACardIsSyncedWithTheCardAndSurvivesIdleDiscard() async {
        let h = Harness()
        let first = h.tracker.start("p1", cardId: "c1", cardTitle: "Design login page")
        XCTAssertEqual(h.tracker.state.cardId, "c1")
        XCTAssertEqual(h.tracker.state.cardTitle, "Design login page")
        await h.run(30)
        await h.tracker.flush()
        XCTAssertEqual(h.api.entries[first]?.cardId, "c1")
        XCTAssertEqual(h.store.load()?.entry?.cardTitle, "Design login page")

        // Away past the idle limit, then discard: the new entry stays on the card.
        await h.run(400, idle: { Double($0 + 1) })
        h.tracker.resolveIdle(keep: false)
        XCTAssertEqual(h.tracker.state.cardId, "c1")
        XCTAssertNotEqual(h.tracker.state.entryId, first)

        // Picking another project in the app leaves the card.
        let other = h.tracker.switchProject("p2")
        XCTAssertNil(h.tracker.state.cardId)
        await h.tracker.flush()
        XCTAssertNil(h.api.entries[other]?.cardId)
        XCTAssertEqual(h.api.entries[first]?.running, false)
    }
}
