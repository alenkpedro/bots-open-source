// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UniformTypeIdentifiers
import BotKitUI

/// A Bot's or a group's profile: who it is and what it has made, split into Info, Documentos,
/// Links and Mídia. Routines are set up in the chat; "Nova rotina" starts that message.
struct PhoneProfile: View {
    @Environment(AppModel.self) private var model
    let conversationId: String
    @Binding var path: [PhoneRoute]

    private var conversation: Conversation? { model.conversations[conversationId] }
    private var bot: Bot? { conversation?.kind == "group" ? nil : conversation?.botIds.first.flatMap { model.bots[$0] } }

    var body: some View {
        Group {
            if let bot { BotProfile(bot: bot, conversationId: conversationId, path: $path) }
            else if let conversation { GroupProfile(conversation: conversation, path: $path) }
        }
        // The grouped list's own top margin left an empty band under the bar (Alex, 13/11): the page starts close to it.
        .contentMargins(.top, Space.sm, for: .scrollContent)
        .navigationTitle(conversation?.kind == "group" ? (conversation?.isFolder == true ? "Pasta" : "Equipe") : "Perfil")
        .navigationBarTitleDisplayMode(.inline)
    }
}

enum PhoneLinks {
    /// Every web link in the conversation, newest first, without repeats.
    /// One for the whole app: the Biblioteca asked for a new one per message, inside its body (review, 09/11).
    private static let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    static func find(in messages: [Message]) -> [URL] {
        guard let detector else { return [] }
        var seen = Set<String>(), out: [URL] = []
        for m in messages.reversed() {
            let text = m.body
            for match in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard let url = match.url, url.scheme?.hasPrefix("http") == true, seen.insert(url.absoluteString).inserted else { continue }
                out.append(url)
            }
        }
        return out
    }
}

/// Shape, colour, eyes and accessories on the phone (no photo upload here).
struct PhoneAvatarPicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bot: Bot

    var body: some View {
        let current = model.bots[bot.id] ?? bot
        let shape = MascotShape.index(for: current.avatarSeed), hue = BotHue.index(for: current.avatarSeed)
        // A new shape or colour keeps what it wears and its eyes.
        let look = MascotLook(seed: current.avatarSeed)
        NavigationStack {
            // The Bot stays in sight while the options scroll under it: what you pick shows on it at once.
            VStack(spacing: 0) {
            BotAvatar(name: current.name, seed: current.avatarSeed, size: 88, photo: current.avatarUrl, blinks: true)
                .padding(.vertical, Space.md)
            ScrollView {
                VStack(spacing: Space.lg) {
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text("Personagens").textStyle(.caption).foregroundStyle(Color.textMuted)
                        HStack(spacing: Space.md) {
                            ForEach(MascotShape.allCases.filter(\.isCharacter), id: \.self) { c in
                                let seed = look.with(shape: c.rawValue, hue: shape == c.rawValue ? hue : 3).seed
                                Button { model.setAvatarSeed(bot.id, seed) } label: {
                                    VStack(spacing: 2) { Mascot(seed: seed, size: 48); Text(c.label).textStyle(.small).foregroundStyle(Color.text) }
                                        .padding(4)
                                        .background(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.text.opacity(0.7), lineWidth: shape == c.rawValue && current.avatarUrl == nil ? 1.5 : 0))
                                }
                                .buttonStyle(.plain).accessibilityLabel(c.label)
                                .accessibilityAddTraits(shape == c.rawValue && current.avatarUrl == nil ? .isSelected : [])
                            }
                            Spacer(minLength: 0)
                        }
                    }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: Space.sm) {
                        ForEach(MascotShape.shapes, id: \.self) { s in
                            Button { model.setAvatarSeed(bot.id, look.with(shape: s.rawValue).seed) } label: {
                                Mascot(seed: look.with(shape: s.rawValue).seed, size: 38).padding(4)
                                    .background(Circle().stroke(Color.text.opacity(0.7), lineWidth: s.rawValue == shape && current.avatarUrl == nil ? 1.5 : 0))
                            }
                            .buttonStyle(.plain).accessibilityLabel(s.label)
                            .accessibilityAddTraits(s.rawValue == shape && current.avatarUrl == nil ? .isSelected : [])
                        }
                    }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: Space.sm) {
                        ForEach(BotHue.all.indices, id: \.self) { i in
                            Button { model.setAvatarSeed(bot.id, look.with(hue: i).seed) } label: {
                                Circle().fill(BotHue.all[i]).frame(width: 30, height: 30).padding(3)
                                    .overlay(Circle().stroke(Color.text, lineWidth: i == hue && current.avatarUrl == nil ? 2 : 0))
                                    .touchReach(x: 4, y: 4)   // 36 pt drawn; the finger gets 44, down up to the next row
                            }
                            .buttonStyle(.plain).accessibilityLabel(BotHue.name(i))
                            .accessibilityAddTraits(i == hue && current.avatarUrl == nil ? .isSelected : [])
                        }
                    }
                    // Eyes and things to wear (Alex, 14/11), drawn on the Bot; the big one above shows the result.
                    MascotStylePicker(seed: current.avatarSeed, tile: 40) { model.setAvatarSeed(bot.id, $0) }
                }
                .padding(Space.md)
            }
            }
            .background(Color.bg)
            .navigationTitle("Avatar").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Pronto") { dismiss() } } }
        }
    }
}

/// Instruções: the Bot's job, on its own screen.
struct InstructionsEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    @Binding var text: String
    @FocusState private var focused: Bool
    var body: some View {
        NavigationStack {
            TextEditor(text: $text)
                .textStyle(.body).scrollContentBackground(.hidden)
                .padding(Space.sm)
                .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
                .padding(Space.md)
                .focused($focused)
                .overlay(alignment: .topLeading) {
                    if text.isEmpty { Text("O que este Bot faz por você").textStyle(.body).foregroundStyle(Color.textSubtle).padding(Space.md + Space.sm + 4).allowsHitTesting(false) }
                }
                .background(Color.bg)
                .navigationTitle("Instruções").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { text = bot.description; dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Salvar") { model.updateBot(bot.id, description: text); dismiss() }.disabled(text == bot.description) }
                }
                .onAppear { focused = true }
        }
    }
}

// MARK: - A Bot's profile

/// A Bot's profile, like Ajustes: the mascot and name on top, three actions, then Info, Arquivos,
/// Links and Mídia as one grouped list. Layout in design/profile.
/// Editar, from the profile: name, avatar, instructions, brain, what it can reach, usage, the main
/// Bot and hiding it (what the profile used to show all at once, like the Grok app's edit page).
private struct BotSettingsPage: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    let conversationId: String
    @Binding var path: [PhoneRoute]

    @State private var showAvatar = false
    @State private var editing = false
    @State private var editingInstructions = false
    @State private var instructions = ""
    @State private var openRoutine: Routine?
    @State private var importingRoutines = false
    @State private var routineNote: String?
    @State private var showSkills = false
    @State private var showRoutines = false

    private var current: Bot { model.bots[bot.id] ?? bot }

    var body: some View {
        List {
            // The profile on top, in the Bot's colour, as on the Mac (direction A, Alex 28/10).
            Section { hero }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            info
        }
        .settingsPage()
        .environment(\.defaultMinListRowHeight, 52)
        .navigationTitle("Editar").navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showAvatar) { PhoneAvatarPicker(bot: current).presentationDetents([.medium]) }
        .sheet(isPresented: $editing) { BotEditSheet(bot: current) }
        .sheet(isPresented: $editingInstructions) { InstructionsEditor(bot: current, text: $instructions) }
        .navigationDestination(item: $openRoutine) { r in RoutinePage(routineId: r.id) }
        .navigationDestination(isPresented: $showSkills) { BotSkillsPage(botId: bot.id) }
        .navigationDestination(isPresented: $showRoutines) { BotRoutinesPage(bot: current, conversationId: conversationId, path: $path) }
    }

    /// The avatar (tap to change), the name and the role (tap to edit), on its colour. What it's doing isn't repeated
    /// here: the chat it opens from says it (Alex, 14/11: "não precisa disso").
    private var hero: some View {
        VStack(spacing: Space.xs) {
            Button { showAvatar = true } label: {
                BotAvatar(name: current.name, seed: current.avatarSeed, size: 72, photo: current.avatarUrl)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Avatar de \(current.name). Trocar")
            Button { editing = true } label: {
                VStack(spacing: 2) {
                    Text(current.name).textStyle(.title).foregroundStyle(Color.text)
                    let role = current.label.flatMap { $0.isEmpty ? nil : $0 }
                    Text(role ?? "Adicionar cargo").textStyle(.small).foregroundStyle(role == nil ? Color.textSubtle : Color.textMuted)
                }
                .multilineTextAlignment(.center)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Editar nome e cargo")
        }
        .padding(.top, Space.sm)
        .heroBand(BotHue.color(for: current.avatarSeed))
        .padding(.top, Space.xs)
    }

    private func action(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: Space.xs) {
                Image(systemName: symbol).font(.system(size: 20, weight: .medium))
                Text(title).textStyle(.caption).fontWeight(.medium).lineLimit(1)
            }
            .foregroundStyle(Color.link)
            .frame(maxWidth: .infinity, minHeight: 62)
            .background(Color.rowBackground, in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    /// The profile is usually opened from the chat: go back to it, or open it.
    private func backToChat() {
        if path.count >= 2, case .chat(let id) = path[path.count - 2], id == conversationId { path.removeLast() }
        else { path = [.chat(conversationId)] }
    }

    // MARK: Info

    @ViewBuilder private var info: some View {
        // The instructions read at a glance, in a card that opens them.
        Section {
            Button { instructions = current.description; editingInstructions = true } label: {
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack {
                        Text("Instruções").fontWeight(.semibold).foregroundStyle(Color.text)
                        Spacer()
                        Image(systemName: "pencil").foregroundStyle(Color.textSubtle)
                    }
                    Text(current.description.isEmpty ? "Escreva o que este Bot faz por você" : current.description)
                        .textStyle(.small).foregroundStyle(current.description.isEmpty ? Color.textSubtle : Color.textMuted)
                        .lineLimit(3).multilineTextAlignment(.leading)
                }
                .padding(.vertical, Space.xs)
            }
        }
        Section {
            HStack(spacing: Space.sm) {
                let skills = model.skills(for: bot.id).count
                let routines = model.routines(of: bot.id).count
                tile("bolt.fill", skills == 1 ? "habilidade" : "habilidades", skills) { showSkills = true }
                tile("clock.fill", routines == 1 ? "rotina" : "rotinas", routines) { showRoutines = true }
            }
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
        if !model.engines.isEmpty { Section("Cérebro") { brain } }
        // How much of its brain's plan is used, as the engine says it (Alex 01/11, Grok Bot's "9% da cota semanal").
        if let plan = model.planLimits(of: bot) {
            Section {
                ForEach(plan.limits.windows, id: \.id) { w in
                    HStack(spacing: Space.md) { RowIcon(w.kind == "5h" ? "clock" : "calendar"); LabeledContent(w.name, value: w.line) }
                }
            } header: { Text("Plano do \(plan.brain)") } footer: {
                if plan.limits.nearLimit { Text("Perto do limite. Quando acabar, o Bot passa para o cérebro reserva, se tiver um.").foregroundStyle(Color.warning) }
            }
        }
        Section {
            HStack(spacing: Space.md) { RowIcon("chart.bar"); LabeledContent("Hoje", value: model.usage(of: bot.id, since: AppModel.usageToday).label) }
            HStack(spacing: Space.md) { RowIcon("calendar"); LabeledContent("Últimos 7 dias", value: model.usage(of: bot.id, since: AppModel.usageWeek).label) }
        } header: { Text("Uso") } footer: { Text(usageNote) }
        .task { model.loadUsage() }
        access
        Section {
            if bot.id == model.primaryBot?.id {
                HStack(spacing: Space.md) { RowIcon("star.fill"); Text("Bot principal").foregroundStyle(Color.text) }
            } else {
                Button { model.setPrimary(bot.id) } label: {
                    HStack(spacing: Space.md) { RowIcon("star", ink: Color.link); Text("Tornar Bot principal").foregroundStyle(Color.link) }
                }
            }
            Button { model.setHidden(bot.id, true); path.removeAll() } label: {
                HStack(spacing: Space.md) { RowIcon("eye.slash"); Text("Ocultar \(current.name)").foregroundStyle(Color.text) }
            }
        } footer: {
            Text("Oculto, \(current.name) sai da lista, mas as rotinas continuam.")
        }
    }

    /// Motor, Modelo and Conta, each a menu.
    @ViewBuilder private var brain: some View {
        Menu {
            ForEach(model.engines, id: \.id) { e in Button(e.isReady ? e.label : "\(e.label) (configurar)") { model.setEngine(bot.id, e.id) } }
        } label: {
            menuRow("cpu", "Motor", model.engineLabel(BrainChoice(current.model).engine ?? model.engines.first?.id))
        }
        if let engine = model.engine(of: current), let models = engine.models, !models.isEmpty {
            Menu {
                Button("Padrão do \(engine.label)") { model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.model = nil }) }
                ForEach(models, id: \.id) { m in Button(m.label) { model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.model = m.id }) } }
            } label: {
                menuRow("sparkles", "Modelo", models.first { $0.id == EngineModel.split(BrainChoice(current.model).model).model }?.label ?? "Padrão")
            }
            // Codex: how much the model thinks, for the model picked (Pessoa4, 24/10).
            let picked = EngineModel.split(BrainChoice(current.model).model)
            if let m = models.first(where: { $0.id == picked.model }), let efforts = m.efforts, !efforts.isEmpty {
                Menu {
                    Button("Padrão") { model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.model = m.id }) }
                    ForEach(efforts, id: \.self) { e in Button(EngineModel.effortLabel(e)) { model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.model = "\(m.id):\(e)" }) } }
                } label: {
                    menuRow("gauge.with.dots.needle.50percent", "Raciocínio", picked.effort.map(EngineModel.effortLabel) ?? "Padrão")
                }
            }
        }
        if let engine = model.engine(of: current), let accounts = engine.accounts, !accounts.isEmpty {
            Menu {
                Button(model.cloudStandby ? "Conta principal" : "Conta principal do Mac") { model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.account = nil }) }
                ForEach(accounts) { a in Button(a.ready ? a.label : "\(a.label) (\(model.cloudStandby ? "sem login na nuvem" : "falta entrar no Mac"))") { model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.account = a.id }) } }
            } label: {
                menuRow("person.crop.circle", "Conta", accounts.first { $0.id == BrainChoice(current.model).account }?.label ?? (model.cloudStandby ? "Principal" : "Conta do Mac"))
            }
        }
    }

    /// A count that opens its page: the icon in the Bot's colour, the number, what it counts.
    private func tile(_ symbol: String, _ title: String, _ n: Int, _ open: @escaping () -> Void) -> some View {
        let hue = BotHue.color(for: current.avatarSeed)
        return Button(action: open) {
            HStack(spacing: Space.sm) {
                // The glyph in the hue's ink (the grey hue itself was ~1.2:1 on white); the tile keeps the bright tint.
                Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(BotHue.inkColor(for: current.avatarSeed))
                    .frame(width: 30, height: 30).background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(hue.opacity(0.16)))
                VStack(alignment: .leading, spacing: 0) {
                    Text("\(n)").fontWeight(.semibold).foregroundStyle(Color.text).monospacedDigit()
                    Text(title).textStyle(.caption).foregroundStyle(Color.textMuted)
                }
                Spacer(minLength: 0)
                Chevron()
            }
            .padding(Space.md)
            .frame(maxWidth: .infinity)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.rowBackground))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func menuRow(_ symbol: String, _ title: String, _ value: String) -> some View {
        HStack(spacing: Space.md) {
            RowIcon(symbol)
            Text(title).foregroundStyle(Color.text)
            Spacer(minLength: Space.sm)
            ChoiceLabel(value)
        }
    }

    private func when(_ r: Routine) -> String {
        if r.isGitHub { return "Quando houver eventos no GitHub" }
        if r.isSlack { return "Quando chegar algo no Slack" }
        if let w = r.watchWhen { return w }
        if r.isWebhook { return r.webhookWhen }
        let what = r.isOnce ? "Uma vez" : RoutineText.describe(r.cron)
        guard r.enabled else { return "\(what) · pausada" }
        return r.nextRunAt == nil ? what : "\(what) · próxima \(RoutineText.next(r.nextRunAt, timezone: r.timezone))"
    }

    @ViewBuilder private var access: some View {
        let apps = model.connectorList.filter(\.enabled)
        let used = apps.filter { model.botUses($0, bot.id) }
        let asked = model.approvals.values.filter { $0.botId == bot.id }.count
        Section {
            HStack(spacing: Space.md) {
                RowIcon("display"); Text("Computador dele").foregroundStyle(Color.text)
                Spacer(); Text("Tudo liberado").foregroundStyle(Color.textMuted)
            }
            SettingsLink("Comandos", symbol: "apple.terminal.fill",
                         value: AppModel.localExecutionModes.first { $0.id == model.localExecution }?.label ?? "Sempre perguntar") { CommandsPage() }
            HStack(spacing: Space.md) {
                RowIcon("folder.fill"); Text("Arquivos").foregroundStyle(Color.text)
                Spacer(); Text("Pasta BotComputer").foregroundStyle(Color.textMuted).lineLimit(1)
            }
            SettingsLink("Apps conectados", symbol: "square.grid.2x2.fill",
                         value: apps.isEmpty ? "Nenhum" : "\(used.count) de \(apps.count)") { BotAppsPage(botId: bot.id) }
            if asked > 0 {
                SettingsLink("Pedidos de permissão", symbol: "checkmark.circle.fill", value: "\(asked)") { ApprovalsPage(botId: bot.id) }
            }
        } header: { Text("O que pode acessar") } footer: {
            Text("Fora do computador dele, \(current.name) só abre o que você anexa e a pasta BotComputer.")
        }
    }
}

/// A Bot's profile, like the Grok app's: the Bot, its name and Editar, then where its work is
/// (routines, library, computer, skills) and its notices.
private struct BotProfile: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    let conversationId: String
    @Binding var path: [PhoneRoute]
    @State private var showAvatar = false
    @State private var editing = false
    @State private var editingJob = false
    @State private var instructions = ""

    private var current: Bot { model.bots[bot.id] ?? bot }

    var body: some View {
        List {
            Section { hero }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            // The same order as the Mac's page (12/11), as sections of the list: no tabs, no action buttons (28/10).
            let data = model.botOverview(current)
            if !data.waiting.isEmpty {
                Section {
                    ForEach(data.waiting) { w in
                        Button { if let m = model.messages[w.id] { openChat(m.conversationId) } } label: {
                            PhoneOverviewRow(symbol: w.symbol, title: w.title, detail: w.detail, tint: Color.warning)
                        }
                    }
                } header: { PhoneWaitingHeader(count: data.waiting.count) }
            }
            Section("O que faz") {
                Button { instructions = current.description; editingJob = true } label: {
                    Text(current.description.isEmpty ? "Escreva o que \(current.name) faz por você" : current.description)
                        .foregroundStyle(current.description.isEmpty ? Color.textSubtle : Color.text)
                        .lineLimit(3).multilineTextAlignment(.leading)
                        .padding(.vertical, Space.xxs)
                }
                .accessibilityHint("Editar as instruções")
            }
            Section("Como trabalha") {
                ForEach(data.howItWorks) { f in
                    if f.opens {
                        Button {
                            switch f.id {
                            case "computer": path.append(.computer(bot.id))
                            default: editing = true   // brain, account, commands and apps are set in Editar
                            }
                        } label: { PhoneOverviewRow(symbol: f.symbol, title: f.title, value: f.value) }
                    } else {
                        PhoneOverviewRow(symbol: f.symbol, title: f.title, value: f.value, opens: false)
                    }
                }
            }
            Section {
                if data.withWhom.isEmpty {
                    Text("\(current.name) ainda não está em nenhuma equipe.").textStyle(.small).foregroundStyle(Color.textMuted)
                } else {
                    ForEach(data.withWhom) { f in
                        Button { openChat(f.id) } label: { PhoneOverviewRow(symbol: f.symbol, title: f.title, value: f.value) }
                    }
                }
            } header: { Text("Com quem") }
            Section("Memória") {
                let notes = model.memories(of: bot.id).count
                SettingsLink("O que \(current.name) sabe", symbol: "brain", value: "\(notes)") { PhoneMemoryPage(bot: current) }
                SettingsLink("Habilidades", symbol: "bolt", value: "\(model.skills(for: bot.id).count)") { BotSkillsPage(botId: bot.id) }
            }
            Section("Atividade") {
                ForEach(data.recent.filter { !$0.id.hasPrefix("routine:") }.prefix(3)) { w in
                    Button { if let run = model.runs[w.id] { openChat(run.conversationId) } } label: {
                        PhoneOverviewRow(symbol: w.symbol, title: w.title, detail: w.detail, chip: w.state.chip)
                    }
                }
                let on = model.routines(of: bot.id).filter(\.enabled).count
                SettingsLink("Rotinas", symbol: "clock", value: on == 1 ? "1 ligada" : "\(on) ligadas") {
                    BotRoutinesPage(bot: current, conversationId: conversationId, path: $path)
                }
                let waiting = model.queue(of: bot.id).count
                SettingsLink("Fila", symbol: current.paused == true ? "pause.fill" : "tray.full",
                             value: current.paused == true ? (waiting == 0 ? "Pausado" : "Pausado · \(waiting)") : waiting == 0 ? "Vazia" : "\(waiting) esperando") {
                    BotQueuePage(bot: current)
                }
                SettingsLink("Biblioteca", symbol: "books.vertical", value: "") {
                    BotLibraryPage(conversationId: conversationId, botId: bot.id, name: current.name)
                }
            }
            Section {
                Toggle(isOn: Binding(get: { model.notifies(bot.id) }, set: { model.setNotifies(bot.id, $0) })) {
                    Text("Notificações").foregroundStyle(Color.text)
                }
            } footer: {
                Text("Receba uma notificação quando \(current.name) terminar ou estiver esperando você.")
            }
        }
        .settingsPage()
        .environment(\.defaultMinListRowHeight, 52)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    // Only when its chat isn't right behind (back already goes there; Alex, 14/11).
                    if !chatBehind { Button("Conversar", systemImage: "bubble.left") { backToChat() } }
                    if bot.id != model.primaryBot?.id { Button("Tornar Bot principal", systemImage: "star") { model.setPrimary(bot.id) } }
                    Button("Ocultar \(current.name)", systemImage: "eye.slash") { model.setHidden(bot.id, true); path.removeAll() }
                } label: { Image(systemName: "ellipsis") }
                .accessibilityLabel("Mais opções")
            }
        }
        .sheet(isPresented: $showAvatar) { PhoneAvatarPicker(bot: current).presentationDetents([.medium]) }
        .navigationDestination(isPresented: $editing) { BotSettingsPage(bot: current, conversationId: conversationId, path: $path) }
        .sheet(isPresented: $editingJob) { InstructionsEditor(bot: current, text: $instructions) }
        .task { model.loadLocalExecution() }
    }

    /// The Bot's own chat goes back to it (the profile usually opens from there); another one opens on top.
    private func openChat(_ id: String) {
        if id == conversationId { backToChat() } else { path.append(.chat(id)) }
    }

    private var hero: some View {
        VStack(spacing: Space.sm) {
            Button { showAvatar = true } label: {
                BotAvatar(name: current.name, seed: current.avatarSeed, size: 112, photo: current.avatarUrl, blinks: true)
                    .overlay(alignment: .bottomTrailing) {
                        if bot.id == model.primaryBot?.id {
                            // The page's colour on the amber, as in Ajustes: white on it was 1.7:1 (review, 09/11).
                            Image(systemName: "star.fill").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.bg)
                                .frame(width: 30, height: 30).background(Circle().fill(Color.warning))
                                .overlay(Circle().stroke(Color.settingsPage, lineWidth: 3))
                        }
                    }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Avatar de \(current.name). Trocar")
            Text(current.name).textStyle(.display).foregroundStyle(Color.text).multilineTextAlignment(.center)
                .padding(.top, Space.xs)
            if let role = current.label, !role.isEmpty { Text(role).textStyle(.small).foregroundStyle(Color.textMuted) }
            Button { editing = true } label: {
                Text("Editar").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                    .padding(.horizontal, Space.lg).padding(.vertical, Space.sm)
                    .background(Capsule().fill(Color.rowBackground))
                    .touchReach(y: 4)   // some 38 pt drawn, 44 for the finger
            }
            .buttonStyle(.plain)
            .padding(.top, Space.xxs)
        }
        // On a band of its colour, like the Mac's panel (direction A, Alex 28/10).
        .heroBand(BotHue.color(for: current.avatarSeed))
        .padding(.vertical, Space.xs)
    }

    private func backToChat() {
        if path.count >= 2, case .chat(let id) = path[path.count - 2], id == conversationId { path.removeLast() }
        else { path = [.chat(conversationId)] }
    }

    /// The profile was pushed from this Bot's chat.
    private var chatBehind: Bool {
        if path.count >= 2, case .chat(let id) = path[path.count - 2] { return id == conversationId }
        return false
    }
}

/// Fila: what waits for this Bot (routines, other Bots' messages, yours while it's paused), each
/// one cancelable with a swipe, and the switch that holds the queue.
private struct BotQueuePage: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    private var current: Bot { model.bots[bot.id] ?? bot }

    var body: some View {
        let waiting = model.queue(of: bot.id)
        List {
            Section {
                Toggle(isOn: Binding(get: { current.paused == true }, set: { model.setPaused(bot.id, $0) })) {
                    Text("Pausar \(current.name)").foregroundStyle(Color.text)
                }
            } footer: {
                Text(current.paused == true ? "Nada novo começa até você retomar. Suas mensagens também esperam aqui." : "O que \(current.name) está fazendo termina, e o resto espera até você retomar.")
            }
            Section("Esperando") {
                ForEach(waiting) { run in
                    let q = model.queueTitle(run)
                    HStack(spacing: Space.md) {
                        RowIcon(q.symbol)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(q.title).foregroundStyle(Color.text).lineLimit(2)
                            Text([q.detail, AppModel.waitingFor(run.createdAt)].compactMap { $0 }.joined(separator: " · "))
                                .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                        }
                    }
                    .swipeActions { Button("Tirar da fila", role: .destructive) { model.stop(run) } }
                }
                if waiting.isEmpty {
                    Text("Nada esperando. Rotinas e mensagens de outros Bots aparecem aqui enquanto \(current.name) está ocupado ou pausado.")
                        .textStyle(.small).foregroundStyle(Color.textMuted)
                }
            }
        }
        .settingsPage()
        .navigationTitle("Fila").navigationBarTitleDisplayMode(.inline)
    }
}

/// Rotinas: this Bot's routines (on/off, open one), a new one, and import.
private struct BotRoutinesPage: View {
    @Environment(AppModel.self) private var model
    @AppStorage(AppModel.advancedKey) private var advanced = false
    let bot: Bot
    let conversationId: String
    @Binding var path: [PhoneRoute]
    @State private var openRoutine: Routine?
    @State private var importingRoutines = false
    @State private var routineNote: String?
    /// Picking several (Selecionar): Pausar and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    private var routines: [Routine] { bulk.visible(model.routines(of: bot.id)) }

    private func pauseSelected() {
        let picked = routines.filter { bulk.isSelected($0.id) }
        let wereOn = picked.filter(\.enabled)
        for r in wereOn { model.setRoutineEnabled(r, false) }
        bulk.applied(picked.map(\.id), label: picked.count == 1 ? "1 rotina pausada" : "\(picked.count) rotinas pausadas", titles: picked.map(\.name)) { _ in
            for r in wereOn { if let now = model.routines[r.id] { model.setRoutineEnabled(now, true) } }
        }
    }
    private func deleteSelected() {
        let picked = routines.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 rotina apagada" : "\(picked.count) rotinas apagadas",
                    titles: picked.map(\.name)) { ids in await model.deleteRoutines(ids) }
    }

    var body: some View {
        List {
        if model.routines(of: bot.id).isEmpty { noRoutines }
        if !routines.isEmpty {
        Section("Rotinas") {
            ForEach(routines) { r in
                HStack(spacing: Space.md) {
                    Button { openRoutine = r } label: {
                        HStack(spacing: Space.md) {
                            RowIcon("clock")
                            VStack(alignment: .leading, spacing: 1) {
                                Text(r.name).foregroundStyle(Color.text).lineLimit(1)
                                Text(when(r) + (r.isTrusted ? " · age sozinha" : "")).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                            Spacer(minLength: Space.sm)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    Toggle(r.name, isOn: Binding(get: { r.enabled }, set: { model.setRoutineEnabled(r, $0) })).labelsHidden()
                }
                .bulkRow(r.id, in: bulk, label: r.name)
                // "Permitir sempre nesta rotina" is undone here.
                .contextMenu {
                    if r.isTrusted { Button("Voltar a perguntar", systemImage: "hand.raised") { model.setRoutineTrusted(r.id, false) } }
                }
            }
        }
        }
            if !routines.isEmpty {
                Section {
                    Button { newInChat() } label: {
                        HStack(spacing: Space.md) { RowIcon("plus", ink: Color.link); Text("Nova rotina").foregroundStyle(Color.link) }
                    }
                }
            }
            importSection
        }
        .settingsPage()
        .fileImporter(isPresented: $importingRoutines, allowedContentTypes: [.json]) { result in
            guard case .success(let url) = result else { return }
            Task {
                do { let n = try await model.importRoutines(from: url, botId: bot.id); routineNote = n == 1 ? "1 rotina importada." : "\(n) rotinas importadas." }
                catch { routineNote = error.localizedDescription }
            }
        }
        .navigationTitle("Rotinas").navigationBarTitleDisplayMode(.inline)
        .bulkPage(bulk, count: routines.count, actions: [
            BulkAction("Pausar \(bulk.selected.count)") { pauseSelected() },
            BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected() },
        ])
        .onChange(of: routines.map(\.id), initial: true) { _, ids in bulk.order = ids }
        .navigationDestination(item: $openRoutine) { r in RoutinePage(routineId: r.id) }
    }

    private func when(_ r: Routine) -> String {
        if r.isGitHub { return "Quando houver eventos no GitHub" }
        if r.isSlack { return "Quando chegar algo no Slack" }
        if let w = r.watchWhen { return w }
        if r.isWebhook { return r.webhookWhen }
        let what = r.isOnce ? "Uma vez" : RoutineText.describe(r.cron)
        guard r.enabled else { return "\(what) · pausada" }
        return r.nextRunAt == nil ? what : "\(what) · próxima \(RoutineText.next(r.nextRunAt, timezone: r.timezone))"
    }

    // Importing is for the few who write routines by hand: two quiet buttons, not two blue rows (Alex, 28/10).
    @ViewBuilder private var importSection: some View {
        if advanced || routineNote != nil {
            Section {
                if advanced {
                    HStack(spacing: Space.sm) {
                        Button("Importar JSON", systemImage: "square.and.arrow.down") { importingRoutines = true }
                            .buttonStyle(QuietButtonStyle())
                        if let file = AppModel.routineTemplateFile {
                            ShareLink(item: file) { Label("Baixar modelo", systemImage: "doc.badge.arrow.up") }
                                .buttonStyle(QuietButtonStyle())
                        }
                        Spacer(minLength: 0)
                    }
                }
                if let routineNote { Text(routineNote).textStyle(.small).foregroundStyle(Color.textMuted) }
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: Space.xs, bottom: 0, trailing: Space.xs))
        }
    }

    /// The Bot's chat, with what to ask already written: routines are made by talking.
    private func newInChat() {
        model.composerFill[conversationId] = AppModel.routinePrompt
        if let i = path.lastIndex(of: .chat(conversationId)) { path.removeLast(path.count - 1 - i) } else { path = [.chat(conversationId)] }
    }

    /// No routines yet: what they are and Criar no chat, in a card, as on the Mac and Windows (Alex, 28/10).
    private var noRoutines: some View {
        let hue = BotHue.color(for: bot.avatarSeed)
        return Section {
            VStack(spacing: Space.sm) {
                Image(systemName: "clock.badge.checkmark").font(.system(size: 22, weight: .semibold)).foregroundStyle(BotHue.inkColor(for: bot.avatarSeed))
                    .frame(width: 52, height: 52).background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(hue.opacity(0.16)))
                Text("Nenhuma rotina ainda").fontWeight(.semibold).foregroundStyle(Color.text)
                Text("Rotinas são tarefas que \(bot.name) faz sozinho, no horário que você escolher.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                Button("Criar no chat", systemImage: "bubble.left.fill") { newInChat() }
                    .buttonStyle(CardButtonStyle(.primary)).padding(.top, Space.xs)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Space.lg)
        }
    }
}

/// Two small bordered buttons side by side (Importar JSON, Baixar modelo).
private struct QuietButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted)
            .padding(.horizontal, Space.md).frame(minHeight: 32)
            .background(Capsule().stroke(Color.border))
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

/// Biblioteca, like the Grok app's: the links, files and pictures of this Bot, newest first, by week.
private struct BotLibraryPage: View {
    @Environment(AppModel.self) private var model
    let conversationId: String
    let botId: String
    let name: String

    private enum Item: Identifiable {
        case link(URL, Date), file(FileRow)
        var id: String { switch self { case .link(let u, _): "l:\(u.absoluteString)"; case .file(let f): "f:\(f.id)" } }
        var date: Date { switch self { case .link(_, let d): d; case .file(let f): f.createdAt } }
    }

    private var items: [Item] {
        var seen = Set<String>(), out: [Item] = []
        for m in model.thread(conversationId).reversed() {
            for url in PhoneLinks.find(in: [m]) where !PhoneLinks.isLocal(url) && seen.insert(url.absoluteString).inserted { out.append(.link(url, m.createdAt)) }
        }
        out += model.files.values.filter { !$0.isVoiceMessage && ($0.conversationId == conversationId || $0.botId == botId) }.map { .file($0) }
        return out.sorted { $0.date > $1.date }
    }

    private func week(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDate(d, equalTo: .now, toGranularity: .weekOfYear) { return "Esta semana" }
        if let last = cal.date(byAdding: .weekOfYear, value: -1, to: .now), cal.isDate(d, equalTo: last, toGranularity: .weekOfYear) { return "Semana passada" }
        return d.formatted(.dateTime.month(.wide).year())
    }

    /// What you pinned on top (painel de ideias, 26/10), newest first: the same list on the Mac and the PC.
    private var pins: [String] { model.bots[botId]?.libraryPins ?? [] }
    private var pinnedItems: [Item] {
        pins.compactMap { id -> Item? in
            let ref = String(id.dropFirst(2))
            if id.hasPrefix("f:") { return model.files[ref].map { .file($0) } }
            return URL(string: ref).map { .link($0, .distantPast) }
        }
    }

    var body: some View {
        let pinned = pinnedItems
        let all = items.filter { !pins.contains($0.id) }
        let groups = Dictionary(grouping: all) { week($0.date) }
        let order = all.map { week($0.date) }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        List {
            if !pinned.isEmpty { Section("Fixados") { ForEach(pinned) { row($0) } } }
            if all.isEmpty && pinned.isEmpty {
                Section {
                    ContentUnavailableView("Nada ainda", systemImage: "books.vertical",
                                           description: Text("Os links, arquivos e imagens de \(name) aparecem aqui.")).padding(.vertical, Space.lg)
                }
                .listRowBackground(Color.clear)
            }
            ForEach(order, id: \.self) { title in
                Section(title) { ForEach(groups[title] ?? []) { row($0) } }
            }
        }
        .settingsPage()
        .navigationTitle("Biblioteca").navigationBarTitleDisplayMode(.inline)
    }

    /// Fixar no topo / Desafixar: a long press, or a swipe to the right.
    private func row(_ item: Item) -> some View {
        let on = pins.contains(item.id)
        return content(item)
            .contextMenu { Button(on ? "Desafixar" : "Fixar no topo", systemImage: on ? "pin.slash" : "pin") { model.toggleLibraryPin(botId, item.id) } }
            .swipeActions(edge: .leading) {
                Button(on ? "Desafixar" : "Fixar", systemImage: on ? "pin.slash" : "pin") { model.toggleLibraryPin(botId, item.id) }.tint(Color.accent)
            }
    }

    @ViewBuilder private func content(_ item: Item) -> some View {
        switch item {
        case .link(let url, _):
            SwiftUI.Link(destination: url) {
                HStack(spacing: Space.md) {
                    AppLogo(domain: url.host(), symbol: "link", size: 34)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(PhoneLinks.place(url).map { "\(PhoneLinks.site(url))\($0.hasPrefix("/") ? "" : "/")\($0)" } ?? PhoneLinks.site(url))
                            .foregroundStyle(Color.text).lineLimit(1)
                        Text(url.host() ?? "").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                }
            }
        case .file(let f):
            Button { model.preview(f) } label: {
                HStack(spacing: Space.md) {
                    if f.mime.hasPrefix("image/") || f.mime.hasPrefix("video/") { MediaTile(file: f).frame(width: 34, height: 34).clipShape(RoundedRectangle(cornerRadius: Radius.md)) }
                    else { FileTypeTile(name: f.name) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(f.name).foregroundStyle(Color.text).lineLimit(1)
                        Text([f.mime.hasPrefix("image/") ? "Imagem" : f.mime.hasPrefix("video/") ? "Vídeo" : ByteCountFormatter.string(fromByteCount: Int64(f.sizeBytes), countStyle: .file),
                              PhoneTime.short(f.createdAt), f.storagePath == nil ? "só no Mac" : nil].compactMap { $0 }.joined(separator: " · "))
                            .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    Spacer(minLength: Space.sm)
                    if model.loadingFileId == f.id { ProgressView() }
                }
            }
            .disabled(f.storagePath == nil)
        }
    }
}

/// A group's or a team's profile, in the same grammar as a Bot's: the cast and the name on top,
/// actions, then the members, how they work and (teams) the board and the knowledge base.
private struct GroupProfile: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    @Binding var path: [PhoneRoute]
    @State private var tab = Tab.info
    @State private var editing = false
    @State private var confirmDelete = false
    @State private var openBoard = false
    @State private var newTopic = false
    @State private var editingLessons: TeamItem?

    enum Tab: String, CaseIterable { case info = "Info", files = "Documentos", links = "Links", media = "Mídia" }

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
        List {
            Section { hero }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            switch tab {
            case .info: info
            case .files: ProfileFiles(kind: .files, conversationId: c.id, name: title)
            case .links: ProfileFiles(kind: .links, conversationId: c.id, name: title)
            case .media: ProfileFiles(kind: .media, conversationId: c.id, name: title)
            }
        }
        .settingsPage()
        .sheet(item: $editingLessons) { n in NoteEditor(note: n, conversation: c) }
        .toolbar { ToolbarItem(placement: .topBarTrailing) { if !model.isGuest(c.id) { Button("Editar") { editing = true } } } }
        .sheet(isPresented: $editing) {
            NavigationStack {
                List { Section("Nome") { GroupNameField(conversation: c) } }
                    .settingsPage()
                    .navigationTitle("Editar").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Pronto") { editing = false } } }
            }
            .presentationDetents([.medium])
        }
        .navigationDestination(isPresented: $openBoard) { GroupPart(title: "Quadro de tarefas") { TeamBoard(conversation: c) } }
        .confirmationDialog("Excluir esta equipe?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(model.isGuest(c.id) ? "Sair da equipe" : "Excluir equipe", role: .destructive) { model.deleteGroup(c.id); path.removeAll() }
        } message: { Text("Os Bots continuam, cada um com a própria conversa.") }
    }

    private var hero: some View {
        VStack(spacing: 0) {
          // On a band of the leader's colour, like the Mac's group panel (direction A, Alex 28/10).
          VStack(spacing: 0) {
            GroupAvatar(members: members.map { ($0.name, $0.avatarSeed) }, person: AppModel.myName, personPhoto: AppModel.myPhoto, size: 96)
                .padding(.bottom, Space.md)
            // The display token: grows with the text size, like a Bot's name in its profile.
            Text(title).textStyle(.display).foregroundStyle(Color.text).multilineTextAlignment(.center)
            Text(subtitle).textStyle(.small).foregroundStyle(Color.textMuted).padding(.top, 2)
            if working > 0 || openTasks > 0 {
                HStack(spacing: Space.xs) {
                    Circle().fill(working > 0 ? Color.success : Color.textSubtle).frame(width: 8, height: 8)
                    Text([working > 0 ? "\(working) trabalhando" : nil, openTasks > 0 ? "\(openTasks) \(openTasks == 1 ? "tarefa aberta" : "tarefas abertas")" : nil]
                        .compactMap { $0 }.joined(separator: " · "))
                        .textStyle(.caption).foregroundStyle(Color.textMuted)
                }
                .padding(.top, Space.xs)
                .accessibilityElement(children: .combine)
            }
          }
          .heroBand(members.first.map { BotHue.color(for: $0.avatarSeed) } ?? Color.textSubtle)
          .padding(.top, Space.xs)
            HStack(spacing: Space.sm) {
                action("Conversar", "bubble.left.fill") {
                    if path.count >= 2, case .chat(let id) = path[path.count - 2], id == c.id { path.removeLast() } else { path = [.chat(c.id)] }
                }
                if c.isTeam { action("Quadro", "rectangle.split.3x1") { openBoard = true } }
                action("Editar", "pencil") { editing = true }
            }
            .padding(.top, Space.lg)
            Picker("Seção", selection: $tab) { ForEach(Tab.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                .pickerStyle(.segmented)
                .padding(.top, Space.lg)
        }
        .frame(maxWidth: .infinity)
        .padding(.bottom, Space.xs)
    }

    private var subtitle: String {
        let n = "\(c.botIds.count) \(c.botIds.count == 1 ? "Bot" : "Bots")"
        if let l = c.leaderBotId.flatMap({ model.bots[$0]?.name }) { return "Equipe · \(n) · líder \(l)" }
        return "Equipe · \(n) e você"
    }

    private func action(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: Space.xs) {
                Image(systemName: symbol).font(.system(size: 20, weight: .medium))
                Text(title).textStyle(.caption).fontWeight(.medium).lineLimit(1)
            }
            .foregroundStyle(Color.link)
            .frame(maxWidth: .infinity, minHeight: 62)
            .background(Color.rowBackground, in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).stroke(Color.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var info: some View {
        Section {
            // People and Bots in one list (Alex, 23/10): who's here, whoever they are.
            if let g = model.group(c.id) {
                ForEach(model.people(c.id)) { p in
                    NavigationLink { GroupPart(title: "Pessoas") { GroupPeopleSection(conversation: c) } } label: {
                        HStack(spacing: Space.md) {
                            PersonAvatar(name: p.name.isEmpty ? "Colega" : p.name, size: 32, photo: p.userId == model.me ? model.profile?.photo : p.photo)
                            VStack(alignment: .leading, spacing: 1) {
                                HStack(spacing: Space.xs) {
                                    Text(g.label(of: p.userId, me: model.me)).foregroundStyle(Color.text)
                                    if let tag = p.roleTag {
                                        Text(tag).textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                                            .padding(.horizontal, 6).padding(.vertical, 1)
                                            .background(Color.surface2, in: RoundedRectangle(cornerRadius: Radius.sm))
                                    }
                                }
                                Text("Pessoa").textStyle(.small).foregroundStyle(Color.textMuted)
                            }
                        }
                    }
                }
            }
            ForEach(members) { b in
                Button { if let d = model.directConversation(of: b.id) { path = [.chat(d.id)] } } label: {
                    HStack(spacing: Space.md) {
                        BotAvatar(name: b.name, seed: b.avatarSeed, size: 32, state: model.activeRun(botId: b.id, in: c.id) != nil ? .working : .idle, photo: b.avatarUrl)
                        VStack(alignment: .leading, spacing: 1) {
                            HStack(spacing: Space.xs) {
                                Text(b.name).foregroundStyle(Color.text)
                                if b.id == c.leaderBotId {
                                    Text("Líder").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.accent)
                                        .padding(.horizontal, 6).padding(.vertical, 1)
                                        .background(Color.accent.opacity(0.14), in: RoundedRectangle(cornerRadius: Radius.sm))
                                }
                            }
                            // Someone else's Bot: whose it is, beside its role (migration 53).
                            let line = [(model.role(c, b.id) ?? b.label?.trimmingCharacters(in: .whitespaces)).flatMap { $0.isEmpty ? nil : $0 },
                                        model.botOwnerTag(b, in: c.id)].compactMap { $0 }.joined(separator: " · ")
                            if !line.isEmpty {
                                Text(line).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                        }
                        Spacer(minLength: Space.sm)
                        Chevron()
                    }
                }
            }
            // Your group, or one where you're an admin: your Bots come in (someone else's, they visit; migration 53).
            if model.canBringBots(c.id) {
                NavigationLink { GroupPart(title: "Membros") { GroupMembers(conversation: c) { b in if let d = model.directConversation(of: b.id) { path = [.chat(d.id)] } } } } label: {
                    HStack(spacing: Space.md) {
                        Image(systemName: "person.badge.plus").font(.system(size: 17, weight: .semibold)).frame(width: 32)
                        Text(model.isGuest(c.id) ? "Adicionar meus Bots" : "Adicionar ou tirar Bots")
                    }
                    .foregroundStyle(Color.link)
                }
            }
            let g = model.group(c.id)
            if g == nil ? !model.isGuest(c.id) : g!.person(model.me)?.canInvite == true {
                NavigationLink { GroupPart(title: "Pessoas") { GroupPeopleSection(conversation: c) } } label: {
                    HStack(spacing: Space.md) {
                        Image(systemName: "person.2.fill").font(.system(size: 17, weight: .semibold)).frame(width: 32)
                        Text("Convidar pessoas")
                    }
                    .foregroundStyle(Color.link)
                }
            }
        } header: { Text("Membros") }
        // Someone else's group (with colleagues): its rules and roles are the owner's to set.
        if !model.isGuest(c.id) {
            Section("Como trabalham") {
                SettingsLink("Regras da equipe", symbol: "list.bullet.rectangle", value: (c.team?.rules?.isEmpty ?? true) ? "Nenhuma" : nil) {
                    GroupPart(title: "Regras da equipe") { GroupRules(conversation: c) }
                }
                SettingsLink("Líder e cargos", symbol: "crown.fill", value: c.leaderBotId.flatMap { model.bots[$0]?.name }) {
                    GroupPart(title: "Equipe") { TeamSetup(conversation: c) }
                }
                // What the team learned from its mistakes, as on the Mac: read and fixed by hand (Alex, 28/10).
                let lessons = model.lessons(c)
                if c.isTeam, !lessons.isEmpty, let note = model.lessonsNote(c) {
                    Button { editingLessons = note } label: {
                        HStack(spacing: Space.md) {
                            RowIcon("lightbulb.fill")
                            VStack(alignment: .leading, spacing: 1) {
                                Text("Lições").foregroundStyle(Color.text)
                                Text(lessons.last ?? "").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                            Spacer(minLength: Space.sm)
                            Text("\(lessons.count)").foregroundStyle(Color.textMuted)
                            Chevron()
                        }
                    }
                }
            }
        }
        // Projects inside the team, each with its own sessions and approvals (Topics.swift).
        if !model.isGuest(c.id) {
            Section("Tópicos") {
                ForEach(model.topics(in: c.id).prefix(6)) { root in
                    let t = model.topic(root)
                    Button { path = [.chat(c.id), .thread(root.id)] } label: {
                        HStack(spacing: Space.md) {
                            Image(systemName: t?.open == false ? "checkmark.circle" : "number").font(.system(size: 17, weight: .semibold))
                                .foregroundStyle(t?.open == false ? Color.textSubtle : Color.accent).frame(width: 32)
                            Text(t?.title ?? "Tópico").foregroundStyle(Color.text).lineLimit(1)
                            Spacer(minLength: Space.sm)
                            if t?.open == false { Text("Fechado").textStyle(.small).foregroundStyle(Color.textMuted) }
                            Chevron()
                        }
                    }
                }
                Button { newTopic = true } label: {
                    HStack(spacing: Space.md) {
                        Image(systemName: "plus").font(.system(size: 17, weight: .semibold)).frame(width: 32)
                        Text("Novo tópico")
                    }
                    .foregroundStyle(Color.link)
                }
            }
            .sheet(isPresented: $newTopic) { NewTopicSheet(conversationId: c.id) }
        }
        if c.isTeam {
            Section("Trabalho") {
                SettingsLink("Quadro de tarefas", symbol: "rectangle.split.3x1", value: openTasks > 0 ? "\(openTasks) \(openTasks == 1 ? "aberta" : "abertas")" : nil) {
                    GroupPart(title: "Quadro de tarefas") { TeamBoard(conversation: c) }
                }
                let notes = model.teamItems(c.id, kind: "note").count
                SettingsLink("Base de conhecimento", symbol: "books.vertical.fill", value: notes > 0 ? "\(notes) \(notes == 1 ? "nota" : "notas")" : nil) {
                    GroupPart(title: "Base de conhecimento") { TeamKnowledge(conversation: c) }
                }
            }
        }
        Section {
            Button(role: .destructive) { confirmDelete = true } label: {
                Text(model.isGuest(c.id) ? "Sair da equipe" : "Excluir equipe").frame(maxWidth: .infinity).foregroundStyle(Color.danger)
            }
        } footer: { Text("Os Bots continuam, cada um com a própria conversa.") }
    }
}

/// One part of a group (rules, members, board…) on a page of its own, in one card. Also pushed from a channel's panel.
struct GroupPart<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content
    var body: some View {
        List { Section { content().padding(.vertical, Space.xs) } }
            .settingsPage()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
    }
}

/// Documentos, Links and Mídia of a Bot or a group, as sections of the profile's list.
private struct ProfileFiles: View {
    @Environment(AppModel.self) private var model
    enum Kind { case files, links, media }
    let kind: Kind
    let conversationId: String
    var botId: String?
    let name: String

    var body: some View {
        switch kind {
        case .files: files
        case .links: links
        case .media: media
        }
    }


    private var allFiles: [FileRow] {
        model.files.values
            .filter { !$0.isVoiceMessage && ($0.conversationId == conversationId || (botId != nil && $0.botId == botId)) }
            .sorted { $0.createdAt > $1.createdAt }
    }
    private func isMedia(_ f: FileRow) -> Bool { f.mime.hasPrefix("image/") || f.mime.hasPrefix("video/") }

    @ViewBuilder private var files: some View {
        let docs = allFiles.filter { !isMedia($0) }
        if docs.isEmpty {
            emptyRow("Nenhum arquivo ainda", "Os arquivos que \(name) criar ou que você mandar aparecem aqui.", "doc")
        } else {
            Section {
                ForEach(docs) { f in
                    Button { model.preview(f) } label: {
                        HStack(spacing: Space.md) {
                            FileTypeTile(name: f.name)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(f.name).foregroundStyle(Color.text).lineLimit(1)
                                Text(fileDetail(f)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                            Spacer(minLength: Space.sm)
                            if model.loadingFileId == f.id { ProgressView() } else if f.storagePath != nil { Chevron() }
                        }
                    }
                    .disabled(f.storagePath == nil)
                }
            }
        }
    }

    private func fileDetail(_ f: FileRow) -> String {
        let size = ByteCountFormatter.string(fromByteCount: Int64(f.sizeBytes), countStyle: .file)
        return [size, PhoneTime.short(f.createdAt), f.storagePath == nil ? "só no Mac" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    @ViewBuilder private var links: some View {
        let found = PhoneLinks.find(in: model.thread(conversationId)).filter { !PhoneLinks.isLocal($0) }
        if found.isEmpty {
            emptyRow("Nenhum link", "Os links que aparecerem na conversa ficam reunidos aqui.", "link")
        } else {
            Section {
                ForEach(found, id: \.self) { url in
                    SwiftUI.Link(destination: url) {
                        HStack(spacing: Space.md) {
                            AppLogo(domain: url.host(), symbol: "link", size: 34)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(PhoneLinks.site(url)).foregroundStyle(Color.text).lineLimit(1)
                                if let place = PhoneLinks.place(url) { Text(place).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                            }
                            Spacer(minLength: Space.sm)
                            Image(systemName: "arrow.up.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private var media: some View {
        let items = allFiles.filter(isMedia)
        if items.isEmpty {
            emptyRow("Nenhuma imagem ou vídeo", "Fotos e vídeos desta conversa aparecem aqui.", "photo")
        } else {
            Section {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 3), spacing: 2) {
                    ForEach(items) { f in MediaTile(file: f) }
                }
                .clipShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            } footer: {
                let photos = items.filter { $0.mime.hasPrefix("image/") }.count, videos = items.count - photos
                Text([photos > 0 ? "\(photos) \(photos == 1 ? "foto" : "fotos")" : nil, videos > 0 ? "\(videos) \(videos == 1 ? "vídeo" : "vídeos")" : nil]
                    .compactMap { $0 }.joined(separator: ", "))
                    .frame(maxWidth: .infinity)
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
        }
    }

    private func emptyRow(_ title: String, _ detail: String, _ icon: String) -> some View {
        Section {
            ContentUnavailableView(title, systemImage: icon, description: Text(detail)).padding(.vertical, Space.lg)
        }
        .listRowBackground(Color.clear)
    }
}

/// The file's extension in a small coloured tile: each type keeps its own colour, each dark enough
/// for white text at 4.5:1 or more (the orange was 3.7:1).
private struct FileTypeTile: View {
    let name: String
    private var ext: String { (name as NSString).pathExtension.uppercased() }
    private var fill: Color {
        switch ext {
        case "PDF": Color(red: 0.75, green: 0.22, blue: 0.17)
        case "CSV", "XLSX", "XLS", "NUMBERS": Color(red: 0.12, green: 0.48, blue: 0.30)
        case "DOC", "DOCX", "PAGES": Color(red: 0.16, green: 0.36, blue: 0.75)
        case "KEY", "PPT", "PPTX": Color(red: 0.69, green: 0.33, blue: 0.03)
        default: Color(white: 0.23)
        }
    }
    var body: some View {
        Text(ext.isEmpty ? "DOC" : String(ext.prefix(4)))
            // Four letters fit at 11pt (the floor) in the condensed width instead of shrinking to 9.
            .font(.system(size: 11, weight: .bold).width(ext.count > 3 ? .condensed : .standard)).foregroundStyle(.white)
            .frame(width: 34, height: 34)
            .background(fill, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// One square of the Mídia grid: the picture (loaded like the chat's), a film mark on videos.
private struct MediaTile: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    @State private var image: UIImage?

    var body: some View {
        Button { model.preview(file) } label: {
            Color.surface2
                .aspectRatio(1, contentMode: .fit)
                .overlay {
                    if let image { Image(uiImage: image).resizable().scaledToFill() }
                    else { Image(systemName: file.mime.hasPrefix("video/") ? "film" : "photo").foregroundStyle(Color.textSubtle) }
                }
                .clipped()
                .overlay(alignment: .bottomTrailing) {
                    if file.mime.hasPrefix("video/") {
                        ZStack(alignment: .bottomTrailing) {
                            LinearGradient(stops: [.init(color: .clear, location: 0.6), .init(color: .black.opacity(0.6), location: 1)],
                                           startPoint: .top, endPoint: .bottom)
                            Image(systemName: "play.fill").font(.system(size: 20, weight: .bold)).foregroundStyle(.white).padding(8)
                        }
                    }
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(file.name)
        .task(id: file.id) {
            if let cached = ChatImage.cache.object(forKey: file.id as NSString) { image = cached; return }
            guard ChatImage.shows(file), let url = await model.localCopy(file), let loaded = await ChatThumbnail.load(url.path) else { return }
            ChatImage.remember(loaded.image, for: file.id, cost: loaded.cost)
            image = loaded.image
        }
    }
}

/// Editar: the name and the title under it.
private struct BotEditSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    @State private var name = ""
    @State private var label = ""

    var body: some View {
        NavigationStack {
            List {
                Section("Nome") { TextField("Nome", text: $name).submitLabel(.done) }
                Section {
                    TextField("Ex.: DEV, e-mail, pesquisa", text: $label).submitLabel(.done)
                } header: { Text("Título") } footer: { Text("Aparece embaixo do nome, no perfil e na lista.") }
            }
            .settingsPage()
            .navigationTitle("Editar").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Salvar") {
                        let n = name.trimmingCharacters(in: .whitespaces)
                        if !n.isEmpty, n != bot.name { model.rename(bot.id, to: n) }
                        if label != (bot.label ?? "") { model.updateBot(bot.id, label: label) }
                        dismiss()
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear { name = bot.name; label = bot.label ?? "" }
        }
        .presentationDetents([.medium])
    }
}

/// One routine: its card (on/off, test, history, delete).
private struct RoutinePage: View {
    @Environment(AppModel.self) private var model
    let routineId: String
    var body: some View {
        List {
            if let r = model.routines[routineId] {
                Section { RoutineCard(routine: r) }
            } else {
                Section { Text("Esta rotina foi apagada.").foregroundStyle(Color.textMuted) }
            }
        }
        .settingsPage()
        .navigationTitle(model.routines[routineId]?.name ?? "Rotina")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Habilidades: this Bot's own (and the library's), then the ones that came with connected apps,
/// by app. On a page of their own so the profile stays short.
private struct BotSkillsPage: View {
    @Environment(AppModel.self) private var model
    let botId: String
    @State private var confirm: Skill?
    /// Picking several of its own (Selecionar): Exportar and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    var body: some View {
        let all = bulk.visible(model.skills(for: botId))
        let own = all.filter { $0.connectorId == nil }, fromApps = all.filter { $0.connectorId != nil }
        let byApp = Dictionary(grouping: fromApps) { $0.connectorId.flatMap { model.connectors[$0]?.displayName } ?? "Outros" }
        List {
            Section {
                if own.isEmpty {
                    EmptyState("Nenhuma habilidade ainda", line: "Depois de uma tarefa de vários passos, o Bot oferece salvar como habilidade; aí é só digitar /nome.")
                        .listRowBackground(Color.clear)
                }
                ForEach(own) { s in
                    row(s)
                        .bulkRow(s.id, in: bulk, label: "/\(model.slug(s))")
                        .swipeActions { Button("Apagar", role: .destructive) { confirm = s } }
                        .contextMenu { Button("Apagar", systemImage: "trash", role: .destructive) { confirm = s } }
                }
            } footer: {
                if !own.isEmpty { Text("Digite /nome na conversa para usar. Deslize para apagar.") }
            }
            ForEach(byApp.keys.sorted(), id: \.self) { app in
                Section("Veio com \(app)") {
                    ForEach(byApp[app] ?? []) { s in row(s) }
                }
            }
        }
        .settingsPage()
        .barTitle("Habilidades")
        .bulkPage(bulk, count: own.count, actions: [
            BulkAction("Exportar") {
                let picked = own.filter { bulk.isSelected($0.id) }
                if let url = model.skillsFile(of: botId, picked) { Platform.share(url) }
                withAnimation(Motion.spring) { bulk.clear() }
            },
            BulkAction("Apagar \(bulk.selected.count)", role: .destroy) {
                let picked = own.filter { bulk.isSelected($0.id) }
                bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 habilidade apagada" : "\(picked.count) habilidades apagadas",
                            titles: picked.map { "/\(model.slug($0))" }) { ids in await model.deleteSkills(ids) }
            },
        ])
        .onChange(of: own.map(\.id), initial: true) { _, ids in bulk.order = ids }
        .confirmationDialog("Apagar /\(confirm.map { model.slug($0) } ?? "")?", isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible) {
            Button("Apagar", role: .destructive) { if let s = confirm { model.deleteSkill(s) } }
        }
    }

    private func row(_ s: Skill) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("/\(model.slug(s))").fontWeight(.semibold).foregroundStyle(Color.text)
            Text(s.whenToUse.isEmpty ? s.name : s.whenToUse).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
        }
        .padding(.vertical, Space.xxs)
    }
}

/// Which connected apps this Bot uses, and how each one asks before acting.
private struct BotAppsPage: View {
    @Environment(AppModel.self) private var model
    let botId: String
    var body: some View {
        let apps = model.connectorList.filter(\.enabled)
        List {
            Section {
                if apps.isEmpty { Text("Nenhum app conectado.").foregroundStyle(Color.textMuted) }
                ForEach(apps) { c in
                    Toggle(isOn: Binding(get: { model.botUses(c, botId) }, set: { model.setBotUses(c, botId, $0) })) {
                        HStack(spacing: Space.md) {
                            AppLogo(domain: CatalogConnector.all.first { $0.id == c.catalogId }?.domain, symbol: "square.grid.2x2", size: 30)
                            Text(c.displayName).foregroundStyle(Color.text)
                        }
                    }
                }
            } footer: { Text("Desligado aqui, só este Bot deixa de usar o app. Os Bots novos usam todos.") }
            let used = apps.filter { model.botUses($0, botId) }
            if !used.isEmpty {
                Section {
                    ForEach(used) { c in
                        Picker(c.displayName, selection: Binding(get: { c.approval }, set: { model.setConnectorApproval(c, $0) })) {
                            ForEach(AppModel.connectorApprovals, id: \.id) { Text($0.label).tag($0.id) }
                        }
                    }
                } header: { Text("Antes de agir") } footer: {
                    Text("Vale para todos os Bots. Ler, abrir e buscar nunca pedem nada.")
                }
            }
        }
        .settingsPage()
        .barTitle("Apps conectados")
    }
}

/// What this Bot asked you to approve, newest first.
private struct ApprovalsPage: View {
    @Environment(AppModel.self) private var model
    let botId: String
    var body: some View {
        let list = model.approvals.values.filter { $0.botId == botId }
            .map { ($0, model.messages[$0.messageId]?.createdAt) }
            .sorted { ($0.1 ?? .distantPast) > ($1.1 ?? .distantPast) }
        List {
            Section {
                ForEach(list, id: \.0.id) { a, when in
                    HStack(alignment: .firstTextBaseline, spacing: Space.md) {
                        Image(systemName: a.status == "approved" ? "checkmark.circle.fill" : a.status == "pending" ? "clock" : "xmark.circle")
                            .foregroundStyle(a.status == "approved" ? Color.success : a.status == "pending" ? Color.warning : Color.textMuted)
                        Text(a.summary).foregroundStyle(Color.text).lineLimit(3)
                        Spacer(minLength: Space.sm)
                        if let when { Text(when, format: .relative(presentation: .numeric, unitsStyle: .narrow)).textStyle(.small).foregroundStyle(Color.textMuted) }
                    }
                    .padding(.vertical, Space.xxs)
                }
            }
        }
        .settingsPage()
        .barTitle("Pedidos de permissão")
    }
}

extension PhoneLinks {
    /// Links to this computer (127.0.0.1, localhost) don't open on the phone.
    static func isLocal(_ url: URL) -> Bool {
        guard let h = url.host()?.lowercased() else { return true }
        return h == "localhost" || h == "127.0.0.1" || h == "::1" || h.hasSuffix(".local")
    }
    /// "github.com", without www.
    static func site(_ url: URL) -> String {
        let h = url.host() ?? url.absoluteString
        return h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
    }
    /// Where on the site, in words ("example/bots · releases · v0.7.1"); nil for the home page.
    static func place(_ url: URL) -> String? {
        let parts = url.pathComponents.filter { $0 != "/" }.prefix(5)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}
