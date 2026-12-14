// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "WorkPulse",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "WorkPulse", targets: ["WorkPulse"]),
        .executable(name: "WorkPulseSim", targets: ["WorkPulseSim"]),
        .executable(name: "WorkPulseRelease", targets: ["WorkPulseRelease"]),
        .library(name: "WorkPulseCore", targets: ["WorkPulseCore"]),
    ],
    dependencies: [
        // Meetings: webcam/mic/screen-share over the same LiveKit SFU the web dashboard uses.
        // Only the WorkPulse app target links it; WorkPulseCore stays dependency-free and testable.
        .package(url: "https://github.com/livekit/client-sdk-swift.git", from: "2.0.6"),
    ],
    targets: [
        // Platform-independent tracking engine (time model, idle, offline outbox, sync).
        .target(name: "WorkPulseCore"),
        // The menu bar app: SwiftUI UI + macOS sensors.
        .executableTarget(name: "WorkPulse", dependencies: [
            "WorkPulseCore",
            .product(name: "LiveKit", package: "client-sdk-swift"),
        ]),
        // Test tool: drives the real engine with a simulated clock against a live server.
        .executableTarget(name: "WorkPulseSim", dependencies: ["WorkPulseCore"]),
        // Release tool: generates the update signing key and signs release archives.
        .executableTarget(name: "WorkPulseRelease", dependencies: ["WorkPulseCore"]),
        .testTarget(name: "WorkPulseCoreTests", dependencies: ["WorkPulseCore"]),
    ]
)
