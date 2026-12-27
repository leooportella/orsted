import AppKit
import SwiftUI

enum Page: Equatable { case about, settings, versions(String), notes(String, String, String, String) }

struct ToolRow: View {
    @ObservedObject var model: Model
    let tool: Tool
    let show: (Page) -> Void
    let remove: () -> Void

    var work: Work? { model.work[tool.id] }
    var error: String? { model.errors[tool.id] }
    var offers: Bool { tool.update && !tool.skipped && !tool.pinned }

    var status: (String, Color) {
        if let w = work { return (w.text, Theme.text) }
        if error != nil { return ("Error", Theme.bad) }
        switch tool.state {
        case "installed": return offers ? ("Update available", Theme.warn) : (tool.pinned ? "Installed, pinned" : "Installed", Theme.ok)
        case "damaged": return ("Needs repair", Theme.bad)
        case "incompatible": return ("Incompatible", Theme.bad)
        default: return tool.fresh ? ("New", Theme.text) : ("Not installed", Theme.muted)
        }
    }

    var detail: String {
        if tool.installed.isEmpty { return "Version \(tool.latest)" }
        return tool.update ? "\(tool.installed) → \(tool.latest)" : "Version \(tool.installed)"
    }

    var message: (String, Color)? {
        if let e = error { return (e, Theme.bad) }
        if let n = model.notes[tool.id] { return (n, Theme.muted) }
        if !tool.message.isEmpty { return (tool.message, Theme.bad) }
        return tool.hint.isEmpty ? nil : (tool.hint, Theme.warn)
    }

    var news: some View {
        let all = Notes.points(tool.notes), few = all.prefix(4)
        return VStack(alignment: .leading, spacing: 3) {
            Text("What's new").font(.system(size: 11.5, weight: .medium)).foregroundStyle(Theme.text)
            ForEach(Array(few.enumerated()), id: \.offset) { _, s in
                HStack(alignment: .firstTextBaseline, spacing: 6) { Text("•"); Text(s).fixedSize(horizontal: false, vertical: true) }.font(.system(size: 11.5)).foregroundStyle(Theme.muted).accessibilityElement(children: .combine)
            }
            if let v = tool.versions.first(where: { $0.version == tool.latest }) {
                Button(all.count > few.count ? "All \(all.count) changes" : "Release notes") { show(.notes(tool.name, v.version, v.notes, v.page)) }.buttonStyle(.plain).font(.system(size: 11.5)).foregroundStyle(Theme.text).underline().padding(.top, 1).accessibilityLabel("Release notes of \(tool.name) \(v.version)")
            }
        }.padding(.top, 5)
    }

    var more: some View {
        Menu {
            Button("Versions…") { show(.versions(tool.id)) }
            if let v = tool.update ? tool.versions.first(where: { $0.version == tool.latest }) : tool.current ?? tool.versions.first { Button("Release Notes") { show(.notes(tool.name, v.version, v.notes, v.page)) } }
            if !tool.installed.isEmpty {
                Divider()
                if tool.update { Button(tool.skipped ? "Stop Skipping \(tool.latest)" : "Skip Version \(tool.latest)") { model.ask("skip", ["tool": tool.id, "version": tool.skipped ? "" : tool.latest]) } }
                Button(tool.pinned ? "Unpin Version" : "Pin Version \(tool.installed)") { model.ask("pin", ["tool": tool.id, "version": tool.pinned ? "" : tool.installed]) }
                if !tool.previous.isEmpty { Button("Restore Version \(tool.previous)") { model.change("rollback", tool, done: "Version \(tool.previous) is back.") } }
                if tool.current != nil { Button("Repair") { model.change("repair", tool, version: tool.installed) } }
                Divider()
                Button("Uninstall…", action: remove)
            }
        } label: { Image(systemName: "ellipsis").font(.system(size: 12, weight: .medium)).frame(width: 27, height: 27).contentShape(Rectangle()) }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).foregroundStyle(Theme.muted).fixedSize().help("More for \(tool.name)").accessibilityLabel("More for \(tool.name)")
    }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: tool.image).font(.system(size: 20, weight: .regular)).foregroundStyle(Theme.text).frame(width: 42, height: 42)
                .background(RoundedRectangle(cornerRadius: 8).fill(Theme.raised)).overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.line, lineWidth: 1)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(tool.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.text)
                    HStack(spacing: 5) { Circle().fill(status.1).frame(width: 6, height: 6); Text(status.0).font(.system(size: 11)).foregroundStyle(status.1).lineLimit(1) }.accessibilityElement(children: .combine)
                }
                Text(tool.summary).font(.system(size: 12)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                Text(detail).font(.system(size: 11)).foregroundStyle(Theme.muted).textSelection(.enabled)
                if let w = work {
                    ProgressView(value: w.fraction).progressViewStyle(.linear).tint(Theme.text).padding(.top, 5).accessibilityLabel(w.text)
                } else if let m = message {
                    Text(m.0).font(.system(size: 11.5)).foregroundStyle(m.1).fixedSize(horizontal: false, vertical: true).textSelection(.enabled).padding(.top, 3)
                }
                if work == nil && offers && !tool.notes.isEmpty { news }
            }.frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 7) {
                if work != nil { if work!.text == "Downloading" { Button("Cancel") { model.ask("cancel") }.buttonStyle(OrstedButton()) } } else {
                    Group {
                        switch tool.state {
                        case "none": Button(error == nil ? "Install" : "Try again") { model.change("install", tool) }.buttonStyle(OrstedButton(primary: true)).accessibilityLabel("Install \(tool.name)")
                        case "damaged": Button(error == nil ? "Repair" : "Try again") { model.change("repair", tool, version: tool.current?.version ?? "") }.buttonStyle(OrstedButton(primary: true)).accessibilityLabel("Repair \(tool.name)")
                        case "incompatible": Button("Check again") { model.ask("refresh") }.buttonStyle(OrstedButton())
                        default: if offers { Button(error == nil ? "Update" : "Try again") { model.change("install", tool, version: tool.latest) }.buttonStyle(OrstedButton(primary: true)).accessibilityLabel("Update \(tool.name)") } else { Button("Uninstall", action: remove).buttonStyle(OrstedButton()).accessibilityLabel("Uninstall \(tool.name)") }
                        }
                        more
                    }.disabled(model.busy)
                }
            }
        }.padding(.horizontal, 20).padding(.vertical, 16)
    }
}

struct NotesView: View {
    let name, version, text, page: String
    let close: () -> Void
    var body: some View {
        Sheet(title: "\(name) \(version)", close: close) {
            ScrollView { Text(text.isEmpty ? "No notes for this version." : Notes.text(text)).font(.system(size: 12)).lineSpacing(3).foregroundStyle(Theme.muted).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(20) }.frame(width: 460, height: 230)
            if page.hasPrefix("https://github.com/"), let u = URL(string: page) { HStack { Button("Open on GitHub") { NSWorkspace.shared.open(u) }.buttonStyle(OrstedButton()); Spacer() }.padding(.horizontal, 20).padding(.bottom, 14).frame(width: 460) }
        }
    }
}

struct VersionsView: View {
    @ObservedObject var model: Model
    let tool: Tool
    let close: () -> Void

    func size(_ n: Int64) -> String { n > 0 ? ByteCountFormatter.string(fromByteCount: n, countStyle: .file) + " to download" : "" }
    func facts(_ v: ToolVersion) -> String { [v.date, v.kind, "Premiere Pro \(v.premiere) or later", v.installed ? "" : size(v.download)].filter { !$0.isEmpty }.joined(separator: "  ·  ") }

    var body: some View {
        Sheet(title: "\(tool.name) versions", close: close) {
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(tool.versions) { v in
                        HStack(alignment: .top, spacing: 14) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 8) { Text(v.version).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Theme.text); if v.installed { Text("Installed").font(.system(size: 11)).foregroundStyle(Theme.ok) } else if v.version == tool.latest { Text("Latest").font(.system(size: 11)).foregroundStyle(Theme.muted) } }
                                Text(facts(v)).font(.system(size: 11)).foregroundStyle(Theme.muted)
                                if !v.notes.isEmpty { Text(Notes.text(v.notes)).font(.system(size: 11.5)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true).textSelection(.enabled) }
                                ForEach(v.known ?? [], id: \.self) { Text($0).font(.system(size: 11.5)).foregroundStyle(Theme.warn).fixedSize(horizontal: false, vertical: true) }
                                if !v.compatible { Text(v.reason + ".").font(.system(size: 11.5)).foregroundStyle(Theme.bad) }
                            }.frame(maxWidth: .infinity, alignment: .leading)
                            Button(v.installed ? "Reinstall" : "Install") { close(); model.change(v.installed ? "repair" : "install", tool, version: v.version) }.buttonStyle(OrstedButton()).accessibilityLabel("\(v.installed ? "Reinstall" : "Install") \(v.version)").disabled(!v.compatible || model.busy)
                        }.padding(.horizontal, 20).padding(.vertical, 12)
                        Rectangle().fill(Theme.line).frame(height: 1)
                    }
                }
            }.frame(width: 520, height: 330)
            Text("Your settings are backed up before every change. Restore them with the version they belong to.").font(.system(size: 11)).foregroundStyle(Theme.muted).padding(.horizontal, 20).padding(.vertical, 10).frame(width: 520, alignment: .leading)
        }
    }
}

struct AboutView: View {
    let version: String
    let close: () -> Void
    static let logo: NSImage = NSImage(contentsOf: Bundle.main.resourceURL!.appendingPathComponent("logo-on-dark.png")) ?? NSImage()
    var body: some View {
        Sheet(title: "About Orsted", close: close) {
            AboutOrsted(tool: "Orsted Launcher", version: version, logo: Self.logo) { NSWorkspace.shared.open(Bundle.main.resourceURL!.appendingPathComponent("THIRD_PARTY_NOTICES.md")) }.padding(22).frame(width: 440, alignment: .leading)
        }
    }
}

struct SettingsView: View {
    @ObservedObject var model: Model
    let state: Snapshot
    let close: () -> Void
    @Local var cleared = ""

    func row<C: View>(_ title: String, _ note: String, last: Bool = false, bad: Bool = false, @ViewBuilder _ control: () -> C) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 16) {
                VStack(alignment: .leading, spacing: 2) { Text(title).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.text); Text(note).font(.system(size: 11.5)).foregroundStyle(bad ? Theme.warn : Theme.muted).fixedSize(horizontal: false, vertical: true) }.frame(maxWidth: .infinity, alignment: .leading)
                control()
            }.padding(.vertical, 11)
            if !last { Rectangle().fill(Theme.line).frame(height: 1) }
        }
    }

    func toggle(_ key: String, _ label: String, _ on: Bool) -> some View { Toggle("", isOn: Binding(get: { on }, set: { model.ask("set", ["tool": key, "value": $0]) })).toggleStyle(.checkbox).tint(Color(white: 0.45)).labelsHidden().accessibilityLabel(label) }

    var checked: String {
        if state.checking { return "Checking…" }
        if !state.checkError.isEmpty { return state.checkError }
        if state.checkedAt == 0 { return "Not checked yet." }
        let f = RelativeDateTimeFormatter()
        f.locale = Locale(identifier: "en_US")
        return "Last checked " + (Date().timeIntervalSince1970 - Double(state.checkedAt) < 60 ? "now." : f.localizedString(for: Date(timeIntervalSince1970: Double(state.checkedAt)), relativeTo: Date()) + ".")
    }

    var body: some View {
        Sheet(title: "Settings", close: close) {
            VStack(spacing: 0) {
                row("Updates", checked, bad: !state.checkError.isEmpty && !state.checking) { Button("Check Now") { model.ask("check", ["value": true]) }.buttonStyle(OrstedButton()).disabled(state.checking || model.busy) }
                row("Check when the Launcher opens", "Nothing is installed without your click.") { toggle("autoCheck", "Check when the Launcher opens", state.autoCheck) }
                row("Offer pre-release versions", "Newer, less tested.") { toggle("prereleases", "Offer pre-release versions", state.prereleases) }
                row("Keep settings when uninstalling", "Preferences, favorites, download history and saved tracking paths stay on this Mac.") { toggle("keepData", "Keep settings when uninstalling", state.keepData) }
                row("Saved packages", cleared.isEmpty ? (state.cache > 0 ? ByteCountFormatter.string(fromByteCount: state.cache, countStyle: .file) + ". Used to repair and to restore the previous version." : "None.") : cleared) { Button("Clear") { model.ask("clearCache") { e, r in cleared = e ?? "Freed \(r as? String ?? ""). Installed tools were not changed." } }.buttonStyle(OrstedButton()).disabled(state.cache == 0 || model.busy) }
                row("Diagnostic report", model.exporting ? "Checking the installed tools. This can take two minutes." : "One ZIP file with versions, logs and a quick check of each tool. You can read it before sharing. No projects, media, links or credentials.") { HStack(spacing: 6) { Button("Show Log") { if !FileManager.default.fileExists(atPath: state.log) { return }; NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: state.log)]) }.buttonStyle(OrstedButton()); Button(model.exporting ? "Exporting…" : "Export Diagnostics…") { model.export() }.buttonStyle(OrstedButton()).disabled(model.exporting) } }
                row("Detailed logs", "Records more while you reproduce a problem. Restart Premiere Pro after changing it.", last: true) { toggle("detailed", "Detailed logs", state.detailed) }
            }.padding(.horizontal, 20).padding(.vertical, 6).frame(width: 480)
        }
    }
}

struct RootView: View {
    @StateObject var model = Model()
    @Local var page: Page? = nil
    @Local var removing: Tool? = nil
    var state: Snapshot? { model.state }
    var updates: [Tool] { (state?.tools ?? []).filter { $0.update && !$0.pinned && !$0.skipped && $0.state == "installed" } }

    var hostLine: String {
        guard let s = state else { return " " }
        if s.hosts.isEmpty { return "Premiere Pro was not found. Tools can still be installed." }
        return "Premiere Pro " + s.hosts.map(\.version).joined(separator: ", ") + " found" + (s.running ? ", running" : "")
    }

    func bar<C: View>(_ text: String, @ViewBuilder _ control: () -> C) -> some View {
        HStack(spacing: 8) { Text(text).font(.system(size: 12)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading); control() }.padding(.horizontal, 20).padding(.vertical, 8).background(Theme.raised)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                Image(nsImage: AboutView.logo).resizable().interpolation(.high).scaledToFit().frame(height: 50).accessibilityLabel("Orsted")
                Spacer()
                IconButton(symbol: "slider.horizontal.3", label: "Settings") { page = .settings }
                IconButton(symbol: "info.circle", label: "About Orsted") { page = .about }
            }.padding(.leading, 20).padding(.trailing, 14).padding(.top, 4).padding(.bottom, 14)
            Rectangle().fill(Theme.line).frame(height: 1)
            if let f = model.fatal {
                Text(f).font(.system(size: 12)).foregroundStyle(Theme.bad).frame(maxWidth: .infinity, maxHeight: .infinity).padding(20)
            } else if let s = state {
                if !s.banner.isEmpty { bar(s.banner) { EmptyView() } }
                if !s.launcher.latest.isEmpty && !s.launcher.skipped {
                    if let w = model.work["launcher"] {
                        bar("Orsted Launcher \(s.launcher.latest): \(w.text)") {
                            ProgressView(value: w.fraction).progressViewStyle(.linear).tint(Theme.text).frame(width: 180).accessibilityLabel(w.text)
                            if w.text == "Downloading" { Button("Cancel") { model.ask("cancel") }.buttonStyle(OrstedButton()) }
                        }
                    } else {
                        bar(model.errors["launcher"] ?? "Orsted Launcher \(s.launcher.version) → \(s.launcher.latest). It reopens by itself. Your tools and settings stay as they are.") {
                            Button("Notes") { page = .notes("Orsted Launcher", s.launcher.latest, s.launcher.notes, s.launcher.page) }.buttonStyle(OrstedButton())
                            Button("Skip") { model.ask("skip", ["tool": "launcher", "version": s.launcher.latest]) }.buttonStyle(OrstedButton()).accessibilityLabel("Skip Orsted Launcher \(s.launcher.latest)")
                            if !s.launcher.direct || model.errors["launcher"] != nil { Button("Download") { if let u = URL(string: s.launcher.url) { NSWorkspace.shared.open(u) } }.buttonStyle(OrstedButton(primary: !s.launcher.direct)) }
                            if s.launcher.direct { Button(model.errors["launcher"] == nil ? "Update" : "Try again") { model.updateLauncher() }.buttonStyle(OrstedButton(primary: true)).disabled(model.busy).accessibilityLabel("Update Orsted Launcher") }
                        }
                    }
                }
                if updates.count > 1 { bar("\(updates.count) updates are available.") { Button("Update All") { model.change("updateAll", nil) }.buttonStyle(OrstedButton(primary: true)).disabled(model.busy) } }
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(s.tools) { t in
                            ToolRow(model: model, tool: t, show: { page = $0 }) { removing = t }
                            Rectangle().fill(Theme.line).frame(height: 1)
                        }
                    }
                }.scrollBounceBehavior(.basedOnSize)
            } else { Spacer() }
            HStack(spacing: 7) {
                Circle().fill(state?.hosts.isEmpty == true ? Theme.warn : Theme.muted).frame(width: 6, height: 6)
                Text(hostLine)
                Spacer()
                Text(state?.launcher.version ?? "").textSelection(.enabled)
            }.font(.system(size: 11)).foregroundStyle(Theme.muted).padding(.horizontal, 20).frame(height: 32).overlay(alignment: .top) { Rectangle().fill(Theme.line).frame(height: 1) }
        }
        .frame(width: 680, height: 464).background(Theme.background).preferredColorScheme(.dark)
        .sheet(isPresented: Binding(get: { page != nil }, set: { if !$0 { page = nil } })) {
            Group {
                switch page {
                case .settings: if let s = state { SettingsView(model: model, state: s) { page = nil } }
                case .versions(let id): if let t = state?.tools.first(where: { $0.id == id }) { VersionsView(model: model, tool: t) { page = nil } }
                case .notes(let n, let v, let t, let u): NotesView(name: n, version: v, text: t, page: u) { page = nil }
                default: AboutView(version: state?.launcher.version ?? "") { page = nil }
                }
            }.preferredColorScheme(.dark)
        }
        .alert("Uninstall \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { t in
            Button("Uninstall", role: .destructive) { let keep = state?.keepData ?? true; model.change("uninstall", t, extra: ["keepData": keep], done: keep ? "Uninstalled. Your settings were kept." : "Uninstalled.") }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text(state?.keepData ?? true ? "Your settings are kept. Downloaded media, effects and keyframes in your projects stay as they are." : "Settings, download history and saved tracking paths are also deleted. Downloaded media, effects and keyframes in your projects stay as they are.") }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in if state != nil { model.ask("refresh") } }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.didLaunchApplicationNotification)) { _ in model.ask("refresh") }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.didTerminateApplicationNotification)) { _ in model.ask("refresh") }
        .onAppear { Delegate.model = model }
    }
}

final class Delegate: NSObject, NSApplicationDelegate {
    @MainActor static weak var model: Model?
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    @MainActor func applicationWillTerminate(_ n: Notification) { Self.model?.stop() }
    @MainActor func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard Self.model?.busy == true else { return .terminateNow }
        let a = NSAlert()
        a.messageText = "An installation is in progress"
        a.informativeText = "Wait for it to finish. If you quit now, the change is undone and your tools stay as they were."
        a.addButton(withTitle: "Keep Working")
        a.addButton(withTitle: "Quit Anyway")
        return a.runModal() == .alertFirstButtonReturn ? .terminateCancel : .terminateNow
    }
}

@main struct OrstedLauncher: App {
    @NSApplicationDelegateAdaptor(Delegate.self) var delegate
    var body: some Scene {
        Window("Orsted Launcher", id: "main") { RootView() }
            .windowStyle(.hiddenTitleBar).windowResizability(.contentSize)
            .commands { CommandGroup(replacing: .newItem) {} }
    }
}
