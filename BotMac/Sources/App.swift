// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI
import AppKit

@main
struct BotsApp: App {
    @NSApplicationDelegateAdaptor(LaunchDelegate.self) private var launch
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup("Bots") {
            RootView()
                .calmMotion()   // Reduzir movimento: every withAnimation below becomes a short ease (BotKitUI, Interactions.swift)
                .id(model.themeStamp)
                .environment(model)
                .environment(\.botFont, model.font)
                .environment(\.conversationLook, model.conversationLook)
                .frame(minWidth: Layout.windowMin.width, minHeight: Layout.windowMin.height)
                .toolbar { ToolbarItem(placement: .automatic) { Color.clear.frame(width: 0, height: 0) } }
                .toolbarBackground(.hidden, for: .windowToolbar)
                .onOpenURL { model.handle($0) }
                .confirmSheet("Permitir tudo no Mac?", isPresented: Binding(get: { model.confirmAllowAll }, set: { model.confirmAllowAll = $0 }), symbol: "bolt.fill", tint: .warning,
                              message: AppModel.localExecutionDetail("allow_all"), action: "Permitir tudo") { model.setLocalExecution("allow_all") }
                .confirmSheet("Importar o Bot \u{201C}\(model.importOfferName ?? "do arquivo")\u{201D}?", isPresented: Binding(get: { model.importOffer != nil }, set: { if !$0 { model.importOffer = nil } }),
                              symbol: "square.and.arrow.down", tint: .accent, message: "Um novo Bot, com a função e as habilidades do arquivo, e a conversa dele.",
                              action: "Importar", destructive: false) { model.acceptImportOffer() }
                // An invite to a group with colleagues (bots-app://grupo/<code>): asked before joining.
                .confirmSheet("Entrar na equipe?", isPresented: Binding(get: { model.joinOffer != nil }, set: { if !$0 { model.joinOffer = nil } }), symbol: "person.2.fill", tint: .accent,
                              message: "Você vê tudo o que já foi dito nele e conversa com as pessoas e os Bots de quem te convidou. Os Bots de lá não usam nada seu.",
                              action: "Entrar", destructive: false) { model.acceptJoinOffer() }
                .handlesExternalEvents(preferring: ["*"], allowing: ["*"]) // a link reuses this window
                .onAppear {
                    model.connect(); Notifier.shared.attach(); if OnboardingTour.done { Notifier.shared.requestPermission() }
                    // Bot no cursor: the Bot's mascot where it acts in your Mac's apps (CursorBuddy.swift).
                    CursorBuddy.shared.start(model)
                    #if DEBUG
                    if let demo = UserDefaults.standard.string(forKey: "cursorBuddyDemo") { CursorBuddy.shared.runDemo(demo) }
                    #endif
                }
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in Notifier.shared.appActive = true }
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in Notifier.shared.appActive = false }
                .onChange(of: Notifier.shared.openConversation) { _, id in
                    // "access": someone asked to use the Bots; the list is in Ajustes → Conta.
                    if let id { if id == "access" { model.showSettings = true } else { model.selectedConversationId = id }; Notifier.shared.openConversation = nil; NSApp.activate() }
                }
                .modifier(OpensPages(model: model))
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in ComputerModel.releaseAllControl(); CursorBuddy.shared.stop() }
        }
        .windowStyle(.hiddenTitleBar)
        // A taller (invisible) title bar: the traffic lights sit lower, in line with the sidebar's buttons.
        .windowToolbarStyle(.unified(showsTitle: false))
        .defaultSize(width: 1240, height: 820)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Novo Bot…") { model.showNewBot = true }.keyboardShortcut("n")
                // Servers group the Bots now (Alex, 14/11): ⇧⌘N makes a channel in the open one.
                Button("Novo canal…") {
                    model.newGroupFolder = model.openServer?.id; model.newGroupChannel = true; model.showNewGroup = true
                }
                .keyboardShortcut("n", modifiers: [.command, .shift])
                Button("Buscar…") { model.showSearch.toggle() }.keyboardShortcut("k")
            }
            // "Sobre o Bots" in the app's own style (AboutDialog), not the system panel.
            CommandGroup(replacing: .appInfo) {
                Button("Sobre o Bots") { model.showAbout = true }
            }
            CommandGroup(after: .appInfo) {
                Button("Bots no iPhone…") { model.showPhoneQR = true }
                Button("Procurar atualizações…") {
                    // The dialog opens at once and follows the search (looking, up to date, ready…).
                    model.showUpdate = true
                    #if DEBUG
                    if !DemoData.on { Task { await Updater.shared.check() } }
                    #else
                    Task { await Updater.shared.check() }
                    #endif
                }
            }
            CommandGroup(replacing: .appSettings) {
                Button("Ajustes…") { model.showConnectors = false; model.showSettings = true }.keyboardShortcut(",")
            }
            CommandGroup(replacing: .help) {
                Button("Atalhos de teclado") { model.showShortcuts = true }.keyboardShortcut("/")
            }
            CommandGroup(after: .sidebar) {
                Button(model.showPanel ? "Esconder detalhes" : "Mostrar detalhes") { model.showPanel.toggle() }
                    .keyboardShortcut("i", modifiers: [.command, .option])
                // Só as conversas com algo novo (Grok Bot 0.70.2's View Unread), the sidebar's "Não lidas" filter.
                Button("Só não lidas") {
                    let d = UserDefaults.standard
                    d.set(d.string(forKey: "listFilter") == AppModel.ListFilter.unread.rawValue ? AppModel.ListFilter.all.rawValue : AppModel.ListFilter.unread.rawValue, forKey: "listFilter")
                }
                .keyboardShortcut("u", modifiers: [.command, .shift])
                Divider()
                // Through the list without the mouse, in the order it shows (SidebarView.chatOrder).
                Button("Conversa anterior") { SidebarView.step(model, by: -1) }
                    .keyboardShortcut(.upArrow, modifiers: [.command, .option])
                    .disabled(model.connection == .signedOut)
                Button("Conversa seguinte") { SidebarView.step(model, by: 1) }
                    .keyboardShortcut(.downArrow, modifiers: [.command, .option])
                    .disabled(model.connection == .signedOut)
            }
        }

        // A living page in its own window (PagesModel.swift): one per page, opening it again brings it forward.
        WindowGroup("Página", id: "page", for: String.self) { $id in
            if let id {
                PageScreen(id: id)
                    .calmMotion()
                    .environment(model)
                    .environment(\.botFont, model.font)
            }
        }
        .defaultSize(width: 860, height: 760)
    }
}

/// Permitir / Negar on a notification with the app closed launches it just to answer: the
/// notification delegate has to be set before launch ends, or the answer is lost.
final class LaunchDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) { Notifier.shared.attach(); Scrollers.floatEverywhere() }
}

/// A page's link opens its window (the model can't open windows; this view can).
/// The model comes in by hand: this sits outside the `.environment(model)` above, and reading it from the
/// environment there crashed the app as its first window opened (Bots Beta, 22/10).
private struct OpensPages: ViewModifier {
    let model: AppModel
    @Environment(\.openWindow) private var openWindow
    func body(content: Content) -> some View {
        content.onChange(of: model.openPageId) { _, id in
            guard let id else { return }
            openWindow(id: "page", value: id); model.openPageId = nil
        }
    }
}
