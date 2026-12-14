import AppKit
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
        Task {
            do {
                let grant = try await mint(project, name)
                title = grant.title ?? "Meeting"
                try await room.connect(url: grant.url, token: grant.token)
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
        Task {
            await room.disconnect()
            cameraOn = false; micOn = false; screenOn = false
            phase = .left
        }
    }

    // MARK: Toggles

    func toggleCamera() {
        guard !busyCamera else { return }
        busyCamera = true
        Task { defer { busyCamera = false }
            do { _ = try await room.localParticipant.setCamera(enabled: !cameraOn); cameraOn.toggle(); roomChanged() }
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

    /// On macOS this presents the system screen/window picker (ScreenCaptureKit).
    func toggleScreen() {
        guard !busyScreen else { return }
        busyScreen = true
        Task { defer { busyScreen = false }
            do { _ = try await room.localParticipant.setScreenShare(enabled: !screenOn); screenOn.toggle(); roomChanged() }
            catch { reportToggleError(error, "screen share") }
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
