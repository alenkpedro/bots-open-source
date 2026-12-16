// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// One glass pill just above the composer that speaks for every Bot working in this conversation (design pass of
// 12/11): their mascots, "Bento está trabalhando" or "Bento e mais 2 estão trabalhando", how long, and Parar. "Ver"
// joins it when the live message is off screen. It shows only after about 1,5 s of work, so a quick answer doesn't
// make it blink in and out.

public struct WorkPill: View {
    public struct Worker: Hashable, Sendable {
        public let seed: String
        public let name: String
        public init(seed: String, name: String) { self.seed = seed; self.name = name }
    }

    let workers: [Worker]
    let since: Date
    /// Every one of them is waiting its turn (nothing started yet).
    var queued = false
    /// How long the work must have gone on before the pill shows (0 in the gallery).
    var delay: TimeInterval = 1.5
    let onStop: () -> Void
    /// The live message is off screen: "Ver" scrolls to it.
    var onShow: (() -> Void)?
    /// The gallery: the clock held at this moment.
    var now: Date?
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(workers: [Worker], since: Date, queued: Bool = false, delay: TimeInterval = 1.5, now: Date? = nil,
                onShow: (() -> Void)? = nil, onStop: @escaping () -> Void) {
        self.workers = workers; self.since = since; self.queued = queued; self.delay = delay; self.now = now
        self.onShow = onShow; self.onStop = onStop
    }

    #if os(iOS)
    public static let height: CGFloat = 40
    static let face: CGFloat = 20
    #else
    public static let height: CGFloat = 32
    static let face: CGFloat = 16
    #endif
    /// The room the chat keeps under its last message while the pill floats there.
    public static let room: CGFloat = height + Space.sm * 2

    /// "Bento está trabalhando", "Bento e Nara estão trabalhando", "Bento e mais 2 estão trabalhando"; queued, "na fila".
    public static func phrase(_ names: [String], queued: Bool = false) -> String {
        let who: String
        switch names.count {
        case 0: who = "Bot"
        case 1: who = names[0]
        case 2: who = "\(names[0]) e \(names[1])"
        default: who = "\(names[0]) e mais \(names.count - 1)"
        }
        if queued { return names.count < 2 ? "\(who) está na fila" : "\(who) estão na fila" }
        return names.count < 2 ? "\(who) está trabalhando" : "\(who) estão trabalhando"
    }

    /// "40 s", "2 min", "1 h 5 min".
    public static func elapsed(_ seconds: Int) -> String {
        let s = max(0, seconds)
        if s < 60 { return "\(s) s" }
        if s < 3600 { return "\(s / 60) min" }
        return s % 3600 < 60 ? "\(s / 3600) h" : "\(s / 3600) h \(s % 3600 / 60) min"
    }

    public var body: some View {
        ZStack {
            if shown {
                pill.transition(.pop(scale: 0.92, anchor: .bottom, reduce: reduceMotion))
            }
        }
        .motion(Motion.snappy, value: shown)
        // Shows once the work has gone on for `delay`; reopening a chat where it already has, at once.
        .task(id: since) {
            let left = delay - (now ?? Date()).timeIntervalSince(since)
            if left > 0 { try? await Task.sleep(for: .seconds(left)) }
            guard !Task.isCancelled else { return }
            shown = true
        }
    }

    private var pill: some View {
        HStack(spacing: Space.sm) {
            faces
            Text(Self.phrase(workers.map(\.name), queued: queued))
                .textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                .lineLimit(1).truncationMode(.middle)
                .layoutPriority(-1)
            if !queued {
                TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
                    Text(Self.elapsed(Int((now ?? ctx.date).timeIntervalSince(since))))
                        .textStyle(.small).foregroundStyle(Color.textMuted).monospacedDigit().fixedSize()
                }
            }
            if let onShow {
                Button("Ver", action: onShow).buttonStyle(PillAction(prominent: false))
                    .accessibilityHint("Mostra a mensagem ao vivo")
            }
            Button(action: onStop) {
                Label("Parar", systemImage: "stop.fill").labelStyle(StopLabel())
            }
            .buttonStyle(PillAction(prominent: true))
            .accessibilityHint(workers.count < 2 ? "Interrompe o que o Bot está fazendo" : "Interrompe todos os Bots desta conversa")
        }
        .padding(.leading, Space.sm).padding(.trailing, (Self.height - PillAction.height) / 2)
        .scaledHeight(Self.height, like: .small)
        .glassSurface(Capsule())
        .overlay(Capsule().strokeBorder(Color.border, lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 10, y: 3)
        .frame(maxWidth: Layout.messageMaxWidth)
        .accessibilityElement(children: .contain)
    }

    /// Up to three mascots, overlapping, the first in front.
    private var faces: some View {
        HStack(spacing: -Self.face * 0.3) {
            ForEach(Array(workers.prefix(3).enumerated()), id: \.offset) { i, w in
                Mascot(seed: w.seed, size: Self.face, busy: !queued)
                    .zIndex(Double(3 - i))
            }
        }
        .accessibilityHidden(true)
    }
}

/// The glyph and the word, close together.
private struct StopLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: Space.xs) {
            configuration.icon.font(.system(size: 9, weight: .bold))
            configuration.title
        }
    }
}

/// The pill's own buttons: a smaller pill inside it, concentric (its radius is the pill's less the inset).
private struct PillAction: ButtonStyle {
    let prominent: Bool
    #if os(iOS)
    static let height: CGFloat = 32
    #else
    static let height: CGFloat = 24
    #endif
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .textStyle(.small).fontWeight(.semibold)
            .foregroundStyle(prominent ? Color.text : Color.textMuted)
            .padding(.horizontal, Space.sm + Space.xxs)
            .scaledHeight(Self.height, like: .small)
            .background(Capsule().fill(prominent ? Color.surfaceHover : Color.clear))
            .opacity(configuration.isPressed ? 0.7 : 1)
            .contentShape(Capsule())
            .touchReach(y: (44 - Self.height) / 2)
    }
}
