// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// Routines from a JSON file: the template reads back, and what's wrong is said plainly.
final class RoutineImportTests: XCTestCase {
    func testTemplateReadsBack() throws {
        let items = try RoutineImport.parse(Data(RoutineImport.template.utf8), timezone: "UTC")
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].name, "Resumo da manhã")
        XCTAssertEqual(items[0].cron, "0 8 * * 1-5")
        XCTAssertEqual(items[0].timezone, "America/Sao_Paulo")
        XCTAssertNil(items[0].at)
        XCTAssertNotNil(items[1].at, "\"em\": once, at that moment")
        XCTAssertEqual(items[1].cron, "")
        XCTAssertEqual(items[1].timezone, "UTC", "no fuso: this Mac's")
    }

    func testOneRoutineInEnglishAndProblems() throws {
        let one = try RoutineImport.parse(Data(#"{"name":"Daily","instructions":"Do it","cron":"30 9 * * *"}"#.utf8))
        XCTAssertEqual(one.map(\.name), ["Daily"])
        XCTAssertThrowsError(try RoutineImport.parse(Data("oi".utf8)))
        XCTAssertThrowsError(try RoutineImport.parse(Data(#"[{"nome":"X","instrucoes":"Y","cron":"todo dia"}]"#.utf8))) {
            XCTAssertTrue($0.localizedDescription.contains("cron de 5 campos"))
        }
        XCTAssertThrowsError(try RoutineImport.parse(Data(#"[{"nome":"X","cron":"0 8 * * *"}]"#.utf8))) {
            XCTAssertTrue($0.localizedDescription.contains("sem instruções"))
        }
    }
}
