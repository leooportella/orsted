import AppKit
import UserNotifications

@MainActor final class Notice {
    private let panel = FloatingPanel(key: false)
    private let surface = Surface(radius: 12)
    private let title = NSTextField(labelWithString: ""), detail = NSTextField(wrappingLabelWithString: ""), icon = NSImageView()
    private var timer: Timer?
    private(set) var text = ""
    private(set) var log: [String] = []

    enum Kind: String { case working = "arrow.down.circle", done = "checkmark.circle", warn = "exclamationmark.circle" }

    init() {
        title.font = .systemFont(ofSize: 13, weight: .medium)
        title.textColor = Look.text
        title.lineBreakMode = .byTruncatingTail
        title.maximumNumberOfLines = 1
        detail.font = .systemFont(ofSize: 12)
        detail.textColor = Look.muted
        detail.maximumNumberOfLines = 3
        icon.contentTintColor = Look.text
        for v in [title, detail, icon] as [NSView] { surface.content.addSubview(v) }
        panel.contentView = surface
    }

    func show(_ kind: Kind, _ head: String, _ body: String, animated: Bool) {
        text = body.isEmpty ? head : head + " | " + body
        log.append(text)
        title.stringValue = head
        detail.stringValue = body
        icon.image = NSImage(systemSymbolName: kind.rawValue, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 15, weight: .regular))
        let w = min(320, max(ceil(title.attributedStringValue.size().width), ceil(detail.attributedStringValue.size().width)) + 6), h = body.isEmpty ? 0 : ceil(detail.cell!.cellSize(forBounds: NSRect(x: 0, y: 0, width: w, height: 200)).height)
        let size = NSSize(width: w + 58, height: 17 + (h > 0 ? h + 3 : 0) + 24)
        let s = (NSScreen.main ?? NSScreen.screens[0]).visibleFrame
        panel.setFrame(NSRect(x: s.maxX - size.width - 18, y: s.maxY - size.height - 18, width: size.width, height: size.height), display: false)
        icon.frame = NSRect(x: 14, y: size.height - 31, width: 20, height: 20)
        title.frame = NSRect(x: 44, y: size.height - 29, width: w, height: 17)
        detail.frame = NSRect(x: 44, y: 12, width: w, height: h)
        fade(1, animated ? 0.12 : 0)
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.medium.rawValue])
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: min(8, (kind == .warn ? 4 : 2.6) + Double(body.count) * 0.02), repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.fade(0, animated ? 0.2 : 0) } }
    }

    func hide() { timer?.invalidate(); text = ""; panel.orderOut(nil) }

    private func fade(_ to: CGFloat, _ time: TimeInterval) {
        if to > 0 && !panel.isVisible { panel.alphaValue = time > 0 ? 0 : 1; panel.orderFrontRegardless() }
        NSAnimationContext.runAnimationGroup({ $0.duration = time; panel.animator().alphaValue = to }, completionHandler: { [weak self] in MainActor.assumeIsolated { if to == 0, let s = self, s.panel.alphaValue == 0 { s.panel.orderOut(nil); s.text = "" } } })
    }

    static func allow(_ done: @escaping (Bool) -> Void) { UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) { ok, _ in DispatchQueue.main.async { done(ok) } } }

    static func system(_ head: String, _ body: String) {
        let c = UNMutableNotificationContent()
        c.title = head
        c.body = body
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }
}
