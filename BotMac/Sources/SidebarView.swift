// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import UniformTypeIdentifiers
import BotKitUI

struct SidebarView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Teams opened to show their Bots (⌄ beside the row).
    @State private var expandedTeams: Set<String> = []
    /// Sections folded with their ⌄ ("groups", "bots"), kept between launches.
    @State private var folded: Set<String> = []
    /// The section a Bot is being dragged over, and the section whose name is being dragged (Alex, 30/10).
    @State private var dropTarget: String?
    @State private var draggingSection: String?
    @AppStorage("sidebarFolded") private var foldedSaved = ""
    /// Rows on screen now (for the "não lidas" pill).
    @State private var onScreen: Set<String> = []
    /// One list: Canais, your folders, then Bots. The chips over it (Todos · Não lidas · Canais · Bots) left, and with
    /// them the Bots tab split by server (Alex, 13/11: "divide por canais e bots, mas ainda pode ter as pastas").
    private let filter = AppModel.ListFilter.all

    /// The rows the full list shows, top to bottom: the pinned ones, Canais unless folded, then the filter's
    /// sections that aren't folded. One builder for the "não lidas" pill and Conversa anterior / seguinte.
    static func shownRows(_ model: AppModel, filter: AppModel.ListFilter, folded: Set<String>) -> [AppModel.SidebarItem] {
        let channels = filter == .all && !model.bots.isEmpty && !folded.contains("channels") ? model.channelItems : []
        return model.listSections.pinned + channels + model.listRows(filter).filter { $0.title.isEmpty || !folded.contains($0.id) }.flatMap(\.items)
    }

    /// The chats in the list's order as it stands (the rail, or the full list with its saved filter and folds),
    /// without folders, which open rather than being chats.
    @MainActor static func chatOrder(_ model: AppModel) -> [String] {
        let rows: [AppModel.SidebarItem]
        if model.sidebarIsRail {
            rows = model.sidebar
        } else {
            let d = UserDefaults.standard
            let filter = AppModel.ListFilter.all
            let folded = Set((d.string(forKey: "sidebarFolded") ?? "").split(separator: ",").map(String.init))
            rows = shownRows(model, filter: filter, folded: folded)
        }
        var seen = Set<String>()
        return rows.filter { !$0.conversation.isFolder && seen.insert($0.id).inserted }.map(\.id)
    }

    /// Conversa anterior / seguinte (⌥⌘↑ / ⌥⌘↓): the next chat up or down the list; from none, the first or last.
    @MainActor static func step(_ model: AppModel, by delta: Int) {
        let ids = chatOrder(model)
        guard !ids.isEmpty else { return }
        guard let current = model.selectedConversationId, let i = ids.firstIndex(of: current) else {
            model.selectedConversationId = delta > 0 ? ids.first : ids.last
            return
        }
        let j = i + delta
        if ids.indices.contains(j) { model.selectedConversationId = ids[j] }
    }

    /// The selected chat brought into view when it changes from elsewhere (⌥⌘↑/↓, a notice, the search). The
    /// nil anchor scrolls the least, so a row already on screen stays put.
    private func reveal(_ id: String?, _ proxy: ScrollViewProxy) {
        guard let id else { return }
        let target = model.listSections.pinned.contains { $0.id == id } && !model.sidebarIsRail ? "pinned" : id
        withAnimation(reduceMotion ? nil : Motion.scroll) { proxy.scrollTo(target) }
    }

    /// "⌃ N não lidas" over the list (up) or "⌄ N" under it: unread chats out of sight that way.
    @ViewBuilder private func unreadPill(up: Bool, proxy: ScrollViewProxy) -> some View {
        let rows = Self.shownRows(model, filter: filter, folded: folded)
        let seen = rows.indices.filter { onScreen.contains(rows[$0].id) }
        let hidden: [AppModel.SidebarItem] = {
            guard let first = seen.first, let last = seen.last else { return [] }
            return (up ? Array(rows[..<first]) : Array(rows[(last + 1)...])).filter { $0.unread || $0.waiting != nil }
        }()
        // A Bot waiting on you out there comes first, in amber: "Precisa de atenção" (like Grok's Bots).
        let attention = hidden.filter { $0.waiting != nil }
        if !hidden.isEmpty {
            let pick = attention.isEmpty ? hidden : attention
            Button {
                let target = up ? pick.last! : pick.first!
                withAnimation(Motion.scroll) { proxy.scrollTo(target.pinned ? "pinned" : target.id, anchor: up ? .top : .bottom) }
            } label: {
                HStack(spacing: 3) {
                    Image(systemName: up ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .bold))
                    Text(!attention.isEmpty ? "Precisa de atenção" : hidden.count == 1 ? "1 não lida" : "\(hidden.count) não lidas").textStyle(.small).fontWeight(.semibold)
                }
                // The ink that reads on each fill in both themes: white was 2.5:1 on the dark theme's blue. On the blue,
                // the accent's own ink; "Precisa de atenção" has the one "esperando você" look: warning with the
                // background's ink (5.9:1 light, 10.8:1 dark; 10/11).
                .foregroundStyle(attention.isEmpty ? Color.onAccent : Color.bg).padding(.horizontal, 10).frame(height: 24)
                .background(Capsule().fill(attention.isEmpty ? Color.unread : Color.warning))
                .shadow(color: .black.opacity(0.25), radius: 5, y: 2)
            }
            .buttonStyle(.plain)
            .padding(.top, up ? Space.xs : 0)
            .accessibilityLabel(!attention.isEmpty ? (up ? "Precisa de atenção, acima" : "Precisa de atenção, abaixo") : up ? "\(hidden.count) não lidas acima" : "\(hidden.count) não lidas abaixo")
        }
    }

    /// What the + makes: a Bot or a channel (Alex, 14/11: no "Nova equipe", servers group the Bots now).
    private var createMenu: [AppMenuItem] {
        [.item("plus", "Novo Bot") { model.showNewBot = true },
         .item("number", "Novo canal") { newChannel() }]
    }

    // The sheets and dialogs hang on the sidebar whatever its width: on the full list only, the folded
    // rail's + opened a menu whose Novo Bot and Nova equipe opened nothing (Alex, 23/10).
    var body: some View {
        @Bindable var model = model
        return Group {
            // Folded: the servers alone, now that the narrow column is the servers' (Alex, 14/11: it showed the Bots).
            // A server picked there opens the list beside it. Signed out, the old rail of chats.
            if model.sidebarIsRail, model.connection != .signedOut {
                VStack(spacing: 0) {
                    serverRail
                    VStack(spacing: Space.sm) {
                        UpdateButton(updater: Updater.shared, open: { model.showUpdate = true }, opensLeft: false)
                        IconButton("square.grid.2x2", label: "Conectar aplicativos", size: 36) { model.showConnectors = true }
                        PluginButtons()
                        AccountButton()
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.bottom, Space.md)
                    .background(Color.sidebar)
                }
                .onChange(of: model.openServer?.id) { if model.sidebarIsRail { withAnimation(Motion.spring) { model.sidebarWidth = Layout.sidebarWidth } } }
            } else if model.sidebarIsRail { rail }
            else {
                // The servers' rail on the left of the list (12/11), like a tab strip of projects.
                HStack(spacing: 0) {
                    // A rail wide enough (98, its servers centred under) for the window's three buttons: the line from top to bottom no longer runs
                    // through the green one, and the servers are larger (Alex, 14/11).
                    if model.connection != .signedOut { serverRail; Rectangle().fill(Color.border).frame(width: 1) }
                    VStack(spacing: 0) {
                        full
                    }
                }
            }
        }
        .confirmSheet(item: $confirmDelete, title: { "Excluir \($0.name)?" }, message: { _ in "A conversa e o histórico deste Bot somem. Os arquivos na Biblioteca ficam." },
                      action: { _ in "Excluir" }) { model.deleteBot($0.id) }
        .confirmSheet(item: $confirmGroup, title: { model.isGuest($0.id) ? "Sair da equipe \($0.title)?" : "Excluir a equipe \($0.title)?" },
                      message: { model.isGuest($0.id) ? "Você deixa de ver a conversa. Para voltar, só com um convite novo." : "As mensagens da equipe somem. Os Bots e as conversas deles continuam." },
                      action: { model.isGuest($0.id) ? "Sair da equipe" : "Excluir equipe" }) { model.deleteGroup($0.id) }
        // It's a conversation underneath: what was said in it goes with it.
        .confirmSheet(item: $confirmFolder, symbol: "folder.badge.minus", title: { "Apagar o servidor “\($0.title ?? "")”?" },
                      message: { _ in "Os Bots e os canais dele voltam para Tudo e continuam com as conversas deles. O que estava escrito sobre o projeto some." },
                      action: { _ in "Apagar servidor" }) { f in
            if model.focusFolder == f.id { model.focusFolder = nil }
            model.deleteGroup(f.id)
        }
        .sheet(isPresented: $model.showNewGroup) { NewGroupSheet() }
        // A channel row's "Adicionar um Bot ao canal": the group's own members list, with its picker.
        .sheet(item: $addingTo) { c in
            PartSheet(title: "Adicionar ao canal", subtitle: "#\(ChannelName.display(model.conversations[c.id]?.title ?? model.title(of: c)))") {
                GroupMembers(conversation: model.conversations[c.id] ?? c) { bot in
                    addingTo = nil
                    model.selectedConversationId = model.directConversation(of: bot.id)?.id
                }
            }
        }
        .sheet(isPresented: $model.showNewBot) { NewBotSheet() }
        .sheet(isPresented: $model.showNewFolder) { ServerSheet() }
        .sheet(item: $editingServer) { ServerSheet(editing: $0) }
        .sheet(isPresented: $model.showSuggestIdea) { SuggestIdeaSheet(kind: .idea) }
        .sheet(isPresented: $model.showFeedback) { SuggestIdeaSheet(kind: .feedback) }
        .sheet(isPresented: $model.showBrainForMany) { BrainForManySheet() }
        .sheet(item: $versionsOf) { BotVersionsSheet(bot: $0) }
        .sheet(item: $editingBot) { DetailsPanel(bot: $0, editor: true) }
        // The app's sheet with its floating field, not the system's alert with a text field (10/11).
        .sheet(isPresented: .init(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            NameSheet(title: renaming?.isGroup == true ? "Renomear chat" : "Renomear Bot", field: "Nome", action: "Salvar",
                      text: $renameText, required: true, onCancel: { renaming = nil }) {
                let name = oneLine(renameText)
                if let item = renaming, !name.isEmpty {
                    if item.isGroup { model.renameGroup(item.id, name) } else { model.rename(item.bot.id, to: name) }
                }
                renaming = nil
            }
        }
    }

    /// Narrowed all the way: the conversations as avatars, and the essentials at the bottom.
    private var rail: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 52)   // the traffic lights' line
            ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: Space.xs) {
                    ForEach(model.sidebar.filter { !$0.conversation.isFolder }) { item in
                        RailItem(item: item, selected: item.id == model.selectedConversationId,
                                 primary: !item.isGroup && item.bot.id == model.primaryBot?.id) { model.selectedConversationId = item.id }
                            .appMenu(id: "conv-\(item.id)") { menu(for: item) }
                            .id(item.id)
                    }
                }
                .padding(.vertical, Space.xs)
            }
            .scrollIndicators(.hidden)
            .onChange(of: model.selectedConversationId) { _, id in reveal(id, proxy) }
            }
            .appMenuBackground(id: "list-empty") { listMenu }
            Spacer(minLength: 0)
            VStack(spacing: Space.sm) {
                UpdateButton(updater: Updater.shared, open: { model.showUpdate = true }, opensLeft: false)
                IconButton("plus", label: "Criar", size: 36) { model.showMenu(createMenu) }
                IconButton("square.grid.2x2", label: "Conectar aplicativos", size: 36) { model.showConnectors = true }
                PluginButtons()
                AccountButton()
            }
            .padding(.bottom, Space.md)
        }
        .frame(maxWidth: .infinity)
    }

    private var full: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Space.xs) {
                // Just past the traffic lights, which sit over the servers' rail.
                // Clear of the window's three buttons (they end ~78 pt in), like Discord's: the badge sat on the green one (Alex, 14/11).
                DevBadge().padding(.leading, model.connection != .signedOut ? max(Space.md, 86 - Layout.serverRail - 1) : 86)
                Spacer()
                if model.connection != .signedOut {
                    // What waits on you: the hand, back at the top now that the foot is your face and Conectar
                    // aplicativos again (Alex, 13/11).
                    WaitingCenterButton()
                    IconButton("magnifyingglass", label: "Buscar (⌘K)", size: 32) { model.showSearch = true }
                    // + offers Novo Bot and Nova equipe, as on the iPhone (Alex, 23/10: Pessoa1 couldn't find how to
                    // make a group; it was only a right click on the list's empty space).
                    IconButton("plus", label: "Criar", size: 32) { model.showMenu(createMenu) }
                }
            }
            // On the same line as the window's traffic lights (the title bar is hidden).
            .padding(.horizontal, Space.sm)
            .frame(height: 52)
            .padding(.bottom, Space.xs)

            // How things stand: "8 Bots · 2 esperando você". You and your menu are your face at the foot.
            if model.connection != .signedOut {
                ListSummary(name: nil, bots: model.myBots.filter { !$0.hidden }.count, waiting: model.waitingForYou.count)
                    .padding(.horizontal, Space.md + Space.sm).padding(.bottom, Space.sm)
            }

            if case .offline = model.connection, !model.bots.isEmpty {
                InlineError("Sem conexão com o agente. Tentando de novo…") { model.connect() }
                    .padding(.horizontal, Space.md).padding(.bottom, Space.sm)
            }

            // A server open: its name and what the project is on top; the list below is only its channels and Bots.
            if let f = model.openServer {
                // No coloured band on the Mac (Alex, 14/11: "isso ficou ruim"): the name and what it's about, plain.
                ServerHeader(model.serverEntry(f)) { editingServer = f }
                    .padding(.horizontal, Space.md).padding(.bottom, Space.sm)
                    .appMenu(id: "server-head-\(f.id)") { folderMenu(f) }
            }
            ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Space.xxs) {
                  // No server open: DMs, as the iPhone's tab (Alex, 14/11).
                  if model.openServer == nil && model.connection != .signedOut && !model.bots.isEmpty {
                    SidebarDMs(menu: { menu(for: $0) })
                  } else {
                    // Like the iPhone: what you pinned on top, big, side by side, under every filter; then the
                    // filter's list (only Bots has sections: its folders and Sem pasta, each folding).
                    let layout = (pinned: model.listSections.pinned, sections: model.listRows(filter))
                    // Fixados as rows under their own header, as on the iPhone (it was a big card, side by side).
                    if !layout.pinned.isEmpty {
                        Button {
                            withAnimation(.easeOut(duration: Motion.fast)) { if folded.contains("pinned") { folded.remove("pinned") } else { folded.insert("pinned") } }
                            foldedSaved = folded.sorted().joined(separator: ",")
                        } label: {
                            ListSectionLabel("Fixados", folded: folded.contains("pinned"), count: layout.pinned.count, density: .compact)
                        }
                        .buttonStyle(.plain)
                        .id("pinned")
                        if !folded.contains("pinned") {
                            ForEach(layout.pinned) { item in listItem(item) }
                        }
                    }
                    if filter == .all && !model.bots.isEmpty { channelSection }
                    if layout.sections.allSatisfy(\.items.isEmpty) && layout.sections.allSatisfy({ $0.folder == nil }) && !(filter == .all && !model.channelItems.isEmpty) {
                        Group {
                            switch filter {
                            case .unread: InlineEmpty("Tudo lido.")
                            case .teams: InlineEmpty("Nenhum canal ainda. ", link: "Crie um canal", after: " para cada assunto, com os Bots que cuidam dele.") { newChannel() }
                            // The DMs with every Bot in a server: say where they are, not "Nenhum Bot ainda".
                            default:
                                if model.openServer == nil && !model.myBots.isEmpty {
                                    InlineEmpty("Nenhuma conversa fora dos servidores. Os Bots e canais de cada servidor ficam nele. ", link: "Novo Bot", after: "") { model.showNewBot = true }
                                } else {
                                    InlineEmpty("Nenhum Bot ainda. ", link: "Crie o primeiro", after: " e diga o que ele faz por você.") { model.showNewBot = true }
                                }
                            }
                        }
                        .padding(.vertical, Space.xs)
                    }
                    // An empty section with no folder behind it (the DMs with nothing out of a server) shows no header.
                    ForEach(layout.sections.filter { !$0.items.isEmpty || $0.folder != nil }) { s in
                        if !s.title.isEmpty {
                        Button {
                            withAnimation(.easeOut(duration: Motion.fast)) { if folded.contains(s.id) { folded.remove(s.id) } else { folded.insert(s.id) } }
                            foldedSaved = folded.sorted().joined(separator: ",")
                        } label: {
                            ListSectionLabel(s.title, folded: folded.contains(s.id), count: s.items.count, density: .compact, addRoom: Self.botsSection(s.id))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(folded.contains(s.id) ? "Mostrar \(s.title)" : "Esconder \(s.title)")
                        // Novo Bot is the "+" on the Bots header (13/11), not a row at the end of the list.
                        .overlay(alignment: .bottomTrailing) { if Self.botsSection(s.id) { SectionAddButton("Novo Bot", density: .compact) { newBot() } } }
                        // A folder's header: its menu (a work table, rename, delete…); Sem pasta's, the list's own
                        // (an empty one showed a blank strip, Alex 30/10).
                        .appMenu(id: "section-\(s.id)") { s.folder.map { folderMenu($0) } ?? listMenu }
                        .background(RoundedRectangle(cornerRadius: Radius.sm).fill(dropTarget == s.id ? Color.accent.opacity(0.14) : .clear))
                        .onDrop(of: [.text], delegate: MoveDrop(over: { targeted(s, $0) }, drop: { _ = dropped($0, on: s) }))
                        // A folder's name dragged onto another section's: the folders change places, and the others make
                        // room while it's dragged.
                        .draggable(startDrag(section: s.id)) { Text(s.title).textStyle(.caption).fontWeight(.semibold).padding(Space.xs).background(Capsule().fill(Color.surface)) }
                        }
                        if s.title.isEmpty || !folded.contains(s.id) {
                            if s.folder != nil && s.items.isEmpty {
                                InlineEmpty("Nenhum Bot aqui. Arraste um Bot para cá ou ", link: "crie um Bot neste servidor", after: ".") {
                                    model.newBotFolder = s.folder?.id; model.showNewBot = true
                                }
                            }
                            ForEach(s.items) { item in
                                listItem(item)
                                    .onDrop(of: [.text], delegate: MoveDrop(over: { targeted(s, $0) }, drop: { _ = dropped($0, on: s) }))
                            }
                        }
                    }
                  }
                }
                .onAppear { folded = Set(foldedSaved.split(separator: ",").map(String.init)) }
                .padding(.horizontal, Space.sm)
                // Under Canais, Novo canal last, the same way.
                if filter == .teams && !model.bots.isEmpty {
                    NewBotRow("Novo canal", density: .compact) { newChannel() }
                        .padding(.horizontal, Space.sm).padding(.top, Space.xxs).padding(.bottom, Space.sm)
                }
            }
            .appMenuBackground(id: "list-empty") { listMenu }
            .bulkList(bulk)
            .onChange(of: model.listRows(filter).flatMap(\.items).filter { !$0.isGroup }.map(\.id), initial: true) { _, ids in bulk.order = ids }
            // "⌃ 3 não lidas" / "⌄ 2": unread chats above or below what you see (like Grok's Bots); a click goes to the nearest.
            .overlay(alignment: .top) { unreadPill(up: true, proxy: proxy) }
            .onChange(of: model.selectedConversationId) { _, id in reveal(id, proxy) }
            .overlay(alignment: .bottom) { unreadPill(up: false, proxy: proxy).padding(.bottom, Space.xs) }
            }
            Spacer(minLength: 0)
            if bulk.active || bulk.batch != nil || bulk.failure != nil {
                VStack(alignment: .leading, spacing: Space.xs) {
                    UndoStackToast(bulk)
                    if bulk.active {
                        BulkHeader(bulk, title: "Bots", count: 0)
                        BulkActionBar(bulk, actions: [
                            BulkAction("Mover para…", menu: moveMenu()),
                            BulkAction("Ocultar \(bulk.selected.count)", role: .primary) { hideSelected() },
                        ])
                    }
                }
                .padding(.horizontal, Space.md).padding(.top, Space.xs)
                .transition(.slide(from: .bottom, reduce: reduceMotion))   // only fades with Reduzir movimento
            }
            HStack(spacing: Space.sm) {
                // You, your face beside Conectar aplicativos, as it was (Alex, 13/11: "deixa a parte de baixo como antes").
                if model.connection != .signedOut { AccountButton() }
                ConnectAppsButton()
                PluginButtons()
                UpdateButton(updater: Updater.shared) { model.showUpdate = true }
            }
            .motion(Motion.spring, value: Updater.shared.state)
            // Same margin on both sides: the pill runs to the sidebar's right edge.
            .padding(.horizontal, Space.md + 2).padding(.vertical, Space.md)
        }
    }

    @State private var renaming: AppModel.SidebarItem?
    /// Picking several Bots (right click › Selecionar, or ⌘-click): Mover para… and Ocultar, with the notice and
    /// Desfazer. Never delete here: that stays one at a time (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()
    /// Editar Bot: its name, instructions, brain, skills, memory, routines, usage and access (DetailsPanel editor).
    @State private var editingBot: Bot?
    @State private var renameText = ""
    @State private var confirmDelete: Bot?
    @State private var versionsOf: Bot?
    @State private var confirmGroup: AppModel.SidebarItem?
    @State private var confirmFolder: Conversation?
    /// Editar servidor (its tile's, header's or section's menu).
    @State var editingServer: Conversation?
    /// The server tile a Bot or a channel is being dragged over.
    @State var dropServer: String?
    /// The channel a row's "Adicionar um Bot ao canal" opened.
    @State private var addingTo: Conversation?
}

extension SidebarView {
    /// Saves a Bot as a .bots file (who it is and its skills; no memories or chats) to send to someone.
    private struct RowKey: Equatable { let item: AppModel.SidebarItem; let selected: Bool; let idle: Date?; let open: Bool; let primary: String? }

    /// One row of the list, redrawn only when its own row changes: opening a chat redrew every row of the list
    /// (Alex, 22/10). What depends on the open chat is worked out here, outside the row.
    @ViewBuilder private func listItem(_ item: AppModel.SidebarItem) -> some View {
        let selected = item.id == model.selectedConversationId
        let idle = model.idleSince(item)
        let open = item.conversation.isFolder && expandedTeams.contains(item.id)
        SkipUnchanged(key: RowKey(item: item, selected: selected, idle: idle, open: open, primary: model.primaryBot?.id)) {
            conversationRow(item, selected: selected, idle: idle)
        }
        .equatable()
        .modifier(Pickable(item: item, bulk: bulk))
        // Drag a Bot or a team to another folder: onto its name or any of its rows (Alex, 30/10).
        .draggable(startDrag(row: item.id)) { SidebarDragPreview(item: item) }
        .id(item.id)
        .onAppear { onScreen.insert(item.id) }.onDisappear { onScreen.remove(item.id) }
    }

    /// Novo canal: the new-group sheet, worded as a channel (a name, a topic, who joins).
    /// With a server open, the new channel's Bots are that server's.
    private func newChannel() { model.newGroupFolder = model.openServer?.id; model.newGroupChannel = true; model.showNewGroup = true }
    /// The sections named "Bots" (under Todos, in Tudo or in a server): their header carries Novo Bot's "+".
    static func botsSection(_ id: String) -> Bool { id == "all" || id == "server-bots" }
    /// With a server open, the new Bot starts in it.
    private func newBot() { model.newBotFolder = model.openServer?.id; model.showNewBot = true }

    /// Canais, on top of Todos (12/11): the group conversations as channels, folding like the other sections, the
    /// empty line written inside it, and Novo canal as a + on its header.
    @ViewBuilder private var channelSection: some View {
        let channels = model.channelItems
        Button {
            withAnimation(.easeOut(duration: Motion.fast)) { if folded.contains("channels") { folded.remove("channels") } else { folded.insert("channels") } }
            foldedSaved = folded.sorted().joined(separator: ",")
        } label: {
            ListSectionLabel("Canais", folded: folded.contains("channels"), count: channels.count, density: .compact, addRoom: true)
        }
        .buttonStyle(.plain)
        // Novo canal is the "+" on the header (13/11), there also when the section is folded or empty.
        .overlay(alignment: .bottomTrailing) { SectionAddButton("Novo canal", density: .compact) { newChannel() } }
        .appMenu(id: "section-channels") { [.item("number", "Novo canal") { newChannel() }] }
        if !folded.contains("channels") {
            if channels.isEmpty {
                InlineEmpty("Nenhum canal ainda. ", link: "Crie um canal", after: " para cada assunto, com os Bots que cuidam dele.") { newChannel() }
            }
            ForEach(channels) { item in listItem(item) }
        }
    }

    @ViewBuilder private func conversationRow(_ item: AppModel.SidebarItem, selected: Bool, idle: Date?) -> some View {
        let team = item.conversation.isContainer
        let folder = item.conversation.isFolder
        let open = expandedTeams.contains(item.id)
        if item.isGroup && !folder {
            // A group conversation is a channel (12/11): # and its name, the count of what's new, and on hover add a Bot
            // and its settings. A tap opens it; the two buttons take their own clicks.
            let guest = model.isGuest(item.id)
            ChannelRow(item.conversation.title ?? item.title, slug: item.conversation.title != nil,
                       unread: item.unread ? max(item.unreadCount, 1) : 0, waiting: item.waiting,
                       working: model.workingSeed(item).map { BotHue.color(for: $0) }, selected: selected, pinned: item.pinned,
                       said: item.preview, author: item.author,
                       onAddBot: guest && !model.canBringBots(item.id) ? nil : { addingTo = item.conversation },
                       onSettings: { model.selectedConversationId = item.id; model.showPanel = true })
                .density(.compact)
                .onTapGesture { model.selectedConversationId = item.id }
                .accessibilityAction { model.selectedConversationId = item.id }
                .appMenu(id: "conv-\(item.id)") { menu(for: item) }
        } else {
        VStack(spacing: 2) {
            // A real Button (not onTapGesture), so VoiceOver and the keyboard can open the conversation.
            // A folder isn't a chat: a click opens or closes it.
            Button {
                if folder { withAnimation(.easeOut(duration: Motion.fast)) { if open { expandedTeams.remove(item.id) } else { expandedTeams.insert(item.id) } } }
                else { model.selectedConversationId = item.id }
            } label: {
                // Two layers (12/11): the name and time, then what it's doing, what it wants or its role. The brain's
                // logo left the row; its menu is in the right click (Cérebro).
                BotRow(item.title, face: rowFace(item, team: team), status: rowStatus(item),
                       role: item.isGroup || !item.preview.isEmpty ? nil : item.bot.label, preview: item.preview,
                       selected: selected, unread: item.unread, pinned: item.pinned)
                .dozing(since: idle)
                .summarized(item.summarized)
                .leads(!item.isGroup && model.leadsTeam(item.bot.id))
            }
            .buttonStyle(.plain)
            .appMenu(id: "conv-\(item.id)") { folder ? folderMenu(item.conversation) : menu(for: item) }
        }
        }
    }

    private func rowFace(_ item: AppModel.SidebarItem, team: Bool) -> BotRow.Face {
        guard item.isGroup else { return .bot(seed: item.bot.avatarSeed, photo: item.bot.avatarUrl) }
        let face = model.groupFace(item.id)
        return .group(members: (team ? model.teamAvatar(item.conversation) : item.members).map { ($0.name, $0.avatarSeed) },
                      person: face?.name ?? AppModel.myName, photo: face?.photo, personFirst: face != nil)
    }
    /// Waiting for you first, then a newborn, then working (its preview is what it's doing then).
    private func rowStatus(_ item: AppModel.SidebarItem) -> BotRow.Status {
        if let w = item.waiting { return .waiting(w) }
        if !item.isGroup && model.isArriving(item.bot.id) { return .arriving }
        return item.working ? .working(item.preview) : .idle
    }

    /// The picked chats' Bots.
    private var pickedBots: [Bot] {
        bulk.order.filter(bulk.selected.contains).compactMap { id in model.conversations[id]?.botIds.first.flatMap { model.bots[$0] } }
    }

    /// Hidden now (out of the list, as the menu's Ocultar); Desfazer shows them again.
    private func hideSelected() {
        let bots = pickedBots
        for b in bots { model.setHidden(b.id, true) }
        bulk.applied(label: bots.count == 1 ? "1 Bot oculto" : "\(bots.count) Bots ocultos", titles: bots.map(\.name)) { _ in
            for b in bots { model.setHidden(b.id, false) }
        }
    }

    /// What a dragged section's name carries, apart from a Bot's or a team's conversation id.
    static let sectionTag = "section:"
    /// What a drag carries, read when it starts: which section's name is moving (none for a Bot or a team). A drag let go
    /// outside leaves it set, harmless: only another drag's targeting reads it, and every drag sets it when it starts.
    private func startDrag(section: String) -> String { draggingSection = section; return Self.sectionTag + section }
    private func startDrag(row: String) -> String { draggingSection = nil; return row }
    /// Over a section: a dragged Bot lights it up; a dragged section's name takes its place right away, the others
    /// sliding to make room.
    private func targeted(_ s: AppModel.ListSection, _ over: Bool) {
        if let moving = draggingSection {
            if over, moving != s.id { withAnimation(Motion.spring) { model.placeSection(moving, at: s.id) } }
        } else {
            dropTarget = over ? s.id : (dropTarget == s.id ? nil : dropTarget)
        }
    }
    /// Bots and teams dropped on a section: into that folder (none: Sem pasta), sliding there. A section's name: it's
    /// already in place (targeted), it only lands.
    private func dropped(_ ids: [String], on section: AppModel.ListSection) -> Bool {
        dropTarget = nil
        if let tag = ids.first(where: { $0.hasPrefix(Self.sectionTag) }) {
            withAnimation(Motion.spring) {
                model.placeSection(String(tag.dropFirst(Self.sectionTag.count)), at: section.id)
                draggingSection = nil
            }
            return true
        }
        let folder = section.folder
        withAnimation(Motion.spring) { move(ids, into: folder) }
        return ids.contains { id in model.sidebar.contains { $0.id == id && !$0.conversation.isFolder } }
    }
    func move(_ ids: [String], into folder: Conversation?) {
        let items = ids.compactMap { id in model.sidebar.first { $0.id == id } }.filter { !$0.conversation.isFolder }
        for item in items {
            if item.isGroup {
                let team = item.conversation, from = model.folder(ofTeam: team)
                if let folder { if from?.id != folder.id { model.moveTeamToFolder(team, folder.id) } }
                else if let from { model.removeTeamFromFolder(team, from.id) }
            } else {
                let from = model.folder(of: item.bot.id)
                if let folder { if from?.id != folder.id { model.moveToFolder(item.bot.id, folder.id) } }
                else if let from { model.removeFromFolder(item.bot.id, from.id) }
            }
        }
    }

    /// Every folder, and out of the folder they're in; Desfazer puts each Bot back where it was.
    private func moveMenu() -> [(label: String, run: () -> Void)] {
        var out: [(label: String, run: () -> Void)] = model.folders.map { f in (f.title ?? "Pasta", { move(to: f.id) }) }
        out.append(("Sem servidor", { move(to: nil) }))
        return out
    }
    private func move(to folder: String?) {
        let bots = pickedBots
        let before = Dictionary(uniqueKeysWithValues: bots.map { ($0.id, model.folder(of: $0.id)?.id) })
        for b in bots {
            if let folder { model.moveToFolder(b.id, folder) } else if let from = before[b.id] ?? nil { model.removeFromFolder(b.id, from) }
        }
        let name = folder.flatMap { model.conversations[$0]?.title } ?? "Sem servidor"
        bulk.applied(label: bots.count == 1 ? "1 Bot em \(name)" : "\(bots.count) Bots em \(name)", titles: bots.map(\.name)) { _ in
            for b in bots {
                if let back = before[b.id] ?? nil { model.moveToFolder(b.id, back) }
                else if let now = model.folder(of: b.id) { model.removeFromFolder(b.id, now.id) }
            }
        }
    }

    /// A right click on the list's empty space: everything + used to offer besides a new Bot.
    private var listMenu: [AppMenuItem] {
        var items: [AppMenuItem] = [
            .item("plus", "Novo Bot") { model.showNewBot = true },
            .item("number", "Novo canal") { newChannel() },
        ]
        items.append(.item("square.stack.3d.up", "Novo servidor…") { model.showNewFolder = true })
        items += [
            .item("square.and.arrow.down", "Importar Bots…") { model.showImport = true },
            .divider,
            .item("bubble.left", "Conversar com um Bot…") { model.showNewChat = true },
        ]
        return items
    }

    /// A server's menu (its tile, its header, its section): edit it, a channel or a Bot in it, open it, delete it (its
    /// Bots and channels go back to Tudo).
    func folderMenu(_ f: Conversation) -> [AppMenuItem] {
        let open = model.focusFolder == f.id
        return [
            .item("pencil", "Editar servidor…") { editingServer = f },
            .item("number", "Novo canal neste servidor…") { model.newGroupFolder = f.id; model.newGroupChannel = true; model.showNewGroup = true },
            .item("plus", "Novo Bot neste servidor…") { model.newBotFolder = f.id; model.showNewBot = true },
            .item(open ? "square.grid.2x2" : "arrow.right.circle", open ? "Mostrar tudo" : "Abrir servidor") { model.openServer(open ? nil : f.id) },
            .divider,
            .item("trash", "Apagar servidor…", destructive: true) { confirmFolder = f },
        ]
    }

    /// A conversation's menu in the sidebar (right click): the app's own card, as short as Grok Bot's
    /// (Alex, 20/10: "remova a bagunça"). What's used less is in Mais ›.
    private func menu(for item: AppModel.SidebarItem) -> [AppMenuItem] {
        let pinned = item.conversation.pinned == true
        var items: [AppMenuItem] = [.item(pinned ? "pin.slash" : "pin", pinned ? "Desafixar" : "Fixar") { model.togglePin(item.id) }]
        if !item.isGroup { items.append(.item("checkmark.circle", "Selecionar") { withAnimation(Motion.spring) { bulk.start(with: [item.id]) } }) }
        if !item.isGroup {
            // Folders: a Bot lives in one (or none); leading a team is moving it into one of its own.
            let current = model.folder(of: item.bot.id)
            var move: [AppMenuItem] = model.folders.filter { $0.id != current?.id }.map { f in
                .item("folder", f.title ?? "Pasta") { model.moveToFolder(item.bot.id, f.id) }
            }
            if let current { move.append(.item("folder.badge.minus", "Tirar do servidor \(current.title ?? "")") { model.removeFromFolder(item.bot.id, current.id) }) }
            if !move.isEmpty { move.append(.divider) }
            move.append(.item("folder.badge.plus", "Novo servidor…") { model.newFolderWith = item.bot.id; model.showNewFolder = true })
            items.append(.submenu("folder", "Mover para", move))
        } else if !item.conversation.isFolder, !model.isGuest(item.id) {
            // A team goes into a folder with all its Bots (Alex, 28/10).
            let team = item.conversation
            let current = model.folder(ofTeam: team)
            var move: [AppMenuItem] = model.folders.filter { $0.id != current?.id }.map { f in
                .item("folder", f.title ?? "Pasta") { model.moveTeamToFolder(team, f.id) }
            }
            if let current { move.append(.item("folder.badge.minus", "Tirar do servidor \(current.title ?? "")") { model.removeTeamFromFolder(team, current.id) }) }
            if !move.isEmpty { move.append(.divider) }
            move.append(.item("folder.badge.plus", "Novo servidor…") { model.newFolderTeam = team.id; model.showNewFolder = true })
            items.append(.submenu("folder", "Mover para", move))
        }
        // The brain's logo left the row (12/11): its menu is here now.
        if !item.isGroup { items.append(.submenu("cpu", "Cérebro", brainMenuItems(model, item.bot))) }
        items += [
            item.unread ? .item("checkmark.message", "Marcar como lido") { model.markRead(item.id) }
                        : .item("bell.badge", "Marcar como não lido") { model.markUnread(item.id) },
            .divider,
            item.isGroup ? .item("pencil", "Renomear chat") { renameText = item.title; renaming = item }
                         : .item("square.and.pencil", "Editar Bot…") { editingBot = item.bot },
            .divider,
            .item("doc.on.doc", "Copiar ID da conversa") { Platform.copy(item.id) },
        ]
        var more: [AppMenuItem] = [
            .item("link", "Copiar link da conversa") { Platform.copy(AppModel.link(to: item.id)) },
            .item("square.and.arrow.up", "Exportar conversa") { exportConversation(item.id) },
            .item("stethoscope", "Exportar com diagnóstico") { exportConversation(item.id, diagnosis: true) },
        ]
        if !item.isGroup {
            more += [
                .divider,
                .item("plus.square.on.square", "Duplicar Bot") { model.duplicateBot(item.bot.id) },
                .item("square.and.arrow.up.on.square", "Compartilhar como modelo") { exportTemplate(item.bot.id) },
                .item("clock.arrow.circlepath", "Versões salvas…") { versionsOf = item.bot },
                .item("cpu", "Mudar o cérebro de vários Bots…") { model.showBrainForMany = true },
                .divider,
                item.bot.id == model.primaryBot?.id
                    // The main Bot isn't deleted, it's replaced (the old one stays as a regular Bot).
                    ? .item("arrow.left.arrow.right", "Substituir por outro Bot") { replacePrimary(from: item.bot) }
                    : .item("star", "Tornar Bot principal") { model.setPrimary(item.bot.id) },
            ]
        }
        items.append(.submenu("ellipsis.circle", "Mais", more))
        items.append(.divider)
        if item.isGroup {
            items.append(.item("trash", "Excluir", destructive: true) { confirmGroup = item })
        } else {
            items.append(.item("eye.slash", "Ocultar da barra lateral") { model.setHidden(item.bot.id, true) })
            if item.bot.id != model.primaryBot?.id {
                items.append(.item("trash", "Excluir", destructive: true) { confirmDelete = item.bot })
            }
        }
        return items
    }

    /// "Substituir por outro Bot": the other Bots, one tap makes it the main one.
    private func replacePrimary(from current: Bot) {
        let others = model.myBots.filter { $0.id != current.id && !$0.hidden }.sorted { $0.name < $1.name }
        guard !others.isEmpty else { return }
        DispatchQueue.main.async {
            model.showMenu(others.map { b in .item("star", "\(b.name) vira o principal") { model.setPrimary(b.id) } })
        }
    }

    func exportTemplate(_ botId: String) {
        guard let file = model.templateFile(of: botId) else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = file.lastPathComponent
        panel.message = "O modelo leva o nome, a função, a aparência e as habilidades. Memórias e conversas ficam com você."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        try? FileManager.default.removeItem(at: url)
        do { try FileManager.default.copyItem(at: file, to: url); NSWorkspace.shared.activateFileViewerSelecting([url]) }
        catch { model.lastError = error.localizedDescription }
    }

    /// Saves one conversation as Markdown wherever you pick.
    func exportConversation(_ id: String, diagnosis: Bool = false) {
        guard let conv = model.conversations[id] else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = AppModel.safeName(model.title(of: conv)) + (diagnosis ? " (diagnóstico)" : "") + ".md"
        if diagnosis { panel.message = "Junto com a conversa vão o motor, os tempos, os erros e como cada vez terminou, para achar por que um Bot parou." }
        panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do { try model.markdown(of: id, diagnosis: diagnosis).write(to: url, atomically: true, encoding: .utf8); NSWorkspace.shared.activateFileViewerSelecting([url]) }
        catch { model.lastError = error.localizedDescription }
    }
}

/// A pinned conversation at the top of the sidebar, big (as on the iPhone): its mascot (or the
/// group's), its name, a dot when there's something new, a badge when it works or waits for you.
private struct SidebarPinned: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    let big: Bool
    let selected: Bool
    @State private var hover = false
    var body: some View {
        let size: CGFloat = big ? 64 : 48
        VStack(spacing: Space.xxs) {
            Group {
                if item.isGroup {
                    GroupAvatar(members: (item.conversation.isContainer ? model.teamAvatar(item.conversation) : item.members).map { ($0.name, $0.avatarSeed) },
                                person: model.groupFace(item.id)?.name ?? AppModel.myName, personPhoto: model.groupFace(item.id)?.photo ?? AppModel.myPhoto, size: size, working: false, idleSince: model.idleSince(item), personFirst: model.groupFace(item.id) != nil)
                } else {
                    BotAvatar(name: item.bot.name, seed: item.bot.avatarSeed, size: size, state: item.working ? .working : .idle, photo: item.bot.avatarUrl, follow: .when(hover), blinks: true, badge: false)
                        .dozing(since: model.idleSince(item))
                        .crowned(item.bot.id == model.primaryBot?.id)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if item.waiting != nil { Image(systemName: "hand.raised.fill").font(.system(size: 11)).foregroundStyle(Color.warning) }
            }
            HStack(spacing: 3) {
                Text(item.title).textStyle(.caption).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                if item.unread { Circle().fill(Color.unread).frame(width: 7, height: 7) }
            }
            if let tag = PinnedTag.text(item) { PinnedTag(text: tag) }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Space.xs)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
            .fill(selected ? Color.surface2 : hover ? Color.surface2.opacity(0.5) : .clear))
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        // The name first: the tile cuts a long one to a line (review, 09/11). Then what it's waiting on, or the last message.
        .help((item.waiting ?? item.previewLine).isEmpty ? item.title : "\(item.title)\n\(item.waiting ?? item.previewLine)")
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(item.title), fixada\(item.unread ? ", não lida" : "")")
    }
}

/// "Conectar aplicativos", with the logos of what's connected stacked on its right.
private struct ConnectAppsButton: View {
    @Environment(AppModel.self) private var model
    @State private var hover = false

    /// What you can connect, in the order the logos join the pill as the sidebar widens.
    static let showcase = ["drive.google.com", "calendar.google.com", "mail.google.com", "github.com", "notion.so", "slack.com", "linear.app"]
    /// Two at the default width; one more for every ~22 points wider, one fewer when narrower.
    static func logoCount(for width: CGFloat) -> Int {
        min(max(2 + Int(((width - Layout.sidebarWidth) / 22).rounded(.down)), 1), showcase.count)
    }

    var body: some View {
        let on = model.connectorList.filter(\.enabled)
        Button { model.showConnectors = true } label: {
            // Text and the logos together, centred in the pill (like the original): the logos are a
            // showcase of what you can connect (Drive and Agenda), not your list.
            HStack(spacing: Space.xs + 2) {
                Text("Conectar aplicativos").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1).layoutPriority(1)
                LogoFan(domains: Array(Self.showcase.prefix(Self.logoCount(for: model.sidebarWidth))), open: hover, ring: hover ? Color.surface2 : Color.surface)
            }
            .padding(.horizontal, Space.md)
            .frame(maxWidth: .infinity).frame(height: 35)
            .background(Capsule().fill(hover ? Color.surface2 : Color.surface))
            .overlay(Capsule().strokeBorder(Color.border.opacity(0.7), lineWidth: 1))
            .contentShape(Capsule())
            .onContinuousHover { phase in
                if case .active = phase { if !hover { hover = true } } else { hover = false }
            }
        }
        .buttonStyle(.plain)
        .help(on.isEmpty ? "Conecte seus apps aos Bots" : on.map(\.displayName).joined(separator: ", "))
        .accessibilityLabel(on.isEmpty ? "Conectar aplicativos" : "Conectar aplicativos, \(on.count) conectado\(on.count == 1 ? "" : "s")")
    }
}


/// One conversation in the rail: its avatar, the selection behind it, a dot when unread.
private struct RailItem: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    let selected: Bool
    let primary: Bool
    let open: () -> Void
    @State private var hover = false
    /// The name card beside the icon, shown a moment after the pointer stops on it (Alex, 23/10: with the list
    /// folded to icons there was no way to know who was who; the system tip took a second and had only the name).
    @State private var tip = false
    @State private var tipWait: Task<Void, Never>?
    var body: some View {
        Button { tipWait?.cancel(); tip = false; open() } label: {
            Group {
                if item.isGroup {
                    GroupAvatar(members: item.members.map { ($0.name, $0.avatarSeed) }, person: model.groupFace(item.id)?.name ?? AppModel.myName, personPhoto: model.groupFace(item.id)?.photo ?? AppModel.myPhoto, size: 34, working: item.working, personFirst: model.groupFace(item.id) != nil)
                } else {
                    BotAvatar(name: item.title, seed: item.bot.avatarSeed, size: 34, state: item.working ? .working : .idle, photo: item.bot.avatarUrl, follow: .when(hover))
                        .crowned(primary)
                }
            }
            .frame(width: 48, height: 48)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(selected ? Color.surfaceHover : hover ? Color.surface2 : .clear))   // like the rows: hover and selected apart in light too (10/11)
            .overlay(alignment: .topTrailing) { if item.unread { Circle().fill(Color.unread).frame(width: 8, height: 8).offset(x: -4, y: 4) } }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in
            hover = h
            tipWait?.cancel()
            if h { tipWait = Task { try? await Task.sleep(for: .milliseconds(250)); if !Task.isCancelled { tip = true } } } else { tip = false }
        }
        .background(HoverCard(shown: tip) { RailTip(item: item) })
        .accessibilityLabel(item.unread ? "\(item.title), não lida" : item.title)
    }
}

/// Who an icon of the folded list is: the name, the role or who's in the group, and what's going on. The
/// system's see-through bubble with its point toward the icon, plus a thin border (Alex, 23/10).
private struct RailTip: View {
    let item: AppModel.SidebarItem
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(item.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
            if item.isGroup {
                Text(item.members.map(\.name).joined(separator: ", ")).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2)
            } else if let label = item.bot.label, !label.isEmpty {
                Text(label).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
            }
            let line = item.waiting ?? item.previewLine
            if !line.isEmpty {
                Text(line).textStyle(.small).foregroundStyle(item.waiting != nil ? Color.warning : item.working ? Color.success : Color.textMuted).lineLimit(2)
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .padding(.leading, TipBubble.point)
        .frame(maxWidth: 280, alignment: .leading)
        .background(TipBubble().fill(.regularMaterial))
        .overlay(TipBubble().stroke(Color.border, lineWidth: 1))
        .padding(Space.sm)   // room for the panel's shadow
    }
}

/// A rounded card with a small point on its left edge, toward what it's about.
private struct TipBubble: Shape {
    static let point: CGFloat = 7
    func path(in r: CGRect) -> Path {
        let body = CGRect(x: r.minX + Self.point, y: r.minY, width: r.width - Self.point, height: r.height)
        var p = Path(roundedRect: body, cornerRadius: Radius.lg, style: .continuous)
        p.move(to: CGPoint(x: body.minX + 0.5, y: r.midY - 8))
        p.addLine(to: CGPoint(x: r.minX, y: r.midY))
        p.addLine(to: CGPoint(x: body.minX + 0.5, y: r.midY + 8))
        return p.normalized()
    }
}

/// A card beside a view that never takes a click: its own borderless panel that lets the mouse through, so a
/// click on the icon under it opens the chat right away (a popover ate the first click; Alex, 23/10).
private struct HoverCard<Card: View>: NSViewRepresentable {
    let shown: Bool
    @ViewBuilder let card: () -> Card

    final class Coordinator { var panel: NSPanel? }
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeNSView(context: Context) -> NSView { NSView() }

    func updateNSView(_ v: NSView, context: Context) {
        let c = context.coordinator
        guard shown, let window = v.window else { hide(c); return }
        let panel = c.panel ?? {
            let p = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
            p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = true; p.ignoresMouseEvents = true
            c.panel = p
            return p
        }()
        let host = NSHostingView(rootView: card())
        host.appearance = window.effectiveAppearance
        let size = host.fittingSize
        host.frame = CGRect(origin: .zero, size: size)
        panel.contentView = host
        let anchor = window.convertToScreen(v.convert(v.bounds, to: nil))
        panel.setFrame(CGRect(x: anchor.maxX, y: anchor.midY - size.height / 2, width: size.width, height: size.height), display: true)
        if panel.parent == nil {
            panel.alphaValue = 0
            window.addChildWindow(panel, ordered: .above)
            NSAnimationContext.runAnimationGroup { $0.duration = Motion.fast; panel.animator().alphaValue = 1 }
        }
    }

    static func dismantleNSView(_ v: NSView, coordinator: Coordinator) { hide(coordinator) }
    private static func hide(_ c: Coordinator) {
        guard let p = c.panel else { return }
        p.parent?.removeChildWindow(p); p.orderOut(nil)
    }
    private func hide(_ c: Coordinator) { Self.hide(c) }
}

/// You, at the bottom of the sidebar: a menu with your usage, support, Ajustes and Sair (like the
/// original). It lifts a little under the pointer and presses in when clicked.
private struct AccountButton: View {
    @Environment(AppModel.self) private var model
    /// At the top of the list: your face, name and "8 Bots · 2 esperando você" (the rail keeps the face alone).
    var wide = false
    @State private var hover = false
    @State private var pressed = false
    var body: some View {
        Button {
            withAnimation(.spring(response: 0.2, dampingFraction: 0.6)) { pressed = true }
            Task { try? await Task.sleep(for: .milliseconds(120)); withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { pressed = false } }
            model.showMenu(Self.menu(model))
        } label: {
            if wide {
                ListSummary(name: model.profile?.name ?? AppModel.myName, photo: model.profile?.photo,
                            bots: model.myBots.filter { !$0.hidden }.count, waiting: model.waitingForYou.count)
                    .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(hover ? Color.surface2 : .clear))
                    .scaleEffect(pressed ? 0.98 : 1)
                    .contentShape(Rectangle())
            } else {
                PersonAvatar(name: model.profile?.name ?? AppModel.myName, size: 36, photo: model.profile?.photo)
                    .overlay(Circle().stroke(Color.text.opacity(hover ? 0.35 : 0), lineWidth: 2).padding(-2))
                    .scaleEffect(pressed ? 0.9 : hover ? 1.06 : 1)
            }
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(wide ? .easeOut(duration: Motion.fast) : .spring(response: 0.3, dampingFraction: 0.7)) { hover = h } }
        .help("Sua conta")
        .accessibilityLabel("Sua conta")
    }

    @MainActor static func menu(_ model: AppModel) -> [AppMenuItem] {
        let month = Calendar.current.date(byAdding: .day, value: -30, to: Date()) ?? Date()
        let tasks = model.runs.values.filter { $0.createdAt > month }.count
        let site = "https://updates.example.invalid/"
        // Uso is for the advanced mode (Ajustes › Geral); the rest is for everyone.
        let usage: [AppMenuItem] = AppModel.advanced ? [.detail("chart.bar", "Uso", "\(tasks) tarefa\(tasks == 1 ? "" : "s") no mês") { model.settingsPage = "Uso"; model.showSettings = true }] : []
        return usage + [
            .item("iphone", "Bots no iPhone") { model.showPhoneQR = true },
            .submenu("questionmark.circle", "Suporte", [
                .item("book", "Central de ajuda") { if let u = URL(string: site + "ajuda.html") { NSWorkspace.shared.open(u) } },
                .item("bubble.left", "Enviar feedback") { model.showFeedback = true },
                .item("lightbulb", "Sugerir uma ideia") { model.showSuggestIdea = true },
                .item("info.circle", "Sobre o Bots") { model.showAbout = true },
            ]),
            .item("gearshape", "Configurações") { model.showSettings = true },
            .divider,
            .item("rectangle.portrait.and.arrow.right", "Sair") { model.signOut() },
        ]
    }

}


/// The logos on the "Conectar aplicativos" pill. Under the pointer they fan out: each tilts its
/// own way and they spread apart a little.
private struct LogoFan: View {
    let domains: [String]
    let open: Bool
    let ring: Color
    var body: some View {
        let n = domains.count
        HStack(spacing: open ? 1 : -4) {
            ForEach(Array(domains.enumerated()), id: \.element) { i, domain in
                // From the middle outwards: left ones tilt left, right ones right.
                let tilt = n > 1 ? (Double(i) - Double(n - 1) / 2) * 2 / Double(n - 1) * 10 : -8
                // Straight on the pill (no white tiles), ringed in its colour where they overlap.
                AppLogo(domain: domain, symbol: "app", size: 15)
                    .padding(1.5)
                    .background(RoundedRectangle(cornerRadius: 5.5, style: .continuous).fill(ring))
                    .rotationEffect(.degrees(open ? tilt : 0))
                    .offset(y: open ? -1 : 0)
                    .zIndex(Double(i))
            }
        }
        // Always the closed width in the layout: fanning out spills over it, so the text beside it
        // never moves.
        .frame(width: CGFloat(n) * 18 - CGFloat(max(n - 1, 0)) * 4)
        // Its bounce is the designer's to keep or settle; with Reduzir movimento it is a short ease (.motion).
        .motion(.spring(response: 0.35, dampingFraction: 0.55), value: open)
        .motion(Motion.spring, value: n)
    }
}

/// A part of a list that SwiftUI skips while its key is the same (with `.equatable()`). What the content reads from
/// the model is still observed, so a change there redraws it anyway; the key covers what the parent passes in.
struct SkipUnchanged<Key: Equatable, Content: View>: View, Equatable {
    let key: Key
    @ViewBuilder let content: () -> Content
    static func == (a: Self, b: Self) -> Bool { a.key == b.key }
    var body: some View { content() }
}

/// A Bot's row can be picked (Ocultar, Mover para…); teams and folders can't.
/// A drop on the list that moves (the pointer without the "+" of copying, Alex 30/10): dropDestination always copies.
struct MoveDrop: DropDelegate {
    let over: (Bool) -> Void
    let drop: ([String]) -> Void
    func dropEntered(info: DropInfo) { over(true) }
    func dropExited(info: DropInfo) { over(false) }
    func dropUpdated(info: DropInfo) -> DropProposal? { DropProposal(operation: .move) }
    func performDrop(info: DropInfo) -> Bool {
        over(false)
        for p in info.itemProviders(for: [.text]) {
            _ = p.loadObject(ofClass: NSString.self) { text, _ in
                guard let id = text as? String else { return }
                DispatchQueue.main.async { drop([id]) }
            }
        }
        return true
    }
}

/// What follows the pointer while you drag a Bot or a team: its face and name.
private struct SidebarDragPreview: View {
    let item: AppModel.SidebarItem
    var body: some View {
        HStack(spacing: Space.xs) {
            BotAvatar(name: item.title, seed: item.bot.avatarSeed, size: 24, photo: item.bot.avatarUrl)
            Text(item.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
        }
        .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
        .background(Capsule().fill(Color.surface))
    }
}

private struct Pickable: ViewModifier {
    let item: AppModel.SidebarItem
    let bulk: BulkSelection<String>
    func body(content: Content) -> some View {
        if item.isGroup { content } else { content.bulkRow(item.id, in: bulk, label: item.title, onHover: false) }
    }
}

// MARK: servers' rail (Alex, 12/11: "várias equipes mais separadas como Discord")

extension SidebarView {
    /// The DMs, a line, every server, and Novo servidor after the last. A click opens one; a Bot or a channel dropped on a
    /// tile moves into that server (on the DMs: out of its server); the right click edits or deletes it.
    var serverRail: some View {
        let entries = model.serverEntries
        let open = model.openServer?.id
        return VStack(spacing: 0) {
        ServerRailStack(onNew: { model.showNewFolder = true }) {
            if let all = entries.first {
                ServerRailItem(all, selected: open == nil, dropTarget: dropServer == "all") { withAnimation(Motion.spring) { model.openServer(nil) } }
                    .onDrop(of: [.text], delegate: MoveDrop(over: { dropServer = $0 ? "all" : (dropServer == "all" ? nil : dropServer) },
                                                            drop: { ids in withAnimation(Motion.spring) { move(ids, into: nil) } }))
            }
            if entries.count > 1 { ServerRailDivider() }
            ForEach(entries.dropFirst()) { e in
                if let f = e.serverId.flatMap({ model.conversations[$0] }) {
                    ServerRailItem(e, selected: open == f.id, dropTarget: dropServer == f.id) { withAnimation(Motion.spring) { model.openServer(f.id) } }
                        .appMenu(id: "server-\(f.id)") { folderMenu(f) }
                        .onDrop(of: [.text], delegate: MoveDrop(over: { dropServer = $0 ? f.id : (dropServer == f.id ? nil : dropServer) },
                                                                drop: { ids in withAnimation(Motion.spring) { move(ids, into: f) } }))
                }
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        // At the rail's foot: how much of each brain's plan is used (a small gauge, the plans on hover, as OpenBot shows
        // them), then Configurações under it (Alex, 14/11: "aqui embaixo pode ficar as configurações, e acima o uso").
        VStack(spacing: Space.sm) {
            PlansGauge()
            IconButton("gearshape", label: "Configurações", size: 36) { model.showConnectors = false; model.showSettings = true }
        }
        .padding(.bottom, Space.md)
        }
        .background(Color.sidebar)
    }
}
