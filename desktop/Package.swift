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
    targets: [
        // Platform-independent tracking engine (time model, idle, offline outbox, sync).
        .target(name: "WorkPulseCore"),
        // The menu bar app: SwiftUI UI + macOS sensors.
        .executableTarget(name: "WorkPulse", dependencies: ["WorkPulseCore"]),
        // Test tool: drives the real engine with a simulated clock against a live server.
        .executableTarget(name: "WorkPulseSim", dependencies: ["WorkPulseCore"]),
        // Release tool: generates the update signing key and signs release archives.
        .executableTarget(name: "WorkPulseRelease", dependencies: ["WorkPulseCore"]),
        .testTarget(name: "WorkPulseCoreTests", dependencies: ["WorkPulseCore"]),
    ]
)
