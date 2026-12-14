import SwiftUI

/// The meeting icon set (24×24, filled). The web dashboard draws the very same path data
/// (web/src/components/MeetIcons.jsx), so both clients show identical glyphs.
/// Keep the two files in sync when adding or changing an icon.
enum MeetGlyph: String {
    case mic = "M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"
    case micOff = "M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23c.56-.98.9-2.09.9-3.28zm-4.02.17c0-.06.02-.11.02-.17V5c0-1.66-1.34-3-3-3S9 3.34 9 5v.18l5.98 5.99zM4.27 3L3 4.27l6.01 6.01V11c0 1.66 1.33 3 2.99 3 .22 0 .44-.03.65-.08l1.66 1.66c-.71.33-1.5.52-2.31.52-2.76 0-5.3-2.1-5.3-5.1H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c.91-.13 1.77-.45 2.54-.9L19.73 21 21 19.73 4.27 3z"
    case camera = "M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z"
    case cameraOff = "M21 6.5l-4 4V7c0-.55-.45-1-1-1H9.82L21 17.18V6.5zM3.27 2L2 3.27 4.73 6H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.21 0 .39-.08.54-.18L19.73 21 21 19.73 3.27 2z"
    case present = "M21 3H3c-1.11 0-2 .89-2 2v14c0 1.11.89 2 2 2h18c1.11 0 2-.89 2-2V5c0-1.11-.89-2-2-2zm0 16.02H3V4.98h18v14.04zM10 12H8l4-4 4 4h-2v4h-4v-4z"
    case hangup = "M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08c-.18-.17-.29-.42-.29-.7 0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.74-1.69-1.36-2.67-1.85-.33-.16-.56-.5-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"
    case settings = "M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"
    case people = "M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"
}

/// Draws a glyph at `size` points in the current foreground style.
struct MeetIcon: View {
    let glyph: MeetGlyph
    var size: CGFloat = 24

    var body: some View {
        SVGPath.parse(glyph.rawValue)
            .applying(CGAffineTransform(scaleX: size / 24, y: size / 24))
            .fill()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// A small SVG path-data reader: the commands the icon set uses (M L H V C S Z, absolute and
/// relative, with implicit repeats). Arcs and quadratics are not needed and not supported.
enum SVGPath {
    static func parse(_ d: String) -> Path {
        var path = Path()
        let chars = Array(d.unicodeScalars)
        var i = 0
        var cur = CGPoint.zero, start = CGPoint.zero
        var lastControl: CGPoint?
        var cmd: Character = "M"

        func skipSeparators() {
            while i < chars.count, chars[i] == " " || chars[i] == "," || chars[i] == "\n" { i += 1 }
        }
        func hasNumber() -> Bool {
            skipSeparators()
            guard i < chars.count else { return false }
            let c = chars[i]
            return c == "-" || c == "+" || c == "." || ("0"..."9").contains(c)
        }
        /// One number; a second "." or a sign ends it, as in "0 .39-.23.74".
        func number() -> CGFloat {
            skipSeparators()
            var s = ""
            if i < chars.count, chars[i] == "-" || chars[i] == "+" { s.unicodeScalars.append(chars[i]); i += 1 }
            var seenDot = false
            while i < chars.count {
                let c = chars[i]
                if ("0"..."9").contains(c) { s.unicodeScalars.append(c) }
                else if c == ".", !seenDot { seenDot = true; s.unicodeScalars.append(c) }
                else { break }
                i += 1
            }
            return CGFloat(Double(s) ?? 0)
        }
        func point(_ relative: Bool) -> CGPoint {
            let x = number(), y = number()
            return relative ? CGPoint(x: cur.x + x, y: cur.y + y) : CGPoint(x: x, y: y)
        }

        while i < chars.count {
            skipSeparators()
            guard i < chars.count else { break }
            if !hasNumber() { cmd = Character(chars[i]); i += 1 }
            let rel = cmd.isLowercase
            switch cmd {
            case "M", "m":
                cur = point(rel); start = cur; path.move(to: cur); lastControl = nil
                cmd = rel ? "l" : "L" // further pairs are line-tos
            case "L", "l":
                cur = point(rel); path.addLine(to: cur); lastControl = nil
            case "H", "h":
                let x = number(); cur.x = rel ? cur.x + x : x; path.addLine(to: cur); lastControl = nil
            case "V", "v":
                let y = number(); cur.y = rel ? cur.y + y : y; path.addLine(to: cur); lastControl = nil
            case "C", "c":
                let c1 = point(rel), c2 = point(rel), end = point(rel)
                path.addCurve(to: end, control1: c1, control2: c2); lastControl = c2; cur = end
            case "S", "s":
                let c1 = lastControl.map { CGPoint(x: 2 * cur.x - $0.x, y: 2 * cur.y - $0.y) } ?? cur
                let c2 = point(rel), end = point(rel)
                path.addCurve(to: end, control1: c1, control2: c2); lastControl = c2; cur = end
            case "Z", "z":
                path.closeSubpath(); cur = start; lastControl = nil
            default:
                return path // unknown command: stop rather than draw garbage
            }
        }
        return path
    }
}
