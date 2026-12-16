// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// "Bot no cursor" on the Bots' computer (Alex, 31/10): over a Bot's live screen, its mascot flies to each
// click or typing in the browser, with a short label ("Clicando em Enviar"), as the Mac's overlay does for
// Apps do Mac (BotMac/CursorBuddy.swift). botd sends where and what (botd/src/screen-pointer.ts): the phone
// on the screen's channel, the Mac in screen-activity.jsonl. Drawn here, over the picture, never on the
// computer's own screen (there it would be in the Bot's own screenshots).

/// One action on a Bot's screen: the point in the screen's own pixels (size), and a few words.
public struct ScreenPointer: Equatable, Sendable {
    public var botId: String
    public var point: CGPoint
    public var size: CGSize
    public var label: String
    /// When botd noted it (seconds since 1970): a new action with the same point and words still plays.
    public var time: Double
    public init(botId: String, point: CGPoint, size: CGSize = CGSize(width: 1280, height: 800), label: String, time: Double) {
        self.botId = botId; self.point = point; self.size = size; self.label = String(label.prefix(60)); self.time = time
    }

    /// The spot on a picture of the screen drawn `width × height` (0…width, 0…height, y down).
    public func spot(in drawn: CGSize) -> CGPoint {
        guard size.width > 0, size.height > 0 else { return .zero }
        return CGPoint(x: min(max(point.x / size.width, 0), 1) * drawn.width, y: min(max(point.y / size.height, 0), 1) * drawn.height)
    }

    /// One line of botd's screen-activity.jsonl (or the phone's "pointer" broadcast, the same fields).
    public static func from(_ o: [String: Any]) -> ScreenPointer? {
        func num(_ k: String) -> Double? { (o[k] as? NSNumber)?.doubleValue }
        guard let bot = o["bot_id"] as? String, !bot.isEmpty, let x = num("x"), let y = num("y") else { return nil }
        let time = num("time") ?? num("at").map { $0 / 1000 } ?? Date().timeIntervalSince1970
        return ScreenPointer(botId: bot, point: CGPoint(x: x, y: y), size: CGSize(width: num("w") ?? 1280, height: num("h") ?? 800),
                             label: o["label"] as? String ?? "", time: time)
    }
}

/// The Bot's mascot over its screen. Lay it exactly over the picture (same frame); it never takes a touch.
/// It hides 4 s after the last action, and shows nothing until the first one.
public struct ScreenBuddyLayer: View {
    let pointer: ScreenPointer?
    let seed: String
    /// Smaller over a small picture (the phone, a side panel), as on the Mac over a big one.
    var mascotSize: CGFloat

    public init(pointer: ScreenPointer?, seed: String, mascotSize: CGFloat = 30) {
        self.pointer = pointer; self.seed = seed; self.mascotSize = mascotSize
    }

    @State private var at: CGPoint?          // where the mascot is, in the picture's points
    @State private var target: CGPoint = .zero
    @State private var shown = ""
    @State private var labelVisible = false
    @State private var visible = false
    @State private var lift: CGFloat = 1
    @State private var pulse = 0
    @State private var typing: Task<Void, Never>?
    @State private var hiding: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                Color.clear
                if visible, let at {
                    if pulse > 0 { ScreenBuddyPulse(color: BotHue.color(for: seed)).id(pulse).offset(x: target.x - 14, y: target.y - 14) }
                    // Near the right edge the label goes on the mascot's left, so it never runs off the picture.
                    let flip = at.x > geo.size.width * 0.7
                    Mascot(seed: seed, size: mascotSize, blinks: true)
                        .looking(look(from: at, to: target))
                        .scaleEffect(lift)
                        .shadow(color: .black.opacity(0.3), radius: 3, y: 1)
                        .overlay(alignment: flip ? .leading : .trailing) {
                            if labelVisible && !shown.isEmpty {
                                Text(shown)
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .lineLimit(1)
                                    .padding(.horizontal, 7).padding(.vertical, 3)
                                    .background(AccentColors.bot(seed).bubble, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                                    .shadow(color: .black.opacity(0.2), radius: 3, y: 1)
                                    .fixedSize()
                                    // A zero-wide anchor at the mascot's edge: the label grows away from it.
                                    .frame(width: 0, alignment: flip ? .trailing : .leading)
                                    .offset(x: flip ? -4 : 4)
                                    .transition(.opacity)
                            }
                        }
                        .offset(x: at.x - mascotSize / 2, y: at.y - mascotSize / 2)
                    .transition(.opacity)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            // Shown only once there's a first action: that one plays too.
            .onAppear { if let pointer { show(pointer, in: geo.size) } }
            .onChange(of: pointer) { _, p in if let p { show(p, in: geo.size) } }
            .onChange(of: geo.size) { old, new in
                // The picture changed size (a window resized): the same spots, scaled.
                guard old.width > 0, old.height > 0 else { return }
                let k = CGSize(width: new.width / old.width, height: new.height / old.height)
                if let a = at { at = CGPoint(x: a.x * k.width, y: a.y * k.height) }
                target = CGPoint(x: target.x * k.width, y: target.y * k.height)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onDisappear { typing?.cancel(); hiding?.cancel() }
    }

    private func show(_ p: ScreenPointer, in drawn: CGSize) {
        let t = p.spot(in: drawn)
        // Beside the spot (right and below), not on it, so what it points at stays readable; inside the picture.
        let spot = CGPoint(x: min(t.x + mascotSize * 0.7, drawn.width - mascotSize / 2), y: min(t.y + mascotSize * 0.6, drawn.height - mascotSize / 2))
        target = t
        if !visible || at == nil { at = CGPoint(x: spot.x - 36, y: spot.y + 28) }   // coming back: from next to the spot
        withAnimation(.easeOut(duration: Motion.base)) { visible = true }
        if reduceMotion {
            at = spot; pulse += 1
        } else {
            let distance = hypot(spot.x - (at?.x ?? spot.x), spot.y - (at?.y ?? spot.y))
            let duration = min(max(distance / 700, 0.45), 1.1)
            withAnimation(.timingCurve(0.45, 0, 0.2, 1, duration: duration)) { at = spot }
            withAnimation(.easeOut(duration: duration / 2)) { lift = 1.25 }
            withAnimation(.easeIn(duration: duration / 2).delay(duration / 2)) { lift = 1 }
            Task { try? await Task.sleep(for: .seconds(duration)); pulse += 1 }
        }
        type(p.label)
        hiding?.cancel()
        hiding = Task {
            try? await Task.sleep(for: .seconds(4))
            if Task.isCancelled { return }
            withAnimation(.easeOut(duration: 0.5)) { visible = false; labelVisible = false }
        }
    }

    /// The label letter by letter (30–60 ms each), held 3 s, then it fades. Reduce Motion: all at once.
    private func type(_ text: String) {
        typing?.cancel()
        labelVisible = !text.isEmpty
        typing = Task {
            if reduceMotion { shown = text } else {
                shown = ""
                for ch in text {
                    try? await Task.sleep(for: .milliseconds(Int.random(in: 30...60)))
                    if Task.isCancelled { return }
                    shown.append(ch)
                }
            }
            try? await Task.sleep(for: .seconds(3))
            if Task.isCancelled { return }
            withAnimation(.easeOut(duration: 0.5)) { labelVisible = false }
        }
    }

    /// The eyes toward the spot (-1…1 each way; y down).
    private func look(from p: CGPoint, to t: CGPoint) -> CGSize {
        let dx = t.x - p.x, dy = t.y - p.y, d = max(hypot(dx, dy), 1)
        return CGSize(width: dx / d, height: dy / d)
    }
}

/// A ring at the spot on each action: 0.4× → 1.4×, fading out in 0.5 s.
private struct ScreenBuddyPulse: View {
    let color: Color
    @State private var grow = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        Circle()
            .stroke(color, lineWidth: 2.5)
            .frame(width: 28, height: 28)
            .scaleEffect(grow ? 1.4 : 0.4)
            .opacity(grow ? 0 : 0.9)
            .onAppear { withAnimation(.easeOut(duration: reduceMotion ? 0.3 : 0.5)) { grow = true } }
    }
}
