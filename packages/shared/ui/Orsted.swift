import AppKit
import SwiftUI

@propertyWrapper struct Local<Value>: DynamicProperty {
    private var state: State<Value>
    init(wrappedValue: Value) { state = State(initialValue: wrappedValue) }
    var wrappedValue: Value { get { state.wrappedValue } nonmutating set { state.wrappedValue = newValue } }
    var projectedValue: Binding<Value> { state.projectedValue }
}

enum Theme {
    static let background = Color(red: 0x14 / 255, green: 0x14 / 255, blue: 0x14 / 255)
    static let raised = Color(red: 0x26 / 255, green: 0x26 / 255, blue: 0x26 / 255)
    static let hover = Color(red: 0x33 / 255, green: 0x33 / 255, blue: 0x33 / 255)
    static let line = Color(red: 0x30 / 255, green: 0x30 / 255, blue: 0x30 / 255)
    static let strong = Color(red: 0x47 / 255, green: 0x47 / 255, blue: 0x47 / 255)
    static let text = Color(red: 0xF4 / 255, green: 0xF4 / 255, blue: 0xF4 / 255)
    static let muted = Color(red: 0xA6 / 255, green: 0xA6 / 255, blue: 0xA6 / 255)
    static let warn = Color(red: 0xE3 / 255, green: 0xB3 / 255, blue: 0x41 / 255)
    static let bad = Color(red: 0xF0 / 255, green: 0x70 / 255, blue: 0x70 / 255)
    static let ok = Color(red: 0x6F / 255, green: 0xCF / 255, blue: 0x97 / 255)
}

struct OrstedButton: ButtonStyle {
    var primary = false
    @Environment(\.isEnabled) var enabled
    @Environment(\.isFocused) var focused
    @Local var over = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, weight: primary ? .semibold : .medium))
            .foregroundStyle(primary ? Theme.background : Theme.text)
            .padding(.horizontal, 12).frame(height: 27)
            .background(RoundedRectangle(cornerRadius: 5).fill(primary ? (over ? .white : Theme.text) : (over || configuration.isPressed ? Theme.hover : Theme.raised)))
            .overlay(RoundedRectangle(cornerRadius: 5).stroke(primary ? .clear : Theme.strong, lineWidth: 1))
            .overlay(RoundedRectangle(cornerRadius: 7).stroke(Theme.text, lineWidth: focused ? 2 : 0).padding(-3))
            .opacity(enabled ? 1 : 0.4)
            .onHover { over = $0 && enabled }
    }
}

struct IconButton: View {
    let symbol, label: String
    let action: () -> Void
    @Local var over = false
    @FocusState var focused: Bool
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(over ? Theme.text : Theme.muted).frame(width: 27, height: 27)
                .background(RoundedRectangle(cornerRadius: 5).fill(over ? Theme.raised : .clear))
                .overlay(RoundedRectangle(cornerRadius: 5).stroke(Theme.text, lineWidth: focused ? 2 : 0))
                .contentShape(Rectangle())
        }.buttonStyle(.plain).focused($focused).onHover { over = $0 }.help(label).accessibilityLabel(label)
    }
}

struct Sheet<Content: View>: View {
    let title: String
    let close: () -> Void
    @ViewBuilder let content: Content
    var body: some View {
        VStack(spacing: 0) {
            HStack { Text(title).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.text); Spacer(); IconButton(symbol: "xmark", label: "Close", action: close).keyboardShortcut(.cancelAction) }.padding(.leading, 16).padding(.trailing, 8).frame(height: 38)
            Rectangle().fill(Theme.line).frame(height: 1)
            content
        }.background(Theme.background).overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.strong, lineWidth: 1))
    }
}

enum Website {
    static let address = Bundle.main.object(forInfoDictionaryKey: "OrstedWebsite") as? String ?? "https://orsted.tools"
    static var name: String { address.replacingOccurrences(of: "https://", with: "") }
}

struct AboutOrsted: View {
    let tool, version: String
    let logo: NSImage
    var width: CGFloat = 300
    let notices: () -> Void
    func link(_ title: String, _ url: String) -> some View { Button { NSWorkspace.shared.open(URL(string: url)!) } label: { Text(title).underline().foregroundStyle(Theme.text) }.buttonStyle(.plain).help(url).onHover { $0 ? NSCursor.pointingHand.push() : NSCursor.pop() } }
    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            Image(nsImage: logo).resizable().interpolation(.high).scaledToFit().frame(width: width).accessibilityLabel("Orsted")
            (Text(tool).fontWeight(.semibold).foregroundStyle(Theme.text) + Text("  \(version)").foregroundStyle(Theme.muted)).textSelection(.enabled)
            Text("Orsted is an independent collection of free tools built to make video editing faster and simpler.").fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 2) { Text("Created by Leonardo Portella"); link("@leooeditas", "https://x.com/leooeditas") }
            link(Website.name, Website.address)
            Button("Third-party notices", action: notices).buttonStyle(OrstedButton()).padding(.top, 4)
            Text("Adobe and Premiere Pro are trademarks of Adobe. Orsted is not affiliated with or endorsed by Adobe.").font(.system(size: 11)).fixedSize(horizontal: false, vertical: true)
        }.font(.system(size: 12)).foregroundStyle(Theme.muted)
    }
}
