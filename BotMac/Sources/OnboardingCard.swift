// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// The first-use cards (Alex, 29/10, after two references: "o onboarding do app em si deveria ser algo intuitivo
/// assim"): one card floating over the app, a picture on a glow of the app's color on top, then the dots, a title,
/// one sentence and one button. The tour's welcome and Preparar este Mac's two steps are the same card, so the
/// three read as one flow.
struct OnboardingCard<Visual: View, Actions: View>: View {
    let page: Int
    let pages: Int
    let title: String
    let text: String
    /// The first use's steps down the side (Alex, 12/11: one question at a time, the answers kept on a rail).
    /// Without it, the card alone with its dots.
    var rail: [StepRail.Step]? = nil
    @ViewBuilder let visual: () -> Visual
    @ViewBuilder let actions: () -> Actions
    /// The app's blue for the glow, not the Mac's own highlight colour.
    @Environment(\.accentColors) private var accent

    var body: some View {
        if let rail {
            FirstRunFrame(steps: rail) { inside.frame(width: 500) }
        } else {
            let shape = RoundedRectangle(cornerRadius: 28, style: .continuous)
            inside
                .frame(width: 500)
                .background(shape.fill(Color.surface))
                .clipShape(shape)
                .overlay(shape.strokeBorder(Color.white.opacity(0.08), lineWidth: 1))
                .compositingGroup().elevation(Elevation.modal)
        }
    }

    private var inside: some View {
        VStack(spacing: 0) {
            ZStack {
                // One hue: the accent from its strength to 70% of it, not blue into violet (31/10 S10, 10/11).
                LinearGradient(colors: [accent.fill.opacity(0.85), accent.fill.opacity(0.85 * 0.7)], startPoint: .top, endPoint: .bottom)
                RadialGradient(colors: [.white.opacity(0.18), .clear], center: .top, startRadius: 0, endRadius: 320)
                visual()
            }
            .frame(height: 250)
            .clipped()
            VStack(spacing: Space.md) {
                // The rail already says where you are.
                if rail == nil { OnboardingDots(page: page, pages: pages) }
                VStack(spacing: Space.xs) {
                    Text(title).scaledFont(size: 20, weight: .bold).tracking(-0.3).foregroundStyle(Color.text)
                        .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                    Text(text).textStyle(.small).foregroundStyle(Color.textMuted)
                        .multilineTextAlignment(.center).frame(maxWidth: 400).fixedSize(horizontal: false, vertical: true)
                }
                actions()
            }
            .padding(.horizontal, Space.xl).padding(.top, Space.lg).padding(.bottom, Space.xl)
        }
    }
}

/// Where you are in the cards: the current one long.
struct OnboardingDots: View {
    let page: Int
    let pages: Int
    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<pages, id: \.self) { i in
                Capsule().fill(i == page ? Color.text : Color.text.opacity(0.25))
                    .frame(width: i == page ? 18 : 6, height: 6)
            }
        }
        .motion(Motion.snappy, value: page)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Passo \(page + 1) de \(pages)")
    }
}

/// The card's one button: a pill, not the full width.
struct OnboardingButton: View {
    let title: String
    let action: () -> Void
    var body: some View {
        Button(action: action) { Text(title).frame(minWidth: 180) }
            .buttonStyle(BotButtonStyle(.primary, size: .md))
            .keyboardShortcut(.defaultAction)
    }
}

/// Behind the first-use cards: the whole window, the app's color glowing on the dark (the conversations stay
/// out of sight until you're done, Alex 29/10).
struct OnboardingBackdrop: View {
    @Environment(\.accentColors) private var accent
    var body: some View {
        ZStack {
            Color.bg
            RadialGradient(colors: [accent.fill.opacity(0.30), .clear], center: .topLeading, startRadius: 0, endRadius: 700)
            // Only the accent's glow: the violet one in the other corner is gone (31/10 S10, 10/11).
        }
        .ignoresSafeArea()
        .contentShape(Rectangle())
        .accessibilityHidden(true)
    }
}
