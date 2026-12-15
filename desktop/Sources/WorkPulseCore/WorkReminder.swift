import Foundation

/// Decides when to say "you've worked N hours today": each time today's tracked time crosses a
/// multiple of the chosen interval while the timer is running.
///
/// Only time tracked live counts as a crossing. A jump in today's total from elsewhere (totals
/// reloaded from the server, manual time added) or the first value seen after launch only moves
/// the baseline, so nobody is told "3 hours" the moment they open the app.
public struct WorkReminder: Equatable, Sendable {
    /// Minutes between reminders; 0 turns them off.
    public var intervalMinutes: Int
    private var lastSeconds: Int?

    /// The largest step between two updates that still counts as tracked time (ticks are ~1 s;
    /// a frozen main thread or a slow tick can stretch that a little).
    static let maxStep = 10

    public init(intervalMinutes: Int) {
        self.intervalMinutes = max(0, intervalMinutes)
    }

    /// Feeds the latest state. Returns today's total (in seconds, a whole number of intervals)
    /// when a reminder is due.
    public mutating func update(todaySeconds: Int, running: Bool) -> Int? {
        defer { lastSeconds = todaySeconds }
        guard intervalMinutes > 0, running, let last = lastSeconds else { return nil }
        let step = todaySeconds - last
        guard step > 0, step <= Self.maxStep else { return nil }
        let interval = intervalMinutes * 60
        let crossed = todaySeconds / interval
        guard crossed > last / interval else { return nil }
        return crossed * interval
    }

    /// "1 hour", "2 hours", "1 hour 30 minutes", "45 minutes".
    public static func describe(_ seconds: Int) -> String {
        let h = seconds / 3600, m = (seconds % 3600) / 60
        let hours = h == 1 ? "1 hour" : "\(h) hours"
        let minutes = m == 1 ? "1 minute" : "\(m) minutes"
        if h == 0 { return minutes }
        return m == 0 ? hours : "\(hours) \(minutes)"
    }
}
