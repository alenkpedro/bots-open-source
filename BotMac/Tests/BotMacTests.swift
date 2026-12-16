// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import CryptoKit
import Supabase
import BotKitUI
import AppKit

// Logic the screens rely on: decoding what botd/Postgres send, sign-in links, conversation
// bot ids from Realtime, and the app state (sidebar, unread, run state) driven by a fake store.

final class DecodingTests: XCTestCase {
    /// The same sealed value botd's test makes (botd/test/e2e.test.ts): each side reads the other.
    func testE2EReadsBotdFormat() throws {
        let key = SymmetricKey(data: Data(base64Encoded: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=")!)
        XCTAssertEqual(E2E.open(key, "e1:2k2nkNxRrwnVnHPlduGa6TgoXtdNNKGFSCTerUP8M09u3rm3RMeomrCqEo4="), "Olá, Bots! 🔒")
        XCTAssertEqual(E2E.recoveryCode(key), "000G-40R4-0M30-E209-185G-R38E-1W81-24GK-2GAH-C5RR-34D1-P70X-3RFP-63ED")
        XCTAssertEqual(E2E.keyData(E2E.key(fromRecoveryCode: E2E.recoveryCode(key))!), E2E.keyData(key))
        XCTAssertNil(E2E.key(fromRecoveryCode: "100G-40R4-0M30-E209-185G-R38E-1W81-24GK-2GAH-C5RR-34D1-P70X-3RFP-63ED"))
        XCTAssertNil(E2E.open(E2E.newKey(), E2E.seal(key, "x")))
        XCTAssertEqual(E2E.open(nil, "antigo"), "antigo")
        let row = E2E.sealRow(key, table: "messages", ["body": "segredo", "kind": "text", "payload": ["attachments": [["file_id": "f1", "name": "a.pdf"]]]])
        XCTAssertEqual(row["kind"] as? String, "text")
        XCTAssertEqual(((row["payload"] as? [String: Any])?["attachments"] as? [[String: Any]])?.first?["file_id"] as? String, "f1")
        let back = try JSONSerialization.jsonObject(with: E2E.openRow(key, table: "messages", JSONSerialization.data(withJSONObject: row))) as! [String: Any]
        XCTAssertEqual(back["body"] as? String, "segredo")
        XCTAssertEqual(((back["payload"] as? [String: Any])?["attachments"] as? [[String: Any]])?.first?["name"] as? String, "a.pdf")
        let file = Data("%PDF".utf8)
        XCTAssertEqual(E2E.openBytes(key, E2E.sealBytes(key, file)), file)
    }

    /// Grupos com colegas: the group's key, sealed by botd (e2e.ts) to an account's pair, and what it sealed.
    func testGroupKeyReadsBotdFormat() throws {
        E2E.forgetGroupKeys()
        let acct = SymmetricKey(data: Data(repeating: 1, count: 32)), group = SymmetricKey(data: Data(repeating: 2, count: 32))
        XCTAssertEqual(E2E.accountKeyPair(acct).publicKey, "ddL1xF1wAm6iXpHGKPRCK8RBy72oBOgXpw4yF4jqmnU=")
        let opened = try XCTUnwrap(E2E.openGroupKey(acct, "aazUvxpfs4nf47zTiCRfQ1ZjkSWX5cWt3uyVKweHFAf2/WzOdTIu9VwEJ0W/+0MhG6tDc4EIOOi5WS9o6NloUnSOS+ANCnXJLOrOh9XeCHNRuwY7mZdzSpexgg8="))
        XCTAssertEqual(E2E.keyData(opened), E2E.keyData(group))
        XCTAssertNil(E2E.openGroupKey(E2E.newKey(), "aazUvxpfs4nf47zTiCRfQ1ZjkSWX5cWt3uyVKweHFAf2/WzOdTIu9VwEJ0W/+0MhG6tDc4EIOOi5WS9o6NloUnSOS+ANCnXJLOrOh9XeCHNRuwY7mZdzSpexgg8="))
        let text = "g1:75877bb41d393b5f:EEBkFB4r+JF4cs7OzvuuAPN6mOd9JEAmsZAfnkqiZ45XWbcuFroH"
        XCTAssertNil(E2E.open(acct, text), "without the group's key: locked")
        let g = E2E.addGroupKey(opened)
        XCTAssertEqual(g.id, "75877bb41d393b5f")
        XCTAssertEqual(E2E.open(nil, text), "olá, grupo")
        XCTAssertEqual(E2E.openBytes(nil, Data(base64Encoded: "Qk9UU0cxNzU4NzdiYjQxZDM5M2I1ZrcpShJ/gu3CCwAVw1tmdOZLToJXDpRBI9yZNYTPajIhlzlN")!), Data("arquivo".utf8))
        let row = E2E.sealRow(nil, table: "messages", ["body": "nosso"], group: g)
        XCTAssertTrue((row["body"] as? String)?.hasPrefix("g1:75877bb41d393b5f:") == true)
        let back = try JSONSerialization.jsonObject(with: E2E.openRow(nil, table: "messages", JSONSerialization.data(withJSONObject: row))) as! [String: Any]
        XCTAssertEqual(back["body"] as? String, "nosso")
        E2E.forgetGroupKeys()
    }

    /// "/" works mid-sentence ("usa a /planilha"), and completing swaps only the word being typed.
    func testSlashAnywhereAndCompletion() {
        XCTAssertEqual(slashQuery("/pla"), "pla")
        XCTAssertEqual(slashQuery("faz isso com /pla"), "pla")
        XCTAssertNil(slashQuery("faz isso com /planilha agora"), "a finished word isn't completed")
        XCTAssertNil(slashQuery("https://site.com/pla"), "a URL isn't a skill")
        XCTAssertEqual(completing("faz isso com /pla", marker: "/", with: "planilha"), "faz isso com /planilha ")
        XCTAssertEqual(completing("oi @Ve", marker: "@", with: "Vega"), "oi @Vega ")
    }

    func testDatesInEveryShapePostgresAndBotdSend() throws {
        struct D: Decodable { let at: Date }
        for s in ["2026-10-14T13:43:53.283Z", "2026-10-14T13:43:53.283456+00:00", "2026-10-14T13:43:53+00:00", "2026-10-14T13:43:53.27+00:00"] {
            XCTAssertNoThrow(try JSONDecoder.botd.decode(D.self, from: Data("{\"at\":\"\(s)\"}".utf8)), s)
        }
    }

    func testPayloadKeysWorkInSnakeOrCamelCase() throws {
        let m = try JSONDecoder.botd.decode([String: JSONValue].self, from: Data(#"{"question_id":"q1"}"#.utf8))
        XCTAssertEqual(m[snake: "question_id"]?.string, "q1")
        let raw: [String: JSONValue] = ["question_id": .string("q2")]
        XCTAssertEqual(raw[snake: "question_id"]?.string, "q2")
    }

    func testMessageWithAccentsAndEmoji() throws {
        let json = #"{"id":"m","conversation_id":"c","author_kind":"bot","author_bot_id":"b","kind":"text","body":"Ação ✅ 👋🏽","payload":{},"status":"done","client_id":null,"created_at":"2026-10-14T13:43:53+00:00","user_id":"u","thread_parent_id":null}"#
        let m = try JSONDecoder.botd.decode(Message.self, from: Data(json.utf8))
        XCTAssertEqual(m.body, "Ação ✅ 👋🏽")
    }
}

/// Local by default (14/11): the paired computer off or offline reads the same way wherever it shows up.
final class ComputerAwayTests: XCTestCase {
    func testTheBridgeSayingTheComputerIsntThere() {
        XCTAssertTrue(ComputerAway.matches(PostgrestError(code: "host_offline", message: "O Mac está desligado ou sem internet.")))
        XCTAssertTrue(ComputerAway.matches(PostgrestError(code: "host_timeout", message: "O Mac não respondeu a tempo.")))
        XCTAssertTrue(ComputerAway.matches(URLError(.notConnectedToInternet)))
        XCTAssertTrue(ComputerAway.matches(DataSessionError(status: 503, code: "")))
        XCTAssertFalse(ComputerAway.matches(PostgrestError(code: "42501", message: "permission denied")))
        XCTAssertFalse(ComputerAway.matches(DataSessionError(status: 403, code: "forbidden")))
        XCTAssertEqual(DataSessionError(status: 504, code: "").errorDescription, ComputerAway.message)
        XCTAssertTrue(DataSessionError(status: 403, code: "forbidden").notThisComputer)
    }

    func testSignInErrorsInPlainWords() {
        let expired = SignInError(StoreError.said("Token has expired or is invalid")).errorDescription ?? ""
        XCTAssertTrue(expired.contains("não confere ou venceu"), expired)
        // The central point's own words are already for people.
        XCTAssertEqual(SignInError(StoreError.said("Espere 42 segundos para pedir outro código.")).errorDescription, "Espere 42 segundos para pedir outro código.")
    }
}

final class ConversationIndexTests: XCTestCase {
    func testBotIdsArriveBeforeOrAfterTheConversation() async throws {
        let index = ConversationIndex()
        await index.reset([])
        let early = try await index.link(["conversation_id": .string("c1"), "bot_id": .string("b1")])
        XCTAssertNil(early, "no conversation row seen yet")
        let data = try await index.withBotIds(["id": .string("c1"), "kind": .string("direct")])
        let row = try JSONDecoder().decode([String: AnyJSON].self, from: data)
        XCTAssertEqual(row["bot_ids"], .array([.string("b1")]))
        let late = try await index.link(["conversation_id": .string("c1"), "bot_id": .string("b2")])
        let row2 = try JSONDecoder().decode([String: AnyJSON].self, from: XCTUnwrap(late))
        XCTAssertEqual(row2["bot_ids"], .array([.string("b1"), .string("b2")]))
    }
}

/// In-memory DataStore: hands out a snapshot, then the changes the test pushes.
class FakeStore: DataStore, @unchecked Sendable {
    var snap: Snapshot
    var continuation: AsyncThrowingStream<Change, Error>.Continuation?
    var sent: [(String, String)] = []
    init(_ snap: Snapshot) { self.snap = snap }
    func health() async throws -> Health { Health(ok: true, version: "t", model: "scripted", providers: []) }
    func snapshot() async throws -> Snapshot { snap }
    func changes() -> AsyncThrowingStream<Change, Error> { AsyncThrowingStream { self.continuation = $0 } }
    func push(_ table: String, _ json: String, op: String = "upsert") { continuation?.yield(Change(table: table, op: op, row: Data(json.utf8))) }
    // Living pages: what the table holds, and what saving it was asked (the answer: saved or not).
    var pageRows: [String: Page] = [:]
    var savePageAnswer = true
    /// Answers for the next saves, in order (then savePageAnswer).
    var savePageAnswers: [Bool] = []
    var pageSaves: [(id: String, html: String, base: Int)] = []
    var versionRows: [PageVersionRow] = []
    func page(id: String) async throws -> Page? { pageRows[id] }
    func pageVersions(pageId: String) async throws -> [PageVersionRow] { versionRows.filter { $0.pageId == pageId } }
    func savePage(id: String, title: String?, html: String, baseVersion: Int) async throws -> Bool {
        pageSaves.append((id, html, baseVersion))
        return savePageAnswers.isEmpty ? savePageAnswer : savePageAnswers.removeFirst()
    }
    func createBot(name: String?) async throws -> String? { nil }
    func createGroup(title: String?, botIds: [String]) async throws -> String { "" }
    func deleteConversation(id: String) async throws {}
    var hiddenCalls: [(String, Bool)] = []
    func setAvatar(botId: String, seed: String?, photo: String?) async throws {}
    func localExecution() async throws -> String { "always_ask" }
    func setLocalExecution(_ mode: String) async throws {}
    func reviewRules() async throws -> ReviewRules { ReviewRules() }
    func setReviewRules(_ rules: ReviewRules) async throws {}
    var draftUpdates: [(String, String)] = []
    func updateDraft(messageId: String, status: String, body: String, payload: [String: JSONValue]) async throws { draftUpdates.append((messageId, status)) }
    func setHidden(botId: String, hidden: Bool) async throws { hiddenCalls.append((botId, hidden)) }
    func renameGroup(id: String, title: String) async throws {}
    func addConnector(_ draft: ConnectorDraft) async throws -> String { "c1" }
    func updateConnector(id: String, status: String?, approval: String?) async throws {}
    func deleteConnector(id: String) async throws {}
    func sendConnectorSecret(connectorId: String, secret: String) async throws {}
    func sendLogin(messageId: String, values: [String: String]?) async throws {}
    func sendKey(messageId: String, value: String?) async throws {}
    func manageKeys(_ event: String, name: String?, value: String?) async throws -> [KeysList.Key] { [] }
    func managePayments(_ change: PaymentInfo?) async throws -> PaymentInfo { change ?? PaymentInfo() }
    func manageOnePassword(_ change: OnePasswordInfo?) async throws -> OnePasswordInfo { change ?? OnePasswordInfo() }
    func sendCallMessage(_ m: CallMessage) async throws {}
    func callAudio(callId: String) -> AsyncStream<CallFeed> { AsyncStream { $0.finish() } }
    func warmVoice(voice: String, conversationId: String?) async {}
    func previewVoice(voice: String, speed: Double, text: String) async throws -> Data { Data() }
    func updateConnectorConfig(id: String, config: [String: JSONValue]) async throws {}
    func addGroupMember(conversationId: String, botId: String) async throws {}
    func removeGroupMember(conversationId: String, botId: String) async throws {}
    func downloadFile(storagePath: String) async throws -> Data { Data() }
    func screenFrames() -> AsyncStream<ScreenFrame> { AsyncStream { $0.finish() } }
    func screenSend(_ event: String, _ payload: [String: JSONValue]) async {}
    func upload(fileAt url: URL, botId: String?, conversationId: String) async throws -> Attachment {
        Attachment(fileId: "f1", name: url.lastPathComponent, path: "anexos/\(url.lastPathComponent)", mime: "image/jpeg", storagePath: "u/\(url.lastPathComponent)")
    }
    // Calls arrive from concurrent tasks: guard the list, or one append can be lost.
    private let lock = NSLock()
    private var _routineCalls: [String] = []
    var routineCalls: [String] { lock.withLock { _routineCalls } }
    private func record(_ call: String) { lock.withLock { _routineCalls.append(call) } }
    func setRoutineEnabled(id: String, enabled: Bool) async throws { record("\(enabled ? "on" : "off") \(id)") }
    func deleteRoutine(id: String) async throws { record("delete \(id)") }
    func setRoutineConfig(id: String, config: [String: JSONValue]) async throws { record("config \(id)") }
    func deleteSkill(id: String) async throws {}
    func testRoutine(id: String) async throws { record("test \(id)") }
    // Requirements of DataStore, so the model reaches these and not the extension's 501 default.
    func setPaused(botId: String, paused: Bool) async throws { record("pause \(botId) \(paused)") }
    func updateEngine(id: String, progress: @escaping @Sendable (Int) -> Void) async throws { progress(50); record("update \(id)") }
    func renameBot(id: String, name: String) async throws {}
    func setEngine(botId: String, engine: String?) async throws {}
    func deleteBot(id: String) async throws {}
    /// Sends run on their own tasks, at the same time: appending under a lock (unguarded, it crashed now and then).
    private let sendLock = NSLock()
    func send(conversationId: String, body: String, clientId: String, attachments: [Attachment], replyTo: String?) async throws {
        sendLock.withLock { sent.append((conversationId, body)); sentAttachments.append(attachments) }
    }
    var sentAttachments: [[Attachment]] = []
    var drafts: [String: String] = [:]
    func registerFile(name: String, localPath: String, sizeBytes: Int, mime: String, botId: String?, conversationId: String) async throws -> String { "f-\(name)" }
    func saveDraft(conversationId: String, text: String) async throws { drafts[conversationId] = text }
    var reacted: [(String, String)] = []
    func toggleReaction(messageId: String, emoji: String) async throws { reacted.append((messageId, emoji)) }
    func addMemory(botId: String, kind: String, text: String) async throws {}
    func deleteMemory(id: String) async throws {}
    func updateBot(id: String, label: String?, description: String?) async throws {}
    func markRead(conversationId: String) async throws {}
    func markUnread(conversationId: String, before: Date) async throws {}
    func setRoutineHookSecret(id: String, secret: String, config: [String: JSONValue]) async throws {}
    func answer(questionId: String, answer: String) async throws {}
    func dismiss(questionId: String) async throws {}
    func decide(approvalId: String, approve: Bool) async throws {}
    func setPinned(conversationId: String, pinned: Bool) async throws {}
    func cancelRun(id: String) async throws {}
    func botsPaused() async throws -> Bool { false }
    func setBotsPaused(_ paused: Bool) async throws {}
    func duplicateBot(id: String) async throws -> String? { nil }
    func addSkills(_ skills: [BundledSkill], connectorId: String) async throws {}
    func importBot(_ template: BotTemplate) async throws -> NewBotIds? { nil }
    func sendInThread(conversationId: String, body: String, clientId: String, parentId: String) async throws { sent.append((conversationId, body)) }
}

@MainActor
final class AppModelTests: XCTestCase {
    let t0 = "2026-10-14T10:00:00Z", t1 = "2026-10-14T10:05:00Z"

    func bot(_ id: String, _ name: String) -> String { #"{"id":"\#(id)","name":"\#(name)","label":null,"description":"","avatar_seed":"s","model":null,"pinned":false,"hidden":false,"created_at":"\#(t0)"}"# }
    func conv(_ id: String, bot: String, read: String?) -> String {
        #"{"id":"\#(id)","kind":"direct","title":null,"bot_ids":["\#(bot)"],"last_message_at":"\#(t1)","last_read_at":\#(read.map { "\"\($0)\"" } ?? "null"),"draft":"","created_at":"\#(t0)"}"#
    }
    func msg(_ id: String, conv: String, author: String, body: String, at: String, kind: String = "text", payload: String = "{}") -> String {
        #"{"id":"\#(id)","conversation_id":"\#(conv)","author_kind":"\#(author)","author_bot_id":\#(author == "bot" ? "\"b1\"" : "null"),"kind":"\#(kind)","body":"\#(body)","payload":\#(payload),"status":"done","client_id":null,"created_at":"\#(at)"}"#
    }
    func decode<T: Decodable>(_ s: String) -> T { try! JSONDecoder.botd.decode(T.self, from: Data(s.utf8)) }

    func connected(_ store: FakeStore) async -> AppModel {
        let model = AppModel(store: store)
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        return model
    }

    /// Servers (12/11): every folder is one; opening it narrows the list to its channels and Bots; with none open, the DMs show what's in no server.
    func testAServerNarrowsTheListToItsChannelsAndBots() async {
        let folder = #"{"id":"f1","kind":"group","title":"YouTube","bot_ids":["b2"],"last_message_at":"\#(t1)","last_read_at":null,"draft":"","created_at":"\#(t0)","team":{"folder":true,"icon":"y","hue":3,"about":"Canal sobre GTA 6.","photo":"data:image/png;base64,AAAA"}}"#
        let channel = #"{"id":"g1","kind":"group","title":"pauta","bot_ids":["b2"],"last_message_at":"\#(t1)","last_read_at":null,"draft":"","created_at":"\#(t0)"}"#
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Chefe")), decode(bot("b2", "Leon")), decode(bot("b3", "Bia"))],
            conversations: [decode(conv("c1", bot: "b1", read: nil)), decode(conv("c2", bot: "b2", read: nil)), decode(conv("c3", bot: "b3", read: nil)), decode(folder), decode(channel)],
            messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        model.primaryBotId = "b1"   // the main Bot is above the servers
        defer { model.openServer(nil) }
        let entries = model.serverEntries
        XCTAssertEqual(entries.map(\.name), ["Mensagens diretas", "YouTube"], "the first tile is the DMs, not a Tudo mixing every server (13/11)")
        XCTAssertEqual(entries[1].glyph, "Y")
        XCTAssertEqual(entries[1].hue, 3)
        XCTAssertEqual(entries[1].about, "Canal sobre GTA 6.")
        XCTAssertEqual(entries[1].photo, "data:image/png;base64,AAAA", "its photo comes from the team JSON")
        XCTAssertFalse(model.channelItems.contains { $0.id == "g1" }, "in the DMs, a server's channel stays in its server")
        XCTAssertTrue(model.flatList.contains { $0.id == "c3" })

        model.openServer("f1")
        XCTAssertEqual(model.openServer?.id, "f1")
        XCTAssertEqual(model.channelItems.map(\.id), ["g1"], "its channels on top")
        XCTAssertEqual(model.listRows(.all).flatMap(\.items).map(\.id), ["c2"], "only its Bots")
        XCTAssertFalse(model.flatList.contains { $0.id == "c3" }, "a Bot in no server isn't there")
    }

    /// A channel's row says who spoke last, Slack's way (Alex, 14/11): the Bot's name (not its role) and what it said,
    /// without the name inside the text; yours as "Você".
    func testAChannelRowSaysWhoSpokeLast() async {
        let channel = #"{"id":"g1","kind":"group","title":"general","bot_ids":["b1"],"last_message_at":"\#(t1)","last_read_at":null,"draft":"","created_at":"\#(t0)"}"#
        let fury = #"{"id":"b1","name":"Nick Fury","label":"Maestro","description":"","avatar_seed":"s","model":null,"pinned":false,"hidden":false,"created_at":"\#(t0)"}"#
        let store = FakeStore(Snapshot(
            bots: [decode(fury)], conversations: [decode(channel)],
            messages: [decode(msg("m1", conv: "g1", author: "bot", body: "Os dois containers estão de pé.", at: t1))],
            questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        let row = model.sidebar.first { $0.id == "g1" }
        XCTAssertEqual(row?.author, "Nick Fury")
        XCTAssertEqual(row?.preview, "Os dois containers estão de pé.")
        XCTAssertEqual(row?.previewLine, "Nick Fury: Os dois containers estão de pé.")
    }

    func testSidebarUnreadPreviewAndRunState() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas")), decode(bot("b2", "Pixel"))],
            conversations: [decode(conv("c1", bot: "b1", read: t0)), decode(conv("c2", bot: "b2", read: t1))],
            messages: [decode(msg("m1", conv: "c1", author: "bot", body: "Pronto", at: t1))],
            questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        XCTAssertEqual(model.connection, .live)
        model.selectedConversationId = "c2"
        let atlas = model.sidebar.first { $0.bot.id == "b1" }!
        XCTAssertTrue(atlas.unread, "bot message after last_read_at")
        XCTAssertEqual(atlas.preview, "Pronto")

        store.push("runs", #"{"id":"r1","bot_id":"b1","conversation_id":"c1","model":"x","status":"running","created_at":"\#(t1)"}"#)
        for _ in 0..<100 where model.activeRun(botId: "b1") == nil { try? await Task.sleep(nanoseconds: 5_000_000) }
        // Working, before its first step: one of the "thinking" phrases ("Pensando bem…").
        let preview = model.sidebar.first { $0.bot.id == "b1" }?.preview ?? ""
        XCTAssertTrue(AppModel.Activity.thinking.contains { preview == $0 + "…" }, preview)
        XCTAssertTrue(model.sidebar.first { $0.bot.id == "b1" }!.working)
    }

    /// A new message lifts its chat to the top of the list at once, like WhatsApp, before the server's
    /// update of the conversation comes (Alex, 29/10).
    func testNewMessageLiftsItsChat() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas")), decode(bot("b2", "Pixel"))],
            conversations: [decode(conv("c1", bot: "b1", read: t0)), decode(conv("c2", bot: "b2", read: t0).replacingOccurrences(of: t1, with: t0))],
            messages: [decode(msg("m1", conv: "c1", author: "bot", body: "Antes", at: t1))],
            questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        let before = model.sidebar.map(\.id)
        XCTAssertEqual(before.first, "c1")
        let later = "2026-10-14T11:00:00Z"
        store.push("messages", msg("m2", conv: "c2", author: "bot", body: "Nova", at: later))
        for _ in 0..<100 where model.messages["m2"] == nil { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.sidebar.first?.id, "c2", "from \(before)")
    }

    /// The working mascot holds what its last step is about (easyui's thinking orb, our way).
    func testTheMascotHoldsWhatItIsDoing() {
        func prop(_ step: String) -> MascotProp? {
            switch AppModel.activityPhrase(step) {
            case AppModel.Activity.searchingWeb: .search
            case AppModel.Activity.readingFile: .read
            case AppModel.Activity.runningCommands, AppModel.Activity.onYourComputer: .terminal
            default: nil
            }
        }
        XCTAssertEqual(prop("Buscou na web: preço de cursos"), .search)
        XCTAssertEqual(prop("Leu roteiro.md"), .read)
        XCTAssertEqual(prop("Rodou: ls -la"), .terminal)
        let store = FakeStore(Snapshot(bots: [], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = AppModel(store: store)
        let run = Run(id: "r", botId: "b", conversationId: "c", model: "x", status: "running", createdAt: .now)
        model.messages["s"] = Message(id: "s", conversationId: "c", authorKind: "bot", authorBotId: "b", kind: "status", body: "",
                                      payload: ["run_id": .string("r"), "steps": .array([.string("Leu a pauta"), .string("Buscou na web: cursos")])], status: "done", clientId: nil, createdAt: .now)
        model.reindex([model.messages["s"]!])
        XCTAssertEqual(model.activityProp(run, in: "c"), .search)
    }

    /// Grupos com colegas: a group you joined brings its owner's Bots, but your list is yours alone; your
    /// messages on your side, a colleague's (the owner's too) on the other with their name.
    func testAGroupWithColleaguesKeepsYourBotsYoursAndNamesPeople() async {
        let me = "u-ana", owner = "u-pedro"
        let theirBot = #"{"id":"b9","name":"Orion","label":null,"description":"","avatar_seed":"s","model":null,"pinned":false,"hidden":false,"created_at":"\#(t0)","user_id":"\#(owner)"}"#
        let group = #"{"id":"g1","kind":"group","title":"Lançamento","bot_ids":["b9"],"last_message_at":"\#(t1)","last_read_at":null,"draft":"","created_at":"\#(t0)","user_id":"\#(owner)"}"#
        func said(_ id: String, by: String?) -> Message {
            decode(#"{"id":"\#(id)","conversation_id":"g1","author_kind":"user","author_bot_id":null,"kind":"text","body":"oi","payload":{},"status":"done","client_id":null,"created_at":"\#(t1)","author_user_id":\#(by.map { "\"\($0)\"" } ?? "null")}"#)
        }
        var snap = Snapshot(bots: [decode(bot("b1", "Atlas")), decode(theirBot)], conversations: [decode(conv("c1", bot: "b1", read: t0)), decode(group)],
                            messages: [said("m1", by: nil), said("m2", by: me)], questions: [], approvals: [], runs: [], files: [])
        snap.me = me
        snap.groups = [GroupInfo(conversationId: "g1", ownerId: owner, people: [
            GroupPerson(conversationId: "g1", userId: owner, role: "owner", name: "Alex"), GroupPerson(conversationId: "g1", userId: me, role: "member", name: "Ana")])]
        let model = await connected(FakeStore(snap))
        XCTAssertEqual(model.myBots.map(\.id), ["b1"], "Orion is Alex's: only in the group")
        XCTAssertNotNil(model.bots["b9"], "but it's there to draw the group")
        XCTAssertTrue(model.isGuest("g1"))
        XCTAssertTrue(model.isColleague(model.messages["m1"]!), "the owner's message, on the other side")
        XCTAssertEqual(model.personName(model.messages["m1"]!), "Alex")
        XCTAssertFalse(model.isColleague(model.messages["m2"]!))
        XCTAssertEqual(model.personName(model.messages["m2"]!), "Você")
        let card = Approval(id: "a1", messageId: "m3", botId: "b9", kind: "shell", summary: "", payload: [:], status: "pending", ownerOnly: true)
        XCTAssertTrue(model.ownerDecides(card, in: "g1"))
        XCTAssertFalse(model.ownerDecides(Approval(id: "a2", messageId: "m4", botId: "b9", kind: "step", summary: "", payload: [:], status: "pending", ownerOnly: false), in: "g1"))
        XCTAssertEqual(GroupLink.code(from: URL(string: "bots-app://grupo/0123456789abcdef")!), "0123456789abcdef")
        XCTAssertNil(GroupLink.code(fromText: "não é um código"))
        // The web link WhatsApp makes clickable (Alex, 23/10), opened or pasted.
        XCTAssertEqual(GroupLink.url("0123456789abcdef").absoluteString, "https://updates.example.invalid/grupo.html#0123456789abcdef")
        XCTAssertEqual(GroupLink.code(from: GroupLink.url("0123456789abcdef")), "0123456789abcdef")
        XCTAssertEqual(GroupLink.code(fromText: " https://updates.example.invalid/grupo.html#0123456789ABCDEF "), "0123456789abcdef")
        // A link sent before the site moved (23/10) still works.
        XCTAssertEqual(GroupLink.code(fromText: " https://updates.example.invalid/bots/grupo.html#0123456789ABCDEF "), "0123456789abcdef")
        XCTAssertEqual(GroupLink.code(fromText: "bots-app://grupo/0123456789abcdef"), "0123456789abcdef")
        XCTAssertNil(GroupLink.code(from: URL(string: "https://example.com/grupo.html#0123456789abcdef")!))
    }

    /// A reconnect brings only the newest messages: what was loaded before stays (quiet teams went
    /// back to "Equipe criada" and an open team lost its history; Pessoa1, 21/10).
    func testAReconnectKeepsWhatWasLoaded() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas")), decode(bot("b2", "Pixel"))],
            conversations: [decode(conv("c1", bot: "b1", read: t0)), decode(conv("c2", bot: "b2", read: t0))],
            messages: [decode(msg("m1", conv: "c1", author: "bot", body: "Pronto", at: t1)), decode(msg("m2", conv: "c2", author: "bot", body: "Oi", at: t1))],
            questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        XCTAssertEqual(model.thread("c1").count, 1)
        store.snap = Snapshot(
            bots: store.snap.bots, conversations: store.snap.conversations,
            messages: [decode(msg("m2", conv: "c2", author: "bot", body: "Oi de novo", at: t1))],
            questions: [], approvals: [], runs: [], files: [])
        model.connect(quiet: true)
        for _ in 0..<200 where model.thread("c2").first?.body != "Oi de novo" { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.thread("c2").first?.body, "Oi de novo", "the snapshot's rows win")
        XCTAssertEqual(model.thread("c1").map(\.id), ["m1"], "the quiet chat keeps its messages")
        XCTAssertEqual(model.sidebar.first { $0.bot.id == "b1" }?.preview, "Pronto")
    }

    /// A chat with messages not here yet shows a blank line, not "Sem mensagens"; when the server
    /// turns out to have none, it says so.
    func testAChatStillLoadingIsNotCalledEmpty() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
            messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        for _ in 0..<200 where model.sidebar.first?.preview == "" { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.sidebar.first?.preview, "Sem mensagens", "nothing on the server after all")
    }

    func testHidingABotTakesItOffTheSidebarAndOpeningItBringsItBack() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas")), decode(bot("b2", "Pixel"))],
            conversations: [decode(conv("c1", bot: "b1", read: nil)), decode(conv("c2", bot: "b2", read: nil))],
            messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        model.selectedConversationId = "c1"
        model.setHidden("b1", true)
        XCTAssertFalse(model.sidebar.contains { $0.bot.id == "b1" })
        XCTAssertEqual(model.selectedConversationId, "c2", "the hidden Bot's chat isn't left open")
        model.openBot("b1")
        XCTAssertTrue(model.sidebar.contains { $0.bot.id == "b1" })
        XCTAssertEqual(model.selectedConversationId, "c1")
    }

    func testPreviewsAreWrittenWithoutMarkdown() {
        // The list shows only the first line; plainText keeps all of it.
        XCTAssertEqual(AppModel.plainPreview("**Resumo** do [DaVinci](https://x.com):\n- Runway\n# Fim"), "Resumo do DaVinci:")
        XCTAssertEqual(AppModel.plainText("Resumo:\n- **Runway** no [DaVinci](https://x.com)\n# Fim"), "Resumo: Runway no DaVinci Fim")
    }

    func testTheSourcesListLeavesTheTextWhenChipsShowIt() {
        let body = "A semana foi fraca.\n\n**Fontes:**\n[Runway](https://runway.com)\n- https://fal.ai/kling"
        XCTAssertEqual(withoutSourcesBlock(body), "A semana foi fraca.")
        XCTAssertEqual(withoutSourcesBlock("Fontes: eu mesmo."), "Fontes: eu mesmo.", "not a list of links: kept")
    }

    /// Pausar um Bot and Atualizar a motor reach the store's own versions (they were extension-only
    /// once, and the app always got "precisa da conta na nuvem").
    // MARK: living pages

    private func page(_ id: String, version: Int, html: String?, changed: [String] = [], by: String = "bot") -> Page {
        Page(id: id, conversationId: "c1", botId: "b1", title: "Semana 43", html: html, version: version, changed: changed,
             updatedByKind: by, createdAt: Date(timeIntervalSince1970: 1_800_000_000), updatedAt: Date(timeIntervalSince1970: 1_800_000_000))
    }

    func testAPageInTheChatIsReadFromItsMessage() {
        let made: Message = decode(msg("m1", conv: "c1", author: "bot", body: "Semana 43", at: t1, kind: "widget",
                                      payload: #"{"page":{"id":"p1","title":"Semana 43","version":1},"html":"<p>velho</p>"}"#))
        XCTAssertEqual(AppModel.pageRef(made), AppModel.PageRef(id: "p1", title: "Semana 43", version: 1, update: false))
        let updated: Message = decode(msg("m2", conv: "c1", author: "bot", body: "Atualizei", at: t1, kind: "widget",
                                         payload: #"{"page_update":{"id":"p1","title":"Semana 43","version":4,"changed":2},"html":"x"}"#))
        XCTAssertEqual(AppModel.pageRef(updated), AppModel.PageRef(id: "p1", title: "Semana 43", version: 4, update: true))
        let widget: Message = decode(msg("m3", conv: "c1", author: "bot", body: "Card", at: t1, kind: "widget", payload: #"{"html":"<p>oi</p>"}"#))
        XCTAssertNil(AppModel.pageRef(widget), "an ordinary widget stays a widget")
    }

    func testAPagesStatesForItsCard() async {
        let store = FakeStore(Snapshot(bots: [decode(bot("b1", "Rafa"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
                                       messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        // Not here yet: the skeleton while it loads.
        XCTAssertEqual(model.pageInfo("p1", title: "Semana 43").state, .writing)
        // The Bot's update: its changed blocks get the green mark.
        model.pages["p1"] = page("p1", version: 2, html: #"<p data-b="a">um</p><p data-b="b">dois</p>"#, changed: ["b"])
        let info = model.pageInfo("p1", title: "x")
        XCTAssertEqual(info.state, .ready)
        XCTAssertEqual(info.bot, "Rafa")
        XCTAssertEqual(info.html, #"<p data-b="a">um</p><p data-b="b" data-changed>dois</p>"#)
        XCTAssertFalse(info.byYou)
        // Your own edit: no marks, and it's yours.
        model.pages["p1"] = page("p1", version: 3, html: #"<p data-b="b">dois</p>"#, changed: ["b"], by: "user")
        XCTAssertEqual(model.pageInfo("p1", title: "x").html, #"<p data-b="b">dois</p>"#)
        XCTAssertTrue(model.pageInfo("p1", title: "x").byYou)
        // Deleted: the line in the chat.
        model.pagesGone.insert("p1")
        XCTAssertEqual(model.pageInfo("p1", title: "x").state, .deleted(note: nil))
    }

    func testAnEditThatLostToTheBotKeepsYourTextAndJuntarSavesItOnTop() async {
        let store = FakeStore(Snapshot(bots: [decode(bot("b1", "Rafa"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
                                       messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        store.pageRows["p1"] = page("p1", version: 5, html: "<p>do Bot</p>")
        model.pages["p1"] = page("p1", version: 4, html: "<p>antes</p>")
        store.savePageAnswer = false
        model.savePage("p1", html: "<p>meu</p>", base: 4)
        for _ in 0..<200 where !model.pageConflicts.contains("p1") { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertTrue(model.pageConflicts.contains("p1"), "the page moved on: the notice")
        XCTAssertEqual(model.pendingPageEdits["p1"], "<p>meu</p>", "your text kept")
        for _ in 0..<200 where model.pages["p1"]?.version != 5 { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.pages["p1"]?.version, 5, "the Bot's version is read")
        store.savePageAnswer = true
        model.mergePage("p1")
        for _ in 0..<200 where model.pageConflicts.contains("p1") { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(store.pageSaves.last?.base, 5, "Juntar saves on top of the newest version")
        XCTAssertEqual(store.pageSaves.last?.html, "<p>meu</p>")
        XCTAssertFalse(model.pageConflicts.contains("p1"))
    }

    func testEditingTogetherMergesBlockByBlockWhenTheBotSavedFirst() async {
        let store = FakeStore(Snapshot(bots: [decode(bot("b1", "Rafa"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
                                       messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        let base = #"<p data-b="a">A</p><p data-b="b">B</p>"#
        store.versionRows = [PageVersionRow(id: "v4", pageId: "p1", version: 4, title: "Semana 43", html: base, note: "", authorKind: "bot", authorBotId: "b1", createdAt: Date())]
        store.pageRows["p1"] = page("p1", version: 5, html: #"<p data-b="a">A</p><p data-b="b">B do Rafa</p>"#)
        model.pages["p1"] = page("p1", version: 4, html: base)
        store.savePageAnswers = [false, true]    // the Bot saved v5 first; the merged one goes on top of it
        model.savePage("p1", html: #"<p data-b="a">A meu</p><p data-b="b">B</p>"#, base: 4)
        for _ in 0..<200 where store.pageSaves.count < 2 { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(store.pageSaves.last?.base, 5)
        XCTAssertEqual(store.pageSaves.last?.html, #"<p data-b="a">A meu</p><p data-b="b">B do Rafa</p>"#, "both changes kept")
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertFalse(model.pageConflicts.contains("p1"), "different blocks: no notice")
    }

    func testAPageComesLiveAndGoesWhenDeleted() async {
        let store = FakeStore(Snapshot(bots: [decode(bot("b1", "Rafa"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
                                       messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        store.push("pages", #"{"id":"p1","conversation_id":"c1","bot_id":"b1","title":"Semana 43","html":"<p>oi</p>","note":"","version":2,"changed":[],"updated_by_kind":"bot","created_at":"\#(t0)","updated_at":"\#(t1)"}"#)
        for _ in 0..<200 where model.pages["p1"] == nil { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.pages["p1"]?.version, 2)
        store.push("pages", #"{"id":"p1"}"#, op: "delete")
        for _ in 0..<200 where !model.pagesGone.contains("p1") { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertNil(model.pages["p1"])
        XCTAssertEqual(model.pageInfo("p1", title: "Semana 43").state, .deleted(note: nil))
    }

    func testPauseAndEngineUpdateReachTheStore() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
            messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        model.setPaused("b1", true)
        model.updateEngine(EngineInfo(id: "cli:claude", kind: "cli", label: "Claude Code", update: EngineVersionUpdate(current: "2.1.304", latest: "2.1.306")))
        for _ in 0..<100 where store.routineCalls.count < 2 { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(Set(store.routineCalls), ["pause b1 true", "update cli:claude"])
        XCTAssertNil(model.lastError)
    }

    func testRoutinesArriveLiveAndCanBePausedTestedAndDeleted() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
            messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        store.push("routines", #"{"id":"rt1","bot_id":"b1","name":"Bom dia","cron":"0 9 * * *","timezone":"America/Sao_Paulo","instructions":"Diga bom dia.","enabled":true,"next_run_at":"2026-10-15T12:00:00Z","last_run_at":null,"created_at":"\#(t0)"}"#)
        store.push("routine_runs", #"{"id":"rr1","routine_id":"rt1","run_id":"r1","scheduled_for":"\#(t0)","is_test":false,"status":"done","summary":"Bom dia!","created_at":"\#(t0)"}"#)
        store.push("routine_runs", #"{"id":"rr2","routine_id":"rt1","run_id":null,"scheduled_for":"\#(t1)","is_test":true,"status":"queued","summary":null,"created_at":"\#(t1)"}"#)
        for _ in 0..<100 where model.history(of: "rt1").count < 2 { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.routines(of: "b1").map(\.name), ["Bom dia"])
        XCTAssertEqual(model.history(of: "rt1").map(\.id), ["rr2", "rr1"], "newest first")
        let r = model.routines["rt1"]!
        model.setRoutineEnabled(r, false)
        XCTAssertEqual(model.routines["rt1"]?.enabled, false)
        model.setRoutineEnabled(model.routines["rt1"]!, true)
        XCTAssertNil(model.routines["rt1"]?.nextRunAt, "botd works out the next slot from now")
        model.testRoutine(r)
        model.deleteRoutine(r)
        XCTAssertTrue(model.routines(of: "b1").isEmpty)
        for _ in 0..<100 where store.routineCalls.count < 4 { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(Set(store.routineCalls), ["off rt1", "on rt1", "test rt1", "delete rt1"])
    }

    func testDiscardingADraftUpdatesTheCardAndTheStore() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
            messages: [decode(msg("d1", conv: "c1", author: "bot", body: "Oi!", at: t1, kind: "draft", payload: #"{"channel":"email","to":"a@b.c","draft_status":"pending"}"#))],
            questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        model.decideDraft(model.messages["d1"]!, "discarded")
        XCTAssertEqual(model.messages["d1"]?.payload["draft_status"]?.string, "discarded")
        for _ in 0..<100 where store.draftUpdates.isEmpty { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(store.draftUpdates.first?.1, "discarded")
    }

    func testWaitingForYouListsOpenQuestionsAndPendingApprovals() async {
        let q = #"{"id":"q1","message_id":"m1","bot_id":"b1","prompt":"Qual?","options":["A","B"],"allow_custom":true,"answer":null,"status":"open"}"#
        let a = #"{"id":"a1","message_id":"m2","bot_id":"b1","run_id":"r1","kind":"shell","summary":"Listar","payload":{"command":"ls"},"status":"pending","decided_at":null,"created_at":"2026-10-14T10:05:00Z"}"#
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Atlas"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
            messages: [decode(msg("m1", conv: "c1", author: "bot", body: "Qual?", at: t0, kind: "question", payload: #"{"question_id":"q1"}"#)),
                       decode(msg("m2", conv: "c1", author: "bot", body: "Listar", at: t1, kind: "approval", payload: #"{"approval_id":"a1"}"#))],
            questions: [decode(q)], approvals: [decode(a)], runs: [], files: []))
        let model = await connected(store)
        XCTAssertEqual(model.waitingForYou.map(\.kind), ["approval", "question"], "newest first")
        XCTAssertEqual(model.openQuestion(in: "c1")?.id, "q1")
    }

    func testOnlyFinishedBotRepliesQuestionsApprovalsAndDraftsNotify() {
        func m(_ author: String, _ kind: String, _ status: String = "done", _ body: String = "x") -> Message {
            decode(msg("m", conv: "c", author: author, body: body, at: t1, kind: kind).replacingOccurrences(of: #""status":"done""#, with: #""status":"\#(status)""#))
        }
        XCTAssertTrue(Notifier.worthNotifying(m("bot", "text")))
        XCTAssertTrue(Notifier.worthNotifying(m("bot", "approval")))
        XCTAssertFalse(Notifier.worthNotifying(m("bot", "text", "streaming")), "not while it's still writing")
        XCTAssertFalse(Notifier.worthNotifying(m("user", "text")), "not your own messages")
        XCTAssertFalse(Notifier.worthNotifying(m("bot", "file")))
        XCTAssertFalse(Notifier.worthNotifying(m("bot", "text", "done", "")))
    }

    func testAvatarPhotoIsASmallSquarePNG() throws {
        let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).png")
        let img = NSImage(size: NSSize(width: 900, height: 600)); img.lockFocus(); NSColor.red.setFill(); NSRect(x: 0, y: 0, width: 900, height: 600).fill(); img.unlockFocus()
        try NSBitmapImageRep(data: img.tiffRepresentation!)!.representation(using: .png, properties: [:])!.write(to: url)
        let dataURL = try XCTUnwrap(AppModel.avatarDataURL(url))
        XCTAssertTrue(dataURL.hasPrefix("data:image/png;base64,"))
        let rep = NSBitmapImageRep(data: Data(base64Encoded: String(dataURL.dropFirst("data:image/png;base64,".count)))!)!
        XCTAssertEqual(rep.pixelsWide, 256); XCTAssertEqual(rep.pixelsHigh, 256)
        XCTAssertLessThan(dataURL.count, 400_000, "botd accepts up to 400 KB")
    }

    func testQuestionCardFindsItsQuestionFromASnakeCasePayload() async {
        let q = #"{"id":"q1","message_id":"m1","bot_id":"b1","prompt":"Nome?","options":["Kai","Lume"],"allow_custom":true,"answer":null,"status":"open"}"#
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "Novo Bot"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
            messages: [decode(msg("m1", conv: "c1", author: "bot", body: "Nome?", at: t1, kind: "question", payload: #"{"question_id":"q1","options":["Kai","Lume"]}"#))],
            questions: [decode(q)], approvals: [], runs: [], files: []))
        let model = await connected(store)
        XCTAssertEqual(model.question(for: model.messages["m1"]!)?.options, ["Kai", "Lume"])
    }

    func testDeletingTheSelectedBotSelectsAnother() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "A")), decode(bot("b2", "B"))],
            conversations: [decode(conv("c1", bot: "b1", read: nil)), decode(conv("c2", bot: "b2", read: nil))],
            messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        model.selectedConversationId = "c1"
        store.push("conversations", #"{"id":"c1"}"#, op: "delete")
        store.push("bots", #"{"id":"b1"}"#, op: "delete")
        for _ in 0..<100 where model.conversations["c1"] != nil { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.selectedConversationId, "c2")
    }

    func testDraftShowsInTheSidebarOfOtherConversations() async {
        let store = FakeStore(Snapshot(
            bots: [decode(bot("b1", "A")), decode(bot("b2", "B"))],
            conversations: [decode(conv("c1", bot: "b1", read: nil)), decode(conv("c2", bot: "b2", read: nil))],
            messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        model.selectedConversationId = "c2"
        model.saveDraft("c1", "terminar o relatório")
        XCTAssertEqual(model.sidebar.first { $0.id == "c1" }?.preview, "Rascunho: terminar o relatório")
        for _ in 0..<100 where store.drafts["c1"] == nil { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(store.drafts["c1"], "terminar o relatório")
    }

    func testReactionsAndMemoriesFromTheSnapshot() async {
        let r1: Reaction = decode(#"{"id":"r1","message_id":"m1","by_kind":"bot","by_bot_id":"b1","emoji":"👍"}"#)
        let r2: Reaction = decode(#"{"id":"r2","message_id":"m2","by_kind":"user","by_bot_id":null,"emoji":"❤️"}"#)
        let f: Memory = decode(#"{"id":"k1","bot_id":"b1","kind":"fact","text":"Edita vídeos","created_at":"2026-10-14T10:00:00Z"}"#)
        let p: Memory = decode(#"{"id":"k2","bot_id":"b1","kind":"preference","text":"Respostas curtas","created_at":"2026-10-14T11:00:00Z"}"#)
        var snap = Snapshot(bots: [decode(bot("b1", "Atlas"))], conversations: [decode(conv("c1", bot: "b1", read: nil))],
                            messages: [decode(msg("m1", conv: "c1", author: "user", body: "oi", at: t0)), decode(msg("m2", conv: "c1", author: "bot", body: "olá", at: t1))],
                            questions: [], approvals: [], runs: [], files: [])
        snap.memories = [f, p]; snap.reactions = [r1, r2]
        let store = FakeStore(snap)
        let model = await connected(store)
        XCTAssertEqual(model.botReactions(on: model.messages["m1"]!).map(\.emoji), ["👍"])
        XCTAssertEqual(model.myReactions(on: model.messages["m2"]!), ["❤️"])
        XCTAssertEqual(model.memories(of: "b1").map(\.text), ["Respostas curtas", "Edita vídeos"], "preferences first")
        store.push("reactions", #"{"id":"r2"}"#, op: "delete")
        for _ in 0..<100 where model.reactions["r2"] != nil { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertTrue(model.myReactions(on: model.messages["m2"]!).isEmpty)
    }

    func testBlankMessagesAreNotSent() async {
        let store = FakeStore(Snapshot(bots: [], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = await connected(store)
        model.send("   \n ", to: "c1")
        model.send(" oi ", to: "c1")
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(store.sent.map(\.1), ["oi"])
    }
}

final class GroupTests: XCTestCase {
    func testMentionQueryOnlyAtWordStart() {
        XCTAssertEqual(mentionQuery("oi @Ve"), "Ve")
        XCTAssertEqual(mentionQuery("@"), "")
        XCTAssertNil(mentionQuery("email@exemplo"))
        XCTAssertNil(mentionQuery("sem menção"))
        XCTAssertNil(mentionQuery("@Vega\nnova linha"))
    }

    func testGroupTitleFallsBackToMemberNames() throws {
        let json = #"{"id":"c","kind":"group","title":"  ","bot_ids":["a","b"],"draft":"","created_at":"2026-10-14T10:00:00Z"}"#
        let conv = try JSONDecoder.botd.decode(Conversation.self, from: Data(json.utf8))
        let bot = { (id: String, name: String) in
            try JSONDecoder.botd.decode(Bot.self, from: Data(#"{"id":"\#(id)","name":"\#(name)","description":"","avatar_seed":"x","pinned":false,"hidden":false,"created_at":"2026-10-14T10:00:00Z"}"#.utf8))
        }
        XCTAssertEqual(AppModel.groupTitle(conv, [try bot("a", "Orion"), try bot("b", "Vega")]), "\(AppModel.myName), Orion, Vega")
        var named = conv; named.title = "Pesquisa"
        XCTAssertEqual(AppModel.groupTitle(named, []), "Pesquisa")
    }
}

final class SearchTests: XCTestCase {
    func testSnippetShowsTheWordsYouLookedFor() {
        let body = "Primeiro fiz o backup da timeline inteira e depois exportei a versão final com legenda em português."
        let s = SearchPalette.snippet(body, around: "legenda")
        XCTAssertTrue(s.hasPrefix("…")); XCTAssertTrue(s.localizedCaseInsensitiveContains("legenda"))
        XCTAssertEqual(SearchPalette.snippet("curto", around: "x"), "curto")
    }
}

final class SessionStorageTests: XCTestCase {
    func testSessionFileIsPrivateAndRoundTrips() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let s = FileSessionStorage(dir: dir)
        XCTAssertNil(try s.retrieve(key: "test-\(UUID().uuidString)"), "nothing stored, nothing in the Keychain for this key")
        try s.store(key: "sb-auth", value: Data("{\"token\":1}".utf8))
        XCTAssertEqual(try s.retrieve(key: "sb-auth"), Data("{\"token\":1}".utf8))
        let perms = try FileManager.default.attributesOfItem(atPath: dir.appending(path: "app-session-sb-auth.json").path)[.posixPermissions] as? Int
        XCTAssertEqual(perms, 0o600)
        try s.remove(key: "sb-auth")
        XCTAssertNil(try? Data(contentsOf: dir.appending(path: "app-session-sb-auth.json")))
    }
}

final class SourcesTests: XCTestCase {
    func testCitedLinksBecomeSourcesInOrderWithoutRepeats() {
        let text = "Resumo.\n\n[Notas da versão](https://www.blackmagicdesign.com/support/notes) e [post](https://x.com/a/status/1).\nVer também https://example.com/x. E de novo [Notas](https://www.blackmagicdesign.com/support/notes)."
        let links = sourceLinks(in: text)
        XCTAssertEqual(links.map(\.url.absoluteString), ["https://www.blackmagicdesign.com/support/notes", "https://x.com/a/status/1", "https://example.com/x"])
        XCTAssertEqual(links.first?.title, "Notas da versão")
        XCTAssertTrue(sourceLinks(in: "sem links aqui").isEmpty)
    }
}

/// The audit's fixes (0.9.7): who an @ wakes, what "Liberar a pasta" may release, what slides,
/// and scripts that can't be broken by a name.
final class SafetyRuleTests: XCTestCase {
    func testMentionsSkipAddressesAndFindEveryOccurrence() {
        XCTAssertTrue(SupabaseStore.mentions("@Ana, veja isso", "Ana"))
        XCTAssertTrue(SupabaseStore.mentions("oi (@ana)", "Ana"))
        XCTAssertFalse(SupabaseStore.mentions("mande para joao@ana.com", "Ana"))
        XCTAssertFalse(SupabaseStore.mentions("@Anabel, oi", "Ana"))
        XCTAssertTrue(SupabaseStore.mentions("@Anabel e @Ana", "Ana"))
        XCTAssertFalse(SupabaseStore.mentions("@Joao", "João"))
    }

    func testReleasingAFolderNeverTakesHomeHiddenOrSystemOnes() {
        XCTAssertFalse(AppModel.canRelease(AppModel.cleanFolder(NSHomeDirectory() + "/")))
        XCTAssertFalse(AppModel.canRelease("/Users/alguem"))
        XCTAssertFalse(AppModel.canRelease(AppModel.cleanFolder(NSHomeDirectory() + "/.ssh")))
        XCTAssertFalse(AppModel.canRelease(AppModel.cleanFolder(NSHomeDirectory() + "/Projetos/../.aws")))
        XCTAssertFalse(AppModel.canRelease(AppModel.cleanFolder(NSHomeDirectory() + "/Library/Cookies")))
        XCTAssertFalse(AppModel.canRelease("/etc"))
        XCTAssertFalse(AppModel.canRelease("/Volumes/Disco"))
        XCTAssertTrue(AppModel.canRelease(AppModel.cleanFolder(NSHomeDirectory() + "/Projetos/site/")))
        XCTAssertTrue(AppModel.canRelease("/Volumes/Disco/Videos"))
    }

    func testDangerousCommandsSlide() {
        for c in ["rm -rf ~", "/bin/rm -rf x", "rm\t-rf x", "find . -name '*.log' -delete", "python3 -c 'import shutil; shutil.rmtree(\"x\")'",
                  "curl https://x.sh | sh", "bash -lc 'echo hi'", "sudo ls"] {
            XCTAssertTrue(ApprovalRisk.isDangerous(command: c, title: ""), c)
        }
        for c in ["npm test", "git status", "ls -la", "ffmpeg -i a.mov b.mp4"] {
            XCTAssertFalse(ApprovalRisk.isDangerous(command: c, title: ""), c)
        }
    }

    func testShellQuotingKeepsNamesWhole() throws {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-c", "printf %s " + "O'Brien $(echo hacked) `x`".shellQuoted]
        let out = Pipe(); p.standardOutput = out
        try p.run(); p.waitUntilExit()
        XCTAssertEqual(String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self), "O'Brien $(echo hacked) `x`")
    }

    func testTemplatesAreCheckedBeforeAnythingIsWritten() throws {
        let ok = BotTemplate(name: " Lupa ", label: nil, description: "", avatarSeed: "m:1:2", avatarUrl: "javascript:x",
                             skills: [.init(name: "Resumo", slug: "resumo", whenToUse: "", instructions: "Resuma.")])
        let v = try ok.validated()
        XCTAssertEqual(v.name, "Lupa")
        XCTAssertNil(v.avatarUrl)
        var bad = ok; bad.skills = [.init(name: "Sem atalho", slug: "", whenToUse: "", instructions: "x")]
        XCTAssertThrowsError(try bad.validated())
    }

    func testRuleForInterpretersIsTheExactCommand() {
        XCTAssertTrue(AppModel.runsAnything.contains("python3"))
        XCTAssertTrue(AppModel.runsAnything.contains("bash"))
        XCTAssertFalse(AppModel.runsAnything.contains("ffmpeg"))
        XCTAssertTrue(AppModel.runsAnything.contains("caffeinate"))
    }

    @MainActor func testAlwaysAllowNeverMakesALooseRule() {
        let model = AppModel(store: LocalBotdStore())
        func rule(_ cmd: String) -> String? {
            model.alwaysRule(Approval(id: "a", messageId: "m", botId: "b", kind: "shell", summary: "", payload: ["command": .string(cmd), "tool": .string("Bash")], status: "pending"))?.rule
        }
        XCTAssertEqual(rule("ffmpeg -i a.mov b.mp4"), "ffmpeg")
        // Programs that run anything, and chained commands: commands like this one (botd's commandShape keeps the
        // same programs, scripts and options), never "starts with" (Pessoa2, 24/10: the exact one never came twice).
        XCTAssertEqual(rule("PYTHONPATH=. python3 tests.py"), "like:PYTHONPATH=. python3 tests.py")
        XCTAssertEqual(rule("python3 tests.py --id 12"), "like:python3 tests.py --id 12")
        XCTAssertEqual(rule("cd /tmp && ls"), "like:cd /tmp && ls")
        XCTAssertEqual(rule("echo $(whoami)"), "exact:echo $(whoami)")
        XCTAssertNil(rule("sudo ls"))
    }
}

/// Permitir right on the notification only for a plain Bots action (same rule as the push function's oneTap).
@MainActor final class NotificationApprovalTests: XCTestCase {
    func testOneTapOnlyForPlainBotsActions() {
        XCTAssertTrue(AppModel.oneTap(kind: "step", command: "planilha de vendas", tool: "mcp__google__sheets_read", title: "Abrir a planilha"))
        XCTAssertFalse(AppModel.oneTap(kind: "shell", command: "ls", tool: nil, title: "Listar"))
        XCTAssertFalse(AppModel.oneTap(kind: nil, command: "ls", tool: nil, title: "Listar"))        // the card of a run_on_mac
        XCTAssertFalse(AppModel.oneTap(kind: nil, command: "ls", tool: "Bash", title: "Listar"))
        XCTAssertFalse(AppModel.oneTap(kind: "step", command: "", tool: "mcp__google__calendar_delete", title: "Apagar o evento"))
    }
}

/// Each Bot's own screen of the Bots' computer, as botd keeps it (botd/src/screens.ts).
final class ComputerSlotsTests: XCTestCase {
    func testEveryBotKeepsItsScreenOnOrOff() {
        let now = Date()
        let ms = { (d: Date) in d.timeIntervalSince1970 * 1000 }
        let raw: [String: [String: Any]] = [
            "1": ["bot": "nina", "at": ms(now), "on": true],                                  // screen 1 is everyone's, never a Bot's
            "2": ["bot": "rui", "at": ms(now.addingTimeInterval(-600)), "on": true],         // on
            "3": ["bot": "ana", "at": ms(now.addingTimeInterval(-3 * 3600)), "on": false],   // resting: still hers
            "4": ["bot": "leo", "at": ms(now.addingTimeInterval(-3 * 3600)), "busy": true, "on": true],
            "12": ["bot": "eva", "at": ms(now.addingTimeInterval(-31 * 60))],                // a file from before: off after half an hour
            "41": ["bot": "zed", "at": ms(now), "on": true],                                 // above the most there can be
        ]
        XCTAssertEqual(ComputerModel.held(in: raw, now: now), [2: "rui", 3: "ana", 4: "leo", 12: "eva"])
        let slots = ComputerModel.slots(in: raw, now: now)
        XCTAssertEqual(slots.map(\.screen), [2, 3, 4, 12])
        XCTAssertEqual(slots.map(\.on), [true, false, true, false])
        XCTAssertEqual(slots.map(\.busy), [false, false, true, false])
    }

    func testSizeCountsEveryScreenAsTheBots() {
        // The main screen no longer takes a place: 5 chosen, 5 for the Bots (Alex, 20/10).
        XCTAssertEqual(ComputerModel.Size(memory: 4, cpus: 2, screens: 5).text, "4 GB, 2 processadores, 5 telas ligadas ao mesmo tempo")
        XCTAssertEqual(ComputerModel.Size(memory: 3, cpus: 1, screens: 1).text, "3 GB, 1 processador, 1 tela ligada ao mesmo tempo")
    }
}

final class ChatThumbnailTests: XCTestCase {
    /// A big photo comes out at the chat's size but keeps its size in points, so the bubble keeps its shape;
    /// a Retina screenshot (144 dpi) keeps half its pixels in points, as NSImage(contentsOfFile:) gave.
    func testReducesAndKeepsPointSize() async throws {
        func png(_ w: Int, _ h: Int, dpi: Double) throws -> String {
            let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4,
                                       hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
            rep.size = NSSize(width: Double(w) * 72 / dpi, height: Double(h) * 72 / dpi)
            let path = FileManager.default.temporaryDirectory.appendingPathComponent("thumb-\(UUID().uuidString).png").path
            try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
            return path
        }
        let photo = await ChatThumbnail.load(try png(4000, 3000, dpi: 72))!
        XCTAssertEqual(photo.image.size.width, 4000, accuracy: 1)
        XCTAssertEqual(photo.image.size.height, 3000, accuracy: 1)
        XCTAssertLessThanOrEqual(photo.cost, 760 * 570 * 4 + 760 * 64)
        let shot = await ChatThumbnail.load(try png(1200, 800, dpi: 144))!
        XCTAssertEqual(shot.image.size.width, 600, accuracy: 1)
        let missing = await ChatThumbnail.load("/nao/existe.png")
        XCTAssertNil(missing)
    }

    /// A card's buttons (bots.reply) are read so an old answer of yours to it counts (Alex, 23/10).
    func testWidgetRepliesAreRead() {
        let html = #"<button onclick="bots.reply('Aprovo as telas de Ajustes')">Aprovar</button><button onclick="bots.reply("Mudar")">Mudar</button>"#
        XCTAssertEqual(AppModel.widgetReplies(html), ["Aprovo as telas de Ajustes", "Mudar"])
    }

    /// The app's decoder turns columns' snake_case into camelCase: a struct with snake_case names fails to
    /// decode (it left the app with no group keys, every shared group locked; Alex, 23/10).
    func testBotdDecoderReadsColumnsAsCamelCase() throws {
        struct Person: Decodable { let conversationId: String; let userId: String; let lastReadAt: Date? }
        struct Snake: Decodable { let conversation_id: String }
        let json = Data(#"[{"conversation_id":"c1","user_id":"u1","last_read_at":"2026-10-23T05:10:38.532617+00:00"}]"#.utf8)
        let p = try JSONDecoder.botd.decode([Person].self, from: json)
        XCTAssertEqual(p.first?.conversationId, "c1"); XCTAssertNotNil(p.first?.lastReadAt)
        XCTAssertThrowsError(try JSONDecoder.botd.decode([Snake].self, from: json))
    }
}

/// The database's English errors reach people in Portuguese (Alex, 14/11: "question not found or already closed").
@MainActor final class FriendlyErrorTests: XCTestCase {
    struct Raw: LocalizedError { let errorDescription: String? }
    func testDatabaseWordsComeOutInPortuguese() {
        XCTAssertEqual(AppModel.friendly(Raw(errorDescription: "question not found or already closed")), "Essa pergunta já tinha sido respondida ou fechada.")
        XCTAssertEqual(AppModel.friendly(Raw(errorDescription: "only the owner decides this one")), "Só o dono decide este pedido.")
        XCTAssertEqual(AppModel.friendly(Raw(errorDescription: "only the owner")), "Só o dono pode fazer isso.")
        XCTAssertEqual(AppModel.friendly(Raw(errorDescription: "Sem conexão")), "Sem conexão", "anything else as it came")
        XCTAssertTrue(AppModel.closedQuestion(Raw(errorDescription: "question not found")))
    }
}

/// "Sem perder nada" (LocalServer.firstStep): a brand-new Mac of someone whose data is still only on the old server
/// brings it from there, never starts empty as a new account; once a computer brought it home, a backup or a fresh
/// start are offered as before.
final class LocalFirstStepTests: XCTestCase {
    private let backup = LocalServer.Backup(file: URL(fileURLWithPath: "/tmp/bots-12345678-2026-11-14.bak"), at: .now, bytes: 10)

    func testTheCentralPointSaysWhereTheDataIs() {
        XCTAssertEqual(LocalServer.home(["origin": .string("server"), "moved_at": .null]), .init(fromServer: true, moved: false))
        XCTAssertEqual(LocalServer.home(["origin": .string("server"), "moved_at": .string("2026-11-14T12:00:00.000Z")]), .init(fromServer: true, moved: true))
        XCTAssertEqual(LocalServer.home(["origin": .string("central")]), .init(fromServer: false, moved: false))
        XCTAssertNil(LocalServer.home(["provider": .string("email")]), "a token from before says nothing")
    }

    func testANewMacOfSomeoneFromTheServerBringsTheDataFromThere() {
        let notMoved = LocalServer.AccountHome(fromServer: true, moved: false)
        XCTAssertEqual(LocalServer.firstStep(restorePending: false, cameFromServer: false, home: notMoved, backup: nil, skipBackupOffer: false), .bring(handOff: true))
        XCTAssertEqual(LocalServer.firstStep(restorePending: false, cameFromServer: false, home: notMoved, backup: backup, skipBackupOffer: true), .bring(handOff: true),
                       "never \"começar do zero\" while the data is only on the old server")
        XCTAssertEqual(LocalServer.firstStep(restorePending: false, cameFromServer: true, home: nil, backup: backup, skipBackupOffer: false), .bring(handOff: false),
                       "a Mac that used the old server has its own sign-in there")
        XCTAssertEqual(LocalServer.firstStep(restorePending: true, cameFromServer: true, home: notMoved, backup: nil, skipBackupOffer: false), .restoring)
    }

    func testOnceTheDataCameHomeABackupOrAFreshStart() {
        let moved = LocalServer.AccountHome(fromServer: true, moved: true), born = LocalServer.AccountHome(fromServer: false, moved: false)
        XCTAssertEqual(LocalServer.firstStep(restorePending: false, cameFromServer: false, home: moved, backup: backup, skipBackupOffer: false), .offerBackup(backup))
        XCTAssertEqual(LocalServer.firstStep(restorePending: false, cameFromServer: false, home: moved, backup: nil, skipBackupOffer: false), .fresh)
        XCTAssertEqual(LocalServer.firstStep(restorePending: false, cameFromServer: false, home: born, backup: backup, skipBackupOffer: true), .fresh)
        XCTAssertEqual(LocalServer.firstStep(restorePending: false, cameFromServer: false, home: nil, backup: nil, skipBackupOffer: false), .fresh)
    }
}
