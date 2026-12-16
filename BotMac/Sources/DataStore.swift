// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import BotKitUI

/// Everything the app needs from the data layer. LocalBotdStore talks to botd on this Mac;
/// /replica-backend adds a SupabaseStore with the same shape, and no screen changes.
/// The cards some messages point to (AppModel.fillCards).
struct CardRows: Sendable { var approvals: [Approval] = []; var questions: [Question] = []; var files: [FileRow] = [] }

protocol DataStore: Sendable {
    /// Every run's tokens and estimated cost since a moment (Usage.swift).
    func usage(since: Date) async throws -> [UsageRow]
    /// A routine from a JSON file (RoutineImport.swift); botd works out when it next runs.
    func createRoutine(botId: String, _ item: RoutineImport.Item) async throws
    func health() async throws -> Health
    func snapshot() async throws -> Snapshot
    func changes() -> AsyncThrowingStream<Change, Error>
    /// Returns the new Bot's id (nil when the store can't say): screens open it by id, not by
    /// waiting for it to show up in the live updates.
    @discardableResult func createBot(name: String?) async throws -> String?
    /// A group of 2–6 Bots; returns the new conversation's id.
    func createGroup(title: String?, botIds: [String]) async throws -> String
    /// Deletes a group conversation (Bots stay).
    func deleteConversation(id: String) async throws
    /// nil = "auto" (the default engine).
    func setEngine(botId: String, engine: String?) async throws
    func renameBot(id: String, name: String) async throws
    func deleteBot(id: String) async throws
    func send(conversationId: String, body: String, clientId: String, attachments: [Attachment], replyTo: String?) async throws
    /// Registers a file the app already copied into the Bot's workspace; returns its id.
    func registerFile(name: String, localPath: String, sizeBytes: Int, mime: String, botId: String?, conversationId: String) async throws -> String
    func saveDraft(conversationId: String, text: String) async throws
    /// Adds your reaction, or removes it if it's already there.
    func toggleReaction(messageId: String, emoji: String) async throws
    func addMemory(botId: String, kind: String, text: String) async throws
    func deleteMemory(id: String) async throws
    /// nil leaves a field unchanged; "" clears the label.
    func updateBot(id: String, label: String?, description: String?) async throws
    /// A picked mascot ("m:shape:colour") and/or a photo (data URL); photo "" removes it.
    func setAvatar(botId: String, seed: String?, photo: String?) async throws
    func setHidden(botId: String, hidden: Bool) async throws
    /// Calls: what you said (marked with the call), the Bot's voice as it arrives, and a nudge
    /// to load the voice before the first sentence.
    /// What you said on a call (end: the hang-up note that asks the Bot for its line in the chat).
    /// `turn` is the turn's id and its client_id: sent again, it's the same message (and the same answer).
    /// `late`: with the hang-up note, what you were still saying (never sent as a turn).
    func sendCallMessage(_ m: CallMessage) async throws
    func callAudio(callId: String) -> AsyncStream<CallFeed>
    /// A call is starting: botd loads the voice and starts the Bot's first turn ahead (conversationId).
    func warmVoice(voice: String, conversationId: String?) async
    /// "Ouvir" a voice: botd says `text` in it, at that speed, and sends back the MP3 (private channel).
    func previewVoice(voice: String, speed: Double, text: String) async throws -> Data
    /// Asks botd for the call's direct line on the same Wi-Fi, with this call's key (base64), over your
    /// private channel: where to connect, no line, busy (another call is on the Mac), or no answer.
    /// The same request every 20 s is the call's sign that it's still on. key nil: the call ended.
    func callLine(callId: String, key: String?) async -> CallLineAnswer
    // Declared here, not only in the extension below: a method that lives only in a protocol
    // extension is called statically, so SupabaseStore's own never ran through `any DataStore`
    // (1.0: old chats stayed empty, and pins and edits never reached the server).
    func messages(conversationId: String, before: Date?, limit: Int) async throws -> [Message]
    func cardRows(approvals: [String], questions: [String], files: [String]) async -> CardRows
    func updateMessage(id: String, body: String?, payload: [String: JSONValue]) async throws
    /// Connectors: add one (returns its id), turn it on/off, ask or not before each use, remove.
    func addConnector(_ draft: ConnectorDraft) async throws -> String
    func updateConnector(id: String, status: String?, approval: String?) async throws
    func updateConnectorConfig(id: String, config: [String: JSONValue]) async throws
    func deleteConnector(id: String) async throws
    /// A token for one of your apps, sent from the iPhone to botd on the Mac (it keeps tokens there).
    func sendConnectorSecret(connectorId: String, secret: String) async throws
    /// A sign-in card answered: the values (nil: dismissed) go to the Mac over the private channel, never into the chat.
    func sendLogin(messageId: String, values: [String: String]?) async throws
    /// A key card answered (botd keys.ts): the key (nil: Agora não) goes sealed to the Mac, never into the chat.
    func sendKey(messageId: String, value: String?) async throws
    func manageKeys(_ event: String, name: String?, value: String?) async throws -> [KeysList.Key]
    /// Contatos on the iPhone (botd contact-info.ts): nil reads them, a change (JSON) goes sealed; the CPF only as its end.
    func manageContact(_ change: String?) async throws -> Data
    /// Logins on the iPhone (botd saved-logins.ts): "logins_list", "logins_allow" (host, allowed),
    /// "logins_password" (host, value, sealed) or "logins_delete" (host); the list after, never a password.
    func manageLogins(_ event: String, host: String?, allowed: SavedLogins.Allowed?, password: String?) async throws -> Data
    /// Preparar este Mac › Pastas do Mac (botd folder-access.ts): "ok", "pending" or "denied" per folder, asked now.
    func checkFolders() async throws -> [String: String]
    func checkApp(id: String) async throws -> AppModel.AppCheck
    /// Ajustes › Pagamentos (botd payments.ts): nil reads them, a value saves it; what's on the Mac after.
    func managePayments(_ change: PaymentInfo?) async throws -> PaymentInfo
    /// Ajustes › 1Password (botd onepassword.ts): nil reads it, a value saves it.
    func manageOnePassword(_ change: OnePasswordInfo?) async throws -> OnePasswordInfo
    /// A group's name (empty goes back to the members' names) and who's in it (2 to 6 Bots).
    func renameGroup(id: String, title: String) async throws
    func addGroupMember(conversationId: String, botId: String) async throws
    func removeGroupMember(conversationId: String, botId: String) async throws
    /// Folders (migration 39): made with a single Bot, and they can empty out.
    func createFolder(title: String, botIds: [String]) async throws -> String
    func removeFolderMember(conversationId: String, botId: String) async throws
    func setRoutineEnabled(id: String, enabled: Bool) async throws
    func deleteRoutine(id: String) async throws
    func deleteSkill(id: String) async throws
    func testRoutine(id: String) async throws
    /// A file picked on a device without the workspace (the iPhone): uploaded, registered, ready to attach.
    func upload(fileAt url: URL, botId: String?, conversationId: String) async throws -> Attachment
    /// A file's bytes from Storage (to open it on the iPhone).
    func downloadFile(storagePath: String) async throws -> Data
    /// The Bots' computer, relayed by botd over your private channel: pictures in…
    func screenFrames() -> AsyncStream<ScreenFrame>
    /// …and "watch" (I'm looking), "input" (tap, text, key, scroll, control) out.
    func screenSend(_ event: String, _ payload: [String: JSONValue]) async
    /// Commands on the Mac itself: "always_ask", "auto_review", "allow_all" or "off".
    func localExecution() async throws -> String
    /// A draft card: your edited text and what you did (sent, copied, discarded).
    func updateDraft(messageId: String, status: String, body: String, payload: [String: JSONValue]) async throws
    func setLocalExecution(_ mode: String) async throws
    /// Your auto-review rules: command prefixes that run on their own / always ask.
    func reviewRules() async throws -> ReviewRules
    func setReviewRules(_ rules: ReviewRules) async throws
    func markRead(conversationId: String) async throws
    func setRoutineHookSecret(id: String, secret: String, config: [String: JSONValue]) async throws
    func setRoutineConfig(id: String, config: [String: JSONValue]) async throws
    /// "Marcar como não lido": read up to just before the given moment.
    func markUnread(conversationId: String, before: Date) async throws
    func answer(questionId: String, answer: String) async throws
    func dismiss(questionId: String) async throws
    func decide(approvalId: String, approve: Bool) async throws
    // Defaults below (an extension) keep test doubles short; they must be listed here too, or a
    // call through `DataStore` would always run the empty default instead of the store's own.
    func setPinned(conversationId: String, pinned: Bool) async throws
    func cancelRun(id: String) async throws
    func botsPaused() async throws -> Bool
    /// Pauses one Bot (migration 40). Here and in the extension: only a requirement is dispatched to
    /// SupabaseStore's own version (an extension-only method always ran the default).
    func setPaused(botId: String, paused: Bool) async throws
    /// What's pinned on top of a Bot's Biblioteca (migration 61).
    func setLibraryPins(botId: String, pins: [String]) async throws
    /// The language the app speaks (user_settings.language; "system" is the computer's): botd writes in it when it can't tell.
    func setLanguage(_ code: String) async throws
    /// A new topic in a group: its title, sent to no one (Topics.swift).
    func openTopic(conversationId: String, title: String, clientId: String) async throws
    /// Atualizar on an engine's update notice: botd runs that CLI's own update (secrets channel).
    func updateEngine(id: String, progress: @escaping @Sendable (Int) -> Void) async throws
    func setBotsPaused(_ paused: Bool) async throws
    /// Bots na nuvem: a standby copy in the cloud works while this Mac is off (user_settings.cloud_standby).
    func cloudStandby() async throws -> Bool
    func setCloudStandby(_ on: Bool) async throws
    func directMode() async throws -> Bool
    func setDirectMode(_ on: Bool) async throws
    /// "Informar minha cidade" (user_settings.share_city, migration 60): this Mac's approximate city on the admin's map.
    func shareCity() async throws -> Bool
    func setShareCity(_ on: Bool) async throws
    /// The brain every Bot uses unless it has its own: "auto" or an engine id (user_settings.default_model).
    func defaultEngine() async throws -> String
    func setDefaultEngine(_ id: String) async throws
    /// The main Bot (user_settings.primary_bot_id).
    func primaryBotId() async throws -> String?
    func setPrimaryBot(id: String) async throws
    func duplicateBot(id: String) async throws -> String?
    /// A connector's bundled skills (a /name you already use stays yours).
    func addSkills(_ skills: [BundledSkill], connectorId: String) async throws
    /// A Bot from a shared template (a .bots file); returns its new chat's and Bot's ids.
    func importBot(_ template: BotTemplate) async throws -> NewBotIds?
    /// A reply inside a thread (it hangs from `parentId`).
    func sendInThread(conversationId: String, body: String, clientId: String, parentId: String) async throws
    /// A message for certain Bots of a group only (a team: whoever just spoke to you), not the usual rule.
    func send(conversationId: String, body: String, clientId: String, attachments: [Attachment], replyTo: String?, excerpt: String?, to: [String]?) async throws
    /// A tap's answer to a card (`card`: that card's message), sent as yours but kept out of the chat.
    func sendAnswer(conversationId: String, body: String, clientId: String, card: String, replyTo: String?, to: [String]?) async throws
    /// A voice message: a text message whose body is its words, the audio its attachment, `voice` (BotKitUI's
    /// VoiceNote) in payload.voice, and the words also in payload.transcripts, so botd doesn't hear it again.
    func sendVoice(conversationId: String, body: String, clientId: String, attachment: Attachment, voice: [String: JSONValue],
                   transcript: String?, replyTo: String?, to: [String]?) async throws
    /// Makes a group a team (a leader and roles), changes it, or makes it a plain group again (leader nil).
    func setTeam(conversationId: String, leaderBotId: String?, team: TeamInfo?) async throws
    /// A note or a task: new (no id) or changed.
    func saveTeamItem(_ item: TeamItem, isNew: Bool) async throws
    func deleteTeamItem(id: String) async throws
    /// A skill into the library (nil: every Bot's) or back to one Bot.
    func setSkillOwner(id: String, botId: String?) async throws
    // Living pages (migration 47). In the protocol, so SupabaseStore's own versions are the ones called.
    /// The latest pages, without their text (it comes with page(id:)).
    func pages() async throws -> [Page]
    /// One page, whole; nil when it was deleted.
    func page(id: String) async throws -> Page?
    func pageVersions(pageId: String) async throws -> [PageVersionRow]
    /// Your edit, only on top of `baseVersion`: false when the page changed since (the Bot or another device).
    func savePage(id: String, title: String?, html: String, baseVersion: Int) async throws -> Bool
    func deletePage(id: String) async throws
    /// A message about a page (payload.page_id): the botd tells the Bot which page you mean.
    func sendAboutPage(conversationId: String, body: String, clientId: String, pageId: String) async throws
    /// A selected passage of a page, rewritten or explained by its Bot (botd page-assist.ts): the text as it's
    /// written, whole each time. Ending the stream early tells botd to stop.
    func pageAssist(pageId: String, action: String, instruction: String, selection: String, paragraph: String) -> AsyncThrowingStream<String, Error>
    // Groups with colleagues (migration 49, GroupPeople.swift).
    /// The groups you own or joined, as they are now (members, roles, what's freed).
    func groups() async throws -> [GroupInfo]
    /// Only these chats and Bots, read again (a group's key or Bot that came later): reading the whole
    /// snapshot for them, every 30 s, was most of the database's traffic (23/10).
    func conversations(ids: [String]) async throws -> [Conversation]
    func bots(ids: [String]) async throws -> [Bot]
    /// A group of yours becomes one people can join: you're its owner.
    func shareGroup(conversationId: String, name: String) async throws
    /// A new invite code (owner or admin), good for `hours`.
    func createInvite(conversationId: String, hours: Int) async throws -> String
    /// In through a link's code; returns the group's conversation id.
    func joinGroup(code: String, name: String) async throws -> String
    func setMemberRole(conversationId: String, userId: String, admin: Bool) async throws
    /// Takes someone out (you, to leave).
    func removeMember(conversationId: String, userId: String) async throws
    func setGroupPermissions(conversationId: String, _ permissions: GroupPermissions) async throws
}

/// A Bot as a file to share (.bots): who it is and what it knows how to do. No memories, no
/// conversations, no connectors or tokens: those stay with you.
struct BotTemplate: Codable, Equatable, Sendable {
    var format = "bots-template"
    var version = 1
    var name: String
    var label: String?
    var description: String
    var avatarSeed: String
    var avatarUrl: String?
    var skills: [Skill]
    /// Facts it starts with (only from the marketplace; exported files never carry yours).
    var memories: [String]? = nil
    /// Its brain ("cli:claude#opus", a reserve after "|"), without this Mac's accounts: the Bot comes with the
    /// engine it was made for (idea from the site, 22/10). Older files have none: automatic, as before.
    var model: String? = nil
    struct Skill: Codable, Equatable, Sendable { var name: String; var slug: String; var whenToUse: String; var instructions: String }

    static func decode(_ data: Data) throws -> BotTemplate {
        guard data.count <= maxFileBytes else { throw Invalid("O arquivo é grande demais para um modelo de Bot (mais de 5 MB).") }
        let t = try JSONDecoder().decode(BotTemplate.self, from: data)
        guard t.format == "bots-template", !t.name.trimmingCharacters(in: .whitespaces).isEmpty else { throw CocoaError(.fileReadCorruptFile) }
        return try t.validated()
    }
    /// A .bots file, its size checked before it's read whole.
    static func read(_ url: URL) throws -> BotTemplate {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size <= maxFileBytes else { throw Invalid("\(url.lastPathComponent) é grande demais para um modelo de Bot (mais de 5 MB).") }
        return try decode(try Data(contentsOf: url))
    }
    static let maxFileBytes = 5 * 1024 * 1024
    /// A brain choice without the account each part may name ("…~conta"): accounts are this Mac's own.
    static func portableBrain(_ model: String?) -> String? {
        guard let model, model.count <= 300 else { return nil }
        let parts = model.split(separator: "|").map { p -> String in
            let s = String(p)
            guard let tilde = s.lastIndex(of: "~") else { return s }
            return String(s[..<tilde])
        }.filter { !$0.isEmpty && $0.allSatisfy { !$0.isWhitespace } }
        return parts.isEmpty ? nil : parts.joined(separator: "|")
    }
    struct Invalid: LocalizedError { let message: String; init(_ m: String) { message = m }; var errorDescription: String? { message } }

    /// Checked before anything is written: everything that would be refused halfway (a skill without
    /// a /name, a picture that isn't one) is refused here, and the rest is trimmed to what fits.
    func validated() throws -> BotTemplate {
        var t = self
        t.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.name.isEmpty else { throw Invalid("O modelo não tem o nome do Bot.") }
        guard skills.count <= 50 else { throw Invalid("O modelo traz \(skills.count) habilidades; o limite é 50.") }
        for sk in skills {
            let slug = sk.slug.trimmingCharacters(in: .whitespaces)
            guard !sk.name.trimmingCharacters(in: .whitespaces).isEmpty,
                  !slug.isEmpty, slug.rangeOfCharacter(from: .whitespacesAndNewlines) == nil, !slug.hasPrefix("/"),
                  !sk.instructions.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw Invalid("Uma habilidade do modelo está incompleta (“\(sk.name.isEmpty ? sk.slug : sk.name)”): precisa de nome, /atalho sem espaços e instruções.")
            }
        }
        t.skills = skills.map { var k = $0; k.slug = k.slug.trimmingCharacters(in: .whitespaces); return k }
        if let url = avatarUrl, !(url.hasPrefix("data:image/") || url.hasPrefix("https://")) || url.count >= 400_000 { t.avatarUrl = nil }
        if avatarSeed.isEmpty || avatarSeed.count > 80 { t.avatarSeed = "m:0:0" }
        t.model = Self.portableBrain(model)
        return t
    }
}

/// Small payments the Bots may make alone (botd payments.ts): the switch, the limits in reais, who may
/// pay (empty: every Bot), and this month's spending with the latest payments.
struct PaymentInfo: Sendable, Equatable {
    struct Paid: Sendable, Hashable { let at: Date?; let amount: Double; let what: String; let site: String; let bot: String }
    var enabled = false
    var perPurchase: Double = 60
    var perMonth: Double = 200
    var bots: [String] = []
    var month: Double = 0
    var recent: [Paid] = []
}

/// Signing in with 1Password on the Mac (botd onepassword.ts): on or off, who may use it (empty: every Bot),
/// and whether the 1Password CLI is ready there ("missing", "not_linked", "ready").
struct OnePasswordInfo: Sendable, Equatable {
    var enabled = false
    var bots: [String] = []
    var status = "missing"
}

/// A Bot just made: its own chat and itself.
struct NewBotIds: Sendable, Equatable { let chat: String; let bot: String }

extension DataStore {
    /// Ajustes › Chaves (botd keys.ts): "keys_list", "key_put" (name, value) or "key_delete" (name); the list after.
    func manageKeys(_ event: String, name: String?, value: String?) async throws -> [KeysList.Key] { throw StoreError.http(501, "Chaves precisam da conta na nuvem.") }
    func managePayments(_ change: PaymentInfo?) async throws -> PaymentInfo { throw StoreError.http(501, "Pagamentos precisam da conta na nuvem.") }
    func checkFolders() async throws -> [String: String] { [:] }
    func checkApp(id: String) async throws -> AppModel.AppCheck { throw StoreError.http(501, "Testar apps precisa da conta na nuvem.") }
    func manageLogins(_ event: String, host: String?, allowed: SavedLogins.Allowed?, password: String?) async throws -> Data { throw StoreError.http(501, "Os logins precisam da conta na nuvem.") }
    func manageContact(_ change: String?) async throws -> Data { throw StoreError.http(501, "Os dados de contato precisam da conta na nuvem.") }
    func manageOnePassword(_ change: OnePasswordInfo?) async throws -> OnePasswordInfo { throw StoreError.http(501, "O 1Password precisa da conta na nuvem.") }
    /// One chat's messages before a moment (nil: its latest), newest first. The snapshot only
    /// brings the latest messages of all chats together; a quiet chat's own come from here.
    func messages(conversationId: String, before: Date?, limit: Int) async throws -> [Message] { [] }
    /// Only the server keeps more than it hands over at once; elsewhere everything is already here.
    func cardRows(approvals: [String], questions: [String], files: [String]) async -> CardRows { CardRows() }
    /// Only botd over Supabase has a direct line; elsewhere the call goes as before.
    func callLine(callId: String, key: String?) async -> CallLineAnswer { .noLine }
    func createFolder(title: String, botIds: [String]) async throws -> String { try await createGroup(title: title, botIds: botIds) }
    /// A message's text (nil keeps it) and payload: pinning one, editing what you sent.
    func updateMessage(id: String, body: String?, payload: [String: JSONValue]) async throws {}
    func removeFolderMember(conversationId: String, botId: String) async throws { try await removeGroupMember(conversationId: conversationId, botId: botId) }
    func setPinned(conversationId: String, pinned: Bool) async throws {}
    /// Marks a run "cancelled": botd stops it.
    func cancelRun(id: String) async throws {}
    func botsPaused() async throws -> Bool { false }
    func updateEngine(id: String, progress: @escaping @Sendable (Int) -> Void) async throws { throw StoreError.http(501, "Atualizar motores precisa da conta na nuvem.") }
    func setPaused(botId: String, paused: Bool) async throws { throw StoreError.http(501, "Pausar um Bot precisa da conta na nuvem.") }
    func setLibraryPins(botId: String, pins: [String]) async throws { throw StoreError.http(501, "Fixar na Biblioteca precisa da conta na nuvem.") }
    func openTopic(conversationId: String, title: String, clientId: String) async throws { throw StoreError.http(501, "Tópicos precisam da conta na nuvem.") }
    func setLanguage(_ code: String) async throws {}
    func setBotsPaused(_ paused: Bool) async throws {}
    func cloudStandby() async throws -> Bool { false }
    func setCloudStandby(_ on: Bool) async throws {}
    func directMode() async throws -> Bool { false }
    func setDirectMode(_ on: Bool) async throws {}
    func shareCity() async throws -> Bool { true }
    func setShareCity(_ on: Bool) async throws {}
    func defaultEngine() async throws -> String { "auto" }
    func setDefaultEngine(_ id: String) async throws {}
    func primaryBotId() async throws -> String? { nil }
    func setPrimaryBot(id: String) async throws {}
    /// A copy of a Bot (name "X (cópia)", same job, look, engine and memories), with its own chat.
    /// Returns the new chat's id.
    func duplicateBot(id: String) async throws -> String? { nil }
    func addSkills(_ skills: [BundledSkill], connectorId: String) async throws {}
    func importBot(_ template: BotTemplate) async throws -> NewBotIds? { nil }
    func sendInThread(conversationId: String, body: String, clientId: String, parentId: String) async throws {
        try await send(conversationId: conversationId, body: body, clientId: clientId, attachments: [], replyTo: nil)
    }
    func send(conversationId: String, body: String, clientId: String, attachments: [Attachment], replyTo: String?, excerpt: String?, to: [String]?) async throws {
        try await send(conversationId: conversationId, body: body, clientId: clientId, attachments: attachments, replyTo: replyTo)
    }
    func sendAnswer(conversationId: String, body: String, clientId: String, card: String, replyTo: String?, to: [String]?) async throws {
        try await send(conversationId: conversationId, body: body, clientId: clientId, attachments: [], replyTo: replyTo)
    }
    /// Without the cloud: the words with the audio attached, as any message with a file.
    func sendVoice(conversationId: String, body: String, clientId: String, attachment: Attachment, voice: [String: JSONValue],
                   transcript: String?, replyTo: String?, to: [String]?) async throws {
        try await send(conversationId: conversationId, body: body, clientId: clientId, attachments: [attachment], replyTo: replyTo, excerpt: nil, to: to)
    }
    func setTeam(conversationId: String, leaderBotId: String?, team: TeamInfo?) async throws {}
    func saveTeamItem(_ item: TeamItem, isNew: Bool) async throws {}
    func deleteTeamItem(id: String) async throws {}
    func setSkillOwner(id: String, botId: String?) async throws {}
    func pages() async throws -> [Page] { [] }
    func page(id: String) async throws -> Page? { nil }
    func pageVersions(pageId: String) async throws -> [PageVersionRow] { [] }
    func savePage(id: String, title: String?, html: String, baseVersion: Int) async throws -> Bool { throw StoreError.http(501, "Páginas precisam da conta na nuvem.") }
    func deletePage(id: String) async throws { throw StoreError.http(501, "Páginas precisam da conta na nuvem.") }
    func sendAboutPage(conversationId: String, body: String, clientId: String, pageId: String) async throws {
        try await send(conversationId: conversationId, body: body, clientId: clientId, attachments: [], replyTo: nil)
    }
    func pageAssist(pageId: String, action: String, instruction: String, selection: String, paragraph: String) -> AsyncThrowingStream<String, Error> {
        AsyncThrowingStream { $0.finish(throwing: StoreError.said("Mudar trechos da página precisa da conta na nuvem.")) }
    }
    func groups() async throws -> [GroupInfo] { [] }
    func conversations(ids: [String]) async throws -> [Conversation] { [] }
    func bots(ids: [String]) async throws -> [Bot] { [] }
    func shareGroup(conversationId: String, name: String) async throws { throw StoreError.http(501, "Equipes com colegas precisam da conta na nuvem.") }
    func createInvite(conversationId: String, hours: Int) async throws -> String { throw StoreError.http(501, "Equipes com colegas precisam da conta na nuvem.") }
    func joinGroup(code: String, name: String) async throws -> String { throw StoreError.http(501, "Equipes com colegas precisam da conta na nuvem.") }
    func setMemberRole(conversationId: String, userId: String, admin: Bool) async throws {}
    func removeMember(conversationId: String, userId: String) async throws {}
    func setGroupPermissions(conversationId: String, _ permissions: GroupPermissions) async throws {}
}

/// What it takes to add a connector (from the catalog or your own).
struct ConnectorDraft: Sendable {
    var name: String
    var provider: String
    var catalogId: String?
    var config: [String: JSONValue]
    var approval: String
    var kind = "mcp"
    /// Skills that come with the app ("/revisar-pr" with GitHub); removed with the connector.
    var skills: [BundledSkill] = []
}

/// A skill a catalog app brings with it: what a Bot should do, step by step, with that app.
struct BundledSkill: Hashable, Sendable {
    let slug: String
    let name: String
    let whenToUse: String
    let instructions: String
}

/// One sentence of a Bot's spoken reply (botd's voice.ts), or the end of the reply.
struct CallChunk: Sendable {
    var seq: Int
    var text: String
    /// The piece's sound: Opus (Ogg) or MP3 (or WAV), told apart by its first bytes.
    var sound: Data?
    var done: Bool
    var error: String?
    /// The turn it answers (botd from 0.9.10): pieces of a reply you cut short are dropped by it.
    var turn: String? = nil
}

/// The call's channel: whether it's up (it changes as the connection comes and goes), and the pieces.
enum CallFeed: Sendable {
    case up(Bool)
    case chunk(CallChunk)
}

/// What botd said to the call's request for its line (CallLinks.open in botd/src/call-link.ts).
enum CallLineAnswer: Sendable, Equatable {
    case line(port: UInt16, hosts: [String])
    /// botd answered, with no line (not on its network, an older botd): the call goes by the cloud.
    case noLine
    /// The Mac is on another call (from another device).
    case busy
    /// Nobody answered (the Mac asleep, botd off, the private channel down).
    case noAnswer
}

/// One message of a call: a turn, or the hang-up note.
struct CallMessage: Sendable {
    var conversationId: String
    var body: String
    var callId: String
    var voice = ""
    var speed = 1.0
    var end = false
    var endedAt: Int? = nil
    var turn: String? = nil
    var late: String? = nil
    /// The app plays Opus pieces (botd sends MP3 otherwise).
    var opus = false
}

struct ReviewRules: Codable, Equatable, Sendable {
    var allow: [String] = []
    var ask: [String] = []
    /// Your rules in your own words; a quick model applies them to what the command rules don't decide.
    var policy: String? = nil
    /// "Sempre permitir para este Bot" (approval cards): per Bot, command prefixes or "tool:<name>".
    var perBot: [String: [String]]? = nil
    /// "Pastas liberadas": every Bot reads and edits files there without asking.
    var folders: [String]? = nil
    /// Bots whose notices you turned off (the profile's Notificações): no banner, push or Bark from them.
    var muted: [String]? = nil
    /// Ajustes › Aprovações (Iago, tela 3): what you ordered with your own words goes without a card, with Desfazer (nil = on).
    var directOrders: Bool? = nil
    /// …and what the Bot decided on its own still asks (nil = on).
    var askOwn: Bool? = nil
    /// The main Bot offers up to 3 tasks once a day (botd proactive.ts; nil = off).
    var proactive: Bool? = nil
    enum CodingKeys: String, CodingKey { case allow, ask, policy, perBot = "per_bot", folders, muted = "muted_bots", directOrders = "direct_orders", askOwn = "ask_own", proactive }
}

/// A file attached to a message, already inside the Bot's workspace.
struct Attachment: Hashable, Sendable {
    let fileId: String
    let name: String
    let path: String        // relative to the workspace, e.g. "anexos/3f2a-foto.png"
    let mime: String
    /// Sent from the iPhone: where it waits in Supabase Storage until botd brings it to the workspace.
    var storagePath: String? = nil
    var json: [String: String] {
        var j = ["file_id": fileId, "name": name, "path": path, "mime": mime]
        if let storagePath { j["storage_path"] = storagePath }
        if isLesson { j["teach"] = "1" } // a screen recording made with "Ensinar uma tarefa"
        return j
    }
    var isLesson: Bool { name.hasPrefix("Ensino ") && mime.hasPrefix("video/") }
}

enum StoreError: LocalizedError {
    case notRunning, http(Int, String)
    /// A sentence for you, as it is.
    case said(String)
    var errorDescription: String? {
        switch self {
        case .notRunning: "O botd não está rodando neste Mac."
        case .http(let code, let msg): "botd respondeu \(code): \(msg)"
        case .said(let msg): msg
        }
    }
}

#if os(macOS)
extension DataStore {
    func usage(since: Date) async throws -> [UsageRow] { [] }
    func createRoutine(botId: String, _ item: RoutineImport.Item) async throws {
        throw NSError(domain: "Bots", code: 1, userInfo: [NSLocalizedDescriptionKey: "Importar rotinas precisa da sua conta conectada."])
    }
}

final class LocalBotdStore: DataStore, @unchecked Sendable {
    private let dataDir: URL
    private let session: URLSession

    init(dataDir: URL = FileManager.default.homeDirectoryForCurrentUser
            .appending(path: "Library/Application Support/BotClone")) {
        self.dataDir = dataDir
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = .infinity
        session = URLSession(configuration: config)
    }

    /// Port and token are re-read on every call, so restarting botd needs no app restart.
    private func endpoint() throws -> (base: URL, token: String) {
        guard let info = try? Data(contentsOf: dataDir.appending(path: "botd.json")),
              let obj = try? JSONSerialization.jsonObject(with: info) as? [String: Any],
              let port = obj["port"] as? Int,
              let token = try? String(contentsOf: dataDir.appending(path: "token"), encoding: .utf8)
        else { throw StoreError.notRunning }
        return (URL(string: "http://127.0.0.1:\(port)")!, token.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private func request(_ method: String, _ path: String, body: [String: Any]? = nil) throws -> URLRequest {
        let (base, token) = try endpoint()
        var req = URLRequest(url: base.appending(path: path))
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return req
    }

    @discardableResult
    private func call(_ method: String, _ path: String, body: [String: Any]? = nil) async throws -> Data {
        let req = try request(method, path, body: body)
        let data: Data, resp: URLResponse
        do { (data, resp) = try await session.data(for: req) }
        catch let e as URLError where [.cannotConnectToHost, .networkConnectionLost, .timedOut].contains(e.code) { throw StoreError.notRunning }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
            throw StoreError.http(code, msg)
        }
        return data
    }

    func health() async throws -> Health { try JSONDecoder.botd.decode(Health.self, from: try await call("GET", "/v1/health")) }
    func snapshot() async throws -> Snapshot { try JSONDecoder.botd.decode(Snapshot.self, from: try await call("GET", "/v1/snapshot")) }

    func changes() -> AsyncThrowingStream<Change, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let req = try request("GET", "/v1/events")
                    let (bytes, resp) = try await session.bytes(for: req)
                    guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw StoreError.notRunning }
                    var event = ""
                    for try await line in bytes.lines {
                        if line.hasPrefix("event: ") { event = String(line.dropFirst(7)) }
                        else if line.hasPrefix("data: "), event == "change",
                                let data = line.dropFirst(6).data(using: .utf8) {
                            continuation.yield(try JSONDecoder.botd.decode(Change.self, from: data))
                        }
                    }
                    continuation.finish(throwing: StoreError.notRunning)
                } catch { continuation.finish(throwing: error) }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    func createBot(name: String?) async throws -> String? {
        let data = try await call("POST", "/v1/bots", body: name.map { ["name": $0] } ?? [:])
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        return (json?["bot"] as? [String: Any])?["id"] as? String ?? json?["id"] as? String   // botd answers { bot, conversation }
    }
    func renameBot(id: String, name: String) async throws { try await call("PATCH", "/v1/bots/\(id)", body: ["name": name]) }
    func deleteConversation(id: String) async throws { try await call("DELETE", "/v1/conversations/\(id)") }
    func createGroup(title: String?, botIds: [String]) async throws -> String {
        var body: [String: Any] = ["bot_ids": botIds]
        if let title { body["title"] = title }
        let data = try await call("POST", "/v1/groups", body: body)
        guard let id = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["id"] as? String, !id.isEmpty else {
            throw StoreError.said("A equipe foi criada, mas não deu para abri-la agora. Ele aparece na lista em instantes.")
        }
        return id
    }
    func setEngine(botId: String, engine: String?) async throws {
        try await call("PATCH", "/v1/bots/\(botId)", body: ["model": engine ?? NSNull()])
    }
    func deleteBot(id: String) async throws { try await call("DELETE", "/v1/bots/\(id)") }
    func send(conversationId: String, body: String, clientId: String, attachments: [Attachment], replyTo: String?) async throws {
        var b: [String: Any] = ["body": body, "client_id": clientId, "attachments": attachments.map(\.json)]
        if let replyTo { b["reply_to"] = replyTo }
        try await call("POST", "/v1/conversations/\(conversationId)/messages", body: b)
    }
    func registerFile(name: String, localPath: String, sizeBytes: Int, mime: String, botId: String?, conversationId: String) async throws -> String {
        var body: [String: Any] = ["name": name, "local_path": localPath, "size_bytes": sizeBytes, "mime": mime, "conversation_id": conversationId]
        if let botId { body["bot_id"] = botId }
        let data = try await call("POST", "/v1/files", body: body)
        return ((try JSONSerialization.jsonObject(with: data) as? [String: Any])?["id"] as? String) ?? ""
    }
    func saveDraft(conversationId: String, text: String) async throws {
        try await call("PATCH", "/v1/conversations/\(conversationId)", body: ["draft": text])
    }
    func toggleReaction(messageId: String, emoji: String) async throws {
        try await call("POST", "/v1/messages/\(messageId)/reactions", body: ["emoji": emoji])
    }
    func addMemory(botId: String, kind: String, text: String) async throws {
        try await call("POST", "/v1/bots/\(botId)/memories", body: ["kind": kind, "text": text])
    }
    func deleteMemory(id: String) async throws { try await call("DELETE", "/v1/memories/\(id)") }
    func updateBot(id: String, label: String?, description: String?) async throws {
        var body: [String: Any] = [:]
        if let label { body["label"] = label.isEmpty ? NSNull() : label }
        if let description { body["description"] = description }
        try await call("PATCH", "/v1/bots/\(id)", body: body)
    }
    func markRead(conversationId: String) async throws { try await call("PATCH", "/v1/conversations/\(conversationId)", body: ["read": true]) }
    func markUnread(conversationId: String, before: Date) async throws { throw StoreError.http(501, "Precisa da conta na nuvem.") }
    func setRoutineHookSecret(id: String, secret: String, config: [String: JSONValue]) async throws { throw StoreError.http(501, "Rotinas precisam da conta na nuvem.") }
    func setRoutineConfig(id: String, config: [String: JSONValue]) async throws { throw StoreError.http(501, "Rotinas precisam da conta na nuvem.") }
    func setAvatar(botId: String, seed: String?, photo: String?) async throws {
        var body: [String: Any] = [:]
        if let seed { body["avatar_seed"] = seed }
        if let photo { body["avatar_url"] = photo.isEmpty ? NSNull() : photo }
        try await call("PATCH", "/v1/bots/\(botId)", body: body)
    }
    func renameGroup(id: String, title: String) async throws { throw StoreError.http(501, "Editar equipes precisa da conta na nuvem.") }
    func addGroupMember(conversationId: String, botId: String) async throws { throw StoreError.http(501, "Editar equipes precisa da conta na nuvem.") }
    func removeGroupMember(conversationId: String, botId: String) async throws { throw StoreError.http(501, "Editar equipes precisa da conta na nuvem.") }
    func addConnector(_ draft: ConnectorDraft) async throws -> String { throw StoreError.http(501, "Conectores precisam da conta na nuvem.") }
    func updateConnector(id: String, status: String?, approval: String?) async throws { throw StoreError.http(501, "Conectores precisam da conta na nuvem.") }
    func deleteConnector(id: String) async throws { throw StoreError.http(501, "Conectores precisam da conta na nuvem.") }
    func sendConnectorSecret(connectorId: String, secret: String) async throws { throw StoreError.http(501, "Conectores precisam da conta na nuvem.") }
    func sendLogin(messageId: String, values: [String: String]?) async throws { throw StoreError.http(501, "Entrar em sites precisa da conta na nuvem.") }
    func sendKey(messageId: String, value: String?) async throws { throw StoreError.http(501, "Guardar chaves precisa da conta na nuvem.") }
    func updateConnectorConfig(id: String, config: [String: JSONValue]) async throws { throw StoreError.http(501, "Conectores precisam da conta na nuvem.") }
    func sendCallMessage(_ m: CallMessage) async throws {
        throw StoreError.http(501, "Ligações precisam da conta na nuvem.")
    }
    func callAudio(callId: String) -> AsyncStream<CallFeed> { AsyncStream { $0.finish() } }
    func warmVoice(voice: String, conversationId: String?) async {}
    func previewVoice(voice: String, speed: Double, text: String) async throws -> Data { throw StoreError.http(501, "Ouvir a voz precisa da conta na nuvem.") }
    // Routines need the cloud account (botd's scheduler runs them from Supabase).
    func setRoutineEnabled(id: String, enabled: Bool) async throws { throw StoreError.http(501, "Rotinas precisam da conta na nuvem.") }
    func deleteRoutine(id: String) async throws { throw StoreError.http(501, "Rotinas precisam da conta na nuvem.") }
    func deleteSkill(id: String) async throws { throw StoreError.http(501, "Habilidades precisam da conta na nuvem.") }
    func testRoutine(id: String) async throws { throw StoreError.http(501, "Rotinas precisam da conta na nuvem.") }
    func upload(fileAt url: URL, botId: String?, conversationId: String) async throws -> Attachment {
        throw StoreError.http(501, "Anexos pelo iPhone precisam da conta na nuvem (Supabase).")
    }
    func downloadFile(storagePath: String) async throws -> Data { throw StoreError.http(501, "Abrir arquivos pelo iPhone precisa da conta na nuvem.") }
    func screenFrames() -> AsyncStream<ScreenFrame> { AsyncStream { $0.finish() } }
    func screenSend(_ event: String, _ payload: [String: JSONValue]) async {}
    func setHidden(botId: String, hidden: Bool) async throws { try await call("PATCH", "/v1/bots/\(botId)", body: ["hidden": hidden]) }
    func updateDraft(messageId: String, status: String, body: String, payload: [String: JSONValue]) async throws {
        try await call("PATCH", "/v1/messages/\(messageId)/draft", body: ["draft_status": status, "body": body])
    }
    func localExecution() async throws -> String {
        let data = try await call("GET", "/v1/settings")
        return ((try JSONSerialization.jsonObject(with: data) as? [String: Any])?["local_execution"] as? String) ?? "always_ask"
    }
    func reviewRules() async throws -> ReviewRules { ReviewRules() }
    func setReviewRules(_ rules: ReviewRules) async throws { throw StoreError.http(501, "Regras precisam da conta na nuvem.") }
    func setLocalExecution(_ mode: String) async throws { try await call("PATCH", "/v1/settings", body: ["local_execution": mode]) }
    func answer(questionId: String, answer: String) async throws { try await call("POST", "/v1/questions/\(questionId)/answer", body: ["answer": answer]) }
    func dismiss(questionId: String) async throws { try await call("POST", "/v1/questions/\(questionId)/dismiss") }
    func decide(approvalId: String, approve: Bool) async throws {
        try await call("POST", "/v1/approvals/\(approvalId)", body: ["decision": approve ? "approved" : "rejected"])
    }
}
#endif
