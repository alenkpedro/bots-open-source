// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A new Bot being born, like Grok Bot's (Alex, 20/10: "juntando as peças"): in its colour, a ball
/// pops in and bursts into sparks, a single dot pulses while it thinks, two more slide out into the
/// typing "•●•", then the three gather and the mascot springs out of them, eyes open. Used where the
/// new Bot first shows up: its avatar in the list and its "Pensando bem" in the chat, during its first
/// turn. After `formedAt` it stays the mascot. Reduce Motion: the mascot, still.
public struct BotBirth: View {
    let seed: String
    let size: CGFloat
    /// Tests and screenshots: frozen at this many seconds in.
    var frozenAt: Double? = nil
    @State private var start = Date()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// When the mascot has formed (the chat's label turns from "Pensando bem" to "Digitando…").
    public static let formedAt = 3.7

    public init(seed: String, size: CGFloat = 28) { self.seed = seed; self.size = size }
    public func at(_ t: Double) -> BotBirth { var b = self; b.frozenAt = t; return b }

    public var body: some View {
        Group {
            if reduceMotion { Mascot(seed: seed, size: size) }
            else if let frozenAt { frame(frozenAt) }
            else {
                TimelineView(.animation) { ctx in
                    let t = ctx.date.timeIntervalSince(start)
                    if t > Self.formedAt + 0.6 { Mascot(seed: seed, size: size, blinks: true) } else { frame(t) }
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private func frame(_ t: Double) -> some View {
        let color = BotHue.color(for: seed)
        let s = Double(size)
        // 0–0.25 s: the ball pops in. 0.25–0.55 s: it bursts (shrinks to a dot, sparks fly out).
        let grow = Self.ease(Self.clamp(t / 0.25))
        let burst = Self.ease(Self.clamp((t - 0.25) / 0.3))
        // 1.9–2.1 s: two dots slide out of the one. 3.3–3.7 s: the three gather into the mascot.
        let split = Self.ease(Self.clamp((t - 1.9) / 0.2))
        let gather = Self.ease(Self.clamp((t - 3.3) / 0.25))
        let born = Self.clamp((t - 3.45) / 0.25)
        let pulse = sin(t * 6)
        let ball: Double = t < 0.25 ? 0.8 * s * grow : (t < 0.55 ? 0.8 * s - (0.8 * s - 0.22 * s) * burst : 0.22 * s)
        return ZStack {
            // Sparks of the burst.
            if t > 0.25 && t < 0.85 {
                ForEach(0..<6, id: \.self) { i in
                    let a = Double(i) / 6 * 2 * .pi + 0.4
                    let r = s * (0.18 + 0.32 * burst)
                    Circle().fill(color).frame(width: s * 0.07, height: s * 0.07)
                        .offset(x: cos(a) * r, y: sin(a) * r)
                        .opacity(1 - Self.clamp((t - 0.45) / 0.4))
                }
            }
            // The two side dots of "•●•", waving like typing, then pulled back to the centre.
            if split > 0 && born < 1 {
                ForEach([-1.0, 1.0], id: \.self) { side in
                    let wave = (sin(t * 6 - (side < 0 ? 0 : 1.8)) + 1) / 2
                    Circle().fill(color).frame(width: s * 0.17, height: s * 0.17)
                        .opacity((0.5 + 0.5 * wave) * (1 - gather))
                        .offset(x: side * s * 0.3 * split * (1 - gather), y: -s * 0.08 * wave * (1 - gather))
                }
            }
            // The centre dot: pulses while it thinks, swells as the others come in.
            if born < 1 {
                let d = ball * (t >= 0.55 ? 1 + 0.12 * pulse * (1 - gather) : 1) + s * 0.55 * gather
                Circle().fill(color).frame(width: d, height: d).opacity(1 - born)
            }
            // The mascot springs out of the gathered ball, overshooting a little.
            if born > 0 {
                let pop = born < 1 ? 0.6 + 0.55 * Self.ease(born) : 1 + 0.15 * max(0, 1 - (t - 3.7) / 0.35) * sin((t - 3.7) * 18)
                Mascot(seed: seed, size: size, blinks: true)
                    .scaleEffect(min(1.15, pop), anchor: .bottom)
                    .opacity(Self.ease(born))
            }
        }
    }

    private static func clamp(_ x: Double) -> Double { min(1, max(0, x)) }
    private static func ease(_ x: Double) -> Double { 1 - pow(1 - x, 3) }
}
