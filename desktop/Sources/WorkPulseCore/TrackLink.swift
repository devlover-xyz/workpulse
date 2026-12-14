import Foundation

/// A `workpulse://start?project=<id>&card=<id>&title=<card title>` link, opened by the web
/// dashboard's "Start tracking" button to start the desktop timer on a project or board card.
public struct TrackLink: Equatable, Sendable {
    public static let scheme = "workpulse"

    public let projectId: String
    public let cardId: String?
    public let cardTitle: String?

    public init?(url: URL) {
        guard url.scheme?.lowercased() == Self.scheme, url.host?.lowercased() == "start",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        func value(_ name: String, max: Int) -> String? {
            guard let v = items.first(where: { $0.name == name })?.value?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty else { return nil }
            return String(v.prefix(max))
        }
        // Ids are opaque tokens; refuse anything that does not look like one.
        func id(_ name: String) -> String? {
            guard let v = value(name, max: 64), v.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { return nil }
            return v
        }
        guard let project = id("project") else { return nil }
        projectId = project
        cardId = id("card")
        cardTitle = cardId == nil ? nil : value("title", max: 200)
    }
}

/// A `workpulse://meet?project=<id>` or `workpulse://meet?room=<name>` link, opened from the web
/// dashboard (or a shared link) to join a meeting in the native app. With neither parameter it
/// opens the meeting lobby.
public struct MeetLink: Equatable, Sendable {
    public static let scheme = "workpulse"

    public let projectId: String?
    public let room: String?

    public init?(url: URL) {
        guard url.scheme?.lowercased() == Self.scheme, url.host?.lowercased() == "meet" else { return nil }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String, max: Int) -> String? {
            guard let v = items.first(where: { $0.name == name })?.value?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty else { return nil }
            return String(v.prefix(max))
        }
        func id(_ name: String) -> String? {
            guard let v = value(name, max: 64), v.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { return nil }
            return v
        }
        projectId = id("project")
        room = value("room", max: 80)
    }
}
