// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// What a Bot did in a turn, as one line that opens (design pass of 12/11): the kinds of thing it used stacked on the
// left, what it is doing now (with light running over it while it works), and "6 passos · 1 min" on the right. Open,
// one row of 36 per step. A single call is the line itself, never "1 passo". It is one card, never a card in a card:
// the live work and the finished work are the same line, so nothing jumps when the turn ends.

/// Under a Bot's answer (and while it works): its steps folded into one line; a click opens the list.
public struct StepsLine: View {
    let steps: [String]
    let seconds: Int
    let done: Bool
    /// Who did it ("Kirk"), for VoiceOver ("Kirk fez 4 passos").
    var who: String? = nil
    /// How long each step took, in ms (botd's stepDurations); empty from older agents.
    var ms: [Int] = []
    @State private var open = false
    /// A long run shows its latest rows; the earlier ones wait behind a row that shows them.
    @State private var everything = false

    /// `opened`: starts open (the gallery).
    public init(steps: [String], seconds: Int, done: Bool, who: String? = nil, ms: [Int] = [], opened: Bool = false) {
        self.steps = steps; self.seconds = seconds; self.done = done; self.who = who; self.ms = ms
        _open = State(initialValue: opened)
    }

    static func time(_ s: Int) -> String { s < 60 ? "\(s) s" : s % 60 == 0 ? "\(s / 60) min" : "\(s / 60) min \(s % 60) s" }
    static func short(_ ms: Int) -> String { ms < 1000 ? String(format: "%.1f s", Double(ms) / 1000).replacingOccurrences(of: ".", with: ",") : time(Int((Double(ms) / 1000).rounded())) }
    /// The rows shown before "Mostrar os anteriores".
    static let latest = 12

    /// One call is the line itself: it doesn't open.
    private var single: Bool { steps.count == 1 }
    /// "6 passos · 1 min"; one step: only its time.
    var trailing: String {
        if single {
            if done, let first = ms.first { return Self.short(first) }
            return done ? (seconds > 0 ? Self.time(seconds) : "") : "agora"
        }
        return "\(steps.count) passos" + (seconds > 0 ? " · \(Self.time(seconds))" : "")
    }
    private var spoken: String {
        let n = single ? (steps.first ?? "") : "\(steps.count) passos"
        return (who.map { "\($0) fez " } ?? "") + n + (seconds > 0 ? ", \(Self.time(seconds))" : "")
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if single {
                header.accessibilityElement(children: .ignore).accessibilityLabel(spoken)
            } else {
                Button { withAnimation(Motion.snappy) { open.toggle() } } label: { header }
                    .buttonStyle(.plain)
                    .accessibilityLabel(spoken)
                    .accessibilityHint(open ? "Esconde os passos" : "Mostra os passos")
            }
            if open && !single {
                let hidden = everything ? 0 : max(0, steps.count - Self.latest)
                if hidden > 0 {
                    Button { withAnimation(Motion.snappy) { everything = true } } label: {
                        Text("Mostrar os \(hidden) anteriores").textStyle(.small).foregroundStyle(Color.link)
                            .padding(.horizontal, Space.md).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                            .overlay(alignment: .top) { Rectangle().fill(Color.border).frame(height: 1) }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                ForEach(Array(steps.enumerated()).dropFirst(hidden), id: \.offset) { i, s in row(i, s) }
            }
        }
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
    }

    private var header: some View {
        HStack(spacing: Space.sm) {
            StepLogos(steps: steps)
            Group {
                if let now = steps.last {
                    if done { Text(now).textStyle(.small).foregroundStyle(single ? Color.text : Color.textMuted).lineLimit(1) }
                    else { ShimmerText(text: now, lines: 1) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .help(steps.last ?? "")
            Text(trailing).textStyle(.small).foregroundStyle(Color.textMuted).monospacedDigit().lineLimit(1).fixedSize()
            if !single {
                Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                    .rotationEffect(.degrees(open ? 180 : 0))
            }
        }
        .padding(.horizontal, Space.md)
        .frame(minHeight: 36)
        .contentShape(Rectangle())
    }

    /// One step: what kind it is, its name, its own time (or "agora" for the one it's on).
    private func row(_ i: Int, _ s: String) -> some View {
        let current = !done && i == steps.count - 1
        return HStack(spacing: Space.sm) {
            StepGlyph(step: s)
            Text(s).textStyle(.small).foregroundStyle(Color.text).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                .help(s)
            if current { ProgressView().controlSize(.mini) }
            else if i < ms.count { Text(Self.short(ms[i])).textStyle(.caption).foregroundStyle(Color.textMuted).monospacedDigit() }
        }
        .padding(.horizontal, Space.md)
        .frame(minHeight: 36)
        .overlay(alignment: .top) { Rectangle().fill(Color.border).frame(height: 1) }
        .accessibilityElement(children: .combine)
    }
}

/// What kind of step it is, read from botd's step name (cli-agent stepLabel): a connected app gets its initial, the
/// rest a symbol. The key groups the same kind (two files read are one "read").
public enum StepKind {
    public static func of(_ step: String) -> (key: String, symbol: String?, letter: String?) {
        let s = step.lowercased()
        if s.hasPrefix("leu") || s.hasPrefix("procurou") { return ("read", "doc.text", nil) }
        if s.hasPrefix("criou") || s.hasPrefix("editou") { return ("write", "pencil", nil) }
        if s.hasPrefix("rodou") { return ("run", "terminal", nil) }
        if s.hasPrefix("buscou na web") || s.contains("x search") { return ("search", "magnifyingglass", nil) }
        if s.hasPrefix("clicou") || s.hasPrefix("preencheu") || s.hasPrefix("mostrou a tela") { return ("screen", "cursorarrow", nil) }
        if s.contains("navegador") || s.hasPrefix("abriu") { return ("web", "globe", nil) }
        if s.hasPrefix("chamou") || s.hasPrefix("escreveu") { return ("message", "bubble.left", nil) }
        if s.hasPrefix("pediu para você") || s.hasPrefix("fez uma pergunta") { return ("ask", "hand.raised", nil) }
        // A connected app ("notion: search pages", "Google: ler e-mails"): its initial, like a tiny logo.
        if let colon = step.firstIndex(of: ":"), step[..<colon].count < 24 {
            let app = step[..<colon].trimmingCharacters(in: .whitespaces)
            if let first = app.first { return ("app:" + app.lowercased(), nil, String(first).uppercased()) }
        }
        return ("other", "circle.dotted", nil)
    }
}

/// One step's kind in a small tile.
struct StepGlyph: View {
    let step: String
    var size: CGFloat = 20
    var body: some View {
        let kind = StepKind.of(step)
        ZStack {
            RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2)
            if let letter = kind.letter {
                Text(letter).scaledFont(size: TypeToken.caption.size, weight: .bold, relativeTo: .caption).foregroundStyle(Color.text)
            } else if let symbol = kind.symbol {
                Image(systemName: symbol).font(.system(size: size * 0.5, weight: .semibold)).foregroundStyle(Color.textMuted)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// The kinds a turn used, stacked and overlapping (the latest in front), up to three.
struct StepLogos: View {
    let steps: [String]
    var size: CGFloat = 20
    var body: some View {
        var seen = Set<String>(), picked: [String] = []
        for s in steps.reversed() where picked.count < 3 {
            if seen.insert(StepKind.of(s).key).inserted { picked.append(s) }
        }
        return HStack(spacing: -Space.xs) {
            ForEach(Array(picked.reversed().enumerated()), id: \.offset) { i, s in
                StepGlyph(step: s, size: size)
                    // A ring in the page's colour cuts each tile out of the one behind it.
                    .background(RoundedRectangle(cornerRadius: Radius.sm + 2, style: .continuous).fill(Color.bg).padding(-2))
                    .zIndex(Double(i))
            }
        }
        .accessibilityHidden(true)
    }
}

/// A line with light running over it, left to right, every couple of seconds: the step a Bot is on. Reduce Motion:
/// plain text.
struct ShimmerText: View {
    let text: String
    var lines = 2
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var sweep = false
    var body: some View {
        let line = Text(text).textStyle(.small).foregroundStyle(Color.text).lineLimit(lines)
        if reduceMotion {
            line
        } else {
            line.overlay {
                GeometryReader { g in
                    LinearGradient(colors: [.clear, Color.white.opacity(0.55), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: max(60, g.size.width * 0.35))
                        .offset(x: sweep ? g.size.width : -max(60, g.size.width * 0.35))
                }
                .mask(line)
                .allowsHitTesting(false)
            }
            .onAppear { withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: false).delay(0.3)) { sweep = true } }
        }
    }
}

/// While a Bot works: the same line as the finished steps, live, with the time running. Parar is in the work pill
/// above the composer and in the composer itself, so the card carries no buttons (it used to be a second card with
/// its own Parar and footer).
public struct WorkingCard: View {
    let seed: String
    let steps: [String]
    var since: Date?
    public init(seed: String, steps: [String], since: Date? = nil) {
        self.seed = seed; self.steps = steps; self.since = since
    }
    public var body: some View {
        TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
            StepsLine(steps: steps.isEmpty ? ["Começando"] : steps,
                      seconds: since.map { max(0, Int(ctx.date.timeIntervalSince($0))) } ?? 0, done: false)
        }
    }
}
