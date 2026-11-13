import AppKit
import SwiftUI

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
    private var window: NSWindow?
    private var automation: AutomationHook?
    private var terminating = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory) // menu bar app: no Dock icon
        model.onIdle = { [weak self] in self?.showWindow() }
        automation = AutomationHook(model: model, updater: updater)
        let headless = automation != nil
        updater.prepareForRestart = { [weak self] in await self?.model.shutdown() }
        if !headless { updater.startAutomaticChecks() }
        Task {
            await model.boot()
            // First run: open the sign-in window so people don't have to find the menu bar icon.
            if !headless && model.screen == .login { showWindow() }
        }
    }

    /// A regular window with the same UI, used for sign-in and for the idle prompt.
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
