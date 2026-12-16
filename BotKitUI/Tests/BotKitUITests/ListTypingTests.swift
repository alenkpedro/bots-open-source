// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
@testable import BotKitUI

final class ListTypingTests: XCTestCase {
    func testDashAndStarBecomeABullet() {
        XCTAssertEqual(ListTyping.space(in: "preciso:\n-", at: 10), .init(range: NSRange(location: 9, length: 1), text: "• "))
        XCTAssertEqual(ListTyping.space(in: "*", at: 1), .init(range: NSRange(location: 0, length: 1), text: "• "))
        XCTAssertNil(ListTyping.space(in: "a -", at: 3), "only at the start of a line")
    }

    func testNewLineContinuesOrEndsTheList() {
        XCTAssertEqual(ListTyping.newline(in: "• leite", at: 7), .init(range: NSRange(location: 7, length: 0), text: "\n• "))
        XCTAssertEqual(ListTyping.newline(in: "1. leite", at: 8), .init(range: NSRange(location: 8, length: 0), text: "\n2. "))
        XCTAssertEqual(ListTyping.newline(in: "• leite\n• ", at: 10), .init(range: NSRange(location: 8, length: 2), text: ""), "an empty item ends it")
        XCTAssertNil(ListTyping.newline(in: "oi", at: 2))
        XCTAssertNil(ListTyping.newline(in: "2026. foi", at: 9))
    }
}
