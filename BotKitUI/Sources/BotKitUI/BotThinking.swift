// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// What a Bot is doing before its words arrive, drawn with the Bot itself: its mascot pops in,
/// blinks, squashes, and splits into three dots in its colour that ripple ("Pensando"). A Bot
/// that was just created ("Chegando") folds its dots into one spark with two others orbiting it.
/// What a working mascot holds, by the kind of step it's on (easyui's thinking orb, as our mascots):
/// a magnifier while it searches, a page while it reads, a pencil while it writes…
public enum MascotProp: String, Sendable {
    case search, read, write, code, computer, terminal, app, message, picture
    var symbol: String {
        switch self {
        case .search: "magnifyingglass"
        case .read: "doc.text"
        case .write: "pencil"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .computer: "cursorarrow"
        case .terminal: "terminal"
        case .app: "square.grid.2x2"
        case .message: "bubble.left"
        case .picture: "paintbrush.pointed"
        }
    }
}

public struct BotThinking: View {
    public enum Phase: Equatable { case queued, thinking, arriving, typing }

    let seed: String
    let phase: Phase
    /// The Bot's name, for "Kirk está trabalhando" (like the original); nil says just "Trabalhando".
    var name: String?
    /// What it's doing right now, from its last step ("clicando por aí", "rodando comandos").
    var doing: String? = nil
    /// What it holds while it works (the kind of step it's on); nil: just the mascot.
    var prop: MascotProp? = nil
    var since: Date?
    var onStop: (() -> Void)?
    /// Tests: draw the animation frozen at this many seconds in.
    var frozenAt: Double? = nil
    @State private var start = Date()
    /// Past its entrance (popping in, melting into dots): from then on only what really moves is redrawn. A clock
    /// at full speed for the whole work cost a quarter of the CPU, since each frame redraws the window (Alex, 22/10).
    @State private var settled = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Its eyes sweep while it searches or reads; otherwise, settled, it's still.
    private var glancing: Bool { phase == .thinking && (prop == .search || prop == .read) }

    /// In a group, the others working at the same time: their mascots stack behind the first one's,
    /// and the label names them all ("Davi e Júlia estão trabalhando"), like the original.
    var crew: [(seed: String, name: String)] = []

    public init(seed: String, phase: Phase, name: String? = nil, doing: String? = nil, prop: MascotProp? = nil, since: Date? = nil, onStop: (() -> Void)? = nil) {
        self.doing = doing; self.prop = prop
        self.seed = seed; self.phase = phase; self.name = name; self.since = since; self.onStop = onStop
    }

    /// Several Bots at once (a group): the first leads, the rest stack behind it.
    public init(crew: [(seed: String, name: String)], phase: Phase, since: Date? = nil, onStop: (() -> Void)? = nil) {
        self.init(seed: crew.first?.seed ?? "", phase: phase, name: crew.first?.name, since: since, onStop: onStop)
        self.crew = Array(crew.dropFirst())
    }

    /// "Davi", "Davi e Júlia", "Davi, Júlia e Nara", "Davi, Júlia e mais 2".
    public static func names(_ all: [String]) -> String {
        if all.count > 3 { return all.prefix(2).joined(separator: ", ") + " e mais \(all.count - 2)" }
        if all.count < 2 { return all.first ?? "" }
        return all.dropLast().joined(separator: ", ") + " e " + all.last!
    }

    private var label: String {
        switch phase {
        case .queued: "Na fila"
        case .thinking where !crew.isEmpty: Self.names([name ?? "Bot"] + crew.map(\.name)) + " estão trabalhando"
        // The narrator's line stands alone, the mascot beside it says whose ("Preenchendo o cadastro do Instagram", like
        // Grok Bot's, Alex 01/11); a step reads on from the name ("Lino lendo club.html").
        case .thinking where doing?.first?.isUppercase == true: doing!
        case .thinking where doing != nil: name.map { "\($0) \(doing!)" } ?? doing!.prefix(1).uppercased() + doing!.dropFirst()
        case .thinking: name.map { "\($0) está trabalhando" } ?? "Trabalhando"
        case .arriving: "Pensando bem"
        case .typing: "Digitando…"
        }
    }

    public var body: some View {
        HStack(spacing: Space.md) {
            ZStack(alignment: .leading) {
                // The others, behind and to the right, each ringed by the page so the stack reads.
                ForEach(Array(crew.prefix(2).enumerated()).reversed(), id: \.offset) { i, m in
                    Mascot(seed: m.seed, size: 24, blinks: true, busy: phase == .thinking)
                        .background(Circle().fill(Color.bg).padding(-2))
                        .offset(x: CGFloat(i + 1) * 21, y: 1)
                }
                figure.frame(width: 30, height: 26)
                    .overlay(alignment: .bottomTrailing) { if phase == .thinking, let prop { held(prop) } }
            }
            .frame(width: 30 + CGFloat(min(crew.count, 2)) * 21, alignment: .leading)
            // Being born: "Pensando bem" while the dots go, "Digitando…" once the mascot has formed.
            TimelineView(.periodic(from: .timelineAnchor, by: phase == .arriving ? 0.25 : 30)) { ctx in
                let formed = phase == .arriving && ctx.date.timeIntervalSince(start) > BotBirth.formedAt
                Text(formed ? "Digitando…" : label + (since.map { TypingIndicator.elapsed($0, ctx.date) } ?? ""))
                    .textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textSubtle)
                    .shimmer(active: !reduceMotion && (phase == .thinking || phase == .arriving))
                    .contentTransition(.opacity)
                    .animation(.easeOut(duration: 0.25), value: label)
            }
            if let onStop {
                Button("Parar", action: onStop)
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    .accessibilityHint("Interrompe o que o Bot está fazendo")
            }
        }
        .transition(.opacity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .task(id: phase) {
            settled = false
            try? await Task.sleep(for: .milliseconds(700))
            settled = true
        }
    }

    /// The thing in its hand, at the mascot's lower corner, bobbing a little as it works.
    private func held(_ prop: MascotProp) -> some View {
        TimelineView(.animation(minimumInterval: 1 / 8, paused: reduceMotion || frozenAt != nil)) { ctx in
            let t = frozenAt ?? ctx.date.timeIntervalSince(start)
            Image(systemName: prop.symbol)
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(Color.text)
                .frame(width: 17, height: 17)
                .background(Circle().fill(Color.surface2))
                .overlay(Circle().stroke(Color.bg, lineWidth: 2))
                .offset(x: 7, y: 4 + (reduceMotion ? 0 : sin(t * 3.2) * 1.5))
                .rotationEffect(.degrees(reduceMotion ? 0 : sin(t * 1.6) * 6))
        }
        .transition(.scale.combined(with: .opacity))
        .id(prop)
        .accessibilityHidden(true)
    }

    @ViewBuilder private var figure: some View {
        let color = BotHue.color(for: seed)
        if phase == .arriving {
            // Its first turn: born out of a ball and three dots, like in the list (BotBirth).
            (frozenAt.map { BotBirth(seed: seed, size: 28).at($0) } ?? BotBirth(seed: seed, size: 28)).frame(width: 30, height: 26)
        } else if reduceMotion {
            HStack(spacing: 4) { ForEach(0..<3, id: \.self) { _ in Circle().fill(color.opacity(0.8)).frame(width: 6, height: 6) } }
        } else if settled && frozenAt == nil && phase == .typing {
            // The dots, formed: their pulse played by the system (LayerAnimations.swift).
            PulsingDots(color: color).frame(width: 30, height: 26)
        } else {
            // Its entrance at full speed; then a slow clock while its eyes sweep, and none while it's still.
            TimelineView(.animation(minimumInterval: settled ? 1 / 8 : 1 / 30, paused: settled && !glancing && frozenAt == nil)) { ctx in
                let t = frozenAt ?? ctx.date.timeIntervalSince(start)
                // The mascot stays, like the original's "Bro está trabalhando": it pops in, then
                // bobs and leans while it works (blinking on its own), slower when it's only queued.
                if phase == .typing {
                    // Like the original's: the mascot rounds into a ball (0–0.18 s), the ball shrinks to
                    // a dot (to 0.35 s) and two smaller dots slide out of it (0.2–0.42 s): "•●•".
                    let melt = Self.ease(min(1, t / 0.18))
                    let shrink = Self.ease(min(1, max(0, (t - 0.1) / 0.25)))
                    let out = Self.ease(min(1, max(0, (t - 0.2) / 0.22)))
                    let pulse = t < 0.45 ? 0 : sin((t - 0.45) * 5)
                    ZStack {
                        if melt < 1 {
                            Mascot(seed: seed, size: 28).scaleEffect(1 - 0.2 * melt).opacity(1 - melt)
                        }
                        ForEach([-1.0, 1.0], id: \.self) { side in
                            Circle().fill(color).frame(width: 6, height: 6)
                                .offset(x: side * 9 * out)
                                .opacity(out * (0.65 + 0.35 * (side < 0 ? max(0, pulse) : max(0, -pulse))))
                        }
                        Circle().fill(color)
                            .frame(width: 24 - 13 * shrink, height: 24 - 13 * shrink)
                            .scaleEffect(1 + 0.08 * pulse)
                            .opacity(melt)
                    }
                    .frame(width: 30, height: 26)
                } else {
                // Like the original's: the mascot stays still and looks around (its eyes glance
                // side to side, it blinks), popping in once.
                let pop = Self.ease(min(1, t / 0.35))
                // 28 pt, like the original's (27 pt): big enough that the eyes read.
                expressive(Mascot(seed: seed, size: 28, blinks: true, busy: phase != .queued), t: t)
                    .scaleEffect(0.4 + 0.6 * pop, anchor: .bottom)
                    .opacity(pop)
                    .frame(width: 30, height: 26)
                }
            }
        }
    }

    /// Its face goes with what it's doing (Alex, 22/10): the eyes sweep side to side while it searches, look
    /// down to read or run commands, at the screen on its computer, up while it writes to someone, and shut
    /// while it writes or codes, concentrating. Without a kind of step, its usual glances.
    private func expressive(_ m: Mascot, t: Double) -> Mascot {
        guard phase == .thinking, let prop else { return m }
        let still = reduceMotion || frozenAt != nil
        switch prop {
        case .search: return m.looking(CGSize(width: still ? 0.8 : sin(t * 1.4) * 0.9, height: 0.1))
        case .read: return m.looking(CGSize(width: still ? 0 : sin(t * 0.9) * 0.35, height: 0.8))
        case .terminal, .app: return m.looking(CGSize(width: 0.2, height: 0.7))
        case .computer, .picture: return m.looking(CGSize(width: 0.75, height: 0.5))
        case .message: return m.looking(CGSize(width: -0.5, height: -0.6))
        case .write, .code: return m.asleep()
        }
    }

    private func dots(t: Double, split: Double, color: Color) -> some View {
        let fold = phase == .arriving ? Self.ease(min(1, max(0, (t - 1.6) / 0.4))) : 0
        return ZStack {
            ForEach(0..<3, id: \.self) { i in
                let side = Double(i - 1)
                let wave = (sin((t - 1.15) * 6 - Double(i) * 0.9) + 1) / 2
                let big = i == 1 ? 1.25 : 1.0
                // Spread out from the centre, ripple; when arriving, orbit a smaller centre spark.
                let spread = 11 * split * (1 - fold)
                let angle = t * 4 + Double(i) * 2 * .pi / 3
                let orbit = fold * (i == 1 ? 0 : 7)
                let x = side * spread + (i == 1 ? 0 : cos(angle) * orbit)
                let y = -3.5 * wave * (1 - fold) + (i == 1 ? 0 : sin(angle) * orbit * 0.6)
                let size = (i == 1 && fold > 0 ? 7 : (fold > 0 ? 3.5 : 6 * big)) * (0.4 + 0.6 * split)
                Circle().fill(color)
                    .frame(width: size, height: size)
                    .opacity(fold > 0 && i != 1 ? 0.75 : 0.45 + 0.55 * wave)
                    .offset(x: x, y: y)
            }
        }
    }

    private static func ease(_ x: Double) -> Double { 1 - pow(1 - x, 3) }
}

/// A message that just arrived fades in (like the original: opening a conversation shows it at once,
/// only what arrives or finishes loading fades). `order` 0 is the newest.
public struct Entrance: ViewModifier {
    let order: Int
    let active: Bool
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public func body(content: Content) -> some View {
        let on = active && !reduceMotion
        content
            // Decided once, when the row appears. `active` can turn true later for a row already on
            // screen (a redraw a second after opening, while the message is under 4 s old); that
            // used to hide it for good, waiting for a fade that never came, until you reopened the chat.
            .opacity(shown || !on ? 1 : 0)
            .onAppear {
                guard !shown else { return }
                if on { withAnimation(.easeOut(duration: Motion.base)) { shown = true } } else { shown = true }
            }
    }
}

public extension View {
    /// See Entrance. `active` only for rows that should animate now (just opened, or just arrived).
    func entrance(order: Int, active: Bool) -> some View { modifier(Entrance(order: order, active: active)) }
}

/// A conversation you open fades in and slides up as one piece (every message together, like the
/// original), instead of rows popping in one by one.
public struct OpenTransition: ViewModifier {
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    public func body(content: Content) -> some View {
        content
            .opacity(shown || reduceMotion ? 1 : 0)
            .offset(y: shown || reduceMotion ? 0 : 16)
            .onAppear { withAnimation(.spring(response: 0.45, dampingFraction: 0.9)) { shown = true } }
    }
}

public extension View {
    func openTransition() -> some View { modifier(OpenTransition()) }
}

public extension View {
    /// A light that sweeps across the text, left to right, while the Bot works (like the original's, and the
    /// site's "Trabalhando…" in the list, every 2.4 s there). Reduce Motion keeps the text still.
    func shimmer(active: Bool, period: Double = 1.6) -> some View { modifier(Shimmer(active: active, period: period)) }
}

private struct Shimmer: ViewModifier {
    let active: Bool
    var period: Double = 1.6
    @Environment(\.accessibilityReduceMotion) private var reduce
    // A gradient layer the system slides on its own (LayerAnimations.swift), cut to the text's shape. As a
    // SwiftUI animation, one working Bot's line in the list cost a quarter of the CPU (Alex, 22/10).
    func body(content: Content) -> some View {
        if active && !reduce {
            content.overlay { SweepingLight(period: period).mask(content).allowsHitTesting(false) }
        } else { content }
    }
}
