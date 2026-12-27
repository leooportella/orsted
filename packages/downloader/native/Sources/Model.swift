import AppKit
import SwiftUI

struct About: Decodable, Equatable { let key, url, source, title: String; let duration: Double; let thumbnail: String?; let sizes: [Int]; let fps: Double; let hasVideo, hasSound: Bool; let sound: String }
struct Found: Decodable { let key, source, url, kind: String; var part: Int?; var title: String? }
struct Parsed: Decodable { let items: [Found]; let rejected: Int; let looksLikeLink: Bool }
struct Collection: Decodable { let title, source: String; let items: [Found]; let more: Bool }
struct Probed: Decodable { let view: About?; let collection: Collection? }
struct Existing: Decodable, Equatable { let id, path, title: String; let date: String? }
struct Plan: Decodable, Equatable { let size: Int?; let fps: Double?; let note: String?; let bytes: Int64?; let converts: Bool?; let summary: String? }
struct Planned: Decodable { let plan: Plan; let existing: Existing? }
struct Started: Decodable { let jobs: [Job]; let busy: Int }
struct Imported: Decodable, Equatable { let state, message: String }

struct Job: Decodable, Identifiable, Equatable {
    struct Fault: Decodable, Equatable { let code, message, detail: String }
    let id, key, url, source, title, state, mode, note, text: String
    let progress, speed: Double?
    let error: Fault?
    let path, history, project: String?
    let reused, quick, auto: Bool
    let imported: Imported?
    enum CodingKeys: String, CodingKey { case id, key, url, source, title, state, mode, note, text, progress, speed, error, path, history, project, reused, quick, auto, imported = "import" }
    var active: Bool { ["waiting", "preparing", "downloading", "processing", "saving"].contains(state) }
    var settled: Bool { !active && (imported?.state != "importing") }
}

struct Entry: Decodable, Identifiable, Equatable {
    let id, date, title, url, source, status, mode: String
    let path, format, reason, imported, project: String?
    let missing: Bool
}

struct Media: Identifiable, Equatable {
    enum State: Equatable { case reading, ready, failed(String) }
    let id, url: String
    var part: Int?
    var source, title: String
    var state = State.reading
    var about: About?
}

@MainActor final class Model: ObservableObject {
    @Published var text = ""
    @Published var media: [Media] = []
    @Published var hint = ""
    @Published var collection: Collection?
    @Published var choice: Choice
    @Published var trimming = false
    @Published var start = ""
    @Published var end = ""
    @Published var plan: Plan?
    @Published var existing: Existing?
    @Published var planError: String?
    @Published var jobs: [Job] = []
    @Published var entries: [Entry] = []
    @Published var page = "main"
    @Published var wanted = false
    @Published var busyStart = false

    let engine: Engine, host: Host, store: Store
    var notify: (Notice.Kind, String, String, Bool) -> Void = { _, _, _, _ in }
    var reopen: (String) -> Void = { _ in }
    var idle: () -> Void = {}
    private var turn = 0, planTurn = 0, typing: Timer?, reading = 0, queue: [String] = [], importing = Set<String>()
    var preferences: Preferences { store.value }

    init(engine: Engine, host: Host, store: Store) {
        self.engine = engine
        self.host = host
        self.store = store
        choice = store.value.last
        engine.limit = store.value.limit
        engine.event = { [weak self] in self?.receive($0) }
        engine.working = { [weak self] in self?.active ?? false }
        engine.stopped = { [weak self] in self?.lost() }
    }

    var active: Bool { jobs.contains { !$0.settled } }
    var single: Media? { media.count == 1 ? media[0] : nil }
    var ready: [Media] { media.filter { if case .failed = $0.state { return false }; return true } }
    var waitingImport: [Entry] { entries.filter { $0.imported == "later" && !$0.missing } }
    var duration: Double { single?.about?.duration ?? 0 }
    var fps: Double { single?.about?.fps ?? 0 }
    var range: [Double]? {
        guard trimming, single != nil, let a = Timecode.parse(start, fps: fps), let b = Timecode.parse(end, fps: fps) else { return nil }
        if a == 0 && duration > 0 && b >= duration { return nil }
        return [a, duration > 0 ? min(b, duration) : b]
    }
    var trimProblem: String? { trimming && single != nil ? Timecode.problem(Timecode.parse(start, fps: fps), Timecode.parse(end, fps: fps), duration) : nil }
    var canDownload: Bool { !ready.isEmpty && trimProblem == nil && planError == nil && !busyStart && !(single?.about.map { choice.mode == "video" ? !$0.hasVideo : !$0.hasSound } ?? false) }

    func typed() {
        typing?.invalidate()
        typing = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: false) { [weak self] _ in MainActor.assumeIsolated { guard let self else { return }; self.accept(self.text, typed: true) } }
    }

    func accept(_ raw: String, typed: Bool = false) {
        typing?.invalidate()
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        hint = ""
        if t.isEmpty { if media.count < 2 { clear() }; return }
        turn += 1
        let now = turn
        Task {
            guard let p = try? await engine.decode(Parsed.self, "parse", ["text": t]), now == turn else { return }
            if p.items.isEmpty {
                if media.count < 2 { set([]) }
                hint = p.looksLikeLink || p.rejected > 0 ? "This link is not supported. Use YouTube, TikTok or Instagram." : typed ? "" : "There is no link to paste."
                if !typed { text = p.looksLikeLink ? String(t.prefix(300)) : "" }
                return
            }
            collection = nil
            if p.items.count == 1 && media.count < 2 {
                if media.first?.id != p.items[0].key || media.first?.state != .ready { set(p.items.map(make)) }
                if text != p.items[0].url && !typed { text = p.items[0].url }
            } else {
                let have = Set(media.map(\.id)), more = p.items.filter { !have.contains($0.key) }.map(make)
                text = ""
                trimming = false
                media = Array((media + more).prefix(100))
                read(more.map(\.id))
                let same = p.items.count - more.count
                hint = p.rejected > 0 ? "\(p.rejected) unsupported link\(p.rejected == 1 ? " was" : "s were") left out." : same > 0 ? "\(same) repeated link\(same == 1 ? " was" : "s were") left out." : ""
            }
        }
    }

    private func make(_ f: Found) -> Media { Media(id: f.key, url: f.url, part: f.part, source: f.source, title: f.title ?? "") }

    private func set(_ l: [Media]) {
        media = l
        plan = nil
        existing = nil
        planError = nil
        trimming = false
        start = ""
        end = ""
        wanted = false
        read(l.map(\.id))
    }

    func clear() {
        turn += 1
        text = ""
        hint = ""
        collection = nil
        queue = []
        set([])
        if engine.running { Task { _ = try? await engine.ask("drop", ["keep": [String]()]) } }
    }

    func remove(_ id: String) {
        media.removeAll { $0.id == id }
        if media.isEmpty { clear() } else if media.count == 1 { text = media[0].url; replan() }
    }

    private func read(_ ids: [String]) {
        if engine.running { let keep = media.map(\.id); Task { _ = try? await engine.ask("drop", ["keep": keep]) } }
        queue += ids
        pump()
    }

    private func pump() {
        while reading < 2, !queue.isEmpty {
            let id = queue.removeFirst()
            guard let m = media.first(where: { $0.id == id }) else { continue }
            reading += 1
            Task {
                var ask: [String: Any] = ["url": m.url]
                if let p = m.part { ask["part"] = p }
                do { found(id, try await engine.decode(Probed.self, "probe", ask)) } catch let e as Problem { failed(id, e) } catch {}
                reading -= 1
                pump()
            }
        }
    }

    private func found(_ id: String, _ p: Probed) {
        guard let i = media.firstIndex(where: { $0.id == id }) else { return }
        if let c = p.collection {
            media.remove(at: i)
            if c.items.isEmpty { hint = "This page has no media that can be downloaded." } else { collection = c }
            wanted = false
            return
        }
        guard let a = p.view else { return }
        media[i].about = a
        media[i].title = a.title
        media[i].source = a.source
        media[i].state = .ready
        if media.count == 1 { end = a.duration > 0 ? Timecode.text(a.duration) : ""; start = "0:00"; replan() }
        if wanted && media.allSatisfy({ $0.state != .reading }) { wanted = false; download() }
    }

    private func failed(_ id: String, _ e: Problem) {
        guard let i = media.firstIndex(where: { $0.id == id }), e.code != "canceled" else { return }
        media[i].state = .failed(e.message)
        if wanted && media.allSatisfy({ $0.state != .reading }) { wanted = false; if !ready.isEmpty { download() } }
    }

    func again(_ id: String) { if let i = media.firstIndex(where: { $0.id == id }) { media[i].state = .reading; read([id]) } }

    func expand() {
        guard let c = collection else { return }
        collection = nil
        let have = Set(media.map(\.id)), l = c.items.filter { !have.contains($0.key) }.map(make)
        text = ""
        media = Array((media + l).prefix(100))
        read(media.filter { $0.state == .reading }.map(\.id).filter { !queue.contains($0) })
    }

    func change(_ f: (inout Choice) -> Void) { f(&choice); replan() }

    func replan() {
        planTurn += 1
        guard let m = single, let a = m.about else { return }
        if trimProblem != nil { existing = nil; return }
        let now = planTurn, o = preferences.options(choice, trim: range)
        if choice.mode == "video" ? !a.hasVideo : !a.hasSound { plan = nil; existing = nil; planError = choice.mode == "video" ? "This link has no video." : "This video has no sound."; return }
        Task {
            do {
                let p = try await engine.decode(Planned.self, "plan", ["key": m.id, "options": o])
                if now == planTurn { plan = p.plan; existing = p.existing; planError = nil }
            } catch let e as Problem { if now == planTurn { plan = nil; existing = nil; planError = e.code == "novideo" ? "Premiere cannot open the original format. Choose MP4." : e.message } } catch {}
        }
    }

    func project() async -> String? { ((try? await host.call("state", timeout: 4))?["path"] as? String).flatMap { $0.isEmpty ? nil : $0 } }

    func download() {
        guard canDownload else { return }
        if media.contains(where: { $0.state == .reading }) { wanted = true; return }
        let items = ready.map { m -> [String: Any] in var i: [String: Any] = ["url": m.url, "title": m.title]; if let p = m.part { i["part"] = p }; return i }
        let o = preferences.options(choice, trim: range), many = items.count > 1
        store.change { $0.last = choice; $0.welcomed = true }
        busyStart = true
        Task {
            defer { busyStart = false }
            do {
                let r = try await begin(items, o, quick: false, reuse: many && preferences.reuse)
                clear()
                if r.jobs.isEmpty && r.busy > 0 { hint = "This is already downloading." }
            } catch let e as Problem { hint = e.message } catch {}
        }
    }

    private func begin(_ items: [[String: Any]], _ o: [String: Any], quick: Bool, reuse: Bool) async throws -> Started {
        let p = await project()
        return try await engine.decode(Started.self, "start", ["items": items, "options": o, "storage": preferences.storage(reuse: reuse), "project": p as Any? ?? NSNull(), "quick": quick, "auto": preferences.autoImport])
    }

    func quick(_ mode: String, _ clip: String?) {
        let what = "Copy a YouTube, TikTok or Instagram link first."
        guard let clip, !clip.isEmpty else { notify(.warn, "No link to download", what, true); return }
        Task {
            do {
                let p = try await engine.decode(Parsed.self, "parse", ["text": clip])
                if p.items.isEmpty { notify(.warn, p.looksLikeLink ? "Unsupported link" : "No link to download", what, true); return }
                if p.items.count > 10 || p.items.contains(where: { $0.kind == "collection" }) { reopen(clip); return }
                var c = preferences.quick == "last" ? preferences.last : preferences.defaults
                c.mode = mode
                let r = try await begin(p.items.map { ["url": $0.url] }, preferences.options(c), quick: true, reuse: preferences.reuse)
                if r.jobs.isEmpty { notify(.working, "Already downloading", "It will be ready soon.", false) } else { notify(.working, r.jobs.count == 1 ? "Downloading \(mode)" : "Downloading \(r.jobs.count) items", p.items.count == 1 ? p.items[0].source : "", false) }
            } catch let e as Problem { notify(.warn, "Download failed", e.message, true) } catch {}
        }
    }

    private func receive(_ m: [String: Any]) {
        if m["event"] as? String == "history" { reload(); return }
        guard m["event"] as? String == "job", let j = m["job"], let job = try? Engine.read(Job.self, j) else { return }
        let old = jobs.firstIndex { $0.id == job.id }, before = old.map { jobs[$0] }
        if let old { jobs[old] = job } else { jobs.append(job) }
        if before?.state != job.state { settle(job) }
    }

    private func settle(_ j: Job) {
        if j.state == "failed" {
            if j.error?.code == "collection" && j.quick { drop(j.id); reopen(j.url); return }
            notify(.warn, j.error?.code == "unavailable" || j.error?.code == "private" ? "Media unavailable" : "Download failed", (j.title.isEmpty ? "" : "“\(short(j.title))” ") + (j.error?.message ?? ""), j.quick)
        }
        if j.state == "saved" {
            if j.auto { bring(j) } else { notify(.done, j.reused ? "Already downloaded" : "Download complete", short(j.title), j.quick) }
        }
        if !active { idle() }
    }

    func short(_ s: String) -> String { s.count > 60 ? s.prefix(58).trimmingCharacters(in: .whitespaces) + "…" : s }

    func bring(_ j: Job) {
        guard let path = j.path, importing.insert(path).inserted else { return }
        Task {
            defer { importing.remove(path) }
            await mark(j.id, j.history, "importing", "")
            let r = await place(path, j.project)
            await mark(j.id, j.history, r.state, r.message)
            if r.state == "imported" { notify(.done, r.already ? "Already in the project" : "Imported into Premiere", [short(j.title), j.note].filter { !$0.isEmpty }.joined(separator: "\n"), j.quick) } else { notify(.warn, "Downloaded, not imported", r.message + " Import it later from the Downloader.", j.quick) }
            if !active { idle() }
        }
    }

    func bring(_ e: Entry) {
        guard let path = e.path, importing.insert(path).inserted else { return }
        Task {
            defer { importing.remove(path) }
            let r = await place(path, nil)
            await mark(nil, e.id, r.state, r.message)
            notify(r.state == "imported" ? .done : .warn, r.state == "imported" ? (r.already ? "Already in the project" : "Imported into Premiere") : "Not imported", r.state == "imported" ? short(e.title) : r.message, true)
        }
    }

    private func mark(_ job: String?, _ history: String?, _ state: String, _ message: String) async {
        _ = try? await engine.ask("imported", ["job": job as Any? ?? NSNull(), "history": history as Any? ?? NSNull(), "state": state, "message": message])
    }

    private func place(_ path: String, _ project: String?) async -> (state: String, message: String, already: Bool) {
        do {
            let r = try await host.call("bring", ["path": path, "project": project as Any? ?? NSNull(), "bin": preferences.bin, "name": preferences.binName, "reveal": preferences.reveal], timeout: 120)
            return ("imported", r["bin"] as? String ?? "", r["already"] as? Bool ?? false)
        } catch let e as Problem { return (["closed", "noproject", "otherproject", "busy"].contains(e.code) ? "later" : "failed", e.message, false) } catch { return ("failed", "Premiere could not import this file.", false) }
    }

    func useExisting() {
        guard let e = existing else { return }
        if preferences.autoImport, let entry = entries.first(where: { $0.id == e.id }) { bring(entry) } else { reveal(e.path) }
        clear()
    }

    func reveal(_ path: String) { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)]) }
    func copy(_ path: String) { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(path, forType: .string) }
    func cancel(_ id: String) { Task { _ = try? await engine.ask("cancel", ["job": id]) } }
    func retry(_ id: String) { Task { _ = try? await engine.ask("retry", ["job": id]) } }
    func drop(_ id: String) { jobs.removeAll { $0.id == id }; Task { _ = try? await engine.ask("remove", ["job": id]) } }
    func tidy() { for j in jobs where j.state == "canceled" || (j.state == "saved" && j.imported?.state != "importing" && j.imported?.state != "failed" && j.imported?.state != "later") { drop(j.id) } }
    func reload() { Task { if let l = try? await engine.decode([Entry].self, "history") { entries = l } } }
    func forget(_ ids: [String]?) { Task { if let l = try? await engine.decode([Entry].self, "forget", ids.map { ["ids": $0] } ?? [:]) { entries = l } } }

    func repeatFailed(_ e: Entry) {
        Task {
            let p = await project()
            do { _ = try await engine.ask("again", ["history": e.id, "storage": preferences.storage(reuse: false), "project": p as Any? ?? NSNull(), "auto": preferences.autoImport]); page = "main" } catch let x as Problem { notify(.warn, "Download failed", x.message, true) } catch {}
        }
    }

    private func lost() {
        for (i, m) in media.enumerated() where m.state == .reading { media[i].state = .failed("The download engine stopped. Try again.") }
        jobs.removeAll { $0.active }
        busyStart = false
        if !active { idle() }
    }
}
