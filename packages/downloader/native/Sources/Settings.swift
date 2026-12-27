import AppKit
import SwiftUI

@MainActor final class Options: ObservableObject {
    @Published var value: Preferences
    @Published var tab = "general"
    @Published var recording: String?
    @Published var problems: [String: String] = [:]
    @Published var diagnostics: [String: Any]?
    @Published var engineNote = ""
    @Published var working = false
    let store: Store, engine: Engine, host: Host, version: String
    var changed: () -> Void = {}
    var pause: (Bool) -> Void = { _ in }
    var clearHistory: () -> Void = {}

    init(store: Store, engine: Engine, host: Host, version: String) { self.store = store; self.engine = engine; self.host = host; self.version = version; value = store.value }

    func refresh() { value = store.value }
    func set(_ f: (inout Preferences) -> Void) { store.change(f); value = store.value; changed() }
    func bind<T>(_ p: WritableKeyPath<Preferences, T>) -> Binding<T> { Binding(get: { self.value[keyPath: p] }, set: { v in self.set { $0[keyPath: p] = v } }) }
    func bind<T>(choice p: WritableKeyPath<Choice, T>) -> Binding<T> { Binding(get: { self.value.defaults[keyPath: p] }, set: { v in self.set { $0.defaults[keyPath: p] = v; $0.last[keyPath: p] = v } }) }

    static let keys: [(String, WritableKeyPath<Preferences, Shortcut>)] = [("open", \.openKey), ("video", \.videoKey), ("audio", \.audioKey)]

    func assign(_ which: String, _ path: WritableKeyPath<Preferences, Shortcut>, _ code: Int, _ mods: Int) {
        let s = Shortcut(code: code, mods: mods, label: Keys.label(code, mods))
        if let p = Keys.problem(code, mods) { problems[which] = p + " The shortcut was not changed."; return }
        if Self.keys.contains(where: { $0.0 != which && value[keyPath: $0.1].code == code && value[keyPath: $0.1].mods == mods }) { problems[which] = "The Downloader already uses \(s.label)."; return }
        problems[which] = nil
        Task {
            if let hit = (try? await host.call("taken", ["code": code, "mods": mods], timeout: 4))?["by"] as? String { problems[which] = "\(hit) already uses \(s.label). The shortcut was not changed."; return }
            set { $0[keyPath: path] = s }
        }
    }

    func diagnose() {
        working = true
        Task { defer { working = false }; do { diagnostics = try await engine.ask("diagnostics") as? [String: Any]; engineNote = "" } catch let e as Problem { engineNote = e.message } catch {} }
    }

    func update() {
        working = true
        engineNote = "Checking…"
        Task {
            defer { working = false }
            do {
                let r = try await engine.ask("update") as? [String: Any]
                engineNote = r?["changed"] as? Bool == true ? "Updated to \(r?["version"] as? String ?? "")." : "The download engine is up to date."
                diagnostics = try await engine.ask("diagnostics") as? [String: Any]
            } catch let e as Problem { engineNote = e.message } catch {}
        }
    }
}

final class KeyRecorder: NSView {
    var record: (Int, Int) -> Void = { _, _ in }
    var cancel: () -> Void = {}
    override var acceptsFirstResponder: Bool { true }
    override func viewDidMoveToWindow() { DispatchQueue.main.async { self.window?.makeFirstResponder(self) } }
    override func performKeyEquivalent(with e: NSEvent) -> Bool { take(e); return true }
    override func keyDown(with e: NSEvent) { take(e) }
    override func resignFirstResponder() -> Bool { cancel(); return true }
    private func take(_ e: NSEvent) {
        guard e.type == .keyDown else { return }
        let m = Keys.mods(e.modifierFlags)
        if e.keyCode == 53 && m == 0 { cancel(); return }
        record(Int(e.keyCode), m)
    }
}

struct Record: NSViewRepresentable {
    let record: (Int, Int) -> Void, cancel: () -> Void
    func makeNSView(context: Context) -> KeyRecorder { let v = KeyRecorder(); v.record = record; v.cancel = cancel; return v }
    func updateNSView(_ v: KeyRecorder, context: Context) {}
}

struct Setting<C: View>: View {
    let title: String
    var note: String?
    var bad = false
    @ViewBuilder let control: C
    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.text)
                if let note { Text(note).font(.system(size: 11.5)).foregroundStyle(bad ? Theme.bad : Theme.muted).fixedSize(horizontal: false, vertical: true) }
            }.frame(maxWidth: .infinity, alignment: .leading)
            control
        }.padding(.vertical, 9).overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }
    }
}

struct SettingsPages: View {
    @ObservedObject var o: Options
    let logo: NSImage
    let notices: () -> Void
    static let tabs = [("general", "General"), ("video", "Video"), ("audio", "Audio"), ("storage", "Storage"), ("premiere", "Premiere"), ("advanced", "Advanced"), ("about", "About")]

    func key(_ which: String, _ title: String, _ path: WritableKeyPath<Preferences, Shortcut>, _ note: String) -> some View {
        let s = o.value[keyPath: path]
        return Setting(title: title, note: o.problems[which] ?? note, bad: o.problems[which] != nil) {
            HStack(spacing: 6) {
                if o.recording == which {
                    Text("Press keys").font(.system(size: 12)).foregroundStyle(Theme.muted).frame(width: 104, height: 27).background(RoundedRectangle(cornerRadius: 5).stroke(Theme.text, lineWidth: 1))
                        .overlay(Record(record: { c, m in o.recording = nil; o.pause(false); o.assign(which, path, c, m) }, cancel: { if o.recording == which { o.recording = nil; o.pause(false) } }))
                } else {
                    Button { o.problems[which] = nil; o.pause(true); o.recording = which } label: { Text(s.label).frame(width: 80) }.buttonStyle(OrstedButton()).accessibilityLabel("\(title), \(s.label). Change")
                    if s.on { IconButton(symbol: "xmark", label: "Remove this shortcut") { o.problems[which] = nil; o.set { $0[keyPath: path] = .none } } }
                }
            }
        }
    }

    func toggle(_ title: String, _ b: Binding<Bool>, _ note: String? = nil) -> some View { Setting(title: title, note: note) { Toggle("", isOn: b).toggleStyle(.switch).controlSize(.small).tint(Color(white: 0.55)).labelsHidden().accessibilityLabel(title) } }
    func pick<T: Hashable>(_ title: String, _ b: Binding<T>, _ l: [(T, String)], _ note: String? = nil, width: CGFloat = 170) -> some View { Setting(title: title, note: note) { Picker("", selection: b) { ForEach(l, id: \.0) { Text($0.1).tag($0.0) } }.labelsHidden().frame(width: width).accessibilityLabel(title) } }
    func input(_ hint: String, _ b: Binding<String>) -> some View { TextField(hint, text: b).textFieldStyle(.roundedBorder).font(.system(size: 12.5)).frame(width: 170).accessibilityLabel(hint) }

    @ViewBuilder var page: some View {
        switch o.tab {
        case "video":
            pick("Default format", o.bind(choice: \.format), Words.formats, o.value.defaults.format == "original" ? "Keeps the source video as it is, when Premiere can open it." : o.value.defaults.format == "prores" ? "Large files that play smoothly in the timeline." : "H.264. Not converted when the source already is.")
            pick("Preferred resolution", o.bind(choice: \.quality), Words.sizes, "Uses the closest smaller size when this one does not exist. Never enlarges.")
            toggle("Include audio", o.bind(choice: \.sound))
            toggle("Constant frame rate", o.bind(\.steady), "Converts only videos recorded with a variable frame rate, which can drift from the sound in Premiere.")
            toggle("Editing-friendly conversion", o.bind(\.convert), "Converts other formats to H.264 to reach your resolution. When off, MP4 prefers H.264 sources, even smaller ones.")
        case "audio":
            pick("Default format", o.bind(choice: \.audioFormat), Words.audio, "WAV avoids playback problems in Premiere. It does not improve the original recording.")
            pick("WAV sample rate", o.bind(\.rate), [(48000, "48 kHz"), (44100, "44.1 kHz")], width: 110)
            pick("WAV bit depth", o.bind(\.depth), [(16, "16-bit"), (24, "24-bit")], width: 110)
            pick("MP3 quality", o.bind(\.bitrate), [(320, "320 kbps"), (256, "256 kbps"), (192, "192 kbps")], width: 110)
        case "storage":
            pick("Save to", o.bind(\.place), [("project", "Project folder"), ("custom", "Custom folder"), ("downloads", "Downloads folder")], o.value.place == "project" ? "Next to your Premiere project, in Orsted Media." : o.value.place == "downloads" ? "In Downloads, in a folder named Orsted." : nil)
            Setting(title: "Custom folder", note: o.value.folder.isEmpty ? "Also used when no saved project is open." : (o.value.folder as NSString).abbreviatingWithTildeInPath) {
                HStack(spacing: 6) {
                    Button("Choose…") { let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true; p.prompt = "Choose"; if p.runModal() == .OK, let u = p.url { o.set { $0.folder = u.path } } }.buttonStyle(OrstedButton())
                    if !o.value.folder.isEmpty { IconButton(symbol: "xmark", label: "Remove the custom folder") { o.set { $0.folder = ""; if $0.place == "custom" { $0.place = "project" } } } }
                }
            }
            pick("File names", o.bind(\.template), [("title", "Title"), ("title_source", "Title - Source"), ("title_date", "Title - Date"), ("prefix", "Prefix Title")])
            if o.value.template == "prefix" { Setting(title: "Prefix") { input("Prefix", o.bind(\.prefix)) } }
            toggle("Reuse matching downloads", o.bind(\.reuse), "Quick Download and lists use the file you already have when the source, format and range are the same.")
        case "premiere":
            toggle("Import automatically", o.bind(\.autoImport), "Into the project that was active when the download started. The timeline is not changed.")
            pick("Import to", o.bind(\.bin), [("orsted", "Orsted Downloads bin"), ("selected", "Selected bin"), ("custom", "Another bin")], o.value.bin == "selected" ? "The bin selected in the Project panel, or the project root." : nil, width: 190)
            if o.value.bin == "custom" { Setting(title: "Bin name", note: "Created when it does not exist. Use / for a bin inside another.") { input("Bin name", o.bind(\.binName)) } }
            toggle("Select imported media", o.bind(\.reveal), "Shows the new item in the Project panel.")
        case "advanced":
            pick("Downloads at the same time", o.bind(\.limit), [(1, "1"), (2, "2"), (3, "3"), (4, "4")], width: 70)
            Setting(title: "Download engine", note: o.engineNote.isEmpty ? (o.diagnostics?["engine"] as? String).map { "yt-dlp \($0)" } ?? "Reading…" : o.engineNote) { Button("Update") { o.update() }.buttonStyle(OrstedButton()).disabled(o.working) }
            Setting(title: "Diagnostics", note: o.diagnostics.map { d in (d["ok"] as? Bool == true ? "Working. " : "Not working. Repair it in Orsted Launcher. ") + (d["media"] as? String ?? "") } ?? "Reading…", bad: o.diagnostics?["ok"] as? Bool == false) {
                Button("Copy") { let d = o.diagnostics ?? [:]; NSPasteboard.general.clearContents(); NSPasteboard.general.setString("Orsted Downloader \(o.version)\n" + d.keys.sorted().map { "\($0): \(d[$0]!)" }.joined(separator: "\n"), forType: .string) }.buttonStyle(OrstedButton()).disabled(o.diagnostics == nil)
            }
            Setting(title: "Download history", note: "Stored only on this Mac. Clearing it keeps your files.") { Button("Clear") { o.clearHistory() }.buttonStyle(OrstedButton()) }
            Setting(title: "Restore defaults", note: "Resets all settings. Your files and history stay.") { Button("Restore") { let w = o.value.welcomed; o.problems = [:]; o.set { $0 = Preferences(); $0.welcomed = w } }.buttonStyle(OrstedButton()) }
        case "about":
            VStack(alignment: .leading, spacing: 14) {
                AboutOrsted(tool: "Orsted Downloader", version: o.version, logo: logo, notices: notices)
                Text("Download only media you own, or that you have permission or a license to use. Orsted does not open private, paid or protected media, and it sends nothing about you or your downloads to Orsted.").font(.system(size: 11.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }.padding(.vertical, 20)
        default:
            key("open", "Open Downloader", \.openKey, "Shortcuts work while Premiere Pro is in front.")
            key("video", "Quick Download Video", \.videoKey, "Downloads the copied link without opening the window.")
            key("audio", "Quick Download Audio", \.audioKey, "Same, for sound only.")
            pick("Quick Download uses", o.bind(\.quick), [("last", "My last choices"), ("defaults", "Defaults in Settings")])
            toggle("Detect copied links", o.bind(\.clipboard), "Fills in a supported link when the Downloader opens. Nothing else in the clipboard is kept.")
            pick("Notifications", o.bind(\.notices), [("all", "All"), ("results", "Only results"), ("off", "Off")], o.value.notices == "off" ? "Failed downloads stay in History." : nil, width: 130)
            toggle("Use macOS notifications", Binding(get: { o.value.system }, set: { on in if on { Notice.allow { ok in o.set { $0.system = ok }; o.problems["system"] = ok ? nil : "Allow Orsted Downloader in System Settings > Notifications." } } else { o.set { $0.system = false } } }), o.problems["system"] ?? "When a download ends while you are in another app.")
            toggle("Window animations", o.bind(\.animations), Look.reduced ? "Off now, because Reduce Motion is on in macOS." : nil)
            toggle("Remember window position", Binding(get: { o.value.remember }, set: { on in o.set { $0.remember = on; if !on { $0.spot = nil } } }))
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 2) {
                ForEach(Self.tabs, id: \.0) { t in
                    Button { o.tab = t.0 } label: { Text(t.1).font(.system(size: 12.5, weight: .medium)).foregroundStyle(o.tab == t.0 ? Theme.text : Theme.muted).padding(.horizontal, 10).frame(height: 26).background(RoundedRectangle(cornerRadius: 6).fill(o.tab == t.0 ? Theme.hover : .clear)).contentShape(Rectangle()) }
                        .buttonStyle(.plain).accessibilityAddTraits(o.tab == t.0 ? .isSelected : [])
                }
            }.padding(.top, 6).padding(.bottom, 12)
            Rectangle().fill(Theme.line).frame(height: 1)
            ScrollView { VStack(spacing: 0) { page }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 22).padding(.bottom, 14) }
        }.frame(width: 540, height: 560).background(Theme.background).preferredColorScheme(.dark).onChange(of: o.tab) { _, t in if t == "advanced" && o.diagnostics == nil { o.diagnose() } }
    }
}

@MainActor final class SettingsWindow: NSObject, NSWindowDelegate {
    let options: Options, resources: URL
    private var window: NSWindow?
    private(set) var isOpen = false
    var back: () -> Void = {}

    init(options: Options, resources: URL) { self.options = options; self.resources = resources }

    func open(_ tab: String) {
        options.refresh()
        options.tab = tab
        if tab == "advanced" && options.diagnostics == nil { options.diagnose() }
        isOpen = true
        if window == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 540, height: 560), styleMask: [.titled, .closable], backing: .buffered, defer: true)
            w.title = "Downloader Settings"
            w.titlebarAppearsTransparent = true
            w.backgroundColor = NSColor(white: 0x14 / 255, alpha: 1)
            w.appearance = NSAppearance(named: .darkAqua)
            w.isReleasedWhenClosed = false
            w.level = .floating
            w.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
            w.delegate = self
            let logo = NSImage(contentsOf: resources.appendingPathComponent("logo-on-dark.png")) ?? NSImage(), notices = resources.appendingPathComponent("THIRD-PARTY-NOTICES.md")
            w.contentView = NSHostingView(rootView: SettingsPages(o: options, logo: logo) { NSWorkspace.shared.open(notices) })
            w.center()
            window = w
        }
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func windowWillClose(_ n: Notification) { isOpen = false; if options.recording != nil { options.recording = nil; options.pause(false) }; options.problems = [:]; options.engineNote = ""; back() }
}
