import AppKit
import SwiftUI

@main struct LookTest {
    @MainActor static func wait(_ limit: Double, _ done: () -> Bool = { false }) { let end = Date().addingTimeInterval(limit); while Date() < end && !done() { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) } }
    @MainActor static func shoot(_ w: NSWindow, _ name: String) {
        wait(0.4)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        p.arguments = ["-x", "-o", "-l", "\(w.windowNumber)", "\(CommandLine.arguments[2])/\(name).png"]
        try! p.run()
        p.waitUntilExit()
    }
    static func job(_ id: String, _ title: String, _ state: String, _ more: [String: Any] = [:]) -> Job {
        var j: [String: Any] = ["id": id, "key": id, "url": "https://x", "source": "YouTube", "title": title, "state": state, "mode": "video", "note": "", "text": "", "reused": false, "quick": false, "auto": true]
        for (k, v) in more { j[k] = v }
        return try! Engine.read(Job.self, j)
    }

    @MainActor static func main() throws {
        NSApplication.shared.setActivationPolicy(.accessory)
        let a = CommandLine.arguments, support = URL(fileURLWithPath: a[1]), brand = URL(fileURLWithPath: a[3])
        let store = Store(support), engine = Engine(folder: support), host = Host(), model = Model(engine: engine, host: host, store: store)
        store.change { $0.animations = false; $0.last = Choice() }
        let window = Window(model: model, emblem: NSImage(contentsOf: brand.appendingPathComponent("emblem-small.png"))!)
        window.present = { $0.level = .floating; $0.orderFrontRegardless() }
        window.show()
        shoot(window.panel, "1-initial")
        model.accept("https://vimeo.com/12345")
        wait(1)
        shoot(window.panel, "2-unsupported")
        model.accept("https://www.youtube.com/watch?v=aqz-KE-bpKQ")
        wait(0.6)
        shoot(window.panel, "3-reading")
        wait(20) { model.plan != nil }
        shoot(window.panel, "4-preview")
        model.trimming = true
        model.start = "1:00.5"
        model.end = "1:10.5"
        model.replan()
        shoot(window.panel, "5-trim")
        model.end = "0:30"
        shoot(window.panel, "6-trim-problem")
        model.trimming = false
        model.change { $0.mode = "audio" }
        wait(0.4)
        shoot(window.panel, "7-audio")
        model.change { $0.mode = "video"; $0.quality = 0; $0.format = "original" }
        wait(0.4)
        shoot(window.panel, "7b-wide")
        model.change { $0.mode = "video"; $0.quality = 1440; $0.format = "mp4" }
        wait(0.4)
        model.jobs = [job("a", "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film", "downloading", ["progress": 0.43, "speed": 18_400_000.0])]
        shoot(window.panel, "8-downloading")
        model.clear()
        model.jobs = [job("a", "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film", "saved", ["path": "/x", "import": ["state": "imported", "message": "Orsted Downloads"]]), job("b", "2026 Total Solar Eclipse Over Spain", "processing", ["progress": 0.7]), job("c", "What's it like to float through the International Space Station?", "saved", ["path": "/x", "import": ["state": "later", "message": "No project is open in Premiere."]]), job("d", "2026 is one for the history books 🥹💫", "failed", ["error": ["code": "network", "message": "The connection was lost. Check your internet and try again.", "detail": ""]]), job("e", "", "waiting")]
        shoot(window.panel, "9-jobs")
        model.jobs = []
        model.accept("https://www.youtube.com/shorts/QP5Fs3AYuWE\nhttps://www.tiktok.com/@nasa/video/7719178386123312398 https://youtu.be/BaW_jenozKc https://www.instagram.com/reel/DSXyuh8AYKa/ https://youtu.be/QP5Fs3AYuWE")
        wait(25) { model.media.count > 1 && model.media.allSatisfy { $0.state != .reading } }
        shoot(window.panel, "10-batch")
        model.clear()
        model.accept("https://www.youtube.com/playlist?list=PLiuUQ9asub3Ta8mqP5LNiOhOygRzue8kN")
        wait(20) { model.collection != nil }
        shoot(window.panel, "11-collection")
        model.clear()
        let e = { (id: String, t: String, s: String, m: [String: Any]) -> Entry in try! Engine.read(Entry.self, ["id": id, "date": "2026-12-23T17:17:41-03:00", "title": t, "url": "https://x", "source": "TikTok", "status": s, "mode": "video", "missing": false].merging(m) { $1 }) }
        model.entries = [e("1", "2026 is one for the history books 🥹💫", "done", ["path": "/x", "format": "H.264, 720 x 1280, 30 fps"]), e("2", "A moved file", "done", ["path": "/y", "missing": true]), e("3", "https://www.youtube.com/watch?v=BaW_jenozKc", "failed", ["reason": "This media is not available. It may have been removed."])]
        model.page = "history"
        shoot(window.panel, "12-history")
        window.hide()
        let notice = Notice()
        let options = Options(store: store, engine: engine, host: host, version: "0.1.0-rc.1"), logo = NSImage(contentsOf: brand.appendingPathComponent("logo-on-dark-600.png"))!
        options.diagnose()
        wait(15) { options.diagnostics != nil }
        for t in SettingsPages.tabs.map(\.0) {
            options.tab = t
            let w = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 540, height: 560), styleMask: [.titled, .closable], backing: .buffered, defer: false)
            w.title = "Downloader Settings"
            w.titlebarAppearsTransparent = true
            w.backgroundColor = NSColor(white: 0x14 / 255, alpha: 1)
            w.appearance = NSAppearance(named: .darkAqua)
            w.contentView = NSHostingView(rootView: SettingsPages(o: options, logo: logo) {})
            w.level = .floating
            w.orderFrontRegardless()
            shoot(w, "settings-" + t)
            w.orderOut(nil)
        }
        notice.show(.done, "Imported into Premiere", "2026 Total Solar Eclipse Over Spain", animated: false)
        wait(0.3)
        let s = NSScreen.main!.frame, p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        p.arguments = ["-x", "-R", "\(Int(s.width) - 420),20,420,120", "\(a[2])/notice.png"]
        try! p.run()
        p.waitUntilExit()
        engine.stop()
        wait(0.5)
    }
}
