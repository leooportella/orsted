import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor final class SettingsModel: ObservableObject {
    @Published var preferences = Preferences()
    @Published var usage = Usage()
    @Published var aliases: [Alias] = []
    @Published var counts = Counts()
    @Published var version = ""
    @Published var tab = "general"
    @Published var recording: String?
    @Published var problems: [String: String] = [:]
    var send: ([String: Any]) -> Void = { _ in }
    var pickAlias: () -> Void = {}
    var pause: (Bool) -> Void = { _ in }

    func patch(_ key: String, _ value: Any) { send(["t": "set", "patch": [key: value]]) }

    func assign(_ which: String, _ code: Int, _ mods: Int) {
        let other = which == "shortcut" ? preferences.repeatLast : preferences.shortcut
        if let p = Keys.problem(code, mods) { problems[which] = p + " The shortcut was not changed."; return }
        if other?.code == code && other?.mods == mods { problems[which] = "Quick Search already uses it for the other shortcut."; return }
        problems[which] = nil
        send(["t": "shortcut", "which": which, "code": code, "mods": mods, "label": Keys.label(code, mods)])
    }
}

final class RecorderView: NSView {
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

struct Recorder: NSViewRepresentable {
    let record: (Int, Int) -> Void, cancel: () -> Void
    func makeNSView(context: Context) -> RecorderView { let v = RecorderView(); v.record = record; v.cancel = cancel; return v }
    func updateNSView(_ v: RecorderView, context: Context) {}
}

struct SettingsRow<C: View>: View {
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

struct SettingsRoot: View {
    @ObservedObject var model: SettingsModel
    let logo: NSImage
    let notices: () -> Void
    static let tabs = [("general", "General"), ("aliases", "Aliases"), ("about", "About")]

    func shortcut(_ which: String, _ title: String, _ value: Shortcut?, _ note: String) -> some View {
        SettingsRow(title: title, note: model.problems[which] ?? note, bad: model.problems[which] != nil) {
            HStack(spacing: 6) {
                if model.recording == which {
                    Text("Press keys").font(.system(size: 12)).foregroundStyle(Theme.muted).frame(width: 104, height: 27).background(RoundedRectangle(cornerRadius: 5).stroke(Theme.text, lineWidth: 1))
                        .overlay(Recorder(record: { c, m in model.recording = nil; model.pause(false); model.assign(which, c, m) }, cancel: { if model.recording == which { model.recording = nil; model.pause(false) } }))
                } else {
                    Button { model.problems[which] = nil; model.pause(true); model.recording = which } label: { Text(value?.label ?? "None").frame(width: 80) }.buttonStyle(OrstedButton()).accessibilityLabel("\(title), \(value?.label ?? "none"). Change")
                }
                if which == "repeatLast", value != nil, model.recording != which { IconButton(symbol: "xmark", label: "Remove this shortcut") { model.send(["t": "shortcut", "which": which]) } }
            }
        }
    }

    func toggle(_ key: String, _ path: KeyPath<Preferences, Bool>, _ title: String, _ note: String? = nil) -> some View {
        SettingsRow(title: title, note: note) { Toggle("", isOn: Binding(get: { model.preferences[keyPath: path] }, set: { model.patch(key, $0) })).toggleStyle(.switch).controlSize(.small).tint(Color(white: 0.55)).labelsHidden().accessibilityLabel(title) }
    }

    var general: some View {
        VStack(spacing: 0) {
            shortcut("shortcut", "Open Quick Search", model.preferences.shortcut, "Works while Premiere Pro is in front.")
            shortcut("repeatLast", "Repeat Last", model.preferences.repeatLast, "Applies the last item again to the selected clips.")
            SettingsRow(title: "Window position") {
                Picker("", selection: Binding(get: { model.preferences.position }, set: { model.patch("position", $0) })) { Text("Center of the screen").tag("center"); Text("At the pointer").tag("pointer"); Text("Where I leave it").tag("last") }.labelsHidden().frame(width: 170).accessibilityLabel("Window position")
            }
            SettingsRow(title: "Visible results") {
                Picker("", selection: Binding(get: { model.preferences.rows }, set: { model.patch("rows", $0) })) { ForEach(3..<11) { Text("\($0)").tag($0) } }.labelsHidden().frame(width: 70).accessibilityLabel("Visible results")
            }
            toggle("autoClose", \.autoClose, "Close after applying")
            toggle("animations", \.animations, "Window animations", Look.reduced ? "Off now, because Reduce Motion is on in macOS." : nil)
            toggle("adaptive", \.adaptive, "Learn from use", "Recent and frequent items rise in the results. Exact names and aliases always come first.")
            SettingsRow(title: "Effects and presets", note: model.counts.note ?? (model.counts.busy ? "Reading…" : "\(model.counts.effects) effects, \(model.counts.presets) presets, \(model.counts.transitions) transitions. Updates on its own.")) {
                Button("Refresh") { model.send(["t": "refresh"]) }.buttonStyle(OrstedButton()).disabled(model.counts.busy)
            }
            SettingsRow(title: "Other preset files", note: "Your Premiere presets are always included.") {
                Button("Add…") {
                    let p = NSOpenPanel()
                    p.allowedContentTypes = [UTType(filenameExtension: "prfpset") ?? .data]
                    p.allowsMultipleSelection = true
                    if p.runModal() == .OK { model.send(["t": "files", "add": p.urls.map(\.path)]) }
                }.buttonStyle(OrstedButton())
            }
            ForEach(model.preferences.files, id: \.self) { f in
                HStack { Text((f as NSString).lastPathComponent).font(.system(size: 12)).foregroundStyle(Theme.muted).lineLimit(1).help(f); Spacer(); IconButton(symbol: "xmark", label: "Stop using this file") { model.send(["t": "files", "remove": f]) } }.padding(.leading, 12)
            }
            SettingsRow(title: "Recent and favorites", note: "\(model.usage.recent.count) recent, \(model.usage.favorites.count) favorite\(model.usage.favorites.count == 1 ? "" : "s").") {
                Menu("Clear") { Button("Clear Recent and Learned Ranking") { model.send(["t": "clear", "what": "recent"]) }; Button("Clear Favorites") { model.send(["t": "clear", "what": "favorites"]) } }.frame(width: 90)
            }
        }
    }

    var aliasList: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center) {
                Text("Type an alias in Quick Search to put its item first. You can also press ⌘K on any result.").font(.system(size: 12)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 16)
                Button("Add…") { model.pickAlias() }.buttonStyle(OrstedButton())
            }.padding(.vertical, 12)
            Rectangle().fill(Theme.line).frame(height: 1)
            if let p = model.problems["alias"] { Text(p).font(.system(size: 11.5)).foregroundStyle(Theme.bad).padding(.top, 8) }
            if model.aliases.isEmpty { Text("No aliases yet.").font(.system(size: 12)).foregroundStyle(Theme.muted).padding(.vertical, 14) }
            ForEach(model.aliases, id: \.alias) { a in AliasRow(model: model, alias: a) }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                ForEach(Self.tabs, id: \.0) { t in
                    Button { model.tab = t.0 } label: {
                        Text(t.1).font(.system(size: 12.5, weight: .medium)).foregroundStyle(model.tab == t.0 ? Theme.text : Theme.muted).padding(.horizontal, 14).frame(height: 26).background(RoundedRectangle(cornerRadius: 6).fill(model.tab == t.0 ? Theme.hover : .clear)).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityAddTraits(model.tab == t.0 ? .isSelected : [])
                }
            }.padding(.top, 6).padding(.bottom, 12)
            Rectangle().fill(Theme.line).frame(height: 1)
            ScrollView {
                Group {
                    switch model.tab {
                    case "aliases": aliasList
                    case "about": AboutOrsted(tool: "Orsted Quick Search", version: model.version, logo: logo, notices: notices).padding(.vertical, 20)
                    default: general
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 22).padding(.bottom, 14)
            }
        }.frame(width: 480, height: 560).background(Theme.background).preferredColorScheme(.dark)
    }
}

struct AliasRow: View {
    @ObservedObject var model: SettingsModel
    let alias: Alias
    @Local var text = ""
    var body: some View {
        HStack(spacing: 12) {
            TextField("", text: $text).textFieldStyle(.roundedBorder).font(.system(size: 12.5)).frame(width: 90).accessibilityLabel("Alias for \(alias.name)").onSubmit(save)
            VStack(alignment: .leading, spacing: 1) {
                Text(alias.name).font(.system(size: 12.5)).foregroundStyle(alias.missing == true ? Theme.muted : Theme.text).lineLimit(1)
                Text(alias.missing == true ? "Not found. It was renamed, deleted or its file was removed." : Index.kinds[Index.category(alias.id)] ?? "").font(.system(size: 11)).foregroundStyle(alias.missing == true ? Theme.warn : Theme.muted)
            }
            Spacer()
            if text != alias.alias { Button("Save", action: save).buttonStyle(OrstedButton(primary: true)) }
            IconButton(symbol: "trash", label: "Remove alias \(alias.alias)") { model.send(["t": "alias", "id": alias.id, "alias": "", "was": alias.alias]) }
        }.padding(.vertical, 8).overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }.onAppear { text = alias.alias }
    }
    func save() {
        let key = Phrase.fold(text)
        model.problems["alias"] = nil
        if key.isEmpty { model.problems["alias"] = "Use at least one letter or number."; return }
        if let o = model.aliases.first(where: { $0 != alias && Phrase.fold($0.alias) == key }) { model.problems["alias"] = "“\(text)” already opens “\(o.name)”."; return }
        model.send(["t": "alias", "id": alias.id, "alias": text.trimmingCharacters(in: .whitespaces), "was": alias.alias])
    }
}

@MainActor final class SettingsWindow: NSObject, NSWindowDelegate {
    let model = SettingsModel()
    private var window: NSWindow?
    var back: () -> Void = {}
    var resources = Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")
    private(set) var isOpen = false

    func open(_ tab: String) {
        model.tab = tab
        isOpen = true
        if window == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 560), styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: true)
            w.title = "Quick Search Settings"
            w.titlebarAppearsTransparent = true
            w.backgroundColor = NSColor(white: 0x14 / 255, alpha: 1)
            w.appearance = NSAppearance(named: .darkAqua)
            w.isReleasedWhenClosed = false
            w.level = .floating
            w.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
            w.delegate = self
            w.styleMask.remove(.fullSizeContentView)
            let logo = NSImage(contentsOf: resources.appendingPathComponent("logo-on-dark.png")) ?? NSImage(), notices = resources.appendingPathComponent("THIRD-PARTY-NOTICES.md")
            w.contentView = NSHostingView(rootView: SettingsRoot(model: model, logo: logo) { NSWorkspace.shared.open(notices) })
            w.center()
            window = w
        }
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func close() { window?.close() }
    func windowWillClose(_ n: Notification) { isOpen = false; model.recording = nil; model.problems = [:]; back() }
}
