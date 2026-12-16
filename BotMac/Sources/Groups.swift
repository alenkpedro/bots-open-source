// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// S11: pick 2 or more Bots and (optionally) a name.
struct NewGroupSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var picked: [String] = []
    @State private var title = ""
    @State private var team = false
    @State private var leader: String?
    @State private var roles: [String: String] = [:]
    /// Bots written here by hand ("+ Novo Bot"), made when the group is.
    @State private var drafts: [AppModel.NewBotDraft] = []
    @State private var working = false
    @Namespace private var modeSpace
    /// Novo canal (12/11): the same sheet, worded as a channel, with its topic in one line.
    @State private var channel = false
    @State private var topic = ""

    /// "Nova mesa" in a folder: only that folder's Bots.
    @State private var inFolder: Conversation?
    private var bots: [Bot] { model.myBots.filter { !$0.hidden && (inFolder?.botIds.contains($0.id) ?? true) }.sorted { $0.createdAt < $1.createdAt } }
    private var valid: Bool { AppModel.groupLimits.contains(picked.count) && drafts.allSatisfy { !$0.name.trimmingCharacters(in: .whitespaces).isEmpty } }
    private func name(_ id: String) -> String { model.bots[id]?.name ?? drafts.first { $0.id == id }.map { $0.name.isEmpty ? "Novo Bot" : $0.name } ?? "?" }

    /// Under the name: who's in it so far, or what's missing.
    private var status: String {
        let names = picked.map(name)
        switch names.count {
        case 0: return "Escolha pelo menos 2 Bots"
        case 1: return "\(names[0]) e mais 1, pelo menos"
        case 2: return "\(names[0]) e \(names[1])"
        default: return "\(names.prefix(2).joined(separator: ", ")) e mais \(names.count - 2)"
        }
    }

    // Alex, 23/10 ("essa UI de nova equipe tá muito feia"): the team's face and name on top, the Bots as a
    // grid of mascots to tap, and the two ways to work as cards, instead of a long list of descriptions.
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            HStack(spacing: Space.md) {
                Group {
                    if picked.isEmpty {
                        Circle().strokeBorder(Color.border, style: StrokeStyle(lineWidth: 1.5, dash: [4, 4]))
                            .overlay(Image(systemName: channel ? "number" : "person.2").font(.system(size: 20)).foregroundStyle(Color.textSubtle))
                    } else {
                        GroupAvatar(members: picked.map { (name($0), model.bots[$0]?.avatarSeed ?? $0) }, size: 56)
                    }
                }
                .frame(width: 56, height: 56)
                .motion(Motion.spring, value: picked)
                VStack(alignment: .leading, spacing: 2) {
                    TextField(channel ? "nome-do-canal" : inFolder.map { "Mesa em \($0.title ?? "pasta")" } ?? "Nova equipe", text: Binding(get: { title }, set: { title = String($0.prefix(channel ? 30 : 60)) }))
                        .textFieldStyle(.plain).font(.system(size: 22, weight: .semibold)).foregroundStyle(Color.text)
                    if channel {
                        TextField("Assunto do canal, numa linha", text: Binding(get: { topic }, set: { topic = String($0.replacingOccurrences(of: "\n", with: " ").prefix(200)) }))
                            .textFieldStyle(.plain).textStyle(.body).foregroundStyle(Color.text)
                    }
                    Text(status).textStyle(.small).foregroundStyle(picked.count < 2 ? Color.textMuted : Color.textSubtle).lineLimit(1)
                }
            }
            VStack(alignment: .leading, spacing: Space.sm) {
                Text(picked.count > 6 ? "Quem entra · sem @menção, só o coordenador responde" : channel ? "Quem entra no canal" : "Quem entra").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textSubtle)
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 84), spacing: Space.xs)], spacing: Space.xs) {
                        ForEach(bots) { bot in tile(bot) }
                        Button {
                            let d = AppModel.NewBotDraft()
                            drafts.append(d); picked.append(d.id)
                        } label: {
                            VStack(spacing: Space.xs) {
                                Circle().fill(Color.surface2).frame(width: 44, height: 44)
                                    .overlay(Image(systemName: "plus").font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.textMuted))
                                Text("Novo Bot").textStyle(.small).foregroundStyle(Color.textMuted)
                            }
                            .frame(maxWidth: .infinity).frame(height: 88)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(picked.count >= AppModel.groupLimits.upperBound)
                        .help("Cria um Bot aqui mesmo, com nome, função e cérebro")
                    }
                    .padding(1)
                }
                .frame(maxHeight: 290)
                ForEach($drafts) { $d in
                    HStack(spacing: Space.xs) {
                        Image(systemName: "sparkle").foregroundStyle(Color.accent).frame(width: 24)
                        TextField("Nome", text: $d.name).modifier(QuietField()).frame(width: 110)
                        TextField("Função (o que ele faz)", text: $d.job).modifier(QuietField())
                        BrainMenu(selection: $d.brain).frame(width: 130)
                        // The kit's round button at the glyph's size: a bare glyph had no hover and no press (review, 09/11).
                        IconButton("minus", label: "Tirar", size: 28) { picked.removeAll { $0 == d.id }; drafts.removeAll { $0.id == d.id } }
                    }
                }
            }
            VStack(alignment: .leading, spacing: Space.sm) {
                HStack(spacing: 2) {
                    mode("Todos conversam", "bubble.left.and.bubble.right", on: !team) { team = false }
                    mode("Com líder", "crown", on: team) { team = true }
                }
                .padding(3)
                .background(Capsule().fill(Color.surface))
                .overlay(Capsule().strokeBorder(Color.border, lineWidth: 1))
                Text(team ? "Você fala com o líder, e ele divide o trabalho pelos cargos." : "Todos respondem quando faz sentido. Escreva @Nome para chamar um deles.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).padding(.horizontal, Space.sm)
                    .id(team).transition(.opacity)
            }
            .padding(.bottom, Space.xs)
            if team && picked.count >= 2 {
                HStack(spacing: Space.sm) {
                    Text("Líder").textStyle(.small).foregroundStyle(Color.textMuted)
                    SelectMenu((leader ?? picked.first).map(name) ?? "", selection: Binding(get: { leader ?? picked.first }, set: { leader = $0 })) {
                        ForEach(picked, id: \.self) { id in Text(name(id)).tag(Optional(id)) }
                    }
                    Spacer()
                }
                ScrollView {
                    VStack(spacing: Space.xxs) {
                        ForEach(picked, id: \.self) { id in
                            HStack {
                                Text(name(id)).textStyle(.small).frame(width: 110, alignment: .leading)
                                TextField(id == (leader ?? picked.first) ? "Cargo do líder" : "Cargo (ex.: Design)", text: Binding(get: { roles[id] ?? "" }, set: { roles[id] = String($0.prefix(40)) }))
                                    .modifier(QuietField())
                            }
                        }
                    }
                }
                .frame(maxHeight: 160)
            }
            Divider()
            HStack {
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                Button(working ? "Criando…" : channel ? "Criar canal" : "Criar equipe") {
                    working = true
                    Task {
                        // The Bots written here first; then the group, with them in their places.
                        let made = await model.createBots(drafts)
                        var real: [String: String] = [:]
                        for (d, id) in zip(drafts, made) { if let id { real[d.id] = id } }
                        let ids = picked.compactMap { real[$0] ?? (model.bots[$0] != nil ? $0 : nil) }
                        let lead = (leader ?? picked.first).flatMap { real[$0] ?? $0 }
                        var r: [String: String] = [:]
                        for (k, v) in roles { r[real[k] ?? k] = v }
                        for d in drafts where !d.label.isEmpty { if let id = real[d.id], r[id] == nil { r[id] = d.label } }
                        working = false
                        // A channel's name without the "#" someone typed in front of it.
                        let name = channel ? title.replacingOccurrences(of: "#", with: "").trimmingCharacters(in: .whitespaces) : title
                        if ids.count >= 2 { model.createGroup(botIds: ids, title: name, leader: team ? lead : nil, roles: team ? r : [:], about: channel ? topic : "") }
                        dismiss()
                    }
                }
                .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction).disabled(!valid || working)
            }
        }
        .padding(Space.lg)
        .frame(width: drafts.isEmpty ? 520 : 640)
        .background(Color.bg)
        // "Liderar uma equipe…" on a Bot: a team, that Bot leading.
        .onAppear {
            if model.newGroupChannel { channel = true; model.newGroupChannel = false }
            if let f = model.newGroupFolder.flatMap({ model.conversations[$0] }) { inFolder = f; model.newGroupFolder = nil }
            if let lead = model.newGroupLeader, model.bots[lead] != nil {
                picked = [lead]; leader = lead; team = true
                model.newGroupLeader = nil
            }
        }
    }

    /// A Bot to pick: its mascot and name, lit with a check when it's in.
    private func tile(_ bot: Bot) -> some View {
        let on = picked.contains(bot.id)
        return Button { withAnimation(Motion.spring) { toggle(bot.id) } } label: {
            VStack(spacing: Space.xs) {
                BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 44, photo: bot.avatarUrl)
                    .overlay(alignment: .bottomTrailing) {
                        if on {
                            Image(systemName: "checkmark.circle.fill").font(.system(size: 18)).symbolRenderingMode(.palette)
                                // The accent's own ink on it: white was under 3:1 on the dark theme's lighter blue.
                                .foregroundStyle(Color.onAccent, Color.accent).background(Circle().fill(Color.bg).padding(1)).offset(x: 4, y: 4)
                                .transition(.pop(scale: 0, reduce: reduceMotion))   // only fades with Reduzir movimento
                        }
                    }
                Text(bot.name).textStyle(.small).fontWeight(on ? .semibold : .regular).foregroundStyle(on ? Color.text : Color.textMuted).lineLimit(1)
            }
            .frame(maxWidth: .infinity).frame(height: 88)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(on ? Color.surface2 : Color.clear))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(on ? Color.accent.opacity(0.6) : Color.clear, lineWidth: 1.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!on && picked.count >= AppModel.groupLimits.upperBound)
        // The name first: the tile cuts a long one to a line (review, 09/11).
        .help((bot.label ?? bot.description).isEmpty ? bot.name : "\(bot.name)\n\(bot.label ?? bot.description)")
        .accessibilityLabel(bot.name)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// One side of the two ways the team works (a segmented pick, the line under it says what it means).
    private func mode(_ title: String, _ symbol: String, on: Bool, pick: @escaping () -> Void) -> some View {
        Button { withAnimation(Motion.spring) { pick() } } label: {
            HStack(spacing: Space.xs) {
                Image(systemName: symbol).font(.system(size: 12, weight: .semibold))
                Text(title).textStyle(.small).fontWeight(.semibold)
            }
            .foregroundStyle(on ? Color.text : Color.textMuted)
            .frame(maxWidth: .infinity).frame(height: 32)
            .background { if on { Capsule().fill(Color.surface2).matchedGeometryEffect(id: "mode", in: modeSpace) } }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func toggle(_ id: String) {
        if let i = picked.firstIndex(of: id) { picked.remove(at: i) } else if picked.count < AppModel.groupLimits.upperBound { picked.append(id) }
    }
}

/// The group's (or team's) panel, like a Bot's: the faces, its state, three actions, then Info /
/// Documentos / Links / Mídia. Info lists the members (each opens its chat), how they work (rules,
/// leader and roles) and, in a team, the board and the notes; each part opens in a window.
struct GroupPanel: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    enum Tab: Hashable { case info, files, links, media }
    enum Part: String, Identifiable { case edit, members, rules, team, board, notes, people, newTopic, lessons; var id: String { rawValue } }
    @State private var tab = Tab.info
    @State private var part: Part?
    @State private var confirmDelete = false

    private var c: Conversation { model.conversations[conversation.id] ?? conversation }
    private var members: [Bot] {
        let m = model.members(c)
        guard let leader = c.leaderBotId else { return m }
        return m.filter { $0.id == leader } + m.filter { $0.id != leader }
    }
    private var title: String { AppModel.groupTitle(c, model.members(c)) }
    private var working: Int { c.botIds.filter { model.activeRun(botId: $0, in: c.id) != nil }.count }
    private var openTasks: Int { model.teamItems(c.id, kind: "task").filter { $0.status != "done" }.count }

    var body: some View {
        GeometryReader { panel in
        ScrollView {
            VStack(spacing: Space.lg) {
                top
                // Someone else's group (with colleagues): its Bots and settings are the owner's.
                if !model.isGuest(c.id) {
                    HStack(spacing: Space.xs) {
                        if c.isTeam { action("Quadro", "rectangle.split.3x1") { part = .board } }
                        else { action("Regras", "list.bullet.rectangle") { part = .rules } }
                        action("Editar", "pencil") { part = .edit }
                    }
                }
                ViewThatFits(in: .horizontal) {
                    SegmentTabs([(Tab.info, "Info"), (.files, "Documentos"), (.links, "Links"), (.media, "Mídia")], selection: $tab)
                    SegmentTabs([(Tab.info, "Info"), (.files, "Documentos"), (.links, "Links"), (.media, "Mídia")], selection: $tab, compact: true)
                    ScrollView(.horizontal) {
                        SegmentTabs([(Tab.info, "Info"), (.files, "Documentos"), (.links, "Links"), (.media, "Mídia")], selection: $tab, compact: true)
                    }
                    .scrollIndicators(.never)
                }
                Group {
                    switch tab {
                    case .info: info
                    case .files: PanelFiles(kind: .files, conversationId: c.id, name: title)
                    case .links: PanelFiles(kind: .links, conversationId: c.id, name: title)
                    case .media: PanelFiles(kind: .media, conversationId: c.id, name: title)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .transaction { $0.animation = nil }
            }
            .padding(.horizontal, Space.lg)
            .padding(.top, Space.lg)
            .padding(.bottom, Space.xl)
            .frame(width: panel.size.width)
        }
        .scrollIndicators(.never)
        }
        .sheet(item: $part) { p in sheet(p) }
        .confirmSheet(model.isGuest(c.id) ? "Sair desta equipe?" : "Excluir esta equipe?", isPresented: $confirmDelete,
                      symbol: model.isGuest(c.id) ? "rectangle.portrait.and.arrow.right" : "trash",
                      message: model.isGuest(c.id) ? "Você deixa de ver a conversa. Para voltar, só com um convite novo." : "Os Bots continuam, cada um com a própria conversa.",
                      action: model.isGuest(c.id) ? "Sair da equipe" : "Excluir equipe") { model.deleteGroup(c.id) }
    }

    // MARK: top

    private var top: some View {
        VStack(spacing: 0) {
            GroupAvatar(members: members.map { ($0.name, $0.avatarSeed) }, person: model.groupFace(c.id)?.name ?? AppModel.myName, personPhoto: model.groupFace(c.id)?.photo ?? AppModel.myPhoto, size: 72, personFirst: model.groupFace(c.id) != nil)
                .padding(.bottom, Space.sm)
            Text(title).textStyle(.display).fontWeight(.bold).tracking(-0.2).foregroundStyle(Color.text)
                .multilineTextAlignment(.center)
                .onTapGesture(count: 2) { part = .edit }
                .help("Clique duas vezes para renomear")
            // Pills under the name, like a Bot's panel (Alex, 23/10): who's in it, its leader, and how it's doing.
            // All of them on one line, or the open tasks left out (the Quadro has them): "13 tare…" was cut (14/11).
            ViewThatFits(in: .horizontal) {
                facts(tasks: true)
                facts(tasks: false)
            }
            .padding(.top, Space.sm)
        }
        // In the leader's colour (or the first Bot's), like a Bot's panel.
        .heroBand(members.first.map { BotHue.color(for: $0.avatarSeed) } ?? Color.textSubtle)
    }

    private func facts(tasks: Bool) -> some View {
        HStack(spacing: Space.xs) {
            let people = model.people(c.id).count
            if people > 1 { fact("person.2.fill", "\(people) pessoas") }
            if let l = c.leaderBotId.flatMap({ model.bots[$0]?.name }) { fact("crown.fill", "Líder \(l)") }
            else { fact("cpu", "\(c.botIds.count) \(c.botIds.count == 1 ? "Bot" : "Bots")") }
            HStack(spacing: 5) {
                Circle().fill(working > 0 ? Color.success : Color.textSubtle).frame(width: 7, height: 7)
                Text(working > 0 ? "\(working) trabalhando" : "Todos livres").textStyle(.caption).foregroundStyle(Color.text).lineLimit(1)
            }
            .panelPill()
            .accessibilityElement(children: .combine)
            if tasks && c.isTeam && openTasks > 0 {
                fact("checklist", "\(openTasks) \(openTasks == 1 ? "tarefa" : "tarefas")")
            }
        }
        .fixedSize()
    }

    private func fact(_ symbol: String, _ text: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol).font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textMuted)
            Text(text).textStyle(.caption).foregroundStyle(Color.text).lineLimit(1)
        }
        .panelPill()
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        let n = "\(c.botIds.count) \(c.botIds.count == 1 ? "Bot" : "Bots")"
        if let l = c.leaderBotId.flatMap({ model.bots[$0]?.name }) { return "Equipe · \(n) · líder \(l)" }
        return "Equipe · você e \(n)"
    }

    private func action(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: 3) {
                Image(systemName: symbol).font(.system(size: 15, weight: .medium))
                Text(title).textStyle(.caption).fontWeight(.medium).lineLimit(1)
            }
            .foregroundStyle(Color.link)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // MARK: Info

    @ViewBuilder private var info: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            // People and Bots in one list (Alex, 23/10): who's here, whoever they are.
            PanelGroup("Membros") {
                let g = model.group(c.id)
                ForEach(model.people(c.id)) { p in person(p, in: g!) }
                ForEach(members) { b in member(b) }
                // Adding and inviting live here, with the people and Bots; not also in the buttons on top, where they
                // competed with Quadro and Editar (Alex, 28/10).
                if g == nil ? !model.isGuest(c.id) : g!.person(model.me)?.canInvite == true {
                    PanelRow("person.2.fill", "Convidar pessoas", detail: g == nil ? "Colegas com conta no Bots conversam aqui com os seus Bots." : nil, tint: Color.link) { part = .people }
                }
                if model.canBringBots(c.id) {
                    PanelRow("person.badge.plus", model.isGuest(c.id) ? "Adicionar meus Bots" : "Adicionar ou tirar Bots", tint: Color.link) { part = .members }
                }
            }
            if !model.isGuest(c.id) {
                PanelGroup("Como trabalham") {
                    let rules = c.team?.rules?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    PanelRow("list.bullet.rectangle", "Regras da equipe", detail: rules.isEmpty ? nil : rules, value: rules.isEmpty ? "Nenhuma" : nil, chevron: true) { part = .rules }
                    // The channel's topic lives here too (12/11): it's the line beside # name in the header.
                    let topic = c.team?.about?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    PanelRow("crown.fill", "Assunto, líder e cargos",
                             detail: !topic.isEmpty ? topic : c.leaderBotId == nil ? "O assunto do canal e, se quiser, um líder que coordena." : nil,
                             value: c.leaderBotId.flatMap { model.bots[$0]?.name }, chevron: true) { part = .team }
                    // What the team learned from its mistakes (botd teams.ts Lições): read, and fixed by hand (Alex, 28/10).
                    let lessons = model.lessons(c)
                    if c.isTeam, lessons.count > 0 {
                        PanelRow("lightbulb.fill", "Lições", detail: lessons.last, value: "\(lessons.count)", chevron: true) { part = .lessons }
                    }
                }
            }
            // Projects inside the team, each with its own sessions and approvals (Topics.swift).
            if !model.isGuest(c.id) {
                PanelGroup("Tópicos") {
                    ForEach(model.topics(in: c.id).prefix(6)) { root in
                        let t = model.topic(root)
                        let n = model.replies(to: root).count
                        PanelRow(t?.open == false ? "checkmark.circle" : "number", t?.title ?? "Tópico",
                                 value: t?.open == false ? "Fechado" : n > 0 ? "\(n)" : nil, chevron: true) {
                            model.openThreadMessageId = root.id; model.showPanel = true
                        }
                    }
                    PanelRow("plus", "Novo tópico", detail: model.topics(in: c.id).isEmpty ? "Um projeto dentro da equipe, com sessões e aprovações só dele." : nil, tint: Color.link) { part = .newTopic }
                }
            }
            if c.isTeam {
                PanelGroup("Trabalho") {
                    PanelRow("rectangle.split.3x1", "Quadro de tarefas", value: openTasks > 0 ? "\(openTasks) \(openTasks == 1 ? "aberta" : "abertas")" : nil, chevron: true) { part = .board }
                    let notes = model.teamItems(c.id, kind: "note").count
                    PanelRow("books.vertical.fill", "Base de conhecimento", value: notes > 0 ? "\(notes) \(notes == 1 ? "nota" : "notas")" : nil, chevron: true) { part = .notes }
                }
            }
            PanelGroup("") {
                PanelRow("trash", model.isGuest(c.id) ? "Sair da equipe" : "Excluir equipe", detail: model.isGuest(c.id) ? "Você deixa de ver a conversa." : "Os Bots continuam, cada um com a própria conversa.", tint: Color.danger) { confirmDelete = true }
            }
            Text("Sem @menção, responde quem faz mais sentido para a mensagem\(c.leaderBotId == nil ? "" : "; o líder coordena o trabalho"). Com @Nome, vai direto para quem você chamar. Os Bots se chamam por @Nome, e o que é dito aqui fica na equipe.")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Space.xxs)
        }
    }

    /// A person in the group: photo or initials, name ("Você" for you), Dono or Admin; opens Pessoas.
    private func person(_ p: GroupPerson, in g: GroupInfo) -> some View {
        Button { part = .people } label: {
            HStack(spacing: Space.sm) {
                PersonAvatar(name: p.name.isEmpty ? "Colega" : p.name, size: 28, photo: p.userId == model.me ? model.profile?.photo : p.photo)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: Space.xs) {
                        Text(g.label(of: p.userId, me: model.me)).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                        if let tag = p.roleTag {
                            Text(tag).textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                                .padding(.horizontal, 5).padding(.vertical, 1)
                                .background(Color.surface2, in: RoundedRectangle(cornerRadius: Radius.sm))
                        }
                    }
                    Text("Pessoa").textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                }
                .layoutPriority(1)
                Spacer(minLength: Space.xs)
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textSubtle)
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    /// A member: face (with its working ring), name, the leader's tag and its role; opens its chat.
    private func member(_ b: Bot) -> some View {
        Button { if let d = model.directConversation(of: b.id) { model.selectedConversationId = d.id } } label: {
            HStack(spacing: Space.sm) {
                BotAvatar(name: b.name, seed: b.avatarSeed, size: 28, state: model.activeRun(botId: b.id, in: c.id) != nil ? .working : .idle, photo: b.avatarUrl)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: Space.xs) {
                        Text(b.name).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                        if b.id == c.leaderBotId {
                            Text("Líder").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.link)
                                .padding(.horizontal, 5).padding(.vertical, 1)
                                .background(Color.link.opacity(0.14), in: RoundedRectangle(cornerRadius: Radius.sm))
                        }
                    }
                    let role = (model.role(c, b.id) ?? b.label?.trimmingCharacters(in: .whitespaces)).flatMap { $0.isEmpty ? nil : $0 }
                    // Someone else's Bot: whose it is, beside its role (migration 53).
                    let line = [role, model.botOwnerTag(b, in: c.id)].compactMap({ $0 }).joined(separator: " · ")
                    if !line.isEmpty {
                        Text(line).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                }
                .layoutPriority(1)
                Spacer(minLength: Space.xs)
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textSubtle)
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Abrir a conversa com \(b.name)")
    }

    // MARK: parts, each in a window

    @ViewBuilder private func sheet(_ p: Part) -> some View {
        switch p {
        case .edit: PartSheet(title: "Nome da equipe", width: 400) { GroupNameField(conversation: c) }
        case .members:
            PartSheet(title: "Membros", subtitle: "\(c.botIds.count) Bots") {
                GroupMembers(conversation: c) { bot in
                    part = nil
                    if let d = model.directConversation(of: bot.id) { model.selectedConversationId = d.id }
                }
            }
        case .rules: PartSheet(title: "Regras da equipe") { GroupRules(conversation: c) }
        case .people: PartSheet(title: "Pessoas", width: 460) { GroupPeopleSection(conversation: c) }
        case .team: PartSheet(title: "Assunto, líder e cargos") { TeamSetup(conversation: c) }
        case .board: PartSheet(title: "Quadro de tarefas", width: 560) { TeamBoard(conversation: c) }
        case .notes: PartSheet(title: "Base de conhecimento", width: 560) { TeamKnowledge(conversation: c) }
        case .newTopic: NewTopicSheet(conversationId: c.id)
        case .lessons:
            if let n = model.lessonsNote(c) { NoteEditor(note: n, conversation: c) }
        }
    }
}
