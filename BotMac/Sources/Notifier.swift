// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import BotKitUI
import UserNotifications
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Notifications on this device (Mac or iPhone) when a Bot finishes a reply, asks you something or
/// needs an approval, and you're not looking at that conversation. Tapping one opens it.
/// (Remote push to a locked iPhone needs an APNs key from your Apple developer account.)
@MainActor @Observable
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    /// The app is in front (set by the app); nothing is shown for the conversation you're reading.
    var appActive = true
    /// Set when a notification is tapped; the UI opens that conversation.
    var openConversation: String?
    private var announced = Set<String>()
    /// Push is set up on this iPhone: the "push" function notifies, so no local copies (they'd double).
    var remote = false
    /// The iPhone said it's in use (its app in front): the Mac then stays quiet, the notice shows there.
    var phoneInUseAt: Date = .distantPast
    private var center: UNUserNotificationCenter? { Bundle.main.bundleIdentifier == nil ? nil : UNUserNotificationCenter.current() }

    /// What a notification lets you do right there, without opening the app (like Grok Bot 0.71.2's
    /// "Reply" and "Place order"): answer in a line, pick one of a question's options, Permitir / Negar.
    enum Quick {
        case reply(botId: String?)
        case question(id: String, options: [String], botId: String?)
        /// `oneTap`: Permitir right there (a Bots action). A Terminal command, or what deletes, pays or
        /// transfers, only gets Negar and "Ver e decidir", as on the Aprovação widget.
        case approval(id: String, oneTap: Bool)
    }
    private static let replyAction = UNTextInputNotificationAction(identifier: "reply", title: "Responder", options: [.authenticationRequired],
                                                                   textInputButtonTitle: "Enviar", textInputPlaceholder: "Mensagem")
    private static let baseCategories: Set<UNNotificationCategory> = [
        UNNotificationCategory(identifier: "bots.reply", actions: [replyAction], intentIdentifiers: []),
        UNNotificationCategory(identifier: "bots.approve", actions: [
            UNNotificationAction(identifier: "allow", title: "Permitir", options: [.authenticationRequired]),
            UNNotificationAction(identifier: "deny", title: "Negar", options: [.destructive, .authenticationRequired]),
        ], intentIdentifiers: []),
        UNNotificationCategory(identifier: "bots.approve.open", actions: [
            UNNotificationAction(identifier: "open", title: "Ver e decidir", options: [.foreground]),
            UNNotificationAction(identifier: "deny", title: "Negar", options: [.destructive, .authenticationRequired]),
        ], intentIdentifiers: []),
    ]
    /// A question's options are its own buttons: a category per question (the last few).
    private var questionCategories: [UNNotificationCategory] = []

    private var attached = false
    /// Taps on notifications reach the app (call at launch). Called before launch ends too (the app
    /// delegates): a Permitir with the app closed opens it in the background, with no window, and
    /// the answer only arrives if the delegate is already set. Once is enough.
    func attach() {
        guard !attached else { return }
        attached = true
        center?.delegate = self
        center?.setNotificationCategories(Self.baseCategories)
        #if DEBUG
        // `defaults write <bundle id> previewInApp -string <conversation id>`: shows the in-app banner (screenshots only).
        if let id = UserDefaults.standard.string(forKey: "previewInApp") {
            Task { try? await Task.sleep(for: .seconds(3))
                show(InAppNote(id: "preview-1", conversationId: id + "-1", title: "Orion", body: "Lista do mercado feita, 23 itens.", botName: "Orion", seed: "m:4:9", photo: nil))
                try? await Task.sleep(for: .seconds(0.6))
                show(InAppNote(id: "preview-2", conversationId: id + "-2", title: "Sonda precisa de você", body: "Posso usar o cartão para comprar o domínio?", botName: "Sonda", seed: "m:3:4", photo: nil))
                try? await Task.sleep(for: .seconds(0.6))
                show(InAppNote(id: "preview", conversationId: id, title: "Vega", body: "Terminei a revisão dos cortes. Ficou em 4-7-4 e mandei as sugestões no chat.", botName: "Vega", seed: "vega", photo: nil)) }
        }
        #endif
    }

    /// Asks once; later calls return the answer you already gave. The first time, it's the tour's
    /// last step that asks, so the system prompt comes with a reason.
    func requestPermission() {
        guard let center else { return }
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    /// "Permitir": asks when the system hasn't been asked yet. Once you've said no (or the system
    /// won't show its prompt), asking again silently returns no, and the button looked dead; then
    /// it opens the system's Notifications settings on this app instead. True when they're on.
    func permitOrOpenSettings() async -> Bool {
        guard let center else { return false }
        center.delegate = self
        let status = await center.notificationSettings().authorizationStatus
        if status == .authorized || status == .provisional { return true }
        if status == .notDetermined, (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) == true { return true }
        #if os(macOS)
        let id = Bundle.main.bundleIdentifier ?? ""
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(id)")!)
        #else
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { await UIApplication.shared.open(url) }
        #endif
        return false
    }

    /// What deserves a notification: finished Bot replies, open questions, pending approvals, draft cards.
    /// Ajustes › Avisos turns each kind off: a Bot finishing (replies, drafts) or needing you (questions, approvals).
    static func worthNotifying(_ m: Message) -> Bool {
        guard m.authorKind == "bot", m.status == "done", !m.body.isEmpty else { return false }
        if ["question", "approval"].contains(m.kind) { return needAlerts }
        return ["text", "draft", "voice"].contains(m.kind) && doneAlerts
    }

    /// "Um Bot terminar" (on unless you turned it off).
    static var doneAlerts: Bool {
        get { UserDefaults.standard.object(forKey: "doneAlerts") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "doneAlerts") }
    }
    /// "Um Bot precisar de você": a question or an approval (on unless you turned it off).
    static var needAlerts: Bool {
        get { UserDefaults.standard.object(forKey: "needAlerts") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "needAlerts") }
    }

    /// While the app is in front, news shows here (banners inside the app, like a chat app), not as
    /// system notifications. Several at once pile up: the newest on top, the others peeking under it.
    var inApp: [InAppNote] = []

    /// At most this many in the pile; older ones leave.
    static let inAppLimit = 4

    func show(_ note: InAppNote) {
        inApp.removeAll { $0.conversationId == note.conversationId }   // one per chat: the newest
        inApp.append(note)
        if inApp.count > Self.inAppLimit { inApp.removeFirst(inApp.count - Self.inAppLimit) }
    }

    /// Bots talking among themselves (one answering another, not you): quiet unless you turn it on,
    /// and then a different notice ("Kirk → Montador", no sound). A question or an approval is always for you.
    static var botTalkAlerts: Bool {
        get { UserDefaults.standard.bool(forKey: "botTalkAlerts") }
        set { UserDefaults.standard.set(newValue, forKey: "botTalkAlerts") }
    }

    /// Bots you turned the notices off for (AppModel.reviewRules.muted).
    /// Kept on the device too: the iPhone's background check runs without the account's rules loaded.
    static var muted: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: "mutedBots") ?? []) }
        set { UserDefaults.standard.set(newValue.sorted(), forKey: "mutedBots") }
    }

    func consider(_ m: Message, bot: Bot?, selectedConversation: String?, toBot: String? = nil, quick: Quick? = nil) {
        if m.createdAt > Self.seenUntil { Self.seenUntil = m.createdAt }
        guard Self.worthNotifying(m), !announced.contains(m.id) else { return }
        if let b = m.authorBotId, Self.muted.contains(b) { announced.insert(m.id); return }
        let betweenBots = toBot != nil && ["text", "voice"].contains(m.kind)
        if betweenBots && !Self.botTalkAlerts { return }
        announced.insert(m.id)
        let botName = bot?.name ?? "Bot"
        let title = betweenBots ? "\(botName) → \(toBot!)" : Self.title(for: m, botName: botName)
        let body = String(m.body.replacingOccurrences(of: "\n", with: " ").prefix(180))
        if appActive {
            if selectedConversation == m.conversationId || phoneShowing == m.conversationId { return }
            show(InAppNote(id: m.id, conversationId: m.conversationId, title: title, body: body,
                           botName: botName, seed: bot?.avatarSeed ?? botName, photo: bot?.avatarUrl))
            if !betweenBots { InAppNote.chime() }
            return
        }
        if remote { return }
        #if os(macOS)
        // You're on the iPhone right now: it shows the notice; no second one on the Mac.
        if Date().timeIntervalSince(phoneInUseAt) < 90 { return }
        #endif
        post(id: m.id, conversationId: m.conversationId, title: title, body: body, quiet: betweenBots,
             quick: betweenBots ? nil : quick ?? .reply(botId: m.authorBotId))
    }

    /// A system notification (also from the iPhone's background check, BackgroundCheck).
    func post(id: String, conversationId: String, title: String, body: String, quiet: Bool = false, quick: Quick? = nil) {
        guard let center else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = quiet ? nil : .default
        if quiet { content.interruptionLevel = .passive }
        content.threadIdentifier = conversationId
        var info: [String: Any] = ["conversation_id": conversationId, "message_id": id]
        switch quick {
        case .reply(let botId):
            content.categoryIdentifier = "bots.reply"
            if let botId { info["bot_id"] = botId }
        case .question(let qid, let options, let botId):
            let category = "bots.q.\(qid)"
            let buttons = options.prefix(4).enumerated().map { i, o in
                UNNotificationAction(identifier: "opt:\(i)", title: String(o.prefix(40)), options: [.authenticationRequired])
            }
            questionCategories.removeAll { $0.identifier == category }
            questionCategories.append(UNNotificationCategory(identifier: category, actions: buttons + [Self.replyAction], intentIdentifiers: []))
            questionCategories = Array(questionCategories.suffix(8))
            center.setNotificationCategories(Self.baseCategories.union(questionCategories))
            content.categoryIdentifier = category
            info["question_id"] = qid
            info["options"] = Array(options.prefix(4))
            if let botId { info["bot_id"] = botId }
        case .approval(let aid, let oneTap):
            content.categoryIdentifier = oneTap ? "bots.approve" : "bots.approve.open"
            info["approval_id"] = aid
        case nil: break
        }
        content.userInfo = info
        center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    /// The newest message this device already showed or announced (the background check starts after it).
    static var seenUntil: Date {
        get { UserDefaults.standard.object(forKey: "notifiedUntil") as? Date ?? .now }
        set { UserDefaults.standard.set(newValue, forKey: "notifiedUntil") }
    }

    static func title(for m: Message, botName: String) -> String {
        switch m.kind {
        case "question": "\(botName) tem uma pergunta"
        case "approval": "\(botName) precisa da sua aprovação"
        case "draft": "\(botName) deixou um rascunho"
        case "voice": "\(botName) mandou um áudio"
        default: botName
        }
    }

    /// Messages already there when the app opens are not news.
    func markSeen(_ ids: some Sequence<String>) { announced.formUnion(ids) }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let id = info["conversation_id"] as? String
        let action = response.actionIdentifier
        guard action != UNNotificationDefaultActionIdentifier, action != "open" else {
            await MainActor.run { self.openConversation = id }
            return
        }
        if action == UNNotificationDismissActionIdentifier { return }
        #if os(iOS)
        // Launched (or woken) in the background just for this: a little more time to finish the call.
        let task = await MainActor.run { () -> UIBackgroundTaskIdentifier in
            final class Box { var id = UIBackgroundTaskIdentifier.invalid }
            let box = Box()
            box.id = UIApplication.shared.beginBackgroundTask(withName: "notification-action") { UIApplication.shared.endBackgroundTask(box.id) }
            return box.id
        }
        defer { Task { @MainActor in UIApplication.shared.endBackgroundTask(task) } }
        #endif
        // Done right here, as you, straight to the database (like the Atalhos actions): the app may not
        // even be running. The same call as the card's buttons, so botd sees the same thing. If it
        // doesn't go through, a short notice says so (tapping it opens the chat).
        do {
            let store = try IntentData.store()
            if action == "allow" || action == "deny", let aid = info["approval_id"] as? String {
                try await store.decide(approvalId: aid, approve: action == "allow")
            } else if action.hasPrefix("opt:"), let qid = info["question_id"] as? String,
                      let i = Int(action.dropFirst(4)), let options = info["options"] as? [String], options.indices.contains(i) {
                try await store.answer(questionId: qid, answer: options[i])
            } else if action == "reply", let text = (response as? UNTextInputNotificationResponse)?.userText.trimmingCharacters(in: .whitespacesAndNewlines),
                      !text.isEmpty, let conversation = id {
                let bot = info["bot_id"] as? String
                try await store.send(conversationId: conversation, body: text, clientId: UUID().uuidString, attachments: [],
                                     replyTo: info["message_id"] as? String, excerpt: nil, to: bot.map { [$0] })
            }
        } catch {
            await MainActor.run {
                self.openConversation = id
                self.post(id: "failed-\(response.notification.request.identifier)", conversationId: id ?? "",
                          title: "Não deu para responder. Abra o Bots.", body: "")
            }
        }
    }
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        // In front, the in-app banner shows it (from the live feed); no system banner on top of it.
        let inFront = await MainActor.run { self.appActive }
        return inFront ? [] : [.banner, .sound]
    }
    /// The app is in front on this conversation now (or on none).
    func setShowing(_ conversationId: String?) { phoneShowing = conversationId }
    /// The chat open on the iPhone (it has no sidebar selection).
    private var phoneShowing: String?
}

extension AppModel {
    /// The buttons a Bot's message gets in its notification (Notifier.Quick).
    func quickActions(for m: Message) -> Notifier.Quick? {
        switch m.kind {
        case "approval":
            guard let a = approval(for: m), a.status == "pending" else { return nil }
            return .approval(id: a.id, oneTap: Self.oneTap(a, title: m.body))
        case "question":
            if let q = question(for: m), q.status == "open", !q.options.isEmpty, m.payload[snake: "multiple"]?.bool != true {
                return .question(id: q.id, options: q.options, botId: m.authorBotId)
            }
            return .reply(botId: m.authorBotId)
        case "text", "voice": return .reply(botId: m.authorBotId)
        default: return nil
        }
    }
    /// Allowed with one tap (widget, notification): a Bots action. A command for the Mac's terminal is seen
    /// whole in the app, and so is anything that deletes, pays or transfers.
    static func oneTap(_ a: Approval, title: String) -> Bool {
        oneTap(kind: a.kind, command: a.payload["command"]?.string, tool: a.payload["tool"]?.string, title: title + " " + a.summary)
    }
    /// The same, from what the card's message carries (the iPhone's background check has no approvals loaded).
    /// Same rule as the "push" function's oneTap (supabase/functions/push/apns.ts).
    static func oneTap(kind: String?, command: String?, tool: String?, title: String) -> Bool {
        let command = (command ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let shell = kind == "shell" || tool == "Bash" || (tool == nil && !command.isEmpty)
        return !shell && !ApprovalRisk.isDangerous(command: command, title: title)
    }
}
