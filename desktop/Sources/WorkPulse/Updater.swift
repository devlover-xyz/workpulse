import AppKit
import WorkPulseCore

/// Over-the-air updates: polls latest.json, downloads the signed archive, verifies it with the
/// Ed25519 key baked into Info.plist, swaps the app bundle and relaunches.
@MainActor
final class Updater: ObservableObject {
    enum Status: Equatable {
        case idle, checking, upToDate
        case available(UpdateManifest)
        case installing(UpdateManifest)
        case failed(String)
    }

    @Published private(set) var status: Status = .idle
    private var timer: Timer?
    /// Called right before the app quits to install (stop the timer, flush data).
    var prepareForRestart: (() async -> Void)?

    let info = Bundle.main.infoDictionary ?? [:]
    var currentVersion: String { info["CFBundleShortVersionString"] as? String ?? "dev" }
    var currentBuild: Int { Int(info["CFBundleVersion"] as? String ?? "") ?? 0 }
    private var publicKey: String? { (info["WPUpdatePublicKey"] as? String).flatMap { $0.isEmpty ? nil : $0 } }
    private var feedURL: URL? {
        let env = ProcessInfo.processInfo.environment["WP_UPDATE_FEED"]
        return URL(string: env ?? info["WPUpdateFeedURL"] as? String ?? "")
    }
    /// Running from a real .app bundle (not `swift run`), so the bundle can be replaced.
    private var bundleURL: URL? {
        let url = Bundle.main.bundleURL
        return url.pathExtension == "app" ? url : nil
    }
    var isSupported: Bool { feedURL != nil && publicKey != nil && bundleURL != nil }

    func startAutomaticChecks() {
        guard isSupported else { return }
        Task {
            try? await Task.sleep(nanoseconds: 10_000_000_000)
            await check(silent: true)
        }
        let t = Timer(timeInterval: 6 * 3600, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { Task { await self?.check(silent: true) } }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    func check(silent: Bool = false) async {
        if case .installing = status { return }
        guard let feedURL else { status = .failed("No update feed configured"); return }
        if !silent { status = .checking }
        var req = URLRequest(url: feedURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        req.setValue("WorkPulse/\(currentVersion)", forHTTPHeaderField: "User-Agent")
        do {
            let (data, response) = try await URLSession.shared.data(for: req)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let manifest = try JSONDecoder().decode(UpdateManifest.self, from: data)
            status = UpdateVerifier.isNewer(manifest, than: currentBuild) ? .available(manifest) : .upToDate
        } catch {
            if !silent { status = .failed("Could not check for updates: \(error.localizedDescription)") }
        }
    }

    func install() async {
        guard case .available(let manifest) = status else { return }
        guard let bundleURL else { status = .failed("Updates only work from the installed WorkPulse.app"); return }
        status = .installing(manifest)
        do {
            guard let url = URL(string: manifest.url, relativeTo: feedURL) else { throw UpdateError.invalidBundle("bad URL") }
            let (archive, response) = try await URLSession.shared.data(from: url)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            try UpdateVerifier.verify(archive: archive, manifest: manifest, publicKeyBase64: publicKey, currentBuild: currentBuild)

            let work = FileManager.default.temporaryDirectory.appendingPathComponent("workpulse-update-\(UUID().uuidString)")
            try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)
            let zip = work.appendingPathComponent("update.zip")
            try archive.write(to: zip)
            try run("/usr/bin/ditto", ["-x", "-k", zip.path, work.path])
            let newApp = work.appendingPathComponent("WorkPulse.app")
            try validate(newApp, manifest: manifest)
            _ = try? run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", newApp.path])
            guard FileManager.default.isWritableFile(atPath: bundleURL.deletingLastPathComponent().path) else {
                throw UpdateError.invalidBundle("no permission to replace \(bundleURL.path)")
            }
            try launchSwapHelper(old: bundleURL, new: newApp, work: work)
            await prepareForRestart?()
            DispatchQueue.main.async { NSApp.terminate(nil) }
        } catch {
            status = .failed(error.localizedDescription)
        }
    }

    private func validate(_ app: URL, manifest: UpdateManifest) throws {
        guard let plist = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist")) else {
            throw UpdateError.invalidBundle("missing Info.plist")
        }
        guard plist["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier else { throw UpdateError.invalidBundle("different app") }
        guard plist["CFBundleVersion"] as? String == String(manifest.build) else { throw UpdateError.invalidBundle("build number mismatch") }
        guard FileManager.default.isExecutableFile(atPath: app.appendingPathComponent("Contents/MacOS/WorkPulse").path) else {
            throw UpdateError.invalidBundle("missing executable")
        }
    }

    /// A tiny shell helper waits for this process to exit, swaps the bundles (rolling back on
    /// failure) and starts the new version.
    private func launchSwapHelper(old: URL, new: URL, work: URL) throws {
        let script = work.appendingPathComponent("swap.sh")
        try """
        #!/bin/sh
        PID="$1"; OLD="$2"; NEW="$3"; DIRECT="$4"; WORK="$5"
        i=0
        while kill -0 "$PID" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done
        BACKUP="$OLD.previous"
        rm -rf "$BACKUP"
        if mv "$OLD" "$BACKUP" && mv "$NEW" "$OLD"; then
          rm -rf "$BACKUP"
        else
          [ -d "$OLD" ] || mv "$BACKUP" "$OLD"
        fi
        if [ "$DIRECT" = "1" ]; then "$OLD/Contents/MacOS/WorkPulse" >/dev/null 2>&1 & else open "$OLD"; fi
        rm -rf "$WORK"
        """.write(to: script, atomically: true, encoding: .utf8)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        // Under test automation, relaunch the binary directly so it keeps the test environment.
        let direct = ProcessInfo.processInfo.environment["WP_E2E_DIR"] != nil ? "1" : "0"
        p.arguments = [script.path, String(ProcessInfo.processInfo.processIdentifier), old.path, new.path, direct, work.path]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try p.run()
    }

    @discardableResult
    private func run(_ tool: String, _ args: [String]) throws -> Int32 {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: tool)
        p.arguments = args
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try p.run()
        p.waitUntilExit()
        guard p.terminationStatus == 0 else { throw UpdateError.invalidBundle("\((tool as NSString).lastPathComponent) failed") }
        return p.terminationStatus
    }
}
