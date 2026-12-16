// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// Bots prontos: each role asks before acting, offers its routine before making it, and names only
/// apps the connector card knows (botd's onboarding.ts CARD_APPS).
final class BotRolesTests: XCTestCase {
    /// The ids the roles may use; each must also be in CARD_APPS (checked below against the file).
    func testEveryRoleIsComplete() throws {
        XCTAssertEqual(Set(BotRole.all.map(\.id)).count, BotRole.all.count, "ids únicos")
        for r in BotRole.all {
            XCTAssertFalse(r.asks.isEmpty, r.id)
            XCTAssertTrue(r.job.contains("Sempre peço a sua aprovação antes de"), r.id)
            XCTAssertTrue(r.job.contains("ask_question") && r.job.contains("create_routine"), r.id)
            XCTAssertTrue(r.job.contains("suggest_connector"), r.id)
            XCTAssertNoThrow(try r.template.validated(), r.id)
            XCTAssertNotEqual(ReadyBotsText.appName(r.apps[0]), r.apps[0], "nome do app \(r.apps[0])")
        }
    }

    func testAppsAreOnTheConnectorCard() throws {
        let onboarding = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appending(path: "../../botd/src/onboarding.ts")
        let source = try String(contentsOf: onboarding, encoding: .utf8)
        for id in Set(BotRole.all.flatMap(\.apps)) {
            let key = id.contains("-") ? "\"\(id)\":" : "\(id):"
            XCTAssertTrue(source.contains(key), "\(id) não está em CARD_APPS")
        }
    }
}
