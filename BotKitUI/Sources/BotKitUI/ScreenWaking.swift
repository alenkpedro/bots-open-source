// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// The screen turning on, in place of a spinner (Alex, 28/10: "uma animação na hora que o computador vai
/// acordar"): a glow in the Bot's colour that breathes, the mascot awake and floating, and a light running
/// along a bar under it. Still with Reduzir movimento.
public struct ScreenWaking: View {
    let seed: String
    let label: String
    public init(seed: String, label: String) { self.seed = seed; self.label = label }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    public var body: some View {
        let hue = BotHue.color(for: seed)
        TimelineView(.animation(paused: reduceMotion)) { ctx in
            let t = reduceMotion ? 0 : ctx.date.timeIntervalSinceReferenceDate
            VStack(spacing: Space.sm) {
                Mascot(seed: seed, size: 52)
                    .offset(y: CGFloat(sin(t * 2.6)) * 4)
                    .background(Circle().fill(RadialGradient(colors: [hue.opacity(0.32 + 0.16 * sin(t * 2)), hue.opacity(0)], center: .center, startRadius: 0, endRadius: 64)).frame(width: 128, height: 128))
                // The light runs left to right, again and again, like a screen coming on.
                Capsule().fill(Color.border).frame(width: 120, height: 4)
                    .overlay(alignment: .leading) {
                        let x = (t * 0.7).truncatingRemainder(dividingBy: 1)
                        Capsule().fill(LinearGradient(colors: [hue.opacity(0), hue, hue.opacity(0)], startPoint: .leading, endPoint: .trailing))
                            .frame(width: 48, height: 4)
                            .offset(x: reduceMotion ? 36 : CGFloat(x) * 168 - 48)
                    }
                    .clipShape(Capsule())
                    .padding(.top, Space.xs)
                Text(label).textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(RadialGradient(colors: [hue.opacity(0.10 + 0.05 * sin(t * 2)), .clear], center: .center, startRadius: 0, endRadius: 220))
        }
        .accessibilityElement(children: .ignore).accessibilityLabel(label)
    }
}
