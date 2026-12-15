import AppKit
import LiveKit
import SwiftUI
import WorkPulseCore

/// The meeting palette: Google Meet's dark stage. The web dashboard uses the same values
/// (web/src/styles.css, `.gm-*`), so the call looks the same on both clients.
enum MeetTheme {
    static let stage = Color(hex: "#202124")
    static let tile = Color(hex: "#3C4043")
    static let tileHover = Color(hex: "#4A4E51")
    static let avatar = Color(hex: "#5F6368")
    static let panel = Color(hex: "#2D2E30")
    static let text = Color(hex: "#E8EAED")
    static let muted = Color(hex: "#9AA0A6")
    static let red = Color(hex: "#EA4335")
    static let blue = Color(hex: "#8AB4F8")
    static let gap: CGFloat = 12
}

/// The meeting window, laid out like Google Meet: a lobby to pick a room, then a stage of tiles
/// that always fits the window (or a presentation view while someone shares a screen) above one
/// control bar. Mirrors web/src/pages/Meet.jsx.
struct MeetView: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var meet: MeetModel
    @State private var roomName = ""
    @State private var confirmingLeave = false

    var body: some View {
        Group {
            switch meet.phase {
            case .lobby, .left: lobby
            case .connecting: connecting
            case .inCall: call
            }
        }
        .frame(minWidth: 720, minHeight: 480)
        .foregroundStyle(MeetTheme.text)
        .background(MeetTheme.stage)
        .environment(\.colorScheme, .dark)
    }

    // MARK: Lobby

    private var trimmedRoom: String {
        let name = roomName.trimmingCharacters(in: .whitespaces)
        return name.isEmpty ? "general" : name
    }

    private var lobby: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Meetings").font(.system(size: 24, weight: .semibold))
                    Text("Video calls with screen share, webcam and mic — for your team on any device.")
                        .font(.system(size: 13)).foregroundStyle(MeetTheme.muted)
                }

                if let error = meet.error { errorBanner(error) }

                card(title: "New meeting", subtitle: "Name the room, then share the name with your teammates.") {
                    HStack(spacing: 10) {
                        TextField("", text: $roomName, prompt: Text("e.g. Daily standup").foregroundStyle(MeetTheme.muted))
                            .textFieldStyle(.plain).font(.system(size: 14))
                            .padding(.horizontal, 12).frame(height: 40)
                            .background(MeetTheme.stage, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(MeetTheme.avatar))
                            .onSubmit { meet.join(room: trimmedRoom) }
                            .accessibilityLabel("Room name")
                        Button { meet.join(room: trimmedRoom) } label: {
                            HStack(spacing: 8) {
                                MeetIcon(glyph: .camera, size: 18)
                                Text("Start / Join").font(.system(size: 14, weight: .semibold))
                            }
                            .foregroundStyle(MeetTheme.stage)
                            .padding(.horizontal, 16).frame(height: 40)
                            .background(MeetTheme.blue, in: RoundedRectangle(cornerRadius: 8))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }

                card(title: "Project rooms", subtitle: "Each project has a standing room — anyone on the team can hop in.") {
                    if app.projects.isEmpty {
                        Text("No projects yet.").font(.system(size: 13)).foregroundStyle(MeetTheme.muted)
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(app.projects.enumerated()), id: \.element.id) { index, project in
                                if index > 0 { Rectangle().fill(MeetTheme.tile).frame(height: 1) }
                                RoomRow(project: project) { meet.join(project: project.id) }
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(MeetTheme.tile))
                    }
                }
            }
            .frame(maxWidth: 640, alignment: .leading)
            .padding(28)
            .frame(maxWidth: .infinity)
        }
    }

    private func card<Content: View>(title: String, subtitle: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 16, weight: .semibold))
                Text(subtitle).font(.system(size: 12)).foregroundStyle(MeetTheme.muted)
            }
            content()
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MeetTheme.panel, in: RoundedRectangle(cornerRadius: 12))
    }

    private func errorBanner(_ message: String) -> some View {
        Text(message).font(.system(size: 13)).foregroundStyle(Color(hex: "#F6AEA9"))
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(hex: "#5C2B29"), in: RoundedRectangle(cornerRadius: 8))
    }

    // MARK: Connecting

    private var connecting: some View {
        VStack(spacing: 14) {
            ProgressView().controlSize(.large)
            Text("Joining…").font(.system(size: 14)).foregroundStyle(MeetTheme.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: In call

    private var call: some View {
        let tiles = meet.tiles()
        let cameras = tiles.filter { !$0.isScreen }
        return VStack(spacing: 0) {
            Group {
                if let screen = tiles.first(where: { $0.isScreen }) {
                    presentation(screen: screen, cameras: cameras)
                } else {
                    MeetGrid(tiles: cameras)
                }
            }
            .padding(EdgeInsets(top: 16, leading: 16, bottom: 0, trailing: 16))
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            if let error = meet.error { errorBanner(error).padding(.horizontal, 16).padding(.top, 8) }
            bar
        }
        .overlay(alignment: .bottomTrailing) {
            if meet.showSettings { MeetSettingsPanel(meet: meet).padding(.trailing, 16).padding(.bottom, 84) }
        }
        .overlay {
            if let sources = meet.screenSources { ScreenPicker(meet: meet, sources: sources) }
        }
        // Same question as Leave in the menu bar popover (AppDelegate.leaveMeeting).
        .alert("Leave the meeting?", isPresented: $confirmingLeave) {
            Button("Leave", role: .destructive) { meet.leave() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Your microphone, camera and screen share will stop for everyone in \"\(meet.title)\".")
        }
    }

    /// Someone is presenting: the screen takes the stage, people move to a strip on the right.
    private func presentation(screen: MeetModel.Tile, cameras: [MeetModel.Tile]) -> some View {
        HStack(spacing: MeetTheme.gap) {
            ZStack(alignment: .bottomLeading) {
                RoundedRectangle(cornerRadius: 12).fill(.black)
                if let track = screen.track {
                    SwiftUIVideoView(track, layoutMode: .fit, mirrorMode: .off)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                TileLabel(text: screen.isLocal ? "You are presenting" : "\(screen.name) is presenting", micOff: false)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            ScrollView(showsIndicators: false) {
                VStack(spacing: MeetTheme.gap) {
                    ForEach(cameras) { MeetTile(tile: $0).frame(width: 220, height: 220 * 9 / 16) }
                }
            }
            .frame(width: 220)
        }
    }

    private var bar: some View {
        ZStack {
            HStack(spacing: 0) {
                TimelineView(.periodic(from: .now, by: 15)) { context in
                    Text(context.date.formatted(date: .omitted, time: .shortened))
                }
                Text("|").foregroundStyle(MeetTheme.muted).padding(.horizontal, 10)
                Text(meet.title).lineLimit(1)
                Spacer(minLength: 280) // keeps the title clear of the centred buttons
                HStack(spacing: 6) {
                    MeetIcon(glyph: .people, size: 20)
                    Text("\(meet.participantCount)")
                }
                .help("\(meet.participantCount) in call")
                BarButton(glyph: .settings, style: meet.showSettings ? .flatActive : .flat, label: "Settings") {
                    if !meet.showSettings { meet.refreshDevices() }
                    meet.showSettings.toggle()
                }
                .padding(.leading, 8)
            }
            .font(.system(size: 15, weight: .medium))

            HStack(spacing: 12) {
                BarButton(glyph: meet.micOn ? .mic : .micOff, style: meet.micOn ? .normal : .off, busy: meet.busyMic,
                          label: meet.micOn ? "Turn off microphone" : "Turn on microphone") { meet.toggleMic() }
                BarButton(glyph: meet.cameraOn ? .camera : .cameraOff, style: meet.cameraOn ? .normal : .off, busy: meet.busyCamera,
                          label: meet.cameraOn ? "Turn off camera" : "Turn on camera") { meet.toggleCamera() }
                BarButton(glyph: .present, style: meet.screenOn ? .active : .normal, busy: meet.busyScreen,
                          label: meet.screenOn ? "Stop presenting" : "Present now") { meet.toggleScreen() }
                BarButton(glyph: .hangup, style: .hangup, label: "Leave call") { confirmingLeave = true }
            }
        }
        .padding(.horizontal, 20)
        .frame(height: 80)
    }
}

/// Tiles laid out as large as possible at 16:9 without scrolling (same maths as the web client).
private struct MeetGrid: View {
    let tiles: [MeetModel.Tile]

    static func fit(count: Int, in size: CGSize) -> (cols: Int, width: CGFloat) {
        var best = (cols: 1, width: CGFloat(0))
        for cols in 1...max(count, 1) {
            let rows = Int(ceil(Double(count) / Double(cols)))
            let byWidth = (size.width - MeetTheme.gap * CGFloat(cols - 1)) / CGFloat(cols)
            let byHeight = (size.height - MeetTheme.gap * CGFloat(rows - 1)) / CGFloat(rows) * 16 / 9
            let width = min(byWidth, byHeight)
            if width > best.width { best = (cols, width) }
        }
        return best
    }

    var body: some View {
        GeometryReader { geo in
            let layout = Self.fit(count: tiles.count, in: geo.size)
            let rows = stride(from: 0, to: tiles.count, by: layout.cols).map { Array(tiles[$0..<min($0 + layout.cols, tiles.count)]) }
            VStack(spacing: MeetTheme.gap) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(spacing: MeetTheme.gap) {
                        ForEach(row) { MeetTile(tile: $0).frame(width: max(layout.width, 0), height: max(layout.width * 9 / 16, 0)) }
                    }
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }
}

/// One participant: live video when the camera is on, otherwise their initial.
private struct MeetTile: View {
    let tile: MeetModel.Tile

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottomLeading) {
                RoundedRectangle(cornerRadius: 12).fill(MeetTheme.tile)
                if let track = tile.track {
                    SwiftUIVideoView(track, layoutMode: .fill, mirrorMode: tile.isLocal ? .mirror : .off)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                } else {
                    let side = min(max(geo.size.height * 0.36, 40), 120)
                    Text(String(tile.name.prefix(1)).uppercased())
                        .font(.system(size: side * 0.45, weight: .medium))
                        .frame(width: side, height: side)
                        .background(MeetTheme.avatar, in: Circle())
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                TileLabel(text: tile.isLocal ? "You" : tile.name, micOff: !tile.micOn)
            }
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(tile.speaking ? MeetTheme.blue : .clear, lineWidth: 2))
        }
    }
}

private struct TileLabel: View {
    let text: String
    let micOff: Bool

    var body: some View {
        HStack(spacing: 6) {
            if micOff {
                MeetIcon(glyph: .micOff, size: 14).foregroundStyle(.white)
                    .frame(width: 22, height: 22).background(MeetTheme.red, in: Circle())
            }
            Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(.white).lineLimit(1)
                .shadow(color: .black.opacity(0.6), radius: 1, y: 1)
        }
        .padding(.leading, 12).padding(.bottom, 10).padding(.trailing, 12)
    }
}

/// A round control-bar button. `off` = red (mic/camera muted), `active` = blue (presenting).
private struct BarButton: View {
    enum Style { case normal, off, active, hangup, flat, flatActive }
    let glyph: MeetGlyph
    var style: Style = .normal
    var busy = false
    let label: String
    let action: () -> Void
    @State private var hovering = false

    private var background: Color {
        switch style {
        case .normal: hovering ? MeetTheme.tileHover : MeetTheme.tile
        case .off, .hangup: MeetTheme.red
        case .active: MeetTheme.blue
        case .flat, .flatActive: hovering ? MeetTheme.tile : .clear
        }
    }

    private var foreground: Color {
        switch style {
        case .normal, .flat: MeetTheme.text
        case .active: MeetTheme.stage
        case .flatActive: MeetTheme.blue
        case .off, .hangup: .white
        }
    }

    var body: some View {
        Button(action: action) {
            ZStack {
                if busy { ProgressView().controlSize(.small) } else { MeetIcon(glyph: glyph, size: style == .flat || style == .flatActive ? 20 : 24) }
            }
            .foregroundStyle(foreground)
            .frame(width: style == .hangup ? 64 : 48, height: 48)
            .background(background, in: Capsule())
            .brightness(hovering && [.off, .hangup, .active].contains(style) ? 0.06 : 0)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(label)
        .accessibilityLabel(label)
    }
}

/// Microphone, camera and quality choices, opened from the gear in the control bar.
private struct MeetSettingsPanel: View {
    @ObservedObject var meet: MeetModel

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Settings").font(.system(size: 16, weight: .semibold))
                Spacer()
                Button("Done") { meet.showSettings = false }
                    .buttonStyle(.plain).font(.system(size: 13, weight: .semibold)).foregroundStyle(MeetTheme.blue)
            }
            field("Microphone") {
                Picker("Microphone", selection: $meet.micID) {
                    Text("System default").tag("")
                    ForEach(meet.mics) { Text($0.name).tag($0.id) }
                }
            }
            field("Camera") {
                Picker("Camera", selection: $meet.cameraID) {
                    Text("System default").tag("")
                    ForEach(meet.cameras) { Text($0.name).tag($0.id) }
                }
            }
            field("Camera quality") {
                Picker("Camera quality", selection: $meet.cameraQuality) {
                    ForEach(MeetModel.CameraQuality.allCases) { Text($0.label).tag($0) }
                }
            }
            field("Screen share quality") {
                Picker("Screen share quality", selection: $meet.screenQuality) {
                    ForEach(MeetModel.ScreenQuality.allCases) { Text($0.label).tag($0) }
                }
            }
            Text("Screen share quality applies the next time you present. You choose the screen or window when you press Present.")
                .font(.system(size: 11)).foregroundStyle(MeetTheme.muted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(18)
        .frame(width: 340)
        .background(MeetTheme.panel, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(MeetTheme.tile))
        .shadow(color: .black.opacity(0.4), radius: 16, y: 6)
    }

    private func field<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(MeetTheme.muted)
            content().labelsHidden().pickerStyle(.menu).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// "Choose what to share": every display, then every open window.
private struct ScreenPicker: View {
    @ObservedObject var meet: MeetModel
    let sources: [MeetModel.ScreenSource]

    var body: some View {
        ZStack {
            Color.black.opacity(0.55).onTapGesture { meet.screenSources = nil }
            VStack(alignment: .leading, spacing: 12) {
                Text("Choose what to share").font(.system(size: 16, weight: .semibold))
                ScrollView {
                    VStack(alignment: .leading, spacing: 4) {
                        section("Entire screen", sources.filter(\.isDisplay))
                        section("Window", sources.filter { !$0.isDisplay })
                    }
                }
                .frame(height: min(320, CGFloat(sources.count) * 40 + 60)) // as tall as the list, up to a scroll
                HStack {
                    Text("Quality: \(meet.screenQuality.label)").font(.system(size: 11)).foregroundStyle(MeetTheme.muted)
                    Spacer()
                    Button("Cancel") { meet.screenSources = nil }
                        .buttonStyle(.plain).font(.system(size: 13, weight: .semibold)).foregroundStyle(MeetTheme.blue)
                }
            }
            .padding(18)
            .frame(width: 440)
            .background(MeetTheme.panel, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(MeetTheme.tile))
        }
    }

    @ViewBuilder private func section(_ title: String, _ items: [MeetModel.ScreenSource]) -> some View {
        if !items.isEmpty {
            Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(MeetTheme.muted).padding(.top, 6)
            ForEach(items) { item in SourceRow(item: item) { meet.present(item) } }
        }
    }
}

private struct SourceRow: View {
    let item: MeetModel.ScreenSource
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                MeetIcon(glyph: .present, size: 18).foregroundStyle(MeetTheme.blue)
                Text(item.name).font(.system(size: 13, weight: .medium)).lineLimit(1)
                Spacer(minLength: 8)
                Text(item.detail).font(.system(size: 12)).foregroundStyle(MeetTheme.muted).lineLimit(1)
            }
            .padding(.horizontal, 10).frame(height: 36)
            .background(hovering ? MeetTheme.tile : .clear, in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

private struct RoomRow: View {
    let project: Project
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Circle().fill(Color(hex: project.color)).frame(width: 10, height: 10)
                Text(project.name).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                Spacer(minLength: 8)
                HStack(spacing: 6) {
                    MeetIcon(glyph: .camera, size: 16)
                    Text("Join").font(.system(size: 13, weight: .semibold))
                }
                .foregroundStyle(MeetTheme.blue)
            }
            .padding(.horizontal, 14).frame(height: 48)
            .background(hovering ? MeetTheme.tile : MeetTheme.stage)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// `WP_MEET_SNAPSHOT=<folder>` renders the meeting screens with sample people to PNG files and
/// quits, so the layout can be reviewed without a server, a camera or a second participant.
@MainActor
enum MeetSnapshot {
    static func run(into folder: String, app: AppModel) {
        app.projects = [Project(id: "p1", name: "General", color: "#4F46E5"),
                        Project(id: "p2", name: "Mobile app", color: "#EA580C"),
                        Project(id: "p3", name: "Website redesign", color: "#16A34A")]
        func person(_ name: String, local: Bool = false, mic: Bool = true, speaking: Bool = false, screen: Bool = false) -> MeetModel.Tile {
            .init(id: name + (screen ? "#screen" : ""), name: name, isLocal: local, isScreen: screen, speaking: speaking, micOn: mic, track: nil)
        }
        let people = [person("Olivia", local: true), person("Budi Santoso", speaking: true), person("Citra Dewi", mic: false)]
        let states: [(String, (MeetModel) -> Void)] = [
            ("mac-1-lobby", { _ in }),
            ("mac-2-grid", { $0.demoTiles = people; $0.title = "Daily standup"; $0.micOn = true; $0.phase = .inCall }),
            ("mac-4-settings", { $0.demoTiles = people; $0.title = "Daily standup"; $0.micOn = true; $0.phase = .inCall; $0.showSettings = true
                $0.mics = [.init(id: "m1", name: "MacBook Pro Microphone")]; $0.cameras = [.init(id: "c1", name: "FaceTime HD Camera")] }),
            ("mac-5-picker", { $0.demoTiles = people; $0.title = "Daily standup"; $0.micOn = true; $0.phase = .inCall
                $0.screenSources = [.init(id: "d1", name: "Built-in Retina Display", detail: "1728 × 1117", isDisplay: true, source: nil),
                                    .init(id: "d2", name: "DELL U2723QE", detail: "3840 × 2160", isDisplay: true, source: nil),
                                    .init(id: "w1", name: "Q4 roadmap.key", detail: "Keynote", isDisplay: false, source: nil),
                                    .init(id: "w2", name: "workpulse — MeetView.swift", detail: "Xcode", isDisplay: false, source: nil)] }),
            ("mac-3-present", { $0.demoTiles = people + [person("Budi Santoso", screen: true)]; $0.title = "Daily standup"; $0.cameraOn = true; $0.phase = .inCall }),
        ]
        var windows: [NSWindow] = []
        // The menu bar clock at a few times: every image must be the same width.
        for time in ["0:14:50", "0:14:51", "0:11:11", "1:00:00"] {
            let image = MenuBarClock.image(time)
            print("menubar \(time) width \(image.size.width)")
            if let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("menubar-\(time).png"))
            }
        }
        // The popover while a meeting is under way.
        app.screen = .tracker
        app.meetEnabled = true
        app.meetingTitle = "Amphuri"
        app.state.running = true
        app.state.projectId = "p1"
        app.state.elapsedSeconds = 823
        do {
            let host = NSHostingView(rootView: ContentView().environmentObject(app).environmentObject(Updater()))
            host.frame = NSRect(x: 0, y: 0, width: Theme.width, height: 620)
            let window = NSWindow(contentRect: host.frame, styleMask: [.borderless], backing: .buffered, defer: false)
            window.contentView = host
            windows.append(window)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                host.layoutSubtreeIfNeeded()
                if let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) {
                    host.cacheDisplay(in: host.bounds, to: rep)
                    try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("mac-6-popover.png"))
                }
            }
        }
        for (index, state) in states.enumerated() {
            let meet = MeetModel { _, _ in throw APIError(status: 0, message: "snapshot") }
            state.1(meet)
            let frame = NSRect(x: 0, y: 0, width: 960, height: 620)
            let host = NSHostingView(rootView: MeetView(meet: meet).environmentObject(app))
            host.frame = frame
            let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
            window.contentView = host
            windows.append(window)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                host.layoutSubtreeIfNeeded()
                if let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) {
                    host.cacheDisplay(in: host.bounds, to: rep)
                    try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(state.0).png"))
                }
                if index == states.count - 1 { _ = windows; exit(0) }
            }
        }
    }
}
