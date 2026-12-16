// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// Crash reports (MetricKit) and the app's own diary of errors (AppLog).
final class DiagnosticsTests: XCTestCase {
    /// A crash as MetricKit writes it (trimmed): system frames on top, then the app's.
    private let crashJSON = """
    {"diagnosticMetaData":{"appVersion":"0.9.9","osVersion":"iPhone OS 26.1 (23B85)","exceptionType":1,"signal":11,
     "terminationReason":"Namespace SIGNAL, Code 11","deviceType":"iPhone17,1"},
     "callStackTree":{"callStackPerThread":true,"callStacks":[
       {"threadAttributed":false,"callStackRootFrames":[{"binaryName":"libsystem_kernel.dylib","offsetIntoBinaryTextSegment":4096}]},
       {"threadAttributed":true,"callStackRootFrames":[{"binaryName":"libswiftCore.dylib","offsetIntoBinaryTextSegment":512,
         "subFrames":[{"binaryName":"Bots","offsetIntoBinaryTextSegment":74565,"subFrames":[{"binaryName":"Bots","offsetIntoBinaryTextSegment":1}]}]}]}]}}
    """

    func testACrashBecomesAReportGroupedByTheAppsInnermostFrame() throws {
        let r = try XCTUnwrap(CrashReports.parse(Data(crashJSON.utf8), kind: "crash", appBinary: "Bots", device: "ios"))
        // Where it was (0x1), not the outer frame every report shares (main).
        XCTAssertEqual(r.signature, "crash · EXC_BAD_ACCESS · Bots+0x1")
        XCTAssertTrue(r.payload.hasPrefix(#"{"summary":{"appFrames":["Bots+0x1","Bots+0x12345"]"#))
        XCTAssertTrue(r.reason.contains("EXC_BAD_ACCESS") && r.reason.contains("SIGSEGV"))
        XCTAssertEqual(r.app_version, "0.9.9")
        XCTAssertEqual(r.device, "ios")
        XCTAssertTrue(r.payload.contains("callStackTree"))
    }

    func testAHangWithoutTheAppsFramesStillGroups() throws {
        let hang = #"{"diagnosticMetaData":{"appVersion":"0.9.8","hangDuration":"4.2 sec"},"callStackTree":{"callStacks":[]}}"#
        let r = try XCTUnwrap(CrashReports.parse(Data(hang.utf8), kind: "hang", appBinary: "Bots"))
        XCTAssertEqual(r.signature, "hang · hang · sem quadro do app")
        XCTAssertEqual(r.reason, "travou por 4.2 sec")
        XCTAssertNil(CrashReports.parse(Data("não é json".utf8), kind: "crash", appBinary: "Bots"))
    }

    func testAHangFollowsItsHeaviestBranch() throws {
        // 9 samples in one branch of the app, 1 in another: the report is about the 9.
        let hang = #"{"diagnosticMetaData":{"hangDuration":"2 sec"},"callStackTree":{"callStacks":[{"threadAttributed":true,"callStackRootFrames":[{"binaryName":"Bots","binaryUUID":"AB-CD","offsetIntoBinaryTextSegment":16,"sampleCount":10,"subFrames":[{"binaryName":"SwiftUI","offsetIntoBinaryTextSegment":5,"sampleCount":1,"subFrames":[{"binaryName":"Bots","offsetIntoBinaryTextSegment":17,"sampleCount":1}]},{"binaryName":"SwiftUI","offsetIntoBinaryTextSegment":6,"sampleCount":9,"subFrames":[{"binaryName":"Bots","offsetIntoBinaryTextSegment":255,"sampleCount":9}]}]}]}]}}"#
        let r = try XCTUnwrap(CrashReports.parse(Data(hang.utf8), kind: "hang", appBinary: "Bots"))
        XCTAssertEqual(r.signature, "hang · hang · Bots+0xff")
        XCTAssertTrue(r.payload.contains(#""binaryUUID":"AB-CD""#))
    }

    func testTheDiaryKeepsTheNewestLinesWithoutSecrets() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "applog-\(UUID().uuidString)")
        let before = AppLog.directory
        AppLog.directory = dir
        defer { AppLog.directory = before; try? FileManager.default.removeItem(at: dir) }
        for i in 1...700 { AppLog.noteNow("teste", "evento \(i)") }
        AppLog.noteNow("conexão", "Sem conexão: token=abc123segredo expirou")
        let lines = try String(contentsOf: AppLog.file, encoding: .utf8).split(separator: "\n")
        XCTAssertLessThanOrEqual(lines.count, AppLog.keep * 6 / 5 + 1)
        XCTAssertTrue(lines.last!.contains("[conexão] Sem conexão: token=[removido] expirou"))
        XCTAssertFalse(lines.contains { $0.hasSuffix("evento 1") })
        XCTAssertTrue(AppLog.recent().contains("evento 700"))
    }
}
