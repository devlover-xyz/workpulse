import AppKit
import AVFoundation
import LiveKit
import SwiftUI
import WorkPulseCore

/// Drives one meeting: mints a token, connects to the LiveKit SFU, and exposes camera / mic /
/// screen-share toggles plus the video tiles to render. Screen share on macOS uses LiveKit's
/// MacOSScreenCapturer (ScreenCaptureKit), so it is lightweight and needs no extra process.
@MainActor
final class MeetModel: ObservableObject {
    enum Phase: Equatable { case lobby, connecting, inCall, left }

    @Published var phase: Phase = .lobby
    @Published var title = "Meeting"
    @Published var error: String?
    @Published var cameraOn = false
    @Published var micOn = false
    @Published var screenOn = false
    @Published var busyCamera = false
    @Published var busyMic = false
    @Published var busyScreen = false
    /// Bumped on every room event so the SwiftUI grid recomputes from `room`.
    @Published private(set) var revision = 0

    // MARK: Devices and quality (remembered between meetings)

    struct DeviceOption: Identifiable, Hashable { let id: String; let name: String }

    /// How much detail the camera sends. Higher looks sharper and uses more upload.
    enum CameraQuality: String, CaseIterable, Identifiable {
        case low, standard, high
        var id: String { rawValue }
        var label: String {
            switch self {
            case .low: "Low — 360p, saves data"
            case .standard: "Standard — 720p"
            case .high: "High — 1080p"
            }
        }
        var parameters: VideoParameters {
            switch self {
            case .low: .presetH360_169
            case .standard: .presetH720_169
            case .high: .presetH1080_169
            }
        }
    }

    enum ScreenQuality: String, CaseIterable, Identifiable {
        case low, standard, high
        var id: String { rawValue }
        var label: String {
            switch self {
            case .low: "Low — 720p, 15 fps"
            case .standard: "Standard — 1080p, 15 fps"
            case .high: "High — 1080p, 30 fps"
            }
        }
        var parameters: VideoParameters {
            switch self {
            case .low: .presetScreenShareH720FPS15
            case .standard: .presetScreenShareH1080FPS15
            case .high: .presetScreenShareH1080FPS30
            }
        }
    }

    /// Something that can be presented: a whole display or one window.
    struct ScreenSource: Identifiable {
        let id: String
        let name: String
        let detail: String
        let isDisplay: Bool
        let source: MacOSScreenCaptureSource?
    }

    @Published var mics: [DeviceOption] = []
    @Published var cameras: [DeviceOption] = []
    /// "" = follow the system default device.
    @Published var micID = UserDefaults.standard.string(forKey: "meet.micID") ?? "" {
        didSet { UserDefaults.standard.set(micID, forKey: "meet.micID"); applyMic() }
    }
    @Published var cameraID = UserDefaults.standard.string(forKey: "meet.cameraID") ?? "" {
        didSet { UserDefaults.standard.set(cameraID, forKey: "meet.cameraID"); applyCameraSettings() }
    }
    @Published var cameraQuality = CameraQuality(rawValue: UserDefaults.standard.string(forKey: "meet.cameraQuality") ?? "") ?? .standard {
        didSet { UserDefaults.standard.set(cameraQuality.rawValue, forKey: "meet.cameraQuality"); applyCameraSettings() }
    }
    /// Used the next time a screen is presented.
    @Published var screenQuality = ScreenQuality(rawValue: UserDefaults.standard.string(forKey: "meet.screenQuality") ?? "") ?? .standard {
        didSet { UserDefaults.standard.set(screenQuality.rawValue, forKey: "meet.screenQuality") }
    }
    @Published var showSettings = false
    /// Non-nil while the "choose what to share" picker is open.
    @Published var screenSources: [ScreenSource]?
    private var cameraDevices: [AVCaptureDevice] = []

    /// Bumped by every join and leave, so a join that finishes after a leave can tell it lost.
    private var session = 0

    let room = Room()
    /// Mints a join token (ultimately `APIClient.meetToken`), injected so this stays off AppModel.
    private let mint: (_ project: String?, _ room: String?) async throws -> MeetGrant
    private var observer: RoomObserver!

    init(mint: @escaping (_ project: String?, _ room: String?) async throws -> MeetGrant) {
        self.mint = mint
        observer = RoomObserver { [weak self] in
            Task { @MainActor in self?.roomChanged() }
        }
        room.add(delegate: observer)
    }

    // MARK: Joining

    func join(project: String? = nil, room name: String? = nil) {
        guard phase == .lobby || phase == .left else { return }
        error = nil
        phase = .connecting
        session += 1
        let joining = session
        Task {
            do {
                let grant = try await mint(project, name)
                title = grant.title ?? "Meeting"
                try await room.connect(url: grant.url, token: grant.token)
                // Left (window closed) while still connecting: don't stay in a call nobody can see.
                guard joining == session else { await room.disconnect(); return }
                applyMic()
                refreshDevices()
                // Join with mic on and camera off, like most call apps.
                try? await setMic(true)
                phase = .inCall
                roomChanged()
            } catch is CancellationError {
                phase = .lobby
            } catch {
                self.error = (error as? APIError)?.message ?? error.localizedDescription
                phase = .lobby
            }
        }
    }

    func leave() {
        session += 1
        Task {
            await room.disconnect()
            cameraOn = false; micOn = false; screenOn = false
            showSettings = false; screenSources = nil
            phase = .left
        }
    }

    // MARK: Toggles

    func toggleCamera() {
        guard !busyCamera else { return }
        busyCamera = true
        Task { defer { busyCamera = false }
            do { try await setCamera(!cameraOn); roomChanged() }
            catch { reportToggleError(error, "camera") }
        }
    }

    func toggleMic() {
        guard !busyMic else { return }
        busyMic = true
        Task { defer { busyMic = false }
            do { try await setMic(!micOn); roomChanged() }
            catch { reportToggleError(error, "microphone") }
        }
    }

    /// Stops presenting, or opens the picker that lists the displays and windows to present.
    func toggleScreen() {
        guard !busyScreen else { return }
        if screenSources != nil { screenSources = nil; return }
        busyScreen = true
        Task { defer { busyScreen = false }
            do {
                if screenOn {
                    _ = try await room.localParticipant.setScreenShare(enabled: false)
                    roomChanged()
                } else {
                    showSettings = false
                    screenSources = try await Self.loadScreenSources()
                }
            } catch { reportToggleError(error, "screen share") }
        }
    }

    /// Presents the chosen display or window at the selected screen quality.
    func present(_ choice: ScreenSource) {
        screenSources = nil
        guard let source = choice.source, !busyScreen else { return }
        busyScreen = true
        let quality = screenQuality.parameters
        Task { defer { busyScreen = false }
            do {
                let track = await LocalVideoTrack.createMacOSScreenShareTrack(
                    source: source,
                    options: ScreenShareCaptureOptions(dimensions: quality.dimensions, fps: quality.encoding.maxFps))
                try await room.localParticipant.publish(videoTrack: track,
                                                        options: VideoPublishOptions(screenShareEncoding: quality.encoding))
                roomChanged()
            } catch { reportToggleError(error, "screen share") }
        }
    }

    private static func loadScreenSources() async throws -> [ScreenSource] {
        let all = try await MacOSScreenCapturer.sources(for: .any)
        var out: [ScreenSource] = []
        let displays = all.compactMap { $0 as? MacOSDisplay }
        for (index, display) in displays.enumerated() {
            let screen = NSScreen.screens.first {
                ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display.displayID
            }
            let name = screen?.localizedName ?? "Screen \(index + 1)"
            out.append(ScreenSource(id: "d\(display.displayID)", name: name, detail: "\(display.width) × \(display.height)",
                                    isDisplay: true, source: display))
        }
        let windows = all.compactMap { $0 as? MacOSWindow }
            .filter { $0.isOnScreen && $0.windowLayer == 0 && !($0.title ?? "").isEmpty && $0.frame.width > 160 && $0.frame.height > 120 }
            .sorted { ($0.owningApplication?.applicationName ?? "", $0.title ?? "") < ($1.owningApplication?.applicationName ?? "", $1.title ?? "") }
        for window in windows {
            out.append(ScreenSource(id: "w\(window.windowID)", name: window.title ?? "Window",
                                    detail: window.owningApplication?.applicationName ?? "", isDisplay: false, source: window))
        }
        return out
    }

    // MARK: Devices

    /// Re-reads the microphones and cameras plugged in right now.
    func refreshDevices() {
        mics = AudioManager.shared.inputDevices
            .map { DeviceOption(id: $0.deviceId, name: $0.name) }
            .filter { $0.id != "default" && !$0.name.isEmpty }
        Task {
            cameraDevices = (try? await CameraCapturer.captureDevices()) ?? []
            cameras = cameraDevices.map { DeviceOption(id: $0.uniqueID, name: $0.localizedName) }
        }
    }

    private func applyMic() {
        let manager = AudioManager.shared
        if micID.isEmpty { manager.inputDevice = manager.defaultInputDevice }
        else if let device = manager.inputDevices.first(where: { $0.deviceId == micID }) { manager.inputDevice = device }
    }

    private func setCamera(_ on: Bool) async throws {
        let quality = cameraQuality.parameters
        let device = cameraID.isEmpty ? nil : AVCaptureDevice(uniqueID: cameraID)
        _ = try await room.localParticipant.setCamera(
            enabled: on,
            captureOptions: CameraCaptureOptions(device: device, dimensions: quality.dimensions, fps: 30),
            publishOptions: VideoPublishOptions(encoding: quality.encoding))
        cameraOn = on
    }

    /// A camera that is already published keeps the device and quality it started with, so a
    /// change means taking it down and (if it was on) publishing it again with the new choice.
    private func applyCameraSettings() {
        guard phase == .inCall, !busyCamera,
              let publication = room.localParticipant.firstCameraPublication as? LocalTrackPublication else { return }
        let wasOn = cameraOn
        busyCamera = true
        Task { defer { busyCamera = false }
            do {
                try await room.localParticipant.unpublish(publication: publication)
                cameraOn = false
                if wasOn { try await setCamera(true) }
                roomChanged()
            } catch { reportToggleError(error, "camera") }
        }
    }

    private func setMic(_ on: Bool) async throws {
        _ = try await room.localParticipant.setMicrophone(enabled: on)
        micOn = on
    }

    private func reportToggleError(_ error: Error, _ what: String) {
        self.error = "Couldn't turn \(what) on/off: \(error.localizedDescription)"
    }

    private func roomChanged() {
        // Keep the toggle state honest if the SDK changed it (e.g. screen share ended from the menu bar).
        cameraOn = room.localParticipant.isCameraEnabled()
        micOn = room.localParticipant.isMicrophoneEnabled()
        screenOn = room.localParticipant.firstScreenSharePublication?.isMuted == false
        revision &+= 1
    }

    // MARK: Tiles for the grid

    struct Tile: Identifiable {
        let id: String
        let name: String
        let isLocal: Bool
        let isScreen: Bool
        let speaking: Bool
        let micOn: Bool
        let track: VideoTrack?
    }

    /// One tile per camera, plus one per active screen share. `revision` drives recomputation.
    func tiles() -> [Tile] {
        _ = revision
        if let demoTiles { return demoTiles }
        var out: [Tile] = []
        func add(_ p: Participant, local: Bool) {
            let name = local ? "You" : (p.name ?? p.identity?.stringValue ?? "Guest")
            let idBase = p.identity?.stringValue ?? (local ? "local" : UUID().uuidString)
            out.append(Tile(id: "\(idBase)#cam", name: name, isLocal: local, isScreen: false,
                            speaking: p.isSpeaking, micOn: p.isMicrophoneEnabled(), track: p.firstCameraVideoTrack))
            if let screen = p.firstScreenShareVideoTrack {
                out.append(Tile(id: "\(idBase)#screen", name: name, isLocal: local, isScreen: true,
                                speaking: false, micOn: true, track: screen))
            }
        }
        add(room.localParticipant, local: true)
        for p in room.remoteParticipants.values.sorted(by: { ($0.identity?.stringValue ?? "") < ($1.identity?.stringValue ?? "") }) {
            add(p, local: false)
        }
        return out
    }

    var participantCount: Int { demoTiles.map { $0.filter { !$0.isScreen }.count } ?? room.remoteParticipants.count + 1 }

    /// Fixed tiles instead of the live room: used to render layout snapshots (WP_MEET_SNAPSHOT).
    var demoTiles: [Tile]?
}

/// Bridges LiveKit's `@objc` multicast delegate to a single `onChange` callback. Every relevant
/// event just asks the model to re-read the room; callbacks arrive on background threads, so the
/// closure hops to the main actor itself.
final class RoomObserver: NSObject, RoomDelegate, @unchecked Sendable {
    private let onChange: @Sendable () -> Void
    init(onChange: @escaping @Sendable () -> Void) { self.onChange = onChange }

    func room(_ room: Room, didUpdateConnectionState state: ConnectionState, from _: ConnectionState) { onChange() }
    func room(_ room: Room, participantDidConnect participant: RemoteParticipant) { onChange() }
    func room(_ room: Room, participantDidDisconnect participant: RemoteParticipant) { onChange() }
    func room(_ room: Room, participant: RemoteParticipant, didSubscribeTrack publication: RemoteTrackPublication) { onChange() }
    func room(_ room: Room, participant: RemoteParticipant, didUnsubscribeTrack publication: RemoteTrackPublication) { onChange() }
    func room(_ room: Room, participant: LocalParticipant, didPublishTrack publication: LocalTrackPublication) { onChange() }
    func room(_ room: Room, participant: LocalParticipant, didUnpublishTrack publication: LocalTrackPublication) { onChange() }
    func room(_ room: Room, participant: Participant, trackPublication: TrackPublication, didUpdateIsMuted isMuted: Bool) { onChange() }
    func room(_ room: Room, didUpdateSpeakingParticipants participants: [Participant]) { onChange() }
    func room(_ room: Room, didDisconnectWithError error: LiveKitError?) { onChange() }
}
