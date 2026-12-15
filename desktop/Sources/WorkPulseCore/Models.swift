import Foundation

// MARK: - Server models

public struct TrackerSettings: Codable, Equatable, Sendable {
    public var screenshotsEnabled: Bool = true
    public var screenshotIntervalMin: Double = 10
    public var blurScreenshots: Bool = true
    /// "none" | "light" | "medium" | "strong"
    public var screenshotBlur: String = "medium"
    public var idleTimeoutMin: Double = 5
    public var trackApps: Bool = true
    public var trackUrls: Bool = true

    public init() {}

    public init(from decoder: Decoder) throws {
        // Every field is optional so partial / newer server payloads still decode.
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = TrackerSettings()
        screenshotsEnabled = try c.decodeIfPresent(Bool.self, forKey: .screenshotsEnabled) ?? d.screenshotsEnabled
        screenshotIntervalMin = try c.decodeIfPresent(Double.self, forKey: .screenshotIntervalMin) ?? d.screenshotIntervalMin
        blurScreenshots = try c.decodeIfPresent(Bool.self, forKey: .blurScreenshots) ?? d.blurScreenshots
        // Servers that predate blur levels only send the boolean.
        let level = try c.decodeIfPresent(String.self, forKey: .screenshotBlur) ?? (blurScreenshots ? "medium" : "none")
        screenshotBlur = ["none", "light", "medium", "strong"].contains(level) ? level : "medium"
        idleTimeoutMin = try c.decodeIfPresent(Double.self, forKey: .idleTimeoutMin) ?? d.idleTimeoutMin
        trackApps = try c.decodeIfPresent(Bool.self, forKey: .trackApps) ?? d.trackApps
        trackUrls = try c.decodeIfPresent(Bool.self, forKey: .trackUrls) ?? d.trackUrls
    }
}

public struct Project: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let color: String?
    public let client: String?
    public init(id: String, name: String, color: String? = nil, client: String? = nil) {
        self.id = id; self.name = name; self.color = color; self.client = client
    }
}

public struct UserInfo: Codable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let email: String
    public let role: String
}

public struct OrgInfo: Codable, Equatable, Sendable {
    public let id: String
    public let name: String
}

public struct LoginResponse: Codable, Sendable {
    public let token: String
    public let user: UserInfo
    public let org: OrgInfo
}

public struct TrackerConfig: Codable, Sendable {
    public let user: UserInfo
    public let org: OrgInfo
    public let settings: TrackerSettings
    public let projects: [Project]
}

/// Whether the server has meetings turned on, and the public SFU URL clients connect to.
public struct MeetConfig: Codable, Sendable {
    public let enabled: Bool
    public let url: String?
}

/// A short-lived LiveKit join token, minted by the server for one meeting room.
public struct MeetGrant: Codable, Sendable {
    public let url: String
    public let token: String
    public let identity: String
    public let room: String
    public let title: String?
}

// MARK: - Sync payloads (snake_case to match the API)

public struct EntryBody: Codable, Equatable, Sendable {
    public var projectId: String?
    /// Board card the time is tracked on (tracking started from the web board).
    public var cardId: String?
    public var startAt: String
    public var endAt: String
    public var running: Bool
    enum CodingKeys: String, CodingKey {
        case projectId = "project_id", cardId = "card_id", startAt = "start_at", endAt = "end_at", running
    }
}

/// A manual time entry (POST /entries). The server requires a note and refuses time that clashes
/// with other entries unless `overwrite` confirms replacing that part of them.
public struct ManualEntryBody: Codable, Equatable, Sendable {
    public var projectId: String?
    public var startAt: String
    public var endAt: String
    public var note: String
    public var overwrite: Bool
    public init(projectId: String?, startAt: String, endAt: String, note: String, overwrite: Bool = false) {
        self.projectId = projectId; self.startAt = startAt; self.endAt = endAt; self.note = note; self.overwrite = overwrite
    }
    enum CodingKeys: String, CodingKey { case projectId = "project_id", startAt = "start_at", endAt = "end_at", note, overwrite }
}

/// An existing entry that manual time would replace part of.
public struct EntryConflict: Codable, Equatable, Sendable, Identifiable {
    public let id: String
    public let startAt: String
    public let endAt: String
    /// "tracker" | "manual"
    public let source: String
    public let status: String?
    public let projectName: String?
    enum CodingKeys: String, CodingKey {
        case id, source, status, startAt = "start_at", endAt = "end_at", projectName = "project_name"
    }
}

public struct ActivitySample: Codable, Equatable, Sendable {
    public var minuteAt: String
    public var entryId: String
    public var projectId: String?
    public var totalSeconds: Int
    public var activeSeconds: Int
    enum CodingKeys: String, CodingKey {
        case minuteAt = "minute_at", entryId = "entry_id", projectId = "project_id"
        case totalSeconds = "total_seconds", activeSeconds = "active_seconds"
    }
}

public struct AppUsage: Codable, Equatable, Sendable {
    public var hourAt: String
    public var app: String
    public var domain: String
    public var seconds: Int
    enum CodingKeys: String, CodingKey { case hourAt = "hour_at", app, domain, seconds }
}

public struct ScreenshotUpload: Codable, Equatable, Sendable {
    public var id: String
    public var entryId: String
    public var takenAt: String
    public var image: String
    public var blurred: Bool
    public var app: String?
    public var activityPct: Int?
    enum CodingKeys: String, CodingKey {
        case id, entryId = "entry_id", takenAt = "taken_at", image, blurred, app, activityPct = "activity_pct"
    }
}

public struct WindowInfo: Equatable, Sendable {
    public var app: String
    public var url: String?
    public init(app: String, url: String? = nil) { self.app = app; self.url = url }
}

// MARK: - Persistence

public struct Outbox: Codable, Equatable, Sendable {
    public var entries: [String: EntryBody] = [:]
    public var activity: [String: ActivitySample] = [:]
    public var apps: [String: AppUsage] = [:]
    public var screenshots: [ScreenshotUpload] = []
    public var count: Int { entries.count + activity.count + apps.count + screenshots.count }
}

public struct SavedEntry: Codable, Equatable, Sendable {
    public var id: String
    public var projectId: String?
    public var cardId: String?
    public var cardTitle: String?
    public var start: Double
    public var end: Double
}

public struct TodayTotal: Codable, Equatable, Sendable {
    public var date: String?
    public var seconds: Double
}

public struct PersistedState: Codable, Equatable, Sendable {
    public var outbox = Outbox()
    public var appTotals: [String: Double] = [:]
    public var today = TodayTotal(date: nil, seconds: 0)
    /// `date` holds the month ("2026-11"). Optional so state files from older versions still decode.
    public var month: TodayTotal?
    public var lastProjectId: String?
    public var entry: SavedEntry?
    public init() {}
}

// MARK: - UI state snapshot

public struct IdleInfo: Equatable, Sendable {
    public let since: Date
    public let minutes: Int
    public let returned: Bool
}

public struct TrackerState: Equatable, Sendable {
    public var running = false
    public var entryId: String?
    public var projectId: String?
    public var cardId: String?
    public var cardTitle: String?
    public var elapsedSeconds = 0
    public var idle: IdleInfo?
    public var todaySeconds = 0
    public var monthSeconds = 0
    public var activityPct: Int?
    public var online = true
    public var queued = 0
    public var lastProjectId: String?
    public init() {}
}

// MARK: - Helpers

public enum ISO {
    nonisolated(unsafe) private static let formatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        f.timeZone = TimeZone(identifier: "UTC")
        return f
    }()
    private static let lock = NSLock()

    public static func string(_ t: Double) -> String {
        lock.lock(); defer { lock.unlock() }
        return formatter.string(from: Date(timeIntervalSince1970: t))
    }

    public static func parse(_ s: String) -> Double? {
        lock.lock(); defer { lock.unlock() }
        return formatter.date(from: s)?.timeIntervalSince1970
    }
}

public func domainOf(_ url: String?) -> String {
    guard let url, let host = URLComponents(string: url)?.host, !host.isEmpty else { return "" }
    let h = host.lowercased()
    return h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
}
