import AppKit

@MainActor final class Controller {
    let store: Store, engine: Engine, host = Host(), notice = Notice(), model: Model, window: Window, settings: SettingsWindow, triggers: Triggers
    private let prefix: String
    private var activity: NSObjectProtocol?, resume = false, seen = -1, warned = Set<UInt32>()

    init(folder: URL, prefix: String) {
        self.prefix = prefix
        let resources = Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")
        store = Store(folder)
        engine = Engine(folder: folder)
        model = Model(engine: engine, host: host, store: store)
        window = Window(model: model, emblem: NSImage(contentsOf: resources.appendingPathComponent("emblem-small.png")) ?? NSImage())
        settings = SettingsWindow(options: Options(store: store, engine: engine, host: host, version: Bundle.main.object(forInfoDictionaryKey: "OrstedVersion") as? String ?? ""), resources: resources)
        triggers = Triggers(host: prefix)
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Answer the Downloader shortcuts")
        wire()
        apply()
        window.warm()
        host.listen()
        host.send(["t": "ready"])
    }

    private func wire() {
        triggers.pressed = { [weak self] k, at in
            guard let self else { return }
            switch k {
            case .open: if window.visible { window.hide() } else { open(at: at) }
            case .video, .audio: model.quick(k == .video ? "video" : "audio", Clipboard.read())
            }
        }
        triggers.moved = { [weak self] front in
            guard let self else { return }
            if front { if resume { resume = false; open(at: ProcessInfo.processInfo.systemUptime) } } else if window.visible { resume = true; window.hide() }
        }
        triggers.changed = { [weak self] in DispatchQueue.main.async { MainActor.assumeIsolated { self?.conflicts() } } }
        window.openSettings = { [weak self] tab in self?.settings.open(tab) }
        window.moved = { [weak self] p in guard let self, store.value.remember else { return }; store.change { $0.spot = .init(x: Double(p.x), y: Double(p.y)) } }
        settings.back = { [weak self] in self?.hostApp()?.activate() }
        settings.options.changed = { [weak self] in self?.apply() }
        settings.options.pause = { [weak self] in self?.triggers.paused = $0 }
        settings.options.clearHistory = { [weak self] in self?.model.forget(nil) }
        model.notify = { [weak self] k, h, b, always in self?.tell(k, h, b, always) }
        model.reopen = { [weak self] s in guard let self else { return }; open(at: ProcessInfo.processInfo.systemUptime, clip: false); model.accept(s) }
        model.idle = { [weak self] in self?.leave() }
        host.message = { [weak self] in self?.receive($0) }
        host.closed = { [weak self] in guard let self else { return }; triggers.paused = true; window.hide(); leave() }
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { guard let self else { return }; if !self.settings.isOpen && !self.window.visible { self.hostApp()?.activate() } } }
    }

    private func hostApp() -> NSRunningApplication? { NSWorkspace.shared.runningApplications.first { $0.bundleIdentifier?.hasPrefix(prefix) ?? false } }

    private func leave() { if !host.open && !model.active { engine.stop(); DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NSApp.terminate(nil) } } }

    private func apply() {
        let p = store.value
        engine.limit = p.limit
        if model.choice != p.last && model.media.isEmpty { model.choice = p.last }
        model.objectWillChange.send()
        triggers.set([.open: p.openKey, .video: p.videoKey, .audio: p.audioKey])
    }

    private func conflicts() {
        let p = store.value
        for (k, name, s) in [(Triggers.Kind.open, "open", p.openKey), (.video, "video", p.videoKey), (.audio, "audio", p.audioKey)] where s.on {
            let system = Keys.reserved(s.code, s.mods)
            guard system || triggers.busy.contains(k) else { continue }
            settings.options.problems[name] = system ? "macOS uses \(s.label) for something else. Choose another shortcut." : "Another app is using \(s.label). Choose another shortcut."
            if triggers.front, warned.insert(k.rawValue).inserted { tell(.warn, "\(s.label) is taken", "Choose another shortcut in Downloader Settings.", true) }
        }
    }

    private func open(at: TimeInterval, clip: Bool = true) {
        notice.hide()
        window.show(at: at)
        Task { _ = try? await engine.ask("prepare") }
        model.reload()
        let b = NSPasteboard.general.changeCount
        if model.media.isEmpty { model.clear() }
        guard clip, store.value.clipboard, b != seen, model.media.count < 2, !model.trimming else { return }
        seen = b
        Clipboard.peek { [weak self] s in
            guard let self, let s else { return }
            Task { if let p = try? await self.engine.decode(Parsed.self, "parse", ["text": s]), !p.items.isEmpty, self.model.media.count < 2, p.items.map(\.key) != self.model.media.map(\.id) { self.model.accept(s) } }
        }
    }

    private func tell(_ k: Notice.Kind, _ head: String, _ body: String, _ always: Bool) {
        let p = store.value
        if p.notices == "off" || (p.notices == "results" && k == .working) || (window.visible && !always) { return }
        if p.system && !triggers.front && k != .working { Notice.system(head, body); return }
        notice.show(k, head, body, animated: p.animations && !Look.reduced)
    }

    private func receive(_ m: [String: Any]) {
        switch m["t"] as? String {
        case "open": open(at: ProcessInfo.processInfo.systemUptime)
        case "close": window.hide()
        case "settings": settings.open(m["tab"] as? String ?? "general")
        case "set": store.patch(m["patch"] as? [String: Any] ?? [:]); settings.options.refresh(); apply()
        case "stats":
            host.send(["t": "stats", "visible": window.visible, "samples": window.samples, "text": model.text, "hint": model.hint, "media": model.media.map { ["id": $0.id, "title": $0.title, "state": "\($0.state)"] }, "plan": model.plan.map { "\($0)" } ?? "", "existing": model.existing?.path ?? "", "planError": model.planError ?? "", "collection": model.collection.map { "\($0.title) \($0.items.count)" } ?? "", "trim": [model.start, model.end, model.trimProblem ?? ""],
                       "jobs": model.jobs.map { ["id": $0.id, "title": $0.title, "state": $0.state, "progress": $0.progress ?? -1, "path": $0.path ?? "", "text": $0.text, "note": $0.note, "import": $0.imported.map { [$0.state, $0.message] } ?? [], "reused": $0.reused, "error": $0.error?.message ?? ""] as [String: Any] },
                       "history": model.entries.count, "waiting": model.waitingImport.count, "page": model.page, "front": triggers.front, "busy": triggers.busy.map(\.rawValue), "notices": notice.log, "engine": engine.running, "active": NSApp.isActive, "frame": NSStringFromRect(window.panel.frame), "inner": window.inner, "can": model.canDownload, "mode": model.choice.mode, "settings": settings.isOpen])
        default: break
        }
    }
}

@main struct Main {
    @MainActor static var controller: Controller?

    @MainActor static func main() {
        signal(SIGPIPE, SIG_IGN)
        let a = CommandLine.arguments
        guard a.count >= 3 else { print("usage: orsted-downloader <supportFolder> <hostBundlePrefix>"); exit(2) }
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
            MainActor.assumeIsolated {
                app.setActivationPolicy(.accessory)
                controller = Controller(folder: URL(fileURLWithPath: a[1]), prefix: a[2])
            }
        }
        app.run()
    }
}
