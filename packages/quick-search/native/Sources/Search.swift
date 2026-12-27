import Foundation

struct Item: Codable {
    let id, name, category: String
    var aliases: [String]?
    var path: [String]?
    var sub: String?
    var blocked: String?
    var absent: Bool?
    var animated: Bool?
    var media: String?
    var old: Bool?
    var copy: Int?
}

struct Alias: Codable, Equatable {
    var alias, id, name: String
    var missing: Bool?
}

struct Usage: Codable {
    var recent: [String] = []
    var favorites: [String] = []
    var count: [String: Double] = [:]
    init() {}
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        recent = try c.decodeIfPresent([String].self, forKey: .recent) ?? []
        favorites = try c.decodeIfPresent([String].self, forKey: .favorites) ?? []
        count = try c.decodeIfPresent([String: Double].self, forKey: .count) ?? [:]
    }
}

struct Row: Equatable {
    let id, name, category: String
    var detail = ""
    var dim = false
    var broken = false
    var audio = false
}

struct Phrase {
    let raw: String
    let bytes: [UInt8]
    let words: [Range<Int>]
    let initials: [UInt8]

    init(_ s: String) {
        raw = s
        bytes = Array(Phrase.fold(s).utf8)
        var w: [Range<Int>] = [], at = 0
        for i in 0...bytes.count where i == bytes.count || bytes[i] == 32 { if i > at { w.append(at..<i) }; at = i + 1 }
        words = w
        initials = w.map { [b = bytes] in b[$0.lowerBound] }
    }

    static func fold(_ s: String) -> String {
        let f = s.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: nil)
        var out = String.UnicodeScalarView(), gap = false
        for u in f.unicodeScalars {
            if u.properties.isAlphabetic || u.properties.numericType != nil { if gap && !out.isEmpty { out.append(" ") }; gap = false; out.append(u) } else { gap = true }
        }
        return String(out)
    }
}

final class Index {
    struct Entry { let item: Item; let name: Phrase; let aliases: [Phrase]; let context: Phrase }

    static let prefixes: [Character: String] = ["p": "preset", "v": "video", "a": "audio", "t": "transition", "c": "command"]
    static let kinds = ["video": "Video effect", "audio": "Audio effect", "preset": "Preset", "transition": "Transition", "command": "Command"]
    static let weights: [String: Double] = ["video": 14, "preset": 10, "audio": 6, "transition": 2, "command": 0]

    private(set) var entries: [Entry] = []
    private(set) var byId: [String: Int] = [:]
    var aliases: [Alias] = [] { didSet { keys = aliases.map { (Array(Phrase.fold($0.alias).utf8), $0) } } }
    private var keys: [([UInt8], Alias)] = []
    var usage = Usage()
    var adaptive = true

    func load(_ items: [Item]) {
        entries = items.map { Entry(item: $0, name: Phrase($0.name), aliases: ($0.aliases ?? []).map(Phrase.init).filter { !$0.bytes.isEmpty }, context: Phrase(([$0.sub ?? ""] + ($0.path ?? [])).joined(separator: " "))) }
        byId = Dictionary(entries.enumerated().map { ($1.item.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    func item(_ id: String) -> Item? { byId[id].map { entries[$0].item } }

    static func split(_ query: String) -> (category: String?, text: String) {
        let t = query.drop { $0 == " " }
        guard let c = t.first, let k = prefixes[Character(c.lowercased())], t.dropFirst().first == ":" else { return (nil, query) }
        return (k, String(t.dropFirst(2)))
    }

    private static func starts(_ t: [UInt8], _ at: Int, _ q: ArraySlice<UInt8>) -> Bool {
        if at + q.count > t.count { return false }
        var i = at
        for b in q { if t[i] != b { return false }; i += 1 }
        return true
    }

    private static func contains(_ t: [UInt8], _ r: Range<Int>, _ q: ArraySlice<UInt8>) -> Bool {
        guard r.count >= q.count, let f = q.first else { return false }
        for i in r.lowerBound...(r.upperBound - q.count) where t[i] == f && starts(t, i, q) { return true }
        return false
    }

    private static func near(_ a: ArraySlice<UInt8>, _ b: ArraySlice<UInt8>) -> Bool {
        if a.count < 4 || abs(a.count - b.count) > 1 { return false }
        var i = a.startIndex, j = b.startIndex, miss = 0
        while i < a.endIndex && j < b.endIndex {
            if a[i] == b[j] { i += 1; j += 1; continue }
            miss += 1
            if miss > 1 { return false }
            if i + 1 < a.endIndex, j + 1 < b.endIndex, a[i + 1] == b[j], a[i] == b[j + 1] { i += 2; j += 2 } else if a.count > b.count { i += 1 } else if a.count < b.count { j += 1 } else { i += 1; j += 1 }
        }
        return true
    }

    private static func word(_ q: ArraySlice<UInt8>, _ p: Phrase) -> Double {
        var s = 0.0
        for w in p.words {
            if starts(p.bytes, w.lowerBound, q) && w.count >= q.count {
                if w.count == q.count { return 100 }
                s = max(s, 80 - Double(min(20, w.count - q.count)))
            } else if q.count > 1 && s < 45 && contains(p.bytes, w, q) { s = 45 }
            else if s < 32 && (near(q, p.bytes[w]) || (w.count > q.count && near(q, p.bytes[w.lowerBound..<w.lowerBound + q.count]))) { s = 32 }
        }
        return s
    }

    private static func fuzzy(_ q: [UInt8], _ p: Phrase) -> Double {
        let t = p.bytes, n = t.count, m = q.count
        if m < 2 || m > n { return 0 }
        var i = 0
        for b in t where i < m && b == q[i] { i += 1 }
        if i < m { return 0 }
        let low = -1e9
        var prev = [Double](repeating: low, count: n), run = prev
        for k in 0..<m {
            var cur = [Double](repeating: low, count: n), best = low
            for j in 0..<n {
                if k > 0 && j > 1 { best = max(best - 0.6, prev[j - 2] - 3) }
                guard t[j] == q[k] else { continue }
                let edge = j == 0 || t[j - 1] == 32
                if k == 0 { cur[j] = edge ? 10 : low; continue }
                let joined = prev[j - 1 < 0 ? 0 : j - 1]
                let a = j > 0 && joined > low / 2 ? joined + 9 : low
                let b = best > low / 2 ? best + (edge ? 11 : 5) : low
                cur[j] = max(a, b)
            }
            run = cur
            prev = cur
        }
        let top = run.max() ?? low
        let ratio = top / (Double(m) * 10)
        return ratio < 0.42 ? 0 : 130 + 200 * min(1, ratio) - Double(min(60, n)) * 0.5
    }

    private static func score(_ q: [UInt8], _ parts: [Range<Int>], _ flat: [UInt8], _ p: Phrase) -> Double {
        let t = p.bytes
        if t.isEmpty { return 0 }
        if t == q { return 1000 }
        if starts(t, 0, q[...]) { return 860 - Double(min(80, t.count - q.count)) }
        if flat.count > 1 && p.initials == flat { return 800 }
        for w in p.words.dropFirst() where starts(t, w.lowerBound, q[...]) { return 720 - Double(min(80, w.lowerBound)) - Double(min(40, t.count - q.count)) / 2 }
        var sum = 0.0, all = true
        for r in parts { let s = word(q[r], p); if s == 0 { all = false; break }; sum += s }
        var s = all ? 380 + sum / Double(parts.count) * 2.4 - Double(min(60, t.count)) / 2 : 0
        if flat.count > 1 && p.initials.count > flat.count && starts(p.initials, 0, flat[...]) { s = max(s, 560 - Double(min(12, p.initials.count)) * 8) }
        if s > 0 { return s }
        return fuzzy(flat, p)
    }

    private func bonus(_ e: Entry, _ favorites: Set<String>, _ recent: [String: Int]) -> Double {
        var b = Index.weights[e.item.category] ?? 0
        if favorites.contains(e.item.id) { b += 45 }
        if adaptive {
            if let r = recent[e.item.id] { b += Double(max(4, 36 - r * 2)) }
            if let c = usage.count[e.item.id] { b += min(40, 10 * log2(1 + c)) }
        }
        if e.item.old == true { b -= 110 }
        return b
    }

    func run(_ query: String, limit: Int = 60) -> [Row] {
        let (category, text) = Index.split(query), q = Array(Phrase.fold(text).utf8)
        let favorites = Set(usage.favorites), recent = Dictionary(usage.recent.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        if q.isEmpty {
            guard let category else { return [] }
            var l = history().filter { $0.category == category }
            let seen = Set(l.map(\.id))
            l += entries.filter { $0.item.category == category && !seen.contains($0.item.id) && $0.item.blocked == nil && $0.item.old != true }.sorted { $0.name.raw.localizedStandardCompare($1.name.raw) == .orderedAscending }.map { row($0, nil) }
            return explain(Array(l.prefix(limit)))
        }
        var parts: [Range<Int>] = [], at = 0
        for i in 0...q.count where i == q.count || q[i] == 32 { if i > at { parts.append(at..<i) }; at = i + 1 }
        let flat = q.filter { $0 != 32 }
        var hits: [(tier: Int, score: Double, at: Int, via: String?)] = [], broken: [Row] = []
        var named: [String: Int] = [:]
        if category == nil {
            for (k, a) in keys {
                if k == q { if a.missing == true || byId[a.id] == nil { broken.append(Row(id: "alias:" + a.alias, name: a.name, category: Index.category(a.id), detail: "Not found", dim: true, broken: true)) } else { named[a.id] = 2 } } else if k.count > q.count && Index.starts(k, 0, q[...]) && a.missing != true { named[a.id] = 1 }
            }
        }
        for (i, e) in entries.enumerated() where category == nil || e.item.category == category {
            var s = Index.score(q, parts, flat, e.name), via: String?
            for a in e.aliases { let v = Index.score(q, parts, flat, a) * 0.93; if v > s { s = v; via = a.raw } }
            if s < 380 && parts.count > 1 && !e.context.bytes.isEmpty {
                var sum = 0.0, all = true, own = false
                for r in parts {
                    let n = max(Index.word(q[r], e.name), e.aliases.reduce(0) { max($0, Index.word(q[r], $1)) }), w = max(n, Index.word(q[r], e.context))
                    if w < 40 { all = false; break }
                    if n >= 40 { own = true }
                    sum += w
                }
                if all && own && 300 + sum / Double(parts.count) > s { s = 300 + sum / Double(parts.count); via = nil }
            }
            let mine = named[e.item.id] ?? 0
            if mine > 0 { s = max(s, 900); via = nil }
            if s <= 0 { continue }
            let exact = e.name.bytes == q || e.aliases.contains { $0.bytes == q }
            let tier = mine == 2 ? 3 : e.item.blocked != nil ? 0 : exact ? 2 : 1
            hits.append((tier, s + bonus(e, favorites, recent), i, via))
        }
        hits.sort {
            if $0.tier != $1.tier { return $0.tier > $1.tier }
            if $0.score != $1.score { return $0.score > $1.score }
            let a = entries[$0.at].name, b = entries[$1.at].name
            if a.bytes.count != b.bytes.count { return a.bytes.count < b.bytes.count }
            return a.raw == b.raw ? $0.at < $1.at : a.raw < b.raw
        }
        return broken + explain(hits.prefix(limit).map { row(entries[$0.at], $0.via) })
    }

    static func category(_ id: String) -> String { String(id.prefix { $0 != ":" }) }

    func history(_ limit: Int = 40) -> [Row] {
        var seen = Set<String>()
        return (usage.recent + usage.favorites).compactMap { id in seen.insert(id).inserted ? byId[id].map { row(entries[$0], nil) } : nil }.prefix(limit).map { $0 }
    }

    func recents() -> [Row] { explain(history()) }

    private func row(_ e: Entry, _ via: String?) -> Row {
        let i = e.item
        var d = via ?? ""
        if let b = i.blocked { d = i.absent == true ? "Needs " + b : "Not supported" }
        return Row(id: i.id, name: i.name, category: i.category, detail: d, dim: i.blocked != nil, audio: i.media == "audio")
    }

    private func explain(_ rows: [Row]) -> [Row] {
        var out = rows, groups: [String: [Int]] = [:]
        for (k, r) in rows.enumerated() where !r.dim { groups[Phrase.fold(r.name), default: []].append(k) }
        for g in groups.values where g.count > 1 {
            let presets = g.filter { rows[$0].category == "preset" }
            for k in g where rows[k].category != "preset" {
                let same = g.filter { rows[$0].category == rows[k].category }, i = item(rows[k].id)
                out[k].detail = same.count > 1 && rows[k].category != "transition" ? (i?.sub ?? "") : rows[k].audio ? "Audio transition" : Index.kinds[rows[k].category] ?? ""
            }
            let paths = presets.map { item(rows[$0].id)?.path ?? [] }
            for (n, k) in presets.enumerated() {
                let p = paths[n]
                if presets.count == 1 { out[k].detail = p.last ?? "Preset"; continue }
                var size = 1
                while size < p.count && paths.enumerated().contains(where: { $0.offset != n && Array($0.element.suffix(size)) == Array(p.suffix(size)) }) { size += 1 }
                let twin = paths.enumerated().contains { $0.offset != n && $0.element == p }
                out[k].detail = (twin ? p.last ?? "" : p.suffix(size).joined(separator: " / ")) + (twin ? " (\(item(rows[k].id)?.copy ?? 1))" : "")
            }
        }
        return out
    }
}
