import AppKit
import SwiftUI

enum Ink {
    static let text = Color(nsColor: Look.text), muted = Color(nsColor: Look.muted), faint = Color(nsColor: Look.faint), line = Color(nsColor: Look.line), picked = Color(nsColor: Look.picked)
    static let well = Color(white: 1, opacity: 0.06), warn = Theme.warn, bad = Theme.bad
}

struct Round: ButtonStyle {
    var primary = false
    var small = false
    @Environment(\.isEnabled) var enabled
    @Local var over = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.system(size: small ? 11.5 : 12.5, weight: primary ? .semibold : .medium)).foregroundStyle(primary ? Color(white: 0.08) : Ink.text).lineLimit(1).fixedSize()
            .padding(.horizontal, small ? 9 : 13).frame(height: small ? 22 : 28)
            .background(RoundedRectangle(cornerRadius: small ? 6 : 7).fill(primary ? Color(white: over ? 1 : 0.92) : Color(white: 1, opacity: over || configuration.isPressed ? 0.18 : 0.1)))
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.35).onHover { over = $0 && enabled }
    }
}

struct Glyph: View {
    let symbol, label: String
    var size: CGFloat = 12.5
    var on = false
    let action: () -> Void
    @Local var over = false
    var body: some View {
        Button(action: action) { Image(systemName: symbol).font(.system(size: size)).foregroundStyle(over || on ? Ink.text : Ink.muted).frame(width: 24, height: 24).background(RoundedRectangle(cornerRadius: 6).fill(over || on ? Ink.picked : .clear)).contentShape(Rectangle()) }
            .buttonStyle(.plain).onHover { over = $0 }.help(label).accessibilityLabel(label)
    }
}

struct Pick<T: Hashable>: View {
    let label: String
    let options: [(T, String)]
    let value: T
    var short: [T: String] = [:]
    let set: (T) -> Void
    @Local var over = false
    var body: some View {
        Menu {
            ForEach(options, id: \.0) { o in Button { set(o.0) } label: { if o.0 == value { Label(o.1, systemImage: "checkmark") } else { Text(o.1) } } }
        } label: {
            HStack(spacing: 5) { Text(short[value] ?? options.first { $0.0 == value }?.1 ?? ""); Image(systemName: "chevron.down").font(.system(size: 8, weight: .bold)).foregroundStyle(Ink.muted) }
                .font(.system(size: 12, weight: .medium)).foregroundStyle(Ink.text).padding(.horizontal, 9).frame(height: 26).background(RoundedRectangle(cornerRadius: 7).fill(Color(white: 1, opacity: over ? 0.15 : 0.08))).contentShape(Rectangle())
        }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().onHover { over = $0 }.accessibilityLabel(label).help(label)
    }
}

struct Segments: View {
    let value: String
    let set: (String) -> Void
    var body: some View {
        HStack(spacing: 2) {
            ForEach([("video", "Video"), ("audio", "Audio")], id: \.0) { o in
                Button { set(o.0) } label: { Text(o.1).font(.system(size: 12, weight: .medium)).foregroundStyle(value == o.0 ? Ink.text : Ink.muted).frame(width: 50, height: 22).background(RoundedRectangle(cornerRadius: 5.5).fill(value == o.0 ? Color(white: 1, opacity: 0.17) : .clear)).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityAddTraits(value == o.0 ? .isSelected : [])
            }
        }.padding(2).background(RoundedRectangle(cornerRadius: 7).fill(Ink.well))
    }
}

final class PlainField: NSTextField {
    var focused: () -> Void = {}
    override func becomeFirstResponder() -> Bool { focused(); return super.becomeFirstResponder() }
}

struct LinkField: NSViewRepresentable {
    @Binding var text: String
    let hint: String
    var size: CGFloat = 14
    var align = NSTextAlignment.natural
    var made: (NSTextField) -> Void = { _ in }
    let typed: () -> Void
    let enter: () -> Void

    final class Coordinator: NSObject, NSTextFieldDelegate {
        var parent: LinkField
        init(_ p: LinkField) { parent = p }
        func controlTextDidChange(_ n: Notification) { if let f = n.object as? NSTextField { parent.text = f.stringValue; parent.typed() } }
        func control(_ c: NSControl, textView: NSTextView, doCommandBy s: Selector) -> Bool { if s == #selector(NSResponder.insertNewline(_:)) { parent.enter(); return true }; return false }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSTextField {
        let f = PlainField()
        f.isBordered = false
        f.drawsBackground = false
        f.focusRingType = .none
        f.font = size < 14 ? .monospacedDigitSystemFont(ofSize: size, weight: .regular) : .systemFont(ofSize: size)
        f.textColor = Look.text
        f.alignment = align
        f.cell?.usesSingleLineMode = true
        f.cell?.isScrollable = true
        f.lineBreakMode = .byTruncatingTail
        f.placeholderAttributedString = NSAttributedString(string: hint, attributes: [.font: f.font!, .foregroundColor: Look.faint])
        f.setAccessibilityLabel(hint)
        f.delegate = context.coordinator
        f.setContentHuggingPriority(.defaultLow, for: .horizontal)
        f.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        DispatchQueue.main.async { made(f) }
        return f
    }
    func updateNSView(_ f: NSTextField, context: Context) { context.coordinator.parent = self; if f.stringValue != text { f.stringValue = text } }
}

final class RangeView: NSView {
    var low = 0.0, high = 1.0
    var change: (Double, Double) -> Void = { _, _ in }
    private var grab = 0
    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    private func x(_ v: Double) -> CGFloat { 6 + CGFloat(v) * (bounds.width - 12) }
    override func draw(_ r: NSRect) {
        let y = bounds.midY
        NSColor(white: 1, alpha: 0.14).setFill()
        NSBezierPath(roundedRect: NSRect(x: 6, y: y - 1.5, width: bounds.width - 12, height: 3), xRadius: 1.5, yRadius: 1.5).fill()
        NSColor(white: 1, alpha: 0.75).setFill()
        NSBezierPath(rect: NSRect(x: x(low), y: y - 1.5, width: max(0, x(high) - x(low)), height: 3)).fill()
        NSColor.white.setFill()
        for v in [low, high] { NSBezierPath(roundedRect: NSRect(x: x(v) - 3, y: y - 8, width: 6, height: 16), xRadius: 3, yRadius: 3).fill() }
    }
    private func value(_ e: NSEvent) -> Double { Double(max(0, min(1, (convert(e.locationInWindow, from: nil).x - 6) / max(1, bounds.width - 12)))) }
    override func mouseDown(with e: NSEvent) { let v = value(e); grab = abs(v - low) < abs(v - high) || (low == high && v < low) ? 1 : 2; mouseDragged(with: e) }
    override func mouseDragged(with e: NSEvent) { let v = value(e); if grab == 1 { low = min(v, high) } else { high = max(v, low) }; needsDisplay = true; change(low, high) }
}

struct RangeBar: NSViewRepresentable {
    let low, high: Double
    let change: (Double, Double) -> Void
    func makeNSView(context: Context) -> RangeView { let v = RangeView(); v.setAccessibilityElement(false); return v }
    func updateNSView(_ v: RangeView, context: Context) { v.change = change; if v.low != low || v.high != high { v.low = low; v.high = high; v.needsDisplay = true } }
}

struct Bar: View {
    let value: Double?
    @Local var phase = false
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color(white: 1, opacity: 0.12))
                if let value { Capsule().fill(Color(white: 1, opacity: 0.85)).frame(width: max(3, g.size.width * value)) } else { Capsule().fill(Color(white: 1, opacity: Look.reduced ? 0.4 : phase ? 0.45 : 0.15)).animation(Look.reduced ? nil : .easeInOut(duration: 0.8).repeatForever(), value: phase) }
            }
        }.frame(height: 3).onAppear { phase = true }.accessibilityElement().accessibilityLabel("Progress").accessibilityValue(value.map { "\(Int($0 * 100)) percent" } ?? "In progress")
    }
}

enum Words {
    static func size(_ n: Int64) -> String { n.formatted(.byteCount(style: .file).locale(Locale(identifier: "en_US"))) }
    static let formats = [("mp4", "MP4"), ("prores", "ProRes MOV"), ("original", "Original")]
    static let audio = [("wav", "WAV"), ("mp3", "MP3"), ("m4a", "M4A"), ("original", "Original")]
    static let sizes = [(0, "Best available"), (2160, "2160p"), (1440, "1440p"), (1080, "1080p"), (720, "720p"), (480, "480p")]

    static func about(_ a: About) -> String {
        var l = [a.source]
        if a.duration > 0 { l.append(Timecode.text(a.duration.rounded(), precise: false)) }
        if a.hasVideo, let s = a.sizes.first { l.append("up to \(s)p" + (a.fps > 0 ? " \(Int(a.fps.rounded())) fps" : "")) } else if a.hasSound { l.append(a.sound) }
        return l.joined(separator: "  ·  ")
    }

    static func plan(_ p: Plan, _ c: Choice, _ a: About?, whole: Bool) -> String {
        var l: [String] = []
        if let n = p.note, !n.isEmpty { l.append(n) }
        if c.mode == "audio" { if let s = p.summary { l.append("Original sound is \(s)." + (c.audioFormat == "wav" ? " WAV does not improve it." : "")) } } else if p.converts == true { l.append(c.format == "prores" ? "Converted to ProRes on this Mac." : "Converted to H.264 on this Mac.") }
        if whole, let b = p.bytes, b > 0 { l.append("About \(size(b)) to download.") }
        return l.joined(separator: " ")
    }

    static func stage(_ j: Job) -> String {
        switch j.state {
        case "waiting": return "Waiting"
        case "preparing": return "Reading media"
        case "downloading": return ["Downloading", j.progress.map { "\(Int($0 * 100))%" }, j.speed.flatMap { $0 > 0 ? size(Int64($0)) + "/s" : nil }].compactMap { $0 }.joined(separator: "  ")
        case "processing": return ["Processing", j.progress.map { "\(Int($0 * 100))%" }].compactMap { $0 }.joined(separator: "  ")
        case "saving": return "Saving"
        case "canceled": return "Canceled"
        case "failed": return j.error?.message ?? "Failed"
        default:
            switch j.imported?.state {
            case "importing": return "Importing into Premiere"
            case "imported": return (j.reused ? "Existing file imported" : "Imported") + (j.imported!.message.isEmpty ? "" : " to \(j.imported!.message)")
            case "later", "failed": return "Saved, not imported. " + j.imported!.message
            default: return j.reused ? "Already downloaded" : "Saved"
            }
        }
    }
}

struct JobRow: View {
    @ObservedObject var model: Model
    let job: Job
    var bad: Bool { job.state == "failed" || job.imported?.state == "failed" || job.imported?.state == "later" }
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(job.title.isEmpty ? job.source : job.title).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Ink.text).lineLimit(1).truncationMode(.tail)
                    Text(Words.stage(job)).font(.system(size: 11.5).monospacedDigit()).foregroundStyle(bad ? Ink.warn : Ink.muted).fixedSize(horizontal: false, vertical: true)
                    if !job.active && job.state == "saved" && !job.note.isEmpty { Text(job.note).font(.system(size: 11.5)).foregroundStyle(Ink.muted).fixedSize(horizontal: false, vertical: true) }
                }.frame(maxWidth: .infinity, alignment: .leading)
                if job.active { if job.state != "saving" { Glyph(symbol: "xmark", label: "Cancel") { model.cancel(job.id) } } } else {
                    if job.state == "failed" || job.state == "canceled" { Button("Retry") { model.retry(job.id) }.buttonStyle(Round(small: true)) }
                    if let p = job.path {
                        if job.imported?.state != "imported" && job.imported?.state != "importing" { Button(job.imported == nil ? "Import" : "Retry Import") { model.bring(job) }.buttonStyle(Round(small: true)) }
                        Glyph(symbol: "folder", label: "Reveal in Finder") { model.reveal(p) }
                        Glyph(symbol: "doc.on.doc", label: "Copy file path") { model.copy(p) }
                    }
                    if job.imported?.state != "importing" { Glyph(symbol: "xmark", label: "Remove from this list") { model.drop(job.id) } }
                }
            }
            if job.active && job.state != "waiting" { Bar(value: job.progress) }
        }.padding(.vertical, 7).accessibilityElement(children: .contain)
    }
}

struct MediaRow: View {
    @ObservedObject var model: Model
    let media: Media
    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                Text(media.title.isEmpty ? media.url : media.title).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Ink.text).lineLimit(1)
                if case .failed(let e) = media.state { Text(e).font(.system(size: 11.5)).foregroundStyle(Ink.warn).fixedSize(horizontal: false, vertical: true) } else { Text(media.about.map(Words.about) ?? "\(media.source)  ·  Reading…").font(.system(size: 11.5)).foregroundStyle(Ink.muted).lineLimit(1) }
            }.frame(maxWidth: .infinity, alignment: .leading)
            if case .failed = media.state { Glyph(symbol: "arrow.clockwise", label: "Try again") { model.again(media.id) } }
            Glyph(symbol: "xmark", label: "Remove") { model.remove(media.id) }
        }.padding(.vertical, 5)
    }
}

struct Preview: View {
    let media: Media
    let retry: () -> Void
    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 6).fill(Ink.well)
                if let t = media.about?.thumbnail, let i = NSImage(contentsOfFile: t) { Image(nsImage: i).resizable().interpolation(.high).scaledToFill().frame(width: 96, height: 54).clipped() }
            }.frame(width: 96, height: 54).clipShape(RoundedRectangle(cornerRadius: 6)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                switch media.state {
                case .reading: Text("Reading \(media.source)…").font(.system(size: 13)).foregroundStyle(Ink.muted)
                case .failed(let e): Text(e).font(.system(size: 12.5)).foregroundStyle(Ink.warn).fixedSize(horizontal: false, vertical: true); Button("Try Again", action: retry).buttonStyle(Round(small: true))
                case .ready: Text(media.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.text).lineLimit(2).fixedSize(horizontal: false, vertical: true); Text(media.about.map(Words.about) ?? "").font(.system(size: 11.5)).foregroundStyle(Ink.muted).lineLimit(1)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct TrimRow: View {
    @ObservedObject var model: Model
    func box(_ label: String, _ b: Binding<String>) -> some View {
        LinkField(text: b, hint: label, size: 12, align: .center, typed: { model.replan() }, enter: { model.download() }).frame(width: 82).frame(height: 16).padding(.vertical, 5).background(RoundedRectangle(cornerRadius: 6).fill(Ink.well))
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                box("Start", $model.start)
                if model.duration > 0 {
                    let a = Timecode.parse(model.start, fps: model.fps) ?? 0, b = Timecode.parse(model.end, fps: model.fps) ?? model.duration
                    RangeBar(low: min(1, a / model.duration), high: max(min(1, b / model.duration), min(1, a / model.duration))) { x, y in
                        let step = model.duration > 600 ? 1.0 : 0.1, at = { (v: Double) in (v * model.duration / step).rounded() * step }
                        let s = Timecode.text(at(x)), e = y >= 1 ? Timecode.text(model.duration) : Timecode.text(at(y))
                        if s != model.start || e != model.end { model.start = s; model.end = e; model.replan() }
                    }.frame(height: 20)
                } else { Spacer() }
                box("End", $model.end)
            }
            if let p = model.trimProblem { Text(p).font(.system(size: 11.5)).foregroundStyle(Ink.warn) } else if let r = model.range { Text("\(Timecode.text(r[1] - r[0])) selected").font(.system(size: 11.5).monospacedDigit()).foregroundStyle(Ink.muted) }
        }
    }
}

struct HistoryPage: View {
    @ObservedObject var model: Model
    static let read = ISO8601DateFormatter()
    static func when(_ s: String) -> String { read.date(from: s).map { let f = DateFormatter(); f.locale = Locale(identifier: "en_US"); f.doesRelativeDateFormatting = true; f.dateStyle = .medium; f.timeStyle = .short; return f.string(from: $0) } ?? "" }
    func status(_ e: Entry) -> (String, Bool) {
        if e.status == "failed" { return (e.reason ?? "Failed", true) }
        if e.missing { return ("The file was moved or deleted", true) }
        return ([e.source, e.format ?? "", Self.when(e.date)].filter { !$0.isEmpty }.joined(separator: "  ·  "), false)
    }
    var body: some View {
        VStack(spacing: 0) {
            if model.entries.isEmpty { Text("Nothing downloaded yet.").font(.system(size: 12.5)).foregroundStyle(Ink.muted).frame(maxWidth: .infinity).padding(.vertical, 22) }
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(model.entries) { e in
                        HStack(spacing: 4) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(e.title).font(.system(size: 12.5, weight: .medium)).foregroundStyle(e.missing ? Ink.muted : Ink.text).lineLimit(1)
                                Text(status(e).0).font(.system(size: 11.5)).foregroundStyle(status(e).1 ? Ink.warn : Ink.muted).lineLimit(1)
                            }.frame(maxWidth: .infinity, alignment: .leading)
                            if e.status == "failed" { Glyph(symbol: "arrow.clockwise", label: "Retry") { model.repeatFailed(e) } } else if e.missing { Glyph(symbol: "arrow.down.circle", label: "Download again") { model.page = "main"; model.accept(e.url) } } else if let p = e.path {
                                Glyph(symbol: "square.and.arrow.down", label: "Import into Premiere") { model.bring(e) }
                                Glyph(symbol: "folder", label: "Reveal in Finder") { model.reveal(p) }
                                Glyph(symbol: "doc.on.doc", label: "Copy file path") { model.copy(p) }
                            }
                            Glyph(symbol: "xmark", label: "Remove from history. The file stays.") { model.forget([e.id]) }
                        }.padding(.vertical, 6)
                    }
                }
            }.scrollIndicators(.never).frame(height: min(300, CGFloat(model.entries.count) * 45))
        }
    }
}

struct PanelRoot: View {
    @ObservedObject var model: Model
    let emblem: NSImage
    let paste, settings, about: () -> Void
    let field: (NSTextField) -> Void
    let resized: (CGFloat) -> Void
    static let width: CGFloat = 460

    var header: some View {
        HStack(spacing: 2) {
            if model.page == "history" { Glyph(symbol: "chevron.left", label: "Back") { model.page = "main" } } else { Image(nsImage: emblem).resizable().interpolation(.high).scaledToFit().frame(width: 20, height: 20).padding(.trailing, 6).accessibilityHidden(true) }
            Text(model.page == "history" ? "History" : "Downloader").font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Ink.text)
            Spacer()
            if model.page == "history" { if !model.entries.isEmpty { Button("Clear") { model.forget(nil) }.buttonStyle(Round(small: true)).help("Clears the list. Your files stay.") } } else {
                if !model.entries.isEmpty { Glyph(symbol: "clock", label: "History") { model.page = "history" } }
                Glyph(symbol: "slider.horizontal.3", label: "Settings", action: settings)
                Glyph(symbol: "info.circle", label: "About Orsted", action: about)
            }
        }.frame(height: 24)
    }

    var controls: some View {
        HStack(spacing: 7) {
            Segments(value: model.choice.mode) { v in model.change { $0.mode = v } }
            if !model.ready.isEmpty {
                if model.choice.mode == "video" {
                    Pick(label: "Format", options: Words.formats, value: model.choice.format, short: ["prores": "ProRes"]) { v in model.change { $0.format = v } }
                    Pick(label: "Resolution", options: Words.sizes, value: model.choice.quality, short: [0: "Best"]) { v in model.change { $0.quality = v } }
                    Glyph(symbol: model.choice.sound ? "speaker.wave.2" : "speaker.slash", label: model.choice.sound ? "With sound. Click for video only." : "Video only. Click to include sound.") { model.change { $0.sound.toggle() } }
                } else { Pick(label: "Format", options: Words.audio, value: model.choice.audioFormat) { v in model.change { $0.audioFormat = v } } }
                if model.single?.state == .ready { Glyph(symbol: "scissors", label: "Trim", on: model.trimming) { model.trimming.toggle(); model.replan() } }
            }
            Spacer(minLength: 0)
            Button(model.wanted ? "Starting…" : model.media.count > 1 ? "Download \(model.ready.count)" : "Download") { model.download() }.buttonStyle(Round(primary: true)).disabled(!model.canDownload || model.wanted)
        }
    }

    @ViewBuilder var main: some View {
        HStack(spacing: 8) {
            LinkField(text: $model.text, hint: model.media.count > 1 ? "Paste another link" : "Paste a link", made: field, typed: { model.typed() }, enter: { model.download() }).frame(height: 18)
            if !model.text.isEmpty || !model.media.isEmpty { Glyph(symbol: "xmark.circle.fill", label: "Clear") { model.clear() } }
            Button("Paste", action: paste).buttonStyle(Round(small: true))
        }.padding(.leading, 11).padding(.trailing, 6).frame(height: 36).background(RoundedRectangle(cornerRadius: 9).fill(Ink.well)).overlay(RoundedRectangle(cornerRadius: 9).stroke(Ink.line, lineWidth: 1))
        if !model.hint.isEmpty { Text(model.hint).font(.system(size: 12)).foregroundStyle(Ink.warn).fixedSize(horizontal: false, vertical: true) }
        if let c = model.collection {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 1) { Text(c.title).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Ink.text).lineLimit(1); Text(c.more ? "This link has more than 100 items. Add the first \(c.items.count)?" : "This link has \(c.items.count) item\(c.items.count == 1 ? "" : "s"). Add all of them?").font(.system(size: 11.5)).foregroundStyle(Ink.muted) }.frame(maxWidth: .infinity, alignment: .leading)
                Button("Cancel") { model.clear() }.buttonStyle(Round(small: true))
                Button("Add \(c.items.count)") { model.expand() }.buttonStyle(Round(primary: true, small: true))
            }
        }
        if let m = model.single { Preview(media: m) { model.again(m.id) } }
        if model.media.count > 1 { ScrollView { LazyVStack(spacing: 0) { ForEach(model.media) { MediaRow(model: model, media: $0) } } }.scrollIndicators(.never).frame(height: min(220, CGFloat(model.media.count) * 43)) }
        controls
        if model.trimming && model.single?.state == .ready { TrimRow(model: model) }
        if let e = model.planError { Text(e).font(.system(size: 11.5)).foregroundStyle(Ink.warn).fixedSize(horizontal: false, vertical: true) } else if let x = model.existing {
            HStack(spacing: 8) { Text("Already downloaded\(x.date.map { " " + HistoryPage.when($0) } ?? "").").font(.system(size: 11.5)).foregroundStyle(Ink.muted).frame(maxWidth: .infinity, alignment: .leading); Button(model.preferences.autoImport ? "Import Existing File" : "Show Existing File") { model.useExisting() }.buttonStyle(Round(small: true)) }
        } else if let p = model.plan, model.single != nil, case let s = Words.plan(p, model.choice, model.single?.about, whole: model.range == nil), !s.isEmpty { Text(s).font(.system(size: 11.5)).foregroundStyle(Ink.muted).fixedSize(horizontal: false, vertical: true) }
        if !model.preferences.welcomed && !model.ready.isEmpty { Text("Download only media you own or have permission to use.").font(.system(size: 11.5)).foregroundStyle(Ink.muted) }
        if !model.jobs.isEmpty {
            Rectangle().fill(Ink.line).frame(height: 1)
            let list = VStack(spacing: 0) { ForEach(model.jobs.reversed()) { JobRow(model: model, job: $0) } }
            if model.jobs.count > 5 { ScrollView { list }.scrollIndicators(.never).frame(height: 250) } else { list }
        }
        if model.jobs.isEmpty, !model.waitingImport.isEmpty, model.media.isEmpty {
            HStack(spacing: 8) { Text("\(model.waitingImport.count) download\(model.waitingImport.count == 1 ? " is" : "s are") waiting to be imported.").font(.system(size: 11.5)).foregroundStyle(Ink.muted).frame(maxWidth: .infinity, alignment: .leading); Button("Import") { for e in model.waitingImport { model.bring(e) } }.buttonStyle(Round(small: true)) }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            header
            if model.page == "history" { HistoryPage(model: model) } else { main }
        }.padding(.horizontal, 14).padding(.top, 10).padding(.bottom, 14).frame(width: Self.width, alignment: .topLeading).fixedSize(horizontal: false, vertical: true)
            .background(GeometryReader { g in Color.clear.onAppear { resized(g.size.height) }.onChange(of: g.size.height) { _, h in resized(h) } })
            .frame(maxHeight: .infinity, alignment: .top).environment(\.colorScheme, .dark)
    }
}

final class DownloaderPanel: FloatingPanel {
    var command: (NSEvent) -> Bool = { _ in false }
    override var canBecomeKey: Bool { true }
    override func performKeyEquivalent(with event: NSEvent) -> Bool { command(event) || super.performKeyEquivalent(with: event) }
    override func cancelOperation(_ sender: Any?) { _ = command(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53)!) }
}

final class FirstMouse<V: View>: NSHostingView<V> { override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true } }

@MainActor final class Window: NSObject, NSWindowDelegate {
    let panel = DownloaderPanel(key: true), model: Model
    private let surface = Surface(radius: Look.radius)
    private var root: NSView?
    private var height: CGFloat = 130, top = NSPoint.zero, tick: CADisplayLink?, began: TimeInterval = 0
    private weak var link: NSTextField?
    private(set) var visible = false
    private(set) var samples: [Double] = []
    var present: (NSPanel) -> Void = { $0.makeKeyAndOrderFront(nil) }
    var openSettings: (String) -> Void = { _ in }
    var moved: (NSPoint) -> Void = { _ in }
    private var moving = false

    init(model: Model, emblem: NSImage) {
        self.model = model
        super.init()
        let host = NSView()
        host.wantsLayer = true
        panel.contentView = host
        surface.frame = host.bounds
        surface.autoresizingMask = [.width, .height]
        host.addSubview(surface)
        let view = FirstMouse(rootView: PanelRoot(model: model, emblem: emblem, paste: { [weak self] in self?.paste() }, settings: { [weak self] in self?.openSettings("general") }, about: { [weak self] in self?.openSettings("about") }, field: { [weak self] in self?.link = $0; self?.focus() }, resized: { [weak self] h in DispatchQueue.main.async { MainActor.assumeIsolated { self?.resize(h) } } }))
        view.sizingOptions = []
        view.frame = surface.content.bounds
        view.autoresizingMask = [.width, .height]
        surface.content.addSubview(view)
        root = view
        panel.delegate = self
        panel.isMovableByWindowBackground = true
        panel.setAccessibilityLabel("Orsted Downloader")
        panel.command = { [weak self] in self?.shortcut($0) ?? false }
    }

    func warm() {
        place()
        panel.alphaValue = 0
        panel.ignoresMouseEvents = true
        panel.orderFrontRegardless()
        panel.displayIfNeeded()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [self] in if !visible { panel.orderOut(nil) }; panel.ignoresMouseEvents = false }
    }

    var inner: [Double] { [panel.contentView, surface, surface.content, root].compactMap { $0.map { Double($0.frame.height) } } }

    private func fit() {
        guard let host = panel.contentView else { return }
        host.frame = NSRect(origin: .zero, size: panel.frame.size)
        surface.frame = host.bounds
        for v in surface.subviews { v.frame = surface.bounds }
        root?.frame = surface.content.bounds
    }

    func windowDidResize(_ n: Notification) { fit() }

    private var animated: Bool { model.preferences.animations && !Look.reduced }

    private func place() {
        let p = model.preferences, mouse = NSEvent.mouseLocation
        var screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens[0]
        if p.remember, let s = p.spot, let hit = NSScreen.screens.first(where: { $0.visibleFrame.insetBy(dx: -8, dy: -8).contains(NSPoint(x: s.x + 20, y: s.y - 20)) }) { screen = hit; top = NSPoint(x: s.x, y: s.y) } else { let f = screen.visibleFrame; top = NSPoint(x: (f.midX - PanelRoot.width / 2).rounded(), y: (f.maxY - f.height * 0.2).rounded()) }
        let f = screen.visibleFrame
        top.x = min(max(top.x, f.minX), f.maxX - PanelRoot.width)
        top.y = max(min(top.y, f.maxY), f.minY + height)
        frame(false)
    }

    private func frame(_ smooth: Bool) {
        moving = true
        let f = NSRect(x: top.x, y: top.y - height, width: PanelRoot.width, height: height)
        if smooth { NSAnimationContext.runAnimationGroup { c in c.duration = 0.13; c.timingFunction = .init(name: .easeOut); panel.animator().setFrame(f, display: true) } completionHandler: { [weak self] in MainActor.assumeIsolated { self?.moving = false; self?.fit(); self?.panel.invalidateShadow() } } } else {
            NSAnimationContext.runAnimationGroup { c in c.duration = 0; panel.animator().setFrame(f, display: false) }
            panel.setFrame(f, display: visible)
            fit()
            moving = false
            panel.invalidateShadow()
        }
    }

    private func resize(_ h: CGFloat) {
        let next = ceil(h)
        if abs(next - height) < 1 { return }
        height = next
        if let f = panel.screen?.visibleFrame, top.y - height < f.minY { top.y = min(f.maxY, f.minY + height) }
        frame(visible && animated)
    }

    func toggle(at: TimeInterval) { if visible { hide() } else { show(at: at) } }

    func show(at: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        if visible { panel.makeKey(); focus(); return }
        began = at
        visible = true
        model.page = "main"
        place()
        panel.ignoresMouseEvents = false
        panel.alphaValue = animated ? 0 : 1
        present(panel)
        focus()
        if animated { NSAnimationContext.runAnimationGroup { $0.duration = 0.1; panel.animator().alphaValue = 1 } }
        tick?.invalidate()
        tick = surface.displayLink(target: self, selector: #selector(shown))
        tick?.add(to: .main, forMode: .common)
    }

    @objc private func shown() { tick?.invalidate(); tick = nil; samples.append((ProcessInfo.processInfo.systemUptime - began) * 1000) }

    func hide() {
        guard visible else { return }
        visible = false
        panel.orderOut(nil)
        model.tidy()
    }

    func focus() { if visible, let l = link { panel.makeFirstResponder(l); l.currentEditor()?.selectAll(nil) } }

    func paste() { if let s = Clipboard.read() { model.accept(s) } else { model.hint = "The clipboard has no link." }; focus() }

    private func shortcut(_ e: NSEvent) -> Bool {
        let m = e.modifierFlags.intersection([.command, .option, .shift, .control]), c = e.charactersIgnoringModifiers?.lowercased() ?? ""
        if e.keyCode == 53 && m.isEmpty { if model.page == "history" { model.page = "main" } else { hide() }; return true }
        if m == .command {
            if c == "v" { let r = panel.firstResponder as? NSText; if r == nil || r === link?.currentEditor() { paste(); return true } }
            if c == "," { openSettings("general"); return true }
            if c == "w" { hide(); return true }
            if c == "y" { model.page = model.page == "history" ? "main" : "history"; return true }
        }
        return false
    }

    func windowDidMove(_ n: Notification) {
        guard visible, !moving, NSEvent.pressedMouseButtons & 1 == 1 else { return }
        top = NSPoint(x: panel.frame.minX, y: panel.frame.maxY)
        moved(top)
    }
}

enum Clipboard {
    static func read() -> String? { NSPasteboard.general.string(forType: .string).map { String($0.prefix(200_000)) } }

    static func peek(_ done: @escaping (String?) -> Void) {
        let b = NSPasteboard.general
        if #available(macOS 15.4, *) {
            if b.accessBehavior == .alwaysDeny { done(nil); return }
            if b.accessBehavior == .ask {
                Task { @MainActor in let found = try? await b.detectedPatterns(for: [\.probableWebURL]); done(found?.contains(\.probableWebURL) == true ? read() : nil) }
                return
            }
        }
        done(read())
    }
}
