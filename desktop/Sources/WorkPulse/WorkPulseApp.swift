import AppKit
import Combine
import SwiftUI
import WorkPulseCore

@main
struct WorkPulseApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        MenuBarExtra {
            ContentView().environmentObject(delegate.model).environmentObject(delegate.updater)
        } label: {
            MenuBarLabel().environmentObject(delegate.model)
        }
        .menuBarExtraStyle(.window)
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let model = AppModel()
    let updater = Updater()
    private lazy var meetModel = MeetModel(mint: { [model] project, room in
        try await model.meetToken(project: project, room: room)
    })
    private var window: NSWindow?
    private var meetWindow: NSWindow?
    private var meetWatch: AnyCancellable?
    private var idleWindow: NSPanel?
    private var idleWatch: AnyCancellable?
    private var boot: Task<Void, Never>?
    /// The end-to-end suite normally runs without windows; WP_E2E_WINDOWS=1 shows them.
    private let showsWindowsUnderTest = ProcessInfo.processInfo.environment["WP_E2E_WINDOWS"] == "1"
    private var automation: AutomationHook?
    private var terminating = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory) // menu bar app: no Dock icon
        // Developer aid: render the meeting screens to PNG files and quit (see MeetSnapshot).
        if let folder = ProcessInfo.processInfo.environment["WP_MEET_SNAPSHOT"] {
            MeetSnapshot.run(into: folder, app: model)
            return
        }
        // The idle window follows the tracker state: it appears when the timer goes idle and goes
        // away as soon as the question is answered (here or in the popover). `$state` fires just
        // before the new value is stored, so act on the next main-queue turn, when the view has it.
        idleWatch = model.$state.map { $0.idle != nil }.removeDuplicates().sink { [weak self] idle in
            DispatchQueue.main.async {
                if idle { self?.showIdleWindow() } else { self?.idleWindow?.orderOut(nil) }
            }
        }
        automation = AutomationHook(model: model, updater: updater, openURL: { [weak self] in self?.open($0) },
                                    idleWindowSize: { [weak self] in self?.idleWindowSize })
        let headless = automation != nil
        updater.prepareForRestart = { [weak self] in await self?.model.shutdown() }
        if !headless { updater.startAutomaticChecks() }
        model.onNeedsWindow = { [weak self] in self?.showWindow() }
        model.onOpenMeeting = { [weak self] link in self?.showMeetWindow(link) }
        model.onLeaveMeeting = { [weak self] confirm in self?.leaveMeeting(confirm: confirm) }
        boot = Task {
            await model.boot()
            // First run: open the sign-in window so people don't have to find the menu bar icon.
            if !headless && model.screen == .login { showWindow() }
        }
    }

    func applicationWillFinishLaunching(_ notification: Notification) {
        // workpulse:// links ("Start tracking" in the web dashboard), also when they launch the app.
        NSAppleEventManager.shared().setEventHandler(self, andSelector: #selector(handleURLEvent(_:reply:)),
                                                     forEventClass: AEEventClass(kInternetEventClass), andEventID: AEEventID(kAEGetURL))
    }

    @objc private func handleURLEvent(_ event: NSAppleEventDescriptor, reply: NSAppleEventDescriptor) {
        guard let text = event.paramDescriptor(forKeyword: keyDirectObject)?.stringValue, let url = URL(string: text) else { return }
        open(url)
    }

    func open(_ url: URL) {
        // workpulse://meet opens the meeting window; workpulse://start drives the tracker.
        if let meet = MeetLink(url: url) {
            Task {
                await boot?.value
                if model.screen == .tracker { showMeetWindow(meet) } else { showWindow() }
            }
            return
        }
        guard let link = TrackLink(url: url) else { return }
        Task {
            await boot?.value // a link that launched the app waits for the saved session
            await model.open(link)
        }
    }

    /// The meeting window (webcam / mic / screen share). Resizable, dark, separate from the popover
    /// because video needs room to breathe.
    func showMeetWindow(_ link: MeetLink?) {
        if automation != nil { return }
        if meetWatch == nil {
            // Mirror the call state into the popover (Start meeting ↔ Return to meeting / Leave).
            meetWatch = meetModel.$phase.combineLatest(meetModel.$title)
                .map { phase, title in phase == .connecting || phase == .inCall ? (phase == .connecting ? "Joining…" : title) : nil }
                .removeDuplicates()
                .sink { [weak self] in self?.model.meetingTitle = $0 }
        }
        if meetWindow == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 920, height: 640),
                             styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
            w.title = "WorkPulse Meeting"
            w.appearance = NSAppearance(named: .darkAqua)
            w.backgroundColor = NSColor(Theme.bg)
            w.titlebarAppearsTransparent = true
            w.isReleasedWhenClosed = false
            w.contentView = NSHostingView(rootView: MeetView(meet: meetModel).environmentObject(model))
            w.center()
            meetWindow = w
            // Closing the window only hides it: the call keeps going, and the popover shows
            // "In meeting" with Open (brings this window back) and Leave (asks, then hangs up).
        }
        closePopover()
        NSApp.activate(ignoringOtherApps: true)
        if meetWindow?.isMiniaturized == true { meetWindow?.deminiaturize(nil) }
        meetWindow?.makeKeyAndOrderFront(nil)
        meetWindow?.orderFrontRegardless()
        if let link {
            if let project = link.projectId { meetModel.join(project: project) }
            else if let room = link.room { meetModel.join(room: room) }
        }
    }

    /// Hangs up, after asking when the user pressed Leave in the popover (not on sign-out).
    func leaveMeeting(confirm: Bool) {
        guard meetWatch != nil, model.meetingTitle != nil else { return } // no call was ever started
        if confirm {
            closePopover()
            NSApp.activate(ignoringOtherApps: true)
            let alert = NSAlert()
            alert.messageText = "Leave the meeting?"
            alert.informativeText = "Your microphone, camera and screen share will stop for everyone in \"\(model.meetingTitle ?? "the meeting")\"."
            alert.alertStyle = .warning
            alert.addButton(withTitle: "Leave")
            alert.addButton(withTitle: "Cancel")
            alert.buttons.first?.hasDestructiveAction = true
            guard alert.runModal() == .alertFirstButtonReturn else { return }
        }
        meetModel.leave()
        meetWindow?.orderOut(nil)
    }

    /// The menu bar popover stays open after a button press; put it away so the window or
    /// alert that follows is not hidden behind it.
    private func closePopover() {
        let ours: [NSWindow?] = [window, meetWindow, idleWindow]
        for w in NSApp.windows where w.isVisible && !ours.contains(where: { $0 === w }) {
            // Leave the menu bar item itself alone (its window is an NSStatusBarWindow).
            if String(describing: type(of: w)).contains("StatusBar") { continue }
            w.orderOut(nil)
        }
    }

    /// A small floating card asking whether to keep the time the user was away.
    func showIdleWindow() {
        if automation != nil && !showsWindowsUnderTest { return }
        guard model.state.idle != nil else { return }
        if idleWindow == nil {
            let host = NSHostingView(rootView: IdleWindowView().environmentObject(model))
            let p = KeyPanel(contentRect: NSRect(origin: .zero, size: host.fittingSize),
                             styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = true
            p.level = .floating
            p.isMovableByWindowBackground = true
            p.isReleasedWhenClosed = false
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            p.appearance = NSAppearance(named: .darkAqua)
            p.contentView = host
            idleWindow = p
        }
        guard let p = idleWindow, let host = p.contentView else { return }
        host.layoutSubtreeIfNeeded()
        p.setContentSize(host.fittingSize)
        p.center()
        // WorkPulse is a background (menu bar) app: show without being active. The window must not
        // take the keyboard either: the first Return typed in another app would answer "Keep".
        p.orderFrontRegardless()
    }

    /// Size of the idle window while it is on screen (reported to the end-to-end suite).
    var idleWindowSize: NSSize? {
        guard let p = idleWindow, p.isVisible else { return nil }
        return p.frame.size
    }

    /// A regular window with the same UI, used for sign-in.
    func showWindow() {
        if automation != nil { return }
        if window == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: Theme.width, height: 520),
                             styleMask: [.titled, .closable], backing: .buffered, defer: false)
            w.title = "WorkPulse"
            w.appearance = NSAppearance(named: .darkAqua)
            w.backgroundColor = NSColor(Theme.bg)
            w.titlebarAppearsTransparent = true
            w.isReleasedWhenClosed = false
            w.contentView = NSHostingView(rootView: ContentView().environmentObject(model).environmentObject(updater))
            w.center()
            window = w
        }
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if terminating { return .terminateNow }
        terminating = true
        // Stop the timer and push pending data first, then quit for real. (Cancel + re-terminate
        // instead of .terminateLater: AppKit's modal wait would starve the MainActor task.)
        Task {
            await model.shutdown()
            NSApp.terminate(nil)
        }
        return .terminateCancel
    }
}

/// Borderless panels refuse keyboard focus by default; this one takes it so Return = Keep works.
final class KeyPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}
