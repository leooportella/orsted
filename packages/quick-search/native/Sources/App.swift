import AppKit

@MainActor final class Controller {
    let link = Link(), index = Index(), toast = Toast(), settings = SettingsWindow()
    let keys: Hotkeys, palette: Palette, itemsFile: URL, host: String
    private var pending: [Item]?
    private var turn = 0
    private var activity: NSObjectProtocol?
    private var warned: Shortcut?
    private var configured = false

    init(items: String, host: String) {
        itemsFile = URL(fileURLWithPath: items)
        self.host = host
        keys = Hotkeys(host: host)
        palette = Palette(index: index)
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Answer the Quick Search shortcut")
        if let l = read() { index.load(l) }
        wire()
        palette.warm()
        link.listen({ [weak self] in self?.receive($0) }, closed: { NSApp.terminate(nil) })
        link.send(["t": "ready"])
    }

    private nonisolated static func decode(_ u: URL) -> [Item]? { (try? Data(contentsOf: u)).flatMap { try? JSONDecoder().decode([Item].self, from: $0) } }
    private func read() -> [Item]? { Self.decode(itemsFile) }

    private func wire() {
        keys.pressed = { [weak self] k, at in
            guard let self else { return }
            if k == .search { palette.toggle(at: at) } else if !palette.visible { link.send(["t": "repeat", "at": Date().timeIntervalSince1970 * 1000]) }
        }
        keys.left = { [weak self] in self?.palette.hide(); self?.toast.hide() }
        keys.changed = { [weak self] in self?.status() }
        palette.opened = { [weak self] in guard let self else { return }; turn += 1; toast.hide(); link.send(["t": "open", "turn": turn]) }
        palette.closed = { [weak self] in
            guard let self else { return }
            link.send(["t": "closed"])
            if let l = pending { pending = nil; index.load(l) }
        }
        palette.run = { [weak self] r, start in
            guard let self else { return }
            if r.broken { toast.show("“\(r.name)” was renamed or deleted. Set its alias again in Settings.", top: palette.anchor, animated: palette.animated); return }
            link.send(["t": "run", "id": r.id, "start": start, "turn": turn, "at": Date().timeIntervalSince1970 * 1000])
        }
        palette.undo = { [weak self] in self?.link.send(["t": "run", "id": "command:undo"]) }
        palette.favorite = { [weak self] r in self?.link.send(["t": "favorite", "id": r.id]) }
        palette.setAlias = { [weak self] r, a in self?.link.send(["t": "alias", "id": r.id, "alias": a]) }
        palette.moved = { [weak self] p in if self?.palette.preferences.position == "last" { self?.link.send(["t": "set", "patch": ["spot": ["x": Double(p.x), "y": Double(p.y)]]]) } }
        palette.openSettings = { [weak self] tab in self?.settings.open(tab) }
        settings.back = { [weak self] in guard let self, !palette.visible else { return }; hostApp()?.activate() }
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { guard let self else { return }; if !self.settings.isOpen && !self.palette.visible { self.hostApp()?.activate() } } }
        settings.model.send = { [weak self] in self?.link.send($0) }
        settings.model.pickAlias = { [weak self] in self?.settings.close(); DispatchQueue.main.async { self?.palette.show(mode: .pick) } }
        settings.model.pause = { [weak self] on in guard let self else { return }; if on { keys.set(.search, nil); keys.set(.last, nil) } else { shortcuts() } }
    }

    private func hostApp() -> NSRunningApplication? { NSWorkspace.shared.runningApplications.first { $0.bundleIdentifier?.hasPrefix(host) ?? false } }

    private func shortcuts() { keys.set(.search, palette.preferences.shortcut); keys.set(.last, palette.preferences.repeatLast) }

    private func status() {
        for (k, w) in [(Hotkeys.Kind.search, "shortcut"), (.last, "repeatLast")] {
            let s = k == .search ? palette.preferences.shortcut : palette.preferences.repeatLast
            if let s, Keys.reserved(s.code, s.mods) { settings.model.problems[w] = "macOS uses \(s.label) for something else, so it does not reach Quick Search. Choose another one." } else if keys.busy.contains(k) { settings.model.problems[w] = "Another app is using this shortcut. Choose a different one." }
        }
        let s = palette.preferences.shortcut
        if keys.front, configured, warned != s, Keys.reserved(s.code, s.mods) || keys.busy.contains(.search) {
            warned = s
            toast.show("\(s.label) is taken by macOS or another app. Choose another shortcut in Window > Extensions > Orsted Quick Search, then ⌘,", top: palette.anchor, animated: palette.animated)
        }
    }

    private func receive(_ m: Message) {
        switch m.t {
        case "config":
            if let p = m.settings { configured = true; palette.preferences = p; settings.model.preferences = p; index.adaptive = p.adaptive; if settings.model.recording == nil { shortcuts() } }
            if let u = m.usage { index.usage = u; settings.model.usage = u }
            if let a = m.aliases { index.aliases = a; settings.model.aliases = a }
            if let c = m.index { settings.model.counts = c; palette.indexing = c.busy }
            if let v = m.version { settings.model.version = v }
        case "items":
            let u = itemsFile
            DispatchQueue.global(qos: .utility).async {
                guard let l = Self.decode(u) else { return }
                DispatchQueue.main.async { if self.palette.visible { self.pending = l } else { self.index.load(l) } }
            }
        case "undo": palette.undoLabel = m.label
        case "result":
            guard let t = m.text, !t.isEmpty else { return }
            if palette.visible { palette.say(t) } else { toast.show(t, top: palette.anchor, animated: palette.animated) }
        case "shortcut": if let w = m.which { settings.model.problems[w] = m.text }
        case "open": palette.show()
        case "close": palette.hide()
        case "settings": settings.open(m.name ?? "general")
        case "stats":
            let s = palette.samples
            link.send(["t": "stats", "key": s.key, "frame": s.frame, "search": s.search, "close": s.close, "items": index.entries.count, "visible": palette.visible, "policy": NSApp.activationPolicy().rawValue, "active": NSApp.isActive, "query": palette.field.stringValue, "toast": toast.text, "rows": palette.rows.map { [$0.id, $0.name, $0.detail] }, "front": keys.front, "busy": keys.busy.map(\.rawValue)])
            if m.name == "clear" { palette.samples = Samples() }
        default: break
        }
    }
}

@main struct Main {
    @MainActor static var controller: Controller?

    @MainActor static func main() {
        signal(SIGPIPE, SIG_IGN)
        let a = CommandLine.arguments
        guard a.count >= 3 else { print("usage: orsted-quick-search <items.json> <hostBundlePrefix>"); exit(2) }
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let bar = NSMenu(), first = NSMenuItem(), edit = NSMenuItem(), one = NSMenu(), two = NSMenu(title: "Edit")
        one.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        for (t, s, k) in [("Undo", Selector(("undo:")), "z"), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")] { two.addItem(withTitle: t, action: s, keyEquivalent: k) }
        first.submenu = one
        edit.submenu = two
        bar.addItem(first)
        bar.addItem(edit)
        app.mainMenu = bar
        DispatchQueue.main.async {
            app.setActivationPolicy(.accessory)
            controller = Controller(items: a[1], host: a[2])
        }
        app.run()
    }
}
