// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// Emoji you can react with. Short on purpose: reactions are acknowledgements, not instructions.
public let reactionChoices = ["👍", "❤️", "😂", "🎉", "👀", "🙏"]

/// The Bot's reaction on your message: a round badge on the bubble's top corner.
public struct ReactionBadge: View {
    let emoji: String
    let who: String
    public init(_ emoji: String, by who: String) { self.emoji = emoji; self.who = who }
    public var body: some View {
        Text(emoji).textStyle(.body)
            .frame(width: 24, height: 24)
            .background(Circle().fill(Color.surface2))
            .overlay(Circle().stroke(Color.bg, lineWidth: 2))
            .accessibilityLabel("\(who) reagiu com \(emoji)")
    }
}

/// Your reactions under a Bot message: pills you can tap to remove.
public struct ReactionPills: View {
    @Environment(\.accentColors) private var accent
    let emojis: [String]
    let onToggle: (String) -> Void
    public init(_ emojis: [String], onToggle: @escaping (String) -> Void) { self.emojis = emojis; self.onToggle = onToggle }
    public var body: some View {
        HStack(spacing: Space.xxs) {
            ForEach(emojis, id: \.self) { e in
                Button { onToggle(e) } label: {
                    Text(e).textStyle(.small).padding(.horizontal, Space.xs).scaledHeight(22, like: .small)
                        .background(Capsule().fill(accent.fill.opacity(0.18)))
                        .overlay(Capsule().stroke(accent.fill.opacity(0.5), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Sua reação \(e). Tocar remove")
            }
        }
    }
}

/// Appears on hover over a Bot message: one tap to react.
public struct ReactionPicker: View {
    @Environment(\.accentColors) private var accent
    @Environment(\.dynamicTypeSize) private var typeSize
    let selected: Set<String>
    let onPick: (String) -> Void
    public init(selected: Set<String>, onPick: @escaping (String) -> Void) { self.selected = selected; self.onPick = onPick }
    public var body: some View {
        // Each cell grows with its emoji at large text sizes (never shrinks below 26 × 24).
        let k = max(1, ScaledFont.scale(TypeToken.callout.relative, typeSize))
        HStack(spacing: 0) {
            ForEach(reactionChoices, id: \.self) { e in
                Button { onPick(e) } label: {
                    Text(e).textStyle(.callout).fontWeight(.regular).frame(width: 26 * k, height: 24 * k)
                        .background(RoundedRectangle(cornerRadius: Radius.sm).fill(selected.contains(e) ? accent.fill.opacity(0.2) : .clear))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(selected.contains(e) ? "Remover reação \(e)" : "Reagir com \(e)")
            }
        }
        .padding(Space.xxs)
        .background(Capsule().fill(Color.surface2))
        .overlay(Capsule().stroke(Color.border, lineWidth: 1))
        .elevation(Elevation.pop)
    }
}

/// Reactions like WhatsApp's: one small pill sitting on the bubble's bottom edge, the emojis side
/// by side and how many reacted in all. A tap shows who (and lets you take yours back).
/// On the Mac, the mouse over it shows who reacted right away, in a small label above it, and a
/// click on an emoji reacts with it too (or takes yours back), like Slack (Alex, 21/10).
public struct ReactionPill: View {
    @Environment(\.accentColors) private var accent
    let groups: [(emoji: String, names: [String])]
    var onTap: (() -> Void)? = nil
    var onToggle: ((String) -> Void)? = nil
    @State private var hovering = false
    public init(_ groups: [(emoji: String, names: [String])], onTap: (() -> Void)? = nil, onToggle: ((String) -> Void)? = nil) {
        self.groups = groups; self.onTap = onTap; self.onToggle = onToggle
    }
    private func mine(_ g: (emoji: String, names: [String])) -> Bool { g.names.contains("Você") }
    private var who: String { groups.map { "\($0.emoji) \($0.names.joined(separator: ", "))" }.joined(separator: "  ·  ") }
    public var body: some View {
        pill
            .onHover { hovering = $0 }
            .overlay(alignment: .bottomLeading) {
                if hovering {
                    Text(who).textStyle(.small).foregroundStyle(Color.text)
                        .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 280, alignment: .leading)
                        .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
                        .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface2))
                        .overlay(RoundedRectangle(cornerRadius: Radius.sm).stroke(Color.border, lineWidth: 1))
                        .elevation(Elevation.pop)
                        .fixedSize()
                        .offset(y: -(24 + Space.xs))   // just above the pill (24 high), not over it
                        .allowsHitTesting(false)
                        .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: Motion.fast), value: hovering)
            .zIndex(hovering ? 1 : 0)
    }
    @ViewBuilder private var pill: some View {
        if let onToggle {
            // One button per emoji: the one you click is the one you join (or leave, when it's yours).
            HStack(spacing: 2) {
                ForEach(groups.prefix(3), id: \.emoji) { g in
                    Button { onToggle(g.emoji) } label: {
                        HStack(spacing: 2) {
                            Text(g.emoji).textStyle(.callout).fontWeight(.regular)
                            if g.names.count > 1 { Text("\(g.names.count)").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted) }
                        }
                        .padding(.horizontal, 4).scaledHeight(20, like: .callout)
                        .background(Capsule().fill(mine(g) ? accent.fill.opacity(0.22) : .clear))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(mine(g) ? "Tirar sua reação \(g.emoji)" : "Reagir com \(g.emoji) também")
                }
            }
            .padding(.horizontal, 2).scaledHeight(24, like: .callout)
            .background(Capsule().fill(Color.surface2))
            .overlay(Capsule().stroke(Color.bg, lineWidth: 2))
        } else {
            tapPill
        }
    }
    private var tapPill: some View {
        let total = groups.reduce(0) { $0 + $1.names.count }
        return Button { onTap?() } label: {
            HStack(spacing: 2) {
                ForEach(groups.prefix(3), id: \.emoji) { Text($0.emoji).textStyle(.callout).fontWeight(.regular) }
                if total > 1 { Text("\(total)").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted).padding(.leading, 1) }
            }
            .padding(.horizontal, 6).scaledHeight(24, like: .callout)
            .background(Capsule().fill(Color.surface2))
            .overlay(Capsule().stroke(Color.bg, lineWidth: 2))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(groups.map { "\($0.names.joined(separator: " e ")) reagiu com \($0.emoji)" }.joined(separator: "; "))
    }
}

/// The Bots' reactions under a message (a teammate's 👋 to a newcomer, 🎉 to news): one small pill
/// per emoji, with how many reacted. Just to see; tapping does nothing.
public struct BotReactionsRow: View {
    let groups: [(emoji: String, names: [String])]
    public init(_ groups: [(emoji: String, names: [String])]) { self.groups = groups }
    public var body: some View {
        HStack(spacing: Space.xxs) {
            ForEach(groups, id: \.emoji) { g in
                HStack(spacing: 3) {
                    Text(g.emoji).textStyle(.small)
                    if g.names.count > 1 { Text("\(g.names.count)").textStyle(.caption).foregroundStyle(Color.textMuted) }
                }
                .padding(.horizontal, Space.xs).scaledHeight(22, like: .small)
                .background(Capsule().fill(Color.surface2))
                .overlay(Capsule().stroke(Color.border, lineWidth: 1))
                .help(g.names.joined(separator: ", "))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(g.names.joined(separator: " e ")) reagiu com \(g.emoji)")
            }
        }
    }
}
