// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The Bot row itself is in SidebarRows.swift (two layers, 12/11).

/// A Bot's role beside its name: small, quiet, in a rounded box.
public struct RoleTag: View {
    let text: String
    public init(_ text: String) { self.text = text }
    public var body: some View {
        Text(text).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
            .padding(.horizontal, 6).padding(.vertical, 1)
            // A tint of the text, not surface-2: on a selected row (itself surface-2) the tag lost its box (Iago's audit, 22/10).
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.textMuted.opacity(0.16)))
            .overlay(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 0.5))
    }
}

/// Inline load error with a retry button (S02, S05).
public struct InlineError: View {
    let message: String
    let retry: () -> Void
    public init(_ message: String, retry: @escaping () -> Void = {}) { self.message = message; self.retry = retry }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(message).textStyle(.small).foregroundStyle(Color.textMuted)
            Button("Tentar novamente", action: retry).buttonStyle(BotButtonStyle(.secondary, size: .sm))
        }
        .accessibilityElement(children: .contain)
    }
}

/// A team's leader: a small flag in a blue dot (the main Bot's star is something else: the chief
/// of every Bot; this is who leads one team).
public struct LeaderBadge: View {
    let size: CGFloat
    public init(size: CGFloat = 13) { self.size = size }
    public var body: some View {
        // The yellow star the main Bot used to wear (it has a crown now); the blue flag before (Alex, 22/10).
        Image(systemName: "star.fill")
            .font(.system(size: size * 0.55, weight: .bold))
            .foregroundStyle(Color.onWarning)   // white on the amber of dark mode was 1.67:1
            .frame(width: size, height: size)
            .background(Circle().fill(Color.warning))
            .background(Circle().fill(Color.sidebar).padding(-1.5))
            .accessibilityLabel("Líder da equipe")
    }
}

/// A team's member under its row when you open it: small avatar, name, role, and (it's where the
/// member's own chat lives now) whether it's unread or waiting for you; the leader first, "Líder".
public struct TeamMemberRow: View {
    let name: String
    let seed: String
    var photo: String? = nil
    var role: String? = nil
    var leader = false
    var working = false
    var avatar: CGFloat = 22
    var selected = false
    var unread = false
    var waiting = false
    /// The last thing said in this Bot's own chat, under its name (Alex, 22/10: only the role showed).
    var preview: String? = nil
    /// Quiet since then: it dozes like the same Bot's own row (Alex, 23/10: inside a team they never slept).
    var idleSince: Date? = nil
    @State private var hover = false
    public init(name: String, seed: String, photo: String? = nil, role: String? = nil, leader: Bool = false, working: Bool = false, avatar: CGFloat = 22,
                selected: Bool = false, unread: Bool = false, waiting: Bool = false, preview: String? = nil, idleSince: Date? = nil) {
        self.name = name; self.seed = seed; self.photo = photo; self.role = role; self.leader = leader; self.working = working; self.avatar = avatar
        self.selected = selected; self.unread = unread; self.waiting = waiting; self.idleSince = idleSince
        self.preview = preview.flatMap { $0.isEmpty ? nil : $0 }
    }
    /// "Líder", or the role when it already says so ("Líder e montagem"), else "Líder · Produto".
    private var leaderTag: String {
        guard let role, !role.isEmpty else { return "Líder" }
        let r = role.folding(options: .diacriticInsensitive, locale: nil).lowercased()
        return r.contains("lider") ? role : "Líder · \(role)"
    }
    public var body: some View {
        HStack(spacing: Space.sm) {
            BotAvatar(name: name, seed: seed, size: avatar, state: working ? .working : .idle, photo: photo, follow: .when(hover))
                .dozing(since: working ? nil : idleSince)
                .overlay(alignment: .bottomTrailing) { if leader && !working { LeaderBadge(size: avatar * 0.45).offset(x: 2, y: 2) } }
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: Space.sm) {
                    Text(name).textStyle(.small).fontWeight(leader || unread ? .semibold : .regular).foregroundStyle(Color.text).lineLimit(1)
                    if leader { RoleTag(leaderTag) }
                    else if let role, !role.isEmpty { RoleTag(role) }
                }
                if let preview {
                    Text(preview).textStyle(.caption).fontWeight(.regular).foregroundStyle(waiting ? Color.warning : working ? Color.success : Color.textMuted).lineLimit(1)
                        .shimmer(active: working && !waiting, period: 2.4)
                }
            }
            Spacer(minLength: 0)
            if waiting { Image(systemName: "hand.raised.fill").font(.system(size: 10)).foregroundStyle(Color.warning).accessibilityLabel("Esperando você") }
            if unread { Circle().fill(Color.unread).frame(width: 7, height: 7).accessibilityLabel("Não lida") }
        }
        .padding(.horizontal, Space.sm).scaledHeight(avatar + (preview == nil ? 12 : 22), like: .body)
        // Hover one step, the open row two: hover was surface on the sidebar, 1.03:1 in light (10/11).
        .background(RoundedRectangle(cornerRadius: Radius.md).fill(selected ? Color.surfaceHover : hover ? Color.surface2 : .clear))
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

/// A group inside a team's folder (a work table of some of its Bots), under the team's row.
public struct TeamGroupRow: View {
    let title: String
    let members: [(name: String, seed: String)]
    var selected = false
    var unread = false
    @State private var hover = false
    public init(title: String, members: [(name: String, seed: String)], selected: Bool = false, unread: Bool = false) {
        self.title = title; self.members = members; self.selected = selected; self.unread = unread
    }
    public var body: some View {
        HStack(spacing: Space.sm) {
            GroupAvatar(members: members, size: 22)
            Text(title).textStyle(.small).fontWeight(unread ? .semibold : .regular).foregroundStyle(Color.text).lineLimit(1)
            RoleTag("Grupo")
            Spacer(minLength: 0)
            if unread { Circle().fill(Color.unread).frame(width: 7, height: 7).accessibilityLabel("Não lida") }
        }
        .padding(.horizontal, Space.sm).scaledHeight(34, like: .small)
        // Hover one step, the open row two: hover was surface on the sidebar, 1.03:1 in light (10/11).
        .background(RoundedRectangle(cornerRadius: Radius.md).fill(selected ? Color.surfaceHover : hover ? Color.surface2 : .clear))
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

/// The main Bot's mark: a small star in a warm dot, ringed by the background like a status badge.
public struct PrimaryBadge: View {
    let size: CGFloat
    public init(size: CGFloat = 13) { self.size = size }
    public var body: some View {
        // A king's crown, not a star (Alex, 22/10).
        Image(systemName: "crown.fill")
            .font(.system(size: size * 0.5, weight: .bold))
            .foregroundStyle(Color.onWarning)
            .frame(width: size, height: size)
            .background(Circle().fill(Color.warning))
            .background(Circle().fill(Color.sidebar).padding(-1.5))
            .accessibilityLabel("Bot principal")
    }
}
