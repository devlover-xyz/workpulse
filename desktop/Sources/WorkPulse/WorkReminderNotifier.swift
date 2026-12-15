import Foundation
import UserNotifications
import WorkPulseCore

/// "You've worked 1 hour today": a macOS notification each time today's tracked time crosses
/// another interval. The interval is a per-Mac preference (UserDefaults "reminder.intervalMin",
/// default 60, 0 = off), chosen in the popover's ⋯ menu.
@MainActor
final class WorkReminderNotifier: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let defaultsKey = "reminder.intervalMin"
    /// What the menu offers, in minutes (0 = off).
    static let choices = [0, 30, 60, 90, 120, 180, 240]

    @Published var intervalMinutes: Int {
        didSet {
            UserDefaults.standard.set(intervalMinutes, forKey: Self.defaultsKey)
            reminder.intervalMinutes = intervalMinutes
            if intervalMinutes > 0 { requestPermission() }
        }
    }

    private var reminder: WorkReminder
    /// UNUserNotificationCenter needs a real app bundle (`swift run` has none); the end-to-end
    /// suite runs without notifications so it never stops at a permission prompt.
    private let center: UNUserNotificationCenter? =
        Bundle.main.bundleIdentifier == nil || ProcessInfo.processInfo.environment["WP_E2E_DIR"] != nil ? nil : .current()

    override init() {
        let saved = UserDefaults.standard.object(forKey: Self.defaultsKey) as? Int ?? 60
        intervalMinutes = saved
        reminder = WorkReminder(intervalMinutes: saved)
        super.init()
        center?.delegate = self
        if saved > 0 { requestPermission() }
    }

    static func label(_ minutes: Int) -> String {
        minutes == 0 ? "Off" : "Every \(WorkReminder.describe(minutes * 60))"
    }

    /// Called with every tracker refresh (~1×/s).
    func update(todaySeconds: Int, running: Bool) {
        guard let at = reminder.update(todaySeconds: todaySeconds, running: running) else { return }
        notify(workedSeconds: at)
    }

    private func requestPermission() {
        center?.requestAuthorization(options: [.alert, .sound]) { _, error in
            if let error { NSLog("WorkPulse: notifications not allowed: \(error.localizedDescription)") }
        }
    }

    private func notify(workedSeconds: Int) {
        guard let center else { return }
        let content = UNMutableNotificationContent()
        content.title = "You've worked \(WorkReminder.describe(workedSeconds)) today"
        content.body = "WorkPulse is still tracking your time."
        content.sound = .default
        let request = UNNotificationRequest(identifier: "work-reminder", content: content, trigger: nil)
        center.add(request) { error in
            if let error { NSLog("WorkPulse: cannot show reminder: \(error.localizedDescription)") }
        }
    }

    // Show the banner even while the popover is open (the app counts as active then).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
}
