// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

public enum BotButtonVariant { case primary, secondary, ghost, danger }
public enum BotButtonSize {
    /// `lg`: the one big action of a screen (onboarding), 52pt on the iPhone, 40 on the Mac.
    case sm, md, lg
    var height: CGFloat {
        switch self {
        case .sm: 24
        case .md: 32
        #if os(iOS)
        case .lg: 52
        #else
        case .lg: 40
        #endif
        }
    }
    var hPad: CGFloat { self == .sm ? Space.sm : self == .md ? Space.md : Space.xl }
}

/// Rounded-rectangle button. Primary = the Bot's colour as `AccentColors.button` (the bright colour, its label
/// 4.5:1 or more), secondary = surface-2, ghost = text only, danger = red. On 20/10 the bright colour in a pill read
/// cheap and the deep shade won; on 14/11 the deep shade made yellow a muddy olive that read as "esperando você",
/// so the bright one is back, in this rectangle.
public struct BotButtonStyle: ButtonStyle {
    let variant: BotButtonVariant
    let size: BotButtonSize
    let loading: Bool
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accentColors) private var accent
    @FocusState private var focused: Bool

    public init(_ variant: BotButtonVariant = .secondary, size: BotButtonSize = .md, loading: Bool = false) {
        self.variant = variant; self.size = size; self.loading = loading
    }

    public func makeBody(configuration: Configuration) -> some View {
        // Off, every button is the same quiet grey with its text greyed out: a faded colour (the
        // accent at 45%) read as a broken blue button (Alex, 20/10: "muito feio o jeito dele").
        let shape = RoundedRectangle(cornerRadius: size == .sm ? 6 : 8, style: .continuous)
        let on: (Color, Color) = switch variant {
        case .primary: (accent.button, accent.onButton)   // a Bot's bright colour, not the deep one (14/11)
        case .secondary: (.surface2, .text)
        case .ghost: (.clear, .textMuted)
        case .danger: (.danger, .onDanger)
        }
        let (bg, fg) = enabled ? on : (variant == .ghost ? Color.clear : .surface2, Color.textSubtle)
        // While loading the label turns clear instead of opacity 0: an opacity-0 view leaves the
        // accessibility tree, and the button would vanish for VoiceOver mid-action.
        return configuration.label
            .modifier(ButtonText(size: size))
            .fontWeight(variant == .primary || variant == .danger ? .semibold : nil)
            .foregroundStyle(loading ? Color.clear : fg)
            .overlay { if loading { ProgressView().controlSize(.small).tint(fg).accessibilityHidden(true) } }
        .padding(.horizontal, size.hPad)
        .frame(minHeight: size.height)
        .background(shape.fill(configuration.isPressed ? bg.opacity(0.8) : bg))
        .overlay(variant == .ghost && configuration.isPressed ? shape.fill(Color.surfaceHover) : nil)
        .contentShape(shape)
        // iPhone: the 24 and 32 pt sizes are the Mac's; the finger gets 44 pt of height without the button growing.
        .touchReach(y: (44 - size.height) / 2)
        .animation(.easeOut(duration: Motion.fast), value: configuration.isPressed)
        .animation(.easeOut(duration: Motion.fast), value: enabled)
        .accessibilityValue(loading ? Text("Carregando") : Text(""))
    }
}

/// Square icon button (sidebar search, new chat, close, voice).
public struct IconButton: View {
    let systemName: String
    let label: String
    var filled = false
    var size: CGFloat = 28
    let action: () -> Void
    @State private var hover = false
    @Environment(\.accentColors) private var accent

    public init(_ systemName: String, label: String, filled: Bool = false, size: CGFloat = 28, action: @escaping () -> Void = {}) {
        self.systemName = systemName; self.label = label; self.filled = filled; self.size = size; self.action = action
    }

    public var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: size * 0.46, weight: .medium))
                .frame(width: size, height: size)
                .foregroundStyle(filled ? accent.onBubble : (size > 28 ? Color.text : Color.textMuted))
                .background(Circle().fill(filled ? accent.bubble : (hover ? Color.surfaceHover : Color.surface2)))
                .contentShape(Circle())
                .touchReach((44 - size) / 2)   // iPhone: 44 pt for the finger around the 28 or 36 pt circle
        }
        .buttonStyle(PressableStyle())
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .help(loc(label))
        .accessibilityLabel(loc(label))
    }
}

/// The label's type: small and callout from the tokens; the big button at 17 semibold.
private struct ButtonText: ViewModifier {
    let size: BotButtonSize
    func body(content: Content) -> some View {
        if size == .lg { content.scaledFont(size: 17, weight: .semibold) }
        else { content.textStyle(size == .sm ? .small : .callout) }
    }
}

/// The buttons inside a chat card (approval, draft, computer, sign-in), like the original's: square
/// corners (8), the card's full width shared between them, and the label centered. Primary = accent,
/// outline = a bordered one, text = no box, danger = red, neutral = the text colour filled (the main answer that
/// says no: in the Bot's colour, the "go" colour of your bubbles, it read as the one that lets it through).
public enum CardButtonVariant { case primary, outline, text, danger, neutral }

public struct CardButtonStyle: ButtonStyle {
    let variant: CardButtonVariant
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accentColors) private var accent
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(_ variant: CardButtonVariant = .outline) { self.variant = variant }

    #if os(iOS)
    static let height: CGFloat = 44   // the smallest a finger hits reliably (Apple's 44 pt)
    #else
    static let height: CGFloat = 32
    #endif

    public func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
        // Off: grey, like BotButtonStyle, never the colour faded.
        let on: (Color, Color) = switch variant {
        case .primary: (accent.button, accent.onButton)   // a Bot's bright colour, not the deep one (14/11)
        case .outline: (.clear, .text)
        case .text: (.clear, .textMuted)
        case .danger: (.danger, .onDanger)
        case .neutral: (.text, .bg)
        }
        let (bg, fg) = enabled ? on : (variant == .text || variant == .outline ? Color.clear : .surface2, Color.textSubtle)
        return configuration.label
            .textStyle(.callout).fontWeight(.semibold).lineLimit(1).minimumScaleFactor(0.8)
            // At accessibility sizes a label wraps to two lines instead of shrinking past legible.
            .lineLimit(typeSize.isAccessibilitySize ? 2 : 1).multilineTextAlignment(.center)
            .foregroundStyle(fg)
            .padding(.horizontal, Space.sm)
            .padding(.vertical, typeSize.isAccessibilitySize ? Space.xs : 0)
            .frame(maxWidth: .infinity, minHeight: Self.height)
            .background(shape.fill(configuration.isPressed ? (variant == .primary || variant == .danger || variant == .neutral ? bg.opacity(0.8) : Color.surfaceHover) : bg))
            .overlay(variant == .outline ? shape.stroke(Color.borderInput, lineWidth: 1) : nil)
            .contentShape(shape)
            .animation(.easeOut(duration: Motion.fast), value: configuration.isPressed)
    }
}
