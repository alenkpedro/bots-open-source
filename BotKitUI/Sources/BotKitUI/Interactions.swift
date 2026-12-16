// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// Small interactions shared by the Mac and the iPhone (design: the previews page, after bencho.dev):
// the liquid switch, the field whose hint rises into a label, the check that draws itself, and the
// picture that comes out of noise while a Bot makes it.

// MARK: switch

/// The app's switch. On the Mac the knob stretches on the way and settles on the other side, like
/// a drop of liquid; on the iPhone it's the system's (iOS 26 already moves like that).
public struct BotsSwitchStyle: ToggleStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        #if os(macOS)
        LiquidSwitch(configuration: configuration)
        #else
        // Always the system's green, like the Mac's: under the app's blue tint (iPhone root) it turned blue (10/11).
        Toggle(configuration).toggleStyle(SwitchToggleStyle(tint: .green))
        #endif
    }
}

public extension ToggleStyle where Self == BotsSwitchStyle {
    static var bots: BotsSwitchStyle { BotsSwitchStyle() }
}

#if os(macOS)
private struct LiquidSwitch: View {
    let configuration: ToggleStyleConfiguration
    @Environment(\.controlSize) private var controlSize
    @Environment(\.isEnabled) private var enabled
    /// .labelsHidden(): the row already says what it is (it showed "Logo da IA" twice).
    @Environment(\.labelsVisibility) private var labels
    @State private var stretch = false

    var body: some View {
        let small = controlSize == .small || controlSize == .mini
        let w: CGFloat = small ? 32 : 40, h: CGFloat = small ? 18 : 22, k = h - 4
        let on = configuration.isOn
        HStack(spacing: Space.sm) {
            if labels != .hidden { configuration.label }
            ZStack(alignment: on ? .trailing : .leading) {
                Capsule().fill(on ? Color.success : Color.surfaceHover)
                    // Off, the track was 1.28:1 on the page: an edge shows where the switch is (10/11).
                    .overlay(Capsule().strokeBorder(Color.borderInput.opacity(on ? 0 : 0.5), lineWidth: 1))
                Capsule().fill(.white)
                    .frame(width: stretch ? k * 1.45 : k, height: k)
                    .shadow(color: .black.opacity(0.25), radius: 1.5, y: 1)
                    .padding(2)
            }
            .frame(width: w, height: h)
            .opacity(enabled ? 1 : 0.5)
            .contentShape(Capsule())
            .onTapGesture { flip() }
            .motion(.spring(response: 0.42, dampingFraction: 0.62), value: on)
            .animation(.easeOut(duration: 0.16), value: stretch)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(on ? "ligado" : "desligado")
        .accessibilityAction { flip() }
    }

    private func flip() {
        guard enabled else { return }
        stretch = true
        configuration.isOn.toggle()
        Task { try? await Task.sleep(for: .milliseconds(170)); stretch = false }
    }
}
#endif

// MARK: field with a rising label

/// A text field whose hint becomes its title once you type, so what it asks never disappears.
/// With `limit`, it counts the letters ("8/24") while you type.
public struct FloatingField: View {
    let label: String
    @Binding var text: String
    var limit: Int?
    var autofocus = false
    /// A password, token or secret: typed hidden.
    var secure = false
    /// A command, an address, a key: in the monospaced face.
    var mono = false
    var onSubmit: () -> Void
    @FocusState private var focused: Bool
    @Environment(\.accentColors) private var accent
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(_ label: String, text: Binding<String>, limit: Int? = nil, autofocus: Bool = false, secure: Bool = false, mono: Bool = false,
                onSubmit: @escaping () -> Void = {}) {
        self.label = label; _text = text; self.limit = limit; self.autofocus = autofocus; self.secure = secure; self.mono = mono; self.onSubmit = onSubmit
    }

    public var body: some View {
        let up = focused || !text.isEmpty
        // The words follow the phone's text size; the box and the label's places grow with them (never
        // shrink), so a large size doesn't push the label into what you type.
        let s = ScaledFont.scale(.subheadline, typeSize), k = max(1, s)
        ZStack(alignment: .topLeading) {
            Text(loc(label))
                .font(.system(size: (up ? 11 : 14) * s, weight: up ? .medium : .regular))
                .foregroundStyle(focused ? accent.ink : Color.textSubtle)
                .offset(y: (up ? 6 : 15) * k)
                .allowsHitTesting(false)
            Group {
                if secure { SecureField("", text: $text) } else { TextField("", text: $text) }
            }
                .textFieldStyle(.plain).font(.system(size: (mono ? 13 : 14) * s, design: mono ? .monospaced : .default))
                .autocorrectionDisabled(secure || mono)
                .focused($focused)
                .padding(.top, 20 * k)
                .onSubmit(onSubmit)
                .onChange(of: text) { if let limit, text.count > limit { text = String(text.prefix(limit)) } }
                .accessibilityLabel(label)
            if let limit, focused, !text.isEmpty {
                Text("\(text.count)/\(limit)").scaledFont(size: 11, relativeTo: .caption2).monospacedDigit().foregroundStyle(Color.textSubtle)
                    .frame(maxWidth: .infinity, alignment: .trailing).offset(y: 7 * k)
            }
        }
        .padding(.horizontal, Space.sm)
        .frame(height: 46 * k, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
        // The same edge as TextBox: the input border at rest, the focus ring while typing.
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(focused ? Color.focus : Color.borderInput, lineWidth: focused ? 2 : 1))
        .contentShape(Rectangle())
        .onTapGesture { focused = true }
        .onAppear { if autofocus { focused = true } }
        .motion(Motion.spring, value: up)
    }
}

// MARK: check that draws itself

/// A round check for a task: the tick draws itself in when done.
public struct AnimatedCheck: View {
    let done: Bool
    var doing = false
    var size: CGFloat = 18
    @Environment(\.accentColors) private var accent

    public init(done: Bool, doing: Bool = false, size: CGFloat = 18) { self.done = done; self.doing = doing; self.size = size }

    public var body: some View {
        ZStack {
            Circle().stroke(done ? Color.success : doing ? accent.fill : Color.textMuted, lineWidth: 1.6)
            Circle().fill(Color.success).scaleEffect(done ? 1 : 0.01).opacity(done ? 1 : 0)
            if doing && !done {
                Circle().trim(from: 0, to: 0.5).fill(accent.fill).rotationEffect(.degrees(90)).padding(3)
            }
            CheckMark().trim(from: 0, to: done ? 1 : 0)
                // onSuccess: white on the dark green of light mode, dark ink on the bright green of dark (1.74:1 was white).
                .stroke(Color.onSuccess, style: StrokeStyle(lineWidth: max(1.6, size * 0.11), lineCap: .round, lineJoin: .round))
                .padding(size * 0.27)
        }
        .frame(width: size, height: size)
        .motion(.spring(response: 0.3, dampingFraction: 0.65), value: done)
        .animation(.easeOut(duration: 0.28).delay(done ? 0.06 : 0), value: done)
    }
}

private struct CheckMark: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.midY + r.height * 0.05))
        p.addLine(to: CGPoint(x: r.minX + r.width * 0.38, y: r.maxY - r.height * 0.1))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY + r.height * 0.12))
        return p
    }
}

/// A line drawn through finished text, left to right.
public struct StrikeThrough: ViewModifier {
    let on: Bool
    public init(_ on: Bool) { self.on = on }
    public func body(content: Content) -> some View {
        content.overlay(alignment: .leading) {
            GeometryReader { g in
                Rectangle().fill(Color.textSubtle).frame(width: on ? g.size.width : 0, height: 1.2)
                    .position(x: (on ? g.size.width : 0) / 2, y: g.size.height / 2)
            }
            .allowsHitTesting(false)
        }
        .animation(.easeOut(duration: 0.3), value: on)
    }
}

// MARK: a picture being made

/// While a Bot makes a picture: grain that slowly settles, in the Bot's colour, with what it's doing
/// on a small tag. When the picture arrives, the real one takes its place in the chat.
public struct GeneratingImage: View {
    let tint: Color
    let label: String
    let since: Date
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(tint: Color, label: String = "Esboçando…", since: Date = .now) { self.tint = tint; self.label = label; self.since = since }

    public var body: some View {
        TimelineView(.animation(minimumInterval: reduceMotion ? 1 : 1.0 / 20, paused: false)) { ctx in
            let t = ctx.date.timeIntervalSince(since)
            // Settles over about a minute, but never all the way: it isn't finished yet.
            let calm = 1 - 0.65 * (1 - exp(-t / 25))
            Canvas { g, size in
                g.fill(Path(CGRect(origin: .zero, size: size)), with: .linearGradient(
                    Gradient(colors: [tint.opacity(0.55), tint.opacity(0.18), Color.black.opacity(0.35)]),
                    startPoint: .zero, endPoint: CGPoint(x: size.width, y: size.height)))
                var rng = SeededNoise(seed: UInt64(t * 20))
                let cell: CGFloat = 4
                for y in stride(from: 0, to: size.height, by: cell) {
                    for x in stride(from: 0, to: size.width, by: cell) {
                        let v = rng.next()
                        g.fill(Path(CGRect(x: x, y: y, width: cell, height: cell)), with: .color(.white.opacity(v * 0.22 * calm)))
                    }
                }
            }
        }
        .frame(width: 220, height: 220)
        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(alignment: .bottomLeading) {
            HStack(spacing: 6) {
                ProgressView().controlSize(.mini).tint(.white)
                Text(loc(label)).textStyle(.small).fontWeight(.medium).foregroundStyle(.white)
            }
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Capsule().fill(.black.opacity(0.45)))
            .padding(10)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }
}

/// Cheap repeatable noise for the grain.
private struct SeededNoise {
    var state: UInt64
    init(seed: UInt64) { state = seed &* 6364136223846793005 &+ 1442695040888963407 }
    mutating func next() -> Double {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return Double((state >> 33) & 0xFFFF) / 65535
    }
}

// MARK: motion

/// Springs by what they move (design review, 28/10: a dozen loose ones, some bouncing on a notice that appeared).
/// Showing or hiding something settles without bounce; a bounce only follows a gesture that had speed.
public extension Motion {
    /// Showing and hiding: critically damped.
    static let snappy = Animation.spring(response: 0.3, dampingFraction: 1)
    /// After a drag or a flick, where the speed carries on.
    static let bouncy = Animation.spring(response: 0.35, dampingFraction: 0.8)
    /// A mascot's hop (waking up, the loading face): up quick and springy, down with a little settle.
    static let hop = Animation.spring(response: 0.22, dampingFraction: 0.55)
    static let land = Animation.spring(response: 0.35, dampingFraction: 0.6)
    /// Rolling a list to a message or to its end: one curve for every scroll the app starts (there were five).
    static let scroll = Animation.easeOut(duration: 0.25)
    /// With Reduzir movimento on, a short fade in place of the movement.
    static func adaptive(_ animation: Animation, reduce: Bool) -> Animation { reduce ? .easeOut(duration: base) : animation }
}

public extension AnyTransition {
    /// Moves in from an edge, or only fades with Reduzir movimento.
    static func slide(from edge: Edge, reduce: Bool) -> AnyTransition {
        reduce ? .opacity : .move(edge: edge).combined(with: .opacity)
    }
    /// Grows in from `scale`, or only fades with Reduzir movimento.
    static func pop(scale: CGFloat, anchor: UnitPoint = .center, reduce: Bool) -> AnyTransition {
        reduce ? .opacity : .scale(scale: scale, anchor: anchor).combined(with: .opacity)
    }
}

public extension View {
    /// `.animation(_:value:)` for a spring or a loop: with Reduzir movimento it is a short ease instead
    /// (review, 09/11: each view had to remember to ask, and most didn't).
    func motion<V: Equatable>(_ animation: Animation?, value: V) -> some View {
        modifier(MotionOnChange(animation: animation, value: value))
    }

    /// At the root of the app: with Reduzir movimento, every `withAnimation` below (a spring, a bounce, a loop)
    /// becomes a short ease. `.animation(_:value:)` sets its own lower down, so those use `.motion`.
    func calmMotion() -> some View { modifier(CalmMotion()) }

    /// iPhone only: `extra` points of touch area around something small, without moving anything. The room
    /// is added and taken back, so only the finger sees it (review, 09/11: 22 to 36 pt buttons).
    @ViewBuilder func touchReach(x: CGFloat = 0, y: CGFloat = 0) -> some View {
        #if os(iOS)
        if x > 0 || y > 0 {
            padding(.horizontal, max(0, x)).padding(.vertical, max(0, y)).contentShape(Rectangle())
                .padding(.horizontal, -max(0, x)).padding(.vertical, -max(0, y))
        } else { self }
        #else
        self
        #endif
    }

    /// The same reach on every side.
    func touchReach(_ extra: CGFloat) -> some View { touchReach(x: extra, y: extra) }
}

private struct MotionOnChange<V: Equatable>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduce
    let animation: Animation?
    let value: V
    func body(content: Content) -> some View {
        content.animation(animation.map { Motion.adaptive($0, reduce: reduce) }, value: value)
    }
}

private struct CalmMotion: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduce
    func body(content: Content) -> some View {
        content.transaction { t in
            if reduce, t.animation != nil { t.animation = .easeOut(duration: Motion.base) }
        }
    }
}

/// A press you can see the moment it happens: a little smaller while held (icon buttons were `.plain`, with no
/// pressed state).
public struct PressableStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduce
    public init() {}
    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduce ? 0.94 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.easeOut(duration: Motion.fast), value: configuration.isPressed)
    }
}
