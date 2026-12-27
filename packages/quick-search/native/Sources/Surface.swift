import AppKit

enum Look {
    static let radius: CGFloat = 14
    static let text = NSColor(white: 1, alpha: 0.95)
    static let muted = NSColor(white: 1, alpha: 0.52)
    static let faint = NSColor(white: 1, alpha: 0.32)
    static let line = NSColor(white: 1, alpha: 0.09)
    static let picked = NSColor(white: 1, alpha: 0.13)
    static var reduced: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
}

final class Surface: NSView {
    static var glass = true
    let content = NSView()

    init(radius: CGFloat) {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = radius
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        let back: NSView
        var shade: CGFloat = 0.62
        if #available(macOS 26.0, *), Surface.glass {
            let g = NSGlassEffectView()
            g.cornerRadius = radius
            g.style = .regular
            g.tintColor = NSColor(white: 0.05, alpha: 0.5)
            back = g
            shade = 0.3
        } else {
            let v = NSVisualEffectView()
            v.material = .hudWindow
            v.blendingMode = .behindWindow
            v.state = .active
            v.appearance = NSAppearance(named: .vibrantDark)
            v.maskImage = Surface.mask(radius)
            back = v
        }
        let tint = NSView()
        tint.wantsLayer = true
        tint.layer?.backgroundColor = NSColor(white: 0.06, alpha: shade).cgColor
        tint.layer?.cornerRadius = radius
        tint.layer?.cornerCurve = .continuous
        tint.layer?.borderWidth = 1
        tint.layer?.borderColor = NSColor(white: 1, alpha: 0.14).cgColor
        for v in [back, tint, content] { v.frame = bounds; v.autoresizingMask = [.width, .height]; addSubview(v) }
    }

    required init?(coder: NSCoder) { nil }

    static func mask(_ r: CGFloat) -> NSImage {
        let d = r * 2 + 2, i = NSImage(size: NSSize(width: d, height: d), flipped: false) { b in NSColor.black.setFill(); NSBezierPath(roundedRect: b, xRadius: r, yRadius: r).fill(); return true }
        i.capInsets = NSEdgeInsets(top: r, left: r, bottom: r, right: r)
        i.resizingMode = .stretch
        return i
    }
}

class FloatingPanel: NSPanel {
    init(key: Bool) {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 520, height: 52), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        level = .modalPanel
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        animationBehavior = .none
        appearance = NSAppearance(named: .darkAqua)
        ignoresMouseEvents = !key
    }
}

final class Toast {
    private let panel = FloatingPanel(key: false)
    private let surface = Surface(radius: 12)
    private let label = NSTextField(wrappingLabelWithString: "")
    private let icon = NSImageView()
    private var timer: Timer?
    private(set) var text = ""

    init() {
        label.font = .systemFont(ofSize: 13)
        label.textColor = Look.text
        label.maximumNumberOfLines = 4
        icon.image = NSImage(systemSymbolName: "exclamationmark.circle", accessibilityDescription: nil)
        icon.contentTintColor = Look.muted
        surface.content.addSubview(label)
        surface.content.addSubview(icon)
        panel.contentView = surface
    }

    func show(_ message: String, top: NSPoint, animated: Bool) {
        text = message
        label.stringValue = message
        let w = min(440, ceil(label.attributedStringValue.size().width) + 4), h = ceil(label.cell!.cellSize(forBounds: NSRect(x: 0, y: 0, width: w, height: 200)).height)
        let size = NSSize(width: w + 54, height: h + 24)
        panel.setFrame(NSRect(x: (top.x - size.width / 2).rounded(), y: top.y - size.height, width: size.width, height: size.height), display: false)
        icon.frame = NSRect(x: 14, y: (size.height - 16) / 2, width: 16, height: 16)
        label.frame = NSRect(x: 40, y: 12, width: w, height: h)
        fade(1, animated ? 0.1 : 0)
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: message, .priority: NSAccessibilityPriorityLevel.high.rawValue])
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: min(7, 2.4 + Double(message.count) * 0.03), repeats: false) { [weak self] _ in self?.fade(0, animated ? 0.18 : 0) }
    }

    func hide() { timer?.invalidate(); text = ""; panel.orderOut(nil) }

    private func fade(_ to: CGFloat, _ time: TimeInterval) {
        if to > 0 && !panel.isVisible { panel.alphaValue = time > 0 ? 0 : 1; panel.orderFrontRegardless() }
        NSAnimationContext.runAnimationGroup({ $0.duration = time; panel.animator().alphaValue = to }, completionHandler: { [weak self] in if to == 0, let p = self?.panel, p.alphaValue == 0 { p.orderOut(nil); self?.text = "" } })
    }
}
