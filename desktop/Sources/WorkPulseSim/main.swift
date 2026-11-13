import Foundation
import WorkPulseCore

// Drives the real WorkPulseCore engine with a simulated clock against a live server.
// Used by the end-to-end suite to produce a realistic workday in seconds:
//   20 min in project A (10 min in an editor, 6 min in a browser, 4 min reading without input)
//   then 10 min in project B.
// Usage: WorkPulseSim --server URL --token JWT --project-a ID --project-b ID

func arg(_ name: String) -> String {
    let args = CommandLine.arguments
    guard let i = args.firstIndex(of: name), i + 1 < args.count else {
        FileHandle.standardError.write("missing \(name)\n".data(using: .utf8)!)
        exit(2)
    }
    return args[i + 1]
}

@MainActor
func simulate() async -> Int32 {
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8DAwMDAxMDAAAAeAAPnXVt2AAAAAElFTkSuQmCC"
    let api = APIClient(baseURL: arg("--server"), token: arg("--token"))
    let projectA = arg("--project-a")
    let projectB = arg("--project-b")

    // Start on a 10-minute boundary so the 30 minutes always cover exactly three screenshot slots.
    var now = ((Date().timeIntervalSince1970 - 50 * 60) / 600).rounded(.down) * 600
    var idle = 0.0
    var window = WindowInfo(app: "Visual Studio Code")

    let tracker = Tracker(
        api: api,
        store: MemoryStore(),
        clock: { now },
        idleSeconds: { idle },
        captureScreen: { _ in png },
        activeWindow: { done in done(window) },
        random: { 0.5 }
    )
    var warnings: [String] = []
    tracker.onWarning = { warnings.append($0) }

    do {
        let cfg = try await api.config()
        tracker.configure(settings: cfg.settings, projects: cfg.projects)
    } catch {
        print("{\"error\": \"\(error.localizedDescription)\"}")
        return 1
    }

        func run(_ seconds: Int, idleFn: ((Int) -> Double)? = nil) async {
        for i in 0..<seconds {
            now += 1
            if let idleFn { idle = idleFn(i) }
            tracker.tick()
            if let shot = tracker.pendingShot { await shot.value }
        }
    }

    tracker.start(projectA)
    await run(10 * 60)
    window = WindowInfo(app: "Google Chrome", url: "https://www.github.com/org/repo/pull/1")
    await run(6 * 60)
    await run(4 * 60, idleFn: { Double($0 + 1) }) // reading docs: no input, below the idle timeout
    idle = 0
    await tracker.flush()
    tracker.switchProject(projectB)
    window = WindowInfo(app: "Figma")
    await run(10 * 60)
    tracker.stop()
    await tracker.flush()

    let result: [String: Any] = ["queued": tracker.queuedCount, "online": tracker.online, "warnings": warnings]
    print(String(data: try! JSONSerialization.data(withJSONObject: result), encoding: .utf8)!)
    return tracker.queuedCount == 0 ? 0 : 1

}

exit(await simulate())
