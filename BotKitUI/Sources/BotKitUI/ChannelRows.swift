// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// Channels (Alex, 12/11: "seria bom ter isso de canais também"): a group conversation is a standing room on one
// subject, like #pauta or #roteiro, where you and its Bots post and everyone reads the history. In the list it's one
// line, a # and the name; the unread count says how much is new, as in a text channel. On the Mac, hovering the row (or
// the open one) shows two square buttons: add a Bot to it and its settings.

/// How a channel's name reads: lowercase, words joined by "-", no "#" ("Canal do YouTube" → "canal-do-youtube").
public enum ChannelName {
    public static func display(_ title: String) -> String {
        // Letters and numbers stay (accents too); spaces and punctuation become one "-".
        let words = title.lowercased().split(whereSeparator: { !($0.isLetter || $0.isNumber || $0 == "_") }).map(String.init)
        return words.joined(separator: "-")
    }
    /// "99+" past 99: the badge keeps one width for big numbers.
    public static func count(_ n: Int) -> String { n > 99 ? "99+" : "\(n)" }
}

/// One channel in the list: the # where a Bot's mascot would be, the name, and on the right what matters now
/// (waiting for you, how many are new, pinned) or, on the Mac's hover, its two actions.
public struct ChannelRow: View {
    let name: String
    /// New messages since you last read it: bold with the count; 0 is read.
    var unread: Int
    /// A Bot in it wants something from you ("Pede sua aprovação"): the amber hand, before anything else.
    var waiting: String?
    /// A Bot in it is working: the green dot on the # and a light in that Bot's colour passing behind.
    var working: Color?
    var selected: Bool
    var pinned: Bool
    /// The last thing said and who said it ("Nick Fury"), under the name like Slack's (Alex, 14/11); nil keeps
    /// the row to one line.
    var said: String?
    var author: String?
    var density: RowDensity = .standard
    var onAddBot: (() -> Void)?
    var onSettings: (() -> Void)?
    /// The gallery's pictures can't hover: shows the actions as if the pointer were on the row.
    var showActions = false
    @State private var hover = false

    /// `name` is the conversation's title as written; the row shows its channel form (`slug: false` keeps it as is,
    /// for a group named after its members).
    public init(_ name: String, slug: Bool = true, unread: Int = 0, waiting: String? = nil, working: Color? = nil,
                selected: Bool = false, pinned: Bool = false, said: String? = nil, author: String? = nil,
                onAddBot: (() -> Void)? = nil, onSettings: (() -> Void)? = nil) {
        let shown = slug ? ChannelName.display(name) : name
        self.name = shown.isEmpty ? name : shown
        self.unread = unread; self.waiting = waiting; self.working = working; self.selected = selected; self.pinned = pinned
        self.said = said.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }; self.author = author
        self.onAddBot = onAddBot; self.onSettings = onSettings
    }

    private var bold: Bool { unread > 0 }
    private var actionsShown: Bool { density == .compact && (onAddBot != nil || onSettings != nil) && (hover || selected || showActions) }

    public var body: some View {
        HStack(spacing: Space.md) {
            Image(systemName: "number")
                .font(.system(size: density == .compact ? 15 : 17, weight: bold ? .bold : .medium))
                .foregroundStyle(bold || selected ? Color.text : Color.textSubtle)
                .frame(width: density.face, height: density.face)
                .overlay(alignment: .bottomTrailing) {
                    if working != nil { RowWorkingBadge(size: density == .compact ? 9 : 11, ring: ring).offset(x: -3, y: -4) }
                }
            VStack(alignment: .leading, spacing: density == .compact ? 1 : 3) {
                Text(name).textStyle(.body).fontWeight(bold ? .semibold : .medium)
                    .foregroundStyle(bold || selected ? Color.text : Color.textMuted)
                    .lineLimit(1).truncationMode(.tail)
                if let said, waiting == nil {
                    Group {
                        if let author { Text("\(Text(author).fontWeight(.semibold).foregroundStyle(bold ? Color.text : Color.textMuted)): \(said)") }
                        else { Text(said) }
                    }
                    .textStyle(.small).foregroundStyle(bold ? Color.text : Color.textSubtle)
                    .lineLimit(1).truncationMode(.tail)
                } else if let waiting {
                    Text(waiting).textStyle(.small).foregroundStyle(Color.warning).lineLimit(1).truncationMode(.tail)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing
        }
        .padding(.horizontal, Space.sm)
        .modifier(RowHeight(height: density.height, twoLines: said != nil || waiting != nil))
        .background { background }
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(accessibilityText)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    /// The colour around the badge: whatever is behind the row.
    private var ring: Color { selected && density == .compact ? Color.bg : density == .compact ? Color.sidebar : Color.bg }

    @ViewBuilder private var trailing: some View {
        if actionsShown {
            HStack(spacing: Space.xxs) {
                if let onAddBot { RowAction("person.badge.plus", label: "Adicionar um Bot ao canal", action: onAddBot) }
                if let onSettings { RowAction("gearshape", label: "Ajustes do canal", action: onSettings) }
            }
        } else if waiting != nil {
            Image(systemName: "hand.raised.fill").font(.system(size: density == .compact ? 11 : 13)).foregroundStyle(Color.warning)
        } else if unread > 0 {
            Text(ChannelName.count(unread))
                .textStyle(.caption).fontWeight(.semibold).monospacedDigit()
                .foregroundStyle(Color.onAccent)
                .padding(.horizontal, Space.xs + 2)
                .frame(minWidth: badge, minHeight: badge)
                .background(Capsule().fill(Color.unread))
                .fixedSize()
        } else if pinned {
            Image(systemName: "pin.fill").font(.system(size: density == .compact ? 10 : 12)).foregroundStyle(Color.textSubtle)
        }
    }
    private var badge: CGFloat { density == .compact ? 18 : 22 }

    /// One line keeps the kit's row height; with the last message under the name it grows like a Bot's row.
    private struct RowHeight: ViewModifier {
        let height: CGFloat
        let twoLines: Bool
        func body(content: Content) -> some View {
            if twoLines { content.padding(.vertical, 4).frame(minHeight: height) } else { content.scaledHeight(height, like: .body) }
        }
    }

    @ViewBuilder private var background: some View {
        let shape = RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
        ZStack {
            // The open channel is a sheet lifted off the sidebar with a fine edge, like the Bots' rows.
            if selected {
                shape.fill(Color.bg).overlay(shape.strokeBorder(Color.border, lineWidth: 1))
            } else if hover {
                shape.fill(Color.surface2)
            }
            if let working { RowGlow(color: working).clipShape(shape) }
        }
    }

    private var accessibilityText: String {
        var parts = ["Canal \(name)"]
        if let waiting { parts.append(waiting) }
        else if let said { parts.append(author.map { "\($0): \(said)" } ?? said) }
        if unread > 0 { parts.append(unread == 1 ? "1 não lida" : "\(ChannelName.count(unread)) não lidas") }
        if working != nil { parts.append("Trabalhando") }
        if pinned { parts.append("fixado") }
        return parts.joined(separator: ", ")
    }
}

public extension ChannelRow {
    func density(_ d: RowDensity) -> Self { var copy = self; copy.density = d; return copy }
    func showingActions(_ on: Bool) -> Self { var copy = self; copy.showActions = on; return copy }
}

/// A square button inside a row (32, the kit's height for actions in a line), grey until the pointer is on it.
struct RowAction: View {
    let symbol: String
    let label: String
    let action: () -> Void
    @State private var hover = false
    init(_ symbol: String, label: String, action: @escaping () -> Void) { self.symbol = symbol; self.label = label; self.action = action }
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 13, weight: .medium))
                .foregroundStyle(hover ? Color.text : Color.textMuted)
                .frame(width: 32, height: 32)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(hover ? Color.surfaceHover : .clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .help(loc(label))
        .accessibilityLabel(loc(label))
    }
}

/// The top of a channel's conversation: # name, its topic on the same line, and the faces of the Bots in it.
public struct ChannelHeaderTitle: View {
    let name: String
    let topic: String?
    let members: [(name: String, seed: String, photo: String?)]
    public init(_ name: String, slug: Bool = true, topic: String?, members: [(name: String, seed: String, photo: String?)]) {
        let shown = slug ? ChannelName.display(name) : name
        self.name = shown.isEmpty ? name : shown
        self.topic = topic.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0.replacingOccurrences(of: "\n", with: " ") }
        self.members = members
    }
    public var body: some View {
        HStack(spacing: Space.xs) {
            Image(systemName: "number").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textMuted)
            Text(name).textStyle(.callout).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1).layoutPriority(2)
            if let topic {
                Text(topic).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1).truncationMode(.tail)
                    .padding(.leading, Space.xxs)
            }
            if !members.isEmpty { faces.padding(.leading, Space.xxs) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(["Canal \(name)", topic, members.map(\.name).joined(separator: ", ")].compactMap { $0 }.joined(separator: ". "))
    }
    /// Up to four faces overlapping, then "+N".
    private var faces: some View {
        HStack(spacing: -4) {
            ForEach(Array(members.prefix(4).enumerated()), id: \.offset) { _, m in
                BotAvatar(name: m.name, seed: m.seed, size: 20, photo: m.photo)
                    .background(Circle().fill(Color.surface2).padding(-1.5))
            }
            if members.count > 4 {
                Text("+\(members.count - 4)").textStyle(.caption).monospacedDigit().foregroundStyle(Color.textMuted).padding(.leading, Space.xs + 4)
            }
        }
    }
}
