// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import BotKitUI

final class RoutineTextTests: XCTestCase {
    func testCommonSchedulesReadAsWords() {
        XCTAssertEqual(RoutineText.describe("0 9 * * *"), "Todo dia às 9:00")
        XCTAssertEqual(RoutineText.describe("30 8 * * 1-5"), "Dias úteis às 8:30")
        XCTAssertEqual(RoutineText.describe("0 10 * * 1"), "Toda segunda às 10:00")
        XCTAssertEqual(RoutineText.describe("0 10 * * 6"), "Todo sábado às 10:00")
        XCTAssertEqual(RoutineText.describe("0 9 * * 1,3,5"), "Seg, qua e sex às 9:00")
        XCTAssertEqual(RoutineText.describe("*/30 * * * *"), "A cada 30 min")
        XCTAssertEqual(RoutineText.describe("0 */2 * * *"), "A cada 2 horas")
        XCTAssertEqual(RoutineText.describe("15 * * * *"), "Toda hora, aos 15 min")
        XCTAssertEqual(RoutineText.describe("0 9,18 * * *"), "Todo dia às 9:00 e 18:00")
        XCTAssertEqual(RoutineText.describe("0 8 1 * *"), "Todo dia 1 do mês às 8:00")
        XCTAssertEqual(RoutineText.describe("0 9 1 1 *"), "0 9 1 1 *", "unusual ones show the cron")
    }
}
