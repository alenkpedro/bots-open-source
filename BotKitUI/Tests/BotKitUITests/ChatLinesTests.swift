// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import SwiftUI
@testable import BotKitUI

/// The conversation in lines: its rhythm, the folded answer and the channel's composer words.
final class ChatLinesTests: XCTestCase {
    func testRhythmAddsUpWithTheLinesOwnPadding() {
        // Each line carries 2 above and 2 below: the gaps between them are 4, 14 and 22.
        XCTAssertEqual(LineRhythm.gap(.grouped) + LineMetrics.pad * 2, 4)
        XCTAssertEqual(LineRhythm.gap(.block) + LineMetrics.pad * 2, 14)
        XCTAssertEqual(LineRhythm.gap(.newTurn) + LineMetrics.pad * 2, 22)
        XCTAssertEqual(LineRhythm.gap(nil), 0)
    }

    func testRhythmSteps() {
        let t = Date(timeIntervalSince1970: 1_800_000_000)
        func beat(_ a: String?, _ block: Bool = false, _ s: TimeInterval = 0) -> ChatRhythm.Beat { .init(author: a, block: block, at: t + s) }
        XCTAssertNil(ChatRhythm.step(nil, beat("bot:pixel")))
        // One reply's text, then its steps pill, page card and page line: room above each block.
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel"), beat("bot:pixel", false, 10)), .grouped)
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel"), beat("bot:pixel", true, 10)), .block)
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel", true), beat("bot:pixel", true, 10)), .block)
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel", true), beat("bot:pixel", false, 10)), .block)
        // A note that belongs to nobody sits a block under what it's about.
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel"), beat(nil, true, 10)), .block)
        // Another author, or the same after a while: a new turn.
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel"), beat("user:", false, 10)), .newTurn)
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel"), beat("bot:pixel", false, 6 * 60)), .newTurn)
        XCTAssertEqual(ChatRhythm.step(beat("bot:pixel"), beat("bot:pixel", false, 2 * 86_400)), .newDay)
        XCTAssertLessThan(ChatRhythm.sameAuthor, ChatRhythm.block)
        XCTAssertLessThan(ChatRhythm.block, ChatRhythm.newTurn)
        XCTAssertLessThan(ChatRhythm.newTurn, ChatRhythm.day)
    }

    func testTextColumnStartsAfterTheFace() {
        XCTAssertEqual(LineMetrics.column, LineMetrics.face + 12)
    }

    func testLooksAreLinesAndBubbles() {
        XCTAssertEqual(ConversationLook.allCases.map(\.label), ["Linhas", "Bolhas"])
        XCTAssertEqual(ConversationLook(rawValue: "nada") ?? .lines, .lines)
    }

    func testChannelPlaceholder() {
        XCTAssertEqual(ConversationLook.placeholder(channel: "pauta"), "Mensagem para #pauta")
    }

    func testAnsweredLineFindsTheLetter() {
        let line = AnsweredLine(who: "Alex", prompt: "Qual sai primeiro?", options: ["Vídeo 01", "Vídeo 02"], answer: "Vídeo 02\n")
        XCTAssertEqual(line.letter, "B")
        XCTAssertEqual(line.answer, "Vídeo 02")
        XCTAssertNil(AnsweredLine(who: "Alex", prompt: "?", options: ["A"], answer: "Outra coisa").letter)
    }
}
