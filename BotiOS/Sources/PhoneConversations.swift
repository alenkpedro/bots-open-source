// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Where the iPhone's navigation can go.
/// `computer(botId)`: that Bot's own screen of the computer (nil: the first screen).
enum PhoneRoute: Hashable { case chat(String), profile(String), computer(String?), thread(String), page(String) }

/// S15. Início, like Slack's on iOS 26 (Alex, 13/11): the open server's name on a band of its colour (a tap switches
/// servers), cards of what's going on, then Fixados, Canais, each folder and Bots as sections that fold, one compact
/// line a chat, and a floating +. The DMs tab is the same screen as a plain list of the direct chats, with previews.
struct PhoneConversations: View {
    @Environment(AppModel.self) private var model
    enum Mode { case home, dms }
    var mode: Mode = .home
    /// The tab's stack, kept by PhoneTabs (Buscar and notifications push on it).
    @Binding var path: [PhoneRoute]
    /// Another tab (a card opens Atividade), or Você (your photo).
    var go: (PhoneTabs.TabId) -> Void = { _ in }
    /// Teams opened to show their Bots (⌄ on the row).
    @State private var openTeams: Set<String> = []
    /// Picking several Bots (hold one › Selecionar): Mover para… and Ocultar, with the notice and Desfazer; never
    /// delete here (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()
    /// No list animation: rows sliding in got shuffled for a moment. The ⌄ turns on its own.
    private func toggle(_ id: String) { if openTeams.contains(id) { openTeams.remove(id) } else { openTeams.insert(id) } }
    @State private var sheet: Sheet?
    @State private var widgetGallery = false
    /// One list: Canais, the folders, then Bots. The chips over it (Todos · Não lidas · Canais · Bots) left, as on the
    /// Mac (Alex, 13/11).
    private let filter = AppModel.ListFilter.all
    /// Apagar servidor, asked once more first, as on the Mac.
    @State private var deletingServer: Conversation?
    /// Sections folded with their ⌄ ("groups", "bots"), kept between launches.
    @State private var folded: Set<String> = []
    @AppStorage("phoneListFolded") private var foldedSaved = ""
    /// Rows on screen now (for the "não lidas" pill).
    @State private var onScreen: Set<String> = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The list's rows in order, as shown (pinned, then each open section).
    private var rowOrder: [AppModel.SidebarItem] {
        if mode == .dms { return dmsItems }
        return (folded.contains("pinned") ? [] : model.listSections.pinned) + (folded.contains("channels") ? [] : model.channelItems)
            + model.listRows(filter).filter { $0.title.isEmpty || !folded.contains($0.id) }.flatMap(\.items)
    }

    /// "⌃ N não lidas" over the list (up) or "⌄ N" under it: unread chats out of sight that way.
    /// A Bot waiting on you out there (a question, an approval) comes first, in amber: "⌃ Precisa de
    /// atenção", like Grok's Bots.
    @ViewBuilder private func unreadPill(up: Bool, proxy: ScrollViewProxy) -> some View {
        let rows = rowOrder
        let seen = rows.indices.filter { onScreen.contains(rows[$0].id) }
        let hidden: [AppModel.SidebarItem] = {
            guard let first = seen.first, let last = seen.last else { return [] }
            let range = up ? Array(rows[..<first]) : Array(rows[(last + 1)...])
            return range.filter { $0.unread || $0.waiting != nil }
        }()
        let attention = hidden.filter { $0.waiting != nil }
        // The pill comes and goes as rows scroll in and out of sight, a change nothing animated: its transition
        // never ran (review, 09/11). The container animates when it appears or leaves, not when the count changes.
        ZStack {
        if !hidden.isEmpty {
            let pick = attention.isEmpty ? hidden : attention
            Button {
                let target = up ? pick.last! : pick.first!
                withAnimation(Motion.scroll) { proxy.scrollTo(target.pinned ? "pinned" : target.id, anchor: up ? .top : .bottom) }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: up ? "chevron.up" : "chevron.down").font(.system(size: 12, weight: .bold))
                    Text(!attention.isEmpty ? "Precisa de atenção" : hidden.count == 1 ? "1 não lida" : "\(hidden.count) não lidas").textStyle(.caption).fontWeight(.semibold)
                }
                // On the blue, the ink made for it: white on the dark theme's lighter blue was 2.5:1 (review, 09/11).
                // "Precisa de atenção": the one "esperando você" look, warning with the background's ink (10/11).
                .foregroundStyle(attention.isEmpty ? Color.onAccent : Color.bg).padding(.horizontal, 12).frame(minHeight: 30)
                .background(Capsule().fill(attention.isEmpty ? Color.unread : Color.warning))
                .shadow(color: .black.opacity(0.25), radius: 6, y: 2)
                .touchReach(y: 7)   // 30 pt drawn, 44 pt for the finger
            }
            .buttonStyle(.plain)
            .padding(.top, up ? Space.xs : 0)
            .transition(.pop(scale: 0.9, reduce: reduceMotion))
            .accessibilityLabel(!attention.isEmpty ? (up ? "Precisa de atenção, acima" : "Precisa de atenção, abaixo") : up ? "\(hidden.count) não lidas acima" : "\(hidden.count) não lidas abaixo")
        }
        }
        .motion(Motion.snappy, value: hidden.isEmpty)
    }
    /// Folders (the list's categories): "Nova pasta…" from a Bot, renaming one from its header.
    /// Nova pasta… from a Bot or a team: the Bots it starts with.
    @State private var newFolderWith: [String]?
    /// Excluir Bot, held in the list: asked once more first, as on the Mac.
    @State private var deletingBot: Bot?
    @State private var newFolderName = ""
    @State private var renamingFolder: Conversation?
    @State private var folderName = ""
    struct IdBox: Identifiable { let id: String }

    enum Sheet: String, Identifiable { case new, newBot, newGroup, importBots, apps, newFolder; var id: String { rawValue } }

    /// The picked chats' Bots.
    private var pickedBots: [Bot] {
        bulk.order.filter(bulk.selected.contains).compactMap { id in model.conversations[id]?.botIds.first.flatMap { model.bots[$0] } }
    }

    private func hideSelected() {
        let bots = pickedBots
        for b in bots { model.setHidden(b.id, true) }
        bulk.applied(label: bots.count == 1 ? "1 Bot oculto" : "\(bots.count) Bots ocultos", titles: bots.map(\.name)) { _ in
            for b in bots { model.setHidden(b.id, false) }
        }
    }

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

    /// What holding a chat offers, the same wherever its row is (the list, a team's members).
    @ViewBuilder private func chatMenu(_ item: AppModel.SidebarItem) -> some View {
                    if !item.isGroup {
                        Button("Selecionar", systemImage: "checkmark.circle") { withAnimation(Motion.spring) { bulk.start(with: [item.id]) } }
                    }
                    Button { model.togglePin(item.id) } label: {
                        Label(item.conversation.pinned == true ? "Desafixar" : "Fixar no topo", systemImage: item.conversation.pinned == true ? "pin.slash" : "pin")
                    }
                    if item.unread {
                        Button("Marcar como lida", systemImage: "checkmark.message") { model.markRead(item.id) }
                    } else {
                        Button("Marcar como não lida", systemImage: "envelope.badge") { model.markUnread(item.id) }
                    }
                    ShareLink(item: model.export(item.id), preview: SharePreview("Conversa")) { Label("Exportar conversa", systemImage: "square.and.arrow.up") }
                    ShareLink(item: model.export(item.id, diagnosis: true), preview: SharePreview("Conversa")) { Label("Exportar com diagnóstico", systemImage: "stethoscope") }
                    if !item.isGroup {
                        // Folders are the list's categories: move a Bot between them, or make one.
                        Menu {
                            let current = model.folder(of: item.bot.id)
                            ForEach(model.folders.filter { $0.id != current?.id }) { f in
                                Button(f.title ?? "Pasta") { model.moveToFolder(item.bot.id, f.id) }
                            }
                            if let current { Button("Tirar de \(current.title ?? "pasta")", systemImage: "folder.badge.minus") { model.removeFromFolder(item.bot.id, current.id) } }
                            Button("Novo servidor…", systemImage: "folder.badge.plus") { newFolderName = ""; newFolderWith = [item.bot.id] }
                        } label: { Label("Mover para", systemImage: "folder") }
                        Button { model.duplicateBot(item.bot.id) { path = [.chat($0)] } } label: { Label("Duplicar Bot", systemImage: "plus.square.on.square") }
                        Button { model.setHidden(item.bot.id, true) } label: { Label("Ocultar", systemImage: "eye.slash") }
                        // There was no way to delete a Bot on the iPhone (Alex, 29/10).
                        Button(role: .destructive) { deletingBot = item.bot } label: { Label("Excluir Bot", systemImage: "trash") }
                    } else if !item.conversation.isFolder, !model.isGuest(item.id) {
                        // A team goes into a folder with all its Bots (Alex, 28/10).
                        Menu {
                            let team = item.conversation
                            let current = model.folder(ofTeam: team)
                            ForEach(model.folders.filter { $0.id != current?.id }) { f in
                                Button(f.title ?? "Pasta") { model.moveTeamToFolder(team, f.id) }
                            }
                            if let current { Button("Tirar de \(current.title ?? "pasta")", systemImage: "folder.badge.minus") { model.removeTeamFromFolder(team, current.id) } }
                            Button("Novo servidor…", systemImage: "folder.badge.plus") {
                                newFolderName = ""; newFolderWith = team.botIds.filter { $0 != model.primaryBot?.id }
                            }
                        } label: { Label("Mover para", systemImage: "folder") }
                    }
    }

    /// One row of the list, with its swipes and its menu: Início's compact line, or the Bots tab's row with its preview.
    private func listRow(_ item: AppModel.SidebarItem, compact: Bool = false) -> some View {
                        // A folder isn't a chat: a tap opens or closes it.
                        Button { if item.conversation.isFolder { toggle(item.id) } else { path = [.chat(item.id)] } } label: {
                            if compact { HomeRow(item: item) } else if mode == .dms { DMRow(item: item) } else { PhoneRow(item: item, asking: item.waiting != nil) }
                        }
                            .buttonStyle(.plain)
                            .modifier(PickableBot(item: item, bulk: bulk))
                            .id(item.id)
                            .onAppear { onScreen.insert(item.id) }.onDisappear { onScreen.remove(item.id) }
                            .listRowBackground(Color.clear)   // the band shows behind
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 0, leading: compact ? Space.md : mode == .dms ? Space.lg : Space.sm, bottom: 0, trailing: mode == .dms ? Space.lg : Space.sm))
                            .swipeActions {
                                if !item.isGroup {
                                    Button("Ocultar") { model.setHidden(item.bot.id, true) }.tint(.gray)
                                }
                            }
                            .swipeActions(edge: .leading) {
                                Button { model.togglePin(item.id) } label: {
                                    Label(item.conversation.pinned == true ? "Desafixar" : "Fixar", systemImage: item.conversation.pinned == true ? "pin.slash.fill" : "pin.fill")
                                }
                                .tint(.orange)
                            }
                            .contextMenu { chatMenu(item) } preview: {
                                // Held: the chat's last messages above the menu, without opening it (like WhatsApp).
                                if !item.conversation.isFolder { ConversationPeek(conversationId: item.id).environment(model) }
                            }
    }

    /// Novo Bot: in the open server, if one is.
    private func newBot() { model.newBotFolder = model.openServer?.id; sheet = .newBot }
    private func fold(_ key: String) {
        if folded.contains(key) { folded.remove(key) } else { folded.insert(key) }
        foldedSaved = folded.sorted().joined(separator: ",")
    }
    @State private var pickingServer = false
    @State private var showRoutines = false
    /// Every brain's plan use (Alex, 14/11: in the brain's panel alone it showed only inside a chat).
    @State private var showPlans = false

    /// Início's top: the shared one (PhoneTabHeader) with the open server's tile and name (the switcher) and Rotinas;
    /// with no server yet, just Início.
    private var homeHeader: PhoneTabHeader {
        let rotinas = (symbol: "clock.arrow.circlepath", label: "Rotinas", action: { showRoutines = true })
        guard let f = model.openServer else { return PhoneTabHeader(title: "Início", extra: rotinas, openYou: { go(.you) }) }
        let entry = model.serverEntry(f)
        let waitingElsewhere = model.phoneServerEntries.filter { $0.serverId != f.id }.reduce(0) { $0 + $1.waiting }
        return PhoneTabHeader(title: entry.name, server: entry, onTitle: { pickingServer = true },
                              badge: waitingElsewhere, extra: rotinas, openYou: { go(.you) })
    }
    /// Início always shows a server (Alex, 13/11: no "Todos"): the last one opened, else the first.
    private func keepAServerOpen() {
        guard mode == .home, model.openServer == nil, let first = model.folders.first else { return }
        model.openServer(first.id)
    }

    private struct Glance: Identifiable {
        let id: String, symbol: String, title: String, line: String
        var hot = false
        let action: () -> Void
    }
    /// The cards under the name: what waits on you, who's working, what's unread, today's routines.
    private var glances: [Glance] {
        let waiting = model.waitingForYou.count
        let working = Set(model.runs.values.filter { $0.status == "running" }.map(\.botId)).count
        let unread = model.unreadCount
        let today = model.routinesToday
        return [
            Glance(id: "waiting", symbol: waiting > 0 ? "hand.raised.fill" : "hand.raised", title: "Esperando você",
                   line: waiting == 0 ? "Nada agora" : waiting == 1 ? "1 pedido" : "\(waiting) pedidos", hot: waiting > 0) { go(.activity) },
            Glance(id: "working", symbol: "bolt.fill", title: "Trabalhando",
                   line: working == 0 ? "Ninguém agora" : working == 1 ? "1 Bot" : "\(working) Bots") { go(.activity) },
            Glance(id: "unread", symbol: "bubble.left.and.text.bubble.right", title: "Não lidas",
                   line: unread == 0 ? "Tudo lido" : unread == 1 ? "1 conversa" : "\(unread) conversas") { go(.dms) },
            Glance(id: "routines", symbol: "clock.arrow.circlepath", title: "Rotinas",
                   line: today == 0 ? "Nenhuma hoje" : today == 1 ? "1 hoje" : "\(today) hoje") { showRoutines = true },
        ] + plansGlance
    }
    /// How full the brains' plans are: the fullest window ("42% de 5 horas"), amber from 80%. Only when an engine says it.
    private var plansGlance: [Glance] {
        let windows = model.engines.flatMap { ($0.limits ?? []).flatMap(\.windows) }
        guard let fullest = windows.max(by: { ($0.used ?? 0) < ($1.used ?? 0) }) else { return [] }
        let used = Int((fullest.used ?? 0).rounded())
        return [Glance(id: "plans", symbol: "gauge.with.dots.needle.50percent", title: "Uso dos planos",
                       line: fullest.used == nil ? "Em uso" : "\(used)% de \(fullest.name.lowercased())", hot: used >= 80) { showPlans = true }]
    }
    private var glanceRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.sm) {
                ForEach(glances) { g in
                    Button(action: g.action) {
                        VStack(alignment: .leading, spacing: Space.sm) {
                            Image(systemName: g.symbol).font(.system(size: 17, weight: .semibold)).foregroundStyle(g.hot ? Color.warning : Color.text)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(g.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                                Text(g.line).textStyle(.small).fontWeight(g.hot ? .semibold : .regular).foregroundStyle(g.hot ? Color.warning : Color.textMuted).lineLimit(1)
                            }
                        }
                        .padding(Space.md)
                        .frame(minWidth: 132, alignment: .leading)
                        // Amber only when something waits on you (the one "esperando você" colour).
                        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(g.hot ? Color.warning.opacity(0.12) : .clear))
                        .glassSurface(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("\(g.title): \(g.line)")
                }
            }
            .padding(.horizontal, Space.lg).padding(.vertical, Space.xs)
        }
        .scrollClipDisabled()
    }

    /// A section like Slack's: its name with an icon and a ⌄ that folds it (the count when folded), a + where one
    /// makes sense, and the folder's menu when held; then its chats, one line each.
    @ViewBuilder private func homeSection(_ key: String, _ title: String, symbol: String, tile: ServerEntry? = nil,
                                          items: [AppModel.SidebarItem], folder: Conversation? = nil,
                                          add: (label: String, run: () -> Void)? = nil, empty: InlineEmpty? = nil) -> some View {
        let isFolded = folded.contains(key)
        Button { fold(key) } label: {
            HomeSectionHeader(title: title, symbol: symbol, tile: tile, folded: isFolded, count: items.count, addRoom: add != nil)
        }
        .buttonStyle(.plain)
        // On the name's line (the header has its room above): the + ends where the rows' counts do.
        .overlay(alignment: .bottomTrailing) { if let add { SectionAddButton(add.label, density: .roomy, action: add.run).padding(.trailing, Space.xs).padding(.bottom, 4) } }
        .contextMenu {
            if let f = folder, model.openServer == nil {
                Button("Abrir servidor", systemImage: "arrow.right.circle") { withAnimation(Motion.snappy) { model.openServer(f.id) } }
            }
            if let f = folder { Button("Editar servidor", systemImage: "pencil") { renamingFolder = f } }
            if model.canMoveSection(key, by: -1) {
                Button("Mover para cima", systemImage: "arrow.up") { withAnimation(Motion.snappy) { model.moveSection(key, by: -1) } }
            }
            if model.canMoveSection(key, by: 1) {
                Button("Mover para baixo", systemImage: "arrow.down") { withAnimation(Motion.snappy) { model.moveSection(key, by: 1) } }
            }
            if let f = folder { Button("Apagar servidor", systemImage: "trash", role: .destructive) { deletingServer = f } }
        }
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 0, leading: Space.md, bottom: 0, trailing: Space.sm))
        if !isFolded {
            if items.isEmpty, let empty {
                empty.listRowBackground(Color.clear).listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 0, leading: Space.md, bottom: 0, trailing: Space.sm))
            }
            ForEach(items) { item in listRow(item, compact: true) }
        }
    }

    private var homeList: some View {
        ScrollViewReader { proxy in
            List {
                if let v = PhoneUpdates.shared.newer {
                    UpdateRowPhone(version: v).listRowBackground(Color.clear).listRowSeparator(.hidden)
                }
                glanceRow
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: Space.xs, leading: 0, bottom: Space.sm, trailing: 0))
                if model.folders.isEmpty {
                    noServer.listRowBackground(Color.clear).listRowSeparator(.hidden)
                } else {
                let layout = (pinned: model.listSections.pinned, sections: model.listRows(filter))
                if !layout.pinned.isEmpty {
                    homeSection("pinned", "Fixados", symbol: "pin", items: layout.pinned)
                }
                if !model.sidebar.isEmpty {
                    // The empty line only when there's no channel anywhere: the folders' own are under their names.
                    homeSection("channels", "Canais", symbol: "number", items: model.channelItems, add: ("Novo canal", { sheet = .newGroup }),
                                empty: model.sidebar.contains(where: { $0.isGroup && !$0.conversation.isFolder }) ? nil
                                    : InlineEmpty("Nenhum canal ainda. ", link: "Crie um canal", after: " para cada assunto, com os Bots que cuidam dele.", density: .roomy) { sheet = .newGroup })
                }
                ForEach(layout.sections) { part in
                    let botsSection = part.id == "all" || part.id == "server-bots"
                    let isFolder = part.folder != nil && !botsSection
                    homeSection(part.id, part.title, symbol: botsSection ? "sparkles" : "folder",
                                tile: isFolder ? part.folder.map(model.serverEntry) : nil,
                                items: part.items, folder: part.folder,
                                add: botsSection ? ("Novo Bot", { newBot() }) : nil,
                                empty: part.folder != nil ? InlineEmpty("Nenhum Bot aqui. Segure um Bot e escolha Mover para, ou ", link: "crie um Bot", after: ".", density: .roomy) { newBot() } : nil)
                }
                }
            }
            .listStyle(.plain).listSectionSpacing(0)
            .environment(\.defaultMinListRowHeight, 1)
            .scrollContentBackground(.hidden)
            // Room under the last row for the floating +.
            .contentMargins(.bottom, 88, for: .scrollContent)
            .onAppear { folded = Set(foldedSaved.split(separator: ",").map(String.init)) }
            .overlay(alignment: .top) { unreadPill(up: true, proxy: proxy) }
            // Above the floating +, which it covered at the largest text sizes.
            .overlay(alignment: .bottom) { unreadPill(up: false, proxy: proxy).padding(.bottom, 76) }
            .softBottomEdge()
            // connect() returns at once and the spinner snapped back before it could be seen (review, 09/11).
            .refreshable { await model.reconnectAndWait() }
            .safeAreaInset(edge: .top, spacing: 0) { awayBanner }
            .overlay { emptyOverlay }
            // After the empty state, so nothing lies over it.
            .floatingCreate("Criar", choices: [
                CreateChoice(title: "Novo Bot", detail: "Um Bot com uma função", symbol: "sparkles") { newBot() },
                CreateChoice(title: "Novo canal", detail: "Um assunto com os Bots que cuidam dele", symbol: "number") { sheet = .newGroup },
                // Novo servidor lives in the servers' list, where they are (Alex, 14/11); Nova mensagem in DMs.
            ])
            .onChange(of: model.folders.map(\.id), initial: true) { keepAServerOpen() }
            .onChange(of: model.openServer?.id) { keepAServerOpen() }
            .tabTop(homeHeader)
        }
    }

    /// No server yet: what one is, and the button that makes it; the chats are in DMs meanwhile.
    private var noServer: some View {
        VStack(spacing: Space.md) {
            Image(systemName: "square.stack.3d.up").font(.system(size: 36, weight: .regular)).foregroundStyle(Color.textSubtle)
            Text("Nenhum servidor ainda").textStyle(.title).foregroundStyle(Color.text)
            Text("Um servidor junta os Bots e os canais de um projeto. Suas conversas estão em DMs.")
                .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            Button("Criar servidor") { newFolderName = ""; newFolderWith = [] }.buttonStyle(BotButtonStyle(.primary, size: .md))
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Space.xxl).padding(.vertical, Space.huge)
    }

    /// The paired computer off or offline, with what this iPhone kept on screen: said once, above the list.
    @ViewBuilder private var awayBanner: some View {
        if case .offline(let why) = model.connection, why == ComputerAway.message, !model.bots.isEmpty {
            Banner(ComputerAway.message, detail: "Você está vendo o que este iPhone guardou.", actionTitle: "Tentar de novo") { model.connect() }
                .padding(.horizontal, Space.md).padding(.bottom, Space.xs)
        }
    }

    @ViewBuilder private var emptyOverlay: some View {
        if case .offline(let why) = model.connection, model.bots.isEmpty, why == ComputerAway.message {
            ContentUnavailableView(ComputerAway.message, systemImage: "desktopcomputer",
                                   description: Text("Quando ele voltar, suas conversas aparecem aqui."))
        } else if case .offline(let why) = model.connection, model.bots.isEmpty {
            ContentUnavailableView("Sem conexão", systemImage: "wifi.slash", description: Text(why))
        } else if model.sidebar.isEmpty, model.connection == .live {
            ContentUnavailableView {
                Label { Text("Nenhum Bot ainda") } icon: { BotGlyph(size: 44) }
            } description: {
                Text("Crie um Bot e diga o que ele deve fazer por você.")
            } actions: {
                Button("Criar um Bot") { model.createBot() }.buttonStyle(BotButtonStyle(.primary, size: .md))
            }
        }
    }

    // MARK: DMs

    /// The DMs tab: everything in no server (AppModel.inNoServer: direct chats with Bots and people, loose channels),
    /// newest first, like a messaging app's list.
    private var dmsItems: [AppModel.SidebarItem] {
        model.sidebar.filter { item in
            guard !item.conversation.isFolder, model.inNoServer(item) else { return false }
            switch dmFilter {
            case .all: return true
            case .unread: return model.isUnread(item)
            case .bots: return !item.isGroup
            case .people: return item.isGroup && model.isGuest(item.id)
            }
        }
    }
    /// The pills under DMs' top (Slack's), kept between launches.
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
    @AppStorage("dmFilter") private var dmFilterSaved = DMFilter.all.rawValue
    private var dmFilter: DMFilter { DMFilter(rawValue: dmFilterSaved) ?? .all }

    /// The tiles on top (Slack's): the Bots and people you talk to, in or out of a server, the latest first.
    private var dmTiles: [AppModel.SidebarItem] {
        let direct = model.sidebar.filter { !$0.conversation.isFolder && (!$0.isGroup || model.isGuest($0.id)) }
        return Array(direct.sorted { ($0.conversation.lastMessageAt ?? .distantPast) > ($1.conversation.lastMessageAt ?? .distantPast) }.prefix(10))
    }
    private var dmTileRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: Space.md) {
                ForEach(dmTiles) { item in
                    Button { path = [.chat(item.id)] } label: { DMTile(item: item) }
                        .buttonStyle(.plain)
                        .contextMenu { chatMenu(item) } preview: { ConversationPeek(conversationId: item.id).environment(model) }
                }
            }
            .padding(.horizontal, Space.lg).padding(.top, Space.md).padding(.bottom, Space.xs)
        }
        .scrollClipDisabled()
    }

    /// Bordered capsules with a symbol each; the chosen one filled with the accent.
    private var dmPills: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.xs + 2) {
                ForEach(DMFilter.allCases, id: \.self) { f in
                    let n = f == .unread ? model.unreadCount : 0
                    let on = dmFilter == f
                    Button { Haptics.light(); dmFilterSaved = f.rawValue } label: {
                        HStack(spacing: 6) {
                            if f == .bots { BotGlyph(size: 15) }
                            else { Image(systemName: f.symbol).font(.system(size: 13, weight: .semibold)).imageScale(.medium) }
                            Text(f.rawValue)
                            if n > 0 { Text("\(n)").monospacedDigit().fontWeight(.bold) }
                        }
                        .textStyle(.small).fontWeight(.medium)
                        .foregroundStyle(on ? Color.onAccent : Color.text)
                        .padding(.horizontal, 12).frame(minHeight: 36)
                        .background(Capsule().fill(on ? Color.accent : Color.clear))
                        .overlay(Capsule().strokeBorder(on ? Color.clear : Color.borderInput.opacity(0.45), lineWidth: 1))
                        .contentShape(Capsule())
                        .touchReach(y: 4)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(n > 0 ? "\(f.rawValue), \(n)" : f.rawValue)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.horizontal, Space.lg).padding(.vertical, Space.sm)
        }
    }

    /// A filter with nothing in it: a few of your Bots, what's missing in two lines, one line more and Nova mensagem.
    private var dmEmpty: some View {
        let seeds = model.myBots.sorted { $0.createdAt < $1.createdAt }.prefix(3).map(\.avatarSeed)
        let (title, line): (String, String) = switch dmFilter {
        case .all: ("Nenhuma conversa direta ainda", "Fale com um Bot ou com uma pessoa, só vocês dois.")
        case .unread: ("Você leu tudo", "Mensagens novas dos Bots e das pessoas aparecem aqui.")
        case .bots: ("Nenhum Bot fora dos servidores", "Os Bots que estão num servidor ficam no Início.")
        case .people: ("Nenhuma conversa com pessoas ainda", "Chame alguém para conversar com você e seus Bots.")
        }
        return VStack(spacing: Space.md) {
            DMEmptyArt(seeds: Array(seeds), people: dmFilter == .people, asleep: dmFilter == .unread)
                .padding(.bottom, Space.xs)
            Text(title).textStyle(.title).foregroundStyle(Color.text).multilineTextAlignment(.center)
                .frame(maxWidth: 260).fixedSize(horizontal: false, vertical: true)
            Text(line).textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                .frame(maxWidth: 280).fixedSize(horizontal: false, vertical: true)
            Button("Nova mensagem") { sheet = .new }
                .buttonStyle(ActivityButtonStyle(.primary)).fixedSize()
                .padding(.top, Space.xs)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Space.huge)
    }

    private var dmsList: some View {
        ScrollViewReader { proxy in
            List {
                if !dmTiles.isEmpty {
                    dmTileRow.listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets())
                }
                dmPills.listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets())
                ForEach(dmsItems) { item in listRow(item) }
                if dmsItems.isEmpty && !model.sidebar.isEmpty {
                    dmEmpty.listRowBackground(Color.clear).listRowSeparator(.hidden)
                }
            }
            .listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 1)
            .scrollContentBackground(.hidden)
            .contentMargins(.bottom, 88, for: .scrollContent)
            .overlay(alignment: .top) { unreadPill(up: true, proxy: proxy) }
            .overlay(alignment: .bottom) { unreadPill(up: false, proxy: proxy).padding(.bottom, 76) }
            .softBottomEdge()
            .refreshable { await model.reconnectAndWait() }
            .safeAreaInset(edge: .top, spacing: 0) { awayBanner }
            .overlay { emptyOverlay }
            // A new direct message: the app's new-chat flow (a Bot or a person). Not while an empty filter shows its own.
            .modifier(DMPlus(shown: !dmsItems.isEmpty || model.sidebar.isEmpty) { sheet = .new })
            .navigationTitle("DMs")
            .tabTop(PhoneTabHeader(title: "DMs", openYou: { go(.you) }))
        }
    }

    @ViewBuilder private var screen: some View {
        if mode == .home {
            homeList.navigationTitle(model.openServer.map { model.serverEntry($0).name } ?? "Início")
        } else {
            dmsList
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            screen
            // Servers (12/11): every folder is one. Editar servidor and Novo servidor are the same form (name, icon, colour,
            // Sobre o projeto); a new one starts with the Bot or team you held, or empty from the + and the switcher.
            .sheet(item: $renamingFolder) { PhoneServerForm(editing: $0) }
            .sheet(isPresented: Binding(get: { newFolderWith != nil }, set: { if !$0 { newFolderWith = nil } })) {
                PhoneServerForm(botIds: newFolderWith ?? [])
            }
            .sheet(isPresented: $pickingServer) {
                PhoneServerPicker { pickingServer = false; newFolderName = ""; DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { newFolderWith = [] } }
            }
            .sheet(isPresented: $showRoutines) {
                NavigationStack {
                    PhoneRoutines().toolbar { CloseItem { showRoutines = false } }
                }
            }
            .sheet(isPresented: $showPlans) { PhonePlans().presentationDetents([.medium, .large]) }
            .confirmationDialog("Excluir \(deletingBot?.name ?? "")?", isPresented: Binding(get: { deletingBot != nil }, set: { if !$0 { deletingBot = nil } }), titleVisibility: .visible) {
                Button("Excluir", role: .destructive) { if let b = deletingBot { model.deleteBot(b.id) }; deletingBot = nil }
                Button("Cancelar", role: .cancel) { deletingBot = nil }
            } message: { Text("A conversa e o histórico deste Bot somem. Os arquivos na Biblioteca ficam.") }
            // It's a conversation underneath: what was said in it goes with it (the Mac's words).
            .confirmationDialog("Apagar o servidor \u{201C}\(deletingServer?.title ?? "")\u{201D}?", isPresented: Binding(get: { deletingServer != nil }, set: { if !$0 { deletingServer = nil } }), titleVisibility: .visible) {
                Button("Apagar servidor", role: .destructive) {
                    if let f = deletingServer { if model.focusFolder == f.id { model.openServer(nil) }; model.deleteGroup(f.id) }
                    deletingServer = nil
                }
                Button("Cancelar", role: .cancel) { deletingServer = nil }
            } message: { Text("Os Bots e os canais dele voltam para DMs e continuam com as conversas deles. O que estava escrito sobre o projeto some.") }
            .phoneRoutes(path: $path)
            // A page's link (Copiar link na página): pushed over whatever is open.
            .onChange(of: model.openPageId) { _, id in
                guard mode == .home, let id else { return }
                path.append(.page(id)); model.openPageId = nil
            }
            // The share extension's list (Compartilhar → Bots) follows yours; again once connected,
            // when the share sheet's row (ShareSuggestions) may be seeded and pruned.
            .task(id: [model.connection == .live ? "live" : ""] + model.sidebar.map(\.id)) { if mode == .home { model.publishShareTargets() } }
            .task { if mode == .home { await PhoneUpdates.shared.check() } }
            #if DEBUG
            // `-previewDemo YES -previewRoute profile:team` (debug builds): opens a screen at launch,
            // for screenshots of the made-up account without tapping through.
            .task {
                guard mode == .home, DemoData.on, let r = UserDefaults.standard.string(forKey: "previewRoute") else { return }
                try? await Task.sleep(for: .milliseconds(600))
                let parts = r.split(separator: ":", maxSplits: 1).map(String.init)
                switch parts.first {
                case "new": sheet = .new
                case "new-bot": sheet = .newBot
                case "servers": pickingServer = true
                // `server:folder-yt` opens that server; `server:` Todos.
                case "server": model.openServer(parts.count > 1 ? parts[1] : nil)
                case "chat": if parts.count > 1 { path = [.chat(parts[1])] }
                case "profile": if parts.count > 1 { path = [.chat(parts[1]), .profile(parts[1])] }
                case "computer": path = [.computer(parts.count > 1 ? parts[1] : nil)]
                case "widgets": widgetGallery = true
                case "thread": if parts.count > 1, let m = model.messages[parts[1]] { path = [.chat(m.conversationId), .thread(m.id)] }
                case "page": if parts.count > 1, let p = model.pages[parts[1]] { path = [.chat(p.conversationId), .page(p.id)] }
                default: break
                }
            }
            .fullScreenCover(isPresented: $widgetGallery) { WidgetGallery() }
            #endif
            .bulkPage(bulk, count: 0, actions: [
                BulkAction("Mover para…", menu: moveMenu()),
                BulkAction("Ocultar \(bulk.selected.count)", role: .primary) { hideSelected() },
            ], selectButton: false)
            .onChange(of: (mode == .dms ? dmsItems : model.listRows(filter).flatMap(\.items)).filter { !$0.isGroup }.map(\.id), initial: true) { _, ids in bulk.order = ids }
        }
        .sheet(item: $sheet) { s in
            switch s {
            case .apps: NavigationStack { PhoneConnectorCatalog().navigationTitle("Aplicativos").navigationBarTitleDisplayMode(.inline) }
            case .new: PhoneNewChat { open($0) }
            case .newBot: PhoneNewBot(open: { open($0) })
            case .newGroup: PhoneNewChat(open: { open($0) }, start: .group)
            case .importBots: PhoneNewChat(open: { open($0) }, start: .importing)
            case .newFolder: EmptyView()
            }
        }
    }

    private func open(_ conversationId: String) {
        sheet = nil
        path = [.chat(conversationId)]
    }

}

extension View {
    /// Where a tab's stack can go (Conversas' and Atividade's): a chat, a profile, a computer, a thread, a page.
    func phoneRoutes(path: Binding<[PhoneRoute]>) -> some View {
        navigationDestination(for: PhoneRoute.self) { route in
            // Inside a chat only the composer sits at the bottom (Slack's, WhatsApp's): the tab bar leaves on push.
            Group {
                switch route {
                case .chat(let id): PhoneConversation(conversationId: id, path: path)
                case .profile(let id): PhoneProfile(conversationId: id, path: path)
                case .computer(let botId): PhoneComputer(botId: botId)
                case .thread(let id): PhoneThread(parentId: id)
                case .page(let id): PageScreen(id: id)
                }
            }
            .toolbar(.hidden, for: .tabBar)
        }
    }
}

extension AppModel {
    /// Pull to refresh: connects again and waits until it is live or offline (half a second at least, so the
    /// spinner is seen; about 8 s at most, when the answer is still on its way).
    func reconnectAndWait() async {
        connect()
        try? await Task.sleep(for: .milliseconds(500))
        let deadline = Date().addingTimeInterval(7.5)
        while connection == .connecting, Date() < deadline, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }
}

/// One conversation in the list: the shared two-layer row (BotKitUI's BotRow, 52 tall here): name and time, then
/// what it's doing, what it wants from you or its role; one badge and one icon (12/11).
struct PhoneRow: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    let asking: Bool
    /// A team: whether its Bots are showing, and the ⌄ that shows or hides them.
    var open = false
    var onToggle: (() -> Void)? = nil

    private var face: BotRow.Face {
        if item.conversation.isContainer {
            return .group(members: model.teamAvatar(item.conversation).map { ($0.name, $0.avatarSeed) }, person: AppModel.myName, photo: AppModel.myPhoto)
        }
        if item.isGroup {
            let f = model.groupFace(item.id)
            return .group(members: item.members.map { ($0.name, $0.avatarSeed) }, person: f?.name ?? AppModel.myName,
                          photo: f?.photo ?? AppModel.myPhoto, personFirst: f != nil)
        }
        return .bot(seed: item.bot.avatarSeed, photo: item.bot.avatarUrl)
    }
    private var status: BotRow.Status {
        if let w = item.waiting { return .waiting(w) }
        if !item.isGroup && model.isArriving(item.bot.id) { return .arriving }
        return item.working ? .working(item.preview) : .idle
    }

    var body: some View {
        if item.isGroup && !item.conversation.isFolder { channelRow } else { botRow }
    }

    /// A group conversation is a channel (12/11): # and its name, the count of what's new; 52 tall like the rest.
    private var channelRow: some View {
        ChannelRow(item.conversation.title ?? item.title, slug: item.conversation.title != nil,
                   unread: item.unread ? max(item.unreadCount, 1) : 0, waiting: item.waiting,
                   working: model.workingSeed(item).map { BotHue.color(for: $0) }, pinned: item.pinned,
                   said: item.preview, author: item.author)
            .density(.roomy)
    }

    private var botRow: some View {
        BotRow(item.title, face: face, status: status, role: item.isGroup ? nil : item.bot.label, preview: item.preview,
               unread: item.unread, pinned: item.pinned)
            .dozing(since: model.idleSince(item))
            .summarized(item.summarized)
            .leads(!item.isGroup && model.leadsTeam(item.bot.id))
            .density(.roomy)
            .trailingRoom(onToggle != nil && item.conversation.isContainer ? 34 : 0)
            .overlay(alignment: .trailing) {
                if item.conversation.isContainer, let onToggle {
                    Image(systemName: "chevron.down").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.textMuted)
                        .rotationEffect(.degrees(open ? 180 : 0))
                        .animation(.easeOut(duration: Motion.base), value: open)
                        .frame(width: 34, height: 44).contentShape(Rectangle())
                        .onTapGesture(perform: onToggle)
                        .accessibilityElement().accessibilityLabel(open ? "Esconder os Bots da equipe" : "Ver os Bots da equipe")
                        .accessibilityAddTraits(.isButton).accessibilityAction { onToggle() }
                }
            }
    }
}

/// One chat on Início, Slack's density: the mascot (or # for a channel), the name in semibold when there's something new,
/// its last message under it, and on the right the count of what's new, amber when it waits on you. 52 tall.
struct HomeRow: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    private var isChannel: Bool { item.isGroup && !item.conversation.isFolder }
    private var name: String { isChannel ? item.conversation.title.map(ChannelName.display) ?? item.title : item.title }

    var body: some View {
        let hot = item.unread || item.waiting != nil
        let count = max(item.unreadCount, 1)
        HStack(spacing: Space.md) {
            Group {
                if isChannel {
                    Image(systemName: "number").font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(item.working ? Color.success : hot ? Color.text : Color.textMuted)
                } else {
                    BotAvatar(name: item.bot.name, seed: item.bot.avatarSeed, size: 34, state: item.working ? .working : .idle, photo: item.bot.avatarUrl)
                        .dozing(since: model.idleSince(item))
                }
            }
            .frame(width: 36, height: 36)
            // The name, and under it the last thing said (Alex, 13/11: "faltou a última mensagem dos Bots"): what it
            // wants from you in amber when it waits on you.
            VStack(alignment: .leading, spacing: 1) {
                Text(name).textStyle(.body).fontWeight(hot ? .semibold : .regular).foregroundStyle(hot ? Color.text : Color.textMuted)
                    .lineLimit(1).truncationMode(.tail)
                if let line {
                    // Dark like the name while it's unread, as the name is (Alex, 13/11). A channel puts who said it first,
                    // in bold ("Nick Fury: …", Alex, 14/11).
                    Group {
                        if item.waiting == nil, let author = item.author {
                            Text("\(Text(author).fontWeight(.semibold).foregroundStyle(item.unread ? Color.text : Color.textMuted)): \(line)")
                        } else { Text(line) }
                    }
                    .textStyle(.small).foregroundStyle(item.waiting != nil ? Color.warning : item.unread ? Color.text : Color.textSubtle)
                    .lineLimit(1).truncationMode(.tail)
                }
            }
            Spacer(minLength: Space.sm)
            if item.waiting != nil || item.unread {
                // The one "esperando você" look when it waits on you (warning with the background's ink); else the unread blue.
                Text(ChannelName.count(count)).scaledFont(size: 12, weight: .bold).monospacedDigit()
                    .foregroundStyle(item.waiting != nil ? Color.bg : Color.onAccent)
                    .padding(.horizontal, 7).frame(minWidth: 22, minHeight: 20)
                    .background(Capsule().fill(item.waiting != nil ? Color.warning : Color.unread))
                    .fixedSize()
            }
        }
        .padding(.horizontal, Space.xs).padding(.vertical, Space.xxs)
        .frame(minHeight: isChannel && line == nil ? 44 : 52)
        // A channel where a Bot is working: the light in that Bot's colour passing behind, only while it works (the Mac's).
        .background {
            if isChannel, item.working, let seed = model.workingSeed(item) {
                RowGlow(color: BotHue.color(for: seed)).clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .padding(.horizontal, -Space.xs)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label(count))
        .accessibilityAddTraits(.isButton)
    }

    /// What waits on you, else the last message, one line; nothing for a chat with no messages yet. A channel shows its
    /// last message with who said it (Alex, 14/11), and lights up while a Bot works in it.
    private var line: String? {
        let text = (item.waiting ?? item.preview).trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    private func label(_ n: Int) -> String {
        var parts = [isChannel ? "canal \(name)" : name]
        if let line, item.waiting == nil { parts.append(item.author.map { "\($0): \(line)" } ?? line) }
        if let w = item.waiting { parts.append("esperando você: \(w)") }
        else if item.unread { parts.append(n == 1 ? "1 não lida" : "\(n) não lidas") }
        if item.working { parts.append("trabalhando") }
        return parts.joined(separator: ", ")
    }
}

/// A section's name on Início, like the Mac's: the name (after the server's tile for a server's own) and a ⌄ that turns when folded,
/// with how many are inside while folded.
struct HomeSectionHeader: View {
    let title: String
    let symbol: String
    var tile: ServerEntry?
    let folded: Bool
    let count: Int
    /// Room for the + laid over the right end.
    var addRoom = false
    var body: some View {
        HStack(spacing: Space.sm) {
            // Only a server's own tile: no # or ✦ before Canais, Bots or Fixados, as on the Mac (Alex, 14/11).
            if let tile { ServerTile(tile, size: 20).frame(width: 28, height: 20) }
            Text(title).textStyle(.callout).foregroundStyle(Color.textMuted).lineLimit(1)
            Image(systemName: "chevron.down").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.textSubtle)
                .rotationEffect(.degrees(folded ? -90 : 0))
                .motion(.easeOut(duration: Motion.fast), value: folded)
            Spacer(minLength: Space.sm)
            if folded, count > 0 { Text("\(count)").textStyle(.small).monospacedDigit().foregroundStyle(Color.textSubtle) }
            if addRoom { Color.clear.frame(width: 40, height: 1) }
        }
        .padding(.horizontal, Space.xs)
        .padding(.top, Space.md).padding(.bottom, Space.xxs)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(folded ? "\(title), recolhido, \(count)" : title)
        .accessibilityHint(folded ? "Toque para mostrar" : "Toque para recolher")
        .accessibilityAddTraits([.isHeader, .isButton])
    }
}

enum PhoneTime {
    /// 14:32 today, "Ontem", the weekday this week, else the date.
    /// The list's own (BotKitUI's ListTime), so the rows and everything else say it the same way.
    static func short(_ d: Date, now: Date = .now) -> String { ListTime.short(d, now: now) }
}

/// The dot on a Bot's mascot in the list: green while it works, amber "?" while it waits for you.
struct StateBadge: View {
    let asking: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        ZStack {
            // Working: a ring keeps spreading out from the dot, so it reads as alive. As a layer (BotKitUI): a
            // TimelineView here redrew every working row of the list at the full frame rate (review, 09/11).
            if !asking && !reduceMotion { SpreadingRing(size: 18, color: Color.success) }
            Circle().fill(asking ? Color.warning : Color.success)
                .overlay(Circle().stroke(Color.bg, lineWidth: 2.5))
            if asking { Text("?").textStyle(.caption).fontWeight(.heavy).foregroundStyle(Color.bg) }
        }
        .frame(width: 18, height: 18)
        .accessibilityLabel(asking ? "Esperando você" : "Trabalhando")
    }
}

/// Three squares and a plus, the connected apps' mark (like the Grok app's).
struct AppsGridIcon: View {
    var body: some View {
        GeometryReader { g in
            let side = (g.size.width - 4) / 2
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: side * 0.28).stroke(lineWidth: 2).frame(width: side, height: side)
                RoundedRectangle(cornerRadius: side * 0.28).stroke(lineWidth: 2).frame(width: side, height: side).offset(x: side + 4)
                RoundedRectangle(cornerRadius: side * 0.28).stroke(lineWidth: 2).frame(width: side, height: side).offset(y: side + 4)
                Image(systemName: "plus").font(.system(size: side * 1.05, weight: .semibold)).frame(width: side, height: side).offset(x: side + 4, y: side + 4)
            }
        }
        .foregroundStyle(Color.text)
    }


}

/// A Bot's row can be picked (Ocultar, Mover para…); teams and folders can't.
private struct OptionalPickable: ViewModifier {
    let item: AppModel.SidebarItem?
    let bulk: BulkSelection<String>
    func body(content: Content) -> some View {
        if let item, !item.isGroup { content.bulkRow(item.id, in: bulk, label: item.title) } else { content }
    }
}

private struct PickableBot: ViewModifier {
    let item: AppModel.SidebarItem
    let bulk: BulkSelection<String>
    func body(content: Content) -> some View {
        if item.isGroup { content } else { content.bulkRow(item.id, in: bulk, label: item.title) }
    }
}

/// A direct chat's face on a rounded square (DMs, Buscar): a Bot's mascot on the soft fill of its colour, a person's
/// photo or initials, a channel's #.
struct DMFace: View {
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

/// BotTile (a Bot's face as a tile) lives in BotKitUI: the Mac's Esperando você and ⌘K draw it too.

/// One of the tiles on DMs' top: the face, 64 pt, and the name in two lines under it; a dot when something's new, the
/// amber "?" when it waits on you.
struct DMTile: View {
    let item: AppModel.SidebarItem
    @ScaledMetric(relativeTo: .caption) private var width: CGFloat = 72
    var body: some View {
        VStack(spacing: 6) {
            DMFace(item: item, size: 64)
                .overlay(alignment: .topTrailing) {
                    if item.waiting != nil {
                        Image(systemName: "questionmark").font(.system(size: 10, weight: .heavy)).foregroundStyle(Color.bg)
                            .frame(width: 20, height: 20).background(Circle().fill(Color.warning))
                            .overlay(Circle().stroke(Color.bg, lineWidth: 2)).offset(x: 5, y: -5)
                    } else if item.unread {
                        Circle().fill(Color.unread).frame(width: 14, height: 14)
                            .overlay(Circle().stroke(Color.bg, lineWidth: 2)).offset(x: 4, y: -4)
                    }
                }
            Text(item.title).textStyle(.caption).fontWeight(item.unread || item.waiting != nil ? .semibold : .regular)
                .foregroundStyle(Color.text).lineLimit(2).multilineTextAlignment(.center)
                .frame(width: max(width, 72))
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([item.title, item.waiting.map { "esperando você: \($0)" }, item.unread ? "não lida" : nil].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }
}

/// A row of DMs, Slack's density: the face, the name and when, the last thing said under it (in amber when it waits on
/// you), the count of what's new on the right.
struct DMRow: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    var body: some View {
        let hot = item.unread || item.waiting != nil
        let line = (item.waiting ?? item.previewLine).trimmingCharacters(in: .whitespacesAndNewlines)
        let isChannel = item.isGroup && !model.isGuest(item.id)
        let name: String = isChannel ? (item.conversation.title.map(ChannelName.display) ?? item.title) : item.title
        let shown: String = line.isEmpty ? (item.isGroup ? "Nenhuma mensagem ainda" : item.bot.label ?? "Bot") : line
        let lineColor: Color = item.waiting != nil ? Color.warning : item.unread ? Color.text : Color.textMuted
        HStack(spacing: Space.md) {
            DMFace(item: item, size: 44)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                    Text(name)
                        .textStyle(.body).fontWeight(hot ? .semibold : .regular).foregroundStyle(Color.text).lineLimit(1)
                    Spacer(minLength: Space.xs)
                    if let at = item.conversation.lastMessageAt {
                        Text(PhoneTime.short(at)).textStyle(.small).monospacedDigit().foregroundStyle(hot ? Color.text : Color.textSubtle)
                    }
                }
                HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                    Text(shown)
                        .textStyle(.small).foregroundStyle(lineColor)
                        .lineLimit(1).truncationMode(.tail)
                    Spacer(minLength: Space.xs)
                    if hot {
                        Text(ChannelName.count(max(item.unreadCount, 1))).scaledFont(size: 12, weight: .bold).monospacedDigit()
                            .foregroundStyle(item.waiting != nil ? Color.bg : Color.onAccent)
                            .padding(.horizontal, 7).frame(minWidth: 22, minHeight: 20)
                            .background(Capsule().fill(item.waiting != nil ? Color.warning : Color.unread))
                            .fixedSize()
                    }
                }
            }
        }
        .padding(.vertical, Space.sm)
        .frame(minHeight: 60)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label(line))
        .accessibilityAddTraits(.isButton)
    }
}

extension DMRow {
    fileprivate func label(_ line: String) -> String {
        var parts: [String] = [item.title]
        if let w = item.waiting { parts.append("esperando você: \(w)") } else if !line.isEmpty { parts.append(line) }
        if item.unread { parts.append("não lida") }
        return parts.joined(separator: ", ")
    }
}

/// An empty filter's drawing: three of your Bots side by side, the middle one larger (asleep when everything's read);
/// for Pessoas, two people's silhouettes with one of your Bots between them.
private struct DMEmptyArt: View {
    let seeds: [String]
    let people: Bool
    let asleep: Bool
    var body: some View {
        HStack(alignment: .bottom, spacing: -8) {
            if people {
                person
                Mascot(seed: seeds.first ?? "m:0:3", size: 64).zIndex(1)
                person
            } else {
                ForEach(Array(seeds.enumerated()), id: \.offset) { i, seed in
                    Mascot(seed: seed, size: i == 1 ? 72 : 52).asleep(asleep)
                        .zIndex(i == 1 ? 1 : 0)
                }
            }
        }
        .accessibilityHidden(true)
    }
    private var person: some View {
        Image(systemName: "person.fill").font(.system(size: 26, weight: .medium)).foregroundStyle(Color.textSubtle)
            .frame(width: 52, height: 52)
            .background(RoundedRectangle(cornerRadius: 15, style: .continuous).fill(Color.surface2))
    }
}

/// DMs' floating +, only when the list has no button of its own.
private struct DMPlus: ViewModifier {
    let shown: Bool
    let action: () -> Void
    func body(content: Content) -> some View {
        if shown { content.floatingPlus("Nova mensagem", action: action) } else { content }
    }
}
