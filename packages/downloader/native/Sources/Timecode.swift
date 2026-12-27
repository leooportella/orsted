import Foundation

enum Timecode {
    static func parse(_ text: String, fps: Double = 0) -> Double? {
        let t = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".").replacingOccurrences(of: ";", with: ":")
        if t.isEmpty { return nil }
        var parts = t.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        if parts.count > 4 { return nil }
        var frames = 0.0
        if parts.count == 4 {
            guard fps > 0, let f = Int(parts.removeLast()), f >= 0, Double(f) < fps.rounded(.up) else { return nil }
            frames = Double(f) / fps
        }
        var total = 0.0
        for (i, p) in parts.enumerated() {
            let last = i == parts.count - 1
            guard !p.isEmpty, p.allSatisfy({ $0.isASCII && ($0.isNumber || (last && $0 == ".")) }), let v = Double(p), v.isFinite else { return nil }
            if i > 0 && v >= 60 { return nil }
            total = total * 60 + v
        }
        return total + frames
    }

    static func text(_ seconds: Double, precise: Bool = true) -> String {
        let ms = Int((max(0, seconds) * 1000).rounded()), h = ms / 3_600_000, m = ms / 60000 % 60, s = ms / 1000 % 60, r = ms % 1000
        let base = h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
        if !precise || r == 0 { return base }
        var tail = String(format: ".%03d", r)
        while tail.hasSuffix("0") { tail.removeLast() }
        return base + tail
    }

    static func problem(_ a: Double?, _ b: Double?, _ duration: Double) -> String? {
        guard let a else { return "The start time is not valid. Use 1:23 or 0:01:23.5." }
        guard let b else { return "The end time is not valid. Use 1:23 or 0:01:23.5." }
        if duration > 0 && a >= duration { return "The start is after the end of the media (\(text(duration)))." }
        if b <= a { return "The end must be after the start." }
        if b - a < 0.1 { return "The range is too short." }
        if duration > 0 && b > duration + 0.5 { return "The end is after the end of the media (\(text(duration)))." }
        return nil
    }
}
