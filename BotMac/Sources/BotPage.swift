// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// The pieces of the old panel the page reuses as they are (DetailsPanel keeps their state: the routines' picking,
/// the open routine, the screen sheet).
struct BotPageParts {
    var brain: AnyView
    var routines: AnyView
    var queue: AnyView
    var usage: AnyView
    var access: AnyView
    var openRoutine: (Routine) -> Void
    var openScreen: () -> Void
}

/// The tabs of a Bot's page; the raw values are what `AppModel.profileTab` keeps ("computer" wakes the Bot you arrive at).
enum BotPageTab: String, Hashable {
    case overview = "info", instructions, memory, activity, library = "files", computer, access
}

/// What you typed on the page and haven't saved: nil is untouched.
struct BotDraft: Equatable {
    var name: String?
    var role: String?
    var description: String?
}

/// A Bot's page (Alex, 12/11): its colour on top with the mascot, name, role, state and Conversar; the tabs Visão
/// geral, Instruções, Memória, Atividade and "Mais" (Biblioteca, Computador, Acesso); one bar at the foot to save the
/// name, role and instructions together (⌘S). Menus and switches (brain, routines, pause) still apply at once, like
/// Ajustes. The side panel and Editar Bot (the sidebar's menu) are this same page.
struct BotPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let bot: Bot
    var inSheet = false
    let parts: BotPageParts

    /// Editar Bot opens on Instruções; the panel keeps its tab in the model, from Bot to Bot.
    @State private var sheetTab = BotPageTab.instructions
    /// Kept per Bot, so going to another Bot and back in the panel doesn't lose what you typed.
    @State private var drafts: [String: BotDraft] = [:]
    @State private var logins = SavedLogins()
    @State private var confirmLeave = false

    private var current: Bot { model.bots[bot.id] ?? bot }
    private var conversationId: String? { model.directConversation(of: bot.id)?.id }
    private var draft: BotDraft { drafts[bot.id] ?? BotDraft() }
    private var fill: Color { inSheet ? Color.surface2.opacity(0.55) : Color.surface }

    private var tab: Binding<BotPageTab> {
        if inSheet { return $sheetTab }
        return Binding(get: { BotPageTab(rawValue: model.profileTab) ?? .overview },
                       set: { t in
                           model.profileTab = t.rawValue
                           // Opening Computador yourself doesn't wake it: a click on the screen does.
                           if t == .computer { model.autoWakeBot = nil }
                       })
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: Space.lg) {
                    hero
                    BotPageTabs([(BotPageTab.overview, "Visão geral"), (.instructions, "Instruções"), (.memory, "Memória"), (.activity, "Atividade")],
                                more: [(.library, "Biblioteca", "books.vertical"), (.computer, "Computador", "display"), (.access, "Acesso", "lock.shield")],
                                selection: tab)
                    Group {
                        switch tab.wrappedValue {
                        case .overview: overview
                        case .instructions: instructions
                        case .memory: memory
                        case .activity: activity
                        case .library: PanelFiles(kind: .library, conversationId: conversationId, botId: bot.id, name: current.name)
                        case .computer: computer
                        case .access: access
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    // The tab pill animates, the content swaps at once (no cross-fade of both tabs).
                    .transaction { $0.animation = nil }
                }
                .padding(.horizontal, Space.lg).padding(.top, inSheet ? Space.lg : Space.xs).padding(.bottom, Space.xl)
            }
            .scrollIndicators(.never)
            .environment(\.sheetGroups, inSheet)
            if !changes.isEmpty {
                SaveBar(changes: changes, problem: problem, onDiscard: discard, onSave: save)
                    .background(inSheet ? Color.settingsCard : Color.bg)
                    .transition(.slide(from: .bottom, reduce: reduceMotion))
            }
        }
        // Only the bar's arrival animates; it leaves at once.
        .animation(changes.isEmpty ? nil : .easeOut(duration: Motion.base), value: changes.isEmpty)
        .frame(width: inSheet ? 560 : nil, height: inSheet ? 640 : nil)
        .background(inSheet ? Color.settingsCard : Color.clear)
        .overlay(alignment: .topTrailing) {
            if inSheet {
                IconButton("xmark", label: "Fechar", size: 32) { close() }
                    .keyboardShortcut(.cancelAction)
                    .padding(Space.lg + Space.xs)
            }
        }
        .interactiveDismissDisabled(!changes.isEmpty)
        .confirmSheet("Sair sem salvar?", isPresented: $confirmLeave, symbol: "pencil", tint: .warning,
                      message: "O que você mudou em \(current.name) se perde.", action: "Descartar") {
            discard(); dismiss()
        }
        .task { await logins.reload() }
        .task { model.loadLocalExecution() }
        .onAppear {
            // The sheet opened with the name selected, as if waiting to be typed over: nothing has focus until you click.
            if inSheet { DispatchQueue.main.async { NSApp.keyWindow?.makeFirstResponder(nil) } }
        }
    }

    private func close() { if changes.isEmpty { dismiss() } else { confirmLeave = true } }

    /// Leaves Editar Bot, when the page is one, before going somewhere in the main window.
    private func go(_ action: () -> Void) {
        if inSheet { if changes.isEmpty { dismiss() } else { confirmLeave = true; return } }
        action()
    }

    // MARK: top

    private var hero: some View {
        // The Bot, its name and its role (Alex, 14/11: no state chip, the chat says it). Conversar only when its chat
        // isn't already open beside the page.
        BotPageHero(hue: BotHue.color(for: current.avatarSeed),
                    onChat: chatOpen ? nil : { go { model.openBot(bot.id) } }) {
            AvatarEditor(bot: current, size: 64)
        } titles: {
            DraftField(text: nameBinding, placeholder: "Nome", size: 22, weight: .bold, color: Color.text, limit: 60, required: true)
            DraftField(text: roleBinding, placeholder: "Adicionar cargo", size: TypeToken.body.size, weight: .regular, color: Color.textMuted, limit: 40)
        }
        .padding(.trailing, inSheet ? 40 : 0)
    }

    /// Its chat is the one open in the window (the page sits beside it, or Editar Bot over it).
    private var chatOpen: Bool {
        guard let id = model.directConversation(of: bot.id)?.id else { return false }
        return model.selectedConversationId == id
    }

    // MARK: drafts and the save bar

    private func edit(_ change: (inout BotDraft) -> Void) {
        var d = draft; change(&d); drafts[bot.id] = d
    }
    private var nameBinding: Binding<String> {
        Binding(get: { draft.name ?? current.name }, set: { v in edit { $0.name = v } })
    }
    private var roleBinding: Binding<String> {
        Binding(get: { draft.role ?? current.label ?? "" }, set: { v in edit { $0.role = v } })
    }
    private var jobBinding: Binding<String> {
        Binding(get: { draft.description ?? current.description }, set: { v in edit { $0.description = v } })
    }

    private var changes: [SaveBar.Change] {
        var out: [SaveBar.Change] = []
        if let n = draft.name.map(oneLine), !n.isEmpty, n != current.name { out.append(.init("Nome", SaveBar.describe(from: current.name, to: n))) }
        if let r = draft.role.map(oneLine), r != (current.label ?? "") { out.append(.init("Cargo", SaveBar.describe(from: current.label ?? "", to: r))) }
        if let d = draft.description, d != current.description { out.append(.init("Instruções", SaveBar.describe(from: current.description, to: d))) }
        return out
    }
    private var problem: String? {
        guard let d = draft.description, d.count > JobEditor.limit else { return nil }
        return "As instruções passaram de \(JobEditor.limit.formatted()) caracteres"
    }

    private func save() {
        guard problem == nil else { return }
        let d = draft
        if let n = d.name.map(oneLine), !n.isEmpty, n != current.name { model.rename(bot.id, to: String(n.prefix(60))) }
        if let r = d.role.map({ String(oneLine($0).prefix(40)) }), r != (current.label ?? "") { model.updateBot(bot.id, label: r) }
        if let j = d.description, j != current.description { model.updateBot(bot.id, description: j) }
        drafts[bot.id] = nil
    }
    private func discard() { drafts[bot.id] = nil }

    // MARK: Visão geral

    private var overview: some View {
        BotOverviewView(overviewData, fill: fill,
                        onWaiting: { id in
                            guard let m = model.messages[id] else { return }
                            go { model.selectedConversationId = m.conversationId }
                        },
                        onEditJob: { tab.wrappedValue = .instructions },
                        onFact: openFact,
                        onWork: { id in
                            if id.hasPrefix("routine:"), let r = model.routines[String(id.dropFirst(8))] { parts.openRoutine(r); return }
                            guard let run = model.runs[id] else { return }
                            go { model.selectedConversationId = run.conversationId }
                        },
                        onAllWork: { tab.wrappedValue = .activity })
    }

    private var overviewData: BotOverview {
        let allowed = logins.logins.filter { $0.allowed.allows(bot.id) }.count
        var computer = model.overviewComputer(current)
        if computer == "Livre", ComputerModel.hasScreen(bot.id), model.computer(for: bot.id).phase == .asleep { computer = "Dormindo" }
        return model.botOverview(current, logins: SavedLogins.available ? allowed : nil, computer: computer)
    }

    private func openFact(_ id: String) {
        switch id {
        case "computer": tab.wrappedValue = .computer
        case "brain", "account": tab.wrappedValue = .instructions
        case "browser", "commands": tab.wrappedValue = .access
        case "apps": model.showConnectors = true
        default:
            // A group or team it's in.
            if model.conversations[id] != nil { go { model.selectedConversationId = id } }
        }
    }

    // MARK: Instruções

    @ViewBuilder private var instructions: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            VStack(alignment: .leading, spacing: Space.sm) {
                Text("O objetivo, como trabalhar, que ferramentas usar e o que precisa da sua aprovação.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                TextBox("Ex.: Cuida da minha caixa de entrada. Responde o que for simples e me pergunta antes de mandar algo importante.",
                        text: jobBinding, minHeight: 260, size: TypeToken.body.size + 1, accessibilityLabel: "Instruções de \(current.name)")
                let count = jobBinding.wrappedValue.count
                Text("\(count.formatted()) de \(JobEditor.limit.formatted())").textStyle(.caption).monospacedDigit()
                    .foregroundStyle(count > JobEditor.limit ? Color.danger : Color.textSubtle)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            if !model.engines.isEmpty { PanelGroup("Cérebro") { parts.brain } }
        }
    }

    // MARK: Memória

    private var memory: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            MemoryList(bot: current)
            VStack(alignment: .leading, spacing: Space.sm) {
                Text("Habilidades").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted).accessibilityAddTraits(.isHeader)
                Text("Digite /nome na conversa para usar.").textStyle(.small).foregroundStyle(Color.textMuted)
                SkillList(botId: bot.id)
            }
        }
    }

    // MARK: Atividade

    private var activity: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            let tasks = model.overviewWork(current, limit: 20).filter { !$0.id.hasPrefix("routine:") }
            PageGroup("Tarefas recentes", fill: fill) {
                if tasks.isEmpty {
                    Text("Nada ainda. O que você pedir a \(current.name) aparece aqui, com o estado de cada tarefa.")
                        .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)
                } else {
                    ForEach(tasks) { w in
                        PageRow(w.symbol, w.title, detail: w.detail, chip: w.state.chip) {
                            if let run = model.runs[w.id] { go { model.selectedConversationId = run.conversationId } }
                        }
                    }
                }
            }
            parts.queue
            parts.routines
            parts.usage
        }
    }

    // MARK: Mais

    private var computer: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            ComputerPanel(computer: model.computer(for: bot.id), botName: current.name, ownScreen: ComputerModel.hasScreen(bot.id), bot: current)
                .id(bot.id)
            if let note = model.computerNote(current) {
                Label(note, systemImage: "exclamationmark.triangle").textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
                AntigravityToolsButton()
            }
        }
    }

    private var access: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            parts.access
            if let conversationId { ConversationPlugins(conversationId: conversationId) }
        }
    }
}

/// Text that turns into a field when clicked, writing into the page's draft (the save bar saves it): Return or
/// clicking away keeps it, Esc puts back what was there before you clicked.
private struct DraftField: View {
    @Binding var text: String
    let placeholder: String
    let size: CGFloat
    let weight: Font.Weight
    let color: Color
    var limit = 60
    /// A name can't be left empty: it comes back.
    var required = false
    @State private var editing = false
    @State private var before = ""
    @State private var hover = false
    @FocusState private var focused: Bool

    var body: some View {
        if editing {
            TextField(placeholder, text: $text)
                .textFieldStyle(.plain).scaledFont(size: size, weight: weight).foregroundStyle(Color.text)
                .focused($focused)
                .onSubmit(finish)
                .onExitCommand { text = before; editing = false }
                .onChange(of: focused) { _, on in if !on { finish() } }
                .onChange(of: text) { _, t in if t.count > limit { text = String(t.prefix(limit)) } }
                .onAppear { focused = true }
        } else {
            Text(text.isEmpty ? placeholder : text).scaledFont(size: size, weight: weight)
                .foregroundStyle(text.isEmpty ? Color.textSubtle : color)
                .lineLimit(2)
                .background(RoundedRectangle(cornerRadius: Radius.xs).fill(hover ? Color.surface2.opacity(0.7) : .clear).padding(.horizontal, -Space.xs))
                .onHover { hover = $0 }
                .onTapGesture { before = text; editing = true }
                .help("Clique para mudar")
                .accessibilityAddTraits(.isButton)
                .accessibilityHint("Editar")
        }
    }

    private func finish() {
        guard editing else { return }
        if required && oneLine(text).isEmpty { text = before }
        editing = false
    }
}
