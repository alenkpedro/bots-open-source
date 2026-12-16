// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// The accent where you are. In a Bot's conversation it is the Bot's own colour ("Destaque: Cor do
/// Bot" in the settings); everywhere else, and with "Azul", the app's blue.
///   fill    buttons and outlines (send, call, the primary button, a pending card)
///   onFill  text and icons on top of the fill
///   ink     the same hue as text on the page (links, "NOVAS"), 4.5:1 on light and dark
///   bubble  your messages (and onBubble, their text)
///   button  a primary button with a label (and onButton, the label): the bright fill, its label 4.5:1 or more
public struct AccentColors: Sendable {
    public var fill: Color
    public var onFill: Color
    public var ink: Color
    public var bubble: Color
    public var onBubble: Color
    public var button: Color
    public var onButton: Color

    public init(fill: Color, onFill: Color, ink: Color, bubble: Color? = nil, onBubble: Color? = nil, button: Color? = nil, onButton: Color? = nil) {
        self.fill = fill; self.onFill = onFill; self.ink = ink
        self.bubble = bubble ?? fill; self.onBubble = onBubble ?? onFill
        self.button = button ?? fill; self.onButton = onButton ?? onFill
    }

    /// The app's blue keeps its buttons as they were: the bubbles' blue with white.
    public static let standard = AccentColors(fill: .accent, onFill: .onAccent, ink: .link, bubble: .bubbleUser, onBubble: .onBubbleUser,
                                              button: .bubbleUser, onButton: .onBubbleUser)

    /// A Bot's colour as the accent. Picked with APCA (the contrast model that matches what you
    /// see; WCAG 2's formula says black wins on almost every colour, but black on red, pink or
    /// violet reads heavy):
    ///  - buttons keep the bright colour, with whichever of white or black reads better on it;
    ///  - your bubbles are a deeper shade of it (OKLCH lightness 0.50, same hue), with white text at
    ///    WCAG 5.6:1 or more and APCA Lc 83 or more. At Lc 75 they were 4.3–4.5:1, under WCAG's 4.5 for
    ///    body text, mustard's Negar included (oklch review, 28/10).
    ///    On the bright colour neither white nor black gets past ~60, so text there is tiring.
    public static func bot(_ seed: String) -> AccentColors {
        let i = BotHue.index(for: seed)
        // The grey Bot's colour would vanish on the app's grey surfaces: its accent is the text
        // colour instead (dark on light, light on dark), like a white Bot in dark mode.
        if i == 7 { return AccentColors(fill: .text, onFill: .bg, ink: BotHue.ink[i]) }
        let (r, g, b) = deep[i]
        let (button, onButton) = buttonColors(i)
        return AccentColors(fill: BotHue.all[i], onFill: whiteOnFill.contains(i) ? .white : Color(white: 0.06), ink: BotHue.ink[i],
                            bubble: Color(red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255), onBubble: .white,
                            button: button, onButton: onButton)
    }

    /// A Bot's primary button: the bright colour, not the deep one (Alex, 14/11: yellow's deep shade is a muddy olive
    /// that reads as the amber "esperando você"). WCAG 4.5:1 for the label decides here, not APCA: white on the bright
    /// red, violet, pink and brown is 2.7–3.1:1, so they take the near-black (6.1–7.2:1) like the rest (7.7–10:1).
    /// Indigo passes with neither (white 4.47, black 4.29): a step deeper, the same hue, white 5.1:1. Yellow in dark mode
    /// is the amber of "esperando você" itself (OKLab ΔE 0.04), so there it's the text colour with the ground's ink
    /// (15.3:1), like the grey Bot; in light mode the bright yellow is far from the dark amber (ΔE 0.29), near-black 10:1.
    static func buttonColors(_ i: Int) -> (Color, Color) {
        let black = Color(white: 0.06)
        switch i {
        case 9: return (Color(red: 88 / 255, green: 91 / 255, blue: 235 / 255), .white)
        case 6: return (Color.adaptive(light: (234, 179, 8), dark: (236, 236, 236)), Color.adaptive(light: (15, 15, 15), dark: (22, 22, 22)))
        default: return (BotHue.all[i], black)
        }
    }

    /// Hues where white beats black on the bright colour (APCA): red, violet, pink, indigo, brown.
    static let whiteOnFill: Set<Int> = [0, 4, 5, 9, 11]
    /// Each hue at OKLCH lightness 0.50 (chroma cut only where it left sRGB). Indigo was never darkened before.
    static let deep: [(Int, Int, Int)] = [
        (172, 48, 54), (156, 72, 0), (0, 120, 51), (3, 108, 147), (106, 75, 180), (161, 49, 112),
        (125, 94, 1), (229, 229, 229), (1, 115, 103), (80, 84, 188), (71, 114, 1), (140, 84, 38),
    ]
}

extension EnvironmentValues {
    @Entry public var accentColors: AccentColors = .standard
}

extension View {
    /// Sets the accent for everything inside (BotKitUI components read it; system controls get it as tint).
    public func accentColors(_ accent: AccentColors) -> some View {
        environment(\.accentColors, accent).tint(accent.ink)
    }
}

extension BotHue {
    /// A hue's deep shade as a fill (the bubbles' OKLCH 0.50), for a band of colour with white on it at 5.6:1 or more.
    /// The grey hue's deep entry is light grey, so it gets a dark graphite (white 9.7:1); `nil` or out of range, the
    /// app's blue (the bubbles' light-mode blue, 5.9:1). The same in light and dark: a band is a band in both.
    public static func deep(_ index: Int?) -> Color {
        guard let i = index, AccentColors.deep.indices.contains(i) else { return Color(red: 47 / 255, green: 91 / 255, blue: 211 / 255) }
        if i == 7 { return Color(red: 68 / 255, green: 68 / 255, blue: 72 / 255) }
        let (r, g, b) = AccentColors.deep[i]
        return Color(red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255)
    }
}
