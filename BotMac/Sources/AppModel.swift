// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import SwiftUI
import os
import Observation
import CryptoKit
#if os(macOS)
import AppKit
#endif
import UniformTypeIdentifiers
import BotKitUI

/// App state: a snapshot kept current by the change stream. Screens read from here only.
@MainActor @Observable
final class AppModel {
    enum Connection: Equatable { case connecting, live, offline(String), signedOut }

    var connection: Connection = .connecting
    var health: Health?
    var bots: [String: Bot] = [:] { didSet { listStamp &+= 1; Localized.keepNames(bots.values.map(\.name)) } }
    var conversations: [String: Conversation] = [:] { didSet { listStamp &+= 1 } }
    var messages: [String: Message] = [:] { didSet { listStamp &+= 1 } }
    @ObservationIgnored private var logs: [String: ConversationLog] = [:]
    var questions: [String: Question] = [:] { didSet { listStamp &+= 1 } }
    var approvals: [String: Approval] = [:] { didSet { listStamp &+= 1 } }
    var runs: [String: Run] = [:] { didSet { listStamp &+= 1 } }
    /// The last 7 days of what the Bots spent (Usage.swift).
    var usageRows: [UsageRow] = []
    @ObservationIgnored var usageLoadedAt: Date?
    /// Uso: still on its way the first time, or why it couldn't come (the page shows it, with Tentar de novo).
    var usageLoading = false
    var usageFailure: String?
    var files: [String: FileRow] = [:]
    var memories: [String: Memory] = [:]
    var reactions: [String: Reaction] = [:]
    var routines: [String: Routine] = [:]
    var routineRuns: [String: RoutineRun] = [:]
    var connectors: [String: Connector] = [:]
    var skills: [String: Skill] = [:]
    var teamItems: [String: TeamItem] = [:]
    /// Groups with colleagues you own or joined (GroupPeople.swift), and who you are on this account.
    var groups: [String: GroupInfo] = [:] {
        didSet {
            listStamp &+= 1
            let others = Dictionary(uniqueKeysWithValues: groups.keys.map { id in (id, people(id).filter { $0.userId != me && !$0.name.isEmpty }.map(\.name)) })
            Self.groupOthers.withLock { $0 = others }
        }
    }
    /// A read for a group's new Bot is on its way (fetchUnknownGroupBots).
    @ObservationIgnored var fetchingGroupBots = false
    /// When each unknown group Bot was last asked for: one that can't be read isn't asked again for a while.
    @ObservationIgnored var groupBotsAskedAt: [String: Date] = [:]
    /// The 30 s checks in a row that still found a group locked or a Bot unknown (they back off).
    @ObservationIgnored var groupChecks = 0
    var me: String?
    /// An invite link opened: the confirmation asks before you join.
    var joinOffer: String?
    /// Living pages (PagesModel.swift): the latest ones, their text once a page is shown, and each one's versions.
    var pages: [String: Page] = [:]
    var pageVersions: [String: [PageVersionRow]] = [:]
    /// A page to open, from its link: the window (Mac) or the screen (iPhone) picks it up and clears it.
    var openPageId: String?
    /// Pages whose card or screen was asked for and that are gone (deleted, or never made).
    var pagesGone: Set<String> = []
    /// Your edit didn't save: the page moved on while you edited (the conflict notice is up).
    var pageConflicts: Set<String> = []
    /// That edit, kept for "Juntar".
    @ObservationIgnored var pendingPageEdits: [String: String] = [:]
    @ObservationIgnored var pagesLoading: Set<String> = []
    /// The conversation on screen. The Mac always shows one (the first, until you pick another);
    /// the iPhone shows one only while it's open (PhoneConversation sets and clears it).
    /// When you last had each conversation open: a Bot you woke by opening it stays awake a while after,
    /// even if you sent nothing (it fell asleep again at once; Alex, 22/10).
    @ObservationIgnored var lastSeen: [String: Date] = [:]
    var selectedConversationId: String? {
        didSet {
            // Only the two rows it touches are redone (selectionPatch), not the whole list.
            if let oldValue { selectionPatch.insert(oldValue) }
            if let selectedConversationId { selectionPatch.insert(selectedConversationId) }
            // Opened (or just left): it was woken now, so its doze counts from here, not from its last message.
            if let oldValue { lastSeen[oldValue] = .now }
            if let selectedConversationId { lastSeen[selectedConversationId] = .now }
            if oldValue != selectedConversationId {
                // The profile stays open from Bot to Bot, like Grok Bot's (a topic panel closes); on its
                // Computador tab the Bot you arrive at wakes by itself (Alex, 20/10).
                if openThreadMessageId != nil { showPanel = false }
                openThreadMessageId = nil
                autoWakeBot = showPanel && profileTab == "computer" ? selectedConversationId.flatMap(soloBot(of:)) : nil
                if let left = oldValue.flatMap(soloBot(of:)) { restLater(left) }
                if let id = selectedConversationId { Task { await self.loadHistory(id) } }
            }
            if Self.autoSelect, let id = selectedConversationId { UserDefaults.standard.set(id, forKey: "lastConversation") }
        }
    }
    /// Where to land when the app opens: the chat you had open last time, else the top of the list.
    private var landing: String? {
        if let last = UserDefaults.standard.string(forKey: "lastConversation"), conversations[last] != nil { return last }
        return sidebar.first?.conversation.id
    }
    /// The chat a Bots' thread was opened from (the Mac's "back" in that thread).
    var threadOpenedFrom: String?
    /// Opens the read-only thread between two Bots, remembering where you were.
    func openThread(_ id: String) {
        threadOpenedFrom = selectedConversationId
        selectedConversationId = id
    }
    #if os(macOS)
    static let autoSelect = true
    #else
    static let autoSelect = false
    #endif
    /// The profile on the right: closed when a chat opens; the Bot's name at the top opens it.
    var showPanel = false
    /// The Bot profile's tab ("info", "files", "computer"), kept when you go to another Bot.
    var profileTab = "info"
    /// The Bot to wake on arrival: you came to it with the profile on Computador.
    var autoWakeBot: String?
    @ObservationIgnored private var restTasks: [String: Task<Void, Never>] = [:]
    /// A new Bot on its first turn (its introduction): the list draws it being born (BotBirth).
    func isArriving(_ botId: String) -> Bool {
        runs.values.contains { $0.botId == botId && $0.intro == true && ($0.status == "queued" || $0.status == "running") }
    }
    /// The one Bot of a direct chat (none for a group).
    func soloBot(of conversationId: String) -> String? {
        guard let c = conversations[conversationId], c.kind != "group", c.botIds.count == 1 else { return nil }
        return c.botIds.first
    }
    /// You left this Bot's chat: 30 s later, if you haven't come back and it isn't working, it goes back
    /// to sleep and its screen is freed. Not when a task ends: only after you've been elsewhere (Alex, 20/10).
    func restLater(_ botId: String) {
        restTasks[botId]?.cancel()
        restTasks[botId] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(30))
            guard let self, !Task.isCancelled else { return }
            restTasks[botId] = nil
            if selectedConversationId.flatMap(soloBot(of:)) == botId { return }
            if runs.values.contains(where: { $0.botId == botId && ($0.status == "running" || $0.status == "waiting_user") }) { return }
            // botd ignores it for a Bot without a screen (and the iPhone has no ComputerModel to ask).
            guard let supa = store as? SupabaseStore else { return }
            await supa.sayRestScreen(botId: botId)
        }
    }
    var showNewGroup = false
    /// Novo canal: the same sheet as Nova equipe, worded as a channel, with a topic (12/11).
    var newGroupChannel = false
    /// "Liderar uma equipe…": the new group window opens as a team with this Bot as its leader.
    var newGroupLeader: String?
    /// "Nova mesa" in a folder: the new group window shows only that folder's Bots.
    var newGroupFolder: String?
    var showNewFolder = false
    var showBrainForMany = false
    /// "Novo Bot nesta pasta": the Bot made by hand goes into it.
    var newBotFolder: String?
    var newFolderWith: String?
    /// Nova pasta… from a team's menu: that team starts picked.
    var newFolderTeam: String?
    /// "Novo Bot" by hand (name, job, brain), without the Bot's introduction chat.
    var showNewBot = false
    var showSearch = false
    /// "Para:" at the top of the conversation area (the sidebar's +).
    var showNewChat = false
    var showConnectors = false
    /// A connector card's "Conectar": Conectar apps opens on that app.
    var connectorToAdd: String?
    /// Ajustes, over the app's window (⌘, or your avatar in the sidebar).
    var showSettings = false
    /// The update dialog (opened from the blue button beside "Conectar aplicativos").
    var showUpdate = false
    /// "Sobre o Bots", in the app's own style.
    var showAbout = false
    /// ⌘/: the keyboard shortcuts (ShortcutsDialog).
    #if DEBUG
    var showShortcuts = UserDefaults.standard.bool(forKey: "previewShortcuts")   // `-previewShortcuts YES` (screenshots)
    #else
    var showShortcuts = false
    #endif
    /// "Importar Bot de um modelo" (a marketplace link or a .bots file).
    var showImport = false
    /// The sidebar's width (dragged by its edge; at SideWidths.rail it shows only avatars).
    var sidebarWidth: CGFloat = SideWidths.sidebar { didSet { SideWidths.sidebar = sidebarWidth } }
    var sidebarIsRail: Bool { sidebarWidth <= SideWidths.rail }
    /// The details panel's width (dragged by its left edge).
    var panelWidth: CGFloat = SideWidths.panel { didSet { SideWidths.panel = panelWidth } }
    /// "Bots no iPhone": the QR code to install the app on an iPhone.
    var showPhoneQR = false
    /// Bots no iPhone opens on Parear (Ajustes › Conta › Parear o iPhone).
    var phoneQRPair = false
    /// "Sugerir uma ideia" (menu Suporte no Mac).
    var showSuggestIdea = false
    /// "Enviar feedback" (menu Suporte no Mac), with the agent's log if you want.
    var showFeedback = false
    /// A notice from the admin panel not seen on this device yet.
    var announcement: Announcement?
    /// Ajustes opens on this page (from the account menu's "Uso").
    var settingsPage: String?
    /// "Preparar este Mac": the checklist (opens by itself the first time something's missing).
    var showSetup = false
    /// A call in progress (its conversation), shown over the window / full screen.
    var call: CallSession?
    #if os(macOS)
    /// The app's own right-click menu (AppMenu.swift): what's under the pointer, and the open card.
    var menuTarget: MenuTarget?
    /// The menu of an area's empty space (the conversation list's): used when nothing under the pointer has one.
    var menuFallback: MenuTarget?
    var appMenu: AppMenuState?
    var appMenuHovered = false
    #endif
    func startCall(_ conversationId: String) {
        guard call == nil else { return }
        let session = CallSession(model: self, conversationId: conversationId)
        call = session
        session.start()
    }
    func endCall() {
        call?.end()
        call = nil
    }
    /// Commands on your Mac: always ask, auto-review, or off (user_settings.local_execution).
    var localExecution = "always_ask"
    func loadLocalExecution() {
        #if DEBUG
        if DemoData.on { return }   // the made-up account's settings stay as connect() set them
        #endif
        Task {
            if let m = try? await store.localExecution() { localExecution = m }
            if let p = try? await store.botsPaused() { botsPaused = p }
            if let c = try? await store.cloudStandby() { cloudStandby = c }
            if let d = try? await store.directMode() { directMode = d }
            if let c = try? await store.shareCity() { shareCity = c }
            if let id = try? await store.primaryBotId() { primaryBotId = id }
            if let r = try? await store.reviewRules() { reviewRules = r }
            else { lastError = "Não deu para ler suas regras de comandos agora; até ler, mudanças nelas ficam em espera."; rulesUnread = true; return }
            rulesUnread = false
        }
    }
    /// The rules weren't read yet (or couldn't be): changing them now would write over the ones saved
    /// with only what this screen has (empty, or another account's). True until the first good read.
    var rulesUnread = true
    var reviewRules = ReviewRules() { didSet { Notifier.muted = Set(reviewRules.muted ?? []) } }
    /// The main Bot (the star): chosen, else the oldest. It can be replaced, not deleted.
    var primaryBotId: String? { didSet { listStamp &+= 1 } }
    var primaryBot: Bot? {
        primaryBotId.flatMap { bots[$0] } ?? myBots.sorted { $0.createdAt < $1.createdAt }.first
    }
    func setPrimary(_ botId: String) {
        let before = primaryBotId
        primaryBotId = botId
        perform(undo: { self.primaryBotId = before }) { try await self.store.setPrimaryBot(id: botId) }
    }
    /// "Pausar todos os Bots": nothing new starts until you turn it back on (user_settings.bots_paused).
    var botsPaused = false
    /// Bots na nuvem: with the Mac off, a standby copy in the cloud answers (user_settings.cloud_standby).
    var cloudStandby = false
    /// Modo direto: the Bots don't tell each step; only the result and errors (Pessoa2 and Pessoa1, 23/10).
    var directMode = false
    /// "Informar minha cidade": botd sends this Mac's approximate city to the admin's live map (on unless turned off).
    var shareCity = true
    /// The card just refused, whose "Por quê? (opcional)" shows for a few seconds (Iago, tela 1).
    var reasonFor: String?
    /// Text a widget put in a conversation's composer (bots.reply), taken by that conversation's view.
    var composerFill: [String: String] = [:]
    /// The thread open beside the conversation (the parent message's id).
    var openThreadMessageId: String?
    /// The Mac's "Editar" on your last message (the conversation shows the sheet).
    var editingMessageId: String?
    /// A bots-app:// link that arrived before the conversations did.
    var pendingLink: URL?
    /// "Falar com o Bot" (Action Button, Control Center, Siri): the chat it's open on, listening; nil when not.
    var quickVoice: String?
    /// Bumped when the Action Button is pressed again while listening: the iPhone sends what was said.
    var quickVoiceSend = 0
    /// The message being read aloud (Ler em voz alta), if any.
    var speakingMessageId: String?
    /// A Bot's notices on or off (its profile), for every device: kept with the account's rules, so the
    /// Mac's push and Bark skip it too.
    func notifies(_ botId: String) -> Bool { !(reviewRules.muted ?? []).contains(botId) }
    func setNotifies(_ botId: String, _ on: Bool) {
        var r = reviewRules
        var muted = Set(r.muted ?? [])
        if on { muted.remove(botId) } else { muted.insert(botId) }
        r.muted = muted.sorted()
        setReviewRules(r)
    }
    /// Ajustes › Aprovações (Iago, tela 3): both on unless you turned them off.
    var directOrders: Bool { reviewRules.directOrders ?? true }
    var askOwn: Bool { reviewRules.askOwn ?? true }
    func setDirectOrders(_ on: Bool) { var r = reviewRules; r.directOrders = on ? nil : false; setReviewRules(r) }
    func setAskOwn(_ on: Bool) { var r = reviewRules; r.askOwn = on ? nil : false; setReviewRules(r) }
    /// Ofertas do dia: off unless you turned them on (they use the AI every day).
    var proactive: Bool { reviewRules.proactive == true }
    func setProactive(_ on: Bool) { var r = reviewRules; r.proactive = on ? true : nil; setReviewRules(r) }
    static let proactiveDetail = "Às 9h, o Bot principal olha e-mail, agenda e conversas e oferece até 3 coisas que pode fazer. Usa IA todo dia."
    /// What asks for ok whatever the switches say (botd keeps the same lines).
    static let alwaysAsk = ["Dinheiro, senha ou código numa mensagem", "Pagamentos e compras", "Apagar arquivos, mensagens ou posts"]
    static let directOrdersDetail = "Mensagem, e-mail e post para quem você disse, com Desfazer por 10 s."
    static let askOwnDetail = "Rotinas, respostas que ninguém pediu, qualquer coisa fora do que você disse."

    /// Adds or removes a rule; blank and repeated ones are ignored.
    func setReviewRules(_ rules: ReviewRules) {
        guard !rulesUnread else { lastError = "Suas regras ainda não foram lidas; tente de novo em instantes."; loadLocalExecution(); return }
        func clean(_ l: [String]) -> [String] {
            var seen = Set<String>()
            return l.map { $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "  ", with: " ") }
                .filter { !$0.isEmpty && seen.insert($0).inserted }.map { String($0.prefix(120)) }
        }
        let words = rules.policy?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let next = ReviewRules(allow: clean(rules.allow), ask: clean(rules.ask), policy: words.isEmpty ? nil : String(words.prefix(2000)), perBot: rules.perBot, folders: rules.folders,
                               muted: rules.muted?.isEmpty == true ? nil : rules.muted, directOrders: rules.directOrders, askOwn: rules.askOwn, proactive: rules.proactive)
        let before = reviewRules
        reviewRules = next
        perform(undo: { if self.reviewRules == next { self.reviewRules = before } }) { try await self.store.setReviewRules(next) }
    }
    /// Draft cards: Mail opens with the e-mail ready (you press send there), or the text is copied.
    func sendDraft(_ m: Message, body: String) {
        let to = m.payload["to"]?.string ?? "", subject = m.payload["subject"]?.string ?? ""
        var c = URLComponents(); c.scheme = "mailto"; c.path = to
        c.queryItems = [URLQueryItem(name: "subject", value: subject), URLQueryItem(name: "body", value: body)]
        if let url = c.url { Platform.open(url) }
        decideDraft(m, "sent", body: body)
    }
    func copyDraft(_ m: Message, body: String) {
        Platform.copy(body)
        // A draft that goes to a Discord or Slack channel: open it there, ready to paste (⌘V, Enter).
        if let link = m.payload["open"]?.string, let url = Self.appLink(link) { Platform.open(url) }
        decideDraft(m, "copied", body: body)
    }
    /// The app a draft's link opens ("Discord"), for the card's button.
    static func draftOpens(_ m: Message) -> String? {
        guard let host = m.payload["open"]?.string.flatMap({ URL(string: $0)?.host() })?.lowercased() else { return nil }
        if host.contains("discord") { return "Discord" }
        if host.contains("slack") { return "Slack" }
        if host.contains("whatsapp") || host == "wa.me" { return "WhatsApp" }
        if host.contains("teams.microsoft") { return "Teams" }
        return "navegador"
    }
    /// The app's own link when there is one (discord:// opens the Discord app on the channel), else the web link.
    static func appLink(_ link: String) -> URL? {
        guard let url = URL(string: link), url.scheme == "https" else { return nil }
        #if os(macOS)
        if let host = url.host(), host.hasSuffix("discord.com"), NSWorkspace.shared.urlForApplication(toOpen: URL(string: "discord://")!) != nil {
            return URL(string: "discord://-" + url.path())
        }
        #endif
        return url
    }
    func decideDraft(_ m: Message, _ status: String, body: String? = nil) {
        let before = messages[m.id]
        messages[m.id]?.payload["draft_status"] = .string(status)
        if let body { messages[m.id]?.body = body }
        if let updated = messages[m.id] { reindex([updated]) }
        let payload = m.payload, text = body ?? m.body
        // Not saved: the card goes back to its buttons (it used to stay on "Enviando…" for good).
        perform(undo: {
            guard let before, self.messages[m.id]?.payload["draft_status"] == .string(status) else { return }
            self.messages[m.id] = before; self.reindex([before])
        }) { try await self.store.updateDraft(messageId: m.id, status: status, body: text, payload: payload) }
    }

    /// "Permitir tudo" asked from anywhere (a list, a menu, the search palette): one question at the
    /// app's root first, on the Mac as on the iPhone. A menu that already shows it goes back if you say no.
    var confirmAllowAll = false
    func requestLocalExecution(_ mode: String) {
        if mode == "allow_all", localExecution != "allow_all" { confirmAllowAll = true } else { setLocalExecution(mode) }
    }
    func setLocalExecution(_ mode: String) {
        let before = localExecution
        localExecution = mode
        perform(undo: { if self.localExecution == mode { self.localExecution = before } }) { try await self.store.setLocalExecution(mode) }
    }
    static let localExecutionModes: [(id: String, label: String)] = [("always_ask", "Sempre perguntar"), ("auto_review", "Decidir por mim"), ("allow_all", "Permitir tudo"), ("off", "Desligado")]
    /// One line on what each mode does, shown under the choice.
    static func localExecutionDetail(_ mode: String) -> String {
        switch mode {
        case "auto_review": "O que só lê roda sozinho; o que cria, muda, apaga ou envia pede sua aprovação."
        case "allow_all": "Tudo roda sem perguntar. Só o perigoso de verdade (apagar o disco, sudo) fica bloqueado."
        case "off": "Os Bots não rodam nada no seu Mac; trabalham só no computador deles."
        default: "Cada comando no seu Mac pede sua aprovação num card."
        }
    }

    /// Light, dark or follow the system (remembered on this Mac).
    enum Appearance: String, CaseIterable {
        case system, light, dark
        var label: String { switch self { case .system: "sistema"; case .light: "claro"; case .dark: "escuro" } }
        var symbol: String { switch self { case .system: "circle.lefthalf.filled"; case .light: "sun.max"; case .dark: "moon" } }
        var scheme: ColorScheme? { switch self { case .system: nil; case .light: .light; case .dark: .dark } }
    }
    var appearance: Appearance = Appearance(rawValue: UserDefaults.standard.string(forKey: "appearance") ?? "") ?? .system {
        didSet { UserDefaults.standard.set(appearance.rawValue, forKey: "appearance") }
    }
    /// The colour theme and the font (Ajustes › Aparência): the views redraw when they change.
    var theme: BotTheme = BotTheme.current {
        didSet {
            BotTheme.current = theme; UserDefaults.standard.set(theme.rawValue, forKey: "theme")
            #if os(iOS)
            BotTheme.applyToWindows()   // in place, the screen you're on stays
            #else
            settingsPage = "Aparência"; themeStamp &+= 1   // the window redraws; Ajustes opens again on Aparência
            #endif
        }
    }
    /// Bumped when the theme changes on the Mac: the window's views are made again with its colours.
    var themeStamp = 0
    var font: BotFont = BotFont.current {
        didSet { BotFont.current = font; UserDefaults.standard.set(font.rawValue, forKey: "font") }
    }
    /// The conversation in lines (the default) or in bubbles (Ajustes › Aparência › Conversa), on the Mac and the iPhone.
    var conversationLook: ConversationLook = ConversationLook.current {
        didSet { ConversationLook.current = conversationLook; UserDefaults.standard.set(conversationLook.rawValue, forKey: "conversationLook") }
    }
    /// "Destaque": the Bot's colour inside its conversation (the default), or always the app's blue.
    var accentFromBot: Bool = UserDefaults.standard.object(forKey: "accentFromBot") as? Bool ?? true {
        didSet { UserDefaults.standard.set(accentFromBot, forKey: "accentFromBot") }
    }
    /// The accent inside a conversation: its Bot's colour, or blue for groups and with "Azul".
    func accent(for conversationId: String?) -> AccentColors {
        guard accentFromBot, let id = conversationId, let conv = conversations[id], conv.kind == "direct",
              let bot = conv.botIds.first.flatMap({ bots[$0] }) else { return .standard }
        return .bot(bot.avatarSeed)
    }
    #if os(macOS)
    let computer = ComputerModel()
    /// The computer seen from one screen (one per Bot working on it; 1 is `computer`).
    private var screens: [Int: ComputerModel] = [:]
    func computer(screen: Int) -> ComputerModel {
        if screen <= 1 { return computer }
        if let c = screens[screen] { return c }
        let c = ComputerModel(screen: screen); screens[screen] = c; return c
    }
    /// A Bot's own screen of the computer (its number for good, on or off). Reading `screenSlots` makes
    /// the views that ask follow screens.json: its first screen, or one switching on or off, shows at once.
    func computer(for botId: String) -> ComputerModel {
        watchScreens()
        _ = screenSlots
        return computer(screen: ComputerModel.screen(of: botId))
    }
    /// screens.json as last read (botd writes it); changes only when the file does.
    private(set) var screenSlots = Data()
    @ObservationIgnored private var screenWatch: Task<Void, Never>?
    /// Re-reads screens.json every 3 s (a small local file), once anything shows a Bot's screen.
    private func watchScreens() {
        guard screenWatch == nil else { return }
        screenWatch = Task { [weak self] in
            let file = ComputerModel.dataDir.appending(path: "screens.json")
            while !Task.isCancelled {
                let now = (try? Data(contentsOf: file)) ?? Data()
                if let self, now != self.screenSlots { self.screenSlots = now }
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }
    let recorder = TaskRecorder()
    #endif
    /// What went wrong, shown to you; each one also goes to the app's own diary (AppLog).
    var lastError: String? { didSet { if let lastError, lastError != oldValue { AppLog.note("erro", lastError) } } }

    let store: DataStore
    private var streamTask: Task<Void, Never>?
    #if os(macOS)
    /// This Mac's database on its way (LocalServer.swift): starting, bringing the data home, a backup to restore…
    /// While it isn't .none, the window shows that instead of the app.
    var localStage: LocalStage = .none
    /// "Restaurar de um backup" asked at this moment (its answer must be newer).
    @ObservationIgnored var restoreAskedAt: Date?
    /// "Começar do zero" chosen over a backup that was found.
    @ObservationIgnored var skipBackupOffer = false
    @ObservationIgnored var postponeMigration = false
    #else
    /// Signed in, but this iPhone isn't paired with a computer yet (or that computer doesn't know the account):
    /// the pairing screen is the way in (PhonePairMac.swift).
    var needsComputer = false
    #endif

    #if os(macOS)
    /// The account at the central point and the data in this Mac's database (SupabaseStore.fromConfig).
    init(store: DataStore = SupabaseStore.fromConfig() ?? LocalBotdStore()) { self.store = store; Self.registerAdvancedDefault() }
    #else
    /// The account at the central point and the data on the paired Mac (SupabaseStore.fromConfig).
    init(store: DataStore = SupabaseStore.fromConfig() ?? SupabaseStore.unconfigured()) { self.store = store; Self.registerAdvancedDefault() }
    #endif

    /// Modo avançado (Ajustes › Geral, on this device). Off, Ajustes shows only Geral, Bots, Memórias and
    /// Atualizações (Alex, 21/10), and usage, extra accounts, the reserve brain and routines as JSON
    /// step aside. Nothing is deleted either way.
    static let advancedKey = "advancedMode"
    /// Off on a new install; on for whoever already used the app (they had all of this), so nothing
    /// disappears by surprise. Decided once, on this version's first launch.
    private static func registerAdvancedDefault() {
        guard UserDefaults.standard.object(forKey: advancedKey) == nil else { return }
        // "whatsNewSeen" is WhatsNew.seenKey (written once the app has been opened before).
        UserDefaults.standard.set(UserDefaults.standard.string(forKey: "whatsNewSeen") != nil, forKey: advancedKey)
    }
    static var advanced: Bool { UserDefaults.standard.bool(forKey: advancedKey) }

    var account: AccountStore? { store as? AccountStore }

    /// The newest notice from the admin panel that this device hasn't shown yet.
    func checkAnnouncements() async {
        guard let account else { return }
        let seen = Set(UserDefaults.standard.stringArray(forKey: "seenAnnouncements") ?? [])
        if let next = await account.announcements().first(where: { !seen.contains($0.id) }) { announcement = next }
    }
    /// Shown once: closing it (or opening its link) marks it seen on this device.
    func dismissAnnouncement() {
        guard let a = announcement else { return }
        let seen = (UserDefaults.standard.stringArray(forKey: "seenAnnouncements") ?? []) + [a.id]
        UserDefaults.standard.set(Array(seen.suffix(50)), forKey: "seenAnnouncements")
        announcement = nil
    }

    // MARK: connection

    /// `quiet`: coming back to the app with everything already on screen, it reconnects without
    /// the "Conectando…" notice (it only shows if the connection really fails).
    func connect(quiet: Bool = false) {
        #if DEBUG
        if DemoData.on {
            apply(DemoData.snapshot()); health = DemoData.health; primaryBotId = "pixel"; connection = .live
            // `-previewIdle YES`: nobody working or waiting (the island at rest, for screenshots).
            if UserDefaults.standard.bool(forKey: "previewIdle") { runs = [:]; questions = [:]; approvals = [:] }
            // `-previewCloud YES`: as with Bots na nuvem on (the iPhone's Cérebro page, "na nuvem").
            cloudStandby = UserDefaults.standard.bool(forKey: "previewCloud")
            pages[DemoData.demoPageId] = DemoData.demoPage
            // Approvals made "always" on cards (Ajustes › Computador), for screenshots of that list.
            reviewRules.perBot = [
                "tom": ["exact:cd \"/Users/demo/Documents/Vibe code/Bots\" && for f in .env.local botd/.env*; do [ -f \"$f\" ] && echo $f; done",
                        "exact:cd \"/Users/demo/Documents/Vibe code/Bots\"; cat site/CNAME 2>/dev/null; grep -hoE \"https://[a-z.-]+\" site/index.html",
                        "exact:cd \"/Users/demo/Documents/Vibe code/Bots\"; echo \"--voz previa\"; grep -rlE \"previewVoice|ouvir a voz\" BotMac",
                        "git status", "tool:mcp__c_notion__notion_create_page"],
                "kirk": ["exact:cd \"/Users/demo/Documents/Vibe code/Bots\"; sed -n 95,160p BotKitUI/Sources/BotKitUI/Chat.swift"],
                "gone-bot": ["exact:cd \"/Users/demo/Documents/Vibe code/Bots/.claude/worktrees/paginas/botd\" && grep -n \"FIELDS\" src/store.ts"],
            ]
            // `-previewPage p-demo`: that page opens at launch (its window on the Mac), for screenshots.
            if let p = UserDefaults.standard.string(forKey: "previewPage") { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.openPageId = p } }
            // `-engineUpdating cli:claude` / `-engineDone cli:grok`: an update card mid-way or just done (screenshots).
            if let id = UserDefaults.standard.string(forKey: "engineUpdating") {
                updatingEngines.insert(id); engineUpdateStarted[id] = .now
                let pct = UserDefaults.standard.integer(forKey: "engineProgress")   // `-engineProgress 42`
                if pct > 0 { engineProgress[id] = pct }
            }
            if let id = UserDefaults.standard.string(forKey: "engineDone"), let e = engines.first(where: { $0.id == id }) { engineDone.append(e) }
            return
        }
        #endif
        streamTask?.cancel()
        #if os(iOS)
        // The list from last time, at once (SnapshotCache); the server's replaces it as soon as it comes.
        if bots.isEmpty, let cached = SnapshotCache.load() { apply(cached) }
        #endif
        if !(quiet && connection == .live && !bots.isEmpty) { connection = .connecting }
        streamTask = Task { [weak self] in
            var delay: UInt64 = 1, cutShort = 0
            while !Task.isCancelled {
                guard let self else { return }
                if let account, await !account.isSignedIn() { SnapshotCache.clear(); connection = .signedOut; return }
                do {
                    // The data lives on the person's computer (local by default, Alex 14/11): this Mac's database
                    // (LocalServer.swift: started, brought home or restored first), or the paired one on the iPhone.
                    if let d = DirectServer.current {
                        #if os(macOS)
                        if d.local { try await LocalServer.startIndependent() }
                        #endif
                    } else if let supa = store as? SupabaseStore, !(try await openComputer(supa)) { return }
                    // The key first: everything loaded after this is read with it (or waits for it).
                    try await loadEncryption()
                    if encryption == .needsKey { connection = .live; return }
                    let stream = store.changes()                  // subscribe first, then load: no gap
                    // Asked together (they went one after the other): the app opens as soon as both are here.
                    let started = Date()
                    async let healthQ = store.health()
                    async let snapQ = store.snapshot()
                    health = try await healthQ
                    let snap = try await snapQ
                    apply(snap); loadLocalExecution()
                    #if os(iOS)
                    SnapshotCache.save(snap)
                    #endif
                    Task { await self.loadPages() }
                    AppLog.note("abertura", "Aberto em \(Int(Date().timeIntervalSince(started) * 1000)) ms")
                    Task { await self.backfill() }
                    if let account, profile == nil { profile = try? await account.profile() }
                    #if os(macOS)
                    await encryptByDefault()
                    #endif
                    await refreshAccess()
                    connection = .live
                    // Hang-up notes that couldn't go when a call ended (app closed, no network) go now.
                    CallEnds.retry(store: store)
                    delay = 1; cutShort = 0
                    let poll = Task { [weak self] in
                        var ticks = 0
                        while !Task.isCancelled {
                            try? await Task.sleep(nanoseconds: 30_000_000_000)
                            ticks += 1
                            if let h = try? await self?.store.health() { self?.health = h }
                            if let self, self.hasLockedGroup || self.hasUnknownGroupBot {
                                // Every 30 s for the first two minutes (a key usually comes soon), then every
                                // 10: each look reads those chats again, and a group that stayed locked for
                                // days was most of the database's traffic (Supabase over quota, 23/10).
                                self.groupChecks += 1
                                if self.groupChecks <= 4 || self.groupChecks % 20 == 0 {
                                    if self.hasLockedGroup { await self.reloadGroups() }
                                    if self.hasUnknownGroupBot { await self.fetchUnknownGroupBots() }
                                }
                            } else { self?.groupChecks = 0 }
                            #if os(macOS)
                            await self?.healAgent()
                            // A version of each Bot that changed (Versões salvas…).
                            if let self { BotBackups.save(self) }
                            #endif
                            // The access list lives at the central point: every 5 minutes (each look may renew the
                            // admin's token there, a write in its free plan).
                            if self?.isAccessAdmin == true, ticks % 10 == 0 { await self?.refreshAccess() }
                        }
                    }
                    // This device's version for the admin panel, and a notice from it not seen here yet.
                    Task { [weak self] in
                        await self?.account?.reportInstall()
                        await self?.checkAnnouncements()
                        // Crashes and hangs from earlier runs (MetricKit), sent if "Enviar relatórios de travamento" is on.
                        #if canImport(MetricKit)
                        CrashCatcher.shared.start()
                        #endif
                        if let account = self?.account { await CrashReports.flush { try await account.sendCrashReport($0) } }
                    }
                    // Notices only where you are (like Grok's): say every 30 s when this device is in use,
                    // and hear when the other one is.
                    let presence = Task { [weak self] in
                        guard let supa = self?.store as? SupabaseStore else { return }
                        let listening = Task {
                            for await device in supa.inUseElsewhere() where device != AppModel.thisDevice {
                                if device == "ios" { await MainActor.run { Notifier.shared.phoneInUseAt = .now } }
                            }
                        }
                        defer { listening.cancel() }
                        while !Task.isCancelled {
                            if AppModel.deviceInUse { await supa.sayInUse(device: AppModel.thisDevice) }
                            try? await Task.sleep(nanoseconds: 30_000_000_000)
                        }
                    }
                    defer { poll.cancel(); presence.cancel() }
                    for try await change in stream { apply(change) }
                } catch where error is CancellationError || (error as? URLError)?.code == .cancelled {
                    // A request cut short (the app woken by a link, say): try again, without saying "offline",
                    // soon the first times and then spaced out (one that keeps failing this way looped every 0.3 s).
                    cutShort += 1
                    try? await Task.sleep(nanoseconds: cutShort <= 3 ? 300_000_000 : delay * 1_000_000_000)
                    if cutShort > 3 { delay = min(delay * 2, 30) }
                    continue
                } catch {
                    var why = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                    #if os(iOS)
                    // The paired computer off or offline: said plainly, over what this iPhone kept (SnapshotCache).
                    if ComputerAway.matches(error) { why = ComputerAway.message }
                    #endif
                    connection = .offline(why)
                    AppLog.note("conexão", "Sem conexão: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)")
                }
                // Spaced out with a little chance in it, so every device doesn't come back at the same second.
                try? await Task.sleep(nanoseconds: delay * 1_000_000_000 + UInt64.random(in: 0...500_000_000))
                delay = min(delay * 2, 30)
            }
        }
    }

    #if os(macOS)
    /// The agent's own repair, every 30 s while it's off, spaced out more each time it doesn't come
    /// back (30 s, 1, 2, 4… up to 30 min). A new sign-in only after botd tried the last one (its log
    /// moved), at most 3 in a row: each one makes a token and restarts the agent, and doing it every
    /// 30 s kept killing an agent that was still starting.
    @ObservationIgnored private var healTries = 0
    @ObservationIgnored private var nextHeal = Date.distantPast
    func healAgent() async {
        guard health?.model == "offline" else { healTries = 0; nextHeal = .distantPast; return }
        guard Date() >= nextHeal else { return }
        healTries += 1
        nextHeal = Date().addingTimeInterval(min(30 * pow(2, Double(healTries - 1)), 1800))
        await Task.detached { MacSetup.ensureAgentLoaded() }.value
        // botd signs in on this Mac's database with this Mac's key (LocalServer): no sign-in to hand it any more.
        // One that keeps quitting is said once, with what its log says.
        if healTries == 4 { lastError = MacSetup.agentFailure }
    }
    #endif

    #if os(iOS)
    /// Keeps the share extension's list of Bots and groups current, and the share sheet's row of Bots
    /// (ShareSuggestions): the first ones seeded once a day, the deleted ones taken out.
    func publishShareTargets() {
        let items = sidebar
        let targets = items.prefix(40).map(shareTarget)
        SharedGroup.saveTargets(targets)
        // Only from a full list: while connecting (or signed out) it's empty, and that would forget them all.
        guard connection == .live, !items.isEmpty else { return }
        ShareSuggestions.keepOnly(Set(items.map(\.id)))
        ShareSuggestions.seed(Array(targets))
    }

    private func shareTarget(_ item: SidebarItem) -> SharedGroup.Target {
        SharedGroup.Target(conversationId: item.conversation.id,
                           title: item.isGroup ? Self.groupTitle(item.conversation, item.members) : item.bot.name,
                           seed: item.bot.avatarSeed, photo: item.isGroup ? nil : item.bot.avatarUrl, isGroup: item.isGroup)
    }

    /// You opened or wrote in this chat: the share sheet learns it (its Bot moves up the row there).
    func donateShareSuggestion(_ conversationId: String) {
        guard let item = sidebar.first(where: { $0.id == conversationId }) else { return }
        ShareSuggestions.donate(shareTarget(item))
    }
    #endif

    func apply(_ s: Snapshot) {
        // By id, the last one winning: a row repeated in a snapshot (two sources merged) used to crash the app.
        func byId<T: Identifiable>(_ rows: [T]) -> [String: T] where T.ID == String { Dictionary(rows.map { ($0.id, $0) }) { _, new in new } }
        bots = byId(s.bots)
        conversations = byId(s.conversations)
        // A reconnect (the iPhone back from the background) brings only the newest 250: it used to drop
        // the rest, so quiet teams went back to "Equipe criada", an open team lost its history and
        // reloaded, and a chat already read to its start never came back (Pessoa1, 21/10). What was
        // loaded stays (unless its chat is gone); the snapshot's rows win.
        let kept = messages.values.filter { conversations[$0.conversationId] != nil }
        messages = byId(kept + s.messages)
        let grouped = Dictionary(grouping: messages.values, by: \.conversationId)
        for (id, l) in logs { l.messages = (grouped[id] ?? []).sorted { $0.createdAt < $1.createdAt } }
        questions = byId(s.questions)
        approvals = byId(s.approvals)
        runs = byId(s.runs)
        files = byId(s.files)
        memories = byId(s.memories ?? [])
        reactions = byId(s.reactions ?? [])
        routines = byId(s.routines ?? [])
        routineRuns = byId(s.routineRuns ?? [])
        connectors = byId(s.connectors ?? [])
        skills = byId(s.skills ?? [])
        teamItems = byId(s.teamItems ?? [])
        groups = byId(s.groups ?? [])
        me = s.me ?? me
        installMissingSkills()
        if let link = pendingLink { pendingLink = nil; handle(link) }
        Notifier.shared.markSeen(messages.keys)
        Task { await fillCards(for: Array(messages.values)) }
        if selectedConversationId.flatMap({ conversations[$0] }) == nil { selectedConversationId = Self.autoSelect ? landing : nil }
    }

    private func apply(_ c: Change) {
        func put<T: Decodable & Identifiable>(_ type: T.Type, _ dict: inout [String: T]) where T.ID == String {
            if c.op == "delete" {
                if let id = (try? JSONDecoder.botd.decode([String: JSONValue].self, from: c.row))?["id"]?.string { dict[id] = nil }
            } else if let row = try? JSONDecoder.botd.decode(T.self, from: c.row) { dict[row.id] = row }
        }
        switch c.table {
        case "bots": put(Bot.self, &bots)
        case "conversations": put(Conversation.self, &conversations)
        case "messages":
            let gone = c.op == "delete" ? (try? JSONDecoder.botd.decode([String: JSONValue].self, from: c.row))?["id"]?.string.flatMap { messages[$0] } : nil
            put(Message.self, &messages)
            if let gone { reindex([], removed: [gone]) }
            if c.op != "delete", let row = try? JSONDecoder.botd.decode(Message.self, from: c.row) {
                reindex([row])
                // Its chat rises to the top of the list at once, like WhatsApp (Alex, 29/10), without waiting for the
                // conversation's own row from the server (the new server's update came late or not at all).
                if var conv = conversations[row.conversationId], (conv.lastMessageAt ?? .distantPast) < row.createdAt {
                    conv.lastMessageAt = row.createdAt
                    withAnimation(Motion.spring) { conversations[row.conversationId] = conv }
                }
                // An approval only once linked to its card and still waiting on you (not one the auto-review let through).
                if row.kind != "approval" || approval(for: row)?.status == "pending" { Notifier.shared.consider(row, bot: row.authorBotId.flatMap { bots[$0] }, selectedConversation: selectedConversationId, toBot: answering(row), quick: quickActions(for: row)) }
            }
        case "questions": put(Question.self, &questions)
        case "approvals": put(Approval.self, &approvals)
        case "runs": put(Run.self, &runs)
        case "files": put(FileRow.self, &files)
        case "memories": put(Memory.self, &memories)
        case "reactions": put(Reaction.self, &reactions)
        case "routines": put(Routine.self, &routines)
        case "routine_runs": put(RoutineRun.self, &routineRuns)
        case "connectors": put(Connector.self, &connectors)
        case "skills": put(Skill.self, &skills)
        case "team_items": put(TeamItem.self, &teamItems)
        case "groups": Task { await reloadGroups() }
        case "pages":
            // The record comes whole (html too); a delete leaves the card's "Página apagada".
            if c.op == "delete", let id = (try? JSONDecoder.botd.decode([String: JSONValue].self, from: c.row))?["id"]?.string { pagesGone.insert(id); pageVersions[id] = nil }
            put(Page.self, &pages)
            if c.op != "delete", let row = try? JSONDecoder.botd.decode(Page.self, from: c.row), pageVersions[row.id] != nil { Task { await loadPageVersions(row.id) } }
        default: break
        }
        // A Bot someone else added to their group you're in: its row isn't sent to you live, so it came with
        // no name or face and wasn't in Membros until the app opened again (Pessoa1's Chefe; Alex, 23/10).
        if c.table == "conversations", c.op == "upsert", hasUnknownGroupBot { Task { await fetchUnknownGroupBots() } }
        if Self.autoSelect, c.table == "conversations", c.op == "upsert", selectedConversationId == nil { selectedConversationId = landing }
        if c.table == "conversations", c.op == "delete", selectedConversationId.flatMap({ conversations[$0] }) == nil {
            selectedConversationId = Self.autoSelect ? sidebar.first?.conversation.id : nil
        }
        if c.table == "runs" { flushOutbox() }
    }

    // MARK: messages for later ("Mandar quando terminar")

    /// Per conversation: what you wrote while a Bot was working and chose to send when it's done.
    var outbox: [String: [Later]] = [:]
    /// One message for later, with its own id (cancelling by position could take out the wrong one
    /// when the line moved between the drawing and the tap).
    struct Later: Identifiable, Equatable { let id = UUID(); let text: String; var tries = 0 }
    /// Conversations with a message for later on its way: the next waits for it (order kept).
    @ObservationIgnored private var sendingLater: Set<String> = []
    func sendLater(_ text: String, to conversationId: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        outbox[conversationId, default: []].append(Later(text: t))
        flushOutbox()
    }
    func cancelLater(_ conversationId: String, id: UUID) {
        outbox[conversationId]?.removeAll { $0.id == id }
    }
    /// A conversation whose Bots are all done: its next message for later goes now. One that
    /// can't be sent goes back to the front of the line (it used to be lost).
    private func flushOutbox() {
        for (conv, list) in outbox where !list.isEmpty && stoppableRuns(in: conv).isEmpty && !sendingLater.contains(conv) {
            // A conversation that's gone (a group deleted): its messages for later go with it.
            guard conversations[conv] != nil else { outbox[conv] = nil; continue }
            var next = list[0]
            outbox[conv]?.removeFirst()
            sendingLater.insert(conv)
            Task {
                let sent = await self.sendNow(next.text, attachments: [], to: conv)
                self.sendingLater.remove(conv)
                // Back to the front of the line, three times at most (then it stays in the composer's error).
                if !sent { next.tries += 1; if next.tries < 3 { self.outbox[conv, default: []].insert(next, at: 0) } }
                else { self.flushOutbox() }
            }
        }
    }

    // MARK: derived

    struct SidebarItem: Identifiable, Equatable {
        var id: String { conversation.id }
        let conversation: Conversation
        let bot: Bot              // a group's first member
        let members: [Bot]
        let preview: String
        let unread: Bool
        let working: Bool
        /// A Bot here is waiting for you (a question, an approval, your hands on its computer): what it wants.
        var waiting: String? = nil
        /// The preview is a one-line summary of several unread messages (digest.ts), shown as one.
        var summarized = false
        /// How many of the Bots' messages came since you last read it (a channel's row shows the number).
        var unreadCount = 0
        /// A channel: who said its last message ("Nick Fury", "Você"), shown before it in bold, as Slack does
        /// (Alex, 14/11). The preview is then what they said, without the name.
        var author: String? = nil
        /// The preview with its author, for places that show one plain line.
        var previewLine: String { author.map { "\($0): \(preview)" } ?? preview }
        var isGroup: Bool { conversation.kind == "group" }
        var pinned: Bool { conversation.pinned == true || bot.pinned && !isGroup }
        var title: String { isGroup ? AppModel.groupTitle(conversation, members) : bot.name }
    }

    /// Member Bots of a conversation, in a stable order.
    func members(_ conv: Conversation) -> [Bot] {
        conv.botIds.compactMap { bots[$0] }.sorted { $0.createdAt < $1.createdAt }
    }
    /// You, as a group member: your profile's name, or your Mac account's.
    nonisolated static var myName: String { shownProfile.name ?? Platform.userName }
    /// Your profile picture, for group avatars.
    nonisolated static var myPhoto: String? { shownProfile.photo }
    /// Set on the main actor whenever the profile changes; read anywhere for titles.
    nonisolated(unsafe) private static var shownProfile: (name: String?, photo: String?) = (nil, nil)

    /// You (nil until it loads, or with a local botd that has no accounts).
    var profile: UserProfile? {
        didSet { Self.shownProfile = (profile.map(\.name).flatMap { $0.isEmpty ? nil : $0 }, profile?.photo) }
    }
    /// Signed in for the first time: "Crie seu perfil" comes before anything else.
    var needsProfile: Bool { profile.map { !$0.done } ?? false }

    // MARK: access by approval (see supabase/migrations/…_access_approval.sql)
    /// "approved", "pending" or "denied": a new account waits here until the owner lets it in.
    var access = "approved"
    var isAccessAdmin = false
    /// Turned on for this account in the admin panel (migration 40): "plugins" shows the plugins, "nuvem" Bots na nuvem.
    var features: Set<String> = []
    /// For the admin: accounts waiting (or refused).
    var accessRequests: [AccessRequest] = []
    var waitingForAccess: Bool { access != "approved" }

    func refreshAccess() async {
        guard let account else { return }
        let was = access
        access = await account.accessStatus()
        #if DEBUG
        // `-previewAccess pending|denied`: the waiting screen, without a new account (screenshots only).
        if let p = UserDefaults.standard.string(forKey: "previewAccess") { access = p }
        #endif
        isAccessAdmin = await account.isAccessAdmin()
        features = Set(await account.myFeatures())
        if isAccessAdmin, let list = try? await account.accessRequests() {
            // Someone new asking: a notification, once per account (this device remembers who it announced).
            let told = Set(UserDefaults.standard.stringArray(forKey: "accessAnnounced") ?? [])
            for r in list where r.status == "pending" && !told.contains(r.id) {
                Notifier.shared.post(id: "access-\(r.id)", conversationId: "access",
                                     title: "Pedido de acesso ao Bots", body: "\(r.name ?? r.email ?? "Alguém") quer usar o Bots. Aprove em Ajustes → Conta.")
            }
            UserDefaults.standard.set(Array(told.union(list.map(\.id))), forKey: "accessAnnounced")
            accessRequests = list
        }
        // Just let in: load everything the database hid until now.
        if was != "approved", access == "approved" { connect() }
    }

    func decideAccess(_ r: AccessRequest, approve: Bool) {
        accessRequests.removeAll { $0.id == r.id }
        if !approve { accessRequests.append(AccessRequest(id: r.id, email: r.email, name: r.name, status: "denied", requestedAt: r.requestedAt)) }
        perform { try await self.account?.decideAccess(userId: r.id, approve: approve) }
    }
    func saveProfile(_ p: UserProfile) async throws {
        try await account?.saveProfile(p)
        profile = p
    }

    /// A group is named after who's in it, you first ("Pedro Alencar, Orion, Vega").
    nonisolated static func groupTitle(_ conv: Conversation, _ members: [Bot]) -> String {
        if let t = conv.title?.trimmingCharacters(in: .whitespaces), !t.isEmpty { return t }
        // A group with colleagues, untitled: the other people's names first, not yours (Alex, 23/10: Pessoa7's
        // group read "Alex, Atlas, Cash" on his Mac).
        let others = groupOthers.withLock { $0[conv.id] } ?? []
        return ((others.isEmpty ? [myName] : others) + members.map(\.name)).joined(separator: ", ")
    }
    /// Per group with colleagues, the people in it other than you (owner first), for groupTitle.
    nonisolated static let groupOthers = OSAllocatedUnfairLock(initialState: [String: [String]]())

    /// The list is worked out once per change, not once per row that asks (a team asked again for each
    /// of its Bots: switching chats stalled with many Bots and messages). Reading the state it depends on
    /// keeps SwiftUI watching the same things; the stamp says when it changed.
    @ObservationIgnored private var listStamp = 0
    @ObservationIgnored private var listCache: (stamp: Int, items: [SidebarItem], byBot: [String: SidebarItem])?
    var sidebar: [SidebarItem] { cachedList().items }
    /// Opening a chat changes only two rows (the one you left and the one you opened: unread, draft): those are
    /// redone, not the whole list (Alex, 22/10: switching chats still peaked at 80–90% of the CPU).
    @ObservationIgnored private var selectionPatch: Set<String> = []
    private func cachedList() -> (stamp: Int, items: [SidebarItem], byBot: [String: SidebarItem]) {
        _ = (bots, conversations, messages, questions, approvals, runs, selectedConversationId, listOrder, primaryBotId)
        if var c = listCache, c.stamp == listStamp {
            guard !selectionPatch.isEmpty else { return c }
            let waits = Dictionary(waitingForYou.map { ($0.message.conversationId, $0.kind) }) { first, _ in first }
            for id in selectionPatch {
                guard let i = c.items.firstIndex(where: { $0.conversation.id == id }), let conv = conversations[id],
                      let fresh = sidebarItem(conv, waits: waits) else { continue }
                c.items[i] = fresh
                if !fresh.isGroup, c.byBot[fresh.bot.id]?.conversation.id == id { c.byBot[fresh.bot.id] = fresh }
            }
            selectionPatch = []
            listCache = c
            return c
        }
        selectionPatch = []
        let items = computeSidebar()
        var byBot: [String: SidebarItem] = [:]
        for i in items where !i.isGroup && byBot[i.bot.id] == nil { byBot[i.bot.id] = i }
        let c = (stamp: listStamp, items: items, byBot: byBot)
        listCache = c
        return c
    }
    private func computeSidebar() -> [SidebarItem] {
        let waits = Dictionary(waitingForYou.map { ($0.message.conversationId, $0.kind) }) { first, _ in first }
        return conversations.values.compactMap { sidebarItem($0, waits: waits) }.sorted(by: sidebarOrder)
    }

    /// One chat's row in the list.
    private func sidebarItem(_ conv: Conversation, waits: [String: String]) -> SidebarItem? {
            let members = members(conv)
            // Threads between two Bots open from their chats, not from the list.
            guard conv.kind != "pair", let bot = members.first, conv.kind == "group" || !bot.hidden else { return nil }
            // From the end only: filtering the whole chat to read its last message, for every row at every change, was costly.
            let shown = { (m: Message) in m.callId == nil && m.payload["steps"] == nil && m.payload["hidden"] == nil }
            let all = thread(conv.id)
            let working = members.contains { activeRun(botId: $0.id, in: conv.id) != nil }
            let last = all.last(where: shown)
            let lastBot = all.last(where: { shown($0) && $0.authorKind == "bot" })
            let draft = conv.draft.trimmingCharacters(in: .whitespacesAndNewlines)
            let doing = working && conv.kind != "group" ? members.lazy.compactMap { b in self.activeRun(botId: b.id, in: conv.id).flatMap { self.activity($0, in: conv.id) } }.first : nil
            let preview: String = conv.isFolder ? "Servidor · \(members.count) Bots" : working ? (doing.map { $0.prefix(1).uppercased() + $0.dropFirst() + "…" } ?? "Trabalhando…")
                : (!draft.isEmpty && conv.id != selectedConversationId) ? "Rascunho: \(draft)"
                : last.map { previewText($0, group: conv.kind == "group") }
                // Has messages that haven't arrived yet (they come right after opening): not "Equipe criada".
                ?? (conv.lastMessageAt != nil && thread(conv.id).isEmpty && !historyComplete.contains(conv.id) ? ""
                    : conv.kind == "group" ? "Nenhuma mensagem ainda" : "Sem mensagens")
            let unread = lastBot.map { $0.createdAt > (conv.lastReadAt ?? .distantPast) } ?? false
            let waiting = waits[conv.id].map { kind in
                kind == "approval" ? "Pede sua aprovação" : kind == "takeover" ? "Quer que você assuma o computador" : "Esperando sua resposta"
            }
            // Three or more unread from the Bots: botd's one line for them (digest.ts), in place of the last one, like
            // the iPhone's notification summaries (Alex, 22/10). Opened, the plain preview comes back.
            var digest: String?
            if unread, conv.id != selectedConversationId, !working, draft.isEmpty || conv.id == selectedConversationId,
               let lastBot, lastBot.id == last?.id,
               case .object(let d)? = lastBot.payload["digest"], let text = d["text"]?.string, !text.isEmpty { digest = text }
            // A channel counts what's new, like a text channel: from the end, stopping at what you read (at most 100).
            var count = 0
            if unread, conv.kind == "group", conv.id != selectedConversationId {
                let read = conv.lastReadAt ?? .distantPast
                for m in all.reversed() {
                    if m.createdAt <= read || count > 99 { break }
                    if m.authorKind == "bot" && shown(m) { count += 1 }
                }
            }
            // A channel says who spoke last and what, also while a Bot works in it (its row lights up for that), unless
            // there's a draft or a digest of what's new.
            var author: String?
            var said = digest ?? preview
            if conv.kind == "group", digest == nil, draft.isEmpty || conv.id == selectedConversationId, let last {
                if last.authorKind == "user" { author = personName(last) ?? "Você" }
                // Only the name: the role made the line long (Alex, 14/11).
                else if let b = last.authorBotId.flatMap({ bots[$0] }) { author = b.name }
                said = previewText(last, group: true, named: author == nil)
            }
            return SidebarItem(conversation: conv, bot: bot, members: members, preview: said, unread: unread && conv.id != selectedConversationId,
                               working: working, waiting: waiting, summarized: digest != nil, unreadCount: count, author: author)
    }

    /// How the list is ordered (Ajustes): most recent first, A to Z, or the hierarchy (your main
    /// Bot, then teams and their leaders, then everyone else A to Z). Pinned ones stay on top.
    enum ListOrder: String, CaseIterable { case recent, alphabetical, hierarchy
        var label: String { switch self { case .recent: "Mais recentes"; case .alphabetical: "A–Z"; case .hierarchy: "Hierarquia" } }
    }
    var listOrder: ListOrder = ListOrder(rawValue: UserDefaults.standard.string(forKey: "listOrder") ?? "") ?? .recent {
        didSet { UserDefaults.standard.set(listOrder.rawValue, forKey: "listOrder"); listStamp &+= 1 }
    }
    /// Ajustes: the brain's logo beside each Bot's name in the list (only the logo, no name written).
    var showModelLogo: Bool = UserDefaults.standard.object(forKey: "showModelLogo") as? Bool ?? true {
        didSet { UserDefaults.standard.set(showModelLogo, forKey: "showModelLogo") }
    }
    /// Whose brain a Bot uses, as a website for its logo and a name for the tooltip: the model's maker
    /// when the model says it (Antigravity running Claude shows Claude), else the engine's.
    /// `always`: also when the list's logos are off in Ajustes (the Bot's own profile shows it anyway).
    func modelLogo(_ bot: Bot, always: Bool = false) -> (domain: String, name: String)? {
        guard showModelLogo || always, let name = modelBadge(bot) else { return nil }
        let c = BrainChoice(bot.model)
        let text = ((c.model ?? "") + " " + (c.engine ?? "")).lowercased()
        let makers: [(String, String)] = [
            ("claude|opus|sonnet|haiku", "claude.ai"), ("gpt|codex|o3|o4", "openai.com"), ("gemini|antigravity", "gemini.google.com"),
            ("grok", "x.ai"), ("deepseek", "deepseek.com"), ("qwen", "qwen.ai"), ("llama", "llama.com"), ("mistral|devstral", "mistral.ai"),
            ("kimi", "moonshot.ai"), ("glm", "z.ai"), ("opencode", "opencode.ai"), ("ollama", "ollama.com"), ("lmstudio", "lmstudio.ai"),
        ]
        // The model first (its words come before the engine's in `text`).
        let hit = makers.compactMap { pattern, domain in text.range(of: pattern, options: .regularExpression).map { ($0.lowerBound, domain) } }
            .min { $0.0 < $1.0 }
        return hit.map { ($0.1, name) }
    }
    private func sidebarOrder(_ a: SidebarItem, _ b: SidebarItem) -> Bool {
        if a.pinned != b.pinned { return a.pinned }
        let recentA = a.conversation.lastMessageAt ?? a.conversation.createdAt, recentB = b.conversation.lastMessageAt ?? b.conversation.createdAt
        switch listOrder {
        case .recent: return recentA > recentB
        case .alphabetical: return a.title.localizedStandardCompare(b.title) == .orderedAscending
        case .hierarchy:
            func rank(_ i: SidebarItem) -> Int {
                if !i.isGroup && i.bot.id == primaryBotId { return 0 }
                if i.conversation.isLed { return 1 }
                if !i.isGroup && conversations.values.contains(where: { $0.isLed && $0.leaderBotId == i.bot.id }) { return 2 }
                return i.isGroup ? 3 : 4
            }
            let ra = rank(a), rb = rank(b)
            return ra != rb ? ra < rb : a.title.localizedStandardCompare(b.title) == .orderedAscending
        }
    }

    /// `named: false` leaves out "Ana: ": the channel's row says who spoke on its own.
    private func previewText(_ m: Message, group: Bool, named: Bool = true) -> String {
        // A group with colleagues: whoever wrote it ("Ana: "); "Você: " for yours, as everywhere.
        let who = named && m.authorKind == "user" ? "\(personName(m) ?? "Você"): " : ""
        switch m.kind {
        case "file": return "Enviou \(m.body)"
        case "connector_card": return "Sugeriu conectar \(m.payload["name"]?.string ?? "um app")"
        case "voice": return "🎤 Áudio: \(Self.plainPreview(m.body))"
        case "text" where m.payload["voice"] != nil: return who + "🎤 Áudio: \(Self.plainPreview(m.body))"
        // Only an open card asks: one already decided (or let through by the auto-review) said "Pediu sua
        // permissão" too, in green under a Bot at work, and the chat had nothing to approve (Alex, 24/10).
        case "approval":
            guard let a = approval(for: m), a.status != "pending" else { return "Pediu sua permissão" }
            let what = Self.plainPreview(m.body)
            if a.status == "rejected" || a.status == "expired" { return (a.status == "rejected" ? "Você recusou: " : "Pedido expirado: ") + what }
            return (a.payload["reviewed"]?.string == "auto" ? "Seguiu sozinho: " : "Você permitiu: ") + what
        case "question": return Self.plainPreview(m.body)
        case "handoff" where m.payload[snake: "pair_conversation_id"] != nil:
            // The thread's line: "Enviou mensagem para Vega: …" when this Bot spoke last, else "Orion: …".
            let other = m.payload["direction"]?.string == "out" ? m.payload[snake: "to_bot_id"]?.string : m.authorBotId
            let otherName = other.flatMap { bots[$0]?.name } ?? "outro Bot"
            let lastBy = m.payload[snake: "last_author_bot_id"]?.string ?? m.authorBotId
            return lastBy == other ? "\(otherName): \(Self.plainPreview(m.body))" : "Enviou mensagem para \(otherName): \(Self.plainPreview(m.body))"
        case "handoff": return m.payload["direction"]?.string == "reply" ? "\(who)respondeu" : "\(who)pediu ajuda"
        default: return who + (m.body.isEmpty && m.payload["attachments"] != nil ? "Anexo" : Self.plainPreview(m.body))
        }
    }

    /// A message as one line of plain text for a list preview: its first line (a question without
    /// its options, a list's lead-in without the items).
    nonisolated static func plainPreview(_ text: String) -> String {
        let first = text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? text
        return plainText(first)
    }

    /// A message as plain text, all of it: no markdown marks, links as their titles.
    nonisolated static func plainText(_ text: String) -> String {
        var t = text.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        t = t.replacingOccurrences(of: #"(?m)^\s*(#{1,6}\s+|[-*•]\s+|>\s*)"#, with: "", options: .regularExpression)
        t = t.replacingOccurrences(of: #"(\*\*|__|`)"#, with: "", options: .regularExpression)
        return t.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }

    /// What's waiting for you, newest first: open questions and pending approvals (iPhone list, badges).
    struct Waiting { let message: Message; let kind: String; let title: String }
    /// From the open questions, the pending approvals and the chats where a Bot is active, not from every message:
    /// the island and the list read this on every update, and going through all the messages of every chat each
    /// time was a good part of switching chats (Alex, 22/10).
    var waitingForYou: [Waiting] {
        let name = { (m: Message) in m.authorBotId.flatMap { self.bots[$0]?.name } ?? "Bot" }
        var out: [Waiting] = []
        for q in questions.values where q.status == "open" {
            if let m = messages[q.messageId], m.kind == "question" { out.append(Waiting(message: m, kind: "question", title: "\(name(m)): \(m.body)")) }
        }
        for a in approvals.values where a.status == "pending" {
            if let m = messages[a.messageId], m.kind == "approval" { out.append(Waiting(message: m, kind: "approval", title: "\(name(m)): \(m.body)")) }
        }
        // Taking over its screen: only a Bot that's still on (waiting or working) can be waiting for it.
        let active = Set(runs.values.filter { $0.status == "waiting_user" || $0.status == "running" }.map(\.conversationId))
        for c in active {
            for m in thread(c).suffix(40) where m.kind == "status" && m.payload["takeover"]?.string == "waiting" {
                out.append(Waiting(message: m, kind: "takeover", title: "\(name(m)): \(m.body)"))
            }
        }
        return out.sorted { $0.message.createdAt > $1.message.createdAt }
    }
    /// An answer that stays only inside its card: a card's own tap (card_answer) or one of the question's options.
    /// What you typed shows in the chat as yours, like any message (Alex, 30/10: it went only into the card, far up).
    /// A video edit's briefing card (botd ask_briefing): its questions, nil for a plain question.
    static func briefing(_ m: Message) -> [BriefingCard.Question]? {
        guard case .array(let items)? = m.payload["briefing"], items.count >= 2 else { return nil }
        return items.compactMap { $0.object }.compactMap { o in
            o["prompt"]?.string.map { BriefingCard.Question(prompt: $0, options: o["options"]?.strings ?? [], multiple: o["multiple"]?.bool == true) }
        }
    }
    func answeredInCard(_ m: Message) -> Bool {
        guard m.answersQuestion else { return false }
        if m.payload[snake: "card_answer"] != nil { return true }
        guard let qid = m.payload[snake: "answers_question_id"]?.string, let q = questions[qid] else { return true }
        // A briefing's answers came from its card (the card shows them), not typed.
        if let card = messages[q.messageId], Self.briefing(card) != nil, m.body.hasPrefix("1. ") { return true }
        // Several picked on the card come joined by "; " (Alex's print, 31/10: they showed twice).
        return q.options.contains(m.body) || m.body.components(separatedBy: "; ").allSatisfy(q.options.contains)
    }
    func openQuestion(in conversationId: String) -> Question? {
        thread(conversationId).reversed().lazy.compactMap { self.question(for: $0) }.first { $0.status == "open" && $0.allowCustom }
    }

    /// A conversation's messages, oldest first. Served from a per-conversation index, each one
    /// observed on its own: a Bot writing in one chat redraws that chat (and the sidebar's line),
    /// not every view that reads messages.
    func thread(_ conversationId: String) -> [Message] { log(conversationId).messages }
    /// A photo or a video (what ChatImage and ChatVideo show).
    nonisolated static func isMedia(_ f: FileRow) -> Bool {
        (f.mime.hasPrefix("image/") && !f.mime.contains("svg")) || f.mime.hasPrefix("video/") || ["mp4", "mov", "m4v"].contains((f.name as NSString).pathExtension.lowercased())
    }
    /// Photos and videos one after another from the same author, each within a minute of the one before:
    /// one album (MediaAlbum), shown at the first; the others leave the list.
    func albums(_ msgs: [Message]) -> (shown: [Message], albums: [String: [FileRow]]) {
        var shown: [Message] = [], albums: [String: [FileRow]] = [:]
        var leader: (m: Message, at: Date)?
        for m in msgs {
            if m.kind == "file", m.payload[snake: "reply_to"] == nil, let f = file(for: m), Self.isMedia(f) {
                if let l = leader, l.m.authorKind == m.authorKind, l.m.authorBotId == m.authorBotId, AppModel.samePerson(l.m, m) || l.m.authorKind == "bot",
                   m.createdAt.timeIntervalSince(l.at) < 60 {
                    if albums[l.m.id] == nil, let first = file(for: l.m) { albums[l.m.id] = [first] }
                    albums[l.m.id]?.append(f)
                    leader = (l.m, m.createdAt)
                    continue
                }
                leader = (m, m.createdAt)
            } else { leader = nil }
            shown.append(m)
        }
        return (shown, albums)
    }
    /// The Bot is writing its answer here right now (its message still streaming).
    func isTyping(_ botId: String, in conversationId: String) -> Bool {
        thread(conversationId).suffix(12).contains { $0.status == "streaming" && $0.authorBotId == botId }
    }

    private func log(_ id: String) -> ConversationLog {
        if let l = logs[id] { return l }
        let l = ConversationLog(); logs[id] = l
        l.messages = messages.values.filter { $0.conversationId == id }.sorted { $0.createdAt < $1.createdAt }
        return l
    }
    // MARK: history (each chat's own messages)

    /// Chats whose start is already here (the server had nothing older).
    @ObservationIgnored private var historyComplete: Set<String> = []
    @ObservationIgnored private var historyLoading: Set<String> = []
    /// The snapshot brings the latest 2000 messages of all chats together: a quiet chat (a team from
    /// last week, while other Bots talked a lot) came with none and looked empty, "Grupo criado",
    /// as if it had been deleted (Alex, 20/10). Each such chat's own last messages come after.
    func backfill() async {
        // First the chats that came with nothing (their row in the list said "Equipe criada" for
        // seconds while the 2000 below loaded), all at once; then the rest of the latest 2000.
        let have = Set(messages.values.map(\.conversationId))
        let missing = conversations.values.filter { $0.lastMessageAt != nil && !have.contains($0.id) }.map(\.id)
        await withTaskGroup(of: Void.self) { g in for id in missing { g.addTask { await self.loadEarlier(id, count: 40) } } }
        // The rest of the latest 2000 (the app opens with the newest 250: SupabaseStore.snapshot).
        if let supa = store as? SupabaseStore,
           let more = try? await supa.recentMessages(from: SupabaseStore.openingMessages, max: 2000) {
            let new = more.filter { messages[$0.id] == nil }
            if !new.isEmpty {
                for m in new { messages[m.id] = m }
                reindex(new)
                Notifier.shared.markSeen(new.map(\.id))
                await fillCards(for: new)
            }
        }
    }
    /// The approvals, questions and files these messages point to and that aren't here yet (older than
    /// the newest 1000 the app opens with): fetched by id, so the card shows instead of nothing.
    func fillCards(for list: [Message]) async {
        func missing(_ key: String, _ have: (String) -> Bool) -> [String] {
            Array(Set(list.compactMap { $0.payload[snake: key]?.string }.filter { !$0.isEmpty && !have($0) }))
        }
        let a = missing("approval_id") { self.approvals[$0] != nil }, q = missing("question_id") { self.questions[$0] != nil }, f = missing("file_id") { self.files[$0] != nil }
        guard !(a.isEmpty && q.isEmpty && f.isEmpty) else { return }
        let got = await store.cardRows(approvals: a, questions: q, files: f)
        for x in got.approvals where approvals[x.id] == nil { approvals[x.id] = x }
        for x in got.questions where questions[x.id] == nil { questions[x.id] = x }
        for x in got.files where files[x.id] == nil { files[x.id] = x }
    }
    /// Opening a chat: at least its last 150 messages, whatever the others said meanwhile.
    func loadHistory(_ conversationId: String) async {
        if thread(conversationId).count < 150 { await loadEarlier(conversationId, count: 150) }
    }
    /// More of a chat from the server, before the oldest one here. false: there's nothing older.
    @discardableResult func loadEarlier(_ conversationId: String, count: Int = 100) async -> Bool {
        guard !historyComplete.contains(conversationId), !historyLoading.contains(conversationId) else { return false }
        historyLoading.insert(conversationId); defer { historyLoading.remove(conversationId) }
        let oldest = thread(conversationId).first?.createdAt
        guard let rows = try? await store.messages(conversationId: conversationId, before: oldest, limit: count) else { return false }
        if rows.count < count { historyComplete.insert(conversationId) }
        let new = rows.filter { messages[$0.id] == nil }
        // Nothing there after all: the list row goes from blank to "Equipe criada".
        if rows.isEmpty, let c = conversations[conversationId] { conversations[conversationId] = c }
        guard !new.isEmpty else { return false }
        for m in new { messages[m.id] = m }
        reindex(new)
        Notifier.shared.markSeen(new.map(\.id))
        await fillCards(for: new)
        return true
    }
    /// The chat may have older messages on the server than the ones here.
    func mayHaveEarlier(_ conversationId: String) -> Bool { !historyComplete.contains(conversationId) }

    /// After `messages` changed for these conversations: their indexes follow (in place when it can).
    func reindex(_ changed: [Message], removed: [Message] = []) {
        for m in changed {
            guard let l = logs[m.conversationId] else { continue }   // built on first read
            if let i = l.messages.firstIndex(where: { $0.id == m.id }), l.messages[i].createdAt == m.createdAt { l.messages[i] = m }
            else { l.messages.removeAll { $0.id == m.id }; let at = l.messages.firstIndex { $0.createdAt > m.createdAt } ?? l.messages.endIndex; l.messages.insert(m, at: at) }
        }
        for m in removed { logs[m.conversationId]?.messages.removeAll { $0.id == m.id } }
    }

    func activeRun(botId: String) -> Run? {
        runs.values.first { $0.botId == botId && ($0.status == "running" || $0.status == "queued") && !waitingForTeamRead($0) }
    }
    /// In a team, your message waits for the quick read (botd's triage: who answers it) before anyone works on
    /// it; until a member's engine starts it isn't working. Everyone showed "trabalhando" and then all but the
    /// one picked went quiet (Alex, 22/10).
    func waitingForTeamRead(_ r: Run) -> Bool {
        guard r.engine == nil, r.routineId == nil, conversations[r.conversationId]?.kind == "group",
              let trigger = r.triggerMessageId.flatMap({ messages[$0] }) else { return false }
        return trigger.authorKind == "user"
    }
    /// What can be stopped in this conversation right now (not a new Bot's introduction).
    func stoppableRuns(in conversationId: String) -> [Run] {
        runs.values.filter { $0.conversationId == conversationId && ($0.status == "running" || $0.status == "queued") && $0.intro != true }
    }
    /// The composer's stop square: nil when nothing is working here.
    func stopAction(in conversationId: String) -> (() -> Void)? {
        let working = stoppableRuns(in: conversationId)
        return working.isEmpty ? nil : { [weak self] in working.forEach { self?.stop($0) } }
    }
    /// A Bot working (or queued) on this conversation specifically.
    func activeRun(botId: String, in conversationId: String) -> Run? {
        runs.values.first { $0.botId == botId && $0.conversationId == conversationId && ($0.status == "running" || $0.status == "queued") && !waitingForTeamRead($0) }
    }
    /// What a Bot is doing now, in one order for every place that says it: the list, the conversation's header and
    /// the profile. Each read its own (the header said "esperando você" while the profile said "Livre", and a paused
    /// Bot with an approval was "Pede sua aprovação", "na fila" and "Pausado" at once; design review, 28/10).
    /// Waiting for you comes first: it's the one you can act on, and it's what the list's hand already says.
    enum BotNow: Equatable { case waiting, paused, working(Run), queued, free }
    func botNow(_ botId: String, in conversationId: String? = nil) -> BotNow {
        let mine = { (c: String) in conversationId == nil || c == conversationId }
        if waitingForYou.contains(where: { $0.message.authorBotId == botId && mine($0.message.conversationId) })
            || runs.values.contains(where: { $0.botId == botId && $0.status == "waiting_user" && mine($0.conversationId) }) { return .waiting }
        if botsPaused || bots[botId]?.paused == true { return .paused }
        let run = conversationId.map { activeRun(botId: botId, in: $0) } ?? activeRun(botId: botId)
        if let run { return run.status == "queued" ? .queued : .working(run) }
        return .free
    }

    /// A Bot's own (direct) conversation.
    func directConversation(of botId: String) -> Conversation? {
        conversations.values.first { $0.kind == "direct" && $0.botIds == [botId] }
    }

    // MARK: actions the review let through on its own
    // They're shown, never silent, but quietly: a run of them is one line that opens to the list.

    func isAutoApproval(_ m: Message) -> Bool {
        guard m.kind == "approval", let a = approval(for: m) else { return false }
        return a.status == "approved" && a.payload["reviewed"]?.string == "auto"
    }
    /// The chat without the 2nd, 3rd… of each run of automatic approvals (the first stands for the run).
    func collapsingAutoApprovals(_ msgs: [Message]) -> [Message] {
        var out: [Message] = []; var previousAuto = false
        for m in msgs {
            // Nothing to draw (an approval whose record this device doesn't have, an empty steps line):
            // left out. In a group or between two Bots each one still took an avatar's height and the
            // gap, and a run of them opened a huge hole in the chat (Alex: "Davi e Vera").
            if rendersNothing(m) { continue }
            let auto = isAutoApproval(m)
            if !(auto && previousAuto) { out.append(m) }
            previousAuto = auto
        }
        return out
    }
    /// The draft in a conversation went from empty to something: tell botd (once a minute at most).
    @ObservationIgnored private var typingSaid: [String: Date] = [:]
    /// Open this Bot's screen on the Bots' computer (the sleeping card's click).
    func openScreen(of botId: String) {
        guard let supa = store as? SupabaseStore else { return }
        Task { await supa.sayOpenScreen(botId: botId) }
    }
    func noteTyping(_ conversationId: String) {
        guard Date().timeIntervalSince(typingSaid[conversationId] ?? .distantPast) > 60, let supa = store as? SupabaseStore else { return }
        typingSaid[conversationId] = .now
        Task { await supa.sayTyping(conversationId: conversationId) }
    }
    static var thisDevice: String {
        #if os(macOS)
        "mac"
        #else
        "ios"
        #endif
    }
    /// You're using this device now: the Mac had a key or the mouse in the last minute and a half; the
    /// iPhone has the app in front.
    @MainActor static var deviceInUse: Bool {
        #if os(macOS)
        let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
        return idle < 90
        #else
        return UIApplication.shared.applicationState == .active
        #endif
    }

    /// A message the chat has nothing to show for.
    func rendersNothing(_ m: Message) -> Bool {
        switch m.kind {
        case "approval": return approval(for: m) == nil
        case "question": return question(for: m) == nil
        case "status":
            if m.payload["login"] == nil, case .array(let steps)? = m.payload["steps"] { return steps.isEmpty }
            return m.payload["takeover"] == nil && m.payload["login"] == nil && m.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        case "handoff":
            guard let pair = m.payload[snake: "pair_conversation_id"]?.string, !pair.isEmpty else { return false }
            let other = m.payload["direction"]?.string == "out" ? m.payload[snake: "to_bot_id"]?.string : m.authorBotId
            return other.flatMap { bots[$0] } == nil
        default: return false
        }
    }
    /// The run of automatic approvals that starts at this message.
    func autoApprovalRun(startingAt m: Message) -> [Approval] {
        let t = mainThread(m.conversationId)
        guard let i = t.firstIndex(where: { $0.id == m.id }) else { return [] }
        var run: [Approval] = []
        for x in t[i...] { guard isAutoApproval(x), let a = approval(for: x) else { break }; run.append(a) }
        return run
    }

    func question(for m: Message) -> Question? { m.payload[snake: "question_id"]?.string.flatMap { questions[$0] } }
    func approval(for m: Message) -> Approval? { m.payload[snake: "approval_id"]?.string.flatMap { approvals[$0] } }
    func file(for m: Message) -> FileRow? { m.payload[snake: "file_id"]?.string.flatMap { files[$0] } }

    var scripted: Bool { health?.model == "scripted" }
    var agentOffline: Bool { health?.model == "offline" }

    // MARK: account

    /// Someone has signed in on this device before: the sign-in screen's Continuar asks for the password.
    static let signedInHereKey = "signedInHere"
    private func signedIn() {
        if DirectServer.current == nil { UserDefaults.standard.set(true, forKey: Self.signedInHereKey) }
        #if os(iOS)
        if DirectServer.current == nil { UIApplication.shared.registerForRemoteNotifications() }
        #endif
        connect()
    }
    func enterDirect(address: String? = nil, code: String = "") async throws {
        guard let s = store as? SupabaseStore else { throw StoreError.said("Servidor indisponível.") }
        let secret: Data
        if let address { secret = try await s.pairDirect(address: address, code: code) }
        else {
            #if os(macOS)
            secret = try await LocalServer.loginIndependent(s)
            localStage = .none
            #else
            throw StoreError.said("Informe o servidor.")
            #endif
        }
        #if os(iOS)
        needsComputer = false
        #endif
        pendingE2EKey = SymmetricKey(data: secret)
        signedIn()
    }
    func sendCode(_ email: String) async throws { try await account?.sendCode(to: email) }
    func verify(_ email: String, _ code: String) async throws { try await account?.verify(email: email, code: code); signedIn() }
    func signIn(with provider: String) async throws { try await account?.signIn(with: provider); signedIn() }
    /// Google or GitHub came back through a link (not the browser sheet) and it failed: shown on the sign-in screen.
    var linkError: String?
    /// A .bots file opened from outside: imported only once you say so.
    var importOffer: URL?
    /// The Bot's name in that file, for the question ("Importar o Bot “Lupa”?").
    var importOfferName: String? { importOffer.flatMap { try? BotTemplate.read($0).name } }
    func acceptImportOffer() {
        guard let url = importOffer else { return }
        importOffer = nil
        importTemplate(at: url) { Notifier.shared.openConversation = $0 }
    }
    func handle(_ url: URL) {
        if url.isFileURL, url.pathExtension == "bots" {
            // Asked first (a file opened by accident, or sent by someone, never becomes a Bot by itself).
            importOffer = url
            return
        }
        #if os(macOS)
        // Back from Adobe's sign-in (through the Bots site): the Frame.io connection waiting for it.
        if url.scheme == "bots-app", url.host() == "frameio-callback" { FrameioSignIn.finish(url); return }
        #endif
        // An invite to a group with colleagues: asked first, then you're in (GroupPeople.swift).
        if let code = GroupLink.code(from: url) { joinOffer = code; return }
        // A page's link (Copiar link na página): the page opens (its window on the Mac, pushed on the iPhone).
        if url.scheme == "bots-app", url.host() == "pagina",
           let id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "id" })?.value {
            openPageId = id
            return
        }
        // "Falar com o Bot": that Bot's chat, already listening (the main Bot when none is named).
        if url.scheme == "bots-app", url.host() == "falar" {
            if conversations.isEmpty { pendingLink = url; return }
            if quickVoice != nil { quickVoiceSend += 1; return }
            let named = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "bot" }?.value
            let botId = named.flatMap { bots[$0] != nil ? $0 : nil } ?? primaryBotId ?? myBots.sorted { $0.name < $1.name }.first?.id
            guard let conversation = botId.flatMap({ directConversation(of: $0) })?.id else { return }
            Notifier.shared.openConversation = conversation
            quickVoice = conversation
            return
        }
        // "Ligar para o Bot" (Atalhos, Botão de Ação): that chat (the main Bot's when none) opens on a call.
        if url.scheme == "bots-app", url.host() == "ligar" {
            if conversations.isEmpty { pendingLink = url; return }
            let named = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "conversa" }?.value
            let fallback = (primaryBotId ?? myBots.sorted { $0.name < $1.name }.first?.id).flatMap { directConversation(of: $0) }?.id
            guard let conversation = named.flatMap({ conversations[$0] != nil ? $0 : nil }) ?? fallback else { return }
            Notifier.shared.openConversation = conversation
            startCall(conversation)
            return
        }
        // An option tapped on the Pergunta widget: answered as you, then its chat opens.
        if url.scheme == "bots-app", url.host() == "responder" {
            if questions.isEmpty && conversations.isEmpty { pendingLink = url; return }
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            guard let id = items.first(where: { $0.name == "pergunta" })?.value, let q = questions[id] else { return }
            let conversation = messages[q.messageId]?.conversationId
            if q.status == "open", let pick = items.first(where: { $0.name == "resposta" })?.value, q.options.contains(pick) { answer(q, pick) }
            if let conversation { Notifier.shared.openConversation = conversation }
            return
        }
        if url.scheme == "bots-app", let target = conversation(forLink: url) {
            if let text = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "texto" })?.value, !text.isEmpty {
                // Added after what you were writing there, never in its place.
                let had = (composerFill[target] ?? conversations[target]?.draft ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let filled = had.isEmpty ? text : had + "\n\n" + text
                saveDraft(target, filled)
                composerFill[target] = filled
            }
            Notifier.shared.openConversation = target
            return
        }
        // Opened before the data loaded (the link launched the app): try again once it's here.
        if url.scheme == "bots-app", ["conversa", "bot", "falar", "ligar", "responder"].contains(url.host() ?? ""), conversations.isEmpty { pendingLink = url; return }
        // Back from Google or GitHub (PKCE): the one-time code becomes the central session.
        guard url.scheme == "bots-app", url.host() == "auth-callback" else { return }
        guard connection == .signedOut else { return }   // already in: an old link changes nothing
        Task {
            do { try await account?.signIn(fromCallback: url); linkError = nil; signedIn() }
            catch {
                linkError = "Essa entrada não funcionou aqui. Tente de novo pelo botão do Google ou do GitHub, ou receba um código por e\u{2011}mail."
            }
        }
    }
    /// The encryption key brought by the Mac's pairing QR, used as soon as the account's proof is loaded (loadEncryption).
    var pendingE2EKey: SymmetricKey?

    func signOut() { perform { try await self.account?.signOut(); self.clear(); self.connection = .signedOut } }
    func deleteAccount() {
        perform {
            try await self.account?.deleteAccount()
            #if os(macOS)
            LocalServer.forget()   // this Mac's database no longer has an account to open
            #endif
            self.clear(); self.connection = .signedOut
        }
    }

    private func clear() {
        streamTask?.cancel()
        SnapshotCache.clear()
        #if os(iOS)
        ShareSuggestions.forgetAll()   // the next account's Bots aren't these
        #endif
        endCall()
        #if os(macOS)
        recorder.close(send: false)
        #endif
        logs.values.forEach { $0.messages = [] }
        historyComplete = []; historyLoading = []
        bots = [:]; conversations = [:]; messages = [:]; questions = [:]; approvals = [:]; runs = [:]; files = [:]; memories = [:]; reactions = [:]
        routines = [:]; routineRuns = [:]; connectors = [:]; skills = [:]; teamItems = [:]; usageRows = []; usageLoadedAt = nil
        pages = [:]; pageVersions = [:]; pagesGone = []; pageConflicts = []; pendingPageEdits = [:]
        // The next account's settings are read again; until then, the safe ones (an "allow everything"
        // or rules from the account before were written into the next one).
        reviewRules = ReviewRules(); localExecution = "always_ask"; botsPaused = false; primaryBotId = nil; rulesUnread = true
        outbox = [:]; composerFill = [:]; pendingLink = nil; importOffer = nil; openThreadMessageId = nil; threadOpenedFrom = nil
        selectedConversationId = nil; health = nil; profile = nil
        access = "approved"; isAccessAdmin = false; accessRequests = []
        E2E.current = nil; encryption = .unknown; offerEncryption = false
        #if os(macOS)
        localStage = .none; skipBackupOffer = false; postponeMigration = false
        #else
        needsComputer = false
        #endif
    }

    // MARK: end-to-end encryption

    enum Encryption: Equatable { case unknown, off, on, needsKey }
    /// Off; on (this device has the account's key); or the account is protected and this device
    /// doesn't have the key yet (it shows only the screen to bring it: a QR or the recovery code).
    var encryption: Encryption = .unknown

    /// Which state this account and device are in. The key on this device is used only if it
    /// opens the account's proof; a key from another account (or none) is never used to write.
    func loadEncryption() async throws {
        guard let account else { encryption = .off; return }
        #if DEBUG
        // -skipE2E YES: in, without the key (content shows locked), to test screens on a simulator.
        if UserDefaults.standard.bool(forKey: "skipE2E") { E2E.current = nil; encryption = .off; return }
        #endif
        guard let check = try await account.e2eCheck() else { E2E.current = nil; encryption = .off; return }
        // Brought by the Mac's pairing QR (Bots no iPhone › Parear): kept here only if it opens this account.
        if let key = pendingE2EKey {
            pendingE2EKey = nil
            if E2E.matches(key, check: check), (try? E2EKeyStore.save(key)) != nil { E2E.current = key; encryption = .on; return }
        }
        if let key = E2EKeyStore.load(), E2E.matches(key, check: check) {
            E2E.current = key; encryption = .on
            #if os(macOS)
            E2EKeyStore.copyToCloud(key)   // the people who already had it get the iCloud copy too, without doing anything
            #endif
            return
        }
        #if os(macOS)
        if DirectServer.current?.local == true,
           let raw = try? String(contentsOf: DirectServer.root.appending(path: "e2e.key"), encoding: .utf8),
           let bytes = Data(base64Encoded: raw.trimmingCharacters(in: .whitespacesAndNewlines)), bytes.count == 32 {
            let key = SymmetricKey(data: bytes)
            if E2E.matches(key, check: check) {
                E2E.current = key
                encryption = .on
                return
            }
        }
        // A new Mac (or a key lost here): the copy in the person's iCloud Drive opens it, no code asked.
        if let key = E2EKeyStore.cloudKeys().first(where: { E2E.matches($0, check: check) }), (try? E2EKeyStore.save(key)) != nil {
            E2E.current = key; encryption = .on; return
        }
        #endif
        E2E.current = nil; encryption = .needsKey
    }

    /// Encryption came on by itself (a new account): its recovery code still has to be seen and kept.
    var recoveryCodePending = UserDefaults.standard.bool(forKey: "e2eCodePending") {
        didSet { UserDefaults.standard.set(recoveryCodePending, forKey: "e2eCodePending") }
    }
    /// An account from before encryption came on by default, still without it: the invitation, once.
    var offerEncryption = false

    #if os(macOS)
    /// On by default: a new account (nothing written by you yet) starts encrypted, and its code is
    /// shown to keep right after. An older account is invited once, since turning it on asks the
    /// iPhone for the key (it shouldn't lock by surprise).
    func encryptByDefault() async {
        guard DirectServer.current == nil, encryption == .off, let account, let email = await account.email() else { return }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "skipE2E") { return }
        #endif
        if messages.values.contains(where: { $0.authorKind == "user" }) {
            let asked = "e2eOffered:" + email
            if !UserDefaults.standard.bool(forKey: asked) { UserDefaults.standard.set(true, forKey: asked); offerEncryption = true }
            return
        }
        // Checked again just before: another Mac of this account may have turned it on meanwhile.
        guard (try? await account.e2eCheck()) == nil else { return }
        do { try await turnOnEncryption(E2E.newKey()) }   // no code to keep: the iCloud Drive copy and the QR (Alex, 29/10)
        catch { offerEncryption = true }   // the usual setup, then, with its error on screen
    }
    #endif

    /// Turning it on (the Mac): the new key's proof goes to the account, the key stays here (and
    /// with botd, which then seals what was written before). `key` is the one whose code you saved.
    func turnOnEncryption(_ key: SymmetricKey) async throws {
        guard DirectServer.current == nil else { throw StoreError.said("A chave é gerenciada pelo servidor independente.") }
        guard let account else { return }
        try E2EKeyStore.save(key)
        try await account.setE2ECheck(E2E.seal(key, E2E.checkText))
        E2E.current = key; encryption = .on
        #if os(macOS)
        try? MacSetup.load(restart: true)   // botd reads the key at start
        #endif
    }

    #if os(macOS)
    /// "Não tenho como destrancar" (Alex, 30/10): no device with the key, no code. A new key for the account, so it works
    /// again; what was sealed with the old one stays unreadable. A key file that was here is kept beside it (.bak).
    func startOverEncryption() async throws {
        let key = E2E.newKey()
        try await turnOnEncryption(key)
        E2EKeyStore.copyToCloud(key)
    }
    #endif

    /// The key brought by a QR or typed as the recovery code. False if it isn't this account's.
    /// The lock screen without the code: waits for another of your devices to send the key (KeyHandoff).
    func waitForKeyFromOtherDevice(_ r: KeyHandoff.Request) async -> Bool {
        guard let s = store as? SupabaseStore else { return false }
        while !Task.isCancelled, encryption == .needsKey {
            guard let sealed = await s.receiveKeyHandoff(request: r.id, wait: .seconds(120)) else { continue }
            if let key = KeyHandoff.open(sealed, with: r.privateKey), await useKey(key) { return true }
        }
        return false
    }
    /// From an open device: the account's key to the locked one whose QR was scanned.
    func sendKeyToOtherDevice(qr: String) async throws {
        guard let key = E2E.current else { throw StoreError.said("Este aparelho não está com a chave das conversas.") }
        guard let req = KeyHandoff.parse(qr) else { throw StoreError.said("Esse QR não é o de destrancar o Bots.") }
        guard let s = store as? SupabaseStore else { throw StoreError.said("Sem conexão com a conta.") }
        try await s.sendKeyHandoff(request: req.id, sealed: try KeyHandoff.seal(key, to: req.publicKey))
    }

    func useKey(_ key: SymmetricKey) async -> Bool {
        guard let check = try? await account?.e2eCheck(), E2E.matches(key, check: check) else { return false }
        do { try E2EKeyStore.save(key) } catch { lastError = "Não deu para guardar a chave neste aparelho."; return false }
        E2E.current = key; encryption = .on
        #if os(macOS)
        if DirectServer.current == nil { try? MacSetup.load(restart: true) }
        #endif
        connect()
        return true
    }

    // MARK: actions (errors surface in a banner, never silently)

    /// `undo` puts back what the screen already shows when the change isn't saved: a switch left on
    /// the new choice said something that wasn't so (a safer mode that wasn't on, a "Salvo" not saved).
    func perform(undo: (() -> Void)? = nil, _ op: @escaping () async throws -> Void) {
        #if DEBUG
        if DemoData.on { return } // the made-up account writes nothing anywhere
        #endif
        Task {
            do { try await op(); lastError = nil }
            catch {
                undo?()
                lastError = Self.friendly(error)
            }
        }
    }

    func createBot() { perform { try await self.store.createBot(name: nil) } }
    /// A Bot and its chat, made and opened by id (the app used to wait for it in the live updates,
    /// and closed in silence when it didn't come).
    func createBotOpening() async -> String? {
        do {
            guard let bot = try await store.createBot(name: nil) else { return nil }
            // The Bot is made; its chat shows up with the live updates (looked for by the Bot's id).
            for _ in 0..<80 { if let c = directConversation(of: bot) { return c.id }; try? await Task.sleep(for: .milliseconds(100)) }
            lastError = "O Bot foi criado e aparece na lista em instantes."
            return nil
        } catch { lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription; return nil }
    }
    /// A Bot written by hand: who it is, what it does, which brain. Nothing is asked of the AI.
    struct NewBotDraft: Identifiable, Equatable {
        let id = "new:" + UUID().uuidString
        var name = ""
        var job = ""
        var label = ""
        var brain: String? = nil
    }
    /// Makes these Bots (each with its own chat) and returns their ids, in order; nil for one that failed.
    func createBots(_ drafts: [NewBotDraft]) async -> [String?] {
        var out: [String?] = []
        for d in drafts {
            let name = d.name.trimmingCharacters(in: .whitespaces)
            guard !name.isEmpty else { out.append(nil); continue }
            let t = BotTemplate(name: name, label: d.label.trimmingCharacters(in: .whitespaces).nilIfBlank, description: d.job.trimmingCharacters(in: .whitespacesAndNewlines),
                                avatarSeed: "m:\(Int.random(in: 0..<12)):\(Int.random(in: 0..<12))", avatarUrl: nil, skills: [])
            do {
                guard let ids = try await store.importBot(t) else { out.append(nil); continue }
                if let brain = d.brain {
                    do { try await store.setEngine(botId: ids.bot, engine: brain) }
                    catch { lastError = "\(name) foi criado, mas o cérebro escolhido não foi salvo: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)" }
                }
                out.append(ids.bot)
            } catch { lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription; out.append(nil) }
        }
        return out
    }

    func createGroup(botIds: [String], title: String? = nil, leader: String? = nil, roles: [String: String] = [:], about: String = "") {
        Task { if let id = await createGroupNow(botIds: botIds, title: title, leader: leader, roles: roles, about: about) { selectedConversationId = id } }
    }
    /// The new group's id, from the database itself (nil when it failed: the error is in the banner).
    func createGroupNow(botIds: [String], title: String? = nil, leader: String? = nil, roles: [String: String] = [:], about: String = "") async -> String? {
        let name = title?.trimmingCharacters(in: .whitespaces).nilIfBlank
        let topic = about.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank.map { String($0.prefix(200)) }
        do {
            let id = try await store.createGroup(title: name, botIds: botIds)
            // A team from the start: its leader and roles; a channel's topic (Novo canal) with or without a leader.
            if leader != nil || topic != nil {
                let r = roles.filter { !$0.value.trimmingCharacters(in: .whitespaces).isEmpty }
                let info = TeamInfo(roles: leader != nil ? r : nil, about: topic)
                try await store.setTeam(conversationId: id, leaderBotId: leader, team: info)
            }
            lastError = nil
            return id
        } catch {
            lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return nil
        }
    }
    /// Renames a group; an empty name goes back to the members' names.
    func renameGroup(_ conversationId: String, _ title: String) {
        let clean = String(title.trimmingCharacters(in: .whitespaces).prefix(80))
        let before = conversations[conversationId]?.title
        conversations[conversationId]?.title = clean.isEmpty ? nil : clean
        perform(undo: { self.conversations[conversationId]?.title = before }) { try await self.store.renameGroup(id: conversationId, title: clean) }
    }
    /// At least 2; in a group of more than 6, a message naming nobody goes to its coordinator (migration 30).
    static let groupLimits = 2...50
    func addGroupMember(_ conversationId: String, _ botId: String) {
        guard let c = conversations[conversationId], c.botIds.count < (group(conversationId) != nil ? 12 : Self.groupLimits.upperBound), !c.botIds.contains(botId) else { return }
        conversations[conversationId]?.botIds.append(botId)
        perform(undo: { self.conversations[conversationId]?.botIds.removeAll { $0 == botId } }) { try await self.store.addGroupMember(conversationId: conversationId, botId: botId) }
    }
    func removeGroupMember(_ conversationId: String, _ botId: String) {
        guard let c = conversations[conversationId], isGuest(conversationId) || c.botIds.count > Self.groupLimits.lowerBound else { return }
        let before = c.botIds
        conversations[conversationId]?.botIds.removeAll { $0 == botId }
        perform(undo: { self.conversations[conversationId]?.botIds = before }) { try await self.store.removeGroupMember(conversationId: conversationId, botId: botId) }
    }
    func deleteGroup(_ conversationId: String) {
        #if os(iOS)
        ShareSuggestions.forget([conversationId])   // out of the share sheet's row too
        #endif
        // Someone else's group (with colleagues): you leave it; it's theirs to delete.
        if isGuest(conversationId) { Task { do { try await leave(conversationId) } catch { lastError = Self.groupError(error) } }; return }
        // Out of the list at once, not when the live update comes back (with it down, a deleted server stayed put);
        // back in if the server says no.
        let before = conversations[conversationId]
        if focusFolder == conversationId { focusFolder = nil }
        if selectedConversationId == conversationId { selectedConversationId = nil }
        conversations[conversationId] = nil
        perform(undo: { if let before { self.conversations[conversationId] = before } }) {
            try await self.store.deleteConversation(id: conversationId)
        }
    }
    func deleteBot(_ id: String) {
        #if os(iOS)
        ShareSuggestions.forget(conversations.values.filter { $0.kind == "direct" && $0.botIds == [id] }.map(\.id))
        #endif
        perform { try await self.store.deleteBot(id: id) }
    }
    func setHidden(_ id: String, _ hidden: Bool) {
        let before = bots[id]?.hidden
        bots[id]?.hidden = hidden
        if hidden, let sel = selectedConversationId, conversations[sel]?.kind == "direct", conversations[sel]?.botIds == [id] {
            selectedConversationId = sidebar.first?.conversation.id
        }
        perform(undo: { if let before { self.bots[id]?.hidden = before } }) { try await self.store.setHidden(botId: id, hidden: hidden) }
    }
    // MARK: engine updates

    /// Engines with a newer version, minus the ones set aside ("Agora não" hides that version only)
    /// and the ones just updated (until the next engine list shows the new version).
    var engineUpdates: [EngineInfo] {
        let waiting = engines.filter { e in e.update.map { !hiddenEngineUpdates.contains("\(e.id)@\($0.latest)") && !updatedEngines.contains("\(e.id)@\($0.latest)") } ?? false }
        // Just updated: its card stays a moment with the check, even once botd's list has dropped it.
        return waiting + engineDone.filter { d in !waiting.contains { $0.id == d.id } }
    }
    /// The ones being updated now (the notice says so until botd answers).
    var updatingEngines: Set<String> = []
    /// "Testar conexão" on an app (like OpenBot's, Pessoa3 30/10): the computer starts its server and lists its tools.
    enum AppCheck: Equatable { case checking, ok(Int), failed(String) }
    var appChecks: [String: AppCheck] = [:]
    func checkApp(_ id: String, after wait: Duration = .zero) {
        appChecks[id] = .checking
        Task {
            // Right after adding: botd sees the new app a moment later.
            try? await Task.sleep(for: wait)
            do { appChecks[id] = try await store.checkApp(id: id) }
            catch { appChecks[id] = .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription) }
        }
    }
    /// Updated just now: the card shows a green check for 2 seconds, then goes.
    var engineDone: [EngineInfo] = []
    /// While one updates: the percentage its CLI printed (none when it prints none), and when it began
    /// (the bar then fills by an estimate instead).
    var engineProgress: [String: Int] = [:]
    var engineUpdateStarted: [String: Date] = [:]
    private var updatedEngines: Set<String> = []
    var hiddenEngineUpdates = Set(UserDefaults.standard.stringArray(forKey: "hiddenEngineUpdates") ?? []) {
        didSet { UserDefaults.standard.set(Array(hiddenEngineUpdates.suffix(40)), forKey: "hiddenEngineUpdates") }
    }
    func hideEngineUpdate(_ e: EngineInfo) {
        if let u = e.update { hiddenEngineUpdates.insert("\(e.id)@\(u.latest)") }
    }
    /// Asks botd to run that CLI's own update; the new version shows with the next engine list.
    func updateEngine(_ e: EngineInfo) {
        guard let u = e.update, !updatingEngines.contains(e.id) else { return }
        updatingEngines.insert(e.id)
        engineUpdateStarted[e.id] = .now; engineProgress[e.id] = nil
        perform(undo: { self.updatingEngines.remove(e.id); self.engineProgress[e.id] = nil }) {
            try await self.store.updateEngine(id: e.id) { pct in
                Task { @MainActor in self.engineProgress[e.id] = max(pct, self.engineProgress[e.id] ?? 0) }
            }
            self.engineProgress[e.id] = 100
            self.engineDone.append(e)
            self.updatingEngines.remove(e.id)
            self.updatedEngines.insert("\(e.id)@\(u.latest)")
            try? await Task.sleep(for: .seconds(2))
            self.engineDone.removeAll { $0.id == e.id }
            self.engineProgress[e.id] = nil; self.engineUpdateStarted[e.id] = nil
        }
    }

    /// Pauses one Bot (what it's doing finishes; its queue waits) or resumes it.
    func setPaused(_ id: String, _ paused: Bool) {
        let before = bots[id]?.paused
        bots[id]?.paused = paused
        perform(undo: { self.bots[id]?.paused = before }) { try await self.store.setPaused(botId: id, paused: paused) }
    }
    /// Pins one thing on top of a Bot's Biblioteca, or takes it off (a page, a file, a link; painel de ideias, 26/10).
    func toggleLibraryPin(_ botId: String, _ item: String) {
        let before = bots[botId]?.libraryPins ?? []
        let after = before.contains(item) ? before.filter { $0 != item } : Array(([item] + before).prefix(50))
        bots[botId]?.libraryPins = after
        perform(undo: { self.bots[botId]?.libraryPins = before }) { try await self.store.setLibraryPins(botId: botId, pins: after) }
    }
    /// What waits in a Bot's queue, in the order it will run (your messages first, as claim_run does).
    func queue(of botId: String) -> [Run] {
        func mine(_ r: Run) -> Bool { r.triggerMessageId.flatMap { messages[$0] }?.authorKind == "user" }
        return runs.values.filter { $0.botId == botId && $0.status == "queued" && $0.intro != true }
            .sorted { (mine($0) ? 0 : 1, $0.createdAt) < (mine($1) ? 0 : 1, $1.createdAt) }
    }
    /// How long a queued task has waited: "agora", "há 3 min", "há 2 h".
    static func waitingFor(_ since: Date) -> String {
        let m = max(0, Int(Date().timeIntervalSince(since) / 60))
        return m < 1 ? "agora" : m < 60 ? "há \(m) min" : "há \(m / 60) h"
    }
    /// A queued task in words: whose message, or which routine.
    func queueTitle(_ run: Run) -> (symbol: String, title: String, detail: String?) {
        if let r = run.routineId, let routine = routines[r] { return ("clock", routine.name, "Rotina") }
        let trigger = run.triggerMessageId.flatMap { messages[$0] }
        let text = trigger.map { $0.body.replacingOccurrences(of: "\n", with: " ") }.flatMap { $0.isEmpty ? nil : $0 }
        let place = conversations[run.conversationId].map { $0.kind == "direct" ? nil : ($0.title ?? "Grupo") } ?? nil
        switch trigger?.authorKind {
        case "user": return ("person.fill", text ?? "Sua mensagem", place.map { "Sua mensagem em \($0)" } ?? "Sua mensagem")
        case "bot":
            let who = trigger?.authorBotId.flatMap { bots[$0]?.name } ?? "outro Bot"
            return ("bubble.left.and.bubble.right.fill", text ?? "Mensagem de \(who)", "De \(who)")
        default: return ("tray.full", "Tarefa", place)
        }
    }
    /// Opens a Bot's own chat (from the + picker or Cmd+K), showing it again if it was hidden.
    func openBot(_ id: String) {
        if bots[id]?.hidden == true { setHidden(id, false) }
        if let c = directConversation(of: id) { selectedConversationId = c.id }
    }
    /// A mascot ("m:shape:colour"). Picking one takes the photo off, so the mascot shows.
    func setAvatarSeed(_ id: String, _ seed: String) {
        let hadPhoto = bots[id]?.avatarUrl != nil
        let before = bots[id]
        bots[id]?.avatarSeed = seed
        bots[id]?.avatarUrl = nil
        perform(undo: { if let before { self.bots[id]?.avatarSeed = before.avatarSeed; self.bots[id]?.avatarUrl = before.avatarUrl } }) {
            try await self.store.setAvatar(botId: id, seed: seed, photo: hadPhoto ? "" : nil)
        }
    }
#if os(macOS)
    func setAvatarPhoto(_ id: String, from url: URL?) {
        guard let url else {
            bots[id]?.avatarUrl = nil
            perform { try await self.store.setAvatar(botId: id, seed: nil, photo: "") }
            return
        }
        guard let dataURL = Self.avatarDataURL(url) else { lastError = "Não consegui abrir essa imagem."; return }
        bots[id]?.avatarUrl = dataURL
        perform { try await self.store.setAvatar(botId: id, seed: nil, photo: dataURL) }
    }
    /// Square-crops and shrinks a picture to 256 px, as a PNG data URL (small enough for a row).
    nonisolated static func avatarDataURL(_ url: URL, side: CGFloat = 256) -> String? {
        guard let src = NSImage(contentsOf: url), let cg = src.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let w = CGFloat(cg.width), h = CGFloat(cg.height), s = min(w, h)
        guard let square = cg.cropping(to: CGRect(x: (w - s) / 2, y: (h - s) / 2, width: s, height: s)),
              let ctx = CGContext(data: nil, width: Int(side), height: Int(side), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(square, in: CGRect(x: 0, y: 0, width: side, height: side))
        guard let out = ctx.makeImage(), let png = NSBitmapImageRep(cgImage: out).representation(using: .png, properties: [:]) else { return nil }
        return "data:image/png;base64," + png.base64EncodedString()
    }
#endif

    // Shown at once, before the server echoes it back (a missed echo left the old model on screen until a restart).
    func rename(_ id: String, to name: String) {
        let before = bots[id]?.name
        bots[id]?.name = name
        perform(undo: { if let before, self.bots[id]?.name == name { self.bots[id]?.name = before } }) { try await self.store.renameBot(id: id, name: name) }
    }
    func setEngine(_ botId: String, _ engine: String?) {
        let before = bots[botId]?.model
        bots[botId]?.model = engine
        #if DEBUG
        if DemoData.on { return }
        #endif
        Task {
            do { try await store.setEngine(botId: botId, engine: engine); lastError = nil }
            catch {
                // Not saved: the picker shows what the Bot really uses, and says why.
                if bots[botId]?.model == engine { bots[botId]?.model = before }
                lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }
    /// The Bot's brain choice on this engine with one part changed (model or account), the rest kept.
    func brain(_ bot: Bot, engine: String, _ change: (inout BrainChoice) -> Void) -> String? {
        var c = BrainChoice(bot.model)
        if c.engine != engine { let reserve = c.reserve; c = BrainChoice(engine); c.reserve = reserve }
        change(&c)
        return c.raw
    }

    var engines: [EngineInfo] { health?.engines ?? [] }
    func engineLabel(_ id: String?) -> String {
        guard let id, id != "scripted", id != "offline" else { return id == "offline" ? "Agente desligado" : "Nenhum" }
        let choice = BrainChoice(id)
        let engine = engines.first { $0.id == choice.engine }
        let name = engine?.label ?? choice.engine ?? id
        guard let m = choice.model else { return name }
        return "\(name) · \(engine?.models?.first { $0.id == m }?.label ?? m)"
    }
    /// The engine a Bot thinks with now: its own choice, else the automatic one.
    /// The Bot's brain in a word or two, for its row in the list ("Opus", "Gemini 3.8 Flash"); nil on "Automático".
    func modelBadge(_ bot: Bot) -> String? {
        let c = BrainChoice(bot.model)
        guard let id = c.engine else { return nil }
        let e = engines.first { $0.id == id || id.hasPrefix($0.id + "/") }
        if let m = c.model { return e?.models?.first { $0.id == m }?.label ?? m }
        let label = e?.label ?? id
        return label.replacingOccurrences(of: "Claude Code", with: "Claude").components(separatedBy: " · ").last
    }
    /// The reserve brain's choice ("" for none), and setting it.
    func setReserve(_ bot: Bot, _ reserve: String?) {
        var c = BrainChoice(bot.model)
        if c.engine == nil { c.engine = health?.model }   // "Automático" gets pinned to what it is now
        c.reserve = reserve?.nilIfBlank
        setEngine(bot.id, c.raw)
    }
    func engine(of bot: Bot) -> EngineInfo? {
        let id = BrainChoice(bot.model).engine ?? health?.model
        return engines.first { $0.id == id }
    }
    func send(_ text: String, to conversationId: String) { send(text, attachments: [], to: conversationId) }

    /// A tap on a card (its buttons, Continuar, Fazer PDF): the Bot of that card gets it as your answer,
    /// and the chat doesn't show it as a message of yours.
    func sendAnswer(_ text: String, to conversationId: String, card: String, replyTo: String? = nil) {
        #if DEBUG
        if DemoData.on { return }
        #endif
        let to = replyRecipients(conversationId, text, replyTo: card) ?? calledRecipients(conversationId, text)
        perform { try await self.store.sendAnswer(conversationId: conversationId, body: text, clientId: UUID().uuidString, card: card, replyTo: replyTo, to: to) }
    }
    /// What you answered on a card with buttons, newest last (shown under it instead of in the chat).
    /// Before taps were marked (card_answer), the answer was a message of yours right after the card with
    /// the text of one of its buttons: that counts too.
    func cardAnswers(_ cardId: String, in conversationId: String) -> [String] {
        let msgs = thread(conversationId)
        var out = msgs.filter { $0.authorKind == "user" && $0.payload[snake: "card_answer"]?.string == cardId }.map(\.body)
        if out.isEmpty, let i = msgs.firstIndex(where: { $0.id == cardId }) {
            let replies = Self.widgetReplies(msgs[i].payload["html"]?.string ?? "")
            out = msgs[(i + 1)...].prefix(6).filter { $0.authorKind == "user" && replies.contains($0.body.trimmingCharacters(in: .whitespacesAndNewlines)) }.map(\.body)
        }
        return out
    }
    /// The texts a card's buttons send (bots.reply("…")).
    // Compiled once: the chat's grouping runs this for every card message on each pass.
    nonisolated(unsafe) private static let widgetReplyRegex = try? NSRegularExpression(pattern: #"bots\.reply\(\s*(["'`])(.+?)\1\s*\)"#)
    nonisolated static func widgetReplies(_ html: String) -> Set<String> {
        guard let re = widgetReplyRegex else { return [] }
        let ns = html as NSString
        return Set(re.matches(in: html, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range(at: 2)) })
    }
    /// Your old taps on a card (a message with a button's text right after it), out of the chat like the new ones.
    func hidingCardTaps(_ msgs: [Message]) -> [Message] {
        var replies: Set<String> = [], left = 0
        return msgs.filter { m in
            if m.kind == "widget" { replies = Self.widgetReplies(m.payload["html"]?.string ?? ""); left = 6; return true }
            left -= 1
            if left >= 0, m.authorKind == "user", m.kind == "text", !replies.isEmpty, replies.contains(m.body.trimmingCharacters(in: .whitespacesAndNewlines)) { return false }
            return true
        }
    }

    /// A message as a quote: who said it ("Você" for yours) and its text.
    func quote(of m: Message) -> (author: String, text: String) {
        (m.authorKind == "user" ? "Você" : m.authorBotId.flatMap { bots[$0]?.name } ?? "Bot", quoteText(m))
    }
    /// What a quote says: the text, or for a file, photo or video what it is ("📷 Foto", "📎 nome.pdf").
    func quoteText(_ m: Message) -> String {
        if Self.voiceNote(m) != nil { return m.body.isEmpty ? "🎤 Áudio" : "🎤 \(m.body)" }
        let files = m.kind == "file" ? [file(for: m)].compactMap { $0 } : attachments(for: m)
        let names = m.kind == "file" && files.isEmpty ? [m.body] : files.map(\.name)
        guard !names.isEmpty else { return m.kind == "voice" ? "🎤 Áudio" : m.body }
        let label: String
        if files.count == 1, let f = files.first {
            label = f.mime.hasPrefix("image/") ? "📷 Foto" : f.mime.hasPrefix("video/") ? "🎬 Vídeo" : "📎 \(f.name)"
        } else if names.count == 1 { label = "📎 \(names[0])" }
        else { label = "📎 \(names.count) arquivos" }
        return m.kind == "text" && !m.body.isEmpty ? "\(label) · \(m.body)" : label
    }
    /// The message yours replies to, quoted (nil if it isn't a reply or that message is gone).
    func replyQuote(_ m: Message) -> (author: String, text: String)? {
        guard let q = m.payload[snake: "reply_to"]?.string.flatMap({ messages[$0] }).map(quote(of:)) else { return nil }
        // "Citar": only the passage you quoted.
        if let excerpt = m.payload[snake: "reply_excerpt"]?.string, !excerpt.isEmpty { return (q.author, excerpt) }
        return q
    }
    /// A tap on a reply's quote: the conversation scrolls to the message it answers and flashes it.
    var jumpRequest: JumpRequest?
    struct JumpRequest: Equatable { let messageId: String; let at = Date() }
    func jump(toQuotedBy m: Message) {
        guard let id = m.payload[snake: "reply_to"]?.string, messages[id] != nil else { return }
        jumpRequest = JumpRequest(messageId: id)
    }
    /// "Citar" asked from a message's menu: the conversation puts it in the composer as a quote.
    var quoteRequest: QuoteRequest?
    struct QuoteRequest: Equatable { let message: Message; let excerpt: String; let at = Date() }
    /// Text, files, photos, videos and voice memos (yours or a Bot's) can be replied to; cards and lines can't.
    static func canReply(_ m: Message) -> Bool {
        guard m.status != "streaming" else { return false }
        switch m.kind {
        case "file", "voice": return true
        case "text": return !m.body.isEmpty || m.payload["attachments"] != nil
        default: return false
        }
    }

    /// Copies attachments into the Bot's workspace (anexos/), registers them, then sends.
    /// What's going up in each chat, and what didn't go (the row over the field: SendStateRow).
    struct FailedSend {
        let text: String; let attachments: [PendingAttachment]; let replyTo: String?; let excerpt: String?; let why: String
        /// A voice message that didn't go: Tentar de novo sends it again as one (Editar gives back its words and the audio as a file).
        var voice: VoiceRecording? = nil
    }
    var sendingFiles: [String: Int] = [:]
    /// Chats whose voice message is being written down (true) or going up (false), for the row over the field.
    var sendingVoice: [String: Bool] = [:]
    var failedSends: [String: FailedSend] = [:]
    /// A failure in words for the error states: never a raw "Auth session missing." or a URL error.
    nonisolated static func plainError(_ error: Error) -> String {
        let raw = ((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
        let s = raw.lowercased()
        if s.contains("session") || s.contains("jwt") || s.contains("401") { return "Sua sessão acabou. Saia e entre de novo no app." }
        if s.contains("offline") || s.contains("network") || s.contains("internet") || s.contains("timed out") || s.contains("conex") { return "Sem conexão agora. Veja a internet e tente de novo." }
        if s.contains("mac") || s.contains("agente") { return raw }
        return raw.count > 90 ? "O servidor não respondeu direito agora." : raw
    }
    func retrySend(_ conversationId: String) {
        guard let f = failedSends.removeValue(forKey: conversationId) else { return }
        if let voice = f.voice { sendVoice(voice, to: conversationId, replyTo: f.replyTo); return }
        send(f.text, attachments: f.attachments, to: conversationId, replyTo: f.replyTo, excerpt: f.excerpt)
    }
    func send(_ text: String, attachments: [PendingAttachment], to conversationId: String, replyTo: String? = nil, excerpt: String? = nil) {
        Task { await sendNow(text, attachments: attachments, to: conversationId, replyTo: replyTo, excerpt: excerpt) }
    }
    /// The same, waiting for it: false when it wasn't sent (the error is in the banner), so the
    /// composer can give you back what you wrote instead of losing it.
    @discardableResult
    func sendNow(_ text: String, attachments: [PendingAttachment], to conversationId: String, replyTo: String? = nil, excerpt: String? = nil) async -> Bool {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty || !attachments.isEmpty else { return true }
        #if DEBUG
        if DemoData.on { return true }
        #endif
        let botId = conversations[conversationId]?.botIds.first
        let clientId = UUID().uuidString
        // Replying to a Bot is like naming it; in a team, a message that names nobody answers whoever
        // just spoke to you (the leader otherwise).
        let to = replyRecipients(conversationId, body, replyTo: replyTo) ?? calledRecipients(conversationId, body)
        failedSends[conversationId] = nil
        sendingFiles[conversationId] = attachments.count
        defer { sendingFiles[conversationId] = nil }
        do {
            var sent: [Attachment] = []
            #if os(macOS)
            for item in attachments {
                let imported = try Self.importIntoWorkspace(item.url)
                let id = try await self.store.registerFile(name: item.name, localPath: imported.absolute, sizeBytes: imported.size,
                                                           mime: imported.mime, botId: botId, conversationId: conversationId)
                sent.append(Attachment(fileId: id, name: item.name, path: imported.relative, mime: imported.mime))
            }
            #else
            for item in attachments {
                sent.append(try await self.store.upload(fileAt: item.url, botId: botId, conversationId: conversationId))
            }
            #endif
            try await self.store.send(conversationId: conversationId, body: body, clientId: clientId, attachments: sent, replyTo: replyTo, excerpt: excerpt, to: to)
            lastError = nil
            #if os(iOS)
            donateShareSuggestion(conversationId)
            #endif
            return true
        } catch {
            // Over the field, with Tentar de novo and Editar (it used to be a banner at the top).
            failedSends[conversationId] = FailedSend(text: text, attachments: attachments, replyTo: replyTo, excerpt: excerpt,
                                                     why: AppModel.plainError(error))
            return false
        }
    }

    // MARK: voice messages (BotKitUI VoiceRecorder / VoiceMessage)

    /// The note a Bot reads when the device couldn't write the words down: the audio still goes (botd may hear it on the Mac).
    nonisolated static let unheardVoice = "[Mensagem de voz: não deu para transcrever no aparelho; o áudio está anexado.]"

    /// A message's voice note (payload.voice), when it is one.
    nonisolated static func voiceNote(_ m: Message) -> VoiceNote? {
        guard m.kind == "text", let v = m.payload["voice"], let data = try? JSONEncoder().encode(v) else { return nil }
        return try? JSONDecoder().decode(VoiceNote.self, from: data)
    }

    func sendVoice(_ rec: VoiceRecording, to conversationId: String, replyTo: String? = nil) {
        Task { await sendVoiceNow(rec, to: conversationId, replyTo: replyTo) }
    }
    /// Writes the words down on this device, sends the audio like any attachment, then the message: its words as the
    /// text (what the Bot reads), payload.voice for the player. False when it didn't go (it waits over the field).
    @discardableResult
    func sendVoiceNow(_ rec: VoiceRecording, to conversationId: String, replyTo: String? = nil) async -> Bool {
        #if DEBUG
        if DemoData.on { return true }
        #endif
        failedSends[conversationId] = nil
        sendingFiles[conversationId] = 1
        sendingVoice[conversationId] = true
        defer { sendingFiles[conversationId] = nil; sendingVoice[conversationId] = nil }
        let heard = await VoiceTranscriber.transcribe(rec.url)
        sendingVoice[conversationId] = false
        let body = heard ?? Self.unheardVoice
        let botId = conversations[conversationId]?.botIds.first
        // Said out loud like typed: a Bot named in it, or the one you reply to, answers.
        let to = replyRecipients(conversationId, body, replyTo: replyTo) ?? calledRecipients(conversationId, body)
        do {
            let att = try await uploadVoice(rec, botId: botId, conversationId: conversationId)
            keepVoice(rec.url, as: att)
            let note = VoiceNote(duration: rec.duration, peaks: rec.peaks, transcribed: heard != nil)
            let voice = (try? JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(note))) ?? [:]
            try await store.sendVoice(conversationId: conversationId, body: body, clientId: UUID().uuidString, attachment: att,
                                      voice: voice, transcript: heard, replyTo: replyTo, to: to)
            lastError = nil
            #if os(iOS)
            donateShareSuggestion(conversationId)
            #endif
            return true
        } catch {
            failedSends[conversationId] = FailedSend(text: heard ?? "", attachments: [PendingAttachment(url: rec.url)], replyTo: replyTo, excerpt: nil,
                                                     why: AppModel.plainError(error), voice: rec)
            return false
        }
    }

    /// Up to Storage on both devices (so the other one can play it too); a Mac without the cloud account keeps it in the workspace.
    private func uploadVoice(_ rec: VoiceRecording, botId: String?, conversationId: String) async throws -> Attachment {
        do { return try await store.upload(fileAt: rec.url, botId: botId, conversationId: conversationId) }
        catch StoreError.http(501, let why) {
            #if os(macOS)
            let imported = try Self.importIntoWorkspace(rec.url)
            let id = try await store.registerFile(name: rec.url.lastPathComponent, localPath: imported.absolute, sizeBytes: imported.size,
                                                  mime: imported.mime, botId: botId, conversationId: conversationId)
            return Attachment(fileId: id, name: rec.url.lastPathComponent, path: imported.relative, mime: imported.mime)
            #else
            throw StoreError.http(501, why)
            #endif
        }
    }

    /// Your own voice message plays at once, without downloading what you just sent: a copy is kept here (and on
    /// the Mac, where botd would fetch it, it is already in the workspace).
    private func keepVoice(_ url: URL, as att: Attachment) {
        let fm = FileManager.default
        let kept = Self.voiceCache.appending(path: "\(att.fileId).\(url.pathExtension)")
        try? fm.createDirectory(at: Self.voiceCache, withIntermediateDirectories: true)
        try? fm.removeItem(at: kept)
        try? fm.copyItem(at: url, to: kept)
        #if os(macOS)
        let local = att.path.hasPrefix("/") ? URL(fileURLWithPath: att.path) : Self.workspace.appending(path: att.path)
        if !fm.fileExists(atPath: local.path) {
            try? fm.createDirectory(at: local.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? fm.copyItem(at: url, to: local)
        }
        #endif
    }
    nonisolated static var voiceCache: URL { URL.cachesDirectory.appending(path: "Voz") }

    /// A voice message's audio to play: on this Mac's disk, the copy kept here, or downloaded once.
    func voiceAudio(_ m: Message) async -> URL? {
        guard let f = attachments(for: m).first(where: { $0.mime.hasPrefix("audio/") || ["m4a", "mp3", "aac", "wav", "caf"].contains(($0.name as NSString).pathExtension.lowercased()) })
        else { return nil }
        let fm = FileManager.default
        if fm.fileExists(atPath: f.localPath) { return URL(fileURLWithPath: f.localPath) }
        let ext = (f.name as NSString).pathExtension.isEmpty ? "m4a" : (f.name as NSString).pathExtension
        let kept = Self.voiceCache.appending(path: "\(f.id).\(ext)")
        if fm.fileExists(atPath: kept.path) { return kept }
        guard let path = f.storagePath, let data = try? await store.downloadFile(storagePath: path) else { return nil }
        try? fm.createDirectory(at: Self.voiceCache, withIntermediateDirectories: true)
        return (try? data.write(to: kept)) != nil ? kept : nil
    }

    /// Where botd runs the Bots (same default as botd's BOTD_WORKSPACE). On the iPhone it's only a name.
    #if os(macOS)
    static let workspace = FileManager.default.homeDirectoryForCurrentUser.appending(path: "BotComputer/workspace")
    #else
    static let workspace = URL(fileURLWithPath: "/BotComputer/workspace")
    #endif
    static let maxAttachmentBytes = 150 * 1024 * 1024
    /// What the iPhone sends (like Grok Bot 0.71.2): files up to 250 MB, videos up to 1 GB, 20 at once.
    static let maxUploadBytes = 250 * 1024 * 1024
    static let maxVideoBytes = 1024 * 1024 * 1024
    static let maxAttachments = 20
#if os(macOS)

    static func importIntoWorkspace(_ url: URL, into workspace: URL = workspace) throws -> (relative: String, absolute: String, size: Int, mime: String) {
        let size = (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        // Already in the Bot's folder (e.g. a lesson recorded on its computer): use it where it is.
        let base = workspace.standardizedFileURL.path + "/"
        if url.standardizedFileURL.path.hasPrefix(base) {
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            return (String(url.standardizedFileURL.path.dropFirst(base.count)), url.path, size, mime)
        }
        // On another disk (an external HD) or too big to copy: used where it is, by its full path; the Bot
        // runs on this Mac and reads it there. Copying refused anything over 150 MB, and a video from an
        // external drive is often more (Pessoa1, 19/10).
        if url.standardizedFileURL.path.hasPrefix("/Volumes/") || size > maxAttachmentBytes {
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            return (url.path, url.path, size, mime)
        }
        let dir = workspace.appending(path: "anexos")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = "\(UUID().uuidString.prefix(6).lowercased())-\(url.lastPathComponent)"
        let dest = dir.appending(path: name)
        try FileManager.default.copyItem(at: url, to: dest)
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        return ("anexos/\(name)", dest.path, size, mime)
    }
#endif


    /// Reactions on a message: the Bot's (badge on your messages) and yours (pills under its messages).
    func botReactions(on m: Message) -> [Reaction] { reactions.values.filter { $0.messageId == m.id && $0.byKind == "bot" }.sorted { $0.emoji < $1.emoji } }
    /// The Bots' reactions on a message, by emoji with who reacted (in the order they came).
    func botReactionGroups(on m: Message, except: String? = nil) -> [(emoji: String, names: [String])] {
        var out: [(emoji: String, names: [String])] = []
        for r in botReactions(on: m) where r.byBotId != except {
            let name = r.byBotId.flatMap { bots[$0]?.name } ?? "Bot"
            if let i = out.firstIndex(where: { $0.emoji == r.emoji }) { out[i].names.append(name) } else { out.append((r.emoji, [name])) }
        }
        return out
    }
    /// Every reaction on a message by emoji, yours as "Você" first: the pill on the bubble (WhatsApp's).
    func reactionGroups(on m: Message) -> [(emoji: String, names: [String])] {
        var out: [(emoji: String, names: [String])] = myReactions(on: m).map { ($0, ["Você"]) }
        for g in botReactionGroups(on: m) {
            if let i = out.firstIndex(where: { $0.emoji == g.emoji }) { out[i].names += g.names } else { out.append(g) }
        }
        return out
    }
    func myReactions(on m: Message) -> [String] { reactions.values.filter { $0.messageId == m.id && $0.byKind == "user" }.map(\.emoji).sorted() }
    func toggleReaction(_ m: Message, _ emoji: String) { perform { try await self.store.toggleReaction(messageId: m.id, emoji: emoji) } }

    func memories(of botId: String) -> [Memory] {
        let order = ["preference", "fact", "summary"]
        return memories.values.filter { $0.botId == botId }
            .sorted { (order.firstIndex(of: $0.kind) ?? 9, $0.createdAt) < (order.firstIndex(of: $1.kind) ?? 9, $1.createdAt) }
    }
    func addMemory(_ botId: String, kind: String, text: String) {
        let clean = oneLine(text)
        guard !clean.isEmpty else { return }
        perform { try await self.store.addMemory(botId: botId, kind: kind, text: String(clean.prefix(500))) }
    }
    func deleteMemory(_ id: String) { perform { try await self.store.deleteMemory(id: id) } }
    /// Several at once (the pile's delete, after its 8 s): together, and the ones that failed come back.
    func deleteMemories(_ ids: [String]) async -> [String] {
        await withTaskGroup(of: String?.self) { group in
            for id in ids { group.addTask { do { try await self.store.deleteMemory(id: id); return nil } catch { return id } } }
            var failed: [String] = []
            for await f in group { if let f { failed.append(f) } }
            return failed
        }
    }
    /// An edited memory: the new text is saved first and the old one goes only after that (it used
    /// to be deleted, then added again, and a failed add lost it). Empty text changes nothing.
    func editMemory(_ m: Memory, text: String) {
        let clean = String(oneLine(text).prefix(500))
        guard !clean.isEmpty, clean != m.text else { return }
        perform {
            try await self.store.addMemory(botId: m.botId, kind: m.kind, text: clean)
            try await self.store.deleteMemory(id: m.id)
        }
    }

    // MARK: connectors

    var connectorList: [Connector] { connectors.values.sorted { $0.createdAt < $1.createdAt } }

    /// Adds a connector; the token (if any) is saved on this Mac only.
    func addConnector(_ draft: ConnectorDraft, secret: String?) {
        Task { await addConnectorNow(draft, secret: secret) }
    }
    /// The connection and its token, both or neither: a token that can't be saved takes the
    /// connection away again (it stayed as "Adicionado" with no token). False when it didn't go.
    @discardableResult
    func addConnectorNow(_ draft: ConnectorDraft, secret: String?) async -> Bool {
        #if DEBUG
        if DemoData.on { return true }
        #endif
        do {
            let id = try await store.addConnector(draft)
            #if os(macOS)
            if let secret, !secret.isEmpty {
                do { try ConnectorSecrets.save(secret, for: id) }
                catch { try? await store.deleteConnector(id: id); throw error }
            }
            #endif
            lastError = nil
            // Tested as soon as it's saved, so a refused token shows now, not when a Bot can't find its tools.
            if draft.kind == "mcp" { checkApp(id, after: .seconds(2)) }
            return true
        } catch {
            lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return false
        }
    }
    /// From the iPhone: the connection in the database, its token to the Mac. If the token can't
    /// get there (the Mac is off), the connection is removed again, never left half-done.
    /// Fills a sign-in card (nil dismisses it): the values go straight to the page on the Bot's screen.
    func answerLogin(_ m: Message, values: [String: String]?) async throws {
        try await store.sendLogin(messageId: m.id, values: values)
    }
    /// A message sent for you, still waiting its 10 s (relay_send): until when Desfazer works.
    static func sentUndo(_ m: Message) -> Date? {
        guard let s = m.payload[snake: "sent_undo"]?.object?["until"]?.string else { return nil }
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s)
    }
    func undoSend(_ m: Message) { Task { try? await answerLogin(m, values: ["undo": "1"]) } }
    /// A key card answered (nil: Agora não). Nil back when it reached the Mac, or what went wrong.
    /// Aceitar or Agora não on a Bot's rule card: the change goes to your rules (as in Ajustes › Aprovações),
    /// then the card folds. The Bot isn't woken: it already said the change waits for you.
    func answerRuleProposal(_ m: Message, accept: Bool) async -> String? {
        guard let p = Self.ruleProposal(m), p.status == .pending, case .object(var r)? = m.payload["rule_proposal"] else { return nil }
        if accept {
            guard !rulesUnread else { return "Suas regras ainda não foram lidas; tente de novo em instantes." }
            var rules = reviewRules
            func change(_ list: [String]) -> [String] {
                var l = list.filter { $0.caseInsensitiveCompare(p.replaces ?? "") != .orderedSame }
                if p.remove { l.removeAll { $0.caseInsensitiveCompare(p.rule) == .orderedSame } }
                else if !l.contains(where: { $0.caseInsensitiveCompare(p.rule) == .orderedSame }) { l.append(p.rule) }
                return l
            }
            switch p.kind {
            case .allow: rules.allow = change(rules.allow)
            case .ask: rules.ask = change(rules.ask)
            case .policy:
                let lines = (rules.policy ?? "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                rules.policy = change(lines).joined(separator: "\n")
            }
            setReviewRules(rules)
        }
        r["status"] = .string(accept ? "accepted" : "declined")
        var payload = m.payload
        payload["rule_proposal"] = .object(r)
        messages[m.id]?.payload = payload
        do { try await store.updateMessage(id: m.id, body: nil, payload: payload); return nil }
        catch { messages[m.id]?.payload = m.payload; return (error as? LocalizedError)?.errorDescription ?? error.localizedDescription }
    }
    func answerKey(_ m: Message, value: String?) async -> String? {
        do { try await store.sendKey(messageId: m.id, value: value); return nil }
        catch { return (error as? LocalizedError)?.errorDescription ?? error.localizedDescription }
    }
    func connectFromPhone(_ draft: ConnectorDraft, secret: String?) async throws {
        let id = try await store.addConnector(draft)
        guard let secret, !secret.isEmpty else { return }
        do { try await store.sendConnectorSecret(connectorId: id, secret: secret) }
        catch {
            // Taken away again; if even that fails, said, so a connection without its token isn't left looking connected.
            do { try await store.deleteConnector(id: id) }
            catch { throw StoreError.said("O token não chegou ao Mac, e a conexão ficou sem ele. Apague \(draft.name) em Apps conectados e conecte de novo com o Mac ligado.") }
            throw error
        }
    }
    func setConnectorEnabled(_ c: Connector, _ on: Bool) {
        let before = connectors[c.id]?.status
        connectors[c.id]?.status = on ? "connected" : "disabled"
        perform(undo: { if let before { self.connectors[c.id]?.status = before } }) { try await self.store.updateConnector(id: c.id, status: on ? "connected" : "disabled", approval: nil) }
    }
    func updateConnectorConfig(_ c: Connector, config: [String: JSONValue]) {
        let before = connectors[c.id]?.config
        connectors[c.id]?.config = config
        perform(undo: { if let before, self.connectors[c.id]?.config == config { self.connectors[c.id]?.config = before } }) { try await self.store.updateConnectorConfig(id: c.id, config: config) }
    }
    /// How a connected app is used: "ask" (every action asks), "auto" (reading runs on its own,
    /// changes ask) or "free" (nothing asks).
    static let connectorApprovals: [(id: String, label: String, short: String)] = [
        ("ask", "Sempre pergunta", "pergunta antes"), ("auto", "Pergunta só o que muda", "pergunta só o que muda"), ("free", "Livre", "livre"),
    ]
    static func approvalShort(_ id: String) -> String { connectorApprovals.first { $0.id == id }?.short ?? "pergunta antes" }
    func setConnectorApproval(_ c: Connector, _ mode: String) {
        let before = connectors[c.id]?.approval
        connectors[c.id]?.approval = mode
        perform(undo: { if let before, self.connectors[c.id]?.approval == mode { self.connectors[c.id]?.approval = before } }) { try await self.store.updateConnector(id: c.id, status: nil, approval: mode) }
    }
    /// Whether a Bot uses an app: every app, unless you turned it off for that Bot (config.off_for).
    static func offFor(_ c: Connector) -> [String] {
        if case .array(let ids)? = c.config["off_for"] { return ids.compactMap { if case .string(let s) = $0 { s } else { nil } } }
        return []
    }
    func botUses(_ c: Connector, _ botId: String) -> Bool { !Self.offFor(c).contains(botId) }
    func setBotUses(_ c: Connector, _ botId: String, _ on: Bool) {
        var ids = Self.offFor(c).filter { $0 != botId }
        if !on { ids.append(botId) }
        var config = connectors[c.id]?.config ?? c.config
        config["off_for"] = ids.isEmpty ? nil : .array(ids.map { .string($0) })
        updateConnectorConfig(c, config: config)
    }
    // MARK: teams (a leader, roles, a board and a knowledge base: migration 0031)

    /// Bots whose chat lives in a folder's section. A team's Bots aren't hidden in it any more: like WhatsApp, the
    /// team is one chat and its Bots are chats of their own in the list too (Alex, 30/10).
    var nestedBotIds: Set<String> {
        Set(conversations.values.filter(\.isFolder).flatMap(\.botIds)).subtracting([primaryBot?.id].compactMap { $0 })
    }
    /// Your folders, by name.
    var folders: [Conversation] {
        conversations.values.filter(\.isFolder).sorted { ($0.title ?? "").localizedStandardCompare($1.title ?? "") == .orderedAscending }
    }
    func folder(of botId: String) -> Conversation? { folders.first { $0.botIds.contains(botId) } }
    /// A team lives in a folder when all its Bots do (Alex, 28/10: teams couldn't go into a folder).
    /// Nothing new is saved: putting a team in a folder is putting its Bots there.
    func folder(ofTeam team: Conversation) -> Conversation? {
        guard team.isTeam, !team.botIds.isEmpty else { return nil }
        let bots = Set(team.botIds).subtracting([primaryBot?.id].compactMap { $0 })
        guard !bots.isEmpty else { return nil }
        return folders.first { bots.isSubset(of: Set($0.botIds)) }
    }
    /// Your own teams (not a colleague's group), as the list shows them: for Nova pasta and Mover para.
    var ownTeams: [Conversation] {
        sidebarTop.filter { $0.isGroup && !$0.conversation.isFolder && !isGuest($0.id) }.map(\.conversation)
    }
    /// Moves a team into a folder: all its Bots (the main Bot stays where it is).
    func moveTeamToFolder(_ team: Conversation, _ folderId: String) {
        for b in team.botIds where b != primaryBot?.id { moveToFolder(b, folderId) }
    }
    func removeTeamFromFolder(_ team: Conversation, _ folderId: String) {
        for b in team.botIds where b != primaryBot?.id { removeFromFolder(b, folderId) }
    }
    /// "Focar nesta pasta": the other folders leave the list until you show them again.
    var focusFolder: String? = UserDefaults.standard.string(forKey: "focusFolder") {
        didSet { UserDefaults.standard.set(focusFolder, forKey: "focusFolder") }
    }
    // MARK: servers (Alex, 12/11): every folder is a server. Its name is the folder's title, its context the team's
    // about, its icon and colour in the team JSON (no migration). Opening one in the rail (or the iPhone's switcher) is
    // focusFolder: the list shows only its channels and Bots.

    /// The server open now, if any.
    var openServer: Conversation? { focusFolder.flatMap { conversations[$0] }.flatMap { $0.isFolder ? $0 : nil } }
    /// Whether a list item belongs to a server: a Bot in it, or a channel whose Bots all are.
    /// In no server: what the DMs (the rail's first tile, the iPhone's DMs tab) show.
    func inNoServer(_ item: SidebarItem) -> Bool { !folders.contains { inServer(item, $0.id) } }
    func inServer(_ item: SidebarItem, _ serverId: String) -> Bool {
        item.isGroup ? folder(ofTeam: item.conversation)?.id == serverId : conversations[serverId]?.botIds.contains(item.bot.id) == true
    }
    /// A server as the rail and the switcher draw it: its tile, what's new and how many wait on you in it.
    func serverEntry(_ f: Conversation) -> ServerEntry {
        let items = sidebar.filter { !$0.conversation.isFolder && inServer($0, f.id) && !(!$0.isGroup && $0.bot.id == primaryBot?.id) }
        return ServerEntry(serverId: f.id, name: f.title ?? "Pasta", glyph: ServerLook.glyph(icon: f.team?.icon, title: f.title),
                           hue: ServerLook.hue(f.team?.hue, id: f.id), about: f.team?.about, photo: ServerLook.photo(f.team?.photo),
                           unread: items.contains { $0.unread }, waiting: items.filter { $0.waiting != nil }.count)
    }
    /// DMs (what's in no server) and every server, in the rail's order.
    var serverEntries: [ServerEntry] {
        let servers = folders
        let loose = sidebar.filter { item in !item.conversation.isFolder && !servers.contains { inServer(item, $0.id) } }
        return [ServerEntry.all(unread: loose.contains { $0.unread }, waiting: loose.filter { $0.waiting != nil }.count)] + servers.map(serverEntry)
    }
    /// Opens a server (nil: the DMs, what's in no server).
    func openServer(_ id: String?) { focusFolder = id }
    /// Novo servidor: a folder with its icon, colour and context, and the Bots it starts with (none is fine).
    func createServer(name: String, icon: String, photo: String? = nil, hue: Int, about: String, botIds: [String]) {
        let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let info = TeamInfo(about: about.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank, folder: true, icon: ServerLook.cleanIcon(icon).nilIfBlank, hue: hue, photo: ServerLook.photo(photo))
        perform {
            let id = try await self.store.createFolder(title: title.isEmpty ? "Servidor" : title, botIds: botIds)
            try await self.store.setTeam(conversationId: id, leaderBotId: nil, team: info)
            for f in self.folders where f.id != id { for b in botIds where f.botIds.contains(b) { try await self.store.removeFolderMember(conversationId: f.id, botId: b) } }
            await MainActor.run { self.focusFolder = id }
        }
    }
    /// Editar servidor: its name, icon, colour and context; its Bots, channels and the rest of its team JSON stay.
    func editServer(_ f: Conversation, name: String, icon: String, photo: String? = nil, hue: Int, about: String) {
        let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty, title != f.title { renameGroup(f.id, title) }
        var info = conversations[f.id]?.team ?? TeamInfo()
        info.folder = true
        info.icon = ServerLook.cleanIcon(icon).nilIfBlank
        info.hue = hue
        info.photo = ServerLook.photo(photo)
        info.about = about.trimmingCharacters(in: .whitespacesAndNewlines).nilIfBlank
        let before = conversations[f.id]?.team
        conversations[f.id]?.team = info
        perform(undo: { self.conversations[f.id]?.team = before }) {
            try await self.store.setTeam(conversationId: f.id, leaderBotId: f.leaderBotId, team: info)
        }
    }

    /// A folder with these Bots (one is enough); they leave the top of the list and live inside it.
    func createFolder(name: String, botIds: [String]) {
        let title = name.trimmingCharacters(in: .whitespaces)
        perform {
            let id = try await self.store.createFolder(title: title.isEmpty ? "Pasta" : title, botIds: botIds)
            try await self.store.setTeam(conversationId: id, leaderBotId: nil, team: TeamInfo(folder: true))
            // A Bot lives in one folder: it leaves the others.
            for f in self.folders where f.id != id { for b in botIds where f.botIds.contains(b) { try await self.store.removeFolderMember(conversationId: f.id, botId: b) } }
        }
    }
    func moveToFolder(_ botId: String, _ folderId: String) {
        // In the list right away, so a Bot dropped on a folder slides there (Alex, 30/10); back if the server says no.
        let before = folders.map { ($0.id, $0.botIds) }
        if conversations[folderId]?.botIds.contains(botId) == false { conversations[folderId]?.botIds.append(botId) }
        for f in folders where f.id != folderId { conversations[f.id]?.botIds.removeAll { $0 == botId } }
        // Into the new folder first: if that fails, it stays where it was (it used to leave the old one first).
        perform(undo: { for (id, bots) in before { self.conversations[id]?.botIds = bots } }) {
            try await self.store.addGroupMember(conversationId: folderId, botId: botId)
            // The folders as they were: the list already took it out of them.
            for (id, bots) in before where id != folderId && bots.contains(botId) { try await self.store.removeFolderMember(conversationId: id, botId: botId) }
        }
    }
    func removeFromFolder(_ botId: String, _ folderId: String) {
        conversations[folderId]?.botIds.removeAll { $0 == botId }
        perform(undo: { if self.conversations[folderId]?.botIds.contains(botId) == false { self.conversations[folderId]?.botIds.append(botId) } }) {
            try await self.store.removeFolderMember(conversationId: folderId, botId: botId)
        }
    }
    /// The list without the Bots that live in a folder's section.
    var sidebarTop: [SidebarItem] {
        let nested = nestedBotIds
        let focus = focusFolder.flatMap { conversations[$0]?.isFolder == true ? $0 : nil }
        return sidebar.filter {
            if $0.conversation.isFolder, let focus, $0.id != focus { return false }
            return $0.isGroup || !nested.contains($0.bot.id)
        }
    }
    /// The list in sections, like Grok's Bots: what you pinned (shown big on top), Equipes, one
    /// section per folder (its Bots inside, "Nenhuma conversa" when empty: the categories), and the
    /// Bots in none ("Sem pasta"; "Bots", or "Sem equipe" with teams, when there are no folders).
    struct ListSection: Identifiable { let id: String; let title: String; let items: [SidebarItem]; var folder: Conversation? = nil }
    /// The sections' order you chose (Mover para cima/baixo); sections not in it keep their place after.
    var sectionOrder: [String] = UserDefaults.standard.stringArray(forKey: "sectionOrder") ?? [] {
        didSet { UserDefaults.standard.set(sectionOrder, forKey: "sectionOrder") }
    }
    /// Moves a section one place up (-1) or down (+1) among those shown.
    func moveSection(_ id: String, by step: Int) {
        let shown = listSections.sections.map(\.id)
        guard let i = shown.firstIndex(of: id), shown.indices.contains(i + step) else { return }
        var next = shown
        next.swapAt(i, i + step)
        // Keep the place of sections not shown now (another folder in focus, Equipes when there are none).
        sectionOrder = next + sectionOrder.filter { !next.contains($0) }
    }
    /// A section dragged onto another: it takes that one's place, the others shift (Alex, 30/10).
    func placeSection(_ id: String, at target: String) {
        var shown = listSections.sections.map(\.id)
        guard id != target, let from = shown.firstIndex(of: id), let to = shown.firstIndex(of: target) else { return }
        shown.remove(at: from)
        shown.insert(id, at: to)
        sectionOrder = shown + sectionOrder.filter { !shown.contains($0) }
    }
    func canMoveSection(_ id: String, by step: Int) -> Bool {
        let shown = listSections.sections.map(\.id)
        guard let i = shown.firstIndex(of: id) else { return false }
        return shown.indices.contains(i + step)
    }
    var listSections: (pinned: [SidebarItem], sections: [ListSection]) {
        let top = sidebarTop
        let order = Dictionary(sidebar.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { a, _ in a })
        let focus = focusFolder.flatMap { conversations[$0]?.isFolder == true ? $0 : nil }
        let shownFolders = folders.filter { focus == nil || $0.id == focus }
        // A folder holds its teams (all their Bots in it) and the rest of its Bots, each once.
        let teamsIn = Dictionary(grouping: top.filter { $0.isGroup && !$0.conversation.isFolder }.compactMap { t in folder(ofTeam: t.conversation).map { ($0.id, t) } }, by: \.0)
            .mapValues { $0.map(\.1) }
        let inFolders = shownFolders.map { f -> (Conversation, [SidebarItem]) in
            let teams = teamsIn[f.id] ?? []
            let bots = f.botIds.compactMap { memberItem($0) }
            return (f, (teams + bots).sorted { (order[$0.id] ?? .max) < (order[$1.id] ?? .max) })
        }
        // Pinned from anywhere (a team's member, a folder's Bot): it goes on top.
        // With no server open (DMs) only what's in no server: no "Tudo" mixing every server's (Alex, 13/11).
        let pinned = sidebar.filter { item in
            item.pinned && !item.conversation.isFolder && (focus.map { inServer(item, $0) } ?? inNoServer(item))
        }
        let isPinned = Set(pinned.map(\.id))
        var out: [ListSection] = []
        let groups = top.filter { $0.isGroup && !$0.conversation.isFolder && !isPinned.contains($0.id) && folder(ofTeam: $0.conversation) == nil }
        if !groups.isEmpty && focus == nil { out.append(ListSection(id: "groups", title: "Equipes", items: groups)) }
        for (f, items) in inFolders { out.append(ListSection(id: "folder-\(f.id)", title: f.title ?? "Pasta", items: items.filter { !isPinned.contains($0.id) }, folder: f)) }
        let loose = top.filter { !$0.isGroup && !isPinned.contains($0.id) }
        if !loose.isEmpty && focus == nil {
            let title = folders.isEmpty ? (top.contains(where: \.conversation.isLed) ? "Sem equipe" : "Bots") : "Sem servidor"
            out.append(ListSection(id: "bots", title: title, items: loose))
        }
        let rank = Dictionary(sectionOrder.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        let natural = Dictionary(out.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { a, _ in a })
        out.sort { (rank[$0.id] ?? .max, natural[$0.id]!) < (rank[$1.id] ?? .max, natural[$1.id]!) }
        return (pinned, out)
    }
    /// The filters over the list, on the Mac and the iPhone: Todos · Não lidas · Equipes · Bots (Rotinas
    /// isn't shown now; it stays for a saved choice from before). One way to look at the list at a time, instead of pinned, teams and
    /// folders all at once with a Bot showing up twice (Pessoa1 and Alex, 22/10).
    enum ListFilter: String, CaseIterable { case all = "Todos", unread = "Não lidas", teams = "Equipes", bots = "Bots", routines = "Rotinas"
        /// What the chip says: group conversations are channels now (12/11). The raw value stays, it's a saved choice.
        var label: String { self == .teams ? "Canais" : rawValue }
    }
    /// Channels (Alex, 12/11: "seria bom ter isso de canais também"): every group conversation that isn't a folder,
    /// on top of Todos in a section of its own. One in a folder stays in that folder's section; a pinned one is on top.
    var channelItems: [SidebarItem] {
        // A server open: its own channels are the Canais (Discord's text channels).
        if openServer != nil { return flatList.filter { $0.isGroup } }
        let inFolders = Set(listSections.sections.filter { $0.folder != nil }.flatMap { $0.items.map(\.id) })
        return flatList.filter { $0.isGroup && !$0.conversation.isFolder && !inFolders.contains($0.id) }
    }
    /// A channel's line beside its name: its topic, or who's in it ("Com Leon e Bia", "Com Leon, Bia e mais 3").
    nonisolated static func channelTopic(_ c: Conversation, _ members: [Bot]) -> String? {
        if let about = c.team?.about?.trimmingCharacters(in: .whitespacesAndNewlines), !about.isEmpty { return about }
        let names = members.map(\.name)
        switch names.count {
        case 0: return nil
        case 1: return "Com \(names[0])"
        case 2: return "Com \(names[0]) e \(names[1])"
        case 3: return "Com \(names[0]), \(names[1]) e \(names[2])"
        default: return "Com \(names[0]), \(names[1]) e mais \(names.count - 2)"
        }
    }
    /// Who's working in a channel now, for the light behind its row (its colour).
    func workingSeed(_ item: SidebarItem) -> String? {
        guard item.working else { return nil }
        // A grey Bot's light is invisible on a light page (Alex, 13/11: "não tá brilhando" with Nara working): a coloured
        // one working there first, then any working one.
        let working = item.members.filter { activeRun(botId: $0.id, in: item.id) != nil }
        return (working.first { BotHue.index(for: $0.avatarSeed) != 7 } ?? working.first ?? item.members.first)?.avatarSeed
    }
    /// Everything once, most recent first: no folders; a team is one row and its Bots are rows of their own,
    /// like WhatsApp's groups and contacts (Alex, 30/10); what's pinned is on top already.
    var flatList: [SidebarItem] {
        let focus = focusFolder.flatMap { conversations[$0]?.isFolder == true ? conversations[$0] : nil }
        return sidebar.filter {
            guard !$0.conversation.isFolder, !$0.pinned else { return false }
            if let focus, !$0.isGroup, !focus.botIds.contains($0.bot.id) { return false }
            // A server open: only its channels (all their Bots in it) too.
            if let focus, $0.isGroup, folder(ofTeam: $0.conversation)?.id != focus.id { return false }
            return true
        }
    }
    /// Todos with your folders back as sections, like the Bots tab: each folder's name folds its teams and Bots,
    /// then the rest (Alex, 29/10: a folder had become a row; it's a section). Without folders, one list.
    func withFolders(_ flat: [SidebarItem]) -> [ListSection] {
        let folders = listSections.sections.filter { $0.folder != nil }
        guard !folders.isEmpty else { return [ListSection(id: "all", title: "", items: flat)] }
        let inside = Set(folders.flatMap { $0.items.map(\.id) })
        let rest = flat.filter { !inside.contains($0.id) && !$0.conversation.isFolder }
        return folders + (rest.isEmpty ? [] : [ListSection(id: "all", title: "Sem servidor", items: rest)])
    }
    func isUnread(_ item: SidebarItem) -> Bool {
        item.unread || item.waiting != nil
    }
    /// What a filter shows under the pinned ones. Only Bots has sections: one per folder, then Sem pasta.
    func listRows(_ filter: ListFilter) -> [ListSection] {
        let flat = flatList
        switch filter {
        case .all:
            // A server open: its channels on top, then its Bots under "Bots" (the server's name is the header already).
            if let server = openServer {
                return [ListSection(id: "server-bots", title: "Bots", items: flat.filter { !$0.isGroup }, folder: server)]
            }
            // No server open: the DMs, only what's in no server — its channels on top (channelItems), then the chats
            // with Bots and people. The servers' own stay in their servers (Alex, 13/11: "Tudo" mixed them all).
            let channels = Set(channelItems.map(\.id))
            return [ListSection(id: "all", title: "Mensagens diretas", items: flat.filter { !channels.contains($0.id) && inNoServer($0) })]
            return withFolders(flat.filter { !channels.contains($0.id) }).map {
                // The Bots in no folder are "Bots", with folders or without ("Sem servidor" split it by server; Alex, 13/11).
                $0.id == "all" && !$0.items.isEmpty ? ListSection(id: "all", title: "Bots", items: $0.items) : $0
            }
        case .unread: return [ListSection(id: "unread", title: "", items: flat.filter(isUnread))]
        case .teams: return [ListSection(id: "teams", title: "", items: flat.filter(\.isGroup))]
        case .routines: return [ListSection(id: "routines", title: "", items: flat.filter { !$0.isGroup && !routines(of: $0.bot.id).isEmpty })]
        case .bots:
            // Only Bots here: a folder's teams stay in Todos and Equipes (Alex, 29/10), and a folder of only teams leaves.
            var sections = listSections.sections.filter { $0.id != "groups" }.compactMap { sec -> ListSection? in
                guard sec.folder != nil else { return sec }
                let bots = sec.items.filter { !$0.isGroup }
                return bots.isEmpty && !sec.items.isEmpty ? nil : ListSection(id: sec.id, title: sec.title, items: bots, folder: sec.folder)
            }
            // Teams' leaders have a section of their own, made by the app: "Líderes" (Alex had made one by
            // hand, 22/10). A folder you named Líderes takes them in instead of a second section.
            let leaders = Set(conversations.values.filter(\.isLed).compactMap(\.leaderBotId))
            if let i = sections.firstIndex(where: { $0.id == "bots" }) {
                let lead = sections[i].items.filter { !$0.isGroup && leaders.contains($0.bot.id) }
                if !lead.isEmpty {
                    sections[i] = ListSection(id: "bots", title: sections[i].title, items: sections[i].items.filter { !lead.map(\.id).contains($0.id) })
                    if sections[i].items.isEmpty { sections.remove(at: i) }
                    let fold: (String) -> String = { $0.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) }
                    if let j = sections.firstIndex(where: { $0.folder != nil && fold($0.title) == "lideres" }) {
                        sections[j] = ListSection(id: sections[j].id, title: sections[j].title, items: sections[j].items + lead, folder: sections[j].folder)
                    } else {
                        sections.insert(ListSection(id: "leaders", title: "Líderes", items: lead), at: 0)
                    }
                }
            }
            // Only loose Bots: no header over them under the Bots filter.
            if sections.count == 1, sections[0].id == "bots" { return [ListSection(id: "bots", title: "", items: sections[0].items)] }
            return sections.map { $0.id == "bots" ? ListSection(id: "bots", title: "Sem servidor", items: $0.items) : $0 }
        }
    }
    /// How many are unread, for "Não lidas 3".
    var unreadCount: Int { flatList.filter(isUnread).count + sidebar.filter { $0.pinned && isUnread($0) }.count }
    /// Whether this Bot leads a team (the yellow star on its avatar in the lists).
    func leadsTeam(_ botId: String) -> Bool { conversations.values.contains { $0.isLed && $0.leaderBotId == botId } }
    /// A member's own chat as a list item (unread, waiting…), for its row inside the team.
    func memberItem(_ botId: String) -> SidebarItem? {
        cachedList().byBot[botId]
    }
    /// In a group, what each Bot is doing, in one line: they speak one at a time, so the first is
    /// working and the others wait their turn; and who is on the Bots' computer.
    /// "Agora" in a team's panel: each member, what it's doing (its plan's step, or its last step) and since when,
    /// who it's waiting for, and its task on the board. To see where the team is at a glance (Alex, 28/10).
    struct MemberNow: Identifiable {
        let bot: Bot
        let state: String
        enum Kind { case working, queued, waitingYou, waitingBot, free }
        let kind: Kind
        let since: Date?
        let task: String?
        var id: String { bot.id }
    }
    /// The team's Lições note (botd teams.ts LESSONS): one line per mistake learned from, "- 28/10 · Otto: …".
    func lessonsNote(_ c: Conversation) -> TeamItem? { teamItems(c.id, kind: "note").first { $0.title.lowercased() == "lições" } }
    /// Its lines, without the dash, newest last.
    func lessons(_ c: Conversation) -> [String] {
        (lessonsNote(c)?.body ?? "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { $0.hasPrefix("- ") }.map { String($0.dropFirst(2)) }
    }
    func teamNow(_ c: Conversation) -> [MemberNow] {
        let tasks = teamItems(c.id, kind: "task")
        let msgs = thread(c.id)
        return members(c).map { b in
            let task = tasks.first { $0.assigneeBotId == b.id && $0.status == "doing" }?.title
                ?? tasks.first { $0.assigneeBotId == b.id && $0.status == "todo" }.map { "A seguir: \($0.title)" }
            if let run = activeRun(botId: b.id, in: c.id) {
                if run.status == "waiting_user" { return MemberNow(bot: b, state: "Esperando você", kind: .waitingYou, since: nil, task: task) }
                if run.status == "queued" { return MemberNow(bot: b, state: "Na fila", kind: .queued, since: nil, task: task) }
                let doing = activity(run, in: c.id).map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Trabalhando"
                return MemberNow(bot: b, state: doing, kind: .working, since: run.startedAt ?? run.createdAt, task: task)
            }
            // It ended its turn waiting for teammates (botd team.ts waiting_for) and hasn't spoken since.
            if let last = msgs.last(where: { $0.authorBotId == b.id && $0.authorKind == "bot" && $0.kind == "text" }),
               case .array(let ids)? = last.payload[snake: "waiting_for"] {
                let names = ids.compactMap { $0.string.flatMap { bots[$0]?.name } }
                if !names.isEmpty { return MemberNow(bot: b, state: "Esperando " + BotThinking.names(names), kind: .waitingBot, since: last.createdAt, task: task) }
            }
            return MemberNow(bot: b, state: "Livre", kind: .free, since: nil, task: task)
        }
    }

    static func groupActivity(_ working: [(Bot, Run)]) -> String {
        let ordered = working.sorted { ($0.1.status == "queued" ? 1 : 0, $0.1.createdAt) < ($1.1.status == "queued" ? 1 : 0, $1.1.createdAt) }
        var parts: [String] = []
        for (i, (b, r)) in ordered.enumerated() {
            if r.status == "queued" { parts.append("\(b.name) na fila"); continue }
            if i > 0 { parts.append("\(b.name) esperando a vez"); continue }
            #if os(macOS)
            let screen = ComputerModel.hasScreen(b.id) ? ComputerModel.screen(of: b.id) : nil
            parts.append(screen.map { "\(b.name) trabalhando, no computador (tela \($0))" } ?? "\(b.name) trabalhando…")
            #else
            parts.append("\(b.name) trabalhando…")
            #endif
        }
        return parts.joined(separator: " · ")
    }
    /// Bots that match a search, best first: name starting with it, name containing it (accents,
    /// hyphens and spaces don't matter: "vice" finds "Vice-Chefe"), then role or job.
    func searchBots(_ query: String) -> [Bot] {
        let q = Self.searchKey(query)
        let all = myBots.sorted { $0.createdAt < $1.createdAt }
        guard !q.isEmpty else { return all }
        func rank(_ b: Bot) -> Int? {
            let n = Self.searchKey(b.name)
            if n.hasPrefix(q) { return 0 }
            if n.contains(q) { return 1 }
            if Self.searchKey(b.label ?? "").contains(q) { return 2 }
            if Self.searchKey(b.description).contains(q) { return 3 }
            return nil
        }
        return all.compactMap { b in rank(b).map { (b, $0) } }.sorted { $0.1 < $1.1 }.map(\.0)
    }
    static func searchKey(_ s: String) -> String {
        s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).filter { $0.isLetter || $0.isNumber }
    }
    /// Replying to a Bot's message in a group or team counts as an @ to it: it answers (with anyone else
    /// you named). Before, a team sent it to whoever spoke last and a big group to its coordinator, so
    /// the Bot you replied to never even got the message. "Pessoal, …" still goes to everyone.
    /// Naming another Bot in the reply hands it over: "pode cuidar disso Rui?" on Iago's message goes to
    /// Rui alone (before, a name without @ didn't count and only Iago got it; Alex, 20/10).
    func replyRecipients(_ conversationId: String, _ body: String, replyTo: String?) -> [String]? {
        guard let id = replyTo, let m = messages[id], m.authorKind == "bot", let b = m.authorBotId,
              let c = conversations[conversationId], c.botIds.count > 1, c.botIds.contains(b), !Self.forEveryone(body) else { return nil }
        let named = c.botIds.filter { id in bots[id].map { SupabaseStore.mentions(body, $0.name) || Self.calls(body, $0.name, anywhere: true) } ?? false }
        return named.contains(where: { $0 != b }) ? named : [b]
    }
    /// In a group, a Bot called by name without @ ("Rui, …", "pode Rui?"): only the ones called wake.
    /// The messages are sealed, so the database can't read names; the app tells it who. nil: as before
    /// (an @ the store finds, or everyone and botd's quick read picks).
    /// With an @ too, the one called by name still wakes: "ok Kirk, pode continuar? depois o @Revisão
    /// revisa" woke only Revisão, and Kirk never answered (Alex, 21/10).
    func calledRecipients(_ conversationId: String, _ body: String) -> [String]? {
        guard let c = conversations[conversationId], c.kind == "group", c.botIds.count > 1, !Self.forEveryone(body) else { return nil }
        let members = c.botIds.compactMap { bots[$0] }
        let called = members.filter { Self.calls(body, $0.name, anywhere: false) }.map(\.id)
        guard !called.isEmpty else { return nil }
        let tagged = members.filter { SupabaseStore.mentions(body, $0.name) }.map(\.id)
        return tagged + called.filter { !tagged.contains($0) }
    }
    /// The name written as a name (its capital: "o som" isn't the Bot Som), as a whole word. Not
    /// `anywhere`: only calling it, at the start ("Rui, …", "Rui?") or the end ("pode Rui?", "…, Rui").
    nonisolated static func calls(_ body: String, _ name: String, anywhere: Bool) -> Bool {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard let first = n.first, first.isUppercase || !first.isLetter else { return false }
        let word = NSRegularExpression.escapedPattern(for: n)
        let edge = #"(?<![\p{L}\p{N}_@.-])"# + word + #"(?![\p{L}\p{N}_])"#
        let pattern = anywhere ? edge
            : #"^\s*(?:(?i:oi|ei|ô|olá|e aí|fala|ok|okay|beleza|blz|certo|show|perfeito|ótimo|valeu|obrigado|então|agora|bom)[\s,!.]+)?"# + word + #"(?:\s*[,:!?.]|\s*$)|(?:^|[\s,])"# + word + #"[\s!?.…]*$"#
        return body.range(of: pattern, options: [.regularExpression]) != nil
    }
    /// A message to the whole group: "Parabéns pessoal!", "bom dia, time", "galera, …", "todo mundo".
    /// Only the group called at the start or the end (like botd's toEveryone): in the middle of a
    /// sentence "todos", "time" or "vocês" are ordinary words ("revise todos os arquivos") and used to
    /// wake the whole team (Pessoa1, 19/10).
    static func forEveryone(_ body: String) -> Bool {
        let t = body.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
            .replacingOccurrences(of: #"[^\p{L}\p{N}\s,!?.:;-]"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        let greeting = "(oi+|ola|opa|e ai|eai|fala|salve|bom dia|boa tarde|boa noite|hey|hi|hello|parabens|obrigad[oa]|valeu)"
        let group = "(pessoal|galera|gente|turma|time|equipe|todos|todas|everyone|guys|team|all)"
        let clear = "(pessoal|galera|turma|everyone|guys)"
        let patterns = [
            #"\b(todo mundo|todos voces|voces todos|todos vcs|vcs todos|cada um de voces|all of you|todos os bots|voces dois|voces tres)\b"#,
            "^(\(greeting)[\\s,!.]*)?(\(group)\\s*([,!:;.?]|$)|\(clear)\\b)",
            "(,\\s*\(group)|\\b\(clear))[\\s!?.]*$",
            #"\b(sejam|deem|digam oi|cumprimentem|se apresentem|recebam|boas[ -]?vindas)\b"#,
            "^(oi+|ola|opa|e ai|eai|fala|salve|bom dia|boa tarde|boa noite|hey|hi|hello)[\\s!?.,]*$",   // a greeting alone
        ]
        return patterns.contains { t.range(of: $0, options: .regularExpression) != nil }
    }
    /// The composer's hint, like the original's: "Mensagem para Claudio", or for a group its name
    /// ("Mensagem para Edição de Vídeos"; an unnamed group is named by who's in it).
    func composerPlaceholder(_ conversationId: String) -> String {
        guard let c = conversations[conversationId] else { return "Mensagem" }
        // In lines, a channel says how to call a Bot in it (Alex, 12/11).
        if conversationLook == .lines, c.isTeam {
            let name = c.title.map { ChannelName.display($0) }.flatMap { $0.isEmpty ? nil : $0 } ?? Self.groupTitle(c, members(c))
            return ConversationLook.placeholder(channel: name)
        }
        if c.kind == "group" { return "Mensagem para \(Self.groupTitle(c, members(c)))" }
        return c.botIds.first.flatMap { bots[$0] }.map { "Mensagem para \($0.name)" } ?? "Mensagem"
    }
    /// A team's Bots for its list: the leader first, then the others in order.
    func teamMembers(_ c: Conversation) -> [Bot] {
        let all = members(c)
        return all.filter { $0.id == c.leaderBotId } + all.filter { $0.id != c.leaderBotId }
    }
    /// The stacked avatar's two Bots: someone behind, the leader in front.
    func teamAvatar(_ c: Conversation) -> [Bot] {
        let ordered = teamMembers(c)
        guard let leader = ordered.first, ordered.count > 1 else { return ordered }
        return [ordered[1], leader]
    }
    func role(_ c: Conversation, _ botId: String) -> String? {
        c.team?.roles?[botId]?.trimmingCharacters(in: .whitespaces).nilIfBlank
    }
    /// What a member's tag says: its role in the team, else its own (as the team's panel shows it; Alex, 23/10:
    /// Iago, Vera and Nova had no tag in the list though the panel showed Design, Radar de novidades and SAC).
    func memberRole(_ c: Conversation, _ b: Bot) -> String? {
        role(c, b.id) ?? b.label?.trimmingCharacters(in: .whitespaces).nilIfBlank
    }

    func teamItems(_ conversationId: String, kind: String) -> [TeamItem] {
        teamItems.values.filter { $0.conversationId == conversationId && $0.kind == kind }.sorted { $0.position < $1.position }
    }
    /// Makes a group a team, changes its leader, roles or purpose, or (leader nil) a plain group again.
    func setTeam(_ c: Conversation, leader: String?, roles: [String: String], about: String) {
        let rules = conversations[c.id]?.team?.rules
        let topic = about.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : about
        // Without a leader the topic stays: it's the channel's line in the header (12/11).
        var info = leader == nil ? topic.map { TeamInfo(about: $0) } : TeamInfo(roles: roles.filter { !$0.value.trimmingCharacters(in: .whitespaces).isEmpty }, about: topic)
        if let rules { info = info ?? TeamInfo(); info?.rules = rules }
        if conversations[c.id]?.team?.folder == true {   // a folder stays a folder, with its icon and colour
            info = info ?? TeamInfo(); info?.folder = true
            info?.icon = conversations[c.id]?.team?.icon; info?.hue = conversations[c.id]?.team?.hue
            info?.photo = conversations[c.id]?.team?.photo
        }
        let before = conversations[c.id]
        conversations[c.id]?.leaderBotId = leader
        conversations[c.id]?.team = info
        perform(undo: { if let before { self.conversations[c.id]?.leaderBotId = before.leaderBotId; self.conversations[c.id]?.team = before.team } }) {
            try await self.store.setTeam(conversationId: c.id, leaderBotId: leader, team: info)
        }
    }
    /// The group's rules ("cada um fala na sua vez"): every Bot in it reads and follows them.
    func setGroupRules(_ c: Conversation, _ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var info = conversations[c.id]?.team ?? TeamInfo()
        info.rules = t.isEmpty ? nil : String(t.prefix(2000))
        let empty = info.rules == nil && info.roles == nil && info.about == nil && info.folder == nil
        let before = conversations[c.id]?.team
        conversations[c.id]?.team = empty ? nil : info
        let leader = c.leaderBotId
        perform(undo: { self.conversations[c.id]?.team = before }) { try await self.store.setTeam(conversationId: c.id, leaderBotId: leader, team: empty ? nil : info) }
    }
    func addTeamItem(_ conversationId: String, kind: String, title: String, body: String = "", assignee: String? = nil) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        let item = TeamItem(id: UUID().uuidString.lowercased(), conversationId: conversationId, kind: kind, title: String(t.prefix(400)), body: body,
                            status: "todo", assigneeBotId: assignee, authorBotId: nil, position: Date().timeIntervalSince1970, createdAt: Date())
        teamItems[item.id] = item
        perform(undo: { self.teamItems[item.id] = nil }) { try await self.store.saveTeamItem(item, isNew: true) }
    }
    func updateTeamItem(_ item: TeamItem) {
        let before = teamItems[item.id]
        teamItems[item.id] = item
        perform(undo: { if let before { self.teamItems[item.id] = before } }) { try await self.store.saveTeamItem(item, isNew: false) }
    }
    /// Several at once (the pile's delete, after its 8 s); the ones that failed stay.
    func deleteTeamItems(_ ids: [String]) async -> [String] {
        await withTaskGroup(of: (String, Bool).self) { group in
            for id in ids { group.addTask { do { try await self.store.deleteTeamItem(id: id); return (id, true) } catch { return (id, false) } } }
            var failed: [String] = []
            for await (id, ok) in group { if ok { self.teamItems[id] = nil } else { failed.append(id) } }
            return failed
        }
    }
    func deleteTeamItem(_ item: TeamItem) {
        teamItems[item.id] = nil
        perform(undo: { self.teamItems[item.id] = item }) { try await self.store.deleteTeamItem(id: item.id) }
    }

    /// Several at once (the pile's delete, after its 8 s): each connection, then its token; the ones that failed stay.
    func removeConnectors(_ ids: [String]) async -> [String] {
        var failed: [String] = []
        for id in ids {
            do {
                try await store.deleteConnector(id: id)
                #if os(macOS)
                try ConnectorSecrets.save(nil, for: id)
                #endif
                connectors[id] = nil
            } catch { failed.append(id) }
        }
        return failed
    }
    func removeConnector(_ c: Connector) {
        connectors[c.id] = nil
        // The token goes once the connection is gone (it used to go first, and a failed delete left
        // the connection back without it).
        perform(undo: { self.connectors[c.id] = c }) {
            try await self.store.deleteConnector(id: c.id)
            #if os(macOS)
            try ConnectorSecrets.save(nil, for: c.id)
            #endif
        }
    }

    // MARK: routines

    /// Where GitHub, Slack or another service posts for an event routine (github-hook, slack-hook,
    /// routine-hook). A webhook routine's address carries its key: many services can't sign.
    /// On the site's address (a Cloudflare function there hands it to Supabase), not the bare Supabase one (Pessoa3, 26/10).
    static let hookRoot = "https://updates.example.invalid/hook/"
    func hookURL(_ r: Routine) -> String? {
        guard store is SupabaseStore else { return nil }
        let root = Self.hookRoot
        if r.isWebhook { return r.hookSecret.map { root + "routine-hook?r=\(r.id)&k=\($0)" } }
        return root + "\(r.isSlack ? "slack" : "github")-hook?r=\(r.id)"
    }
    /// The Slack app's Signing Secret, pasted by you into a Slack routine (only you can read it back).
    func setSlackSecret(_ r: Routine, _ secret: String) {
        var config = r.triggerConfig ?? [:]
        config["secret_set"] = .bool(true)
        let before = routines[r.id]?.triggerConfig
        routines[r.id]?.triggerConfig = config
        // Not saved: "Salvo" goes away again (it stayed, and Slack's calls kept being refused).
        perform(undo: { self.routines[r.id]?.triggerConfig = before }) { try await self.store.setRoutineHookSecret(id: r.id, secret: secret, config: config) }
    }
    func routines(of botId: String) -> [Routine] {
        routines.values.filter { $0.botId == botId }.sorted { $0.createdAt < $1.createdAt }
    }
    /// The last runs of a routine, newest first.
    func history(of routineId: String) -> [RoutineRun] {
        routineRuns.values.filter { $0.routineId == routineId }.sorted { $0.createdAt > $1.createdAt }
    }
    /// "Permitir sempre nesta rotina": the routine acts on its own in what's part of it (botd checks
    /// each action against its instructions); anything else still asks. Off from the routine itself.
    func setRoutineTrusted(_ id: String, _ on: Bool) {
        guard let r = routines[id] else { return }
        var config = r.triggerConfig ?? [:]
        config["trusted"] = .bool(on)
        let before = r.triggerConfig
        routines[id]?.triggerConfig = config
        perform(undo: { self.routines[id]?.triggerConfig = before }) { try await self.store.setRoutineConfig(id: id, config: config) }
    }
    /// What an approval card offers for its routine (nil: not a routine's run, or already trusted).
    func routineOffer(_ m: Message) -> (label: String, explains: String)? {
        guard let id = m.payload[snake: "routine_id"]?.string, let r = routines[id], !r.isTrusted else { return nil }
        return ("Permitir sempre nesta rotina", "Vale só para a rotina “\(r.name)”: o que faz parte dela segue sozinho, e qualquer coisa fora dela volta a perguntar. Dá para desfazer na rotina.")
    }
    func setRoutineEnabled(_ r: Routine, _ enabled: Bool) {
        let before = routines[r.id]
        routines[r.id]?.enabled = enabled
        if enabled { routines[r.id]?.nextRunAt = nil }
        perform(undo: { if let before { self.routines[r.id] = before } }) { try await self.store.setRoutineEnabled(id: r.id, enabled: enabled) }
    }
    /// A Bot's skills (and the ones for any Bot), A to Z.
    func skills(for botId: String?) -> [Skill] {
        skills.values.filter { $0.status == "active" && ($0.botId == nil || $0.botId == botId) && connectorOn($0) }.sorted { $0.name < $1.name }
    }
    /// Apps connected before they came with skills get them now (once: a /name in use is skipped).
    func installMissingSkills() {
        // Remembered per connector, so a skill you deleted doesn't come back.
        var done = Set(UserDefaults.standard.stringArray(forKey: "bundledSkillsInstalled") ?? [])
        let slugs = Set(skills.values.map(\.slug))
        for c in connectors.values where !done.contains(c.id) {
            guard let item = CatalogConnector.all.first(where: { $0.id == c.catalogId }) else { continue }
            if item.skills.allSatisfy({ slugs.contains($0.slug) }) { done.insert(c.id); continue }
            let missing = item.skills.filter { !slugs.contains($0.slug) }
            done.insert(c.id)
            perform { try await self.store.addSkills(missing, connectorId: c.id) }
        }
        UserDefaults.standard.set(Array(done), forKey: "bundledSkillsInstalled")
    }
    /// A connector's skills count only while the app is connected.
    func connectorOn(_ s: Skill) -> Bool { s.connectorId.map { connectors[$0]?.enabled == true } ?? true }
    /// "/pre" typed at the start of the composer: the skills that match.
    /// The app's own "/" shortcuts: always offered when a message starts with "/", before the skills.
    static let shortcuts: [(slug: String, name: String, icon: String)] = [
        ("ensinar", "Ensinar algo mostrando na tela", "graduationcap"),
        ("rotina", "Criar uma rotina", "clock.arrow.circlepath"),
        ("parar", "Parar o que está rodando", "stop.circle"),
        ("login", "Entrar numa conta no computador dos Bots", "person.badge.key"),
        // These two go to the Bot as a message: botd resumes the chat (compactar) or starts it over (limpar), so the next
        // turns don't re-read the whole long conversation (Alex, 14/11: "falta uma função de compact pro contexto").
        ("compactar", "Compactar a conversa: um resumo, e o Bot segue mais leve", "arrow.down.right.and.arrow.up.left"),
        ("limpar", "Começar do zero (o histórico continua aqui)", "eraser"),
    ]
    /// The shortcuts botd acts on: sent as the message itself, not run in the app.
    static let sentToBot: Set<String> = ["compactar", "limpar"]
    func shortcutMatches(_ draft: String) -> [(slug: String, name: String, icon: String)] {
        let t = draft.trimmingCharacters(in: .whitespaces)
        guard t.hasPrefix("/"), let typed = slashQuery(t), t.count == typed.count + 1 else { return [] }
        let q = typed.lowercased()
        return Self.shortcuts.filter { q.isEmpty || $0.slug.hasPrefix(q) }
    }
    /// A message that is exactly a shortcut ("/parar"): its slug, so Enter runs it instead of sending.
    static func shortcut(in draft: String) -> String? {
        let t = draft.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return shortcuts.first { "/" + $0.slug == t && !sentToBot.contains($0.slug) }?.slug
    }
    func skillMatches(_ draft: String, botIds: [String]) -> [Skill] {
        guard let typed = slashQuery(draft) else { return [] }
        let q = typed.lowercased()
        return skills.values.filter { s in s.status == "active" && (s.botId == nil || botIds.contains(s.botId!)) && connectorOn(s) && (q.isEmpty || slug(s).hasPrefix(q)) }
            .sorted { slug($0) < slug($1) }
    }
    /// The name a skill is called by: "/x" for a Bot's own "x-2". A /name is unique in the account, so a .bots
    /// imported again gave the new Bot "/x-2"; botd already runs "/x" as that Bot's copy, so the app says "/x"
    /// too, unless the Bot or the library has another "/x" (then "-2" is what tells them apart).
    func slug(_ s: Skill) -> String {
        guard let bot = s.botId, let suffix = s.slug.range(of: #"-\d+$"#, options: .regularExpression) else { return s.slug }
        let base = String(s.slug[..<suffix.lowerBound])
        let copy = #"^"# + NSRegularExpression.escapedPattern(for: base) + #"(-\d+)?$"#
        let clash = skills.values.contains { o in
            o.id != s.id && ((o.botId == nil && o.slug == base) || (o.botId == bot && o.slug.range(of: copy, options: .regularExpression) != nil))
        }
        return clash ? s.slug : base
    }
    /// Into the skill library (every Bot uses it; Bots can't change it), or back to one Bot.
    func setSkillOwner(_ s: Skill, _ botId: String?) {
        let before = skills[s.id]?.botId
        skills[s.id]?.botId = botId
        perform(undo: { self.skills[s.id]?.botId = before }) { try await self.store.setSkillOwner(id: s.id, botId: botId) }
    }
    /// Several at once (the pile's delete, after its 8 s); the ones that failed stay.
    func deleteSkills(_ ids: [String]) async -> [String] {
        await withTaskGroup(of: (String, Bool).self) { group in
            for id in ids { group.addTask { do { try await self.store.deleteSkill(id: id); return (id, true) } catch { return (id, false) } } }
            var failed: [String] = []
            for await (id, ok) in group { if ok { self.skills[id] = nil } else { failed.append(id) } }
            return failed
        }
    }
    func deleteSkill(_ s: Skill) {
        skills[s.id] = nil
        perform(undo: { self.skills[s.id] = s }) { try await self.store.deleteSkill(id: s.id) }
    }

    /// Several at once (the pile's delete, after its 8 s); the ones that failed stay.
    func deleteRoutines(_ ids: [String]) async -> [String] {
        await withTaskGroup(of: (String, Bool).self) { group in
            for id in ids { group.addTask { do { try await self.store.deleteRoutine(id: id); return (id, true) } catch { return (id, false) } } }
            var failed: [String] = []
            for await (id, ok) in group { if ok { self.routines[id] = nil } else { failed.append(id) } }
            return failed
        }
    }
    func deleteRoutine(_ r: Routine) {
        routines[r.id] = nil
        perform(undo: { self.routines[r.id] = r }) { try await self.store.deleteRoutine(id: r.id) }
    }
    func testRoutine(_ r: Routine) { perform { try await self.store.testRoutine(id: r.id) } }
    /// "Adicionar rotina": routines are made by asking the Bot, so this starts that message.
    static let routinePrompt = "Configure uma rotina para "

    func saveDraft(_ conversationId: String, _ text: String) {
        guard conversations[conversationId]?.draft != text else { return }
        let before = conversations[conversationId]?.draft
        conversations[conversationId]?.draft = text
        // Not saved: back to what is saved, so the same text is tried again next time.
        perform(undo: { if let before, self.conversations[conversationId]?.draft == text { self.conversations[conversationId]?.draft = before } }) {
            try await self.store.saveDraft(conversationId: conversationId, text: text)
        }
    }

    func updateBot(_ id: String, label: String? = nil, description: String? = nil) {
        let before = bots[id]
        if let label { bots[id]?.label = label.isEmpty ? nil : label }
        if let description { bots[id]?.description = description }
        perform(undo: { if let before { self.bots[id]?.label = before.label; self.bots[id]?.description = before.description } }) {
            try await self.store.updateBot(id: id, label: label, description: description)
        }
    }

    /// Every version of a file a Bot shared in a chat (the same name, revised), oldest first.
    func versions(of f: FileRow) -> [FileRow] {
        guard f.origin == "bot_output", let conv = f.conversationId else { return [f] }
        return files.values.filter { $0.origin == "bot_output" && $0.conversationId == conv && $0.name == f.name }.sorted { $0.createdAt < $1.createdAt }
    }
    /// Which version a file is (1 for the first or only one).
    func version(of f: FileRow) -> Int { (versions(of: f).firstIndex { $0.id == f.id } ?? 0) + 1 }

    func attachments(for m: Message) -> [FileRow] {
        guard case .array(let items)? = m.payload["attachments"] else { return [] }
        return items.compactMap { item -> FileRow? in
            guard case .object(let o) = item, let id = o[snake: "file_id"]?.string else { return nil }
            // Where it is on this Mac: the workspace + the message's relative path. A file sent from the
            // iPhone was registered with the phone's idea of the path, which isn't this Mac's.
            if var known = files[id] {
                if let rel = o["path"]?.string, !rel.isEmpty { known.localPath = Self.workspace.appending(path: rel).path }
                if known.storagePath == nil { known.storagePath = o[snake: "storage_path"]?.string }
                return known
            }
            return FileRow(id: id, botId: nil, conversationId: m.conversationId, messageId: m.id, origin: "user_upload",
                                        name: o["name"]?.string ?? "arquivo", mime: o["mime"]?.string ?? "", sizeBytes: 0,
                                        localPath: Self.workspace.appending(path: o["path"]?.string ?? "").path, createdAt: m.createdAt,
                                        storagePath: o[snake: "storage_path"]?.string)
        }
    }
    /// A question answered elsewhere (the Mac, another tap) or closed by the Bot: the card closes here too and says so
    /// in Portuguese, instead of the database's "question not found or already closed" (Alex, 14/11).
    func answer(_ q: Question, _ text: String) {
        #if DEBUG
        if DemoData.on { return }
        #endif
        Task {
            do { try await self.store.answer(questionId: q.id, answer: text); lastError = nil }
            catch {
                if Self.closedQuestion(error) {
                    if questions[q.id]?.status == "open" { questions[q.id]?.status = "dismissed" }
                    lastError = "Essa pergunta já tinha sido respondida ou fechada. Se ainda quiser falar disso, escreva na conversa."
                } else {
                    lastError = Self.friendly(error)
                }
            }
        }
    }
    /// What the database says in English (its `raise exception`s), said in Portuguese; anything else as it came.
    static func friendly(_ error: Error) -> String {
        let said = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        let raw = "\(error) \(said)"
        for (en, pt) in databaseWords where raw.contains(en) { return pt }
        return said
    }
    /// The more specific first ("only the owner decides this one" before "only the owner").
    static let databaseWords: [(String, String)] = [
        ("question not found", "Essa pergunta já tinha sido respondida ou fechada."),
        ("approval not found or already decided", "Esse pedido já tinha sido decidido."),
        ("message is empty", "A mensagem está vazia."),
        ("this conversation is between two Bots", "Essa conversa é entre dois Bots: dá para ler, não para escrever."),
        ("routine limit reached", "Esse Bot já tem 50 rotinas, o máximo."),
        ("a group has 2 to 6 of your Bots", "Um canal tem de 2 a 6 Bots seus."),
        ("a group has 2 to 50 of your Bots", "Um canal tem de 2 a 50 Bots seus."),
        ("only the owner or an admin invites", "Só o dono ou um admin pode convidar."),
        ("only the owner or an admin brings Bots", "Só o dono ou um admin pode trazer Bots."),
        ("only the owner decides this one", "Só o dono decide este pedido."),
        ("only your own Bots", "Só dá para usar Bots seus."),
        ("only the owner", "Só o dono pode fazer isso."),
        ("the owner stays", "O dono não pode sair da própria conversa."),
        ("account not approved", "Sua conta ainda não foi aprovada."),
        ("invite not valid", "Esse convite não vale mais. Peça um novo."),
        ("not your computer", "Esse computador não é seu."),
        ("not your group", "Essa conversa não é sua."),
        ("not the group", "Essa conversa não é a certa para isso."),
        ("not your Bot", "Esse Bot não é seu."),
        ("not the supervisor", "Só o supervisor pode fazer isso."),
        ("not a member", "Você não faz parte dessa conversa."),
        ("not allowed", "Você não tem permissão para isso."),
    ]
    static func closedQuestion(_ error: Error) -> Bool {
        "\(error)".contains("question not found") || error.localizedDescription.contains("question not found")
    }
    func dismiss(_ q: Question) { perform { try await self.store.dismiss(questionId: q.id) } }
    func decide(_ a: Approval, approve: Bool) { perform { try await self.store.decide(approvalId: a.id, approve: approve) } }

    /// What "Sempre permitir" would cover for this card: a command's first word ("ffmpeg"), or the
    /// app's action. nil when it can't be said safely (a chained command, sudo, nothing to name).
    func alwaysRule(_ a: Approval) -> (rule: String, label: String, explains: String)? {
        let bot = bots[a.botId]?.name ?? "este Bot"
        // A tool not freed in a group with colleagues (botd askOwner): free it for this Bot there.
        if let use = a.payload[snake: "group_use"]?.string {
            return ("group:\(use)", "Sempre neste grupo", "“Sempre neste grupo” libera isto para \(bot), só neste grupo. Os outros Bots continuam pedindo. Dá para tirar nos ajustes do grupo.")
        }
        let tool = a.payload["tool"]?.string ?? (a.kind == "shell" ? "Bash" : "")
        if tool == "Bash" || a.kind == "shell" {
            let cmd = (a.payload["command"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !cmd.isEmpty, cmd.range(of: #"\bsudo\b|\brm\b"#, options: .regularExpression) == nil else { return nil }
            // Chained (&&, |, ;…): commands like this one: the same programs and options, where only numbers,
            // dates, ids and text in quotes change (botd's commandShape). The exact command never came twice (Pessoa2, 24/10).
            if cmd.range(of: #"[;&|<>`\n]|\$\("#, options: .regularExpression) != nil {
                if cmd.range(of: #"`|\$\("#, options: .regularExpression) != nil {
                    return ("exact:\(cmd)", "Sempre permitir este comando", "“Sempre permitir este comando” libera, só para \(bot), exatamente este comando, igual, das próximas vezes. Dá para desfazer em Ajustes › Suas regras.")
                }
                return ("like:\(cmd)", "Sempre permitir comandos como este", Self.likeExplains(bot))
            }
            guard let first = cmd.split(whereSeparator: \.isWhitespace).first.map(String.init) else { return nil }
            // A program that runs whatever comes after it (python3, bash, env, xargs…), or a command that
            // starts with NAME=value ("PYTHONPATH=. python3 …"): "starts with" would let anything through
            // for good, so only this exact command.
            if first.contains("=") || Self.runsAnything.contains((first as NSString).lastPathComponent) {
                return ("like:\(cmd)", "Sempre permitir comandos como este", Self.likeExplains(bot))
            }
            return (first, "Sempre permitir para \(bot)", "“Sempre permitir” libera, só para \(bot), os comandos que começam com “\(first)”. Dá para desfazer em Ajustes › Suas regras.")
        }
        // A file outside the Bot's folder: release its folder for every Bot.
        let fileTools: Set<String> = ["Read", "Edit", "Write", "MultiEdit", "Glob", "Grep", "LS", "NotebookRead", "NotebookEdit"]
        if fileTools.contains(tool), let path = a.payload["path"]?.string, path.hasPrefix("/") {
            let isDir = ["Glob", "Grep", "LS"].contains(tool)
            let folder = Self.cleanFolder(isDir ? path : (path as NSString).deletingLastPathComponent)
            guard Self.canRelease(folder) else { return nil }
            return ("folder:\(folder)", "Liberar a pasta \((folder as NSString).lastPathComponent)",
                    "“Liberar a pasta” deixa todos os Bots lerem e editarem arquivos em \(folder) sem perguntar. Dá para tirar em Ajustes › Pastas liberadas.")
        }
        guard tool.hasPrefix("mcp__") else { return nil }
        return ("tool:\(tool)", "Sempre permitir para \(bot)", "“Sempre permitir” libera esta ação do app, só para \(bot). Dá para desfazer em Ajustes › Suas regras.")
    }
    nonisolated static func likeExplains(_ bot: String) -> String {
        "“Sempre permitir comandos como este” libera, só para \(bot), este mesmo comando das próximas vezes, mudando só números, datas, ids e textos entre aspas. Outro programa, script ou opção volta a perguntar. Dá para desfazer em Ajustes › Suas regras."
    }
    /// Programs that run what you give them: "Sempre permitir" for one of them is only commands like that one.
    nonisolated static let runsAnything: Set<String> = ["python", "python3", "python2", "node", "deno", "bun", "ruby", "perl", "php", "bash", "sh", "zsh", "fish",
                                            "env", "xargs", "find", "osascript", "eval", "exec", "command", "nohup", "time", "timeout", "watch",
                                            "npx", "bunx", "uvx", "pipx", "make", "ssh", "docker", "open", "launchctl", "defaults", "security", "crontab",
                                            "nice", "caffeinate", "arch", "stdbuf", "unbuffer", "script", "npm", "pnpm", "yarn", "xcrun", "sudo", "doas"]
    /// A folder as one path: no "..", no "/" at the end ("/Users/demo/" is your home folder too).
    nonisolated static func cleanFolder(_ path: String) -> String {
        var p = (path as NSString).standardizingPath
        while p.count > 1, p.hasSuffix("/") { p.removeLast() }
        return p
    }
    /// A folder that can be released for every Bot: never your home folder (or anyone's), a hidden
    /// one (.ssh, .aws, .config…), the disk's root or the system's.
    nonisolated static func canRelease(_ folder: String) -> Bool {
        let parts = folder.split(separator: "/").map(String.init)
        guard folder.hasPrefix("/"), parts.count >= 2 else { return false }
        if parts.contains(where: { $0.hasPrefix(".") }) { return false }
        let system: Set<String> = ["System", "Library", "Applications", "private", "etc", "var", "usr", "bin", "sbin", "opt", "cores", "dev", "tmp", "Network"]
        if system.contains(parts[0]) { return false }
        // /Users/<someone> and /Volumes/<disk> themselves; inside them is fine.
        if ["Users", "Volumes"].contains(parts[0]), parts.count < 3 { return false }
        // Your home's Library (keychains, cookies, app data).
        if parts[0] == "Users", parts.count >= 3, parts[2] == "Library" { return false }
        #if os(macOS)
        if cleanFolder(NSHomeDirectory()) == folder { return false }
        #endif
        return true
    }
    func alwaysAllow(_ a: Approval) {
        guard let r = alwaysRule(a) else { return }
        // "Sempre neste grupo": that tool for that Bot in that group (botd shared-groups.ts reads permissions.bots).
        if r.rule.hasPrefix("group:"), let conv = messages[a.messageId]?.conversationId, var p = groups[conv]?.permissions {
            p.free(a.payload[snake: "group_use"]?.string ?? "", connector: a.payload[snake: "group_connector"]?.string, for: a.botId)
            let freed = p
            Task {
                do { try await store.setGroupPermissions(conversationId: conv, freed); await reloadGroups() }
                catch { lastError = AppModel.groupError(error) }
                decide(a, approve: true)
            }
            return
        }
        var rules = reviewRules
        if r.rule.hasPrefix("folder:") {
            let folder = String(r.rule.dropFirst(7))
            if !(rules.folders ?? []).contains(folder) { rules.folders = (rules.folders ?? []) + [folder] }
            setReviewRules(rules)
            decide(a, approve: true)
            return
        }
        var mine = rules.perBot?[a.botId] ?? []
        if !mine.contains(r.rule) { mine.append(r.rule) }
        rules.perBot = (rules.perBot ?? [:]).merging([a.botId: mine]) { $1 }
        setReviewRules(rules)
        decide(a, approve: true)
    }
    func markRead(_ conversationId: String) {
        // At once in the list too ("Marcar como lido" in the menu, Alex 28/10), not only when the database answers.
        conversations[conversationId]?.lastReadAt = .now
        perform { try await self.store.markRead(conversationId: conversationId) }
    }
    /// Back to unread from the Bot's last message (the dot comes back in the sidebar).
    func markUnread(_ conversationId: String) {
        guard let last = thread(conversationId).last(where: { $0.authorKind == "bot" && $0.callId == nil }) else { return }
        let before = conversations[conversationId]?.lastReadAt
        conversations[conversationId]?.lastReadAt = last.createdAt.addingTimeInterval(-1)
        if selectedConversationId == conversationId { selectedConversationId = nil }
        perform(undo: { self.conversations[conversationId]?.lastReadAt = before }) { try await self.store.markUnread(conversationId: conversationId, before: last.createdAt) }
    }
    #if os(macOS)
    /// The file Quick Look shows inside the app, and the ones beside it (the arrows go through them).
    var lookURL: URL?
    var lookItems: [URL] = []
    /// A file from a chat, seen here (Alex, 23/10: "deveria ter como visualizar os arquivos dentro do app"):
    /// Quick Look over the window, with the arrows to that chat's other files (photos, videos, PDFs, pages…).
    func open(_ f: FileRow) {
        let url = URL(fileURLWithPath: f.localPath)
        guard FileManager.default.fileExists(atPath: url.path) else { Platform.open(url); return }
        let all = f.conversationId.map { c in
            mainThread(c).compactMap { m -> URL? in
                guard m.kind == "file", let x = file(for: m), FileManager.default.fileExists(atPath: x.localPath) else { return nil }
                return URL(fileURLWithPath: x.localPath)
            }
        } ?? []
        lookItems = all.contains(url) ? all : [url]
        lookURL = url
    }
    /// In the app the Mac uses for it (Preview, Pages…): the file menu's "Abrir no app padrão".
    func openOutside(_ f: FileRow) { Platform.open(URL(fileURLWithPath: f.localPath)) }
    #else
    /// The file Quick Look shows over everything (set by preview(_:)).
    var previewURL: URL?
    /// The chat the file being previewed came from: a photo marked up in the viewer goes back there.
    var previewConversationId: String?
    /// A file being downloaded to open (its card shows it's loading).
    var loadingFileId: String?
    /// A photo or video opened in its chat: all of that chat's photos and videos, to swipe through.
    struct Gallery: Equatable { let files: [FileRow]; let index: Int; let conversationId: String?; let id = UUID() }
    var gallery: Gallery?
    /// The photos and videos of a conversation that open on this iPhone, oldest first.
    func media(in conversationId: String) -> [FileRow] {
        mainThread(conversationId).compactMap { m in m.kind == "file" ? file(for: m) : nil }
            .filter { $0.storagePath != nil && Self.isMedia($0) }
    }
    /// Opens a file on the iPhone: downloads its copy from Storage once, then Quick Look.
    func preview(_ f: FileRow) {
        guard f.storagePath != nil else {
            lastError = "\(f.name) está só no Mac: arquivos acima de 20 MB, ou de antes desta versão, não vêm para o iPhone."
            return
        }
        if let c = f.conversationId, Self.isMedia(f) {
            let all = media(in: c)
            if all.count > 1, let i = all.firstIndex(where: { $0.id == f.id }) { gallery = Gallery(files: all, index: i, conversationId: c); return }
        }
        loadingFileId = f.id
        Task {
            defer { loadingFileId = nil }
            guard let url = await localCopy(f) else {
                if lastError == nil { lastError = "Não deu para abrir \(f.name). Veja a conexão e tente de novo." }
                return
            }
            // Always a change: a preview that didn't show once (another screen on top) left the same
            // address behind, and setting it again did nothing, so the card stopped responding.
            previewURL = nil
            try? await Task.sleep(for: .milliseconds(50))
            previewConversationId = f.conversationId
            previewURL = url
        }
    }
    /// The file on this iPhone: downloaded from Storage the first time, then kept (nil if it can't be).
    func localCopy(_ f: FileRow) async -> URL? {
        guard let path = f.storagePath else { return nil }
        // Quick Look shows plain text but not every text type (.yml, .ts, .md on some versions): those open as .txt.
        let textLike: Set<String> = ["md", "markdown", "yml", "yaml", "json", "log", "ts", "tsx", "js", "py", "swift", "sh", "toml", "ini", "srt", "vtt", "jsx", "css", "sql"]
        let leaf = (f.name as NSString).lastPathComponent
        let shown = textLike.contains((leaf as NSString).pathExtension.lowercased()) ? leaf + ".txt" : leaf
        let dest = FileManager.default.temporaryDirectory.appending(path: "Previews/\(f.id)/\(shown)")
        let kept = (try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? Int) ?? 0
        if kept > 0 { return dest }   // an empty leftover is fetched again
        let data: Data
        do { data = try await store.downloadFile(storagePath: path) }
        catch { lastError = "Não deu para baixar \(f.name): \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)"; return nil }
        try? FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
        return (try? data.write(to: dest)) != nil ? dest : nil
    }
    /// "Toque para abrir" when the iPhone has a copy, "Só no Mac" when it doesn't.
    func whereIs(_ f: FileRow) -> String {
        loadingFileId == f.id ? "Abrindo…" : f.storagePath != nil ? "Toque para abrir" : "Só no Mac"
    }
    #endif
}


/// One conversation's messages, oldest first (AppModel.thread). Its own observable, so views follow
/// just the conversation they show.
@Observable
final class ConversationLog {
    var messages: [Message] = []
}

private extension String { var nilIfBlank: String? { isEmpty ? nil : self } }
