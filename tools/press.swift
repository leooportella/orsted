import AppKit
import ApplicationServices

let pid = pid_t(CommandLine.arguments[1])!, name = CommandLine.arguments[2]
guard AXIsProcessTrusted() else { print("no accessibility permission"); exit(2) }
func value(_ e: AXUIElement, _ k: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, k as CFString, &v) == .success ? v : nil }
var names: [String] = []
func find(_ e: AXUIElement, _ depth: Int) -> AXUIElement? {
    if value(e, kAXRoleAttribute) as? String == kAXButtonRole {
        let l = [kAXTitleAttribute, kAXDescriptionAttribute].compactMap { value(e, $0) as? String }.filter { !$0.isEmpty }
        names += l
        if l.contains(name) { return e }
    }
    if depth > 40 { return nil }
    for c in value(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] { if let r = find(c, depth + 1) { return r } }
    return nil
}
if let b = find(AXUIElementCreateApplication(pid), 0) { print(AXUIElementPerformAction(b, kAXPressAction as CFString) == .success ? "pressed" : "refused") } else { print("absent", names) }
