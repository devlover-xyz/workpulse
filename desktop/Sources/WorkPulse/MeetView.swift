import LiveKit
import SwiftUI
import WorkPulseCore

/// The meeting window: a lobby to pick a room, then the live video grid with a control bar.
struct MeetView: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var meet: MeetModel

    var body: some View {
        Group {
            switch meet.phase {
            case .lobby, .left: lobby
            case .connecting: connecting
            case .inCall: call
            }
        }
        .frame(minWidth: 680, minHeight: 460)
        .foregroundStyle(Theme.text)
        .background(Theme.bg)
        .environment(\.colorScheme, .dark)
    }

    // MARK: Lobby

    private var lobby: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Meetings").font(.system(size: 22, weight: .bold))
                    Text("Video calls with screen share, webcam and mic — for your team on any device.")
                        .font(.system(size: 13)).foregroundStyle(Theme.textMuted)
                }

                if let error = meet.error {
                    Notice(title: "Couldn't join", message: error, tint: Theme.danger, background: Theme.dangerBg, border: Theme.dangerBorder)
                }

                VStack(alignment: .leading, spacing: 10) {
                    Text("Start an instant meeting").font(.system(size: 15, weight: .semibold))
                    HStack(spacing: 10) {
                        TextField("", text: $roomName, prompt: Text("e.g. Daily standup"))
                            .textFieldStyle(.plain).font(.system(size: 14))
                            .padding(.horizontal, 12).frame(height: 40)
                            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.borderStrong))
                            .onSubmit { meet.join(room: trimmedRoom) }
                            .accessibilityLabel("Room name")
                        Button("Start / Join") { meet.join(room: trimmedRoom) }
                            .buttonStyle(FilledButtonStyle(height: 40, fontSize: 14))
                            .fixedSize()
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.border))

                VStack(alignment: .leading, spacing: 10) {
                    Text("Project rooms").font(.system(size: 15, weight: .semibold))
                    if app.projects.isEmpty {
                        Text("No projects yet.").font(.system(size: 13)).foregroundStyle(Theme.textMuted)
                    } else {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 200), spacing: 10)], spacing: 10) {
                            ForEach(app.projects) { p in
                                Button { meet.join(project: p.id) } label: {
                                    HStack(spacing: 10) {
                                        Circle().fill(Color(hex: p.color) ).frame(width: 10, height: 10)
                                        Text(p.name).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                                        Spacer(minLength: 6)
                                        Text("Join →").font(.system(size: 12)).foregroundStyle(Theme.textMuted)
                                    }
                                    .padding(.horizontal, 14).frame(height: 48)
                                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
                                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.borderStrong))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.border))
            }
            .padding(24)
        }
    }

    @State private var roomName = ""
    private var trimmedRoom: String { roomName.trimmingCharacters(in: .whitespaces).isEmpty ? "general" : roomName.trimmingCharacters(in: .whitespaces) }

    // MARK: Connecting

    private var connecting: some View {
        VStack(spacing: 14) {
            ProgressView().controlSize(.large)
            Text("Connecting…").font(.system(size: 14)).foregroundStyle(Theme.textMuted)
            Button("Cancel") { meet.leave() }.buttonStyle(LinkButtonStyle(color: Theme.textMuted))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: In call

    private var call: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text(meet.title).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                Text("· \(meet.participantCount) in call").font(.system(size: 12)).foregroundStyle(Theme.textMuted)
                Spacer()
            }
            .padding(.horizontal, 16).frame(height: 44)

            grid.frame(maxWidth: .infinity, maxHeight: .infinity)

            controlBar
        }
    }

    private var grid: some View {
        let tiles = meet.tiles()
        let cols = max(1, Int(ceil(Double(tiles.count).squareRoot())))
        return ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: cols), spacing: 10) {
                ForEach(tiles) { TileView(tile: $0) }
            }
            .padding(16)
        }
    }

    private var controlBar: some View {
        HStack(spacing: 12) {
            ControlButton(on: meet.micOn, onIcon: "mic.fill", offIcon: "mic.slash.fill", label: "Mic", busy: meet.busyMic) { meet.toggleMic() }
            ControlButton(on: meet.cameraOn, onIcon: "video.fill", offIcon: "video.slash.fill", label: "Camera", busy: meet.busyCamera) { meet.toggleCamera() }
            ControlButton(on: meet.screenOn, onIcon: "rectangle.on.rectangle.fill", offIcon: "rectangle.on.rectangle", label: "Share", busy: meet.busyScreen, activeTint: Theme.green) { meet.toggleScreen() }
            Button { meet.leave() } label: {
                HStack(spacing: 8) { Image(systemName: "phone.down.fill"); Text("Leave") }
            }
            .buttonStyle(FilledButtonStyle(background: Theme.danger, foreground: Theme.bg, height: 44, fontSize: 14))
            .fixedSize()
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .frame(maxWidth: .infinity)
        .background(Theme.surface)
        .overlay(alignment: .top) { Rectangle().fill(Theme.border).frame(height: 1) }
    }
}

/// A round control-bar button whose colour reflects on/off.
private struct ControlButton: View {
    let on: Bool
    let onIcon: String
    let offIcon: String
    let label: String
    var busy = false
    var activeTint: Color? = nil
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            VStack(spacing: 4) {
                ZStack {
                    Circle().fill(background).frame(width: 48, height: 48)
                    if busy { ProgressView().controlSize(.small) }
                    else { Image(systemName: on ? onIcon : offIcon).font(.system(size: 17, weight: .medium)).foregroundStyle(on ? foreground : Theme.danger) }
                }
                Text(label).font(.system(size: 11)).foregroundStyle(Theme.textMuted)
            }
            .brightness(hovering ? 0.05 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .accessibilityLabel("\(label) \(on ? "on" : "off")")
    }

    private var background: Color { on ? (activeTint ?? Theme.surfaceRaised) : Theme.dangerBg }
    private var foreground: Color { activeTint != nil ? Theme.bg : Theme.text }
}

/// One participant tile: live video when available, otherwise an avatar.
private struct TileView: View {
    let tile: MeetModel.Tile

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 12).fill(Theme.surfaceRaised)
            if let track = tile.track {
                SwiftUIVideoView(track, layoutMode: tile.isScreen ? .fit : .fill,
                                 mirrorMode: tile.isLocal && !tile.isScreen ? .mirror : .auto)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            } else {
                Text(String(tile.name.prefix(1)).uppercased())
                    .font(.system(size: 30, weight: .bold)).foregroundStyle(Theme.avatarFg)
                    .frame(width: 72, height: 72)
                    .background(Theme.avatarBg, in: Circle())
            }
            VStack {
                Spacer()
                HStack(spacing: 6) {
                    if !tile.isScreen && !tile.micOn {
                        Image(systemName: "mic.slash.fill").font(.system(size: 10)).foregroundStyle(Theme.danger)
                    }
                    Text(tile.name).font(.system(size: 12, weight: .medium)).lineLimit(1)
                    Spacer()
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(.black.opacity(0.45))
            }
            .clipShape(RoundedRectangle(cornerRadius: 12))
        }
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(tile.speaking ? Theme.green : Theme.border, lineWidth: tile.speaking ? 2 : 1)
        )
        .aspectRatio(16.0 / 10.0, contentMode: .fit)
    }
}
