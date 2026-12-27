import AppKit
import SwiftUI

@main struct LookTest {
    @MainActor static func shoot(_ w: NSWindow, _ name: String) {
        RunLoop.main.run(until: Date().addingTimeInterval(0.35))
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        p.arguments = ["-x", "-o", "-l", "\(w.windowNumber)", "\(CommandLine.arguments[2])/\(name).png"]
        try! p.run()
        p.waitUntilExit()
    }

    @MainActor static func main() throws {
        NSApplication.shared.setActivationPolicy(.accessory)
        Surface.glass = CommandLine.arguments.count > 4
        let index = Index(), palette = Palette(index: index), items = try JSONDecoder().decode([Item].self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
        index.load(items)
        let level = NSWindow.Level.floating
        palette.present = { $0.level = level; $0.orderFrontRegardless() }
        palette.preferences.animations = false
        func query(_ q: String, _ name: String) { palette.field.stringValue = q; palette.search(); shoot(palette.panel, name) }
        palette.show()
        shoot(palette.panel, "empty")
        for (q, n) in [("gb", "gb"), ("zoom", "zoom"), ("110", "same-name"), ("t:", "transitions"), ("zzzz", "none")] { query(q, n) }
        index.aliases = [Alias(alias: "zi", id: "preset:gone", name: "Zoom In Fast", missing: true)]
        query("zi", "broken-alias")
        palette.hide()
        let zoom = items.first { $0.category == "preset" && $0.name.lowercased().hasPrefix("zoom in") }!
        palette.show(mode: .alias(Row(id: zoom.id, name: zoom.name, category: zoom.category)))
        palette.field.stringValue = "zi"
        palette.say("“zi” already opens “Zoom Out”. Press Return again to replace it.")
        shoot(palette.panel, "alias")
        palette.hide()
        let model = SettingsModel()
        model.version = "0.2.0-rc.1"
        model.counts = Counts(effects: 1068, presets: 1357, transitions: 48)
        model.aliases = [Alias(alias: "gb", id: "video:AE.ADBE Gaussian Blur 2", name: "Desfoque Gaussiano"), Alias(alias: "zi", id: zoom.id, name: zoom.name), Alias(alias: "sh", id: "preset:gone", name: "Shake 3", missing: true)]
        let logo = NSImage(contentsOfFile: CommandLine.arguments[3])!
        for (t, rows) in [("general", 0), ("aliases", 0), ("about", 0)] {
            _ = rows
            model.tab = t
            let w = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 480, height: 560), styleMask: [.titled, .closable], backing: .buffered, defer: false)
            w.title = "Quick Search Settings"
            w.titlebarAppearsTransparent = true
            w.backgroundColor = NSColor(white: 0x14 / 255, alpha: 1)
            w.appearance = NSAppearance(named: .darkAqua)
            w.contentView = NSHostingView(rootView: SettingsRoot(model: model, logo: logo) {})
            w.level = level
            w.orderBack(nil)
            shoot(w, "settings-" + t)
            w.orderOut(nil)
        }
    }
}
