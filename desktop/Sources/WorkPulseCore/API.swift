import Foundation

public struct APIError: Error, LocalizedError, Sendable {
    /// HTTP status, 0 = network failure.
    public let status: Int
    public let message: String
    /// Manual time that clashes with other entries (409, code "overlap"): those entries.
    public var conflicts: [EntryConflict]?
    public init(status: Int, message: String, conflicts: [EntryConflict]? = nil) {
        self.status = status; self.message = message; self.conflicts = conflicts
    }
    public var retryable: Bool { status == 0 || status == 408 || status == 429 || status >= 500 }
    public var errorDescription: String? { message }
}

/// What the tracking engine needs from the server.
public protocol TrackerAPI: AnyObject, Sendable {
    func putEntry(_ id: String, _ body: EntryBody) async throws
    func postActivity(_ samples: [ActivitySample]) async throws
    func postApps(_ usage: [AppUsage]) async throws
    func postScreenshot(_ shot: ScreenshotUpload) async throws
    func heartbeat(_ currentEntryId: String?) async throws -> TrackerSettings?
    /// Approved seconds worked in [from, to).
    func todaySeconds(from: String, to: String, tz: Int) async throws -> Double
}

public final class APIClient: TrackerAPI, @unchecked Sendable {
    public let baseURL: String
    public var token: String?
    private let session: URLSession

    public init(baseURL: String, token: String? = nil, timeout: TimeInterval = 20) {
        var base = baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        while base.hasSuffix("/") { base.removeLast() }
        self.baseURL = base
        self.token = token
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = timeout
        cfg.waitsForConnectivity = false
        session = URLSession(configuration: cfg)
    }

    private struct ErrorBody: Decodable { let error: String?; let code: String?; let conflicts: [EntryConflict]? }

    private func send(_ method: String, _ path: String, body: Data?) async throws -> Data {
        guard let url = URL(string: "\(baseURL)/api\(path)") else { throw APIError(status: 0, message: "Invalid server URL") }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        req.httpBody = body
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req)
        } catch {
            throw APIError(status: 0, message: "Cannot reach server (\(error.localizedDescription))")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let body = try? JSONDecoder().decode(ErrorBody.self, from: data)
            throw APIError(status: status, message: body?.error ?? "Request failed (\(status))",
                           conflicts: body?.code == "overlap" ? body?.conflicts ?? [] : nil)
        }
        return data
    }

    private func decode<T: Decodable>(_ data: Data, _ type: T.Type) throws -> T {
        do { return try JSONDecoder().decode(T.self, from: data) } catch {
            throw APIError(status: 500, message: "Unexpected server response")
        }
    }

    private func call<B: Encodable>(_ method: String, _ path: String, _ body: B) async throws -> Data {
        try await send(method, path, body: try JSONEncoder().encode(body))
    }

    public func login(email: String, password: String) async throws -> LoginResponse {
        struct Body: Encodable { let email: String; let password: String }
        let res = try decode(try await call("POST", "/auth/login", Body(email: email, password: password)), LoginResponse.self)
        token = res.token
        return res
    }

    public func config() async throws -> TrackerConfig {
        try decode(try await send("GET", "/tracker/config", body: nil), TrackerConfig.self)
    }

    /// Whether this server offers meetings (and the SFU URL). Safe to call before showing the UI.
    public func meetConfig() async throws -> MeetConfig {
        try decode(try await send("GET", "/meet/config", body: nil), MeetConfig.self)
    }

    /// Requests a LiveKit join token for a project's standing room (`project`) or a named ad-hoc
    /// room (`room`). The server namespaces the room to the caller's organization.
    public func meetToken(project: String? = nil, room: String? = nil) async throws -> MeetGrant {
        struct Body: Encodable { let project: String?; let room: String? }
        return try decode(try await call("POST", "/meet/token", Body(project: project, room: room)), MeetGrant.self)
    }

    public func putEntry(_ id: String, _ body: EntryBody) async throws {
        let safe = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        _ = try await call("PUT", "/tracker/entries/\(safe)", body)
    }

    public func postActivity(_ samples: [ActivitySample]) async throws {
        struct Body: Encodable { let samples: [ActivitySample] }
        _ = try await call("POST", "/tracker/activity", Body(samples: samples))
    }

    public func postApps(_ usage: [AppUsage]) async throws {
        struct Body: Encodable { let usage: [AppUsage] }
        _ = try await call("POST", "/tracker/apps", Body(usage: usage))
    }

    public func postScreenshot(_ shot: ScreenshotUpload) async throws {
        _ = try await call("POST", "/tracker/screenshots", shot)
    }

    public func heartbeat(_ currentEntryId: String?) async throws -> TrackerSettings? {
        struct Body: Encodable {
            let id: String?
            enum CodingKeys: String, CodingKey { case id = "current_entry_id" }
        }
        struct Res: Decodable { let settings: TrackerSettings? }
        return try decode(try await call("POST", "/tracker/heartbeat", Body(id: currentEntryId)), Res.self).settings
    }

    /// Adds manual time (work done away from the computer). Returns the entry's status:
    /// "approved", or "pending" when the organization reviews members' manual time.
    public func addManualEntry(_ body: ManualEntryBody) async throws -> String {
        struct Res: Decodable { let status: String }
        return try decode(try await call("POST", "/entries", body), Res.self).status
    }

    public func todaySeconds(from: String, to: String, tz: Int) async throws -> Double {
        struct Totals: Decodable { let seconds: Double }
        struct Res: Decodable { let totals: Totals }
        var c = URLComponents()
        c.queryItems = [.init(name: "from", value: from), .init(name: "to", value: to), .init(name: "tz", value: String(tz))]
        return try decode(try await send("GET", "/reports/summary?\(c.percentEncodedQuery ?? "")", body: nil), Res.self).totals.seconds
    }
}

// MARK: - State persistence

public protocol StateStore: AnyObject {
    func load() -> PersistedState?
    func save(_ state: PersistedState)
}

public final class JSONFileStore: StateStore {
    let url: URL
    public init(url: URL) { self.url = url }

    public func load() -> PersistedState? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(PersistedState.self, from: data)
    }

    public func save(_ state: PersistedState) {
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(state).write(to: url, options: [.atomic, .completeFileProtection])
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        } catch {
            NSLog("WorkPulse: failed to save state: \(error)")
        }
    }
}

public final class MemoryStore: StateStore {
    public var state: PersistedState?
    public init(_ state: PersistedState? = nil) { self.state = state }
    public func load() -> PersistedState? { state }
    public func save(_ state: PersistedState) { self.state = state }
}
