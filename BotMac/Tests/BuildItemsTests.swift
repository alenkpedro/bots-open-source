// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import BotKitUI

final class MarkdownTests: XCTestCase {
    func testBlocks() {
        let md = """
        # Plano
        Vou fazer **três** coisas:

        1. Ler os arquivos
        2. Renomear

        - um
        - dois

        > atenção

        ```bash
        ls -la
        ```
        Fim.
        """
        XCTAssertEqual(MarkdownBlock.parse(md), [
            .heading(level: 1, "Plano"),
            .paragraph("Vou fazer **três** coisas:"),
            .numbered(start: 1, ["Ler os arquivos", "Renomear"]),
            .bullets(["um", "dois"]),
            .quote("atenção"),
            .code(language: "bash", "ls -la"),
            .paragraph("Fim."),
        ])
    }

    func testUnclosedFenceWhileStreaming() {
        XCTAssertEqual(MarkdownBlock.parse("Rodando:\n```\necho oi"), [.paragraph("Rodando:"), .code(language: nil, "echo oi")])
    }

    func testPlainTextStaysOneParagraph() {
        XCTAssertEqual(MarkdownBlock.parse("linha 1\nlinha 2"), [.paragraph("linha 1\nlinha 2")])
    }
}

@MainActor
final class AttachmentTests: XCTestCase {
    func testImportCopiesIntoAnexosWithAUniqueName() throws {
        let tmp = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        let src = tmp.appending(path: "foto.png"); try Data(repeating: 1, count: 42).write(to: src)
        let ws = tmp.appending(path: "workspace")
        let a = try AppModel.importIntoWorkspace(src, into: ws)
        let b = try AppModel.importIntoWorkspace(src, into: ws)
        XCTAssertTrue(a.relative.hasPrefix("anexos/") && a.relative.hasSuffix("-foto.png"))
        XCTAssertNotEqual(a.relative, b.relative, "two attachments with the same name don't overwrite each other")
        XCTAssertEqual(a.size, 42); XCTAssertEqual(a.mime, "image/png")
        XCTAssertTrue(FileManager.default.fileExists(atPath: a.absolute))
    }

    func testALessonRecordedOnTheBotsComputerIsUsedInPlace() throws {
        let ws = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString).appending(path: "workspace")
        try FileManager.default.createDirectory(at: ws.appending(path: "ensinos"), withIntermediateDirectories: true)
        let video = ws.appending(path: "ensinos/Ensino 2026-10-14 16h40.mp4"); try Data(repeating: 0, count: 10).write(to: video)
        let r = try AppModel.importIntoWorkspace(video, into: ws)
        XCTAssertEqual(r.relative, "ensinos/Ensino 2026-10-14 16h40.mp4", "no copy into anexos/")
        XCTAssertEqual(r.mime, "video/mp4")
        let a = Attachment(fileId: "f", name: video.lastPathComponent, path: r.relative, mime: r.mime)
        XCTAssertEqual(a.json["teach"], "1", "marked as a lesson for the Bot")
        XCTAssertNil(Attachment(fileId: "f", name: "clip.mp4", path: "anexos/clip.mp4", mime: "video/mp4").json["teach"])
    }

    func testSendWithOnlyAnAttachment() async throws {
        let tmp = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        let src = tmp.appending(path: "nota.txt"); try Data("oi".utf8).write(to: src)
        let store = FakeStore(Snapshot(bots: [], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: []))
        let model = AppModel(store: store)
        model.send("   ", attachments: [PendingAttachment(url: src)], to: "c1")
        for _ in 0..<100 where store.sentAttachments.isEmpty { try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertEqual(store.sent.map(\.1), [""])
        XCTAssertEqual(store.sentAttachments.first?.first?.name, "nota.txt")
        XCTAssertEqual(store.sentAttachments.first?.first?.fileId, "f-nota.txt")
        if let path = store.sentAttachments.first?.first?.path { try? FileManager.default.removeItem(at: AppModel.workspace.appending(path: path)) }
    }
}

final class TextRulesTests: XCTestCase {
    func testNamesAndLabelsAreOneLine() {
        XCTAssertEqual(oneLine("QA de interface\n"), "QA de interface")
        XCTAssertEqual(oneLine("  Editor\n de   vídeo "), "Editor de vídeo")
        XCTAssertEqual(oneLine(" \n "), "")
    }
}
