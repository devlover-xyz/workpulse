import SwiftUI
import WorkPulseCore

struct ContentView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        VStack(spacing: 12) {
            UpdateBanner()
            switch model.screen {
            case .login: LoginView()
            case .tracker: TrackerView()
            }
        }
        .padding(18)
        .frame(width: 340)
    }
}

struct Brand: View {
    var size: CGFloat = 18
    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "record.circle").foregroundStyle(.indigo)
            Text("WorkPulse").fontWeight(.bold)
        }
        .font(.system(size: size))
    }
}

struct LoginView: View {
    @EnvironmentObject var model: AppModel
    @State private var email = ""
    @State private var password = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Brand(size: 22)
            Text("Sign in to start tracking your work time.").font(.callout).foregroundStyle(.secondary)
            if let notice = model.signOutNotice {
                VStack(alignment: .leading, spacing: 2) {
                    Text("You have been signed out").fontWeight(.semibold)
                    Text(notice).fixedSize(horizontal: false, vertical: true)
                }
                .font(.callout)
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 6))
                .accessibilityIdentifier("signOutNotice")
            }
            LabeledField("Server URL") { TextField("http://localhost:4000", text: $model.serverURL).textContentType(.URL) }
            LabeledField("Email") { TextField("you@company.com", text: $email).textContentType(.username) }
            LabeledField("Password") { SecureField("Password", text: $password).textContentType(.password) }
            if let err = model.loginError {
                Text(err).foregroundStyle(.red).font(.callout)
            }
            Button {
                Task { await model.login(email: email, password: password) }
            } label: {
                Text(model.busy ? "Signing in…" : "Sign in").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .keyboardShortcut(.defaultAction)
            .disabled(model.busy || email.isEmpty || password.isEmpty)
            Divider()
            VersionLine()
            Button("Quit WorkPulse") { NSApp.terminate(nil) }.buttonStyle(.link).font(.callout)
        }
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
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            content.textFieldStyle(.roundedBorder)
        }
    }
}

struct TrackerView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Brand(size: 15)
                    Text("\(model.user?.name ?? "") · \(model.org?.name ?? "")").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                SyncPill(online: model.state.online, queued: model.state.queued)
            }

            VStack(spacing: 10) {
                Picker("Project", selection: $model.selectedProjectId) {
                    Text("No project").tag("")
                    ForEach(model.projects) { p in
                        HStack {
                            Circle().fill(Color(hex: p.color)).frame(width: 8, height: 8)
                            Text(p.name)
                        }.tag(p.id)
                    }
                }
                .onChange(of: model.selectedProjectId) { model.projectChanged() }

                Text(Format.clock(model.state.elapsedSeconds))
                    .font(.system(size: 44, weight: .light, design: .rounded))
                    .monospacedDigit()
                    .accessibilityIdentifier("timer")

                Button(action: model.toggle) {
                    Text(model.state.running ? "Stop" : "Start")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(model.state.running ? .red : .green)
                .controlSize(.large)
                .disabled(model.state.idle != nil)
            }
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 12).fill(.background.secondary))

            HStack(spacing: 8) {
                StatBox(label: "Today", value: Format.hm(model.state.todaySeconds))
                StatBox(label: "This month", value: Format.hm(model.state.monthSeconds))
                StatBox(label: "Activity", value: model.state.activityPct.map { "\($0)%" } ?? "–")
            }

            if let idle = model.state.idle {
                IdlePrompt(idle: idle)
            }

            Text(privacyText).font(.caption2).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)

            if model.settings.screenshotsEnabled && !Sensors.hasScreenRecordingPermission {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Screenshots are paused: Screen Recording is not allowed for WorkPulse.")
                        .font(.caption).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
                    Button("Allow Screen Recording…") { Sensors.requestScreenRecordingPermission() }
                        .buttonStyle(.link).font(.caption)
                    Text("After switching it on, quit and reopen WorkPulse.")
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }

            Divider()
            VersionLine()
            HStack {
                Button("Open dashboard", action: model.openDashboard)
                Spacer()
                Button("Sign out") { Task { await model.logout() } }
                Button("Quit") { NSApp.terminate(nil) }
            }
            .buttonStyle(.link)
            .font(.callout)
        }
    }

    var privacyText: String {
        let s = model.settings
        return [
            s.screenshotsEnabled ? "Screenshots every ~\(Int(s.screenshotIntervalMin)) min\(s.screenshotBlur == "none" ? "" : " (\(s.screenshotBlur) blur)")" : "Screenshots off",
            s.trackApps ? (s.trackUrls ? "Apps & websites tracked" : "Apps tracked") : "Apps not tracked",
            "Keystrokes are counted, never recorded.",
        ].joined(separator: " · ")
    }
}

struct IdlePrompt: View {
    @EnvironmentObject var model: AppModel
    let idle: IdleInfo

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("You were away", systemImage: "moon.zzz.fill").font(.headline)
            Text("No keyboard or mouse activity since \(idle.since.formatted(date: .omitted, time: .shortened)) (\(idle.minutes) min). Keep this time?")
                .font(.callout)
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Keep time") { model.resolveIdle(keep: true) }.frame(maxWidth: .infinity)
                Button("Discard", role: .destructive) { model.resolveIdle(keep: false) }.frame(maxWidth: .infinity)
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.yellow.opacity(0.2)))
    }
}

struct StatBox: View {
    let label: String
    let value: String
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.headline).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10).fill(.background.secondary))
    }
}

struct SyncPill: View {
    let online: Bool
    let queued: Int
    var body: some View {
        Text(online ? (queued > 0 ? "Syncing \(queued)" : "Synced") : "Offline · \(queued) queued")
            .font(.caption2.weight(.medium))
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(Capsule().fill(online ? Color.green.opacity(0.18) : Color.red.opacity(0.18)))
            .foregroundStyle(online ? Color.green : Color.red)
    }
}

/// Menu bar item: an icon, plus the running timer.
struct MenuBarLabel: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        if model.state.running {
            Text("◉ \(model.menuBarTitle)").monospacedDigit()
        } else {
            Image(systemName: model.state.idle != nil ? "pause.circle" : "record.circle")
        }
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

/// Shown at the top when a verified update can be installed (or while it installs / failed).
struct UpdateBanner: View {
    @EnvironmentObject var updater: Updater
    @EnvironmentObject var model: AppModel

    var body: some View {
        switch updater.status {
        case .available(let m):
            VStack(alignment: .leading, spacing: 6) {
                Label("WorkPulse \(m.version) is available", systemImage: "arrow.down.circle.fill").font(.headline)
                if let notes = m.notes, !notes.isEmpty {
                    Text(notes).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                if model.state.running {
                    Text("The timer will stop and your time is saved before restarting.").font(.caption2).foregroundStyle(.secondary)
                }
                Button("Install & Restart") { Task { await updater.install() } }
                    .buttonStyle(.borderedProminent).controlSize(.small)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(RoundedRectangle(cornerRadius: 10).fill(Color.blue.opacity(0.15)))
        case .installing(let m):
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Installing WorkPulse \(m.version)…").font(.callout)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(RoundedRectangle(cornerRadius: 10).fill(Color.blue.opacity(0.15)))
        case .failed(let msg):
            Text(msg).font(.caption).foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading)
        default:
            EmptyView()
        }
    }
}

struct VersionLine: View {
    @EnvironmentObject var updater: Updater

    var body: some View {
        HStack(spacing: 6) {
            Text("Version \(updater.currentVersion) (\(updater.currentBuild))").font(.caption2).foregroundStyle(.secondary)
            Spacer()
            switch updater.status {
            case .checking: ProgressView().controlSize(.mini)
            case .upToDate: Text("Up to date").font(.caption2).foregroundStyle(.green)
            default: EmptyView()
            }
            if updater.isSupported {
                Button("Check for updates") { Task { await updater.check() } }.buttonStyle(.link).font(.caption2)
            }
        }
    }
}
