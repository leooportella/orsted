import Foundation

var passed = 0, failed = 0
func check(_ name: String, _ ok: Bool, _ info: String = "") { if ok { passed += 1 } else { failed += 1 }; print(ok ? "PASS" : "FAIL", name, info) }
for (t, v) in [("1:23", 83.0), ("0:01:23.5", 83.5), ("83", 83), ("1:02:03", 3723), ("0:00", 0), (" 2:05,25 ", 125.25), ("90:00", 5400)] { check("parse \(t)", Timecode.parse(t) == v, "\(Timecode.parse(t) ?? -1)") }
for t in ["", "a", "1:60", "1:2:3:4:5", "-5", "1::2", "1:-2", "nan", "inf", "1e5", "0x10", "٣"] { check("refuse \(t)", Timecode.parse(t) == nil, "\(Timecode.parse(t) ?? -1)") }
check("frames", Timecode.parse("00:00:10:15", fps: 30) == 10.5 && Timecode.parse("00:00:10:30", fps: 30) == nil && Timecode.parse("00:00:10:15") == nil)
for (v, t) in [(83.5, "1:23.5"), (0, "0:00"), (3723.25, "1:02:03.25"), (59.9996, "1:00")] { check("text \(t)", Timecode.text(v) == t, Timecode.text(v)) }
for v in stride(from: 0.0, to: 9000, by: 77.77) { if abs((Timecode.parse(Timecode.text(v)) ?? -1) - v) > 0.0011 { check("round trip \(v)", false) } }
check("range problems", Timecode.problem(5, 5, 10) != nil && Timecode.problem(6, 5, 10) != nil && Timecode.problem(11, 12, 10) != nil && Timecode.problem(1, 20, 10) != nil && Timecode.problem(nil, 5, 10) != nil && Timecode.problem(0, 10, 10) == nil && Timecode.problem(1, 1.05, 10) != nil)
let d = Store.read(Data(#"{"limit": 3, "place": 5, "clipboard": false, "unknown": 1, "openKey": {"code": -1, "mods": 0, "label": "None"}, "spot": {"x": 10, "y": 20}}"#.utf8))
check("settings survive bad and unknown values", d.limit == 3 && d.place == "project" && !d.clipboard && !d.openKey.on && d.videoKey.on && d.spot?.x == 10)
check("damaged settings give defaults", Store.read(Data("{oops".utf8)) == Preferences() && Store.read(nil) == Preferences())
let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent(UUID().uuidString), s = Store(folder)
s.change { $0.bin = "custom"; $0.binName = "Ação/日本"; $0.videoKey = .none }
check("settings persist", Store(folder).value == s.value && Store(folder).value.binName == "Ação/日本" && !Store(folder).value.videoKey.on)
s.patch(["reuse": false, "last": ["mode": "audio", "format": "mp4", "quality": 720, "sound": true, "audioFormat": "mp3"]])
check("patch", !s.value.reuse && s.value.last.mode == "audio" && s.value.bin == "custom")
let o = Preferences().options(Choice(quality: 0), trim: [1, 2])
check("options", o["quality"] as? String == "best" && o["trim"] as? [Double] == [1, 2] && Preferences().options(Choice())["quality"] as? Int == 1080)
let p = Preferences(), keys = [p.openKey, p.videoKey, p.audioKey]
check("default shortcuts", keys.allSatisfy { Keys.label($0.code, $0.mods) == $0.label && Keys.problem($0.code, $0.mods) == nil } && Set(keys.map(\.code)).count == 3)
try? FileManager.default.removeItem(at: folder)
print("\(passed)/\(passed + failed)")
exit(failed == 0 ? 0 : 1)
