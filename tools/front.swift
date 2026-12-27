import AppKit
let w = NSWorkspace.shared
print("front", w.frontmostApplication?.bundleIdentifier ?? "?", "menu", w.menuBarOwningApplication?.bundleIdentifier ?? "?", "active", w.runningApplications.filter(\.isActive).map { $0.bundleIdentifier ?? "?" })
