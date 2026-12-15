import SwiftUI
import WorkPulseCore

/// The tracker's own dark palette (the window looks the same in light and dark mode).
enum Theme {
    static let width: CGFloat = 360

    static let bg = Color(hex: "#1C1C1F")
    static let surface = Color(hex: "#232327")
    static let surfaceRaised = Color(hex: "#2A2A2F")
    static let hover = Color(hex: "#2E2E32")
    static let border = Color(hex: "#2C2C31")
    static let borderStrong = Color(hex: "#3A3A40")
    static let divider = Color(hex: "#333338")

    static let text = Color(hex: "#F4F4F6")
    static let textMuted = Color(hex: "#A3A3AB")
    static let textDim = Color(hex: "#8E8E96")
    static let icon = Color(hex: "#C7C7CE")

    static let green = Color(hex: "#34D399")
    static let onGreen = Color(hex: "#0B2417")
    static let runningBg = Color(hex: "#1F2A24")
    static let runningBorder = Color(hex: "#2F5A43")

    static let link = Color(hex: "#8AB4FF")
    static let onLink = Color(hex: "#0B1A33")
    static let infoBg = Color(hex: "#1D2636")
    static let infoBorder = Color(hex: "#2F4470")

    static let danger = Color(hex: "#FF8A80")
    static let dangerBg = Color(hex: "#33201F")
    static let dangerBorder = Color(hex: "#5C302C")

    static let amber = Color(hex: "#FBBF24")
    static let amberBg = Color(hex: "#2B2618")
    static let amberBorder = Color(hex: "#5A4A1F")
    static let amberTile = Color(hex: "#3D3220")
    static let textSoft = Color(hex: "#B4B4BC")

    static let accent = Color(hex: "#8B7CFF")
    static let avatarBg = Color(hex: "#3B3470")
    static let avatarFg = Color(hex: "#D9D3FF")
}

struct ContentView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        Group {
            switch model.screen {
            case .login: LoginView()
            case .tracker:
                if model.manualFormOpen { ManualTimeView() } else { TrackerView() }
            }
        }
        .frame(width: Theme.width)
        .foregroundStyle(Theme.text)
        .background(Theme.bg)
        .environment(\.colorScheme, .dark)
    }
}

// MARK: - Buttons

/// The big filled action button (Start tracking / Stop / Sign in).
struct FilledButtonStyle: ButtonStyle {
    var background: Color = Theme.green
    var foreground: Color = Theme.onGreen
    var height: CGFloat = 52
    var fontSize: CGFloat = 16

    func makeBody(configuration: Configuration) -> some View {
        Styled(configuration: configuration, style: self)
    }

    private struct Styled: View {
        let configuration: Configuration
        let style: FilledButtonStyle
        @Environment(\.isEnabled) private var enabled
        @State private var hovering = false

        var body: some View {
            configuration.label
                .font(.system(size: style.fontSize, weight: .semibold))
                .foregroundStyle(style.foreground)
                .frame(maxWidth: .infinity)
                .frame(height: style.height)
                .background(style.background, in: RoundedRectangle(cornerRadius: style.height >= 48 ? 12 : 10))
                .brightness(hovering && enabled ? 0.06 : 0)
                .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.85 : 1)
                .contentShape(Rectangle())
                .onHover { hovering = $0 }
        }
    }
}

/// Transparent button that lights up on hover (icon buttons, menu rows, secondary actions).
struct GhostButtonStyle: ButtonStyle {
    var foreground: Color = Theme.text
    var height: CGFloat = 40
    var alignment: Alignment = .leading
    var bordered = false
    var radius: CGFloat = 8
    var weight: Font.Weight = .medium

    func makeBody(configuration: Configuration) -> some View {
        Styled(configuration: configuration, style: self)
    }

    private struct Styled: View {
        let configuration: Configuration
        let style: GhostButtonStyle
        @State private var hovering = false

        var body: some View {
            configuration.label
                .font(.system(size: 14, weight: style.weight))
                .foregroundStyle(style.foreground)
                .padding(.horizontal, style.alignment == .center ? 0 : 12)
                .frame(maxWidth: .infinity, alignment: style.alignment)
                .frame(height: style.height)
                .background(hovering || configuration.isPressed ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: style.radius))
                .overlay {
                    if style.bordered { RoundedRectangle(cornerRadius: style.radius).strokeBorder(Color(hex: "#45454C")) }
                }
                .contentShape(Rectangle())
                .onHover { hovering = $0 }
        }
    }
}

/// Text link (Open dashboard, Quit, …).
struct LinkButtonStyle: ButtonStyle {
    var color: Color = Theme.link
    var size: CGFloat = 13

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: size, weight: .semibold))
            .foregroundStyle(color)
            .opacity(configuration.isPressed ? 0.7 : 1)
            .contentShape(Rectangle())
    }
}

// MARK: - Sign in

struct LoginView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var updater: Updater
    @State private var email = ""
    @State private var password = ""

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 12) {
                    Image(systemName: "record.circle")
                        .font(.system(size: 20, weight: .semibold))
                        .foregroundStyle(Theme.avatarFg)
                        .frame(width: 40, height: 40)
                        .background(Theme.avatarBg, in: RoundedRectangle(cornerRadius: 12))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("WorkPulse").font(.system(size: 15, weight: .semibold))
                        Text("Sign in to start tracking your time").font(.system(size: 12)).foregroundStyle(Theme.textMuted)
                    }
                }

                UpdateBanner()

                if let notice = model.signOutNotice {
                    Notice(title: "You have been signed out", message: notice, tint: Theme.amber, background: Theme.amberBg, border: Theme.amberBorder)
                        .accessibilityIdentifier("signOutNotice")
                }

                VStack(alignment: .leading, spacing: 12) {
                    LabeledField("Server URL") { TextField("", text: $model.serverURL, prompt: Text("http://localhost:4000")).textContentType(.URL) }
                    LabeledField("Email") { TextField("", text: $email, prompt: Text("you@company.com")).textContentType(.username) }
                    LabeledField("Password") { SecureField("", text: $password, prompt: Text("Password")).textContentType(.password) }
                }

                if let err = model.loginError {
                    Text(err).font(.system(size: 13)).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
                }

                Button {
                    Task { await model.login(email: email, password: password) }
                } label: {
                    Text(model.busy ? "Signing in…" : "Sign in")
                }
                .buttonStyle(FilledButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(model.busy || email.isEmpty || password.isEmpty)
            }
            .padding(EdgeInsets(top: 18, leading: 20, bottom: 20, trailing: 20))

            Footer {
                HStack(spacing: 14) {
                    if updater.isSupported {
                        Button("Check for updates") { Task { await updater.check() } }
                            .buttonStyle(LinkButtonStyle(color: Theme.textMuted, size: 12))
                    }
                    Button("Quit") { NSApp.terminate(nil) }.buttonStyle(LinkButtonStyle(color: Theme.danger))
                }
            }
        }
    }
}

/// "Work reminder" row in the ⋯ menu: how often to say "you've worked 1 hour today".
private struct WorkReminderMenu: View {
    @ObservedObject var notifier: WorkReminderNotifier

    var body: some View {
        Menu {
            Picker("Work reminder", selection: $notifier.intervalMinutes) {
                ForEach(WorkReminderNotifier.choices, id: \.self) { Text(WorkReminderNotifier.label($0)).tag($0) }
            }
            .pickerStyle(.inline)
            .labelsHidden()
        } label: {
            HStack(spacing: 6) {
                Text("Work reminder").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.text)
                Spacer(minLength: 6)
                Text(notifier.intervalMinutes == 0 ? "Off" : Format.duration(notifier.intervalMinutes * 60))
                    .font(.system(size: 13)).foregroundStyle(Theme.textMuted)
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.textMuted)
            }
            .padding(.horizontal, 12)
            .frame(height: 40)
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .help("Get a notification each time you have tracked this much more time today")
    }
}

struct LabeledField<Content: View>: View {
    let label: String
    @ViewBuilder let content: Content
    init(_ label: String, @ViewBuilder content: () -> Content) {
        self.label = label
        self.content = content()
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.textMuted)
            content
                .textFieldStyle(.plain)
                .font(.system(size: 14))
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 12)
                .frame(height: 40)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.borderStrong))
                .accessibilityLabel(label)
        }
    }
}

struct Notice: View {
    let title: String
    let message: String
    let tint: Color
    let background: Color
    let border: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(tint)
            Text(message).font(.system(size: 12)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(background, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(border))
    }
}

// MARK: - Tracker

struct TrackerView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var updater: Updater
    @State private var menuOpen = false
    @State private var startedAt: Date?

    private var running: Bool { model.state.running }
    private var selectedProject: Project? { model.projects.first { $0.id == model.selectedProjectId } }

    var body: some View {
        VStack(spacing: 0) {
            header

            VStack(spacing: 14) {
                UpdateBanner()
                if let notice = model.linkNotice {
                    Notice(title: "Could not start tracking", message: notice, tint: Theme.amber, background: Theme.amberBg, border: Theme.amberBorder)
                }
                if let result = model.manualNotice { manualNotice(result) }
                timerCard
                stats
                privacy
                if model.settings.screenshotsEnabled && !Sensors.hasScreenRecordingPermission {
                    screenRecordingWarning
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 16)

            Footer {
                Button(action: model.openDashboard) {
                    HStack(spacing: 6) {
                        Text("Open dashboard")
                        Image(systemName: "arrow.up.right").font(.system(size: 11, weight: .bold))
                    }
                    .frame(minHeight: 44)
                }
                .buttonStyle(LinkButtonStyle())
            }
        }
        .overlay(alignment: .topTrailing) {
            if menuOpen { overflowMenu }
        }
        .overlay {
            if let idle = model.state.idle { IdleOverlay(idle: idle) }
        }
        .onAppear {
            syncStart()
            // Opening the window is a good moment to pick up projects added on the web.
            Task { await model.manualSync() }
        }
        .onChange(of: model.state.running) { syncStart() }
        .onChange(of: model.state.entryId) { syncStart() }
    }

    /// The running entry's start time, for "Tracking since 09:41".
    private func syncStart() {
        startedAt = running ? Date().addingTimeInterval(-Double(model.state.elapsedSeconds)) : nil
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 12) {
            Text(String((model.user?.name ?? "?").trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Theme.avatarFg)
                .frame(width: 40, height: 40)
                .background(Theme.avatarBg, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(model.user?.name ?? "").font(.system(size: 15, weight: .semibold)).lineLimit(1)
                Text(model.org?.name ?? "").font(.system(size: 12)).foregroundStyle(Theme.textMuted).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button { Task { await model.manualSync() } } label: {
                SyncStatus(online: model.state.online, queued: model.state.queued, syncing: model.syncing)
            }
            .buttonStyle(.plain)
            .disabled(model.syncing)
            .help("Sync now: send pending time and fetch new projects")
            Button { menuOpen.toggle() } label: {
                Image(systemName: "ellipsis").font(.system(size: 15, weight: .bold))
            }
            .buttonStyle(GhostButtonStyle(foreground: Theme.icon, height: 32, alignment: .center))
            .frame(width: 32)
            .accessibilityLabel("More options")
        }
        .padding(EdgeInsets(top: 18, leading: 20, bottom: 14, trailing: 20))
    }

    private var overflowMenu: some View {
        ZStack(alignment: .topTrailing) {
            // Click anywhere else to close.
            Color.black.opacity(0.001).onTapGesture { menuOpen = false }
            VStack(spacing: 0) {
                Button("Add manual time…") {
                    menuOpen = false
                    model.manualFormOpen = true
                }
                .buttonStyle(GhostButtonStyle())
                .disabled(model.state.idle != nil)
                if model.meetEnabled {
                    Button(model.meetingTitle == nil ? "Start meeting…" : "Return to meeting") {
                        menuOpen = false
                        model.requestMeeting()
                    }
                    .buttonStyle(GhostButtonStyle())
                }
                Button(model.syncing ? "Syncing…" : "Sync now") {
                    menuOpen = false
                    Task { await model.manualSync() }
                }
                .buttonStyle(GhostButtonStyle())
                .disabled(model.syncing)
                WorkReminderMenu(notifier: model.workReminder)
                if updater.isSupported {
                    Button("Check for updates") {
                        menuOpen = false
                        Task { await updater.check() }
                    }
                    .buttonStyle(GhostButtonStyle())
                    Rectangle().fill(Theme.borderStrong).frame(height: 1).padding(.horizontal, 6).padding(.vertical, 4)
                }
                Button("Sign out") {
                    menuOpen = false
                    Task { await model.logout() }
                }
                .buttonStyle(GhostButtonStyle())
                Button("Quit WorkPulse") { NSApp.terminate(nil) }
                    .buttonStyle(GhostButtonStyle(foreground: Theme.danger))
            }
            .padding(6)
            .frame(width: 220)
            .background(Theme.surfaceRaised, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.borderStrong))
            .shadow(color: .black.opacity(0.45), radius: 16, y: 12)
            .padding(.top, 58)
            .padding(.trailing, 16)
        }
    }

    // MARK: Timer card

    private var timerCard: some View {
        VStack(spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Project").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.textMuted)
                projectPicker
                if running, let card = model.state.cardTitle {
                    HStack(spacing: 8) {
                        Image(systemName: "rectangle.stack").font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.green)
                        Text(card).font(.system(size: 13, weight: .medium)).lineLimit(1).truncationMode(.tail)
                    }
                    .padding(.top, 4)
                    .help("Tracking on the board card “\(card)”")
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("Card: \(card)")
                }
            }

            VStack(spacing: 6) {
                Text(Format.timer(model.state.elapsedSeconds))
                    .font(.system(size: 52, weight: .semibold))
                    .monospacedDigit()
                    .tracking(-1.5)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .foregroundStyle(running ? Theme.text : Theme.textDim)
                    .accessibilityIdentifier("timer")
                HStack(spacing: 6) {
                    if running && model.state.idle == nil { PulseDot() }
                    Text(statusText).font(.system(size: 13)).foregroundStyle(Theme.textMuted)
                }
            }
            .padding(.vertical, 4)

            Button(action: model.toggle) {
                HStack(spacing: 10) {
                    Image(systemName: running ? "stop.fill" : "play.fill").font(.system(size: 13))
                    Text(running ? "Stop" : "Start tracking")
                }
            }
            .buttonStyle(FilledButtonStyle(background: running ? Theme.text : Theme.green, foreground: running ? Theme.bg : Theme.onGreen))
            .disabled(model.state.idle != nil)
            .padding(.bottom, -8)

            Button { model.manualFormOpen = true } label: {
                HStack(spacing: 6) {
                    Image(systemName: "plus").font(.system(size: 11, weight: .bold))
                    Text("Add manual time")
                }
            }
            .buttonStyle(GhostButtonStyle(foreground: Theme.textMuted, height: 34, alignment: .center))
            .help("Add time worked away from this computer")
            .disabled(model.state.idle != nil)
            .padding(.bottom, -8)

            if let meeting = model.meetingTitle {
                MeetingInProgress(title: meeting)
            } else if model.meetEnabled {
                Button { model.requestMeeting() } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "video.fill").font(.system(size: 11, weight: .semibold))
                        Text("Start meeting")
                    }
                }
                .buttonStyle(GhostButtonStyle(foreground: Theme.link, height: 34, alignment: .center))
                .help("Open a video meeting — screen share, webcam and mic")
                .padding(.bottom, -8)
            }
        }
        .padding(20)
        .background(running ? Theme.runningBg : Theme.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(running ? Theme.runningBorder : Theme.border))
        .animation(.easeInOut(duration: 0.2), value: running)
    }

    private var statusText: String {
        if model.state.idle != nil { return "Paused while you were away" }
        guard running else { return "Ready when you are" }
        guard let startedAt else { return "Tracking" }
        return "Tracking since \(startedAt.formatted(date: .omitted, time: .shortened))"
    }

    private var projectPicker: some View {
        Menu {
            Picker("Project", selection: $model.selectedProjectId) {
                Text("No project").tag("")
                ForEach(model.projects) { p in Text(p.name).tag(p.id) }
            }
            .pickerStyle(.inline)
            .labelsHidden()
        } label: {
            HStack(spacing: 11) {
                Circle().fill(selectedProject.map { Color(hex: $0.color) } ?? Theme.textDim).frame(width: 9, height: 9)
                Text(selectedProject?.name ?? "No project")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Spacer(minLength: 8)
                Image(systemName: "chevron.down").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.textMuted)
            }
            .padding(.horizontal, 14)
            .frame(height: 44)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.borderStrong))
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .accessibilityLabel("Project")
        .onChange(of: model.selectedProjectId) { model.projectChanged() }
    }

    // MARK: Stats, privacy

    private var stats: some View {
        HStack(spacing: 0) {
            StatCell(label: "Today", value: Format.hm(model.state.todaySeconds))
            Rectangle().fill(Theme.divider).frame(width: 1)
            StatCell(label: "This month", value: Format.hm(model.state.monthSeconds))
            Rectangle().fill(Theme.divider).frame(width: 1)
            StatCell(label: "Activity", value: model.state.activityPct.map { "\($0)%" } ?? "—")
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
    }

    private var privacy: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "shield").font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.textMuted).padding(.top, 1)
            Text(privacyText)
                .font(.system(size: 12))
                .lineSpacing(3)
                .foregroundStyle(Theme.textMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
    }

    var privacyText: String {
        let s = model.settings
        let shots = s.screenshotsEnabled
            ? "\(s.screenshotBlur == "none" ? "Screenshot" : "Blurred screenshot") every ~\(Int(s.screenshotIntervalMin)) min."
            : "Screenshots off."
        let apps = s.trackApps ? (s.trackUrls ? "Apps & sites tracked." : "Apps tracked.") : "Apps not tracked."
        return "\(shots) \(apps) Keystrokes counted, never recorded."
    }

    private func manualNotice(_ result: ManualTimeResult) -> some View {
        let (title, seconds, project): (String, Int, String?) = {
            switch result {
            case .added(let s, let p): return ("Manual time added", s, p)
            case .pending(let s, let p): return ("Manual time sent for approval", s, p)
            case .failed, .overlaps: return ("", 0, nil)
            }
        }()
        let pending: Bool = { if case .pending = result { return true } else { return false } }()
        let message = "\(Format.duration(seconds)) on \(project ?? "no project")." + (pending ? " It counts once a manager approves it." : "")
        return Notice(title: title, message: message,
                      tint: pending ? Theme.amber : Theme.green,
                      background: pending ? Theme.amberBg : Theme.runningBg,
                      border: pending ? Theme.amberBorder : Theme.runningBorder)
            .overlay(alignment: .topTrailing) {
                Button { model.manualNotice = nil } label: {
                    Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.textMuted)
                        .frame(width: 24, height: 24)
                }
                .buttonStyle(.plain)
                .padding(6)
                .accessibilityLabel("Dismiss")
            }
            .accessibilityIdentifier("manualNotice")
    }

    private var screenRecordingWarning: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Screenshots are paused").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.amber)
            Text("Screen Recording is not allowed for WorkPulse. After switching it on, quit and reopen WorkPulse.")
                .font(.system(size: 12)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
            Button("Allow Screen Recording…") { Sensors.requestScreenRecordingPermission() }
                .buttonStyle(LinkButtonStyle(size: 12))
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.amberBg, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.amberBorder))
    }
}

// MARK: - Manual time

/// "Add manual time": time worked away from this computer, logged with a note.
struct ManualTimeView: View {
    @EnvironmentObject var model: AppModel
    @State private var projectId = ""
    @State private var day = Date()
    @State private var from = Date()
    @State private var to = Date()
    @State private var note = ""
    @State private var error: String?
    @State private var sending = false
    /// Existing entries the time clashes with, shown for confirmation before they are replaced.
    @State private var conflicts: [EntryConflict]?
    @State private var formHeight: CGFloat = 500

    /// Leaves room for the menu bar and the header above the fields.
    private static var maxFormHeight: CGFloat { max(300, (NSScreen.main?.visibleFrame.height ?? 800) - 110) }

    private var project: Project? { model.projects.first { $0.id == projectId } }

    /// Minutes between the two clock times (negative when the end is before the start).
    private var minutes: Int {
        let cal = Calendar.current
        let a = cal.dateComponents([.hour, .minute], from: from), b = cal.dateComponents([.hour, .minute], from: to)
        return ((b.hour ?? 0) * 60 + (b.minute ?? 0)) - ((a.hour ?? 0) * 60 + (a.minute ?? 0))
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button { model.manualFormOpen = false } label: {
                    Image(systemName: "chevron.left").font(.system(size: 14, weight: .bold))
                }
                .buttonStyle(GhostButtonStyle(foreground: Theme.icon, height: 32, alignment: .center))
                .frame(width: 32)
                .accessibilityLabel("Back")
                VStack(alignment: .leading, spacing: 2) {
                    Text("Add manual time").font(.system(size: 15, weight: .semibold))
                    Text("Time worked away from this computer").font(.system(size: 12)).foregroundStyle(Theme.textMuted)
                }
                Spacer(minLength: 0)
            }
            .padding(EdgeInsets(top: 18, leading: 14, bottom: 14, trailing: 20))

            ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Project").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.textMuted)
                    Menu {
                        Picker("Project", selection: $projectId) {
                            Text("No project").tag("")
                            ForEach(model.projects) { p in Text(p.name).tag(p.id) }
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                    } label: {
                        HStack(spacing: 11) {
                            Circle().fill(project.map { Color(hex: $0.color) } ?? Theme.textDim).frame(width: 9, height: 9)
                            Text(project?.name ?? "No project").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.text).lineLimit(1)
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.down").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.textMuted)
                        }
                        .padding(.horizontal, 12)
                        .frame(height: 40)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.borderStrong))
                        .contentShape(Rectangle())
                    }
                    .menuStyle(.button)
                    .buttonStyle(.plain)
                    .menuIndicator(.hidden)
                    .accessibilityLabel("Project")
                }

                LabeledField("Date") {
                    DatePicker("", selection: $day, in: ...Date(), displayedComponents: .date)
                        .datePickerStyle(.field)
                        .labelsHidden()
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                HStack(spacing: 10) {
                    LabeledField("From") {
                        DatePicker("", selection: $from, displayedComponents: .hourAndMinute)
                            .datePickerStyle(.field).labelsHidden().frame(maxWidth: .infinity, alignment: .leading)
                    }
                    LabeledField("To") {
                        DatePicker("", selection: $to, displayedComponents: .hourAndMinute)
                            .datePickerStyle(.field).labelsHidden().frame(maxWidth: .infinity, alignment: .leading)
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("Note").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.textMuted)
                    TextField("", text: $note, prompt: Text("What did you work on?"), axis: .vertical)
                        .textFieldStyle(.plain)
                        .font(.system(size: 14))
                        .lineLimit(3...5)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.borderStrong))
                        .accessibilityLabel("Note")
                }

                HStack(spacing: 6) {
                    Image(systemName: "clock").font(.system(size: 12, weight: .medium))
                    Text(minutes > 0 ? "Duration \(Format.duration(minutes * 60))" : "The end time must be after the start time")
                }
                .font(.system(size: 12))
                .foregroundStyle(minutes > 0 ? Theme.textMuted : Theme.amber)

                if let error {
                    Text(error).font(.system(size: 13)).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("manualError")
                }
                if let conflicts { overlapWarning(conflicts) }

                HStack(spacing: 8) {
                    Button("Cancel") { model.manualFormOpen = false }
                        .buttonStyle(GhostButtonStyle(height: 44, alignment: .center, bordered: true, radius: 10, weight: .semibold))
                    Button(sending ? "Adding…" : conflicts == nil ? "Add time" : "Replace time") { submit(overwrite: conflicts != nil) }
                        .buttonStyle(FilledButtonStyle(height: 44, fontSize: 14))
                        .disabled(sending || minutes <= 0 || note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 20)
            .background(GeometryReader { g in Color.clear.preference(key: FormHeightKey.self, value: g.size.height) })
            }
            // The overlap picture makes the form tall: on a small screen it scrolls instead of
            // running off the bottom.
            .scrollBounceBehavior(.basedOnSize)
            .frame(height: min(formHeight, Self.maxFormHeight))
            .onPreferenceChange(FormHeightKey.self) { formHeight = $0 }
        }
        .onAppear(perform: prefill)
        // Changing the time or project asks again.
        .onChange(of: from) { conflicts = nil }
        .onChange(of: to) { conflicts = nil }
        .onChange(of: day) { conflicts = nil }
    }

    private func overlapWarning(_ list: [EntryConflict]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("This time overlaps with time already recorded").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.amber)
            Text("Saving it replaces the overlapping part:").font(.system(size: 12)).foregroundStyle(Theme.text)
            if let (start, end) = clockRange() {
                OverlapPreview(plan: OverlapPlan(start: start, end: end, conflicts: list))
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.amberBg, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.amberBorder))
        .accessibilityIdentifier("manualOverlap")
    }

    /// The chosen day at the From / To clock times, as Unix seconds.
    private func clockRange() -> (Double, Double)? {
        let cal = Calendar.current
        func at(_ time: Date) -> Double? {
            let t = cal.dateComponents([.hour, .minute], from: time)
            return cal.date(bySettingHour: t.hour ?? 0, minute: t.minute ?? 0, second: 0, of: day)?.timeIntervalSince1970
        }
        guard let a = at(from), let b = at(to), b > a else { return nil }
        return (a, b)
    }

    /// Starts from the last hour on the current project, on 5-minute steps.
    private func prefill() {
        projectId = model.selectedProjectId
        let now = Date()
        let step = 5 * 60.0
        let end = Date(timeIntervalSince1970: (now.timeIntervalSince1970 / step).rounded(.down) * step)
        let start = end.addingTimeInterval(-3600)
        if Calendar.current.isDate(start, inSameDayAs: end) {
            (day, from, to) = (end, start, end)
        } else {
            (day, from, to) = (end, Calendar.current.startOfDay(for: end), end)
        }
    }

    private func submit(overwrite: Bool) {
        error = nil
        sending = true
        Task {
            let result = await model.addManualTime(projectId: projectId, day: day, from: from, to: to, note: note, overwrite: overwrite)
            sending = false
            switch result {
            case .failed(let message): error = message; conflicts = nil
            case .overlaps(let list): conflicts = list
            default: conflicts = nil
            }
        }
    }
}

private struct FormHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// Before / after picture of manual time over recorded time: two bars on the same time scale,
/// then what happens to each entry in words, and the total.
struct OverlapPreview: View {
    let plan: OverlapPlan

    private static func time(_ t: Double) -> String {
        Date(timeIntervalSince1970: t).formatted(date: .omitted, time: .shortened)
    }
    private static func range(_ s: OverlapPlan.Span) -> String { "\(time(s.start))–\(time(s.end))" }
    private static func color(_ source: String) -> Color {
        switch source {
        case "tracker": return Color(hex: "#6B7280")
        case "new": return Theme.accent
        default: return Color(hex: "#3B82F6")
        }
    }
    private static func kind(_ source: String) -> String { source == "tracker" ? "tracked" : "manual" }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Now").font(.system(size: 11)).foregroundStyle(Theme.textMuted)
                bar { width in
                    ForEach(plan.changes) { c in segment(c.span, Self.color(c.entry.source), width) }
                    ForEach(plan.changes) { c in hatch(c.replaced, width) }
                    ForEach(plan.changes) { c in label(c.span, width) }
                }
                Text("After saving").font(.system(size: 11)).foregroundStyle(Theme.textMuted).padding(.top, 2)
                bar { width in
                    ForEach(Array(plan.after.enumerated()), id: \.offset) { _, p in
                        segment(p.span, Self.color(p.source), width)
                        label(p.span, width)
                    }
                }
                HStack {
                    Text(Self.time(plan.from))
                    Spacer()
                    Text(Self.time(plan.to))
                }
                .font(.system(size: 10)).foregroundStyle(Theme.textMuted)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Before and after saving")

            HStack(spacing: 10) {
                legend(Self.color("tracker"), "Tracked")
                legend(Self.color("manual"), "Manual")
                legend(Theme.accent, "Yours")
                HStack(spacing: 4) {
                    HatchShape().fill(Color.red.opacity(0.85)).frame(width: 9, height: 9)
                        .background(Color.red.opacity(0.3)).clipShape(RoundedRectangle(cornerRadius: 2))
                    Text("Replaced")
                }
            }
            .font(.system(size: 10)).foregroundStyle(Theme.textMuted)

            VStack(alignment: .leading, spacing: 3) {
                ForEach(plan.changes) { c in
                    Text(changeLine(c)).fixedSize(horizontal: false, vertical: true)
                }
                Text("**\(Self.range(plan.new))** your manual time → added")
            }
            .font(.system(size: 12)).foregroundStyle(Theme.text)

            Text("Total for this period: **\(Format.duration(Int(plan.secondsBefore)))** now → **\(Format.duration(Int(plan.secondsAfter)))** after saving. The \(Format.duration(Int(plan.secondsReplaced))) that overlaps is counted once, as manual time.")
                .font(.system(size: 12)).foregroundStyle(Theme.textSoft).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func changeLine(_ c: OverlapPlan.Change) -> AttributedString {
        let head = "**\(Self.range(c.span))** \(Self.kind(c.entry.source))\(c.entry.projectName.map { " · \($0)" } ?? "")\(c.entry.status == "pending" ? " · pending" : "") → "
        let tail: String
        switch c.result {
        case .removed: tail = "removed (fully covered)"
        case .trimmed: tail = "keeps **\(Self.range(c.keep[0]))**"
        case .split: tail = "split into **\(Self.range(c.keep[0]))** and **\(Self.range(c.keep[1]))**"
        }
        return (try? AttributedString(markdown: head + tail)) ?? AttributedString(head + tail)
    }

    private func x(_ t: Double, _ width: CGFloat) -> CGFloat {
        let span = max(plan.to - plan.from, 1)
        return CGFloat((t - plan.from) / span) * width
    }

    private func bar<C: View>(@ViewBuilder _ content: @escaping (CGFloat) -> C) -> some View {
        GeometryReader { geo in
            ZStack(alignment: .topLeading) { content(geo.size.width) }
        }
        .frame(height: 20)
        .background(Theme.surface)
        .clipShape(RoundedRectangle(cornerRadius: 5))
        .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Theme.borderStrong))
    }

    private func segment(_ s: OverlapPlan.Span, _ color: Color, _ width: CGFloat) -> some View {
        Rectangle().fill(color).frame(width: max(1, x(s.end, width) - x(s.start, width)), height: 20).offset(x: x(s.start, width))
    }

    private func hatch(_ s: OverlapPlan.Span, _ width: CGFloat) -> some View {
        HatchShape().fill(Color.red.opacity(0.85))
            .background(Color.red.opacity(0.3))
            .frame(width: max(1, x(s.end, width) - x(s.start, width)), height: 20).clipped()
            .offset(x: x(s.start, width))
    }

    /// The time range inside the bar, when it fits (the list below always has it).
    @ViewBuilder
    private func label(_ s: OverlapPlan.Span, _ width: CGFloat) -> some View {
        let w = x(s.end, width) - x(s.start, width)
        if w >= 110 {
            Text(Self.range(s)).font(.system(size: 10, weight: .semibold)).foregroundStyle(.white)
                .shadow(color: .black.opacity(0.6), radius: 1, y: 1).lineLimit(1)
                .frame(width: w, height: 20).offset(x: x(s.start, width))
        }
    }

    private func legend(_ color: Color, _ text: String) -> some View {
        HStack(spacing: 4) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 9, height: 9)
            Text(text)
        }
    }
}

/// Diagonal stripes, for the part of an entry that gets replaced.
struct HatchShape: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let step: CGFloat = 6
        var x = -rect.height
        while x < rect.width {
            p.move(to: CGPoint(x: x, y: rect.height))
            p.addLine(to: CGPoint(x: x + rect.height, y: 0))
            p.addLine(to: CGPoint(x: x + rect.height + step / 2, y: 0))
            p.addLine(to: CGPoint(x: x + step / 2, y: rect.height))
            p.closeSubpath()
            x += step
        }
        return p
    }
}

struct PulseDot: View {
    @State private var dim = false
    var body: some View {
        Circle().fill(Theme.green).frame(width: 8, height: 8)
            .opacity(dim ? 0.35 : 1)
            .onAppear {
                withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { dim = true }
            }
            .accessibilityHidden(true)
    }
}

/// "Idle for 12 min — Keep / Discard": the question itself, shared by the popover dialog and the
/// small idle window.
struct IdlePrompt: View {
    @EnvironmentObject var model: AppModel
    let idle: IdleInfo
    /// Name the project in the question (the idle window already shows it in its title bar).
    var mentionProject = true

    private var question: String {
        let since = idle.since.formatted(date: .omitted, time: .shortened)
        if mentionProject, let project = model.currentProjectName {
            return "No activity since \(since). Keep this time on \(project)?"
        }
        return "No activity since \(since). Keep this time?"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "clock")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.amber)
                    .frame(width: 36, height: 36)
                    .background(Theme.amberTile, in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Idle for \(idle.minutes) min").font(.system(size: 15, weight: .semibold))
                    Text(question)
                        .font(.system(size: 13))
                        .lineSpacing(3)
                        .foregroundStyle(Theme.textSoft)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 8) {
                Button {
                    Task { await model.stop() }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "stop.fill").font(.system(size: 10))
                        Text("Stop")
                    }
                }
                .buttonStyle(GhostButtonStyle(foreground: Theme.danger, height: 44, alignment: .center, bordered: true, radius: 10, weight: .semibold))
                .help("Stop the timer at \(idle.since.formatted(date: .omitted, time: .shortened)); the time away is not counted")
                Button("Discard") { model.resolveIdle(keep: false) }
                    .buttonStyle(GhostButtonStyle(height: 44, alignment: .center, bordered: true, radius: 10, weight: .semibold))
                    .help("Drop the time away and keep tracking")
                Button("Keep") { model.resolveIdle(keep: true) }
                    .buttonStyle(FilledButtonStyle(background: Theme.text, foreground: Theme.bg, height: 44, fontSize: 14))
                    .keyboardShortcut(.defaultAction)
            }
        }
    }
}

/// The idle question as a dialog over the dimmed tracker (menu bar popover).
struct IdleOverlay: View {
    let idle: IdleInfo

    var body: some View {
        ZStack {
            Color(hex: "#0A0A0C").opacity(0.62)
            IdlePrompt(idle: idle)
                .padding(18)
                .frame(maxWidth: 300)
                .background(Theme.surfaceRaised, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.borderStrong))
                .shadow(color: .black.opacity(0.5), radius: 20, y: 16)
                .padding(20)
        }
        .accessibilityAddTraits(.isModal)
    }
}

/// The small floating window that appears when the user comes back from being away.
struct IdleWindowView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "record.circle").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.accent)
                Text("WorkPulse").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.textSoft)
                Spacer(minLength: 8)
                Text([model.currentProjectName, Format.timer(model.state.elapsedSeconds)].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 12))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textMuted)
                    .lineLimit(1)
            }
            .padding(.horizontal, 14)
            .frame(height: 36)
            Rectangle().fill(Color(hex: "#2F2F35")).frame(height: 1)
            if let idle = model.state.idle {
                IdlePrompt(idle: idle, mentionProject: false).padding(16)
            }
        }
        .frame(width: Theme.width)
        .foregroundStyle(Theme.text)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.borderStrong))
        .environment(\.colorScheme, .dark)
    }
}

struct StatCell: View {
    let label: String
    let value: String
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.system(size: 12)).foregroundStyle(Theme.textMuted).lineLimit(1)
            Text(value).font(.system(size: 16, weight: .semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 14)
        .accessibilityElement(children: .combine)
    }
}

struct SyncStatus: View {
    let online: Bool
    let queued: Int
    var syncing = false

    private var color: Color { !online ? Theme.danger : queued > 0 || syncing ? Theme.amber : Theme.green }
    private var label: String {
        if syncing { return "Syncing…" }
        return online ? (queued > 0 ? "Syncing \(queued)" : "Synced") : "Offline"
    }

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(label).font(.system(size: 12)).foregroundStyle(Theme.textMuted).lineLimit(1)
        }
        .fixedSize()
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// Bottom bar: version + update state on the left, the screen's own actions on the right.
struct Footer<Actions: View>: View {
    @ViewBuilder let actions: Actions

    var body: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Theme.border).frame(height: 1)
            HStack(spacing: 12) {
                VersionLine()
                Spacer(minLength: 8)
                actions
            }
            .padding(.horizontal, 20)
            .frame(minHeight: 52)
        }
    }
}

struct VersionLine: View {
    @EnvironmentObject var updater: Updater

    var body: some View {
        HStack(spacing: 4) {
            Text(updater.currentVersion == "dev" ? "Dev build" : "v\(updater.currentVersion)").foregroundStyle(Theme.textMuted)
            switch updater.status {
            case .checking: Text("· Checking…").foregroundStyle(Theme.textMuted)
            case .upToDate: (Text("· ").foregroundStyle(Theme.textMuted) + Text("Up to date").foregroundStyle(Theme.green))
            case .available: (Text("· ").foregroundStyle(Theme.textMuted) + Text("Update available").foregroundStyle(Theme.link))
            case .installing: Text("· Installing…").foregroundStyle(Theme.textMuted)
            default: EmptyView()
            }
        }
        .font(.system(size: 12))
        .lineLimit(1)
        .help("Version \(updater.currentVersion) (build \(updater.currentBuild))")
    }
}

/// Shown when a verified update can be installed (or while it installs / failed).
struct UpdateBanner: View {
    @EnvironmentObject var updater: Updater
    @EnvironmentObject var model: AppModel

    var body: some View {
        switch updater.status {
        case .available(let m):
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: "arrow.down.circle.fill").foregroundStyle(Theme.link)
                    Text("WorkPulse \(m.version) is available").font(.system(size: 14, weight: .semibold))
                }
                if let notes = m.notes, !notes.isEmpty {
                    Text(notes).font(.system(size: 12)).foregroundStyle(Theme.textMuted).fixedSize(horizontal: false, vertical: true)
                }
                if model.state.running {
                    Text("The timer will stop and your time is saved before restarting.")
                        .font(.system(size: 12)).foregroundStyle(Theme.textMuted).fixedSize(horizontal: false, vertical: true)
                }
                Button("Install & Restart") { Task { await updater.install() } }
                    .buttonStyle(FilledButtonStyle(background: Theme.link, foreground: Theme.onLink, height: 36, fontSize: 13))
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.infoBg, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.infoBorder))
        case .installing(let m):
            HStack(spacing: 10) {
                ProgressView().controlSize(.small)
                Text("Installing WorkPulse \(m.version)…").font(.system(size: 13))
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.infoBg, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.infoBorder))
        case .failed(let msg):
            Text(msg)
                .font(.system(size: 12))
                .foregroundStyle(Theme.danger)
                .fixedSize(horizontal: false, vertical: true)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.dangerBg, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.dangerBorder))
        default:
            EmptyView()
        }
    }
}

/// Shown in the timer card while a call is joining or under way: a small card naming the
/// meeting, with Open (back to its window) and Leave side by side.
private struct MeetingInProgress: View {
    @EnvironmentObject var model: AppModel
    let title: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "video.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.link)
                .frame(width: 30, height: 30)
                .background(Theme.infoBg, in: Circle())
                .overlay(alignment: .topTrailing) {
                    Circle().fill(Theme.danger).frame(width: 8, height: 8)
                        .overlay(Circle().strokeBorder(Theme.runningBg, lineWidth: 1.5))
                }
            VStack(alignment: .leading, spacing: 1) {
                Text("In meeting").font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.textMuted)
                Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.text)
                    .lineLimit(1).truncationMode(.tail)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button("Open") { model.requestMeeting() }
                .buttonStyle(PillButtonStyle(foreground: Theme.link, background: Theme.infoBg, border: Theme.infoBorder))
                .help("Return to the meeting window")
            Button("Leave") { model.leaveMeeting() }
                .buttonStyle(PillButtonStyle(foreground: Theme.danger, background: Theme.dangerBg, border: Theme.dangerBorder))
                .help("Leave the meeting")
        }
        .padding(10)
        .background(Theme.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.border))
        .padding(.top, 4)
    }
}

/// A compact rounded button for actions inside a card.
private struct PillButtonStyle: ButtonStyle {
    let foreground: Color
    let background: Color
    let border: Color

    func makeBody(configuration: Configuration) -> some View {
        Styled(configuration: configuration, style: self)
    }

    private struct Styled: View {
        let configuration: Configuration
        let style: PillButtonStyle
        @State private var hovering = false

        var body: some View {
            configuration.label
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(style.foreground)
                .padding(.horizontal, 12)
                .frame(height: 30)
                .background {
                    let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
                    shape.fill(style.background)
                    shape.fill(Color.white.opacity(configuration.isPressed ? 0.04 : hovering ? 0.07 : 0))
                    shape.strokeBorder(style.border, lineWidth: 1)
                }
                .contentShape(RoundedRectangle(cornerRadius: 8))
                .onHover { hovering = $0 }
        }
    }
}

/// Menu bar item: an icon, plus the running timer.
///
/// The menu bar ignores SwiftUI font modifiers on its label, so `.monospacedDigit()` had no
/// effect and the item changed width as the seconds ticked. The running timer is therefore drawn
/// into a template image with monospaced digits and a fixed width, so the item never shifts.
struct MenuBarLabel: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        if model.state.running {
            Image(nsImage: MenuBarClock.image(model.menuBarTitle))
                .accessibilityLabel("Tracking \(model.menuBarTitle)")
        } else {
            Image(systemName: model.state.idle != nil ? "pause.circle" : "record.circle")
        }
    }
}

enum MenuBarClock {
    private static let font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
    private static let icon = NSImage(systemSymbolName: "record.circle", accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: NSFont.systemFontSize - 1, weight: .regular))

    /// Width reserved for the text: the widest a clock with this many digits can get, so the item
    /// only ever grows once (at 10 hours), never tick by tick.
    static func textWidth(for text: String) -> CGFloat {
        let template = String(text.map { $0.isNumber ? "0" : $0 })
        return ceil((template as NSString).size(withAttributes: [.font: font]).width)
    }

    static func image(_ text: String) -> NSImage {
        let height: CGFloat = 18, gap: CGFloat = 4
        let iconSize = icon?.size ?? .zero
        let width = ceil(iconSize.width) + gap + textWidth(for: text)
        let image = NSImage(size: NSSize(width: width, height: height), flipped: false) { _ in
            icon?.draw(in: NSRect(x: 0, y: (height - iconSize.height) / 2, width: iconSize.width, height: iconSize.height))
            let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: NSColor.black]
            let size = (text as NSString).size(withAttributes: attrs)
            (text as NSString).draw(at: NSPoint(x: ceil(iconSize.width) + gap, y: (height - size.height) / 2), withAttributes: attrs)
            return true
        }
        image.isTemplate = true // takes the menu bar's colour in light and dark mode
        return image
    }
}

extension Color {
    init(hex: String?) {
        guard let hex, hex.count == 7, let v = Int(hex.dropFirst(), radix: 16) else {
            self = .gray
            return
        }
        self = Color(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}
