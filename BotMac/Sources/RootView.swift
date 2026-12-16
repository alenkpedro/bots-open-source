// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage(OnboardingTour.doneKey) private var tourDone = false
    @State private var appMenuMonitor: Any?
    /// After an update: what's new, once (WhatsNew).
    @State private var news = WhatsNew.pending()
    /// A side column's width when a drag on its edge began.
    @State private var dragStart: CGFloat?
    /// The window's width (the panel can grow until the conversation keeps SideWidths.conversationMin).
    @State private var windowWidth: CGFloat = 1200

    /// Debug builds: `-previewOverlay settings|connectors` shows that window even signed out.
    #if DEBUG
    static let previewOverlay = UserDefaults.standard.string(forKey: "previewOverlay")
    #else
    static let previewOverlay: String? = nil
    #endif

    var body: some View {
        // The app's blue on every screen: outside a chat, `Color.accentColor` and the system's controls took the Mac's
        // own highlight colour (Preparar este Mac, the sign-in, the first launch). A chat, its panel and a call set
        // the Bot's colour again further in (review, 09/11).
        screen.accentColors(.standard)
    }

    @ViewBuilder private var screen: some View {
        if Self.previewOverlay == "profile" {
            ProfileSetupScreen().preferredColorScheme(model.appearance.scheme)
        } else if Self.previewOverlay == "setup" {
            Color.bg.overlay {
                OverlaySheet(width: 720, height: 640, onClose: {}) { SetupView {} }
            }
            .preferredColorScheme(model.appearance.scheme)
        } else if let which = Self.previewOverlay {
            Color.bg.overlay {
                OverlaySheet(width: which == "settings" ? 860 : 780, height: which == "settings" ? 600 : 820, onClose: {}) {
                    if which == "settings" { SettingsView() } else { ConnectorsSheet() }
                }
            }
            .preferredColorScheme(model.appearance.scheme)
        } else if model.connection == .signedOut || SignInScreen.preview {
            // Signed out: the whole window is the sign-in, nothing behind it to click.
            SignInScreen()
                // A new version, right on the sign-in: the Atualizar button lives in the sidebar, out of reach
                // signed out, and an old version may not even sign in to the new server (Alex, 29/10).
                .overlay(alignment: .top) { SignedOutUpdate(updater: Updater.shared) { model.showUpdate = true } }
                .frame(minWidth: Layout.windowMin.width, minHeight: Layout.windowMin.height)
                .preferredColorScheme(model.appearance.scheme)
        } else if model.localStage != .none {
            // This Mac's database on its way (local by default): preparing, bringing the data home, a backup.
            LocalStartScreen()
                .frame(minWidth: Layout.windowMin.width, minHeight: Layout.windowMin.height)
                .preferredColorScheme(model.appearance.scheme)
        } else if model.encryption == .needsKey {
            EncryptionKeyScreen()
                .frame(minWidth: Layout.windowMin.width, minHeight: Layout.windowMin.height)
                .preferredColorScheme(model.appearance.scheme)
        } else if model.waitingForAccess {
            WaitingForAccessScreen()
                .frame(minWidth: Layout.windowMin.width, minHeight: Layout.windowMin.height)
                .preferredColorScheme(model.appearance.scheme)
        } else if model.needsProfile {
            ProfileSetupScreen()
                .frame(minWidth: Layout.windowMin.width, minHeight: Layout.windowMin.height)
                .preferredColorScheme(model.appearance.scheme)
        } else if case .connecting = model.connection, model.bots.isEmpty {
            // Loading: just the face, in the middle of the whole window, nothing to click beside it
            // (Alex, 20/10: the sidebar's buttons and the off-center face looked broken).
            LoadingFace(size: 80)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .frame(minWidth: Layout.windowMin.width, minHeight: Layout.windowMin.height)
                .background(Color.bg)
                .ignoresSafeArea()
                .preferredColorScheme(model.appearance.scheme)
        } else {
            main
        }
    }

    /// The panel's content, docked or floating: the thread, the group or the Bot's profile, with its buttons on the
    /// window's top line.
    private func panel(_ id: String, _ conv: Conversation, _ bot: Bot) -> some View {
        Group {
            if let t = model.openThreadMessageId, let parent = model.messages[t], parent.conversationId == id { ThreadPanel(parent: parent) }
            else if conv.kind == "group" { GroupPanel(conversation: conv) } else { DetailsPanel(bot: bot) }
        }
        // What scrolls fades under the buttons' line instead of being cut there (Iago's audit, 22/10).
        .overlay(alignment: .top) {
            LinearGradient(colors: [Color.bg, Color.bg.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: 16).allowsHitTesting(false)
        }
        .padding(.top, 40)   // below its buttons, which sit on the window's top line
        .frame(maxWidth: .infinity)
        .overlay(alignment: .topTrailing) {
            HStack(spacing: Space.xs) {
                // The kit's round button and, on the share link (which can't be one), its hover and press:
                // these two were drawn by hand and answered nothing (review, 09/11).
                ShareLink(item: model.export(id), preview: SharePreview("Conversa")) {
                    Image(systemName: "square.and.arrow.up").font(.system(size: 14, weight: .medium)).foregroundStyle(Color.text)
                        .frame(width: 32, height: 32).hoverFill(Circle(), rest: Color.surface2)
                }
                .buttonStyle(PressableStyle()).help("Compartilhar a conversa")
                IconButton("xmark", label: "Fechar o perfil", size: 32) { model.showPanel = false }
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.trailing, Space.md).padding(.top, 10)
        }
        .background(Color.bg)
        .ignoresSafeArea(.container, edges: .top)
        .accentColors(model.accent(for: id))
    }

    /// Whether the servers' rail stands beside the list (not on the avatar rail, not signed out).
    private var railShown: Bool { !(model.sidebarIsRail || model.connection == .signedOut) }
    /// Narrow windows: the list is drawn narrower (never below its range) so the conversation keeps
    /// SideWidths.conversationMin. The width you chose stays saved.
    private func sidebarShown(_ w: CGFloat) -> CGFloat {
        if model.sidebarIsRail { return model.sidebarWidth }
        let most = w - (railShown ? Layout.serverRail : 0) - 1 - SideWidths.conversationMin
        // A width saved before the list had its maximum (420) comes down to it.
        return min(model.sidebarWidth, SideWidths.sidebarRange.upperBound, max(SideWidths.sidebarRange.lowerBound, most))
    }
    /// What the docked panel may take while the conversation keeps its minimum: the window less the list, the
    /// servers' rail and both dividers (the rail and dividers were left out, leaving the chat 34–134 pt at 820).
    private func panelRoom(_ w: CGFloat) -> CGFloat {
        w - sidebarShown(w) - (railShown ? Layout.serverRail : 0) - 1 - SideWidths.conversationMin - 1
    }
    /// Too narrow for list, conversation and panel side by side: the panel floats over the chat's trailing edge,
    /// like an inspector, instead of squeezing the chat.
    private var panelFloats: Bool { panelRoom(windowWidth) < SideWidths.panelRange.lowerBound }
    /// The profile, group or thread panel, when one is open for the selected conversation.
    private var shownPanel: (id: String, conv: Conversation, bot: Bot)? {
        guard model.showPanel, let id = model.selectedConversationId, let conv = model.conversations[id], conv.kind != "pair",
              let bot = conv.botIds.first.flatMap({ model.bots[$0] }) else { return nil }
        return (id, conv, bot)
    }

    private var main: some View {
        VStack(spacing: 0) {
        HStack(spacing: 0) {
            // The servers' rail comes on top of the list's own width (12/11), so the list doesn't get narrower.
            SidebarView()
                .frame(width: sidebarShown(windowWidth) + (railShown ? Layout.serverRail : 0))
                .background(Color.sidebar)
                .ignoresSafeArea(.container, edges: .top)   // its buttons sit beside the traffic lights
            Rectangle().fill(Color.border).frame(width: 1)
                .overlay {
                    ResizeHandle(grows: .trailing, onDrag: { d in
                        let start = dragStart ?? model.sidebarWidth
                        if dragStart == nil { dragStart = start }
                        let w = start + d
                        // Never wider than leaves the conversation its minimum.
                        let most = max(SideWidths.sidebarRange.lowerBound, min(SideWidths.sidebarRange.upperBound,
                            windowWidth - (railShown ? Layout.serverRail : 0) - 1 - SideWidths.conversationMin))
                        model.sidebarWidth = w < SideWidths.railBelow ? SideWidths.rail : min(max(w, SideWidths.sidebarRange.lowerBound), most)
                    }, onEnd: { dragStart = nil }, onDoubleClick: {
                        withAnimation(Motion.spring) { model.sidebarWidth = model.sidebarIsRail ? Layout.sidebarWidth : SideWidths.rail }
                    })
                }
                .zIndex(1)
            Group {
                switch model.connection {
                case .signedOut:
                    EmptyView()
                case .offline(let reason) where model.bots.isEmpty:
                    OfflineView(reason: reason)
                default:
                    if let id = model.selectedConversationId, model.conversations[id] != nil {
                        ConversationView(conversationId: id).id(id)
                    } else if model.selectedConversationId != nil, !model.bots.isEmpty {
                        // Just created (a group): it arrives through Realtime in a moment. The app's own face, as when it opens.
                        LoadingFace(size: 80).frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        EmptyStateView()
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.bg)
            .ignoresSafeArea(.container, edges: .top)   // the header sits on the traffic lights' line, like the sidebar's buttons
            .accentColors(model.accent(for: model.selectedConversationId))
            // A narrow window: the panel over the chat's trailing edge, lifted off it by a border and the pop shadow.
            .overlay(alignment: .trailing) {
                if panelFloats, let p = shownPanel {
                    panel(p.id, p.conv, p.bot)
                        .frame(width: SideWidths.panelRange.lowerBound)
                        .overlay(alignment: .leading) { Rectangle().fill(Color.border).frame(width: 1).ignoresSafeArea(.container, edges: .top) }
                        .compositingGroup().elevation(Elevation.pop)
                        .transition(reduceMotion ? .opacity : .move(edge: .trailing))
                }
            }
            if !panelFloats, let p = shownPanel {
                Rectangle().fill(Color.border).frame(width: 1)
                    .overlay {
                        ResizeHandle(grows: .leading, onDrag: { d in
                            let start = dragStart ?? model.panelWidth
                            if dragStart == nil { dragStart = start }
                            let most = min(SideWidths.panelRange.upperBound, panelRoom(windowWidth))
                            model.panelWidth = min(max(start + d, SideWidths.panelRange.lowerBound), max(most, SideWidths.panelRange.lowerBound))
                        }, onEnd: { dragStart = nil }, onDoubleClick: {
                            withAnimation(Motion.spring) { model.panelWidth = Layout.panelWidth }
                        })
                    }
                    .zIndex(1)
                panel(p.id, p.conv, p.bot)
                    .frame(width: min(model.panelWidth, max(panelRoom(windowWidth), SideWidths.panelRange.lowerBound)))
                    .transition(reduceMotion ? .opacity : .move(edge: .trailing))
            }
        }
        .animation(Motion.adaptive(Motion.spring, reduce: reduceMotion), value: model.showPanel)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { w in
            windowWidth = w
            // A smaller window: the panel gives way so the conversation keeps its room.
            let most = panelRoom(w)
            if model.panelWidth > most { model.panelWidth = max(SideWidths.panelRange.lowerBound, most) }
        }
        // "Ensinar uma tarefa": the Bot's computer over the whole window.
        // Assumir grows out of the middle like Grok Bot's (a spring); teaching fades in.
        // With Reduzir movimento it only fades (the growing and the spring ignored the setting; review, 09/11).
        .overlay { if model.recorder.showStage { TeachStage().transition(model.recorder.isHelping ? .pop(scale: 0.55, reduce: reduceMotion) : .opacity) } }
        .motion(model.recorder.isHelping ? Motion.spring : .easeOut(duration: Motion.fast), value: model.recorder.showStage)
        .preferredColorScheme(model.appearance.scheme)
        // The search and "Para:" fade in and out like Ajustes (they cut; review, 09/11). Their animation stays inside
        // the overlay: the chat they open underneath still changes at once.
        .overlay {
            ZStack { if model.showSearch { SearchPalette().transition(.opacity) } }
                .animation(.easeOut(duration: Motion.fast), value: model.showSearch)
        }
        // The + opens "Para:" at the top of the conversation area, like the original (a popover
        // from the title-bar button ended up outside the window).
        .overlay(alignment: .topLeading) {
            ZStack(alignment: .topLeading) {
                if model.showNewChat {
                    ZStack(alignment: .topLeading) {
                        Color.black.opacity(0.001).onTapGesture { model.showNewChat = false }
                        NewChatPicker(isPresented: Binding(get: { model.showNewChat }, set: { model.showNewChat = $0 }))
                            .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface))
                            .overlay(RoundedRectangle(cornerRadius: Radius.lg).stroke(Color.border, lineWidth: 1))
                            .compositingGroup().elevation(Elevation.pop)
                            .padding(.leading, sidebarShown(windowWidth) + (railShown ? Layout.serverRail : 0) + 1 + Space.md).padding(.top, Space.sm)   // where the conversation starts
                            .onExitCommand { model.showNewChat = false }
                    }
                    .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: Motion.fast), value: model.showNewChat)
        }
        // Ajustes and Conectar apps: windows inside the window, like the original.
        .overlay {
            if model.showSetup {
                SetupView { model.showSetup = false }
                    .transition(.opacity)
            } else if model.showSettings {
                OverlaySheet(width: 760, height: 540, onClose: { model.showSettings = false }) { SettingsView() }
                    .transition(.opacity)
            } else if model.showConnectors {
                OverlaySheet(width: 780, height: 820, onClose: { model.showConnectors = false }) { ConnectorsSheet() }
                    .transition(.opacity)
            }
        }
        // One fade for the three (Preparar este Mac had the transition and nothing to run it), in one link: this
        // chain is already long for the compiler.
        .animation(.easeOut(duration: Motion.fast), value: [model.showSetup, model.showSettings, model.showConnectors])
        // Right click anywhere with a menu: the app's own card (AppMenu.swift), not the system's.
        .overlay { InAppBannerLayer() }
        .overlay(alignment: .top) { AnnouncementCard() }
        .motion(Motion.snappy, value: model.announcement)
        .overlay { AppMenuLayer() }
        .onAppear { if appMenuMonitor == nil { appMenuMonitor = model.installAppMenuMonitor() } }
        // Plugins (turned on for this account in the admin panel): read and watched once on.
        .onChange(of: model.features.contains("plugins"), initial: true) { _, on in if on { PluginHost.shared.load() } }
        // After an update the app may carry a newer agent: install it quietly. Then keep an eye out
        // for the next version (the card in the corner says when it's ready).
        .task {
            // The island around the camera notch (NotchIsland.swift): shown only when a Bot works or waits.
            NotchIsland.shared.start(model)
            #if DEBUG
            // The made-up account (`-previewDemo YES`) leaves the agent and updates alone, and can
            // open a screen at launch for screenshots: `-previewRoute settings:Avisos`, `chat:c-pixel`,
            // `connectors`, `new-bot`.
            if DemoData.on {
                guard let r = UserDefaults.standard.string(forKey: "previewRoute") else { return }
                try? await Task.sleep(for: .milliseconds(700))
                let parts = r.split(separator: ":", maxSplits: 1).map(String.init)
                switch parts.first {
                case "settings": model.settingsPage = parts.count > 1 ? parts[1] : nil; model.showSettings = true
                case "chat": if parts.count > 1 { model.selectedConversationId = parts[1]; model.showPanel = true }
                // `cycle-settings` / `cycle-panel`: opens and closes Ajustes, or the Bot's profile, every 2 s (performance work).
                case "cycle-settings":
                    for _ in 0..<200 { model.showSettings.toggle(); try? await Task.sleep(for: .seconds(2)) }
                case "cycle-panel":
                    model.selectedConversationId = "c-pixel"
                    for _ in 0..<200 { model.showPanel.toggle(); try? await Task.sleep(for: .seconds(2)) }
                // `cycle`: opens each chat in turn every 2 s, to measure switching (performance work).
                case "cycle":
                    let ids = model.conversations.values.filter { $0.kind == "direct" }.map(\.id).sorted()
                    for i in 0..<400 where !ids.isEmpty { model.selectedConversationId = ids[i % ids.count]; try? await Task.sleep(for: .seconds(2)) }
                case "connectors": model.showConnectors = true
                case "new-bot": model.showNewBot = true
                case "new-chat": model.showNewChat = true
                case "new-group": model.showNewGroup = true
                case "new-folder": model.showNewFolder = true
                case "search": model.showSearch = true
                case "none": model.selectedConversationId = nil   // the start screen, nothing open
                case "about": model.showAbout = true
                case "phone-qr": model.showPhoneQR = true
                case "import": model.showImport = true
                case "brain-many": model.showBrainForMany = true
                case "setup": model.showSetup = true
                case "thread":
                    if parts.count > 1, let m = model.messages[parts[1]] {
                        model.selectedConversationId = m.conversationId; model.openThreadMessageId = m.id; model.showPanel = true
                    }
                case "ui-png":
                    // The pieces of UI that came with the testers' list (25/10), drawn to PNGs (DebugShots.swift):
                    // `-previewDemo YES -previewRoute ui-png:/tmp/ui`.
                    try? await Task.sleep(for: .seconds(1))
                    DebugShots.newUI(model, dir: parts.count > 1 ? parts[1] : "/tmp/ui")
                    NSApp.terminate(nil)
                case "settings-png":
                    // Settings drawn to a PNG and quit (screenshots without screen recording):
                    // `-previewRoute settings-png:/tmp/out.png -previewSettingsPage Memórias`.
                    try? await Task.sleep(for: .seconds(1))
                    let r = ImageRenderer(content: SettingsView(snapshot: true).environment(model).frame(width: 760, height: 1500).background(Color.bg).environment(\.colorScheme, .dark))
                    r.scale = 2
                    if parts.count > 1, let img = r.nsImage, let tiff = img.tiffRepresentation,
                       let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
                        try? png.write(to: URL(fileURLWithPath: parts[1]))
                    }
                    NSApp.terminate(nil)
                default: break
                }
                return
            }
            #endif
            if let supa = model.store as? SupabaseStore { Updater.shared.link = { try await supa.downloadLink($0) } }
            if LocalServer.active == nil || !LocalServer.canMigrate {
                Task.detached { MacSetup.refreshAgentIfNeeded() }
            }
            Updater.shared.start()
        }
        .overlay { if model.showUpdate { UpdateDialog(updater: Updater.shared) { model.showUpdate = false } } }
        .overlay { if model.showAbout { AboutDialog { model.showAbout = false } } }
        .animation(.easeOut(duration: Motion.fast), value: model.showAbout)
        .overlay { if model.showShortcuts { ShortcutsDialog { model.showShortcuts = false } } }
        .animation(.easeOut(duration: Motion.fast), value: model.showShortcuts)
        .overlay { if model.showImport { ImportBotDialog { model.showImport = false } } }
        .overlay { if model.showPhoneQR { PhoneQRDialog(close: { model.showPhoneQR = false; model.phoneQRPair = false }, target: model.phoneQRPair ? .pair : PhoneQRDialog.previewTab) } }
        .animation(.easeOut(duration: Motion.fast), value: model.showPhoneQR)
        .animation(.easeOut(duration: Motion.fast), value: model.showImport)
        // A file from a chat, seen in the app (AppModel.open): arrows to the chat's other files, space closes.
        .modifier(InAppLook())
        .animation(.easeOut(duration: Motion.fast), value: model.showUpdate)
        // A new Mac (a friend's): once signed in, if the agent or a brain is missing, the checklist opens.
        .task(id: model.connection == .live) {
            guard model.connection == .live, !UserDefaults.standard.bool(forKey: "setupSeen") else { return }
            try? await Task.sleep(for: .seconds(6))   // let the agent's heartbeat arrive first
            if (model.agentOffline && !model.cloudStandby) || model.health == nil || !model.engines.contains(where: \.isReady) { model.showSetup = true }
            else { UserDefaults.standard.set(true, forKey: "setupSeen") }
        }
        // A call with a Bot, full size (it lives as a bar on its conversation otherwise).
        .overlay {
            if let call = model.call, call.expanded, let bot = model.conversations[call.conversationId]?.botIds.first.flatMap({ model.bots[$0] }) {
                CallScreen(session: call, bot: bot).transition(.opacity)
                    .accentColors(model.accent(for: call.conversationId))
            }
        }
        // The spring Call.swift asks for when it opens and closes: a 0.12 s ease here used to win over it (review, 09/11).
        .motion(Motion.spring, value: model.call?.expanded == true)
        // First launch on this Mac: the tour, over everything.
        .overlay {
            if !tourDone {
                OnboardingTour(isPresented: Binding(get: { !tourDone }, set: { tourDone = !$0 })).transition(.opacity)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: tourDone)
        // After an update: what's new, once.
        .overlay {
            if tourDone && !news.isEmpty {
                OverlaySheet(width: 520, height: news.contains { WhatsNew.isMilestone($0.version) } ? 720 : 640, fitsContent: true, onClose: { WhatsNew.markSeen(); news = [] }) {
                    WhatsNewView(releases: news, isAdmin: model.isAccessAdmin, cast: model.celebrationCast, tally: model.celebrationTally) { news = [] }
                }
                .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: news.isEmpty)
        // Engine updates and the encryption code (EngineUpdateViews.swift), apart so this stays checkable.
        .modifier(SetupLayers(ready: tourDone && news.isEmpty))
        // The Dock icon counts the Bots waiting for you (a question, an approval, your hands).
        .onChange(of: Set(model.waitingForYou.map(\.message.conversationId)).count, initial: true) { _, n in
            NSApp.dockTile.badgeLabel = n > 0 ? "\(n)" : nil
        }
    }
}

/// No Bots yet (first launch): the ready Bots first, each already with its job, so the first one starts working
/// (it introduces itself and offers its routine) instead of arriving as a blank "Novo Bot" to fill in. Before,
/// Criar Bot made that blank one and the ready Bots were two clicks away (activation review, 28/10).
struct EmptyStateView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        // With Bots, nothing open (Esc closed it, or none yet): a calm start that's ours. Without, the first Bot.
        if !model.myBots.isEmpty { NothingOpenView() } else { firstBot }
    }

    private var firstBot: some View {
        ScrollView {
            VStack(spacing: Space.lg) {
                VStack(spacing: Space.xs) {
                    Text("Seu primeiro Bot").textStyle(.display).foregroundStyle(Color.text)
                    Text("Escolha um pronto: ele se apresenta e começa pelo trabalho dele.\nVocê aprova cada comando antes de ele rodar.")
                        .textStyle(.body).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                }
                ReadyBots(folder: nil) {}
                    .frame(width: 560)
                Button("Ou crie um do zero") { model.createBot() }
                    .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.link)
            }
            .padding(Space.xxxl)
            .frame(maxWidth: .infinity)
        }
    }
}

/// No conversation open (Alex, 14/11, from another chat app's): the main Bot's mascot, "Oi, Alex" in the screen
/// titles' face, and how to get to one. Its eyes follow the pointer when it comes near, unless Reduzir movimento.
struct NothingOpenView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        let first = AppModel.myName.split(separator: " ").first.map(String.init) ?? ""
        VStack(spacing: Space.md) {
            Mascot(seed: model.primaryBot?.avatarSeed ?? "m:0:4", size: 88, follow: reduceMotion ? .none : .near(260), blinks: !reduceMotion)
                .padding(.bottom, Space.xs)
                .accessibilityHidden(true)
            Text(first.isEmpty ? "Oi" : "Oi, \(first)").screenTitleFont(28).foregroundStyle(Color.text)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: Space.xs) {
                Text("Escolha uma conversa ou pressione")
                HStack(spacing: 3) { Keycap(key: "⌘"); Keycap(key: "K") }
                Text("para ir até uma.")
            }
            .textStyle(.body).foregroundStyle(Color.textMuted)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Escolha uma conversa ou pressione Command K para ir até uma.")
        }
        .padding(Space.xxl)
        // A touch above the middle, where the eye rests in an empty window.
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.bottom, 60)
        .background(Color.bg)
    }
}

/// botd is not reachable.
struct OfflineView: View {
    @Environment(AppModel.self) private var model
    let reason: String
    /// "Ligar o agente" clicked: waiting for the agent to answer.
    @State private var turningOn = false
    /// It didn't come back: why, said here (this screen has no notice above a composer).
    @State private var failure: String?
    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text("Não consegui falar com o agente").textStyle(.title).foregroundStyle(Color.text)
            Text(reason).textStyle(.body).foregroundStyle(Color.textMuted)
            // One click, the same as the notice above the composer: this screen sent people to the Terminal
            // (reviews, 31/10 and 09/11).
            Text(turningOn ? "Ligando o agente… pode levar até um minuto." : "Ligue o agente deste Mac e eu reconecto sozinho.")
                .textStyle(.body).foregroundStyle(Color.textMuted)
            if let failure {
                Label(failure, systemImage: "exclamationmark.triangle.fill")
                    .textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: Space.sm) {
                Button("Ligar o agente") {
                    turningOn = true; failure = nil
                    Task {
                        defer { turningOn = false }
                        // Through lastError so it reaches the app's diary, and taken back so the window doesn't say it too.
                        if let why = await model.turnOnAgent() { model.lastError = why; failure = model.takeError() } else { model.connect() }
                    }
                }
                .buttonStyle(BotButtonStyle(.primary)).disabled(turningOn)
                Button("Tentar agora") { model.connect() }.buttonStyle(BotButtonStyle(.secondary))
            }
            // Who runs the agent by hand still finds the command, small.
            (Text("Ou, no Terminal: ") + Text("cd botd && npm start").font(.system(size: TypeToken.small.size, design: .monospaced)))
                .textStyle(.small).foregroundStyle(Color.textSubtle).textSelection(.enabled)
        }
        .frame(maxWidth: 420)
        .padding(Space.xxxl)
        .animation(.easeOut(duration: Motion.fast), value: failure)
    }
}

extension AppModel {
    /// "Ligar o agente" (the notice above the composer and the offline screen): turns it on and waits up to a
    /// minute for it to answer. Nil when it did; otherwise why it didn't, in words.
    func turnOnAgent() async -> String? {
        do {
            try await MacSetup.turnOnAgent(store)
            for _ in 0..<20 {
                try? await Task.sleep(for: .seconds(3))
                if let h = try? await store.health(), h.model != "offline" { health = h; return nil }
            }
            return MacSetup.agentFailure
        } catch { return error.localizedDescription }
    }
}

/// A chat's file seen over the window (FileViewer, AppModel.lookURL), in its own modifier: one more link in
/// RootView's chain was too much for the compiler in Release.
private struct InAppLook: ViewModifier {
    @Environment(AppModel.self) private var model
    func body(content: Content) -> some View {
        content.overlay { FileViewer() }.animation(.easeOut(duration: Motion.fast), value: model.lookURL)
    }
}
