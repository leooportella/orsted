import Foundation

struct Preferences: Codable, Equatable {
    struct Spot: Codable, Equatable { var x, y: Double }
    var shortcut = Shortcut(code: 49, mods: 2048, label: "⌥Space")
    var repeatLast: Shortcut? = Shortcut(code: 49, mods: 2560, label: "⌥⇧Space")
    var animations = true
    var autoClose = true
    var rows = 5
    var adaptive = true
    var position = "center"
    var spot: Spot?
    var files: [String] = []
}

struct Counts: Codable, Equatable { var effects = 0, presets = 0, transitions = 0; var busy = false; var note: String? }

struct Message: Decodable {
    let t: String
    var settings: Preferences?
    var usage: Usage?
    var aliases: [Alias]?
    var index: Counts?
    var version: String?
    var text: String?
    var ok: Bool?
    var which: String?
    var label: String?
    var name: String?
}

final class Link {
    private let out = FileHandle.standardOutput
    private var buffer = Data()

    func send(_ message: [String: Any]) {
        guard var d = try? JSONSerialization.data(withJSONObject: message) else { return }
        d.append(10)
        try? out.write(contentsOf: d)
    }

    func listen(_ handle: @escaping (Message) -> Void, closed: @escaping () -> Void) {
        FileHandle.standardInput.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; DispatchQueue.main.async(execute: closed); return }
            self.buffer.append(d)
            while let n = self.buffer.firstIndex(of: 10) {
                let line = self.buffer[self.buffer.startIndex..<n]
                self.buffer.removeSubrange(self.buffer.startIndex...n)
                do { let m = try JSONDecoder().decode(Message.self, from: line); DispatchQueue.main.async { handle(m) } } catch { FileHandle.standardError.write(Data("unreadable message: \(error)\n".utf8)) }
            }
        }
    }
}
