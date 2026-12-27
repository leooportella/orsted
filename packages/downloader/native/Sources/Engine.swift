import Foundation

struct Problem: Error {
    let code, message, detail: String
    init(_ code: String, _ message: String, _ detail: String = "") { self.code = code; self.message = message; self.detail = detail }
    init(_ j: [String: Any]) { self.init(j["code"] as? String ?? "internal", j["message"] as? String ?? "Something went wrong. Try again.", j["detail"] as? String ?? "") }
}

final class Lines {
    private var buffer = Data()
    func take(_ d: Data) -> [[String: Any]] {
        buffer.append(d)
        var out: [[String: Any]] = []
        while let n = buffer.firstIndex(of: 10) {
            if let j = (try? JSONSerialization.jsonObject(with: buffer[buffer.startIndex..<n])) as? [String: Any] { out.append(j) }
            buffer.removeSubrange(buffer.startIndex...n)
        }
        return out
    }
}

@MainActor final class Engine {
    let folder: URL
    var event: ([String: Any]) -> Void = { _ in }
    var stopped: () -> Void = {}
    var working: () -> Bool = { false }
    var limit = 2 { didSet { if process != nil && limit != oldValue { Task { _ = try? await ask("limit", ["value": limit]) } } } }
    private var process: Process?
    private var input: FileHandle?
    private var waiting: [Int: CheckedContinuation<Any, Error>] = [:]
    private var count = 0
    private var timer: Timer?
    var running: Bool { process != nil }
    var pid: Int32 { process?.processIdentifier ?? 0 }

    init(folder: URL) { self.folder = folder }

    private func start() throws {
        timer?.invalidate()
        if process != nil { return }
        let p = Process(), out = Pipe(), inp = Pipe(), lines = Lines()
        p.executableURL = folder.appendingPathComponent("runtime/bin/python3.12")
        p.arguments = ["-m", "orsted_downloader.server", "--home", folder.path]
        p.environment = ["HOME": NSHomeDirectory(), "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "TMPDIR": NSTemporaryDirectory(), "PYTHONPATH": folder.appendingPathComponent("engine").path, "ORSTED_TOOLS": folder.appendingPathComponent("tools").path, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1"]
        p.standardInput = inp
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        out.fileHandleForReading.readabilityHandler = { [weak self] h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            let l = lines.take(d)
            DispatchQueue.main.async { MainActor.assumeIsolated { for m in l { self?.receive(m) } } }
        }
        p.terminationHandler = { [weak self] q in DispatchQueue.main.async { MainActor.assumeIsolated { self?.ended(q) } } }
        do { try p.run() } catch { throw Problem("engine", "The download engine is missing. Repair Orsted Downloader in Orsted Launcher.", error.localizedDescription) }
        process = p
        input = inp.fileHandleForWriting
        if limit != 2 { write(["id": 0, "op": "limit", "value": limit]) }
    }

    private func write(_ m: [String: Any]) {
        guard var d = try? JSONSerialization.data(withJSONObject: m) else { return }
        d.append(10)
        try? input?.write(contentsOf: d)
    }

    private func receive(_ m: [String: Any]) {
        if let id = m["id"] as? Int { if let c = waiting.removeValue(forKey: id) { if let e = m["error"] as? [String: Any] { c.resume(throwing: Problem(e)) } else { c.resume(returning: m["result"] ?? NSNull()) } } } else { event(m) }
        rest()
    }

    private func ended(_ p: Process) {
        guard p === process else { return }
        process = nil
        input = nil
        let l = waiting
        waiting = [:]
        for c in l.values { c.resume(throwing: Problem("engine", "The download engine stopped. Try again.")) }
        stopped()
    }

    func ask(_ op: String, _ m: [String: Any] = [:]) async throws -> Any {
        try start()
        count += 1
        let id = count
        return try await withCheckedThrowingContinuation { c in waiting[id] = c; write(m.merging(["id": id, "op": op]) { $1 }) }
    }

    func decode<T: Decodable>(_ type: T.Type, _ op: String, _ m: [String: Any] = [:]) async throws -> T { try Self.read(type, try await ask(op, m)) }

    nonisolated static func read<T: Decodable>(_ type: T.Type, _ v: Any) throws -> T {
        do { return try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: v, options: .fragmentsAllowed)) } catch { throw Problem("internal", "Something went wrong. Try again.", "\(error)") }
    }

    private func rest() {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 180, repeats: false) { [weak self] _ in MainActor.assumeIsolated { guard let self else { return }; if self.waiting.isEmpty && !self.working() { self.stop() } else { self.rest() } } }
    }

    func stop() { timer?.invalidate(); try? input?.close(); input = nil }
}
