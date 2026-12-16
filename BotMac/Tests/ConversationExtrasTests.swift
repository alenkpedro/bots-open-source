// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import BotKitUI

/// The conversation screen's extras (Alex, 20/10): pin, edit your last message, Continuar, search.
@MainActor
final class ConversationExtrasTests: XCTestCase {
    private func live() async -> AppModel {
        let model = AppModel(store: FakeStore(DemoData.snapshot()))
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        return model
    }

    func testPinAndUnpin() async {
        let model = await live()
        guard let m = model.thread("c-lena").first(where: { $0.authorKind == "bot" && $0.kind == "text" }) else { return XCTFail("demo chat") }
        model.togglePinMessage(m)
        XCTAssertEqual(model.pinnedMessages("c-lena").map(\.id), [m.id])
        model.togglePinMessage(model.messages[m.id]!)
        XCTAssertTrue(model.pinnedMessages("c-lena").isEmpty)
    }

    func testOnlyYourLastMessageEdits() async {
        let model = await live()
        let mine = model.thread("c-kirk").filter { $0.authorKind == "user" && $0.kind == "text" }
        guard let last = mine.last else { return XCTFail("demo chat") }
        XCTAssertTrue(model.canEdit(last))
        for older in mine.dropLast() { XCTAssertFalse(model.canEdit(older)) }
        model.edit(last, to: "texto novo")
        XCTAssertEqual(model.messages[last.id]?.body, "texto novo")
        XCTAssertNotNil(model.messages[last.id]?.payload["edited_at"])
    }

    func testSearchFindsWordsAnyAccent() async {
        let model = await live()
        guard let m = model.thread("c-lena").first(where: { $0.kind == "text" && $0.body.contains("legendas") }) else { return XCTFail("demo chat") }
        XCTAssertEqual(model.search("LEGENDAS", in: "c-lena").first?.id, m.id)
        XCTAssertTrue(model.search("x", in: "c-lena").isEmpty, "two letters at least")
    }

    /// propose_replies' card (Alex, 20/10): each answer goes as your message and stays on the card.
    func testRepliesCardAnswersAndRemembers() async {
        let model = await live()
        let item: (String, String) -> JSONValue = { .object(["who": .string($0), "draft": .string($1), "site": .string("x"), "post_url": .string("https://x.com/a/status/1")]) }
        let m = Message(id: "m-replies", conversationId: "c-lena", authorKind: "bot", authorBotId: model.thread("c-lena").first?.authorBotId, kind: "widget",
                        body: "Respostas para aprovar", payload: ["replies": .object(["items": .array([item("@a", "Oi"), item("@b", "Olá"), item("@c", "Boa")]), "decisions": .object([:])]), "html": .string("<b>x</b>")],
                        status: "done", clientId: nil, createdAt: Date())
        model.messages[m.id] = m; model.reindex([m])
        let items = AppModel.replies(m) ?? []
        XCTAssertEqual(items.map(\.who), ["@a", "@b", "@c"])
        XCTAssertEqual(items.first?.domain, "x.com")
        XCTAssertNil(AppModel.replies(Message(id: "w", conversationId: "c-lena", authorKind: "bot", authorBotId: nil, kind: "widget", body: "", payload: ["html": .string("<b>x</b>")], status: "done", clientId: nil, createdAt: Date())), "a plain widget stays a widget")

        model.answerReplies(m, [items[0]], .approved, say: "Aprovo 1 (@a)")
        model.answerReplies(model.messages[m.id]!, [items[1]], .discarded, say: "Descarto 2 (@b)")
        var now = AppModel.replies(model.messages[m.id]!) ?? []
        XCTAssertEqual(now.map(\.decision), [.approved, .discarded, nil])

        // Aprovar todas: only what's left; what you already answered keeps its answer.
        model.answerReplies(model.messages[m.id]!, now, .approved, say: "Aprovo todas")
        now = AppModel.replies(model.messages[m.id]!) ?? []
        XCTAssertEqual(now.map(\.decision), [.approved, .discarded, .approved])
    }
}
