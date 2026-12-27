import Foundation

@MainActor final class Host {
    private var waiting: [Int: CheckedContinuation<Any, Error>] = [:]
    private var count = 0
    private(set) var open = true
    var message: ([String: Any]) -> Void = { _ in }
    var closed: () -> Void = {}

    func listen() {
        let lines = Lines()
        FileHandle.standardInput.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; DispatchQueue.main.async { MainActor.assumeIsolated { self.end() } }; return }
            let l = lines.take(d)
            DispatchQueue.main.async { MainActor.assumeIsolated { for m in l { self.receive(m) } } }
        }
    }

    private func end() {
        open = false
        let l = waiting
        waiting = [:]
        for c in l.values { c.resume(throwing: Problem("closed", "Premiere Pro was closed.")) }
        closed()
    }

    private func receive(_ m: [String: Any]) {
        guard m["t"] as? String == "answer" else { message(m); return }
        guard let id = m["id"] as? Int, let c = waiting.removeValue(forKey: id) else { return }
        if let e = m["error"] as? [String: Any] { c.resume(throwing: Problem(e)) } else { c.resume(returning: m["result"] ?? NSNull()) }
    }

    func send(_ m: [String: Any]) {
        guard var d = try? JSONSerialization.data(withJSONObject: m) else { return }
        d.append(10)
        try? FileHandle.standardOutput.write(contentsOf: d)
    }

    func call(_ name: String, _ arg: [String: Any] = [:], timeout: Double = 90) async throws -> [String: Any] {
        guard open else { throw Problem("closed", "Premiere Pro is not running.") }
        count += 1
        let id = count
        let v: Any = try await withCheckedThrowingContinuation { c in
            waiting[id] = c
            send(["t": "call", "id": id, "name": name, "arg": arg])
            DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { MainActor.assumeIsolated { self.waiting.removeValue(forKey: id)?.resume(throwing: Problem("busy", "Premiere did not answer. Close any open dialog and try again.")) } }
        }
        return v as? [String: Any] ?? [:]
    }
}
