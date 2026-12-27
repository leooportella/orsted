import AppKit

enum Icon {
    private static var cache: [String: NSImage] = [:]
    static let symbols = ["video": "camera.filters", "audio": "waveform", "preset": "wand.and.stars", "transition": "square.split.diagonal", "command": "command"]
    static func symbol(_ name: String, _ size: CGFloat = 13) -> NSImage? {
        let key = "\(name)\(size)"
        if let i = cache[key] { return i }
        let i = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: size, weight: .regular))
        cache[key] = i
        return i
    }
}

final class ResultRow: NSTableRowView {
    override var isEmphasized: Bool { get { true } set {} }
    override func drawSelection(in dirtyRect: NSRect) { Look.picked.setFill(); NSBezierPath(roundedRect: bounds.insetBy(dx: 7, dy: 1), xRadius: 8, yRadius: 8).fill() }
    override func drawBackground(in dirtyRect: NSRect) {}
}

final class ResultCell: NSTableCellView {
    private let icon = NSImageView(), name = NSTextField(labelWithString: ""), detail = NSTextField(labelWithString: "")

    init() {
        super.init(frame: .zero)
        identifier = NSUserInterfaceItemIdentifier("result")
        name.font = .systemFont(ofSize: 14)
        detail.font = .systemFont(ofSize: 12)
        detail.textColor = Look.muted
        detail.alignment = .right
        for l in [name, detail] { l.lineBreakMode = .byTruncatingTail; l.cell?.usesSingleLineMode = true }
        detail.lineBreakMode = .byTruncatingHead
        for v in [icon, name, detail] { addSubview(v) }
    }

    required init?(coder: NSCoder) { nil }

    func fill(_ r: Row) {
        icon.image = Icon.symbol(r.broken ? "questionmark.circle" : r.audio ? "waveform" : Icon.symbols[r.category] ?? "circle")
        icon.contentTintColor = r.dim ? Look.faint : Look.muted
        name.stringValue = r.name
        name.textColor = r.dim ? Look.muted : Look.text
        detail.stringValue = r.detail
        setAccessibilityLabel([r.name, Index.kinds[r.category], r.detail].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let h = bounds.height, right = bounds.width - 18, room = right - 48
        let d = detail.stringValue.isEmpty ? 0 : min(ceil(detail.attributedStringValue.size().width) + 6, room * 0.55), n = min(ceil(name.attributedStringValue.size().width) + 6, d > 0 ? room - d - 14 : room)
        icon.frame = NSRect(x: 18, y: (h - 18) / 2, width: 20, height: 18)
        name.frame = NSRect(x: 48, y: (h - 18) / 2, width: n, height: 18)
        detail.frame = NSRect(x: right - d, y: (h - 16) / 2, width: d, height: 16)
    }
}

final class ResultTable: NSTableView {
    var context: (Int) -> Void = { _ in }
    override var acceptsFirstResponder: Bool { false }
    override func rightMouseDown(with event: NSEvent) { let r = row(at: convert(event.locationInWindow, from: nil)); if r >= 0 { context(r) } }
}

final class GearButton: NSButton {
    override var acceptsFirstResponder: Bool { false }
    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with event: NSEvent) { contentTintColor = Look.text }
    override func mouseExited(with event: NSEvent) { contentTintColor = Look.faint }
}

final class PalettePanel: FloatingPanel {
    var command: (NSEvent) -> Bool = { _ in false }
    override var canBecomeKey: Bool { true }
    override func performKeyEquivalent(with event: NSEvent) -> Bool { command(event) || super.performKeyEquivalent(with: event) }
}

struct Samples { var key: [Double] = [], frame: [Double] = [], search: [Double] = [], close: [Double] = []; mutating func add(_ k: WritableKeyPath<Samples, [Double]>, _ v: Double) { self[keyPath: k].append(v); if self[keyPath: k].count > 2000 { self[keyPath: k].removeFirst(1000) } } }

final class Palette: NSObject, NSTextFieldDelegate, NSTableViewDataSource, NSTableViewDelegate, NSWindowDelegate, NSMenuDelegate {
    enum Mode: Equatable { case search, pick, alias(Row) }
    static let width: CGFloat = 520, fieldHeight: CGFloat = 52, rowHeight: CGFloat = 36, padding: CGFloat = 7, noteHeight: CGFloat = 32

    let index: Index
    let panel = PalettePanel(key: true)
    var preferences = Preferences()
    var undoLabel: String?
    var indexing = false
    private(set) var rows: [Row] = []
    private(set) var visible = false
    private(set) var mode = Mode.search
    var samples = Samples()

    var run: (Row, Bool) -> Void = { _, _ in }
    var undo: () -> Void = {}
    var favorite: (Row) -> Void = { _ in }
    var setAlias: (Row, String) -> Void = { _, _ in }
    var openSettings: (String) -> Void = { _ in }
    var opened: () -> Void = {}
    var closed: () -> Void = {}
    var moved: (NSPoint) -> Void = { _ in }
    var present: (NSPanel) -> Void = { $0.makeKeyAndOrderFront(nil) }

    private let surface = Surface(radius: Look.radius)
    let field = NSTextField()
    private let gear = GearButton()
    private let glyph = NSImageView(), line = NSView(), note = NSTextField(labelWithString: "")
    private let table = ResultTable(), scroll = NSScrollView()
    private let ghost = FloatingPanel(key: false), ghostSurface = Surface(radius: Look.radius), ghostImage = NSImageView()
    private var top = NSPoint.zero, began: TimeInterval = 0, tick: CADisplayLink?, fired = false, tracking = false, origin: NSPoint?, replacing: String?

    init(index: Index) {
        self.index = index
        super.init()
        let host = NSView()
        host.wantsLayer = true
        panel.contentView = host
        surface.frame = host.bounds
        surface.autoresizingMask = [.width, .height]
        host.addSubview(surface)
        panel.delegate = self
        panel.isMovableByWindowBackground = true
        panel.setAccessibilityLabel("Orsted Quick Search")
        panel.command = { [weak self] in self?.shortcut($0) ?? false }
        let c = surface.content
        glyph.contentTintColor = Look.muted
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: 20, weight: .regular)
        field.textColor = Look.text
        field.cell?.usesSingleLineMode = true
        field.cell?.isScrollable = true
        field.delegate = self
        field.setAccessibilityLabel("Search effects, presets and transitions")
        gear.isBordered = false
        gear.imagePosition = .imageOnly
        gear.image = Icon.symbol("gearshape", 14)
        gear.contentTintColor = Look.faint
        gear.focusRingType = .none
        gear.refusesFirstResponder = true
        gear.toolTip = "Settings (⌘,)"
        gear.setAccessibilityLabel("Settings")
        gear.target = self
        gear.action = #selector(settings)
        panel.allowsToolTipsWhenApplicationIsInactive = true
        line.wantsLayer = true
        line.layer?.backgroundColor = Look.line.cgColor
        note.font = .systemFont(ofSize: 12.5)
        note.textColor = Look.muted
        note.lineBreakMode = .byTruncatingTail
        table.addTableColumn(NSTableColumn(identifier: NSUserInterfaceItemIdentifier("c")))
        table.headerView = nil
        table.backgroundColor = .clear
        table.style = .plain
        table.intercellSpacing = .zero
        table.rowHeight = Self.rowHeight
        table.allowsEmptySelection = false
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.doubleAction = #selector(doubled)
        table.context = { [weak self] in self?.pick($0); self?.actions(at: nil) }
        table.setAccessibilityLabel("Results")
        scroll.documentView = table
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = false
        scroll.verticalScrollElasticity = .none
        scroll.automaticallyAdjustsContentInsets = false
        for v in [glyph, field, gear, line, note, scroll] { c.addSubview(v) }
        ghost.contentView = ghostSurface
        ghostImage.imageScaling = .scaleNone
        ghostImage.autoresizingMask = [.width, .height]
        ghostSurface.content.addSubview(ghostImage)
        reset()
    }

    func warm() {
        panel.alphaValue = 0
        panel.ignoresMouseEvents = true
        rows = index.recents()
        layout()
        table.reloadData()
        panel.orderFrontRegardless()
        panel.displayIfNeeded()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [self] in if !visible { panel.orderOut(nil); reset() }; panel.ignoresMouseEvents = false }
    }

    private func reset(_ next: Mode = .search) {
        mode = next
        rows = []
        replacing = nil
        note.stringValue = ""
        field.stringValue = ""
        var hint = "Search effects, presets and transitions", symbol = "magnifyingglass"
        if case .alias(let r) = next { hint = "New alias"; symbol = "tag"; field.stringValue = index.aliases.first { $0.id == r.id }?.alias ?? ""; note.stringValue = about(r) }
        if next == .pick { hint = "Choose an item for the new alias"; symbol = "tag" }
        glyph.image = Icon.symbol(symbol, 17)
        field.placeholderAttributedString = NSAttributedString(string: hint, attributes: [.font: field.font!, .foregroundColor: Look.faint])
        table.reloadData()
        layout()
    }

    private func about(_ r: Row) -> String { "Alias for “\(r.name)”. " + (index.aliases.contains { $0.id == r.id } ? "Empty removes it." : "Return saves it.") }

    private func layout() {
        let shown = CGFloat(min(rows.count, max(3, min(12, preferences.rows)))), list = rows.isEmpty ? 0 : shown * Self.rowHeight + Self.padding * 2, extra = note.stringValue.isEmpty ? 0 : Self.noteHeight
        let h = Self.fieldHeight + list + extra
        let f = NSRect(x: top.x, y: top.y - h, width: Self.width, height: h)
        if panel.frame != f { panel.setFrame(f, display: false) }
        glyph.frame = NSRect(x: 16, y: h - 36, width: 22, height: 20)
        field.frame = NSRect(x: 46, y: h - 39, width: Self.width - 96, height: 26)
        gear.contentTintColor = Look.faint
        gear.frame = NSRect(x: Self.width - 42, y: h - 40, width: 28, height: 28)
        line.isHidden = list + extra == 0
        line.frame = NSRect(x: 0, y: h - Self.fieldHeight, width: Self.width, height: 1)
        note.frame = NSRect(x: 48, y: 8, width: Self.width - 64, height: 17)
        scroll.isHidden = rows.isEmpty
        scroll.frame = NSRect(x: 0, y: extra + Self.padding, width: Self.width, height: shown * Self.rowHeight)
        table.tableColumns[0].width = Self.width
        panel.invalidateShadow()
    }

    private func place() {
        let mouse = NSEvent.mouseLocation, under = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) }
        let screen = (preferences.position == "pointer" ? under : NSScreen.main ?? under) ?? NSScreen.screens.first
        guard var v = screen?.visibleFrame else { return }
        let full = Self.fieldHeight + CGFloat(preferences.rows) * Self.rowHeight + Self.padding * 2
        if preferences.position == "last", let s = preferences.spot, let home = NSScreen.screens.first(where: { NSPointInRect(NSPoint(x: s.x + Self.width / 2, y: s.y - 20), $0.visibleFrame) }) {
            top = NSPoint(x: s.x, y: s.y)
            v = home.visibleFrame
        } else if preferences.position == "pointer" { top = NSPoint(x: mouse.x - 60, y: mouse.y + Self.fieldHeight / 2) } else { top = NSPoint(x: v.midX - Self.width / 2, y: v.maxY - v.height * 0.22) }
        top.x = min(max(top.x, v.minX + 8), v.maxX - Self.width - 8).rounded()
        top.y = max(min(top.y, v.maxY - 8), v.minY + full + 8).rounded()
    }

    var animated: Bool { preferences.animations && !Look.reduced }
    var anchor: NSPoint { if !visible { place() }; return NSPoint(x: top.x + Self.width / 2, y: top.y) }

    func toggle(at time: TimeInterval) { visible ? hide() : show(at: time) }

    func show(at time: TimeInterval = ProcessInfo.processInfo.systemUptime, mode next: Mode = .search) {
        began = time
        fired = false
        ghost.orderOut(nil)
        place()
        visible = true
        reset(next)
        origin = panel.frame.origin
        let motion = animated
        panel.alphaValue = motion ? 0 : 1
        panel.ignoresMouseEvents = false
        present(panel)
        focus()
        if motion { enter() }
        let l = surface.displayLink(target: self, selector: #selector(frame))
        l.add(to: .main, forMode: .common)
        tick = l
        opened()
    }

    private func focus() {
        panel.makeFirstResponder(field)
        guard let e = field.currentEditor() as? NSTextView else { return }
        e.drawsBackground = false
        e.insertionPointColor = Look.text
        e.isContinuousSpellCheckingEnabled = false
        e.isAutomaticTextCompletionEnabled = false
    }

    @objc private func frame(_ l: CADisplayLink) {
        l.invalidate()
        tick = nil
        samples.add(\.frame, (l.targetTimestamp - CACurrentMediaTime() + ProcessInfo.processInfo.systemUptime - began) * 1000)
    }

    private func enter() {
        NSAnimationContext.runAnimationGroup { $0.duration = 0.12; $0.timingFunction = CAMediaTimingFunction(name: .easeOut); panel.animator().alphaValue = 1 }
        guard let layer = surface.layer else { return }
        let b = surface.bounds, from: CGFloat = 0.96
        var t = CATransform3DMakeTranslation(b.midX * (1 - from), b.height * (1 - from), 0)
        t = CATransform3DScale(t, from, from, 1)
        let a = CABasicAnimation(keyPath: "transform")
        a.fromValue = NSValue(caTransform3D: layer.anchorPoint == .zero ? t : CATransform3DMakeScale(from, from, 1))
        a.toValue = NSValue(caTransform3D: CATransform3DIdentity)
        a.duration = 0.13
        a.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1)
        layer.add(a, forKey: "enter")
    }

    func hide() {
        guard visible else { return }
        let t = ProcessInfo.processInfo.systemUptime
        visible = false
        tick?.invalidate()
        surface.layer?.removeAnimation(forKey: "enter")
        let fade = animated && panel.alphaValue > 0.5
        if fade, let rep = surface.content.bitmapImageRepForCachingDisplay(in: surface.content.bounds) {
            surface.content.cacheDisplay(in: surface.content.bounds, to: rep)
            let i = NSImage(size: surface.content.bounds.size)
            i.addRepresentation(rep)
            ghostImage.image = i
            ghost.setFrame(panel.frame, display: false)
            ghostImage.frame = ghostSurface.bounds
            ghost.alphaValue = 1
            ghost.orderFrontRegardless()
        }
        panel.orderOut(nil)
        samples.add(\.close, (ProcessInfo.processInfo.systemUptime - t) * 1000)
        if fade { NSAnimationContext.runAnimationGroup({ $0.duration = 0.08; ghost.animator().alphaValue = 0 }, completionHandler: { [weak self] in if self?.visible == false { self?.ghost.orderOut(nil) } }) }
        if let o = origin, abs(o.x - panel.frame.origin.x) > 3 || abs(panel.frame.maxY - top.y) > 3 { moved(NSPoint(x: panel.frame.minX, y: panel.frame.maxY)) }
        closed()
    }

    func windowDidBecomeKey(_ n: Notification) { if visible { samples.add(\.key, (ProcessInfo.processInfo.systemUptime - began) * 1000) } }
    func windowDidResignKey(_ n: Notification) { if visible && !tracking { hide() } }
    func windowDidMove(_ n: Notification) { if visible { top = NSPoint(x: panel.frame.minX, y: panel.frame.maxY) } }

    func search() {
        if case .alias(let r) = mode { note.stringValue = about(r); replacing = nil; layout(); return }
        let t = DispatchTime.now().uptimeNanoseconds, q = field.stringValue
        rows = index.run(q)
        if let l = undoLabel, let i = rows.firstIndex(where: { $0.id == "command:undo" }) { let r = rows[i]; rows[i] = Row(id: r.id, name: "Undo “\(l)”", category: r.category) }
        let typed = !Index.split(q).text.trimmingCharacters(in: .whitespaces).isEmpty
        note.stringValue = rows.isEmpty && typed ? (index.entries.count < 10 && indexing ? "Reading your effects and presets. Try again in a moment." : "No results") : ""
        list()
        samples.add(\.search, Double(DispatchTime.now().uptimeNanoseconds - t) / 1e6)
    }

    private func list() {
        table.reloadData()
        layout()
        if !rows.isEmpty { pick(0) }
    }

    func say(_ text: String) { note.stringValue = text; layout() }

    private func pick(_ i: Int) {
        guard !rows.isEmpty else { return }
        let k = max(0, min(rows.count - 1, i))
        table.selectRowIndexes([k], byExtendingSelection: false)
        table.scrollRowToVisible(k)
    }

    private var current: Row? { rows.indices.contains(table.selectedRow) ? rows[table.selectedRow] : nil }

    private func step(_ d: Int) {
        if rows.isEmpty {
            if case .alias = mode { return }
            guard d > 0, field.stringValue.isEmpty else { return }
            rows = index.recents()
            if rows.isEmpty { note.stringValue = "Recent items appear here after you apply something." }
            list()
            return
        }
        if d < 0 && table.selectedRow == 0 && field.stringValue.isEmpty { rows = []; list(); return }
        let n = table.selectedRow + d
        pick(abs(d) > 1 ? n : (n + rows.count) % rows.count)
    }

    private func confirm(alternate: Bool) {
        if case .alias(let r) = mode {
            let a = field.stringValue.trimmingCharacters(in: .whitespaces), key = Phrase.fold(a)
            if !a.isEmpty && key.isEmpty { say("Use at least one letter or number."); return }
            if let other = index.aliases.first(where: { Phrase.fold($0.alias) == key && $0.id != r.id }), !key.isEmpty, replacing != key { replacing = key; say("“\(a)” already opens “\(other.name)”. Press Return again to replace it."); return }
            setAlias(r, a)
            hide()
            return
        }
        guard let r = current, !fired else { return }
        if mode == .pick { if !r.broken && r.category != "command" { reset(.alias(r)); focus() }; return }
        if r.category == "command", r.id == "command:settings" || r.id == "command:about" { hide(); openSettings(r.id == "command:about" ? "about" : "general"); return }
        fired = true
        run(r, alternate)
        if preferences.autoClose || r.category == "command" { hide() } else { field.selectText(nil); fired = false }
    }

    @objc private func settings() { hide(); openSettings("general") }

    @objc private func doubled() { if table.clickedRow >= 0 { pick(table.clickedRow); confirm(alternate: NSEvent.modifierFlags.contains(.shift)) } }

    private func shortcut(_ e: NSEvent) -> Bool {
        let f = e.modifierFlags.intersection([.command, .shift, .option, .control]), k = e.charactersIgnoringModifiers?.lowercased() ?? ""
        guard e.type == .keyDown, let editor = field.currentEditor() as? NSTextView else { return false }
        if f == .control && k == "f" { if let r = current, r.category != "command", !r.broken, mode == .search { favorite(r) }; return true }
        guard f == .command || f == [.command, .shift] else { return false }
        switch k {
        case "a": editor.selectAll(nil)
        case "c": editor.copy(nil)
        case "x": editor.cut(nil)
        case "v": editor.pasteAsPlainText(nil)
        case "z": if field.stringValue.isEmpty && mode == .search && f == .command { if undoLabel != nil && !e.isARepeat { undo(); hide() } } else { f == .command ? editor.undoManager?.undo() : editor.undoManager?.redo() }
        case "k": if mode == .search { actions(at: table.selectedRow) }
        case ",": settings()
        case "w": hide()
        default: return false
        }
        return true
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy s: Selector) -> Bool {
        let e = NSApp.currentEvent, again = e?.type == .keyDown && e?.isARepeat == true
        switch s {
        case #selector(NSResponder.moveDown(_:)): step(1)
        case #selector(NSResponder.moveUp(_:)): step(-1)
        case #selector(NSResponder.pageDown(_:)), #selector(NSResponder.scrollPageDown(_:)): step(preferences.rows)
        case #selector(NSResponder.pageUp(_:)), #selector(NSResponder.scrollPageUp(_:)): step(-preferences.rows)
        case #selector(NSResponder.insertNewline(_:)), #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:)), #selector(NSResponder.insertLineBreak(_:)): if !again { confirm(alternate: e?.modifierFlags.contains(.shift) ?? false) }
        case #selector(NSResponder.cancelOperation(_:)): if !again { hide() }
        case #selector(NSResponder.insertTab(_:)): cycle(1)
        case #selector(NSResponder.insertBacktab(_:)): cycle(-1)
        case #selector(NSResponder.complete(_:)): break
        default: return false
        }
        return true
    }

    private func cycle(_ d: Int) {
        if case .alias = mode { return }
        let all = [nil, "p", "v", "a", "t", "c"], (category, text) = Index.split(field.stringValue), at = all.firstIndex { $0.flatMap { Index.prefixes[Character($0)] } == category } ?? 0
        let next = all[(at + d + all.count) % all.count], rest = text.trimmingCharacters(in: .whitespaces)
        field.stringValue = (next.map { $0 + ": " } ?? "") + rest
        field.currentEditor()?.selectedRange = NSRange(location: (field.stringValue as NSString).length, length: 0)
        search()
    }

    func controlTextDidChange(_ n: Notification) { search() }

    private func actions(at row: Int?) {
        guard let r = current, r.category != "command" || r.broken else { return }
        let m = NSMenu()
        func add(_ title: String, _ key: String, _ mods: NSEvent.ModifierFlags, _ f: @escaping () -> Void) { let i = NSMenuItem(title: title, action: #selector(choose), keyEquivalent: key); i.keyEquivalentModifierMask = mods; i.target = self; i.representedObject = f; m.addItem(i) }
        if !r.broken {
            if !r.dim { add(r.category == "transition" ? "Apply at End" : "Apply", "", []) { [self] in confirm(alternate: false) } }
            if r.category == "transition" { add("Apply at Start  (⇧Return)", "", []) { [self] in confirm(alternate: true) } }
            add(index.usage.favorites.contains(r.id) ? "Remove from Favorites" : "Add to Favorites", "f", .control) { [self] in favorite(r) }
            add(index.aliases.contains { $0.id == r.id } ? "Edit Alias…" : "Set Alias…", "", []) { [self] in reset(.alias(r)); focus(); field.selectText(nil) }
            if let p = index.item(r.id)?.path, !p.isEmpty { m.addItem(.separator()); let i = NSMenuItem(title: p.joined(separator: " / "), action: nil, keyEquivalent: ""); i.isEnabled = false; m.addItem(i) }
            if let b = index.item(r.id)?.blocked { let i = NSMenuItem(title: r.detail == "Not supported" ? "Not supported: " + b : r.detail, action: nil, keyEquivalent: ""); i.isEnabled = false; m.addItem(i) }
        } else { add("Manage Aliases…", "", []) { [self] in hide(); openSettings("aliases") } }
        m.appearance = NSAppearance(named: .darkAqua)
        tracking = true
        if let row { let f = table.convert(table.rect(ofRow: row), to: nil); m.popUp(positioning: nil, at: NSPoint(x: 44, y: f.minY - 2), in: panel.contentView) } else { m.popUp(positioning: nil, at: panel.mouseLocationOutsideOfEventStream, in: panel.contentView) }
        tracking = false
        if visible && !panel.isKeyWindow && mode == .search { panel.makeKey() }
    }

    @objc private func choose(_ i: NSMenuItem) { (i.representedObject as? () -> Void)?() }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }
    func tableView(_ t: NSTableView, viewFor c: NSTableColumn?, row: Int) -> NSView? {
        let cell = t.makeView(withIdentifier: NSUserInterfaceItemIdentifier("result"), owner: nil) as? ResultCell ?? ResultCell()
        cell.fill(rows[row])
        return cell
    }
    func tableView(_ t: NSTableView, rowViewForRow row: Int) -> NSTableRowView? { ResultRow() }

    func tableViewSelectionDidChange(_ n: Notification) {
        guard visible, let r = current, NSWorkspace.shared.isVoiceOverEnabled else { return }
        NSAccessibility.post(element: panel, notification: .announcementRequested, userInfo: [.announcement: r.name, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }
}
