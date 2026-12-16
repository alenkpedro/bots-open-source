// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// The Bot asleep, like Grok Bot's idle screen: its own shape and colour with the eyes shut, breathing
/// slowly, and small z's that rise and fade. Shown where its screen would be while it isn't working.
/// Reduce Motion: the same Bot, still, with the z's standing.
/// `awake`: it wakes up (a click on the card): the eyes open, the z's go and it hops once, before its
/// screen takes the place (Alex, 20/10: "vai ter animação deles?").
public struct SleepingMascot: View {
    let seed: String
    let size: CGFloat
    var awake = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hop = false

    /// Screenshots: one fixed moment of the animation, in seconds.
    var moment: Double? = nil
    public init(seed: String, size: CGFloat = 96, awake: Bool = false) { self.seed = seed; self.size = size; self.awake = awake }
    public func at(_ t: Double) -> SleepingMascot { var m = self; m.moment = t; return m }

    public var body: some View {
        Group {
            if let moment { frame(moment) } else if reduceMotion { frame(0) } else {
                TimelineView(.animation(minimumInterval: 1 / 30)) { ctx in frame(ctx.date.timeIntervalSinceReferenceDate) }
            }
        }
        .onChange(of: awake) { _, now in
            guard now, !reduceMotion else { return }
            withAnimation(Motion.hop) { hop = true }
            Task { try? await Task.sleep(for: .milliseconds(220)); withAnimation(Motion.land) { hop = false } }
        }
    }

    /// One moment `t` (seconds): a breath every 4 s, a new z every 1.4 s, each living 4.2 s.
    /// The view is wider and taller than the Bot (1.5 × 1.4): the z's rise inside it, never over
    /// what's around (Alex, 20/10: in the narrow profile panel they went out of the card).
    private func frame(_ t: Double) -> some View {
        let breath = awake ? 0 : (sin(t * .pi / 2) + 1) / 2          // 0…1; awake, it stops breathing slow
        return ZStack(alignment: .bottom) {
            Mascot(seed: seed, size: size, blinks: awake).asleep(!awake)
                .offset(y: hop ? -size * 0.16 : 0)
                .scaleEffect(x: hop ? 0.94 : 1, y: hop ? 1.06 : 1, anchor: .bottom)
                // Breathing in: a little taller and narrower, from the ground up, the head nodding with it.
                .scaleEffect(x: 1 - 0.02 * breath, y: 1 + 0.035 * breath, anchor: .bottom)
                .rotationEffect(.degrees(-4 + 1.5 * breath), anchor: .bottom)
            ForEach(0..<3) { i in z(i, t) }.opacity(awake ? 0 : 1).animation(.easeOut(duration: Motion.base), value: awake)
        }
        .frame(width: size * 1.5, height: size * 1.4)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// The i-th z, placed in this view (the Bot sits a quarter of its size in, and 0.4 of it down).
    private func z(_ i: Int, _ t: Double) -> some View {
        let z = Snore.z(i, t, size: size, still: reduceMotion)
        return Text("z")
            .font(.system(size: z.font, weight: .bold, design: .rounded))
            .foregroundStyle(Color.textMuted.opacity(z.fade))
            .position(x: size * 0.25 + z.x, y: size * 0.4 + z.y)
    }
}

/// The z's of a Bot asleep, the same everywhere (the rest screen, the lists): three, a new one every
/// 1.4 s, each living 4.2 s, from just off its top right corner, up and to the right, growing and
/// fading (Alex, 22/10: "a tela já tinha um Zzz, era só pegar de lá").
public enum Snore {
    /// The i-th z at moment `t`, in the Bot's own frame (0,0 its top left; it's `size` across).
    static func z(_ i: Int, _ t: Double, size: CGFloat, still: Bool) -> (x: CGFloat, y: CGFloat, font: CGFloat, fade: Double) {
        let life = 4.2
        let p: Double = still ? Double(i) / 3 + 0.15 : (t + Double(i) * 1.4).truncatingRemainder(dividingBy: life) / life   // 0…1
        let fade: Double = still ? 0.7 : min(1, p * 4) * (1 - p)                   // in fast, out slow
        let s = Double(size)
        let x: Double = s * (0.83 + 0.28 * p) + sin(p * .pi * 2) * s * 0.025
        let y: Double = s * (0.1 - 0.4 * p)
        return (CGFloat(x), CGFloat(y), CGFloat(max(7, s * (0.13 + 0.1 * p))), fade)
    }
}

/// A Bot dozing in a list, at its avatar's size: the rest screen's sleeper, eyes shut, breathing and
/// leaning a little to the side, with the same z's rising off its corner (Alex, 22/10).
public struct SleepyMascot: View {
    let seed: String
    let size: CGFloat
    var crowned = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    public init(seed: String, size: CGFloat, crowned: Bool = false) { self.seed = seed; self.size = size; self.crowned = crowned }

    // Core Animation layers (LayerAnimations.swift): the mascot drawn once, breathing and the z's played by the
    // system. In SwiftUI, every Bot asleep in the list made the whole window recompute each frame (Alex, 22/10).
    public var body: some View {
        SleeperLayers(seed: seed, size: size, crowned: crowned, still: reduceMotion)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
