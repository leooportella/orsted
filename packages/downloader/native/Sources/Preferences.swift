import Foundation

struct Choice: Codable, Equatable {
    var mode = "video"
    var format = "mp4"
    var quality = 1080
    var sound = true
    var audioFormat = "wav"
}

struct Preferences: Codable, Equatable {
    struct Spot: Codable, Equatable { var x, y: Double }
    var openKey = Shortcut(code: 2, mods: 2560, label: "⌥⇧D")
    var videoKey = Shortcut(code: 9, mods: 2560, label: "⌥⇧V")
    var audioKey = Shortcut(code: 0, mods: 2560, label: "⌥⇧A")
    var clipboard = true
    var animations = true
    var notices = "all"
    var system = false
    var remember = true
    var spot: Spot?
    var quick = "last"
    var defaults = Choice()
    var last = Choice()
    var steady = true
    var convert = true
    var rate = 48000
    var depth = 16
    var bitrate = 320
    var place = "project"
    var folder = ""
    var template = "title"
    var prefix = ""
    var reuse = true
    var autoImport = true
    var bin = "orsted"
    var binName = ""
    var reveal = false
    var limit = 2
    var welcomed = false

    func options(_ c: Choice, trim: [Double]? = nil) -> [String: Any] {
        var o: [String: Any] = ["mode": c.mode, "format": c.format, "quality": c.quality == 0 ? "best" as Any : c.quality, "sound": c.sound, "audioFormat": c.audioFormat, "steady": steady, "convert": convert, "rate": rate, "depth": depth, "bitrate": bitrate]
        if let trim { o["trim"] = trim }
        return o
    }

    func storage(reuse r: Bool) -> [String: Any] { ["place": place, "folder": folder, "template": template, "prefix": prefix, "reuse": r] }
}

extension Shortcut {
    static let none = Shortcut(code: -1, mods: 0, label: "None")
    var on: Bool { code >= 0 }
}

final class Store {
    let file: URL
    private(set) var value: Preferences

    init(_ folder: URL) {
        file = folder.appendingPathComponent("settings.json")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        value = Self.read(try? Data(contentsOf: file))
    }

    static func read(_ data: Data?) -> Preferences {
        var best = Preferences()
        guard let data, let saved = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], var known = object(best) else { return best }
        for (k, v) in saved {
            var next = known
            next[k] = v
            if let d = try? JSONSerialization.data(withJSONObject: next), let p = try? JSONDecoder().decode(Preferences.self, from: d) { known = next; best = p }
        }
        return best
    }

    private static func object(_ p: Preferences) -> [String: Any]? { (try? JSONEncoder().encode(p)).flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } }

    func patch(_ values: [String: Any]) {
        guard let now = Self.object(value), let d = try? JSONSerialization.data(withJSONObject: now.merging(values) { $1 }) else { return }
        change { $0 = Self.read(d) }
    }

    func change(_ f: (inout Preferences) -> Void) {
        var next = value
        f(&next)
        if next == value { return }
        value = next
        let e = JSONEncoder()
        e.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let d = try? e.encode(next) { try? d.write(to: file, options: .atomic) }
    }
}
