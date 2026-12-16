// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
@testable import BotKitUI

final class SidebarRowsTests: XCTestCase {
    func testSummaryLine() {
        XCTAssertEqual(ListSummary.line(bots: 8, waiting: 2), "8 Bots · 2 esperando você")
        XCTAssertEqual(ListSummary.line(bots: 1, waiting: 0), "1 Bot", "nothing waiting: only the Bots")
        XCTAssertEqual(ListSummary.line(bots: 0, waiting: 0), "0 Bots")
        XCTAssertEqual(ListSummary.parts(bots: 3, waiting: 1).waiting, "1 esperando você")
    }

    func testShortTime() {
        let now = Date()
        let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: now)!
        XCTAssertEqual(ListTime.short(yesterday, now: now), "Ontem")
        let old = Calendar.current.date(byAdding: .day, value: -40, to: now)!
        XCTAssertEqual(ListTime.short(old, now: now).count, 5, "dd/MM")
        XCTAssertTrue(ListTime.short(now, now: now).contains(":"))
    }

    func testRowSizes() {
        XCTAssertEqual(RowDensity.compact.height, 40)
        XCTAssertEqual(RowDensity.roomy.height, 52)
        XCTAssertEqual(RowDensity.compact.face, 32)
    }

    func testOldInitMapsToStatus() {
        // Waiting comes before working, as the old row's colours did.
        let r = BotRow(name: "Editor", seed: "a1", preview: "Lendo…", working: true, waiting: "Pede sua aprovação")
        XCTAssertEqual(r.status, .waiting("Pede sua aprovação"))
        XCTAssertEqual(BotRow(name: "Editor", seed: "a1", preview: "Lendo…", working: true).status, .working("Lendo…"))
        XCTAssertEqual(BotRow(name: "N", seed: "a1", preview: "", tag: "  ").role, nil, "a blank role isn't drawn")
    }
}
