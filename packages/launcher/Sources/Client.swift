import AppKit
import SwiftUI

struct HostApp: Decodable, Equatable { let name, version, path: String }

struct ToolVersion: Decodable, Equatable, Identifiable {
    let version, channel, date, notes, premiere, reason, page: String
    let known: [String]?
    let compatible, installed, local: Bool
    let download: Int64
    var id: String { version }
    var kind: String { channel == "stable" ? "" : channel == "rc" ? "Release candidate" : "Beta" }
}

struct Tool: Decodable, Equatable, Identifiable {
    let id, name, summary, icon, symbol, open, state, message, hint, installed, latest, previous, notes: String
    let update, pinned, skipped, fresh: Bool
    let versions: [ToolVersion]
    var image: String { !symbol.isEmpty && NSImage(systemSymbolName: symbol, accessibilityDescription: nil) != nil ? symbol : ["scope": "scope", "search": "magnifyingglass", "download": "arrow.down.to.line"][icon] ?? "wrench.and.screwdriver" }
    var current: ToolVersion? { versions.first { $0.installed } }
}

struct LauncherInfo: Decodable, Equatable { let version, latest, notes, date, page, url: String; let skipped, direct: Bool }

enum Notes {
    static func points(_ s: String) -> [String] { s.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.map { $0.hasPrefix("- ") ? String($0.dropFirst(2)) : $0 } }
    static func text(_ s: String) -> String { s.contains("- ") ? points(s).map { "•  " + $0 }.joined(separator: "\n") : s }
}

struct Snapshot: Decodable, Equatable {
    let launcher: LauncherInfo
    let hosts: [HostApp]
    let tools: [Tool]
    let running, checking, autoCheck, prereleases, keepData, detailed: Bool
    let banner, checkError, log: String
    let checkedAt, cache: Int64
}

struct Work: Equatable { var fraction: Double; var text: String }

@MainActor final class Model: ObservableObject {
    private struct Line: Decodable { let id: Int?; let event, error, fatal, tool, text, message: String?; let fraction: Double?; let state: Snapshot? }
    @Published var state: Snapshot?
    @Published var work: [String: Work] = [:]
    @Published var errors: [String: String] = [:]
    @Published var notes: [String: String] = [:]
    @Published var fatal: String?
    @Published var busy = false
    @Published var exporting = false
    private let process = Process(), input = Pipe()
    private var waiting: [Int: (String?, Any?) -> Void] = [:], count = 0, buffer = Data()

    init() {
        let r = Bundle.main.resourceURL!, out = Pipe()
        signal(SIGPIPE, SIG_IGN)
        process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/orsted-core")
        process.arguments = [r.appendingPathComponent("Packages").path]
        process.standardInput = input
        process.standardOutput = out
        out.fileHandleForReading.readabilityHandler = { [weak self] h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil }
            DispatchQueue.main.async { MainActor.assumeIsolated { if d.isEmpty { self?.ended() } else { self?.take(d) } } }
        }
        do { try process.run() } catch { fatal = "Orsted Launcher is damaged. Download it again." }
    }

    private func ended() {
        if fatal == nil { fatal = "Orsted Launcher stopped working. Quit and open it again." }
        let l = waiting
        waiting = [:]
        for f in l.values { f("The change was interrupted. Open Orsted Launcher again.", nil) }
    }

    private func take(_ d: Data) {
        buffer.append(d)
        while let n = buffer.firstIndex(of: 10) {
            let line = Data(buffer[buffer.startIndex..<n])
            buffer.removeSubrange(buffer.startIndex...n)
            guard let m = try? JSONDecoder().decode(Line.self, from: line) else { continue }
            if let id = m.id, let f = waiting.removeValue(forKey: id) { f(m.error, ((try? JSONSerialization.jsonObject(with: line)) as? [String: Any])?["result"]) }
            switch m.event {
            case "state": if let s = m.state { state = s }; if let f = m.fatal, !f.isEmpty { fatal = f }
            case "progress": if let t = m.tool, busy { if m.fraction == 1 { work[t] = nil } else { work[t] = Work(fraction: m.fraction ?? 0, text: m.text ?? "") } }
            case "failed": if let t = m.tool { work[t] = nil; errors[t] = m.message }
            default: break
            }
        }
    }

    func ask(_ op: String, _ m: [String: Any] = [:], _ done: @escaping (String?, Any?) -> Void = { _, _ in }) {
        count += 1
        waiting[count] = done
        guard var d = try? JSONSerialization.data(withJSONObject: m.merging(["id": count, "op": op]) { $1 }) else { return }
        d.append(10)
        do { try input.fileHandleForWriting.write(contentsOf: d) } catch { waiting.removeValue(forKey: count)?("Orsted Launcher stopped working. Quit and open it again.", nil) }
    }

    func change(_ op: String, _ t: Tool?, version: String = "", extra: [String: Any] = [:], done: String = "") {
        guard !busy else { return }
        busy = true
        if let t { errors[t.id] = nil; notes[t.id] = nil; work[t.id] = Work(fraction: 0, text: op == "uninstall" ? "Removing" : "Starting") } else { errors = [:]; notes = [:] }
        let restart = state?.running ?? false, activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .suddenTerminationDisabled, .automaticTerminationDisabled], reason: op)
        ask(op, ["tool": t?.id ?? "", "version": version].merging(extra) { $1 }) { [weak self] e, _ in
            guard let self else { return }
            ProcessInfo.processInfo.endActivity(activity)
            busy = false
            work = [:]
            guard let t else { return }
            errors[t.id] = e
            if e == nil { notes[t.id] = done.isEmpty ? (restart ? "Installed. Restart Premiere Pro, then " : "Installed. In Premiere Pro, ") + t.open : done }
        }
    }

    func updateLauncher() {
        guard !busy else { return }
        busy = true
        errors["launcher"] = nil
        work["launcher"] = Work(fraction: 0, text: "Starting")
        ask("updateLauncher") { [weak self] e, _ in
            guard let self else { return }
            busy = false
            work["launcher"] = nil
            errors["launcher"] = e
            if e == nil { NSApp.terminate(nil) }
        }
    }

    func stop() { try? input.fileHandleForWriting.close(); let end = Date().addingTimeInterval(15); while process.isRunning && Date() < end { usleep(20_000) } }

    func export() {
        let p = NSSavePanel()
        p.nameFieldStringValue = "Orsted diagnostics.zip"
        p.message = "The file has versions, logs and a quick check of each tool. It has no projects, media, links or credentials."
        guard p.runModal() == .OK, let u = p.url else { return }
        exporting = true
        ask("report", ["path": u.path]) { [weak self] e, _ in self?.exporting = false; if e == nil { NSWorkspace.shared.activateFileViewerSelecting([u]) } else { NSSound.beep() } }
    }
}
