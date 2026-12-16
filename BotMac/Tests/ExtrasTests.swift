// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import BotKitUI

/// Pinning, stopping, exporting.
@MainActor
final class ExtrasTests: XCTestCase {
    let t0 = "2026-10-14T10:00:00Z", t1 = "2026-10-14T10:05:00Z", t2 = "2026-10-14T10:09:00Z"
    func decode<T: Decodable>(_ s: String) -> T { try! JSONDecoder.botd.decode(T.self, from: Data(s.utf8)) }
    func bot(_ id: String, _ name: String) -> Bot { decode(#"{"id":"\#(id)","name":"\#(name)","label":null,"description":"Acha preços","avatar_seed":"s","model":null,"pinned":false,"hidden":false,"created_at":"\#(t0)"}"#) }
    func conv(_ id: String, _ bot: String, last: String, pinned: Bool? = nil) -> Conversation {
        decode(#"{"id":"\#(id)","kind":"direct","title":null,"bot_ids":["\#(bot)"],"last_message_at":"\#(last)","last_read_at":null,"draft":"","created_at":"\#(t0)"\#(pinned.map { ",\"pinned\":\($0)" } ?? "")}"#)
    }

    func connected(_ snap: Snapshot) async -> AppModel {
        let model = AppModel(store: FakeStore(snap))
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        return model
    }

    /// A .bots imported again gives the new Bot "/x-2" (a /name is unique in the account): the app calls it "/x",
    /// as botd runs it, unless that Bot or the library has another "/x" (painel de ideias, 26/10).
    func testAnImportedBotsCopyIsCalledByItsOwnName() async {
        let model = await connected(Snapshot(bots: [bot("b1", "Atlas"), bot("b2", "Pixel")], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: []))
        func skill(_ id: String, _ slug: String, _ bot: String?) -> Skill {
            Skill(id: id, name: slug, slug: slug, whenToUse: "", instructions: "x", status: "active", botId: bot, createdAt: Date())
        }
        model.skills = ["a": skill("a", "relatorio", "b1"), "b": skill("b", "relatorio-2", "b2"), "c": skill("c", "resumo-3", "b2"), "d": skill("d", "resumo", "b2"),
                        "e": skill("e", "pauta-2", "b1"), "f": skill("f", "pauta", nil), "g": skill("g", "v2-final", "b2")]
        XCTAssertEqual(model.slug(model.skills["b"]!), "relatorio", "the other Bot's /relatorio doesn't count")
        XCTAssertEqual(model.slug(model.skills["c"]!), "resumo-3", "the same Bot has /resumo")
        XCTAssertEqual(model.slug(model.skills["e"]!), "pauta-2", "the library has /pauta, which would run first")
        XCTAssertEqual(model.slug(model.skills["a"]!), "relatorio")
        XCTAssertEqual(model.skillMatches("/rel", botIds: ["b2"]).map { model.slug($0) }, ["relatorio"])
    }

    /// "Sempre neste tópico" frees a script's folder for python3/node, or the program; never chained, sudo, rm or a home.
    func testWhatATopicFrees() {
        XCTAssertEqual(AppModel.topicRule(for: "python3 /Users/r/proj/scripts/cortar.py --ep 4"), "python3 /Users/r/proj/scripts/")
        XCTAssertEqual(AppModel.topicRule(for: "node /Users/r/proj/tools/render.mjs"), "node /Users/r/proj/tools/")
        XCTAssertEqual(AppModel.topicRule(for: "ffmpeg -i a.mp4 b.mp4"), "ffmpeg")
        XCTAssertNil(AppModel.topicRule(for: "python3 cortar.py"), "a relative script: no folder to say")
        XCTAssertNil(AppModel.topicRule(for: "python3 /Users/x.py"), "too close to the root")
        XCTAssertNil(AppModel.topicRule(for: "ffmpeg -i a && rm -rf ~"))
        XCTAssertNil(AppModel.topicRule(for: "sudo ffmpeg"))
        XCTAssertNil(AppModel.topicRule(for: "xargs ffmpeg"), "a program that runs anything else")
    }

    func testPinnedChatsComeFirstAndOldRowsWithoutTheColumnStillDecode() async {
        let model = await connected(Snapshot(bots: [bot("b1", "Atlas"), bot("b2", "Pixel")],
                                             conversations: [conv("c1", "b1", last: t2), conv("c2", "b2", last: t1)],
                                             messages: [], questions: [], approvals: [], runs: [], files: []))
        XCTAssertEqual(model.sidebar.map(\.id), ["c1", "c2"], "newest first")
        model.togglePin("c2")
        XCTAssertEqual(model.sidebar.map(\.id), ["c2", "c1"], "pinned on top")
        XCTAssertTrue(model.sidebar[0].pinned)
        model.togglePin("c2")
        XCTAssertEqual(model.sidebar.map(\.id), ["c1", "c2"])
    }

    func testStoppingMarksTheRunCancelled() async {
        let run: Run = decode(#"{"id":"r1","bot_id":"b1","conversation_id":"c1","model":"x","status":"running","created_at":"\#(t1)","started_at":"\#(t1)"}"#)
        let model = await connected(Snapshot(bots: [bot("b1", "Atlas")], conversations: [conv("c1", "b1", last: t1)],
                                             messages: [], questions: [], approvals: [], runs: [run], files: []))
        XCTAssertNotNil(model.activeRun(in: "c1"))
        model.stop(run)
        XCTAssertNil(model.activeRun(in: "c1"))
        XCTAssertNil(model.activeRun(botId: "b1"))
    }

    func testExportedMarkdownHasWhoSaidWhatAndChartsAsTables() async {
        let msgs: [Message] = [
            decode(#"{"id":"m1","conversation_id":"c1","author_kind":"user","author_bot_id":null,"kind":"text","body":"Quanto custa o AirPods?","payload":{},"status":"done","client_id":null,"created_at":"\#(t0)"}"#),
            decode(#"{"id":"m2","conversation_id":"c1","author_kind":"bot","author_bot_id":"b1","kind":"chart","body":"AirPods Pro 3","payload":{"chart":{"type":"bar","labels":["KaBuM","Amazon"],"series":[{"name":"R$","values":[1349.1,1499]}],"unit":"R$"}},"status":"done","client_id":null,"created_at":"\#(t1)"}"#),
            decode(#"{"id":"m3","conversation_id":"c1","author_kind":"bot","author_bot_id":"b1","kind":"status","body":"Parei: fiquei 12 minutos sem avançar.","payload":{},"status":"error","client_id":null,"created_at":"\#(t2)"}"#),
        ]
        let model = await connected(Snapshot(bots: [bot("b1", "Atlas")], conversations: [conv("c1", "b1", last: t2)],
                                             messages: msgs, questions: [], approvals: [], runs: [], files: []))
        let md = model.markdown(of: "c1")
        XCTAssertTrue(md.hasPrefix("# Atlas\n"))
        XCTAssertTrue(md.contains("Quanto custa o AirPods?"))
        XCTAssertTrue(md.contains("**Atlas**"))
        XCTAssertTrue(md.contains("| KaBuM | 1.349,10 |"), md)
        XCTAssertTrue(md.contains("| Amazon | 1.499 |"))
        XCTAssertTrue(md.contains("_Parei: fiquei 12 minutos sem avançar._"))
        XCTAssertEqual(AppModel.chart(msgs[1])?.series.first?.values, [1349.1, 1499])
    }

    func testExportAllWritesOneFilePerChatAndTheBots() async throws {
        let msg: Message = decode(#"{"id":"m1","conversation_id":"c1","author_kind":"user","author_bot_id":null,"kind":"text","body":"Oi","payload":{},"status":"done","client_id":null,"created_at":"\#(t0)"}"#)
        let model = await connected(Snapshot(bots: [bot("b1", "Atlas/Lupa")], conversations: [conv("c1", "b1", last: t0), conv("c2", "b1", last: t0)],
                                             messages: [msg], questions: [], approvals: [], runs: [], files: []))
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let root = try await model.exportAll(into: tmp)
        let chats = try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("Conversas").path)
        XCTAssertEqual(chats, ["Atlas-Lupa.md"], "empty chats are skipped; slashes can't end up in a file name")
        XCTAssertTrue(try String(contentsOf: root.appendingPathComponent("Bots.md"), encoding: .utf8).contains("Acha preços"))
    }


    /// Pessoa1, 22/10: a Bot's answer showed in its own chat under the name of the Bot that asked, the
    /// same words came out three times, and a thread of Bots that were gone made "Entre Bots - .md" with empty lines.
    func testExportPointsToTheThreadBetweenBotsWithTheRightNames() async throws {
        func pair(_ id: String, _ a: String, _ b: String) -> Conversation {
            decode(#"{"id":"\#(id)","kind":"pair","title":null,"bot_ids":["\#(a)","\#(b)"],"last_message_at":"\#(t1)","last_read_at":null,"draft":"","created_at":"\#(t0)"}"#)
        }
        let msgs: [Message] = [
            decode(#"{"id":"m1","conversation_id":"c1","author_kind":"bot","author_bot_id":"b1","kind":"handoff","body":"Corta o episódio 4","payload":{"direction":"out","to_bot_id":"b2","pair_conversation_id":"p1"},"status":"done","client_id":null,"created_at":"\#(t0)"}"#),
            decode(#"{"id":"m2","conversation_id":"p1","author_kind":"bot","author_bot_id":"b1","kind":"text","body":"Corta o episódio 4","payload":{},"status":"done","client_id":null,"created_at":"\#(t0)"}"#),
            decode(#"{"id":"m3","conversation_id":"p1","author_kind":"bot","author_bot_id":"b2","kind":"text","body":"Cortado, está em /cortes","payload":{},"status":"done","client_id":null,"created_at":"\#(t1)"}"#),
            // In Pixel's own chat: the thread's line, "authored" by the other Bot, with Pixel's own answer as its preview.
            decode(#"{"id":"m4","conversation_id":"c2","author_kind":"bot","author_bot_id":"b1","kind":"handoff","body":"Cortado, está em /cortes","payload":{"direction":"in","from_bot_id":"b1","pair_conversation_id":"p1","count":2,"last_author_bot_id":"b2"},"status":"done","client_id":null,"created_at":"\#(t1)"}"#),
            decode(#"{"id":"m5","conversation_id":"p9","author_kind":"bot","author_bot_id":"gone","kind":"text","body":"","payload":{},"status":"done","client_id":null,"created_at":"\#(t1)"}"#),
        ]
        let model = await connected(Snapshot(bots: [bot("b1", "Atlas"), bot("b2", "Pixel")],
                                             conversations: [conv("c1", "b1", last: t1), conv("c2", "b2", last: t1), pair("p1", "b1", "b2"), pair("p9", "gone", "gone2")],
                                             messages: msgs, questions: [], approvals: [], runs: [], files: []))
        let pixel = model.markdown(of: "c2")
        XCTAssertFalse(pixel.contains("**Atlas**"), "Pixel's answer isn't Atlas's")
        XCTAssertFalse(pixel.contains("Cortado, está em /cortes"), "said once, in the thread")
        XCTAssertTrue(pixel.contains("2 mensagens com Atlas (a conversa está em “Entre Bots - Atlas e Pixel”)"), pixel)
        XCTAssertTrue(model.markdown(of: "c1").contains("Mandou mensagem para Pixel"))
        XCTAssertTrue(model.markdown(of: "p1").contains("**Pixel**"))
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let chats = try FileManager.default.contentsOfDirectory(atPath: try await model.exportAll(into: tmp).appendingPathComponent("Conversas").path)
        XCTAssertFalse(chats.contains { $0.hasPrefix("Entre Bots - .") || $0.contains("não existem") }, "\(chats)")
        XCTAssertTrue(chats.contains("Entre Bots - Atlas e Pixel.md"), "\(chats)")
    }
}

/// The new store calls reach the real store (a protocol-extension-only method would be
/// statically dispatched to the empty default).
final class StoreDispatchTests: XCTestCase {
    final class Recorder: FakeStore, @unchecked Sendable {
        var calls: [String] = []
        override func setPinned(conversationId: String, pinned: Bool) async throws { calls.append("pin \(conversationId) \(pinned)") }
        override func cancelRun(id: String) async throws { calls.append("cancel \(id)") }
        override func setBotsPaused(_ paused: Bool) async throws { calls.append("paused \(paused)") }
    }
    func testCallsThroughTheProtocolReachTheStore() async throws {
        let r = Recorder(Snapshot(bots: [], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: []))
        let store: DataStore = r
        try await store.setPinned(conversationId: "c1", pinned: true)
        try await store.cancelRun(id: "r1")
        try await store.setBotsPaused(true)
        XCTAssertEqual(r.calls, ["pin c1 true", "cancel r1", "paused true"])
    }
}

@MainActor
final class TemplateTests: XCTestCase {
    func testABotBecomesAFileAndBack() async throws {
        let t0 = "2026-10-14T10:00:00Z"
        let bot: Bot = try JSONDecoder.botd.decode(Bot.self, from: Data(#"{"id":"b1","name":"Lupa","label":"Pesquisa","description":"Acha preços","avatar_seed":"m:3:2","model":"cli:claude","pinned":false,"hidden":false,"created_at":"\#(t0)"}"#.utf8))
        let skill: Skill = try JSONDecoder.botd.decode(Skill.self, from: Data(#"{"id":"s1","name":"Comparar preços","slug":"comparar-precos","when_to_use":"","instructions":"1. Abra as lojas.","status":"active","bot_id":"b1","created_at":"\#(t0)"}"#.utf8))
        let model = AppModel(store: FakeStore(Snapshot(bots: [bot], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: [], skills: [skill])))
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        let url = try XCTUnwrap(model.templateFile(of: "b1"))
        XCTAssertEqual(url.lastPathComponent, "Lupa.bots")
        let back = try BotTemplate.decode(Data(contentsOf: url))
        XCTAssertEqual(back.name, "Lupa"); XCTAssertEqual(back.label, "Pesquisa"); XCTAssertEqual(back.skills.map(\.slug), ["comparar-precos"])
        XCTAssertThrowsError(try BotTemplate.decode(Data(#"{"format":"other","version":1,"name":"x","description":"","avatarSeed":"s","skills":[]}"#.utf8)))
        XCTAssertEqual(back.model, "cli:claude", "its brain goes with it")
    }

    /// The brain goes in the .bots, without this Mac's accounts; an older file without one imports as automatic.
    func testTheBrainTravelsWithoutTheAccount() throws {
        XCTAssertEqual(BotTemplate.portableBrain("cli:claude#opus~conta2|cli:antigravity#gemini-3~x"), "cli:claude#opus|cli:antigravity#gemini-3")
        XCTAssertNil(BotTemplate.portableBrain(nil))
        XCTAssertNil(BotTemplate.portableBrain("cli claude"))
        let old = try BotTemplate.decode(Data(#"{"format":"bots-template","version":1,"name":"Lupa","description":"","avatarSeed":"s","skills":[]}"#.utf8))
        XCTAssertNil(old.model)
    }

    // MARK: calls

    func testCallChimeIsAValidWav() {
        let d = CallChime.wav([784, 1174.66])!
        XCTAssertEqual(String(decoding: d.prefix(4), as: UTF8.self), "RIFF")
        XCTAssertEqual(String(decoding: d[8..<12], as: UTF8.self), "WAVE")
        // Two notes of 0.16 s, gaps and the ring-out, 16-bit mono at 44.1 kHz.
        let samples = (d.count - 44) / 2
        XCTAssertEqual(samples, Int(44_100 * 0.16) * 2 + Int(44_100 * 0.02) * 2 + Int(44_100 * 0.25))
    }

    func testCallTranscriptReadsWithoutMarkdown() {
        XCTAssertEqual(CallChime.plain("Veja **isso** no [site](https://x.com) `agora`"), "Veja isso no site agora")
    }

    func testMarketplaceLinkAndPage() throws {
        XCTAssertEqual(MarketplaceImport.pageURL(from: " x.ai/bot/marketplace/bots/pg?ref=1 ")?.absoluteString, "https://x.ai/bot/marketplace/bots/pg")
        XCTAssertNil(MarketplaceImport.pageURL(from: "https://evil.com/bot/marketplace/bots/pg"))
        XCTAssertNil(MarketplaceImport.pageURL(from: "https://x.ai/bot/marketplace"))
        let memo = "Eu faço listas. Ação é ótima."
        let stream = #"1:["$","div",null,{"template":{"name":"Prospector","description":"Acha clientes.","categories":["From Team","Sales"],"instructions":"","memories":[{"name":"memory 1","description":"$4a"},{"name":"m2","description":"Job: listas {com chaves}."}],"skills":[{"name":"Getting started","description":"Use no começo.","content":"Use no começo."}],"routines":[{"name":"Weekly","summary":"Toda segunda."}],"integrations":[{"name":"slack","description":"Posta o resumo."}]}}]"# + "\n4a:T\(String(memo.utf8.count, radix: 16)),\(memo)5:[]"
        let encoded = String(data: try JSONEncoder().encode(stream), encoding: .utf8)!
        let html = "<html><script>self.__next_f.push([1,\(encoded)])</script></html>"
        let t = try MarketplaceImport.template(fromPage: html, slug: "pg")
        XCTAssertEqual(t.name, "Prospector")
        XCTAssertEqual(t.label, "Sales")
        XCTAssertEqual(t.memories, [memo, "Job: listas {com chaves}."])
        XCTAssertEqual(t.skills.first?.slug, "pg-getting-started")
        XCTAssertTrue(t.description.hasPrefix("Acha clientes."))
        XCTAssertTrue(t.description.contains("- Weekly: Toda segunda."))
        XCTAssertTrue(t.description.contains("- slack: Posta o resumo."))
        let long = Array(repeating: "Esta é uma frase de teste com algumas palavras.", count: 30).joined(separator: " ")
        let parts = MarketplaceImport.pieces(long)
        XCTAssertGreaterThan(parts.count, 2)
        XCTAssertTrue(parts.allSatisfy { $0.count <= 500 && $0.hasSuffix(".") })
        XCTAssertEqual(parts.joined(separator: " "), long)
    }

    func testBrainChoiceKeepsModelAndAccountApart() {
        let c = BrainChoice("cli:claude#opus~k3f9")
        XCTAssertEqual(c.engine, "cli:claude"); XCTAssertEqual(c.model, "opus"); XCTAssertEqual(c.account, "k3f9")
        XCTAssertEqual(c.raw, "cli:claude#opus~k3f9")
        var d = BrainChoice("cli:codex~ab12"); d.model = "gpt-5"
        XCTAssertEqual(d.raw, "cli:codex#gpt-5~ab12")
        d.account = nil
        XCTAssertEqual(d.raw, "cli:codex#gpt-5")
        XCTAssertNil(BrainChoice(nil).raw)
        let r = BrainChoice("cli:claude#opus~k3f9|cli:antigravity#gemini-3.8-flash-high")
        XCTAssertEqual(r.engine, "cli:claude"); XCTAssertEqual(r.account, "k3f9"); XCTAssertEqual(r.reserve, "cli:antigravity#gemini-3.8-flash-high")
        XCTAssertEqual(r.raw, "cli:claude#opus~k3f9|cli:antigravity#gemini-3.8-flash-high")
    }

    func testSlashShortcutsComeFirstAndOnlyAtTheStart() {
        let model = AppModel(store: FakeStore(Snapshot(bots: [], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: [])))
        XCTAssertEqual(model.shortcutMatches("/").map(\.slug), ["ensinar", "rotina", "parar", "login", "compactar", "limpar"])
        XCTAssertEqual(model.shortcutMatches("/pa").map(\.slug), ["parar"])
        XCTAssertTrue(model.shortcutMatches("use a /pa").isEmpty, "mid-sentence \"/\" is for skills only")
        XCTAssertEqual(AppModel.shortcut(in: " /Parar "), "parar")
        XCTAssertNil(AppModel.shortcut(in: "/parar agora"))
        // /compactar and /limpar are offered, but go to the Bot as the message itself (botd acts on them).
        XCTAssertNil(AppModel.shortcut(in: "/compactar"))
    }

    func testMessageForEveryone() async {
        let model = AppModel(store: FakeStore(DemoData.snapshot()))
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertFalse(AppModel.forEveryone("o timer travou"))
        for yes in ["Pessoal, revisem o roteiro", "bom dia, time!", "obrigado, pessoal!", "todo mundo pronto?", "Bom dia"] { XCTAssertTrue(AppModel.forEveryone(yes), yes) }
        for no in ["revise todos os arquivos", "vcs viram o vídeo?", "o time de vendas pediu isso", "pode fazer para todas as cenas", "valeu"] { XCTAssertFalse(AppModel.forEveryone(no), no) }
    }

    func testReplyingToABotWakesThatBot() async {
        let model = AppModel(store: FakeStore(DemoData.snapshot()))
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        // A message in the team from a Bot that isn't the one who spoke last.
        guard let other = model.thread("team").last(where: { $0.authorKind == "bot" && $0.authorBotId != nil && $0.authorBotId != "nara" }),
              let id = other.authorBotId else { return XCTFail("the demo team has messages from other Bots") }
        XCTAssertEqual(model.replyRecipients("team", "e isso aqui?", replyTo: other.id), [id], "the Bot you replied to answers, not whoever spoke last")
        let tom = model.bots["tom"]!
        XCTAssertEqual(model.replyRecipients("team", "@\(tom.name) ajuda aqui", replyTo: other.id), ["tom"], "naming another hands it over")
        XCTAssertEqual(model.replyRecipients("team", "pode cuidar disso \(tom.name)?", replyTo: other.id), ["tom"], "a name without @ counts in a reply")
        XCTAssertEqual(model.calledRecipients("team", "pode \(tom.name)?"), ["tom"], "called at the end")
        XCTAssertEqual(model.calledRecipients("team", "\(tom.name), olha isso"), ["tom"], "called at the start")
        XCTAssertNil(model.calledRecipients("team", "o \(tom.name.lowercased()) disse que sim"), "a word, not a call")
        XCTAssertNil(model.calledRecipients("team", "@\(tom.name) olha"), "an @: the store finds it")
        // Called by name and another @ in the same message: both wake (Alex, 21/10: Kirk never answered).
        let nara = model.bots["nara"]!
        XCTAssertEqual(model.calledRecipients("team", "ok \(tom.name), pode continuar? depois o @\(nara.name) revisa tudo"), ["nara", "tom"])
        XCTAssertEqual(model.calledRecipients("team", "Beleza \(tom.name), segue"), ["tom"])
        XCTAssertNil(model.replyRecipients("team", "pessoal, vejam isso", replyTo: other.id), "to everyone still goes to everyone")
        XCTAssertNil(model.replyRecipients("team", "ok", replyTo: nil))
    }

    func testSearchFindsBotsByNameFirst() async {
        func b(_ id: String, _ name: String, _ job: String) -> Bot { Bot(id: id, name: name, label: nil, description: job, avatarSeed: "s", avatarUrl: nil, model: nil, pinned: false, hidden: false, createdAt: Date()) }
        let model = AppModel(store: FakeStore(Snapshot(bots: [b("b1", "Sonda", "Cuida do service desk"), b("b2", "Vice-Chefe", ""), b("b3", "Atlas", "")],
                                                       conversations: [], messages: [], questions: [], approvals: [], runs: [], files: [])))
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTAssertEqual(model.searchBots("vice").map(\.name), ["Vice-Chefe", "Sonda"], "the name first, then who only mentions it")
        XCTAssertEqual(model.searchBots("vicechefe").map(\.name), ["Vice-Chefe"])
        XCTAssertEqual(model.searchBots("VÍCE").first?.name, "Vice-Chefe")
    }
}
