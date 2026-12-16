// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// The loading screen, like the Grok app's but with our own face: the app icon's Bot (the round
/// blue one) alone in the middle of the screen. It pops in, looks up to the side, to the other
/// side, back at you with a little hop, blinking now and then, while your Bots load. In place of
/// a spinner.
public struct LoadingFace: View {
    var size: CGFloat
    @State private var shown = false
    @State private var look = CGSize.zero
    @State private var hop = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    public init(size: CGFloat = 96) { self.size = size }

    /// The app icon's mascot.
    public static let seed = "m:0:3"

    public var body: some View {
        Mascot(seed: Self.seed, size: size, blinks: true)
            .looking(look)
            .scaleEffect(x: hop ? 0.94 : 1, y: hop ? 1.06 : 1, anchor: .bottom)
            .offset(y: hop ? -size * 0.1 : 0)
            .scaleEffect(shown || reduceMotion ? 1 : 0.4).opacity(shown ? 1 : 0)
            .onAppear { withAnimation(reduceMotion ? .easeOut(duration: Motion.base) : .spring(duration: 0.45, bounce: 0.4)) { shown = true } }
            // Each look held a moment, then the next, for as long as the screen shows.
            .task {
                guard !reduceMotion else { return }
                let glances: [(CGSize, Double)] = [
                    (.zero, 0.7), (CGSize(width: 0.9, height: -0.8), 0.9), (CGSize(width: -0.8, height: -0.2), 0.8), (.zero, 0.5),
                ]
                while !Task.isCancelled {
                    for (to, hold) in glances {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.75)) { look = to }
                        // Back to you: a little hop, glad to see you.
                        if to == .zero {
                            withAnimation(Motion.hop) { hop = true }
                            try? await Task.sleep(for: .milliseconds(180))
                            withAnimation(Motion.land) { hop = false }
                        }
                        try? await Task.sleep(for: .seconds(hold))
                        if Task.isCancelled { return }
                    }
                }
            }
            .accessibilityElement()
            .accessibilityLabel("Carregando")
    }
}
