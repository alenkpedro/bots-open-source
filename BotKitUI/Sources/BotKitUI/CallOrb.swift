// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The call's sphere: a few soft blobs of the Bot's colour drifting inside a glass ball. It
// breathes with whoever is talking (level 0…1) and swirls faster while the Bot speaks.
// Drawn with Canvas on a TimelineView, so it costs one layer, not dozens of views.

public struct CallOrb: View {
    let hue: Color
    let level: Double
    let speaking: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(hue: Color, level: Double, speaking: Bool) {
        self.hue = hue; self.level = level; self.speaking = speaking
    }

    /// Each blob: orbit radius, speed, phase, size, and how much colour it takes.
    private static let blobs: [(orbit: Double, speed: Double, phase: Double, size: Double, tint: Double)] = [
        (0.22, 0.35, 0.0, 0.62, 1.0),
        (0.28, -0.27, 2.1, 0.52, 0.75),
        (0.18, 0.46, 4.2, 0.46, 0.55),
        (0.30, -0.18, 1.1, 0.40, 0.9),
    ]

    public var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate * (speaking ? 1.6 : 1)
            Canvas { g, size in
                let side = min(size.width, size.height)
                let center = CGPoint(x: size.width / 2, y: size.height / 2)
                let r = side / 2
                let ball = Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: side, height: side))
                g.clip(to: ball)
                g.fill(ball, with: .color(hue.opacity(0.16)))
                // The blobs, blurred together into one liquid.
                g.drawLayer { layer in
                    layer.addFilter(.blur(radius: side * 0.09))
                    for (i, b) in Self.blobs.enumerated() {
                        let a = t * b.speed + b.phase
                        let wobble = 1 + 0.12 * sin(t * 0.9 + Double(i))
                        let p = CGPoint(x: center.x + cos(a) * r * b.orbit * wobble, y: center.y + sin(a * 1.3) * r * b.orbit)
                        let d = side * b.size * (1 + level * 0.35)
                        layer.fill(Path(ellipseIn: CGRect(x: p.x - d / 2, y: p.y - d / 2, width: d, height: d)),
                                   with: .color(hue.opacity(0.35 + 0.45 * b.tint)))
                    }
                }
                // Light from the top left, a darker rim: reads as a ball, not a disc.
                g.fill(ball, with: .radialGradient(Gradient(colors: [.white.opacity(0.28), .clear]),
                                                   center: CGPoint(x: center.x - r * 0.35, y: center.y - r * 0.45), startRadius: 0, endRadius: r * 0.9))
                g.stroke(ball, with: .radialGradient(Gradient(colors: [.clear, .black.opacity(0.25)]), center: center, startRadius: r * 0.7, endRadius: r), lineWidth: side * 0.06)
            }
        }
        .scaleEffect(1 + level * 0.06)
        .animation(.easeOut(duration: Motion.fast), value: level)
        .accessibilityHidden(true)
    }
}

/// A live waveform: the last few dozen levels as rounded bars, newest on the right.
public struct CallWaveform: View {
    let levels: [Double]
    let tint: Color
    public init(levels: [Double], tint: Color) { self.levels = levels; self.tint = tint }

    public var body: some View {
        Canvas { g, size in
            let bars = max(1, Int(size.width / 4))
            let tail = Array(levels.suffix(bars))
            let padded = Array(repeating: 0.0, count: max(0, bars - tail.count)) + tail
            for (i, l) in padded.enumerated() {
                let h = max(2, CGFloat(l) * size.height)
                let rect = CGRect(x: CGFloat(i) * 4, y: (size.height - h) / 2, width: 2, height: h)
                g.fill(Path(roundedRect: rect, cornerRadius: 1), with: .color(tint.opacity(0.35 + 0.65 * l)))
            }
        }
        .accessibilityHidden(true)
    }
}
