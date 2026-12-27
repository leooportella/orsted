import AppKit
let a = CommandLine.arguments, b = NSPasteboard.general
if a[1] == "save" {
    let l = (b.pasteboardItems ?? []).map { i in Dictionary(uniqueKeysWithValues: i.types.compactMap { t in i.data(forType: t).map { (t.rawValue, $0) } }) }
    try! PropertyListSerialization.data(fromPropertyList: l, format: .binary, options: 0).write(to: URL(fileURLWithPath: a[2]))
} else if a[1] == "restore" {
    let l = try! PropertyListSerialization.propertyList(from: Data(contentsOf: URL(fileURLWithPath: a[2])), format: nil) as! [[String: Data]]
    b.clearContents()
    b.writeObjects(l.map { d in let i = NSPasteboardItem(); for (k, v) in d { i.setData(v, forType: .init(k)) }; return i })
}
