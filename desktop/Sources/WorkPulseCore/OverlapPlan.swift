import Foundation

/// What saving manual time [start, end) over clashing entries does: each entry keeps the parts
/// outside the new time (trimmed, split in two, or removed) and the new time is added. Mirrors the
/// server's trimming so the form can show exactly what will happen. Times are Unix seconds.
public struct OverlapPlan: Equatable, Sendable {
    public struct Span: Equatable, Sendable {
        public var start: Double
        public var end: Double
        public var seconds: Double { end - start }
    }

    public enum Result: Equatable, Sendable { case removed, trimmed, split }

    public struct Change: Equatable, Sendable, Identifiable {
        public let entry: EntryConflict
        public let span: Span
        /// The parts that stay (none, one or two).
        public let keep: [Span]
        public let replaced: Span
        public var id: String { entry.id }
        public var result: Result { keep.isEmpty ? .removed : keep.count == 2 ? .split : .trimmed }
    }

    public struct Piece: Equatable, Sendable {
        public let span: Span
        /// "tracker" | "manual" | "new" (the time being added).
        public let source: String
    }

    public let new: Span
    public let changes: [Change]
    /// The picture after saving, in time order.
    public let after: [Piece]
    /// The whole period shown: from the earliest start to the latest end.
    public let from: Double
    public let to: Double

    public init(start: Double, end: Double, conflicts: [EntryConflict]) {
        new = Span(start: start, end: end)
        changes = conflicts.compactMap { c in
            guard let s = ISO.parse(c.startAt), let e = ISO.parse(c.endAt) else { return nil }
            var keep: [Span] = []
            if s < start { keep.append(Span(start: s, end: min(e, start))) }
            if e > end { keep.append(Span(start: max(s, end), end: e)) }
            return Change(entry: c, span: Span(start: s, end: e), keep: keep, replaced: Span(start: max(s, start), end: min(e, end)))
        }
        after = (changes.flatMap { c in c.keep.map { Piece(span: $0, source: c.entry.source) } } + [Piece(span: new, source: "new")])
            .sorted { $0.span.start < $1.span.start }
        from = min(start, changes.map(\.span.start).min() ?? start)
        to = max(end, changes.map(\.span.end).max() ?? end)
    }

    public var secondsBefore: Double { changes.reduce(0) { $0 + $1.span.seconds } }
    public var secondsReplaced: Double { changes.reduce(0) { $0 + $1.replaced.seconds } }
    public var secondsAfter: Double { after.reduce(0) { $0 + $1.span.seconds } }
}
