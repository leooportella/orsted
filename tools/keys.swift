import AppKit
let codes: [String: CGKeyCode] = ["space": 49, "return": 36, "esc": 53, "down": 125, "up": 126, "tab": 48, "delete": 51, "k": 40, "d": 2, "v": 9, "y": 16, "c": 8, "x": 7, "s": 1, "z": 6, "f": 3, "comma": 43, "w": 13, "a": 0, "minus": 27, "home": 115,  "pagedown": 121, "left": 123, "right": 124]
let flags: [String: CGEventFlags] = ["cmd": .maskCommand, "opt": .maskAlternate, "shift": .maskShift, "ctrl": .maskControl]
let source = CGEventSource(stateID: .privateState)
func guardFront() {
    let f = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "?"
    if !f.hasPrefix("com.adobe.PremierePro") && !(CommandLine.arguments[1] == "--settings" && ["com.orsted.quicksearch.window", "com.orsted.downloader.window"].contains(f)) { print("ABORT front is \(f)"); exit(9) }
}
func press(_ code: CGKeyCode, _ m: CGEventFlags, _ text: String? = nil) {
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!
        e.flags = m
        if let text { let u = Array(text.utf16); e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u) }
        e.post(tap: .cghidEventTap)
        usleep(1500)
    }
}
func release() { for c: CGKeyCode in [58, 56, 55, 59] { let e = CGEvent(keyboardEventSource: source, virtualKey: c, keyDown: false)!; e.type = .flagsChanged; e.flags = []; e.post(tap: .cghidEventTap) } }
for a in CommandLine.arguments.dropFirst() where a != "--settings" {
    if a.hasPrefix("wait:") { usleep(UInt32(a.dropFirst(5))! * 1000); continue }
    RunLoop.main.run(until: Date())
    guardFront()
    if a.hasPrefix("click:") || a.hasPrefix("dclick:") || a.hasPrefix("rclick:") {
        let xy = a.split(separator: ":")[1].split(separator: ",").map { Double($0)! }, p = CGPoint(x: xy[0], y: xy[1]), right = a.hasPrefix("r")
        CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap)
        usleep(30000)
        for n in 1...(a.hasPrefix("d") ? 2 : 1) { for t in right ? [CGEventType.rightMouseDown, .rightMouseUp] : [.leftMouseDown, .leftMouseUp] { let e = CGEvent(mouseEventSource: source, mouseType: t, mouseCursorPosition: p, mouseButton: right ? .right : .left)!; e.setIntegerValueField(.mouseEventClickState, value: Int64(n)); e.post(tap: .cghidEventTap); usleep(25000) } }
        continue
    }
    if a.hasPrefix("move:") { let xy = a.dropFirst(5).split(separator: ",").map { Double($0)! }; CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: xy[0], y: xy[1]), mouseButton: .left)!.post(tap: .cghidEventTap); continue }
    if a.hasPrefix("hold:") { let c = codes[String(a.dropFirst(5))]!; for i in 0..<8 { let e = CGEvent(keyboardEventSource: source, virtualKey: c, keyDown: true)!; e.flags = []; if i > 0 { e.setIntegerValueField(.keyboardEventAutorepeat, value: 1) }; e.post(tap: .cghidEventTap); usleep(20000) }; let u = CGEvent(keyboardEventSource: source, virtualKey: c, keyDown: false)!; u.flags = []; u.post(tap: .cghidEventTap); continue }
    if a.hasPrefix("text:") || a.hasPrefix("fast:") { for c in a.dropFirst(5) { press(0, [], String(c)); usleep(a.hasPrefix("fast:") ? 4000 : 45000) }; continue }
    let p = a.split(separator: "+").map(String.init)
    press(codes[p.last!]!, p.dropLast().reduce(CGEventFlags()) { $0.union(flags[$1]!) })
}
release()
usleep(3000)
