// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// The sidebar with no server open: DMs, like the iPhone's DMs tab (Alex, 14/11: "aqui no Mac deveria ser o modo DMs
/// igual no iOS"). The faces you talk to most lately on top, the filters (Todos, Não lidas, Bots, Pessoas), then every
/// chat out of a server, newest first: the face, the name and when, the last thing said, the count of what's new.
struct SidebarDMs: View {
    @Environment(AppModel.self) private var model
    /// The row's menu (the sidebar's own: pin, read, move, delete…).
    let menu: (AppModel.SidebarItem) -> [AppMenuItem]
    @AppStorage("dmFilterMac") private var filterSaved = DMFilter.all.rawValue
    private var filter: DMFilter { DMFilter(rawValue: filterSaved) ?? .all }

    enum DMFilter: String, CaseIterable {
        case all = "Todos", unread = "Não lidas", bots = "Bots", people = "Pessoas"
        var symbol: String {
            switch self {
            case .all: "bubble.left.and.bubble.right"
            case .unread: "envelope.badge"
            case .bots: "sparkles"
            case .people: "person.2"
            }
        }
    }

    /// Everything in no server (direct chats with Bots and people, loose channels), newest first.
    private var items: [AppModel.SidebarItem] {
        model.sidebar
            .filter { item in
                guard !item.conversation.isFolder, model.inNoServer(item) else { return false }
                switch filter {
                case .all: return true
                case .unread: return model.isUnread(item)
                case .bots: return !item.isGroup
                case .people: return item.isGroup && model.isGuest(item.id)
                }
            }
            .sorted { ($0.conversation.lastMessageAt ?? .distantPast) > ($1.conversation.lastMessageAt ?? .distantPast) }
    }

    /// The Bots and people you talk to, in or out of a server, the latest first.
    private var tiles: [AppModel.SidebarItem] {
        let direct = model.sidebar.filter { !$0.conversation.isFolder && (!$0.isGroup || model.isGuest($0.id)) }
        return Array(direct.sorted { ($0.conversation.lastMessageAt ?? .distantPast) > ($1.conversation.lastMessageAt ?? .distantPast) }.prefix(10))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if tiles.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: Space.sm) {
                        ForEach(tiles) { item in
                            Button { model.selectedConversationId = item.id } label: { DMTileMac(item: item) }
                                .buttonStyle(.plain)
                                .appMenu(id: "tile-\(item.id)") { menu(item) }
                        }
                    }
                    .padding(.horizontal, Space.xs).padding(.top, Space.sm).padding(.bottom, Space.xs)
                }
            }
            pills.padding(.vertical, Space.sm)
            let list = items
            if list.isEmpty {
                InlineEmpty(emptyLine).padding(.horizontal, Space.xs).padding(.vertical, Space.sm)
            }
            ForEach(list) { item in
                Button { model.selectedConversationId = item.id } label: {
                    DMRowMac(item: item, selected: item.id == model.selectedConversationId)
                }
                .buttonStyle(.plain)
                .appMenu(id: "conv-\(item.id)") { menu(item) }
                .id(item.id)
            }
        }
    }

    private var emptyLine: String {
        switch filter {
        case .all: "Nenhuma conversa fora dos servidores ainda. Os Bots e canais de cada servidor ficam nele."
        case .unread: "Tudo lido."
        case .bots: "Nenhum Bot fora dos servidores."
        case .people: "Nenhuma conversa com pessoas ainda."
        }
    }

    /// Small capsules, the chosen one in the accent (the iPhone's, at the Mac's size; no symbols, so the four fit the
    /// sidebar's width).
    private var pills: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.xs) {
                ForEach(DMFilter.allCases, id: \.self) { f in
                    let n = f == .unread ? model.unreadCount : 0
                    let on = filter == f
                    Button { filterSaved = f.rawValue } label: {
                        HStack(spacing: 4) {
                            Text(f.rawValue)
                            if n > 0 { Text("\(n)").monospacedDigit().fontWeight(.bold) }
                        }
                        .textStyle(.small).fontWeight(.medium)
                        .foregroundStyle(on ? Color.onAccent : Color.text)
                        .padding(.horizontal, Space.sm + 1).frame(height: 26)
                        .background(Capsule().fill(on ? Color.accent : Color.clear))
                        .overlay(Capsule().strokeBorder(on ? Color.clear : Color.border, lineWidth: 1))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(n > 0 ? "\(f.rawValue), \(n)" : f.rawValue)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.horizontal, Space.xs)
        }
    }
}

/// A chat's face, rounded square as on the iPhone: the Bot's tile, a person's photo or initials, or a channel's #.
private struct DMFaceMac: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    let size: CGFloat
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: (size * 0.28).rounded(), style: .continuous)
        Group {
            if item.isGroup {
                if model.isGuest(item.id), let person = model.groupFace(item.id) {
                    if let photo = AvatarPhoto.image(person.photo) { photo.resizable().scaledToFill() }
                    else {
                        let initials = person.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
                        Text(initials).font(.system(size: size * 0.36, weight: .semibold, design: .rounded)).foregroundStyle(Color.text)
                            .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.surface2)
                    }
                } else {
                    Image(systemName: "number").font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(Color.textMuted)
                        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.surface2)
                }
            } else {
                BotTile(seed: item.bot.avatarSeed, photo: item.bot.avatarUrl, size: size, busy: item.working)
            }
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color.text.opacity(0.08), lineWidth: 0.5))
        .accessibilityHidden(true)
    }
}

/// A recent face on top: the face, a dot for what's new (amber "?" when it waits on you), the name under it.
private struct DMTileMac: View {
    let item: AppModel.SidebarItem
    @State private var hover = false
    var body: some View {
        VStack(spacing: 5) {
            DMFaceMac(item: item, size: 44)
                .overlay(alignment: .topTrailing) {
                    if item.waiting != nil {
                        Image(systemName: "questionmark").font(.system(size: 8, weight: .heavy)).foregroundStyle(Color.bg)
                            .frame(width: 16, height: 16).background(Circle().fill(Color.warning))
                            .overlay(Circle().stroke(Color.bg, lineWidth: 2)).offset(x: 4, y: -4)
                    } else if item.unread {
                        Circle().fill(Color.unread).frame(width: 11, height: 11)
                            .overlay(Circle().stroke(Color.bg, lineWidth: 2)).offset(x: 3, y: -3)
                    }
                }
                .scaleEffect(hover ? 1.04 : 1)
            Text(item.title).textStyle(.caption).fontWeight(item.unread || item.waiting != nil ? .semibold : .regular)
                .foregroundStyle(Color.text).lineLimit(1).frame(width: 56)
        }
        .contentShape(Rectangle())
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .help(item.title)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([item.title, item.waiting.map { "esperando você: \($0)" }, item.unread ? "não lida" : nil].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }
}

/// A DM row, Slack's density at the Mac's size: the face, the name and when, the last thing said under it (amber when
/// it waits on you), the count of what's new on the right.
private struct DMRowMac: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    let selected: Bool
    @State private var hover = false
    var body: some View {
        let hot = item.unread || item.waiting != nil
        let said = (item.waiting ?? item.previewLine).trimmingCharacters(in: .whitespacesAndNewlines)
        let isChannel = item.isGroup && !model.isGuest(item.id)
        let name = isChannel ? "# " + (item.conversation.title.map(ChannelName.display) ?? item.title) : item.title
        let shown = said.isEmpty ? (item.isGroup ? "Nenhuma mensagem ainda" : item.bot.label ?? "Bot") : said
        HStack(spacing: Space.sm) {
            DMFaceMac(item: item, size: 34)
            VStack(alignment: .leading, spacing: 1) {
                HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                    Text(name).textStyle(.body).fontWeight(hot ? .semibold : .medium).foregroundStyle(Color.text).lineLimit(1)
                    Spacer(minLength: Space.xs)
                    if let at = item.conversation.lastMessageAt {
                        Text(ListTime.short(at, compact: true)).textStyle(.caption).monospacedDigit()
                            .foregroundStyle(hot ? Color.text : Color.textSubtle)
                    }
                }
                HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                    Text(shown).textStyle(.small)
                        .foregroundStyle(item.waiting != nil ? Color.warning : item.unread ? Color.text : Color.textMuted)
                        .lineLimit(1).truncationMode(.tail)
                    Spacer(minLength: Space.xs)
                    if hot {
                        Text(ChannelName.count(max(item.unreadCount, 1))).font(.system(size: 10, weight: .bold)).monospacedDigit()
                            .foregroundStyle(item.waiting != nil ? Color.bg : Color.onAccent)
                            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 16)
                            .background(Capsule().fill(item.waiting != nil ? Color.warning : Color.unread))
                            .fixedSize()
                    }
                }
            }
        }
        .padding(.horizontal, Space.xs + 2).padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
            .fill(selected ? Color.surface2 : hover ? Color.surfaceHover.opacity(0.6) : .clear))
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([name, item.waiting.map { "esperando você: \($0)" } ?? (said.isEmpty ? nil : said), item.unread ? "não lida" : nil]
            .compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}
