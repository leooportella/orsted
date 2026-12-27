import AppKit
import Carbon.HIToolbox

struct Shortcut: Codable, Equatable { var code, mods: Int; var label: String }

enum Keys {
    static let names: [Int: String] = [
        49: "Space", 36: "Return", 48: "Tab", 126: "↑", 125: "↓", 123: "←", 124: "→", 27: "-", 24: "=", 33: "[", 30: "]", 41: ";", 39: "'", 42: "\\", 43: ",", 47: ".", 44: "/", 50: "`",
        0: "A", 1: "S", 2: "D", 3: "F", 4: "H", 5: "G", 6: "Z", 7: "X", 8: "C", 9: "V", 11: "B", 12: "Q", 13: "W", 14: "E", 15: "R", 16: "Y", 17: "T", 18: "1", 19: "2", 20: "3", 21: "4", 22: "6", 23: "5", 25: "9", 26: "7", 28: "8", 29: "0", 31: "O", 32: "U", 34: "I", 35: "P", 37: "L", 38: "J", 40: "K", 45: "N", 46: "M",
        96: "F5", 97: "F6", 98: "F7", 99: "F3", 100: "F8", 101: "F9", 103: "F11", 109: "F10", 111: "F12", 118: "F4", 120: "F2", 122: "F1",
    ]
    static let modifiers: [(String, Int, NSEvent.ModifierFlags)] = [("⌃", controlKey, .control), ("⌥", optionKey, .option), ("⇧", shiftKey, .shift), ("⌘", cmdKey, .command)]

    static func mods(_ f: NSEvent.ModifierFlags) -> Int { modifiers.reduce(0) { f.contains($1.2) ? $0 | $1.1 : $0 } }
    static func label(_ code: Int, _ mods: Int) -> String { modifiers.filter { mods & $0.1 != 0 }.map(\.0).joined() + (names[code] ?? "") }

    static func problem(_ code: Int, _ mods: Int) -> String? {
        guard let n = names[code] else { return "That key cannot be used." }
        if mods & ~shiftKey == 0 && !(n.count > 1 && n.hasPrefix("F")) { return "Include ⌃, ⌥ or ⌘." }
        if code == kVK_Space && mods == cmdKey { return "⌘Space belongs to Spotlight." }
        return reserved(code, mods) ? "macOS already uses \(label(code, mods))." : nil
    }

    static func reserved(_ code: Int, _ mods: Int) -> Bool {
        var l: Unmanaged<CFArray>?
        guard CopySymbolicHotKeys(&l) == noErr, let keys = l?.takeRetainedValue() as? [[String: Any]] else { return false }
        return keys.contains { ($0[kHISymbolicHotKeyEnabled as String] as? Bool) == true && ($0[kHISymbolicHotKeyCode as String] as? Int) == code && (($0[kHISymbolicHotKeyModifiers as String] as? Int) ?? 0) & (cmdKey | shiftKey | optionKey | controlKey) == mods }
    }
}

final class Hotkeys {
    enum Kind: UInt32, CaseIterable { case search = 1, last = 2 }

    private let host: String
    private var wanted: [Kind: Shortcut] = [:]
    private var refs: [Kind: EventHotKeyRef] = [:]
    private var held = Set<UInt32>()
    private(set) var busy = Set<Kind>()
    private(set) var front = false
    var pressed: (Kind, TimeInterval) -> Void = { _, _ in }
    var changed: () -> Void = {}
    var left: () -> Void = {}

    init(host: String) {
        self.host = host
        var specs = [EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)), EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))]
        InstallEventHandler(GetEventDispatcherTarget(), { _, event, me in
            guard let event, let me else { return noErr }
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            Unmanaged<Hotkeys>.fromOpaque(me).takeUnretainedValue().handle(id.id, down: GetEventKind(event) == UInt32(kEventHotKeyPressed), at: GetEventTime(event))
            return noErr
        }, 2, &specs, Unmanaged.passUnretained(self).toOpaque(), nil)
        let c = NSWorkspace.shared.notificationCenter
        c.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] n in self?.update(n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication) }
        update(NSWorkspace.shared.frontmostApplication)
    }

    private func handle(_ id: UInt32, down: Bool, at: TimeInterval) {
        guard down else { held.remove(id); return }
        guard held.insert(id).inserted, let k = Kind(rawValue: id) else { return }
        pressed(k, at)
    }

    func set(_ kind: Kind, _ s: Shortcut?) {
        if wanted[kind] == s { return }
        wanted[kind] = s
        drop(kind)
        busy.remove(kind)
        if front { register(kind) }
        changed()
    }

    private func drop(_ k: Kind) { if let r = refs.removeValue(forKey: k) { UnregisterEventHotKey(r) }; held.remove(k.rawValue) }

    private func register(_ k: Kind) {
        guard refs[k] == nil, let s = wanted[k] else { return }
        var r: EventHotKeyRef?
        let status = RegisterEventHotKey(UInt32(s.code), UInt32(s.mods), EventHotKeyID(signature: 0x4F525354, id: k.rawValue), GetEventDispatcherTarget(), 0, &r)
        if status == noErr, let r { refs[k] = r; busy.remove(k) } else { busy.insert(k) }
    }

    private func update(_ app: NSRunningApplication?) {
        let now = app?.bundleIdentifier?.hasPrefix(host) ?? false
        if now == front { return }
        front = now
        for k in Kind.allCases { now ? register(k) : drop(k) }
        if !now { left() }
        changed()
    }
}
