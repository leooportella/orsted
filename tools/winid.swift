import CoreGraphics
let l = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for w in l where (w["kCGWindowOwnerName"] as? String) == CommandLine.arguments[1] { let b = w["kCGWindowBounds"] as! [String: Any]; print(w["kCGWindowNumber"]!, w["kCGWindowLayer"]!, b["X"]!, b["Y"]!, b["Width"]!, b["Height"]!) }
