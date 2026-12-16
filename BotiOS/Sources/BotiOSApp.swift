// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import Intents
import UniformTypeIdentifiers
import QuickLook
import UserNotifications
import BotKitUI

/// S15/S16: Bots on the iPhone. Same account and data as the Mac (Supabase); the Bots keep
/// working on the Mac. Here you follow along, answer questions and approve what they ask.
@main
struct BotiOSApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var push
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            PhoneRoot()
                .calmMotion()   // Reduzir movimento: every withAnimation below becomes a short ease (BotKitUI, Interactions.swift)
                .phoneAccent()
                .environment(model)
                .environment(\.botFont, model.font)
                .environment(\.conversationLook, model.conversationLook)
                .task(id: model.font) { model.font.applyToNavigationBars() }
                .preferredColorScheme(model.appearance.scheme)
                .onOpenURL { model.handle($0) }
                // A Bot suggested by Siri or Spotlight (the same "send message" ShareSuggestions donates): its chat.
                .onContinueUserActivity(NSStringFromClass(INSendMessageIntent.self)) { activity in
                    if let id = (activity.interaction?.intent as? INSendMessageIntent)?.conversationIdentifier { Notifier.shared.openConversation = id }
                }
                .confirmationDialog("Importar o Bot \u{201C}\(model.importOfferName ?? "do arquivo")\u{201D}?", isPresented: Binding(get: { model.importOffer != nil }, set: { if !$0 { model.importOffer = nil } }), titleVisibility: .visible) {
                    Button("Importar") { model.acceptImportOffer() }
                    Button("Cancelar", role: .cancel) { model.importOffer = nil }
                } message: { Text("Um novo Bot, com a função e as habilidades do arquivo, e a conversa dele.") }
                // An invite to a group with colleagues (bots-app://grupo/<code>): asked before joining.
                .confirmationDialog("Entrar na equipe?", isPresented: Binding(get: { model.joinOffer != nil }, set: { if !$0 { model.joinOffer = nil } }), titleVisibility: .visible) {
                    Button("Entrar") { model.acceptJoinOffer() }
                    Button("Cancelar", role: .cancel) { model.joinOffer = nil }
                } message: { Text("Você vê tudo o que já foi dito nele e conversa com as pessoas e os Bots de quem te convidou. Os Bots de lá não usam nada seu.") }
                // Its own model: a background is outside .environment(model) above (1.0.3 crashed at launch).
                .background { LiveFeeds().environment(model) }
                .onAppear {
                    model.connect(); Notifier.shared.attach(); PushDelegate.model = model
                    ShakePresenter.shared.attach(model)
                    #if DEBUG
                    if OnboardingTour.done && !DemoData.on { Notifier.shared.requestPermission() }
                    #else
                    if OnboardingTour.done { Notifier.shared.requestPermission() }
                    #endif
                    if DirectServer.current == nil && UserDefaults.standard.bool(forKey: AppModel.signedInHereKey) { UIApplication.shared.registerForRemoteNotifications() }
                }
                .onChange(of: phase) { _, p in
                    Notifier.shared.appActive = (p == .active)
                    if p == .active { model.connect(quiet: true) }
                    // Notices only where you are: open, the app shows its own banners (no Bark on top); closed, Bark again right away.
                    if p == .active || p == .background, let supa = model.store as? SupabaseStore {
                        let active = p == .active
                        Task { await supa.sayInUse(device: "ios", active: active) }
                    }
                    // What's on screen now is seen; the background check notifies what comes after.
                    if p == .background { Notifier.seenUntil = max(Notifier.seenUntil, .now); BackgroundCheck.schedule(); model.publishWidgets() }
                    #if DEBUG
                    // `defaults write … previewBackgroundCheck -date …`: runs the check right away from that moment (tests only).
                    if p == .background, let since = UserDefaults.standard.object(forKey: "previewBackgroundCheck") as? Date {
                        Notifier.seenUntil = since
                        Task { try? await Task.sleep(for: .seconds(2)); await BackgroundCheck.run() }
                    }
                    #endif
                }
        }
        .backgroundTask(.appRefresh(BackgroundCheck.id)) { await BackgroundCheck.run() }
    }
}

/// The system's switch, green as it always was. A tint on the app's root (the blue below) would paint every
/// switch that blue, so a plain Toggle takes this style, which names its colour.
struct PhoneSwitchStyle: ToggleStyle {
    var tint: Color = .green
    func makeBody(configuration: Configuration) -> some View {
        Toggle(configuration).toggleStyle(SwitchToggleStyle(tint: tint))
    }
}

extension View {
    /// At the root of a window: the app's blue for the system's own controls outside a chat (bar buttons, links,
    /// the cursor), which were iOS's blue beside ours (review, 31/10 S8 and 09/11 S9). A chat sets its Bot's
    /// colour over this, as before. Switches stay green (PhoneSwitchStyle, and BotKitUI's `.bots` names its green).
    func phoneAccent() -> some View {
        accentColors(.standard).toggleStyle(PhoneSwitchStyle())
    }
}

/// The widgets and the Dynamic Island following what the app sees. On a view of their own: read in
/// the app's root, their keys (every run, approval and team's last message) had the whole app redone
/// at each message and each step a Bot took (the iPhone hanging: Pessoa1, 20/10).
private struct LiveFeeds: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        Color.clear.frame(width: 0, height: 0).accessibilityHidden(true)
            // The widgets, a second after it settles.
            .task(id: model.widgetKey) {
                try? await Task.sleep(for: .seconds(1))
                if !Task.isCancelled { model.publishWidgets() }
            }
            // And the Bot at work in the Dynamic Island.
            .task(id: model.liveActivityKey) {
                try? await Task.sleep(for: .seconds(0.5))
                if !Task.isCancelled { await model.publishLiveActivity() }
            }
            // The app icon counts the Bots waiting for you (a question, an approval, your hands).
            .onChange(of: Set(model.waitingForYou.map(\.message.conversationId)).count, initial: true) { _, n in
                UNUserNotificationCenter.current().setBadgeCount(n)
            }
    }
}

/// This copy of the app came without its server's address (supabase.json, put in by scripts/ios-config.sh): say so
/// instead of closing. Happens only with a build made by hand without the file, never with the AltStore ones.
struct MissingConfigScreen: View {
    var body: some View {
        VStack(spacing: Space.md) {
            Image(systemName: "exclamationmark.icloud").font(.system(size: 40)).foregroundStyle(Color.textMuted)
            Text("Este app veio sem o endereço do servidor").textStyle(.title).multilineTextAlignment(.center)
            Text("Instale o Bots pelo AltStore, ou gere o app de novo com scripts/ios-config.sh.")
                .textStyle(.body).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
        }
        .padding(Space.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.bg)
    }
}

struct PhoneRoot: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    @State private var showTour = !OnboardingTour.done
    /// After an update: what's new, once (WhatsNew).
    @State private var news = WhatsNew.pending()
    var body: some View {
        if SupabaseStore.configMissing { MissingConfigScreen() } else {
        content
            // Back to the app: a new version shows up then, not only when the list first appears
            // (testers didn't see updates for hours, 21/10).
            .onChange(of: phase) { _, now in if now == .active { Task { await PhoneUpdates.shared.check() } } }
        }
    }
    /// Which screen the switch below picks, in its order (keep the two in step): when it changes, they cross-fade.
    private var rootScreen: Int {
        if ProfileSetupScreen.preview { return 0 }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "previewLoading") { return 1 }
        #endif
        if SignInScreen.preview || model.connection == .signedOut { return 2 }
        if model.needsComputer { return 7 }
        if model.encryption == .needsKey { return 3 }
        if model.waitingForAccess { return 4 }
        if model.needsProfile { return 5 }
        if model.connection == .connecting, model.bots.isEmpty { return 1 }
        return 6
    }
    @ViewBuilder private var content: some View {
        VStack(spacing: 0) {
        Group {
            switch model.connection {
            case _ where ProfileSetupScreen.preview: ProfileSetupScreen()
            #if DEBUG
            case _ where UserDefaults.standard.bool(forKey: "previewLoading"): LoadingFace().frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.bg)
            #endif
            case _ where SignInScreen.preview, .signedOut: SignInScreen()
            // Signed in, not paired yet: the Mac keeps the data (local by default, 14/11).
            case _ where model.needsComputer: PairMacScreen()
            case _ where model.encryption == .needsKey: EncryptionKeyScreen()
            case _ where model.waitingForAccess: WaitingForAccessScreen()
            case _ where model.needsProfile: ProfileSetupScreen()
            case .connecting where model.bots.isEmpty: LoadingFace().frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.bg)
            default: PhoneTabs()
            }
        }
        // Loading, signing in and the list fade into each other: they cut (review, 09/11).
        .animation(.easeOut(duration: Motion.base), value: rootScreen)
        }
        .overlay { InAppBannerLayer() }
        .overlay(alignment: .top) { AnnouncementCard() }
        .motion(Motion.snappy, value: model.announcement)
        // A file opened anywhere (a card in a chat, the profile's Documents and Media).
        // "Falar com o Bot" (Action Button, Control Center, Siri): already listening, on top of its chat.
        .sheet(isPresented: Binding(get: { model.quickVoice != nil }, set: { if !$0 { model.quickVoice = nil } })) {
            if let c = model.quickVoice { QuickVoiceSheet(conversationId: c).presentationDetents([.medium]).presentationDragIndicator(.visible) }
        }
        // Presented the UIKit way: SwiftUI's quickLookPreview had no drag down to close.
        .onChange(of: model.previewURL) { _, url in
            if let url {
                // A photo marked up in the viewer (✏️) goes back to the chat it came from, as a reply.
                let chat = model.previewConversationId
                QuickLookPresenter.shared.show(url, send: chat.map { c in { drawn in model.send("", attachments: [PendingAttachment(url: drawn)], to: c) } }) { model.previewURL = nil }
            }
        }
        // A photo or video in a chat: that chat's pictures, to swipe through.
        .onChange(of: model.gallery) { _, g in
            if let g {
                let chat = g.conversationId
                QuickLookPresenter.shared.showGallery(g, model: model, send: chat.map { c in { drawn in model.send("", attachments: [PendingAttachment(url: drawn)], to: c) } }) { model.gallery = nil }
            }
        }
        // First launch on this iPhone, once you're in and have a profile: the tour.
        .fullScreenCover(isPresented: Binding(get: { showTour && model.connection == .live && !model.needsProfile && !SignInScreen.preview },
                                              set: { showTour = $0 })) {
            OnboardingTour(isPresented: $showTour).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.bg)
        }
        .sheet(isPresented: Binding(get: { !news.isEmpty && !showTour && model.connection == .live && !model.needsProfile && !model.waitingForAccess },
                                    set: { if !$0 { WhatsNew.markSeen(); news = [] } })) {
            WhatsNewView(releases: news, isAdmin: model.isAccessAdmin, cast: model.celebrationCast, tally: model.celebrationTally) { news = [] }
                .presentationDetents([.large])
        }
        #if DEBUG
        // -previewQuickLook YES: a file opens by itself a few seconds in (checks that previews present).
        .task {
            guard UserDefaults.standard.bool(forKey: "previewQuickLook") || UserDefaults.standard.string(forKey: "previewQuickLook") == "foto" else { return }
            try? await Task.sleep(for: .seconds(12))
            // -previewQuickLook foto: a photo (the PhotoViewer) instead of a text file (Quick Look).
            if UserDefaults.standard.string(forKey: "previewQuickLook") == "foto" {
                let url = FileManager.default.temporaryDirectory.appending(path: "teste-foto.png")
                let png = UIGraphicsImageRenderer(size: CGSize(width: 900, height: 1200)).pngData { c in
                    UIColor.systemTeal.setFill(); c.fill(CGRect(x: 0, y: 0, width: 900, height: 1200))
                    UIColor.white.setFill(); UIBezierPath(ovalIn: CGRect(x: 200, y: 350, width: 500, height: 500)).fill()
                }
                try? png.write(to: url)
                model.previewConversationId = "c-lena"
                model.previewURL = url
                return
            }
            let url = FileManager.default.temporaryDirectory.appending(path: "teste-previa.txt")
            try? "Pré-visualização funcionando.".write(to: url, atomically: true, encoding: .utf8)
            model.previewURL = url
        }
        #endif
    }
}

/// Quick Look over everything, presented by UIKit so it closes by dragging down (like Photos and
/// WhatsApp), besides the ✕.
/// A viewer on screen, closed once: the first close hands back its controller, the next ones nothing.
@MainActor private final class Shown {
    weak var vc: UIViewController?
    private var closed = false
    func close() -> UIViewController? {
        guard !closed else { return nil }
        closed = true
        return vc
    }
}

@MainActor final class QuickLookPresenter: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    static let shared = QuickLookPresenter()
    private var url: URL?
    private var onClose: (() -> Void)?

    func show(_ url: URL, send: ((URL) -> Void)? = nil, onClose: @escaping () -> Void) {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        guard var top = scene?.keyWindow?.rootViewController else { onClose(); return }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        if top is QLPreviewController { top.dismiss(animated: false) { self.show(url, send: send, onClose: onClose) }; return }
        self.url = url
        self.onClose = onClose
        // A photo or a video: our own viewer, which closes by dragging down (Quick Look's didn't, here).
        if PhotoViewer.opens(url) {
            let shown = Shown()
            let host = UIHostingController(rootView: PhotoViewer(url: url, send: send) { [weak self] in
                // Not animated here: the viewer fades itself out before calling this (its ✕), or has already flown off (a drag).
                // Once only (PhotoViewer.closeAnyway calls it again), and only the viewer itself.
                MainActor.assumeIsolated {
                    guard let vc = shown.close() else { return }
                    vc.presentingViewController?.dismiss(animated: false)
                    self?.onClose?(); self?.onClose = nil; self?.url = nil
                }
            })
            shown.vc = host
            host.view.backgroundColor = .clear
            host.modalPresentationStyle = .overFullScreen
            host.modalTransitionStyle = .crossDissolve
            top.present(host, animated: true)
            return
        }
        let ql = QLPreviewController()
        ql.dataSource = self
        ql.delegate = self
        top.present(ql, animated: true)
    }

    /// Photos and videos of a chat, side by side (MediaGallery), closed by dragging down like the viewer.
    func showGallery(_ g: AppModel.Gallery, model: AppModel, send: ((URL) -> Void)?, onClose: @escaping () -> Void) {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        guard var top = scene?.keyWindow?.rootViewController else { onClose(); return }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        self.onClose = onClose
        let shown = Shown()
        let host = UIHostingController(rootView: MediaGallery(files: g.files, index: g.index, send: send) { [weak self] in
            MainActor.assumeIsolated {
                guard let vc = shown.close() else { return }
                vc.presentingViewController?.dismiss(animated: false)
                self?.onClose?(); self?.onClose = nil
            }
        }.environment(model))
        shown.vc = host
        host.view.backgroundColor = .clear
        host.modalPresentationStyle = .overFullScreen
        host.modalTransitionStyle = .crossDissolve
        top.present(host, animated: true)
    }

    nonisolated func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    nonisolated func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        MainActor.assumeIsolated { (url ?? URL(fileURLWithPath: "/")) as NSURL }
    }
    nonisolated func previewControllerDidDismiss(_ controller: QLPreviewController) {
        MainActor.assumeIsolated {
            onClose?()
            onClose = nil
            url = nil
        }
    }
}

/// Push to a locked iPhone: the system gives this app a token, saved to your devices in
/// Supabase; botd asks the "push" function to notify it. Without the paid developer
/// program's push entitlement the system never gives a token, and local notifications go on.
final class PushDelegate: NSObject, UIApplicationDelegate {
    @MainActor static weak var model: AppModel?
    /// Permitir / Negar on a notification with the app closed opens it in the background (no window,
    /// so no onAppear): the delegate has to be set before launch ends for the answer to arrive.
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Notifier.shared.attach()
        return true
    }
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in
            guard let account = Self.model?.account else { return }
            // Tried again a few times, spaced out (a failed one used to leave the phone without push until the next launch).
            for attempt in 0..<4 {
                do { try await account.registerPushToken(token); Notifier.shared.remote = true; return }
                catch { try? await Task.sleep(for: .seconds(5 * Double(attempt + 1) * Double(attempt + 1))) }
            }
        }
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}
    /// Upright everywhere, except while a screen that turns with the phone shows (Rotation).
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        MainActor.assumeIsolated { Rotation.mask }
    }
}

/// The app is upright, but the Bots' computer and the photo and video viewer turn with the phone: a 16:9
/// desktop was 393×221 upright (audit, 13/11). Info.plist allows landscape; this narrows it per moment.
@MainActor enum Rotation {
    /// The screens that turn and are showing now (the viewer can open over the computer).
    private static var turning: Set<String> = []
    static var mask: UIInterfaceOrientationMask { turning.isEmpty ? .portrait : .allButUpsideDown }

    static func allow(_ id: String, _ on: Bool) {
        let before = mask
        if on { turning.insert(id) } else { turning.remove(id) }
        guard mask != before else { return }
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            // Every controller on screen asks again (the viewer is presented over the root).
            for window in scene.windows {
                var vc = window.rootViewController
                while let v = vc { v.setNeedsUpdateOfSupportedInterfaceOrientations(); vc = v.presentedViewController }
            }
            // Leaving with the phone still sideways: back upright now, not at the next turn.
            if mask == .portrait { scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait), errorHandler: nil) }
        }
    }
}

extension View {
    /// This screen turns with the phone while it shows; nil leaves it to whoever holds it (a gallery's pages).
    func turnsWithPhone(_ id: String?) -> some View {
        onAppear { if let id { Rotation.allow(id, true) } }
            .onDisappear { if let id { Rotation.allow(id, false) } }
    }
}
