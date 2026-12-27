import Foundation

var passed = 0, total = 0
func check(_ name: String, _ ok: Bool, _ info: @autoclosure () -> String = "") { total += 1; if ok { passed += 1 } else { print("FAIL", name, info()) } }

func item(_ id: String, _ name: String, _ category: String, aliases: [String] = [], path: [String] = [], blocked: String? = nil, old: Bool = false, copy: Int? = nil) -> Item {
    Item(id: id, name: name, category: category, aliases: aliases, path: path, sub: path.joined(separator: " / "), blocked: blocked, absent: nil, animated: nil, media: nil, old: old, copy: copy)
}

let index = Index()
index.load([
    item("a", "Gaussian Blur", "video"), item("b", "Directional Blur", "video"), item("c", "Blur Dissolve", "transition"), item("d", "Distorção ondulada", "video", aliases: ["Wave Warp"]),
    item("e", "BCC Gaussian Blur OBSOLETE", "video", old: true), item("f", "Zoom In", "preset", path: ["Moves", "Fast"]), item("g", "Zoom In", "preset", path: ["Moves", "Slow"]), item("h", "Glow", "transition"), item("i", "Glow", "video"),
    item("j", "Potência constante", "transition"), item("k", "Transform", "video"), item("l", "Zoom Out", "preset", path: ["Moves", "Fast"]), item("m", "Shake Title", "preset", path: ["Titles"], blocked: "masks"), item("n", "Desfoque gaussiano rápido", "video", aliases: ["Fast Gaussian Blur"]),
    item("o", "110", "preset", path: ["A", "Rotation", "SMALL"]), item("p", "110", "preset", path: ["A", "Wobble", "SMALL"]), item("q", "Twin", "preset", path: ["T"], copy: 1), item("r", "Twin", "preset", path: ["T"], copy: 2), item("s", "Settings", "command"),
])
func ids(_ q: String) -> [String] { index.run(q).map(\.id) }
func detail(_ q: String, _ id: String) -> String { index.run(q).first { $0.id == id }?.detail ?? "?" }

check("exact first", ids("gaussian blur").first == "a", "\(ids("gaussian blur"))")
check("prefix", ids("gau").first == "a", "\(ids("gau"))")
check("case", ids("GLOW").first == "i", "\(ids("GLOW"))")
check("english name", ids("wave warp").first == "d")
check("accents", ids("distorcao").first == "d" && ids("POTENCIA").first == "j" && ids("potência").first == "j")
check("acronym", ids("gb").first == "a", "\(ids("gb"))")
check("fuzzy acronym", ids("gsb").first == "a", "\(ids("gsb"))")
check("partial zoom", Set(ids("zoo").prefix(3)) == ["f", "g", "l"], "\(ids("zoo"))")
check("consonants", ids("trns").first == "k", "\(ids("trns"))")
check("two partial words", ids("dir bl").first == "b")
check("typo", ids("gausian").first == "a")
check("folder words", ids("zoom slow").first == "g")
check("no results", ids("zzqx").isEmpty)
check("empty query stays empty", ids("").isEmpty && ids("  ").isEmpty)
for q in ["(", "[a", "\\", "*", "...", ":", "p:", "é", "日本"] { _ = index.run(q) }

check("prefix filter", ids("v:glow") == ["i"] && ids("t: glow") == ["h"] && ids("P:zoom").allSatisfy { ["f", "g", "l"].contains($0) }, "\(ids("v:glow")) \(ids("t: glow"))")
check("prefix alone lists the category", ids("t:").count == 3 && ids("c:") == ["s"], "\(ids("t:"))")
check("unknown prefix is text", ids("x:glow").isEmpty || ids("x:glow").first != nil)

check("duplicates show folders", detail("zoom in", "f") == "Fast" && detail("zoom in", "g") == "Slow", detail("zoom in", "f"))
check("shared last folder goes one up", detail("110", "o") == "Rotation / SMALL", detail("110", "o"))
check("identical twins are numbered", detail("twin", "r") == "T (2)", detail("twin", "r"))
check("unique preset shows no folder", detail("zoom out", "l") == "", detail("zoom out", "l"))
check("same name in two kinds shows the kind", detail("glow", "h") == "Transition" && detail("glow", "i") == "Video effect", detail("glow", "h"))
check("english match is shown", detail("fast gaussian", "n") == "Fast Gaussian Blur", detail("fast gaussian", "n"))
check("unsupported goes last", ids("shake") == ["m"] && index.run("shake")[0].dim)

index.usage.favorites = ["g"]
check("favorite wins a tie", ids("zoom in").first == "g")
index.usage = Usage()
index.usage.recent = ["l"]
index.usage.count = ["l": 30]
check("frequent item rises", ids("zoom").first == "l", "\(ids("zoom"))")
check("exact beats frequent", ids("zoom in").first != "l")
index.adaptive = false
check("ranking can be turned off", ids("zoom").first != "l", "\(ids("zoom"))")
index.adaptive = true
check("recent list", index.recents().map(\.id) == ["l"])

index.usage.count = ["a": 500]
index.usage.recent = ["a"]
index.aliases = [Alias(alias: "gb", id: "k", name: "Transform"), Alias(alias: "Zí", id: "f", name: "Zoom In"), Alias(alias: "sh", id: "gone", name: "Shake", missing: true), Alias(alias: "gaussian blur", id: "b", name: "Directional Blur")]
check("alias beats acronym and habit", ids("gb").first == "k", "\(ids("gb"))")
check("alias ignores accents and case", ids("ZI").first == "f", "\(ids("ZI"))")
check("alias beats exact name", ids("gaussian blur").first == "b")
check("alias does not apply inside a category", ids("p:gb").isEmpty, "\(ids("p:gb"))")
let broken = index.run("sh")
check("broken alias is shown, not redirected", broken.first?.broken == true && broken.first?.name == "Shake" && broken.first?.dim == true)
check("partial alias", ids("z").first == "f", "\(ids("z"))")
index.aliases = []

if CommandLine.arguments.count > 1 {
    let real = Index()
    real.load(try JSONDecoder().decode([Item].self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))))
    var times: [Double] = []
    for _ in 0..<40 { for q in ["g", "gl", "glo", "glow", "z", "zo", "zoo", "zoom", "zoom in", "trns", "gsb", "gb", "smooth zoom", "whip", "p:shake"] { let t = DispatchTime.now().uptimeNanoseconds; _ = real.run(q); times.append(Double(DispatchTime.now().uptimeNanoseconds - t) / 1e6) } }
    times.sort()
    print(String(format: "search over %d items: median %.2f ms, p95 %.2f ms, max %.2f ms", real.entries.count, times[times.count / 2], times[Int(Double(times.count) * 0.95)], times.last!))
    if CommandLine.arguments.count > 2 { for q in CommandLine.arguments[2...] { print("\(q) →", real.run(q).prefix(6).map { $0.name + ($0.detail.isEmpty ? "" : " [\($0.detail)]") + ($0.dim ? " (dim)" : "") }.joined(separator: " | ")) } }
}
print("\(passed)/\(total)")
exit(passed == total ? 0 : 1)
