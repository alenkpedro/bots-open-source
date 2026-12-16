// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Search on the iPhone: everything, or only messages, Bots, groups or files.
struct PhoneSearch: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// The Buscar tab (PhoneTabs): the tabs' shared top and its own field under it, no Fechar (nothing to close).
    var asTab = false
    var openYou: () -> Void = {}
    /// Changes each time the Buscar tab is chosen: the field in the top opens, focused.
    var call = 0
    @State private var fieldOpen = true
    let open: (String) -> Void
    @State private var query = ""
    /// `query` once typing pauses: going through every message on each keystroke made typing stutter.
    @State private var settled = ""
    @State private var filter = Filter.all
    /// The last ~10 searches, newest first (one per line): kept when one is used (a result opened, or Buscar pressed).
    @AppStorage("recentSearches") private var recentSaved = ""
    private var recentSearches: [String] { recentSaved.split(separator: "\n").map(String.init) }
    private func remember(_ q: String) {
        let q = q.trimmingCharacters(in: .whitespacesAndNewlines)
        guard q.count >= 2 else { return }
        recentSaved = ([q] + recentSearches.filter { $0.caseInsensitiveCompare(q) != .orderedSame }).prefix(10).joined(separator: "\n")
    }
    /// What Buscar opens on before you type: its pages.
    enum Page: Hashable { case searches, files }
    @State private var pages: [Page] = []
    private var typing: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    enum Filter: String, CaseIterable { case all = "Tudo", messages = "Mensagens", bots = "Bots", groups = "Equipes", files = "Arquivos", routines = "Rotinas" }

    struct Hit: Identifiable { let id: String; let title: String; let detail: String; let icon: Icon; let conversationId: String
        enum Icon { case bot(Bot), group([Bot]), symbol(String) } }

    private var hits: [Hit] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        func has(_ s: String?) -> Bool { q.isEmpty || AppModel.searchKey(s ?? "").contains(AppModel.searchKey(q)) || (s ?? "").lowercased().contains(q) }
        var out: [Hit] = []
        if filter == .all || filter == .bots {
            for b in model.searchBots(q) {
                if let c = model.directConversation(of: b.id) {
                    out.append(Hit(id: "b" + b.id, title: b.name, detail: b.description.isEmpty ? "Bot" : b.description, icon: .bot(b), conversationId: c.id))
                }
            }
        }
        if filter == .all || filter == .groups {
            for c in model.conversations.values where c.kind == "group" {
                let title = AppModel.groupTitle(c, model.members(c))
                if has(title) { out.append(Hit(id: "g" + c.id, title: title, detail: "Equipe", icon: .group(model.members(c)), conversationId: c.id)) }
            }
        }
        if filter == .all || filter == .files {
            for f in model.files.values.sorted(by: { $0.createdAt > $1.createdAt }) where has(f.name) && (!q.isEmpty || filter == .files) {
                guard let cid = f.conversationId else { continue }
                out.append(Hit(id: "f" + f.id, title: f.name, detail: PhoneTime.short(f.createdAt), icon: .symbol("doc"), conversationId: cid))
            }
        }
        if filter == .all && !q.isEmpty || filter == .routines {
            for r in model.routines.values.sorted(by: { $0.name < $1.name }) where has(r.name) || has(r.instructions) {
                guard let c = model.directConversation(of: r.botId) else { continue }
                out.append(Hit(id: "r" + r.id, title: r.name, detail: "Rotina · \(model.bots[r.botId]?.name ?? "Bot") · \(r.enabled ? "ligada" : "pausada")",
                               icon: .symbol("clock.arrow.circlepath"), conversationId: c.id))
            }
        }
        let mq = settled.trimmingCharacters(in: .whitespaces).lowercased()
        if (filter == .all || filter == .messages), mq.count >= 2 {
            let found = model.messages.values.filter { ($0.kind == "text" || $0.kind == "handoff") && $0.body.lowercased().contains(mq) }
                .sorted { $0.createdAt > $1.createdAt }.prefix(30)
            for m in found {
                let who = m.authorKind == "user" ? "Você" : m.authorBotId.flatMap { model.bots[$0]?.name } ?? "Bot"
                let place = model.conversations[m.conversationId].map { c in
                    c.kind == "group" ? AppModel.groupTitle(c, model.members(c)) : (c.botIds.first.flatMap { model.bots[$0]?.name } ?? "")
                } ?? ""
                let plain = m.body.replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "**", with: "").replacingOccurrences(of: "`", with: "")
                out.append(Hit(id: "m" + m.id, title: plain, detail: "\(who) em \(place) · \(PhoneTime.short(m.createdAt))",
                               icon: .symbol("text.bubble"), conversationId: m.conversationId))
            }
        }
        return out
    }

    var body: some View {
        // Worked out once per change: the list and the empty state each asked for it, twice a keystroke (review, 09/11).
        let found = typing || filter != .all ? hits : []
        NavigationStack(path: $pages) {
            VStack(spacing: 0) {
                List {
                    if !typing && filter == .all { suggestions }
                    ForEach(found) { h in
                        Button { remember(query); open(h.conversationId) } label: {
                            HStack(spacing: Space.sm) {
                                switch h.icon {
                                case .bot(let b): BotAvatar(name: b.name, seed: b.avatarSeed, size: 34, photo: b.avatarUrl)
                                case .group(let ms): GroupAvatar(members: ms.map { ($0.name, $0.avatarSeed) }, person: AppModel.myName, personPhoto: AppModel.myPhoto, size: 34)
                                case .symbol(let s): Image(systemName: s).foregroundStyle(Color.textMuted).frame(width: 34, height: 34)
                                }
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(h.title).textStyle(.body).foregroundStyle(Color.text).lineLimit(2)
                                    Text(h.detail).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                                }
                            }
                        }
                        .listRowBackground(asTab ? Color.clear : Color.bg)
                    }
                }
                .listStyle(.plain)
                .environment(\.defaultMinListRowHeight, 1)
                .overlay { if found.isEmpty && (typing || filter != .all) { ContentUnavailableView.search(text: query) } }
                // The filters over the list, not before it in a stack: the list is the scroll view the bars see,
                // so the rows fade into the tab bar's glass (a scroller before it took the edge effect).
                .safeAreaInset(edge: .top, spacing: 0) {
                    if typing || filter != .all {
                    VStack(spacing: 0) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Space.xs) {
                            ForEach(Filter.allCases, id: \.self) { f in
                                Button(f.rawValue) { filter = f }
                                    .buttonStyle(BotButtonStyle(filter == f ? .secondary : .ghost, size: .sm))
                                    .accessibilityAddTraits(filter == f ? .isSelected : [])
                            }
                        }
                        .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
                    }
                    }
                    .background(asTab ? Color.clear : Color.bg)
                    }
                }
                .softBottomEdge()
            }
            .modifier(SearchChrome(asTab: asTab, query: $query, open: $fieldOpen, call: call, openYou: openYou, submit: { remember(query) }))
            .navigationDestination(for: Page.self) { page in
                switch page {
                case .searches: recentSearchesPage
                case .files: recentFilesPage
                }
            }
            .onChange(of: call) { fieldOpen = true }
            .task(id: query) {
                guard (try? await Task.sleep(for: .milliseconds(250))) != nil else { return }   // a newer keystroke took over
                settled = query
            }
            .navigationTitle("Buscar").navigationBarTitleDisplayMode(.inline)
            .toolbar { if !asTab { CloseItem { dismiss() } } }
        }
    }
}

/// The sheet: the page's colour and the field under its title. The tab: the tabs' shared top (PhoneTabHeader).
private struct SearchChrome: ViewModifier {
    let asTab: Bool
    @Binding var query: String
    @Binding var open: Bool
    let call: Int
    let openYou: () -> Void
    let submit: () -> Void
    func body(content: Content) -> some View {
        if asTab { content.tabTop(PhoneTabHeader(title: "Buscar", search: $query, searchOpen: $open, searchCall: call, onSubmit: submit, openYou: openYou)) }
        else { content.background(Color.bg).searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar").onSubmit(of: .search, submit) }
    }
}

/// Before you type (Alex, 14/11, after Slack's): ask your main Bot, the last searches, the last files, then the
/// conversations you opened last. Typing swaps it all for the results.
extension PhoneSearch {
    @ViewBuilder var suggestions: some View {
        if let main = model.primaryBot, let chat = model.directConversation(of: main.id) {
            // The one thing only Bots has here leads (critic, 14/11): a block in the main Bot's colour.
            let shape = RoundedRectangle(cornerRadius: Radius.xl, style: .continuous)
            Button { open(chat.id) } label: {
                HStack(spacing: Space.md) {
                    BotTile(seed: main.avatarSeed, photo: main.avatarUrl, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Perguntar ao \(main.name)").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text("Pergunte o que quiser, numa conversa só com ele.").textStyle(.small).foregroundStyle(Color.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up.right").font(.system(size: 14, weight: .semibold)).foregroundStyle(BotHue.inkColor(for: main.avatarSeed))
                }
                .padding(Space.md)
                .background(shape.fill(BotHue.color(for: main.avatarSeed).opacity(0.12)))
                .contentShape(shape)
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            .modifier(SuggestionRow(top: Space.md, bottom: Space.sm))
            .accessibilityHint("Abre a conversa com o seu Bot principal")
        }
        Button { pages = [.searches] } label: {
            suggestionLine(title: "Buscas recentes", detail: recentSearches.first) { symbol("clock.arrow.circlepath") }
        }
        .buttonStyle(.plain).modifier(SuggestionRow())
        Button { pages = [.files] } label: {
            suggestionLine(title: "Arquivos recentes") { symbol("doc.on.doc") }
        }
        .buttonStyle(.plain).modifier(SuggestionRow())
        let recent = recentChats
        if !recent.isEmpty {
            Rectangle().fill(Color.border).frame(height: 0.5)
                .modifier(SuggestionRow(top: Space.sm, bottom: Space.sm))
                .accessibilityHidden(true)
            Text("Conversas recentes").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                .accessibilityAddTraits(.isHeader)
                .modifier(SuggestionRow(top: Space.xs, bottom: Space.xxs))
            ForEach(recent) { item in
                Button { open(item.id) } label: {
                    HStack(spacing: Space.md) {
                        DMFace(item: item, size: 44)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(item.title).textStyle(.body).foregroundStyle(Color.text).lineLimit(1)
                            let line = (item.waiting ?? item.preview).trimmingCharacters(in: .whitespacesAndNewlines)
                            if !line.isEmpty {
                                Text(line).textStyle(.small).foregroundStyle(item.waiting != nil ? Color.warning : Color.textMuted).lineLimit(1)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: Layout.listRowPhone).contentShape(Rectangle())
                    .accessibilityElement(children: .combine)
                }
                .buttonStyle(.plain).modifier(SuggestionRow())
            }
        }
    }

    /// The chats you read last (reading one is opening it), then the latest to move; teams' containers and folders aside.
    private var recentChats: [AppModel.SidebarItem] {
        let items = model.sidebar.filter { !$0.conversation.isFolder && !$0.conversation.isContainer }
        return Array(items.sorted {
            let (a, b) = ($0.conversation.lastReadAt ?? .distantPast, $1.conversation.lastReadAt ?? .distantPast)
            if a != b { return a > b }
            return ($0.conversation.lastMessageAt ?? .distantPast) > ($1.conversation.lastMessageAt ?? .distantPast)
        }.prefix(5))
    }

    private func symbol(_ name: String) -> some View {
        Image(systemName: name).font(.system(size: 18, weight: .medium)).foregroundStyle(Color.text)
    }

    /// A line of the suggestions: its face or symbol in a 32 pt column, the title, a hint on the right, a › when it opens a page.
    private func suggestionLine<Lead: View>(title: String, detail: String? = nil, chevron: Bool = true, @ViewBuilder lead: () -> Lead) -> some View {
        HStack(spacing: Space.md) {
            lead().frame(width: 44, height: 32)
            Text(title).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
            Spacer(minLength: Space.sm)
            if let detail { Text(detail).textStyle(.small).foregroundStyle(Color.textSubtle).lineLimit(1).truncationMode(.tail) }
            if chevron { Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textSubtle) }
        }
        .frame(minHeight: 48).contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Buscas recentes: a tap searches again; swipe to forget one, or Limpar for all.
    var recentSearchesPage: some View {
        List {
            ForEach(recentSearches, id: \.self) { q in
                Button { query = q; fieldOpen = true; pages = [] } label: {
                    HStack(spacing: Space.md) {
                        Image(systemName: "magnifyingglass").foregroundStyle(Color.textMuted)
                        Text(q).textStyle(.body).foregroundStyle(Color.text).lineLimit(2)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .listRowBackground(Color.bg)
                .swipeActions { Button("Esquecer", role: .destructive) { recentSaved = recentSearches.filter { $0 != q }.joined(separator: "\n") } }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden).background(Color.bg)
        .overlay {
            if recentSearches.isEmpty {
                ContentUnavailableView("Nenhuma busca ainda", systemImage: "clock.arrow.circlepath",
                                       description: Text("O que você buscar e abrir fica aqui para buscar de novo."))
            }
        }
        .navigationTitle("Buscas recentes").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !recentSearches.isEmpty { ToolbarItem(placement: .topBarTrailing) { Button("Limpar") { recentSaved = "" } } }
        }
    }

    /// Arquivos recentes: the Biblioteca's newest files, its rows.
    var recentFilesPage: some View {
        let files = Array(model.files.values.filter { !$0.isVoiceMessage }.sorted { $0.createdAt > $1.createdAt }.prefix(30))
        return List(files) { f in
            Button { model.preview(f) } label: { LibraryFileRow(file: f) }
                .buttonStyle(.plain)
                .disabled(f.storagePath == nil)   // only the Mac has it
                .listRowBackground(Color.bg)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden).background(Color.bg)
        .overlay {
            if files.isEmpty {
                ContentUnavailableView("Nenhum arquivo ainda", systemImage: "doc",
                                       description: Text("O que os Bots criarem e o que você mandar nas conversas aparece aqui."))
            }
        }
        .navigationTitle("Arquivos recentes").navigationBarTitleDisplayMode(.inline)
    }
}

/// A suggestion's place in the list: on the page, no separator, the page's margins.
private struct SuggestionRow: ViewModifier {
    var top: CGFloat = 0
    var bottom: CGFloat = 0
    func body(content: Content) -> some View {
        content.listRowBackground(Color.clear).listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: top, leading: Space.lg, bottom: bottom, trailing: Space.lg))
    }
}
