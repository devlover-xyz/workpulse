import AppKit
import CoreGraphics
import CoreImage
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers
import WorkPulseCore

/// macOS sensors. All of them are cheap: idle time is a single CoreGraphics call, the frontmost
/// app comes from NSWorkspace, and screenshots are taken once per interval via ScreenCaptureKit.
enum Sensors {
    static let environment = ProcessInfo.processInfo.environment
    /// Test hook: synthetic sensors so automated tests need no Screen Recording permission.
    static let fake = environment["WP_FAKE_SENSORS"] == "1"

    // MARK: Idle

    static func idleSeconds() -> Double {
        if fake {
            guard let path = environment["WP_FAKE_IDLE_FILE"],
                  let text = try? String(contentsOfFile: path, encoding: .utf8) else { return 0 }
            return Double(text.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        }
        // Seconds since the last keyboard / mouse / trackpad event of any kind.
        let anyInput = CGEventType(rawValue: ~0)!
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput)
    }

    // MARK: Active app & browser domain

    private static let browserScripts: [String: String] = [
        "Google Chrome": #"tell application "Google Chrome" to get URL of active tab of front window"#,
        "Brave Browser": #"tell application "Brave Browser" to get URL of active tab of front window"#,
        "Microsoft Edge": #"tell application "Microsoft Edge" to get URL of active tab of front window"#,
        "Arc": #"tell application "Arc" to get URL of active tab of front window"#,
        "Safari": #"tell application "Safari" to get URL of front document"#,
    ]
    private static let scriptQueue = DispatchQueue(label: "workpulse.applescript", qos: .utility)

    @MainActor static func activeWindow(trackUrls: Bool, done: @escaping @MainActor (WindowInfo?) -> Void) {
        if fake {
            done(WindowInfo(app: "WorkPulse E2E", url: "https://docs.example.com/page"))
            return
        }
        guard let name = NSWorkspace.shared.frontmostApplication?.localizedName else {
            done(nil)
            return
        }
        guard trackUrls, let script = browserScripts[name] else {
            done(WindowInfo(app: name))
            return
        }
        // AppleScript may take ~100 ms (and needs the Automation permission): keep it off the main thread.
        scriptQueue.async {
            let url = runAppleScript(script)
            Task { @MainActor in done(WindowInfo(app: name, url: url)) }
        }
    }

    private static func runAppleScript(_ source: String) -> String? {
        var error: NSDictionary?
        let result = NSAppleScript(source: source)?.executeAndReturnError(&error)
        return error == nil ? result?.stringValue : nil
    }

    // MARK: Screenshots

    static func captureScreen(blurLevel: String) async throws -> String? {
        let image: CGImage
        if fake {
            image = gradient(width: 640, height: 400)
        } else {
            // Without the permission, ScreenCaptureKit pops the "would like to record this computer's
            // screen" alert on every attempt. Skip quietly; the menu shows a button to grant it.
            guard CGPreflightScreenCaptureAccess() else { throw ScreenCaptureError.notPermitted }
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first else { return nil }
            let filter = SCContentFilter(display: display, excludingWindows: [])
            let config = SCStreamConfiguration()
            let scale = min(1, 1280 / Double(display.width))
            config.width = Int(Double(display.width) * scale)
            config.height = Int(Double(display.height) * scale)
            config.showsCursor = false
            image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        }
        return encodeJPEG(blurred(image, level: blurLevel))
    }

    /// Gaussian blur radius as a fraction of the image width, so every resolution looks the same.
    /// Kept in sync with the previews in the web dashboard (Settings → Blur level).
    static let blurFactors: [String: Double] = ["light": 0.0025, "medium": 0.007, "strong": 0.018]
    private static let ciContext = CIContext(options: [.cacheIntermediates: false])

    static func blurred(_ image: CGImage, level: String) -> CGImage {
        guard let factor = blurFactors[level] else { return image }
        let input = CIImage(cgImage: image)
        let output = input.clampedToExtent()
            .applyingGaussianBlur(sigma: Double(image.width) * factor)
            .cropped(to: input.extent)
        return ciContext.createCGImage(output, from: input.extent) ?? image
    }

    static func resize(_ image: CGImage, width: Int) -> CGImage? {
        let height = max(1, Int(Double(image.height) * Double(width) / Double(image.width)))
        guard let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return ctx.makeImage()
    }

    static func encodeJPEG(_ image: CGImage) -> String? {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.6] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return "data:image/jpeg;base64,\((data as Data).base64EncodedString())"
    }

    static func gradient(width: Int, height: Int) -> CGImage {
        let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        let colors = [CGColor(red: 0.55, green: 0.6, blue: 0.95, alpha: 1), CGColor(red: 0.9, green: 0.6, blue: 0.85, alpha: 1)] as CFArray
        let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
        ctx.drawLinearGradient(g, start: .zero, end: CGPoint(x: width, y: height), options: [])
        ctx.setFillColor(CGColor(gray: 1, alpha: 0.8))
        ctx.fill(CGRect(x: 0, y: height - 40, width: width, height: 40))
        return ctx.makeImage()!
    }

    // MARK: Permissions

    static var hasScreenRecordingPermission: Bool { fake || CGPreflightScreenCaptureAccess() }

    /// macOS only shows the system prompt once; after that the user has to switch it on in
    /// System Settings (and relaunch WorkPulse), so open that pane directly.
    static func requestScreenRecordingPermission() {
        if CGRequestScreenCaptureAccess() { return }
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
            NSWorkspace.shared.open(url)
        }
    }
}

enum ScreenCaptureError: LocalizedError {
    case notPermitted
    var errorDescription: String? { "Screen Recording permission is not granted" }
}
