// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// S10: Cmd+K. One list for everything: your Bots and groups, messages that mention the words,
/// and actions (new Bot, new group, theme, the computer). Arrows move, Return opens, Esc closes.
struct SearchPalette: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @State private var query = ""
    @State private var selection = 0
    @State private var filter = Filter.all

    /// Like the iPhone's: everything, or one kind of thing (Tab moves to the next).
    enum Filter: String, CaseIterable { case all = "Tudo", messages = "Mensagens", bots = "Bots", groups = "Equipes", files = "Arquivos", routines = "Rotinas" }
    @FocusState private var focused: Bool
    /// The last ~10 searches, newest first (one per line), kept when one is used: the iPhone's, on this Mac.
    @AppStorage("recentSearches") private var recentSaved = ""
    private var recentSearches: [String] { recentSaved.split(separator: "\n").map(String.init) }
    private func remember(_ q: String) {
        let q = q.trimmingCharacters(in: .whitespacesAndNewlines)
        guard q.count >= 2 else { return }
        recentSaved = ([q] + recentSearches.filter { $0.caseInsensitiveCompare(q) != .orderedSame }).prefix(10).joined(separator: "\n")
    }

    struct Item: Identifiable {
        let id: String
        let title: String
        let subtitle: String
        let icon: Icon
        var checked = false
        /// The group it's listed under before you type ("Buscas recentes"); a header shows where it changes.
        var section: String? = nil
        /// A recent search: it fills the field instead of closing the palette.
        var refills = false
        let run: () -> Void
        enum Icon { case bot(Bot), group([Bot]), symbol(String), ask(Bot) }
    }

    /// Before you type (14/11, as the iPhone's Buscar): ask your main Bot, the last searches, the newest files, then the
    /// conversations you opened last. The arrows and Return go through them like any result.
    private var suggestions: [Item] {
        var out: [Item] = []
        if let main = model.primaryBot, let chat = model.directConversation(of: main.id) {
            out.append(Item(id: "ask", title: "Perguntar ao \(main.name)", subtitle: "Pergunte o que quiser, numa conversa só com ele.",
                            icon: .ask(main)) { model.selectedConversationId = chat.id })
        }
        for q in recentSearches.prefix(3) {
            out.append(Item(id: "recent-\(q)", title: q, subtitle: "", icon: .symbol("clock.arrow.circlepath"), section: "Buscas recentes", refills: true) {
                query = q
            })
        }
        for f in model.files.values.filter({ !$0.isVoiceMessage }).sorted(by: { $0.createdAt > $1.createdAt }).prefix(3) {
            let owner = f.botId.flatMap { model.bots[$0]?.name } ?? "Você"
            out.append(Item(id: "file-\(f.id)", title: f.name, subtitle: "\(owner) · \(f.createdAt.formatted(.relative(presentation: .named).locale(Locale(identifier: "pt_BR"))))",
                            icon: .symbol("doc"), section: "Arquivos recentes") { model.open(f) })
        }
        // The chats you read last (reading one is opening it), then the latest to move; folders and teams' containers aside.
        let chats = model.sidebar.filter { !$0.conversation.isFolder && !$0.conversation.isContainer }.sorted {
            let (a, b) = ($0.conversation.lastReadAt ?? .distantPast, $1.conversation.lastReadAt ?? .distantPast)
            if a != b { return a > b }
            return ($0.conversation.lastMessageAt ?? .distantPast) > ($1.conversation.lastMessageAt ?? .distantPast)
        }.prefix(5)
        for item in chats {
            let line = (item.waiting ?? item.previewLine).replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
            let title = item.isGroup ? "# " + (item.conversation.title.map(ChannelName.display) ?? item.title) : item.title
            out.append(Item(id: "chat-\(item.id)", title: title, subtitle: line.isEmpty ? (item.isGroup ? "Canal" : item.bot.label ?? "Bot") : line,
                            icon: item.isGroup ? .group(item.members) : .bot(item.bot), section: "Conversas recentes") {
                model.selectedConversationId = item.id
            })
        }
        return out
    }

    private var items: [Item] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        if q.isEmpty && filter == .all { return suggestions }
        func match(_ s: String) -> Bool { q.isEmpty || AppModel.searchKey(s).contains(AppModel.searchKey(q)) || s.lowercased().contains(q) }
        var out: [Item] = []
        let all = filter == .all
        if all || filter == .bots {
        for bot in model.searchBots(q) {
            out.append(Item(id: "bot-\(bot.id)", title: bot.name, subtitle: bot.description.isEmpty ? (bot.hidden ? "Bot oculto" : "Bot") : bot.description,
                            icon: .bot(bot)) { model.openBot(bot.id) })
        }
        }
        if all || filter == .groups {
        for conv in model.conversations.values where conv.kind == "group" {
            let members = model.members(conv)
            let title = AppModel.groupTitle(conv, members)
            if match(title) { out.append(Item(id: "group-\(conv.id)", title: title, subtitle: "Equipe", icon: .group(members)) { model.selectedConversationId = conv.id }) }
        }
        }
        if all && !q.isEmpty || filter == .files {
            for f in model.files.values.sorted(by: { $0.createdAt > $1.createdAt }) where match(f.name) {
                let owner = f.botId.flatMap { model.bots[$0]?.name } ?? "Você"
                out.append(Item(id: "file-\(f.id)", title: f.name, subtitle: "Arquivo · \(owner) · \(f.createdAt.formatted(.relative(presentation: .named).locale(Locale(identifier: "pt_BR"))))",
                                icon: .symbol("doc")) { model.open(f) })
                if out.count > 60 { break }
            }
        }
        if all && !q.isEmpty || filter == .routines {
            for r in model.routines.values.sorted(by: { $0.name < $1.name }) where match(r.name) || match(r.instructions) {
                let bot = model.bots[r.botId]
                out.append(Item(id: "routine-\(r.id)", title: r.name, subtitle: "Rotina · \(bot?.name ?? "Bot") · \(r.enabled ? "ligada" : "pausada")",
                                icon: .symbol("clock.arrow.circlepath")) {
                    if let c = model.directConversation(of: r.botId) { model.selectedConversationId = c.id; model.showPanel = true }
                })
            }
        }
        guard all || filter == .messages else { return out }
        let actions: [Item] = [
            Item(id: "new-bot", title: "Novo Bot", subtitle: "Ações", icon: .symbol("plus")) { model.showNewBot = true },
            Item(id: "new-group", title: "Novo canal", subtitle: "Ações", icon: .symbol("number")) {
                model.newGroupFolder = model.openServer?.id; model.newGroupChannel = true; model.showNewGroup = true
            },
            Item(id: "connectors", title: "Conectar apps", subtitle: "Ações", icon: .symbol("puzzlepiece.extension")) { model.showConnectors = true },
            Item(id: "computer", title: model.computer.phase == .awake ? "Computador: pôr para dormir" : "Computador: ligar",
                 subtitle: "Computador dos Bots", icon: .symbol("desktopcomputer")) {
                if model.computer.phase == .awake { model.computer.sleep() } else { model.computer.wake() }
            },
        ] + AppModel.localExecutionModes.map { m in
            Item(id: "exec-\(m.id)", title: "Comandos no Mac: \(m.label)", subtitle: "Computador", icon: .symbol("terminal"),
                 checked: model.localExecution == m.id) { model.requestLocalExecution(m.id) }
        } + AppModel.Appearance.allCases.map { a in
            Item(id: "theme-\(a.rawValue)", title: "Tema: \(a.label)", subtitle: "Aparência", icon: .symbol(a.symbol),
                 checked: model.appearance == a) { model.appearance = a }
        }
        if all { out += actions.filter { match($0.title) || match($0.subtitle) } }
        // Messages: only when there's something to look for.
        if q.count >= 2 {
            let hits = model.messages.values
                .filter { ($0.kind == "text" || $0.kind == "handoff") && $0.payload["hidden"] == nil && $0.body.lowercased().contains(q) }
                .sorted { $0.createdAt > $1.createdAt }.prefix(12)
            for m in hits {
                guard let conv = model.conversations[m.conversationId] else { continue }
                let who = m.authorKind == "user" ? "Você" : m.authorBotId.flatMap { model.bots[$0]?.name } ?? "Bot"
                let place = conv.kind == "group" ? AppModel.groupTitle(conv, model.members(conv)) : (conv.botIds.first.flatMap { model.bots[$0]?.name } ?? "")
                out.append(Item(id: "msg-\(m.id)", title: Self.snippet(m.body, around: q), subtitle: "\(who) em \(place) · \(m.createdAt.formatted(.relative(presentation: .named).locale(Locale(identifier: "pt_BR"))))",
                                icon: .symbol("text.bubble")) { model.selectedConversationId = conv.id })
            }
        }
        return out
    }

    var body: some View {
        let list = items
        ZStack {
            // A light dim, not a blackout: the app stays readable behind the palette (Alex, 14/11; it was 72%).
            // A bit more in dark, where the palette's grey sits close to the window's.
            Color.black.opacity(scheme == .dark ? 0.45 : 0.35).ignoresSafeArea().onTapGesture { close() }.accessibilityHidden(true)
            VStack(spacing: 0) {
                HStack(spacing: Space.xs) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Color.textMuted)
                    TextField("Buscar", text: $query)
                        .textFieldStyle(.plain).textStyle(.body).focused($focused)
                        .onSubmit { run(list, selection) }
                        .onChange(of: query) { selection = 0 }
                        .onKeyPress(.downArrow) { selection = min(selection + 1, max(list.count - 1, 0)); return .handled }
                        .onKeyPress(.upArrow) { selection = max(selection - 1, 0); return .handled }
                        .onExitCommand { close() }
                        .onKeyPress(.tab) {
                            let all = Filter.allCases, i = all.firstIndex(of: filter)!
                            filter = all[(i + 1) % all.count]; selection = 0
                            return .handled
                        }
                }
                .padding(.horizontal, Space.md).frame(height: 44)
                HStack(spacing: Space.xxs) {
                    ForEach(Filter.allCases, id: \.self) { f in
                        Button(f.rawValue) { filter = f; selection = 0; focused = true }
                            .buttonStyle(BotButtonStyle(filter == f ? .secondary : .ghost, size: .sm))
                            .accessibilityAddTraits(filter == f ? .isSelected : [])
                    }
                    Spacer()
                }
                .padding(.horizontal, Space.sm).padding(.bottom, Space.xs)
                Divider().overlay(Color.border)
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 0) {
                            ForEach(Array(list.enumerated()), id: \.element.id) { i, item in
                                if let section = item.section, i == 0 || list[i - 1].section != section {
                                    Text(section).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.horizontal, Space.sm).padding(.top, Space.sm + 2).padding(.bottom, Space.xxs)
                                        .accessibilityAddTraits(.isHeader)
                                }
                                row(item, selected: i == selection).id(i)
                                    .onTapGesture { run(list, i) }
                                    .onHover { if $0 { selection = i } }
                            }
                            if list.isEmpty {
                                Text("Nada encontrado").textStyle(.small).foregroundStyle(Color.textSubtle).padding(Space.lg)
                            }
                        }
                        .padding(Space.xs)
                    }
                    .onChange(of: selection) { proxy.scrollTo(selection) }
                }
                .frame(maxHeight: 440)
                // As tall as what's listed: a short list left an empty slab under it.
                .fixedSize(horizontal: false, vertical: true)
            }
            .frame(width: 560)
            .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg).stroke(Color.border, lineWidth: 1))
            .compositingGroup().elevation(Elevation.modal)
            .frame(maxHeight: .infinity, alignment: .center)
        }
        .dialogModal()
        .onAppear { focused = true }
    }

    @ViewBuilder private func row(_ item: Item, selected: Bool) -> some View {
        if case .ask(let main) = item.icon { askRow(item, main: main, selected: selected) } else { plainRow(item, selected: selected) }
    }

    /// The one thing only Bots has here leads: a block in the main Bot's colour (the iPhone's, 14/11).
    private func askRow(_ item: Item, main: Bot, selected: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
        return HStack(spacing: Space.sm + 2) {
            BotTile(seed: main.avatarSeed, photo: main.avatarUrl, size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                Text(item.subtitle).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            }
            Spacer(minLength: 0)
            Image(systemName: "arrow.up.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(BotHue.inkColor(for: main.avatarSeed))
        }
        .padding(.horizontal, Space.sm + 2).frame(height: 52)
        .background(shape.fill(BotHue.color(for: main.avatarSeed).opacity(selected ? 0.2 : 0.12)))
        .padding(.bottom, Space.xxs)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    private func plainRow(_ item: Item, selected: Bool) -> some View {
        HStack(spacing: Space.sm) {
            Group {
                switch item.icon {
                case .bot(let b): BotAvatar(name: b.name, seed: b.avatarSeed, size: 26, photo: b.avatarUrl)
                case .group(let members): GroupAvatar(members: members.map { ($0.name, $0.avatarSeed) }, person: AppModel.myName, personPhoto: AppModel.myPhoto, size: 26)
                case .symbol(let s): Image(systemName: s).foregroundStyle(Color.textMuted).frame(width: 26, height: 26)
                case .ask(let b): BotTile(seed: b.avatarSeed, photo: b.avatarUrl, size: 26)
                }
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).textStyle(.body).foregroundStyle(Color.text).lineLimit(1)
                if !item.subtitle.isEmpty { Text(item.subtitle).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
            }
            Spacer()
            if item.checked { Image(systemName: "checkmark").foregroundStyle(Color.textMuted) }
        }
        .padding(.horizontal, Space.sm).frame(height: item.subtitle.isEmpty ? 34 : 46)
        .background(RoundedRectangle(cornerRadius: Radius.sm).fill(selected ? Color.surface2 : .clear))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    private func run(_ list: [Item], _ i: Int) {
        guard list.indices.contains(i) else { return }
        if list[i].refills { list[i].run(); focused = true; return }
        remember(query)
        close()
        list[i].run()
    }

    private func close() { model.showSearch = false }

    /// The part of a message around the words you looked for.
    static func snippet(_ body: String, around q: String) -> String {
        let flat = body.replacingOccurrences(of: "\n", with: " ")
        guard let r = flat.range(of: q, options: .caseInsensitive) else { return String(flat.prefix(90)) }
        let start = flat.index(r.lowerBound, offsetBy: -30, limitedBy: flat.startIndex) ?? flat.startIndex
        let text = String(flat[start...].prefix(90))
        return (start > flat.startIndex ? "…" : "") + text
    }
}
