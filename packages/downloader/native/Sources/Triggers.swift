import AppKit
import Carbon.HIToolbox

final class Triggers {
    enum Kind: UInt32, CaseIterable { case open = 11, video, audio }

    private let host: String
    private var wanted: [Kind: Shortcut] = [:]
    private var refs: [Kind: EventHotKeyRef] = [:]
    private var held = Set<UInt32>()
    private(set) var busy = Set<Kind>()
    private(set) var front = false
    var paused = false { didSet { refresh() } }
    var pressed: (Kind, TimeInterval) -> Void = { _, _ in }
    var changed: () -> Void = {}
    var moved: (Bool) -> Void = { _ in }

    init(host: String) {
        self.host = host
        var specs = [kEventHotKeyPressed, kEventHotKeyReleased].map { EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32($0)) }
        InstallEventHandler(GetEventDispatcherTarget(), { _, event, me in
            guard let event, let me else { return noErr }
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            Unmanaged<Triggers>.fromOpaque(me).takeUnretainedValue().handle(id.id, down: GetEventKind(event) == UInt32(kEventHotKeyPressed), at: GetEventTime(event))
            return noErr
        }, 2, &specs, Unmanaged.passUnretained(self).toOpaque(), nil)
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] n in self?.update(n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication) }
        front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier?.hasPrefix(host) ?? false
    }

    private func handle(_ id: UInt32, down: Bool, at: TimeInterval) {
        guard down else { held.remove(id); return }
        guard held.insert(id).inserted, let k = Kind(rawValue: id) else { return }
        pressed(k, at)
    }

    func set(_ l: [Kind: Shortcut]) {
        for k in Kind.allCases where wanted[k] != l[k] { drop(k); busy.remove(k); wanted[k] = l[k] }
        refresh()
    }

    private func drop(_ k: Kind) { if let r = refs.removeValue(forKey: k) { UnregisterEventHotKey(r) }; held.remove(k.rawValue) }

    private func refresh() {
        for k in Kind.allCases { if front && !paused { register(k) } else { drop(k) } }
        changed()
    }

    private func register(_ k: Kind) {
        guard refs[k] == nil, let s = wanted[k], s.on else { return }
        var r: EventHotKeyRef?
        let status = RegisterEventHotKey(UInt32(s.code), UInt32(s.mods), EventHotKeyID(signature: 0x4F52444C, id: k.rawValue), GetEventDispatcherTarget(), 0, &r)
        if status == noErr, let r { refs[k] = r; busy.remove(k) } else { busy.insert(k) }
    }

    private func update(_ app: NSRunningApplication?) {
        let now = app?.bundleIdentifier?.hasPrefix(host) ?? false
        if now == front { return }
        front = now
        refresh()
        moved(now)
    }
}
