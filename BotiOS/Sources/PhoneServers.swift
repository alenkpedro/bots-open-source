// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AVFoundation
import BotKitUI

// The iPhone's home, like Slack's on iOS 26 (Alex, 13/11): a glass tab bar (Início, DMs, Atividade, Biblioteca and
// Buscar), Início with the open server on top (PhoneConversations), and Você behind your photo there. A server
// is a folder; its form is the Mac's (BotKitUI ServerFormFields), and the switcher on top opens the list of them.

/// The tabs, each with its own navigation. A chat opened from Buscar or a notification goes to Início.
struct PhoneTabs: View {
    @Environment(AppModel.self) private var model
    /// The tabs, and `you`: not a tab, the sheet your photo opens.
    enum TabId: Hashable { case home, dms, activity, library, search, you }
    @State private var tab: TabId = .home
    /// Início's and DMs' stacks, here so Buscar and a tapped notification can push a chat on them.
    @State private var homePath: [PhoneRoute] = []
    @State private var dmsPath: [PhoneRoute] = []
    @State private var showYou = false
    @State private var youPath: [PhoneYou.Page] = []
    /// Bumped whenever Buscar is chosen, also tapped again while open: its field opens and takes the keyboard.
    @State private var searchCall = 0

    var body: some View {
        TabView(selection: Binding(get: { tab }, set: { new in
            if new == .search { searchCall += 1 }
            tab = new
        })) {
            Tab("Início", systemImage: "house", value: TabId.home) {
                PhoneConversations(path: $homePath, go: go)
            }
            Tab("DMs", systemImage: "bubble.left.and.bubble.right", value: TabId.dms) {
                PhoneConversations(mode: .dms, path: $dmsPath, go: go)
            }
            // In the middle, with the amber count of what waits on you.
            Tab("Atividade", systemImage: "bell", value: TabId.activity) { PhoneActivity(openYou: { go(.you) }) }
                .badge(model.waitingForYou.count)
            Tab("Biblioteca", systemImage: "folder", value: TabId.library) { NavigationStack { PhoneLibrary(openYou: { go(.you) }) } }
            // A plain fifth tab in the same bar (Alex, 13/11: not the round search button apart).
            Tab("Buscar", systemImage: "magnifyingglass", value: TabId.search) {
                PhoneSearch(asTab: true, openYou: { go(.you) }, call: searchCall) { open($0) }
            }
        }
        .sheet(isPresented: $showYou) { PhoneYou(path: $youPath) }
        // A tapped notification opens its conversation; "access" (someone asked to use the Bots) is in Ajustes.
        .onChange(of: Notifier.shared.openConversation) { _, id in
            guard let id else { return }
            if id == "access" { youPath = []; showYou = true } else { open(id) }   // the Ajustes are the sheet's first page now
            Notifier.shared.openConversation = nil
        }
        #if DEBUG
        // `-previewRoute dms|activity|library|you|routines|settings…|search` (demo, debug builds): that tab or page;
        // Início's own routes (chat, server, profile…) are read by PhoneConversations.
        .task {
            guard DemoData.on, let r = UserDefaults.standard.string(forKey: "previewRoute") else { return }
            switch r.split(separator: ":").first.map(String.init) {
            case "dms", "bots": tab = .dms
            case "activity", "waiting": tab = .activity
            case "library": tab = .library
            case "search": tab = .search
            case "you", "more": showYou = true
            case "routines": youPath = [.routines]; showYou = true
            case "settings": youPath = []; showYou = true
            default: break
            }
        }
        #endif
    }

    private func go(_ target: TabId) {
        if target == .you { youPath = []; showYou = true } else { tab = target }
    }
    private func open(_ conversationId: String) {
        showYou = false
        tab = .home
        homePath = [.chat(conversationId)]
    }
}

/// Every tab's top, one component (Alex, 13/11, after Slack's): a dark band of the open server's deep colour (else the
/// app's blue) with everything on it white, the status bar too. The tab's big title on the left in bold, the same on
/// every tab (on Início the server's tile, name and ⌄: the switcher), and on the right, in glass, an optional button
/// and your photo (Você). With a search (Buscar), a round magnifier after the photo opens a field across the whole
/// top, focused, with an ✕ that folds it back (Slack's). Put on a tab's root with `.tabTop(…)`.
struct PhoneTabHeader {
    let title: String
    /// Início: the open server, drawn before the title, and a tap on the title that switches servers.
    var server: ServerEntry? = nil
    var onTitle: (() -> Void)? = nil
    /// Início: how many wait on you in the other servers (amber, after the ⌄).
    var badge = 0
    var extra: (symbol: String, label: String, action: () -> Void)? = nil
    /// Buscar: the words, and whether the field is open (it opens with the tab).
    var search: Binding<String>? = nil
    var searchOpen: Binding<Bool>? = nil
    /// Changes when the Buscar tab is chosen again: the open field takes the keyboard back.
    var searchCall = 0
    /// Buscar: the keyboard's Buscar key (the words go into Buscas recentes).
    var onSubmit: (() -> Void)? = nil
    let openYou: () -> Void
}

/// The header lives in the navigation bar itself, on the band as the bar's background: SwiftUI turns the status bar
/// white only through a visible bar's `toolbarColorScheme(.dark)`, and the band is then exactly status bar + bar, like
/// Slack's. Pushed screens keep their own bars (and the normal status bar); going back brings this one back.
private struct PhoneTabTop: ViewModifier {
    @Environment(AppModel.self) private var model
    let header: PhoneTabHeader
    @FocusState private var typing: Bool
    @Environment(\.colorScheme) private var pageScheme
    /// The page's width: the open search field spans the bar, and a long title stops before the buttons.
    @State private var width: CGFloat = 402
    private var isOpen: Bool { header.searchOpen?.wrappedValue == true }
    private var offline: Bool { if case .offline = model.connection { true } else { false } }

    func body(content: Content) -> some View {
        content
            .toolbar { items }
            .navigationBarTitleDisplayMode(.inline)
            // The title stays for VoiceOver and the back button; the bar draws the header instead.
            .toolbar(removing: .title)
            .toolbarBackground(model.bandStyle, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
            .background { Color.bg.ignoresSafeArea() }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            // Opened (by the tab or the magnifier): the keyboard comes up, ready to type.
            .onChange(of: isOpen, initial: true) { _, open in
                #if DEBUG
                // `-previewRoute search:idle`: the field open without the keyboard, for screenshots of what's under it.
                if UserDefaults.standard.string(forKey: "previewRoute")?.hasSuffix(":idle") == true { return }
                #endif
                if open { DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { typing = true } } else { typing = false }
            }
            .onChange(of: header.searchCall) { if isOpen { typing = true } }
    }

    @ToolbarContentBuilder private var items: some ToolbarContent {
        if isOpen, let search = header.search {
            // The field on the left, as wide as the bar lets a leading item be (wider and it folds into "…"); the ✕ a
            // round glass button on the right, like the magnifier it replaces.
            ToolbarItem(placement: .topBarLeading) { onBand(searchField(search).frame(width: max(0, width - 2 * Space.lg - 50 - Space.lg))) }.bare()
            ToolbarItem(placement: .topBarTrailing) {
                Button("Fechar a busca", systemImage: "xmark") {
                    search.wrappedValue = ""
                    header.searchOpen?.wrappedValue = false
                }
            }
        } else {
            ToolbarItem(placement: .topBarLeading) { onBand(titleItem) }.bare()
            if DevChannel.isOn || offline {
                ToolbarItem(placement: .topBarTrailing) {
                    onBand(HStack(spacing: Space.sm) {
                        if DevChannel.isOn { DevBadge() }
                        if offline { Image(systemName: "wifi.slash").foregroundStyle(.white.opacity(0.8)).accessibilityLabel("Sem conexão") }
                    })
                }
                .bare()
            }
            // One glass capsule (the system groups a placement's buttons): the optional button and your photo.
            ToolbarItemGroup(placement: .topBarTrailing) {
                if let extra = header.extra {
                    Button(extra.label, systemImage: extra.symbol, action: extra.action)
                }
                Button(action: header.openYou) {
                    PersonAvatar(name: model.profile?.name ?? AppModel.myName, size: 30, photo: model.profile?.photo)
                }
                .accessibilityLabel("Você")
                .accessibilityHint("Seu perfil, os aplicativos, as rotinas e os ajustes")
            }
            if let open = header.searchOpen {
                if #available(iOS 26.0, *) { ToolbarSpacer(.fixed, placement: .topBarTrailing) }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Buscar", systemImage: "magnifyingglass") { open.wrappedValue = true }
                }
            }
        }
    }

    /// What sits on the band reads light whatever the page's mode; the top stays a top at the largest sizes.
    private func onBand(_ view: some View) -> some View {
        view.environment(\.colorScheme, .dark).dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    /// Room the title leaves for what's on its right (margins, the capsule, the magnifier, the status).
    private var titleMaxWidth: CGFloat {
        // The bar's margins, a gap, the capsule's padding and ~50 pt a button in it; the bar folds into "…" past this.
        var taken = 2 * Space.lg + Space.xl + 12 + 50
        if header.extra != nil { taken += 50 }
        if header.searchOpen != nil { taken += 50 + Space.sm }
        if offline { taken += 32 }
        if DevChannel.isOn { taken += 64 }
        return max(120, width - taken)
    }

    /// A bar item is sized to what it asks for, so the title gets a fixed room to truncate in (else it vanished).
    private var titleItem: some View {
        Group {
            if let onTitle = header.onTitle {
                Button(action: onTitle) { titleLine(chevron: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Servidor: \(header.title)")
                    .accessibilityHint(header.badge > 0 ? "\(header.badge) esperando você em outros servidores. Toque para trocar." : "Toque para trocar de servidor.")
            } else {
                titleLine(chevron: false).accessibilityAddTraits(.isHeader)
            }
        }
        .frame(width: titleMaxWidth, alignment: .leading)
    }

    private func titleLine(chevron: Bool) -> some View {
        HStack(spacing: Space.sm) {
            if let server = header.server {
                // As it looks on the page: its soft colour over the page's own background, in the page's mode.
                ServerTile(server, size: 32, selected: true)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.bg))
                    .environment(\.colorScheme, pageScheme)
            }
            // SF Pro Expanded, bold, like Slack's titles on iOS 26 (Alex, 14/11); white on the band.
            TabTitleText(text: header.title)
            if chevron { Image(systemName: "chevron.down").font(.system(size: 14, weight: .bold)).foregroundStyle(.white.opacity(0.8)) }
            if header.badge > 0 {
                // The dark theme's amber with its ink: 10:1, and it reads on every band.
                Text("\(header.badge)").scaledFont(size: 12, weight: .bold).monospacedDigit().foregroundStyle(Color.bg)
                    .padding(.horizontal, 6).frame(minWidth: 20, minHeight: 20).background(Capsule().fill(Color.warning)).fixedSize()
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func searchField(_ text: Binding<String>) -> some View {
        HStack(spacing: Space.xs) {
            // On the band's glass the page's muted grey fell under 4.5:1; white, a touch softer than the words.
            Image(systemName: "magnifyingglass").font(.system(size: 16, weight: .medium)).foregroundStyle(.white.opacity(0.9))
            TextField("", text: text, prompt: Text("Buscar").foregroundStyle(.white.opacity(0.9)))
                .textStyle(.body).foregroundStyle(.white)
                .focused($typing)
                .submitLabel(.search).autocorrectionDisabled()
                .onSubmit { header.onSubmit?() }
                .accessibilityLabel("Buscar")
        }
        .padding(.horizontal, Space.md)
        .frame(maxWidth: .infinity, minHeight: 44)
        .glassSurface(Capsule())
    }
}

/// A tab's big title: the kit's screen title (28 pt SF Pro Expanded bold, growing like the large title; the band caps the
/// text size at the first accessibility size, so it stays inside the bar).
private struct TabTitleText: View {
    let text: String
    var body: some View {
        Text(text).screenTitleFont().foregroundStyle(.white)
            .lineLimit(1).truncationMode(.tail).minimumScaleFactor(0.85)
    }
}

private extension ToolbarContent {
    /// An item drawn by us, without the glass the system puts behind toolbar items on iOS 26.
    @ToolbarContentBuilder func bare() -> some ToolbarContent {
        if #available(iOS 26.0, *) { sharedBackgroundVisibility(.hidden) } else { self }
    }
}

extension View {
    /// A tab's root: the shared header in the navigation bar, on the band. The tab's own rows go on the page's background.
    func tabTop(_ header: PhoneTabHeader) -> some View { modifier(PhoneTabTop(header: header)) }

    /// The round glass + over a tab's list, above the tab bar, that opens into the panel of what it makes (Início).
    func floatingCreate(_ label: String, choices: [CreateChoice]) -> some View {
        modifier(FloatingCreate(label: label, choices: choices))
    }
    /// …or the one thing it does (DMs: a new direct message).
    func floatingPlus(_ label: String, action: @escaping () -> Void) -> some View {
        overlay(alignment: .bottomTrailing) {
            PlusDisc(label: label, action: action)
                .padding(.trailing, Space.lg).padding(.bottom, Space.md)
        }
    }
}

/// One thing the + makes: its symbol, its name and a line saying what it is.
struct CreateChoice: Identifiable {
    let title: String
    let detail: String
    let symbol: String
    let action: () -> Void
    var id: String { title }
}

/// The + in the accent: tinted glass on iOS 26, a solid disc before.
private struct PlusDisc: View {
    let label: String
    var hint: String? = nil
    let action: () -> Void
    var body: some View {
        let button = Button(action: action) {
            Image(systemName: "plus").font(.system(size: 22, weight: .semibold)).foregroundStyle(Color.onAccent)
                .frame(width: 56, height: 56).contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityHint(hint ?? "")
        if #available(iOS 26.0, *) {
            button.glassEffect(.regular.tint(Color.accent).interactive(), in: Circle())
        } else {
            button.background(Circle().fill(Color.accent)).elevation(Elevation.pop)
        }
    }
}

/// Início's +, like Slack's on iOS 26 (Alex, 13/11): a tap morphs the glass + into a glass panel above the tab bar, as
/// wide as the page's margins allow, a row for each thing it makes; a tap outside or a choice morphs it back. It was a Menu, which
/// lit up on a tap and never opened (on the phone and the simulator), so it's our own panel now.
private struct FloatingCreate: ViewModifier {
    let label: String
    let choices: [CreateChoice]
    @State private var open = false
    private static var barInset: CGFloat { if #available(iOS 26.0, *) { 21 } else { Space.lg } }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// VoiceOver lands on the first choice when the panel opens.
    @AccessibilityFocusState private var focused: String?

    func body(content: Content) -> some View {
        content
            // A light dim over the list: a tap anywhere on it closes the panel.
            .overlay {
                if open {
                    Color.black.opacity(0.16).ignoresSafeArea()
                        .contentShape(Rectangle())
                        .onTapGesture { set(false) }
                        .accessibilityHidden(true)
                        .transition(.opacity)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                // The tab bar's glass sits 21 pt from the screen's edge (measured on iOS 26): the + lines up with its right
                // edge, not the page's 16 pt margin (Alex, 14/11).
                morphing.padding(.trailing, Self.barInset).padding(.bottom, Space.md)
            }
            .onDisappear { open = false }
    }

    /// Springs where it can, a crossfade with Reduzir movimento.
    private func set(_ value: Bool, then action: (() -> Void)? = nil) {
        if value { Haptics.light() }
        withAnimation(reduceMotion ? .easeOut(duration: Motion.base) : Motion.spring) { open = value }
        if value { DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { focused = choices.first?.id } }
        action?()
    }

    /// The panel grows out of the + and folds back into it, anchored at the corner they share. It was one Liquid Glass
    /// shape morphing between them: the rows rode inside a blue blob that shrank toward the middle, and the + then
    /// jumped back to its corner, larger (Alex, 14/11: "um pequeno bug"). Reduzir movimento: a crossfade.
    @ViewBuilder private var morphing: some View {
        ZStack(alignment: .bottomTrailing) {
            if open {
                Group {
                    if #available(iOS 26.0, *) {
                        panel.glassEffect(.regular, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                    } else {
                        panel
                            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                            .elevation(Elevation.pop)
                    }
                }
                .transition(reduceMotion ? .opacity : .scale(scale: 0.15, anchor: .bottomTrailing).combined(with: .opacity))
            } else {
                PlusDisc(label: label, hint: "Abre o que dá para criar") { set(true) }
                    .transition(reduceMotion ? .opacity : .scale(scale: 0.6).combined(with: .opacity))
            }
        }
    }

    private var panel: some View {
        // At the largest text sizes the rows outgrow the room above the tab bar: then they scroll inside the panel.
        ViewThatFits(in: .vertical) {
            rows
            ScrollView { rows }.scrollBounceBehavior(.basedOnSize)
        }
        // Nearly the whole width: the page's and the tab bar's margins on each side (Alex, 13/11).
        .containerRelativeFrame(.horizontal, alignment: .trailing) { w, _ in w - 2 * Self.barInset }
        // Modal for VoiceOver: only the panel is read, and the escape gesture closes it.
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { set(false) }
    }

    private var rows: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(choices) { choice in
                Button { set(false, then: choice.action) } label: { row(choice) }
                    .buttonStyle(PanelRowStyle())
                    .accessibilityFocused($focused, equals: choice.id)
            }
        }
        .padding(Space.sm)
    }

    private func row(_ choice: CreateChoice) -> some View {
        HStack(spacing: Space.md) {
            Image(systemName: choice.symbol).font(.system(size: 19, weight: .medium)).foregroundStyle(Color.text)
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(choice.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Text(choice.detail).textStyle(.small).foregroundStyle(Color.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Space.sm).padding(.vertical, Space.sm)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A panel row: a soft wash under the finger.
private struct PanelRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.text.opacity(configuration.isPressed ? 0.08 : 0)))
    }
}

/// The servers' sheet, from the name on top of Início: every server (what's new, the amber count of what waits on you)
/// and Novo servidor; no "Todos" (what's in no server is in DMs). A tap opens one and closes the sheet.
struct PhoneServerPicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let onNew: () -> Void
    /// The open server's settings, from here (Alex, 13/11: "onde fica as configurações do servidor?" — it was a long
    /// press nobody could find).
    @State private var editing: Conversation?
    /// The list's own height: the sheet is as tall as what's in it, Novo servidor at its foot, and grows with the
    /// servers (Alex, 14/11: half the screen was empty under two servers).
    @State private var listHeight: CGFloat = 280
    var body: some View {
        NavigationStack {
            ScrollView {
              VStack(spacing: 0) {
                if let f = model.openServer {
                    let e = model.serverEntry(f)
                    Button { editing = f } label: {
                        HStack(spacing: Space.md) {
                            ServerTile(e, size: 36, selected: true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Ajustes de \(e.name)").textStyle(.callout).foregroundStyle(Color.text).lineLimit(1)
                                Text("Nome, ícone, cor e do que é o projeto").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                            }
                            Spacer(minLength: Space.sm)
                            Image(systemName: "chevron.right").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        }
                        .padding(Space.md)
                        .frame(minHeight: 44)
                        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Abre os ajustes do servidor aberto")
                    .padding(.horizontal, Space.md).padding(.top, Space.sm)
                }
                ServerPicker(model.phoneServerEntries, selected: model.openServer?.id, onPick: { e in
                    Haptics.light()
                    withAnimation(Motion.snappy) { model.openServer(e.serverId) }
                    dismiss()
                }, onNew: onNew)
                .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
              }
              .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { listHeight = $0 }
            }
            .scrollBounceBehavior(.basedOnSize)
            .background(Color.bg)
            .navigationTitle("Servidores").navigationBarTitleDisplayMode(.inline)
            .toolbar { CloseItem { dismiss() } }
            .sheet(item: $editing) { PhoneServerForm(editing: $0) }
        }
        // The list plus the bar over it (the title row and the grabber's room); past the screen, it scrolls.
        .presentationDetents([.height(listHeight + Self.chrome)])
        .presentationDragIndicator(.visible)
    }

    private static let chrome: CGFloat = 76
}

extension AppModel {
    /// The band on every tab's top, like Slack's purple: the open server's deep shade, else the app's blue; the same in
    /// light and dark, white on it at 5.6:1 or more. A slight diagonal fall to darker, as Slack's.
    var bandColor: Color { BotHue.deep(openServer.map { serverEntry($0).hue }) }
    var bandStyle: LinearGradient {
        LinearGradient(colors: [bandColor, bandColor.mix(with: .black, by: 0.18)], startPoint: .topLeading, endPoint: .bottomTrailing)
    }
    /// The servers as the iPhone lists them: only real ones (the first entry is the DMs, a tab of its own here).
    var phoneServerEntries: [ServerEntry] { Array(serverEntries.dropFirst()) }
    /// Routines that run today, for Início's card and Você.
    var routinesToday: Int {
        routines.values.filter { r in r.enabled && r.nextRunAt.map { Calendar.current.isDateInToday($0) } == true }.count
    }
}

/// Você, behind your photo on Início: you (your profile and Ajustes), the connected apps, every Bot's routines and
/// Ajustes, as Ajustes' rows.
struct PhoneYou: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    enum Page: Hashable { case settings, apps, routines }
    @Binding var path: [Page]

    var body: some View {
        // Your photo opens the Ajustes themselves (Alex, 14/11: a "Você" page with one row to them was a step too
        // many); Aplicativos conectados and Rotinas are rows there.
        NavigationStack(path: $path) {
            PhoneSettings(embedded: true)
            .toolbar { CloseItem { dismiss() } }
            .navigationDestination(for: Page.self) { page in
                switch page {
                case .settings: PhoneSettings(embedded: true)
                case .apps: PhoneConnectorCatalog().navigationTitle("Aplicativos").navigationBarTitleDisplayMode(.inline)
                case .routines: PhoneRoutines()
                }
            }
        }
    }

    private func link(_ page: Page, _ title: String, symbol: String, tint: SettingsTint, value: String? = nil) -> some View {
        NavigationLink(value: page) { SettingsLinkLabel(title, symbol: symbol, tint: tint, value: value) }
            .buttonStyle(.settingsRow)
    }
}

/// Every Bot's routines in one place (each Bot's are also in its profile): by Bot, with the shared card (when, next
/// run, on/off, Testar, Histórico, apagar).
struct PhoneRoutines: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        let bots = model.myBots.filter { !model.routines(of: $0.id).isEmpty }
        List {
            ForEach(bots) { b in
                Section {
                    ForEach(model.routines(of: b.id)) { r in
                        RoutineCard(routine: r).listRowBackground(Color.bg).listRowSeparator(.hidden)
                    }
                } header: {
                    HStack(spacing: Space.sm) {
                        BotAvatar(name: b.name, seed: b.avatarSeed, size: 22, photo: b.avatarUrl)
                        Text(b.name).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                    }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Color.bg)
        .overlay {
            if bots.isEmpty {
                ContentUnavailableView("Nenhuma rotina ainda", systemImage: "clock.arrow.circlepath",
                                       description: Text("Peça a um Bot o que fazer e quando. Por exemplo: “todo dia às 9h, resuma meus e-mails”."))
            }
        }
        .softBottomEdge()
        .barTitle("Rotinas")
    }
}

/// Atividade (Alex, 14/11, after Slack's on iOS 26): "Esperando você" with Limpar tudo on its right, the request on top
/// a card you can answer right there (question, approval, the computer), the others a line each under "Na fila" (Alex,
/// 29/10), then what the Bots did, by day. A card or a row of work opens its chat here.
struct PhoneActivity: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize
    let openYou: () -> Void
    @State private var path: [PhoneRoute] = []
    @State private var confirmClear = false
    @State private var confirmAllow = false
    /// The request picked from "Na fila" to answer first (else the list's first).
    @State private var top: String?

    /// Passwords, money and sharing ("Sempre com você") stay one by one, as on the Mac's "Permitir os N".
    private var allowable: [Approval] {
        model.waitingForYou.compactMap { w in w.kind == "approval" && !AppModel.onTheFloor(w) && model.risk(w) != .high ? model.approval(for: w.message) : nil }
    }
    /// Limpar tudo: approvals refused, questions dismissed; your hands on a computer stay (only you can do that).
    private func clearWaiting() {
        for w in model.waitingForYou {
            if w.kind == "approval", let a = model.approval(for: w.message) { model.decide(a, approve: false) }
            else if w.kind == "question", let q = model.question(for: w.message) { model.dismiss(q) }
        }
    }
    /// A request's chat, scrolled to the request itself and flashed.
    private func open(_ w: AppModel.Waiting) {
        model.jumpRequest = AppModel.JumpRequest(messageId: w.message.id)
        path = [.chat(w.message.conversationId)]
    }

    private static func when(_ r: Run) -> Date { r.finishedAt ?? r.startedAt ?? r.createdAt }
    /// One line of work: a run, and how many like it came right before (the same Bot, chat and state: "2 na fila").
    struct Work: Identifiable { let run: Run; var count: Int; var id: String { run.id } }
    struct WorkDay: Identifiable { let day: Date; let items: [Work]; var id: Date { day } }
    /// The Bots' work of the last week, newest first, by day (a new Bot's hello isn't work).
    private var recent: [WorkDay] {
        let since = Date().addingTimeInterval(-7 * 24 * 3600)
        let runs = model.runs.values.filter { $0.intro != true && model.bots[$0.botId] != nil && Self.when($0) > since }
            .sorted { Self.when($0) > Self.when($1) }.prefix(30)
        var days: [WorkDay] = []
        for r in runs {
            let day = Calendar.current.startOfDay(for: Self.when(r))
            var items = days.last?.day == day ? days.removeLast().items : []
            if let last = items.last, last.run.botId == r.botId, last.run.conversationId == r.conversationId, last.run.status == r.status {
                items[items.count - 1].count += 1
            } else {
                items.append(Work(run: r, count: 1))
            }
            days.append(WorkDay(day: day, items: items))
        }
        return days
    }

    var body: some View {
        let waiting = model.waitingForYou
        let days = recent
        NavigationStack(path: $path) {
            List {
                if !waiting.isEmpty {
                    waitingHeader(waiting.count)
                    // One card, the rest in a line each: a card for every request pushed the second one a screen down.
                    let first = waiting.first { $0.message.id == top } ?? waiting[0]
                    card(first).id(first.message.id)
                    let rest = waiting.filter { $0.message.id != first.message.id }
                    if !rest.isEmpty {
                        bare(Text("Na fila · \(rest.count)").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                                .padding(.leading, Space.xs)
                                .accessibilityLabel(rest.count == 1 ? "Na fila, 1 pedido" : "Na fila, \(rest.count) pedidos")
                                .accessibilityAddTraits(.isHeader),
                             top: Space.sm, bottom: Space.xs)
                        ForEach(Array(rest.enumerated()), id: \.element.message.id) { i, w in
                            queued(w, first: i == 0, last: i == rest.count - 1)
                        }
                    }
                    if allowable.count > 1 { allowAllRow }
                } else if !days.isEmpty {
                    nothingWaiting
                }
                if !days.isEmpty {
                    sectionTitle("Trabalho recente").padding(.top, waiting.isEmpty ? 0 : Space.lg)
                    ForEach(days) { d in workDay(d) }
                }
            }
            .listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 1)
            .scrollContentBackground(.hidden)
            // The grouped ground of Ajustes: the cards stand on it in both modes (white on grey, grey on near black).
            .background(Color.settingsPage.ignoresSafeArea())
            .contentMargins(.bottom, Space.xl, for: .scrollContent)
            // Nothing at all: one calm block in the middle instead of empty sections.
            .overlay { if waiting.isEmpty && days.isEmpty { allQuiet } }
            .softBottomEdge()
            .navigationTitle("Atividade")
            .tabTop(PhoneTabHeader(title: "Atividade", openYou: openYou))
            .refreshable { await model.reconnectAndWait() }
            .phoneRoutes(path: $path)
            .confirmationDialog("Limpar tudo o que está esperando você?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Limpar tudo", role: .destructive) { Haptics.warning(); clearWaiting() }
            } message: { Text("Os pedidos de permissão são negados e as perguntas dispensadas. Os Bots seguem sem elas.") }
            .confirmationDialog(allowable.count == 1 ? "Permitir o pedido?" : "Permitir os \(allowable.count) pedidos?", isPresented: $confirmAllow, titleVisibility: .visible) {
                Button("Permitir todos") { Haptics.success(); allowable.forEach { model.decide($0, approve: true) } }
            } message: { Text("Cada Bot segue com o que pediu. Senhas, dinheiro e compartilhamento continuam um por um.") }
        }
    }

    /// A row of the list that draws itself on the ground, no separators.
    private func bare<V: View>(_ view: V, top: CGFloat = 0, bottom: CGFloat = 0) -> some View {
        view.listRowBackground(Color.clear).listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: top, leading: Space.lg, bottom: bottom, trailing: Space.lg))
    }

    /// "Esperando você" with the amber count (the one "esperando você" look) and Limpar tudo on the right. At the
    /// largest text sizes Limpar tudo goes under the title instead of squeezing it.
    private func waitingHeader(_ n: Int) -> some View {
        let clearable = model.waitingForYou.contains { $0.kind == "approval" || $0.kind == "question" }
        let title = HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
            Text("Esperando você").textStyle(.title).foregroundStyle(Color.text)
            Text("\(n)").scaledFont(size: 13, weight: .bold).monospacedDigit().foregroundStyle(Color.bg)
                .padding(.horizontal, 7).frame(minWidth: 22, minHeight: 22).background(Capsule().fill(Color.warning)).fixedSize()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(n == 1 ? "Esperando você, 1 pedido" : "Esperando você, \(n) pedidos")
        .accessibilityAddTraits(.isHeader)
        let clear = Button { confirmClear = true } label: {
            Text("Limpar tudo").textStyle(.body).foregroundStyle(Color.link).touchReach(x: Space.sm, y: 11)
        }
        .buttonStyle(.plain)
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Space.sm))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Space.sm))
        return bare(layout {
            title
            if !typeSize.isAccessibilitySize { Spacer(minLength: Space.sm) }
            if clearable { clear }
        }
        .frame(minHeight: 44), top: Space.md, bottom: Space.xs)
    }

    private func sectionTitle(_ text: String) -> some View {
        bare(Text(text).textStyle(.title).foregroundStyle(Color.text).accessibilityAddTraits(.isHeader).frame(minHeight: 44, alignment: .leading),
             top: Space.sm, bottom: 0)
    }

    /// A request as a card, with Dispensar (a question) or Negar (an approval) on a swipe and when held.
    private func card(_ w: AppModel.Waiting) -> some View {
        let approval = w.kind == "approval" ? model.approval(for: w.message) : nil
        let question = w.kind == "question" ? model.question(for: w.message) : nil
        return bare(ActivityRequestCard(waiting: w) { open(w) }, top: Space.xs, bottom: Space.sm)
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                if let approval, !AppModel.onTheFloor(w) { Button("Negar", role: .destructive) { Haptics.warning(); model.decide(approval, approve: false) } }
                if let question { Button("Dispensar", role: .destructive) { model.dismiss(question) } }
            }
            .contextMenu {
                Button("Abrir a conversa", systemImage: "bubble.left.and.text.bubble.right") { open(w) }
                if let approval, !AppModel.onTheFloor(w) {
                    Button("Negar", systemImage: "xmark", role: .destructive) { Haptics.warning(); model.decide(approval, approve: false) }
                }
                if let question { Button("Dispensar", systemImage: "xmark", role: .destructive) { model.dismiss(question) } }
            }
    }

    /// A request in the queue: one line of a group (its corners on the first and the last), a tap brings it up as the card;
    /// Negar or Dispensar on a swipe, as on the card.
    private func queued(_ w: AppModel.Waiting, first: Bool, last: Bool) -> some View {
        let approval = w.kind == "approval" && !AppModel.onTheFloor(w) ? model.approval(for: w.message) : nil
        let question = w.kind == "question" ? model.question(for: w.message) : nil
        let r = Radius.phoneGroup
        let shape = UnevenRoundedRectangle(topLeadingRadius: first ? r : 0, bottomLeadingRadius: last ? r : 0,
                                           bottomTrailingRadius: last ? r : 0, topTrailingRadius: first ? r : 0, style: .continuous)
        return bare(RequestQueueRow(waiting: w, pick: { withAnimation(Motion.snappy) { top = w.message.id } }, open: { open(w) })
            .background(shape.fill(Color.settingsCard))
            .overlay(alignment: .top) {
                if !first { Rectangle().fill(Color.border).frame(height: 0.5).padding(.leading, Space.md + 32 + Space.sm) }
            }
            .clipShape(shape), top: 0, bottom: last ? Space.sm : 0)
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                if let approval { Button("Negar", role: .destructive) { Haptics.warning(); model.decide(approval, approve: false) } }
                if let question { Button("Dispensar", role: .destructive) { model.dismiss(question) } }
            }
    }

    /// Two or more approvals that can go together: one line under the cards, asked once more first.
    private var allowAllRow: some View {
        bare(Button { confirmAllow = true } label: {
            Label("Permitir os \(allowable.count) pedidos", systemImage: "checkmark.circle")
                .textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.link)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain), top: 0, bottom: Space.xs)
    }

    /// Nothing waits, but there's work to show: a quiet line where the cards would be.
    private var nothingWaiting: some View {
        bare(HStack(spacing: Space.md) {
            Mascot(seed: model.primaryBot?.avatarSeed ?? "m:0:4", size: 40).asleep()
            VStack(alignment: .leading, spacing: 2) {
                Text("Nada esperando você").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Text("Perguntas e permissões dos Bots aparecem aqui.").textStyle(.small).foregroundStyle(Color.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine), top: Space.lg, bottom: Space.sm)
    }

    /// Nothing waits and nothing was done this week.
    private var allQuiet: some View {
        VStack(spacing: Space.md) {
            Mascot(seed: model.primaryBot?.avatarSeed ?? "m:0:4", size: 72).asleep()
            Text("Nada esperando você").textStyle(.title).foregroundStyle(Color.text)
            Text("Quando um Bot precisar de você, aparece aqui.").textStyle(.small).foregroundStyle(Color.textMuted)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, Space.xxl)
        .accessibilityElement(children: .combine)
    }

    /// One day of work: "Hoje", "Ontem" or the date, then its rows in one group, like Ajustes'.
    private func workDay(_ d: WorkDay) -> some View {
        bare(VStack(alignment: .leading, spacing: Space.xs) {
            Text(Self.dayTitle(d.day)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                .padding(.leading, Space.xs).accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(Array(d.items.enumerated()), id: \.element.id) { i, work in
                    if i > 0 { Rectangle().fill(Color.border).frame(height: 0.5).padding(.leading, Space.md + 40 + Space.md) }
                    Button { path = [.chat(work.run.conversationId)] } label: { workRow(work) }
                        .buttonStyle(ActivityRowStyle())
                }
            }
            .background(RoundedRectangle(cornerRadius: Radius.phoneGroup, style: .continuous).fill(Color.settingsCard))
            .clipShape(RoundedRectangle(cornerRadius: Radius.phoneGroup, style: .continuous))
        }, top: Space.sm, bottom: Space.sm)
    }

    private static func dayTitle(_ day: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(day) { return "Hoje" }
        if cal.isDateInYesterday(day) { return "Ontem" }
        return day.formatted(.dateTime.weekday(.wide).day().month(.wide)).capitalizedFirst
    }

    /// One piece of work: the Bot and where, what it did (its last words) or is doing now, and the hour.
    private func workRow(_ work: Work) -> some View {
        let r = work.run
        let bot = model.bots[r.botId]
        let said = model.thread(r.conversationId).last { $0.authorBotId == r.botId && $0.kind == "text" && $0.createdAt >= r.createdAt }
            .map { AppModel.plainText($0.body) }.flatMap { $0.isEmpty ? nil : $0 }
        let (text, tint): (String, Color) = switch r.status {
        case "running": ((model.activity(r, in: r.conversationId) ?? "Trabalhando").capitalizedFirst, Color.success)
        case "waiting_user": ("Esperando você", Color.warning)
        case "queued": (work.count > 1 ? "\(work.count) pedidos na fila" : "Na fila", Color.textMuted)
        case "done": (said ?? "Terminou", Color.textMuted)
        case "error": ("Não conseguiu terminar", Color.danger)
        default: ("Parou antes de terminar", Color.textMuted)
        }
        let place = model.conversations[r.conversationId].flatMap { c in
            c.kind == "group" ? "#" + ChannelName.display(c.title ?? AppModel.groupTitle(c, model.members(c))) : nil
        }
        let name = Text(bot?.name ?? "Bot").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
        let hour = Text(Self.when(r).formatted(.dateTime.hour().minute())).textStyle(.small).monospacedDigit().foregroundStyle(Color.textSubtle)
        let big = typeSize.isAccessibilitySize
        return HStack(alignment: .top, spacing: Space.md) {
            if !big {
                // The tile the Bot has on DMs and Buscar; working shows in the green line, not as a dot on the face.
                BotTile(seed: bot?.avatarSeed ?? "m:0:0", photo: bot?.avatarUrl, size: 40, busy: r.status == "running")
            }
            VStack(alignment: .leading, spacing: 2) {
                if big {
                    // The largest sizes: one thing a line (name, place, what, when) instead of a line torn in three.
                    name
                    if let place { Text(place).textStyle(.small).foregroundStyle(Color.textMuted) }
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                        name.lineLimit(1).layoutPriority(1)
                        if let place { Text(place).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                        Spacer(minLength: Space.sm)
                        hour
                    }
                }
                Text(text).textStyle(.small).foregroundStyle(tint).lineLimit(big ? 4 : 2).multilineTextAlignment(.leading)
                if big { hour }
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.md)
        .frame(maxWidth: .infinity, minHeight: Layout.listRowPhone, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Abre a conversa")
    }
}

private extension String {
    /// "quarta-feira, 11 de novembro" → "Quarta-feira, 11 de novembro".
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

/// A row in a group: a soft wash under the finger.
private struct ActivityRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(Color.text.opacity(configuration.isPressed ? 0.06 : 0))
    }
}

/// A request as an object you act on (Alex, 14/11): the Bot, the kind and the time on one line; what it asks as the
/// title, whole; why, under it; then the answer right here (the options, a line to write, Permitir) and the actions in one
/// row at the bottom, the main one in the Bot's colour. Dispensar and Negar are also a swipe and the card's menu.
struct ActivityRequestCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize
    let waiting: AppModel.Waiting
    let open: () -> Void
    /// The options picked before Responder (several, when the question takes several).
    @State private var picked: [String] = []
    @State private var reply = ""
    @State private var always = false
    /// More than this and the options don't fit a card: they're chosen in the chat.
    static let inlineOptions = 6
    private static let shape = RoundedRectangle(cornerRadius: Radius.phoneGroup, style: .continuous)

    var body: some View {
        let w = waiting
        let bot = w.message.authorBotId.flatMap { model.bots[$0] }
        let risk = model.risk(w)
        let accent = bot.map { AccentColors.bot($0.avatarSeed) } ?? .standard
        VStack(alignment: .leading, spacing: 0) {
            meta(bot)
            Text(AppModel.plainText(w.message.body)).textStyle(.title).foregroundStyle(Color.text)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, Space.md)
            if let why = context, !why.isEmpty {
                Text(why).textStyle(.small).foregroundStyle(Color.textMuted)
                    .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Space.xs)
            }
            middle(ink: accent.ink)
            actions.padding(.top, Space.lg)
        }
        .padding(Space.lg + 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Self.shape.fill(Color.settingsCard))
        .overlay(Self.shape.strokeBorder(Color.border.opacity(0.7), lineWidth: 0.5))
        // An object resting on the ground: a contact shadow and a wide soft one (only light mode shows them).
        .shadow(color: .black.opacity(0.04), radius: 1, y: 1)
        .shadow(color: .black.opacity(0.07), radius: 14, y: 6)
        .accentColors(accent)
        .contentShape(Self.shape)
        .onTapGesture(perform: open)
        .onChange(of: w.message.id) { always = false; reply = ""; picked = [] }
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Abrir a conversa", open)
    }

    // MARK: Parts

    private var approval: Approval? { waiting.kind == "approval" ? model.approval(for: waiting.message) : nil }
    private var question: Question? { waiting.kind == "question" ? model.question(for: waiting.message) : nil }
    private var multiple: Bool { waiting.message.payload["multiple"]?.bool == true }
    private var floor: Bool { AppModel.onTheFloor(waiting) }

    /// Why the Bot asks (its brief), else what the card can't hold.
    private var context: String? {
        let why = waiting.message.payload[snake: "brief"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let why, !why.isEmpty { return why }
        if let q = question {
            if q.options.count > Self.inlineOptions { return "São \(q.options.count) opções: escolha na conversa." }
            if multiple { return "Marque quantas quiser." }
        }
        if waiting.kind == "takeover" { return "Precisa das suas mãos no computador para seguir." }
        return nil
    }

    /// The mascot, the name, the kind (its symbol in its colour) and how long ago, one line.
    private func meta(_ bot: Bot?) -> some View {
        let tag = AppModel.requestTag(waiting)
        let name = Text(bot?.name ?? "Bot").fontWeight(.semibold).foregroundStyle(Color.text)
        // The kind's glyph: amber for what asks permission (the "waiting" colour), else the Bot's own colour.
        let glyph = waiting.kind == "approval" ? tag.tint : bot.map { BotHue.inkColor(for: $0.avatarSeed) } ?? tag.tint
        let kind = Text(Image(systemName: tag.symbol)).foregroundStyle(glyph)
            + Text(" \(tag.text) · \(AppModel.ago(waiting.message.createdAt))").foregroundStyle(Color.textMuted)
        let face = BotTile(seed: bot?.avatarSeed ?? "m:0:0", photo: bot?.avatarUrl, size: 32)
        return Group {
            if typeSize.isAccessibilitySize {
                // The largest sizes: the face and name on a line, the kind and time under them, instead of one torn line.
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack(spacing: Space.sm) { face; name.textStyle(.small).lineLimit(2) }
                    kind.textStyle(.small)
                }
            } else {
                HStack(spacing: Space.sm) {
                    face
                    (name + Text("  ") + kind).textStyle(.small).lineLimit(1)
                    Spacer(minLength: 0)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func middle(ink: Color) -> some View {
        let command = waiting.message.payload["command"]?.string ?? ""
        let risk = model.risk(waiting)
        if !command.isEmpty {
            Text(command).scaledFont(size: 14, design: .monospaced).foregroundStyle(Color.text).lineLimit(5)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.text.opacity(0.05)))
                .textSelection(.enabled)
                .padding(.top, Space.md)
                .accessibilityLabel("Comando: \(command)")
        }
        if risk == .high {
            riskNote("exclamationmark.triangle.fill", command.isEmpty ? "Isso não dá para desfazer. Confira na conversa antes."
                     : "Esse comando não dá para desfazer. Confira na conversa antes.", tint: .danger)
        } else if risk == .sensitive {
            let tag = AppModel.requestTag(waiting)
            riskNote(tag.symbol, "Envolve \(tag.text.lowercased()). Pedidos assim você decide na conversa, um por um.", tint: .warning)
        }
        if let approval, !floor, risk != .high, let rule = model.topicOffer(approval) ?? model.alwaysRule(approval).map({ ($0.label, $0.explains) }) {
            // A box, not a switch: it goes with Permitir, it doesn't act on its own.
            Button { always.toggle() } label: {
                HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                    Image(systemName: always ? "checkmark.square.fill" : "square").foregroundStyle(always ? ink : Color.textSubtle)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(rule.0).foregroundStyle(Color.text)
                        Text(rule.1).textStyle(.caption).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .textStyle(.small)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.top, Space.sm)
            .accessibilityValue(always ? "marcado" : "desmarcado")
        }
        if let q = question, q.options.count <= Self.inlineOptions {
            // The options as one list with hairlines, not boxes in the card (critic, 14/11); a free answer is its last line.
            let custom = q.allowCustom || q.options.isEmpty
            VStack(spacing: 0) {
                ForEach(Array(q.options.enumerated()), id: \.element) { i, o in
                    if i > 0 { hairline }
                    option(o, ink: ink)
                }
                if custom {
                    if !q.options.isEmpty { hairline }
                    HStack(alignment: .center, spacing: Space.sm) {
                        Image(systemName: "pencil").foregroundStyle(reply.isEmpty ? Color.textSubtle : ink)
                            .frame(width: 22)
                        TextField(q.options.isEmpty ? "Sua resposta" : "Outra resposta", text: $reply, axis: .vertical)
                            .lineLimit(1...4)
                            .onChange(of: reply) { if !reply.isEmpty && !multiple { picked = [] } }
                    }
                    .textStyle(.body)
                    .padding(.vertical, Space.sm + 2)
                    .frame(minHeight: 44)
                }
            }
            .padding(.top, Space.sm)
        }
    }

    private var hairline: some View {
        Rectangle().fill(Color.border).frame(height: 0.5).padding(.leading, 22 + Space.sm)
    }

    private func riskNote(_ symbol: String, _ text: String, tint: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
            Image(systemName: symbol)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
        .textStyle(.small).fontWeight(.medium).foregroundStyle(tint)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(tint.opacity(0.1)))
        .padding(.top, Space.md)
        .accessibilityElement(children: .combine)
    }

    /// An option: a circle (one answer) or a square (several), picked in the Bot's colour. Nothing is sent until Responder.
    private func option(_ o: String, ink: Color) -> some View {
        let on = picked.contains(o)
        return Button {
            Haptics.light()
            if multiple { if on { picked.removeAll { $0 == o } } else { picked.append(o) } }
            else { picked = on ? [] : [o]; if !on { reply = "" } }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                Image(systemName: multiple ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                    .foregroundStyle(on ? ink : Color.textSubtle).frame(width: 22)
                Text(o).fontWeight(on ? .semibold : .regular).foregroundStyle(Color.text)
                    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .textStyle(.body)
            .padding(.vertical, Space.sm + 2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// The answer: what's picked (joined by "; ", as the chat's card sends several) and what's written.
    private var answer: String {
        let text = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        return (picked + (text.isEmpty ? [] : [text])).joined(separator: "; ")
    }

    /// The actions in one row, the main one on the right in the Bot's colour; one under the other at the largest sizes.
    @ViewBuilder private var actions: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Space.sm)) : AnyLayout(HStackLayout(spacing: Space.sm))
        let risk = model.risk(waiting)
        // Vertical: the main action on top, where the eye lands after the title.
        let stacked = typeSize.isAccessibilitySize
        layout {
            if let approval {
                if floor {
                    Button("Decidir na conversa", action: open).buttonStyle(ActivityButtonStyle(.primary))
                } else {
                    let refuse = { Haptics.warning(); model.decide(approval, approve: false) }
                    let main: (String, () -> Void) = risk == .high ? ("Ver na conversa", open) : ("Permitir", {
                        if always {
                            if model.topicOffer(approval) != nil { model.allowInTopic(approval) } else { model.alwaysAllow(approval) }
                        }
                        Haptics.success()
                        model.decide(approval, approve: true)
                    })
                    // What can't be undone isn't a "go" in the Bot's colour: the main button is ink, and it only opens the chat.
                    let style = ActivityButtonStyle(risk == .high ? .ink : .primary)
                    if stacked { Button(main.0, action: main.1).buttonStyle(style) }
                    Button("Negar", action: refuse).buttonStyle(ActivityButtonStyle(.quiet))
                    if !stacked { Button(main.0, action: main.1).buttonStyle(style) }
                }
            } else if let q = question {
                let send = { Haptics.success(); model.answer(q, answer); picked = []; reply = "" }
                let inline = q.options.count <= Self.inlineOptions
                let main = inline ? Button("Responder", action: send).buttonStyle(ActivityButtonStyle(.primary)).disabled(answer.isEmpty)
                    : Button("Ver as \(q.options.count) opções", action: open).buttonStyle(ActivityButtonStyle(.primary)).disabled(false)
                if stacked { main }
                if inline { Button("Abrir a conversa", action: open).buttonStyle(ActivityButtonStyle(.quiet)) }
                if !stacked { main }
            } else {
                Button("Assumir o computador", action: open).buttonStyle(ActivityButtonStyle(.primary))
            }
        }
    }
}

/// The card's buttons: 44 pt or taller, the label whole (two lines before it ever shrinks). Primary in the Bot's bright
/// colour with its label at 4.5:1 or more (`AccentColors.button`; the deep shade made yellow a muddy olive, 14/11), quiet an
/// outline like the filter pills', so a main one still off (grey) never looks like it.
struct ActivityButtonStyle: ButtonStyle {
    enum Kind { case primary, quiet, ink }
    let kind: Kind
    init(_ kind: Kind) { self.kind = kind }
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accentColors) private var accent

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radius.md + 2, style: .continuous)
        let (bg, fg): (Color, Color) = switch kind {
        case .primary: enabled ? (accent.button, accent.onButton) : (Color.text.opacity(0.06), Color.textSubtle)
        case .ink: (Color.text, Color.bg)
        case .quiet: (Color.clear, enabled ? Color.text : Color.textSubtle)
        }
        return configuration.label
            .textStyle(.body).fontWeight(.semibold)
            .multilineTextAlignment(.center).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(fg)
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(shape.fill(configuration.isPressed && kind == .quiet ? Color.text.opacity(0.06) : bg))
            .overlay(kind == .quiet ? shape.strokeBorder(Color.borderInput.opacity(0.45), lineWidth: 1) : nil)
            .opacity(configuration.isPressed && kind != .quiet ? 0.8 : 1)
            .contentShape(shape)
            .animation(.easeOut(duration: Motion.fast), value: configuration.isPressed)
    }
}

/// Biblioteca (a tab): every file the Bots made or you sent, newest first; documents, or photos and videos.
struct PhoneLibrary: View {
    @Environment(AppModel.self) private var model
    let openYou: () -> Void
    enum Kind: String, CaseIterable { case all = "Tudo", docs = "Documentos", media = "Fotos e vídeos" }
    @State private var kind = Kind.all

    private static func isMedia(_ f: FileRow) -> Bool { f.mime.hasPrefix("image/") || f.mime.hasPrefix("video/") }
    private var shown: [FileRow] {
        model.files.values.filter { !$0.isVoiceMessage && (kind == .all || (kind == .media) == Self.isMedia($0)) }.sorted { $0.createdAt > $1.createdAt }
    }

    var body: some View {
        let files = shown
        Group {
            List {
                Picker("Mostrar", selection: $kind) { ForEach(Kind.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
                ForEach(files) { f in
                    Button { model.preview(f) } label: { LibraryFileRow(file: f) }
                        .buttonStyle(.plain)
                        // Only the Mac has it: nothing to open here.
                        .disabled(f.storagePath == nil)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 0, leading: Space.lg, bottom: 0, trailing: Space.lg))
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .overlay {
                if files.isEmpty {
                    ContentUnavailableView(kind == .media ? "Nenhuma foto ou vídeo" : "Nenhum arquivo ainda", systemImage: kind == .media ? "photo" : "doc",
                                           description: Text("O que os Bots criarem e o que você mandar nas conversas aparece aqui."))
                }
            }
            .softBottomEdge()
            .navigationTitle("Biblioteca")
            .tabTop(PhoneTabHeader(title: "Biblioteca", openYou: openYou))
        }
    }
}

/// A file of the Biblioteca: its kind, its name, who made it, its size and when. Also Buscar's Arquivos recentes.
struct LibraryFileRow: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    var body: some View {
        let f = file
        let ext = (f.name as NSString).pathExtension.uppercased()
        let symbol = f.mime.hasPrefix("image/") ? "photo" : f.mime.hasPrefix("video/") ? "film"
            : f.mime.hasPrefix("audio/") || ["M4A", "MP3", "WAV", "AAC", "OGG"].contains(ext) ? "waveform" : ext == "PDF" ? "doc.richtext" : "doc.text"
        let who = f.botId.flatMap { model.bots[$0]?.name } ?? (f.origin == "user_upload" ? "Você" : nil)
        let size = ByteCountFormatter.string(fromByteCount: Int64(f.sizeBytes), countStyle: .file)
        let detail = [who, size, PhoneTime.short(f.createdAt), f.storagePath == nil ? "só no Mac" : nil].compactMap { $0 }.joined(separator: " · ")
        HStack(spacing: Space.md) {
            LibraryThumb(file: f, symbol: symbol)
            VStack(alignment: .leading, spacing: 1) {
                Text(f.name).textStyle(.body).foregroundStyle(Color.text).lineLimit(1).truncationMode(.middle)
                Text(detail).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            }
            Spacer(minLength: Space.sm)
            if model.loadingFileId == f.id { ProgressView() }
        }
        .frame(minHeight: Layout.listRowPhone)
        .contentShape(Rectangle())
    }
}

/// A file's square in the Biblioteca: the picture itself for photos, the first frame for videos (with a play mark), a
/// document's first page once the chat has drawn it; else its kind's icon (Alex, 14/11: "aqui não mostra prévias").
/// The same pictures the chat keeps, so one loaded there shows here at once and the other way round.
private struct LibraryThumb: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    let symbol: String
    @State private var image: UIImage?
    /// Bigger videos only get their icon: the whole file would come down for one frame.
    private static let videoLimit = 60 * 1024 * 1024

    private var isVideo: Bool { ChatVideo.shows(file) }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
        Color.surface2
            .overlay {
                if let image { Image(uiImage: image).resizable().scaledToFill().transition(.opacity) }
                else { Image(systemName: symbol).font(.system(size: 16, weight: .medium)).foregroundStyle(Color.textMuted) }
            }
            .overlay(alignment: .bottomLeading) {
                if image != nil, isVideo {
                    Image(systemName: "play.fill").font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
                        .padding(4).background(Circle().fill(.black.opacity(0.55))).padding(4)
                }
            }
            .frame(width: Layout.listFacePhone, height: Layout.listFacePhone)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Color.text.opacity(image == nil ? 0 : 0.08), lineWidth: 0.5))
            .animation(.easeOut(duration: Motion.fast), value: image != nil)
            .accessibilityHidden(true)
            .task(id: file.id) { await load() }
    }

    private func load() async {
        let key = file.id as NSString
        if let hit = ChatImage.cache.object(forKey: key) ?? ChatVideo.frames.object(forKey: key) ?? ChatDocument.cache.object(forKey: key) {
            image = hit; return
        }
        guard file.storagePath != nil else { return }
        if ChatImage.shows(file) {
            guard let path = await model.localCopy(file)?.path, let loaded = await ChatThumbnail.load(path) else { return }
            ChatImage.remember(loaded.image, for: file.id, cost: loaded.cost)
            image = loaded.image
        } else if isVideo, file.sizeBytes <= Self.videoLimit {
            guard let url = await model.localCopy(file) else { return }
            let gen = AVAssetImageGenerator(asset: AVURLAsset(url: url))
            gen.appliesPreferredTrackTransform = true
            gen.maximumSize = CGSize(width: 300, height: 300)
            guard let (cg, _) = try? await gen.image(at: .zero) else { return }
            let frame = UIImage(cgImage: cg)
            ChatVideo.frames.setObject(frame, forKey: key)
            image = frame
        }
    }
}

/// Novo servidor / Editar servidor: name, icon, colour and "Sobre o projeto". A new one starts with the Bots it was
/// made from (a held Bot or team), or none: Bots move in with Mover para.
struct PhoneServerForm: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var editing: Conversation? = nil
    var botIds: [String] = []
    @State private var name = ""
    @State private var icon = ""
    @State private var photo: String?
    @State private var hue = 0
    @State private var about = ""
    @State private var confirmDelete = false
    var body: some View {
        NavigationStack {
            ScrollView {
                ServerFormFields(name: $name, icon: $icon, photo: $photo, hue: $hue, about: $about)
                    .padding(Space.lg)
                // Deleting a server, as on the Mac's right click (Alex, 14/11: the iPhone had no way to).
                if editing != nil {
                    Button(role: .destructive) { confirmDelete = true } label: {
                        Label("Apagar servidor", systemImage: "trash").textStyle(.body).fontWeight(.medium)
                            .foregroundStyle(Color.danger).frame(maxWidth: .infinity).frame(minHeight: 48)
                            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.danger.opacity(0.1)))
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, Space.lg).padding(.bottom, Space.xl)
                }
            }
            .background(Color.bg)
            .navigationTitle(editing == nil ? "Novo servidor" : "Editar servidor").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(editing == nil ? "Criar" : "Salvar") {
                        if let f = editing { model.editServer(f, name: name, icon: icon, photo: photo, hue: hue, about: about) }
                        else { model.createServer(name: name, icon: icon, photo: photo, hue: hue, about: about, botIds: botIds) }
                        Haptics.success()
                        dismiss()
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || about.count > ServerFormFields.aboutLimit)
                }
            }
        }
        .confirmationDialog("Apagar o servidor “\(editing?.title ?? "")”?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Apagar servidor", role: .destructive) {
                guard let f = editing else { return }
                if model.focusFolder == f.id { model.openServer(nil) }
                model.deleteGroup(f.id)
                Haptics.success()
                dismiss()
            }
        } message: {
            Text("Os Bots e os canais dele continuam, com as conversas deles. O que estava escrito sobre o projeto some.")
        }
        .onAppear {
            if let f = editing {
                name = f.title ?? ""; icon = f.team?.icon ?? ""; photo = ServerLook.photo(f.team?.photo); about = f.team?.about ?? ""
                hue = ServerLook.hue(f.team?.hue, id: f.id)
            } else {
                let used = Set(model.folders.map { ServerLook.hue($0.team?.hue, id: $0.id) })
                hue = BotHue.all.indices.first { !used.contains($0) } ?? 0
            }
        }
    }
}
