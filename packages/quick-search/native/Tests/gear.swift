import AppKit

@main struct GearTest {
    @MainActor static func shoot(_ w: NSWindow, _ name: String) {
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture"); p.arguments = ["-x", "-o", "-l", "\(w.windowNumber)", CommandLine.arguments[1] + "/\(name).png"]; try! p.run(); p.waitUntilExit()
    }
    @MainActor static func find(_ v: NSView) -> NSButton? { if let b = v as? GearButton { return b }; for s in v.subviews { if let b = find(s) { return b } }; return nil }
    @MainActor static func main() {
        NSApplication.shared.setActivationPolicy(.accessory)
        var ok = 0, all = 0
        func check(_ n: String, _ v: Bool, _ i: String = "") { all += 1; if v { ok += 1 }; print(v ? "PASS" : "FAIL", n, i) }
        let index = Index(), palette = Palette(index: index)
        index.load([Item(id: "video:a", name: "Gaussian Blur", category: "video"), Item(id: "preset:z", name: "Zoom In", category: "preset")])
        palette.preferences.animations = false
        palette.present = { $0.level = .floating; $0.orderFrontRegardless() }
        var settings: [String] = [], ran = 0
        palette.openSettings = { settings.append($0) }
        palette.run = { _, _ in ran += 1 }
        palette.show()
        let g = find(palette.panel.contentView!)!
        let focused = { palette.field.currentEditor() != nil && palette.panel.firstResponder === palette.field.currentEditor() }
        check("the field has the focus when it opens", focused())
        shoot(palette.panel, "empty")
        palette.field.stringValue = "a very long search that goes on and on past the edge of the field"; palette.search(); shoot(palette.panel, "long")
        palette.field.stringValue = "z"; palette.search(); shoot(palette.panel, "results")
        check("tooltip", g.toolTip == "Settings (⌘,)", g.toolTip ?? "")
        check("the gear does not cover the field", !g.frame.intersects(palette.field.frame), "\(g.frame) \(palette.field.frame)")
        check("the gear cannot take the keyboard", !g.acceptsFirstResponder && !g.canBecomeKeyView)
        let c = g.convert(NSPoint(x: g.bounds.midX, y: g.bounds.midY), to: nil)
        check("a click there reaches the gear", palette.panel.contentView!.hitTest(c) === g)
        g.performClick(nil)
        check("a click opens Settings", settings == ["general"] && !palette.visible, "\(settings)")
        check("and applies nothing", ran == 0)
        palette.show(); palette.field.stringValue = "z"; palette.search()
        check("opening again has the focus and results", focused() && palette.rows.count > 0)
        let e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: palette.panel.windowNumber, context: nil, characters: ",", charactersIgnoringModifiers: ",", isARepeat: false, keyCode: 43)!
        check("the shortcut still works", palette.panel.performKeyEquivalent(with: e) && settings.count == 2)
        var t: [Double] = []
        for _ in 0..<40 { let a = CACurrentMediaTime(); palette.show(); palette.panel.displayIfNeeded(); t.append((CACurrentMediaTime() - a) * 1000); palette.hide(); RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        t.sort(); print("open median \(t[20]) ms, p95 \(t[37]) ms")
        print("\(ok)/\(all)")
    }
}
