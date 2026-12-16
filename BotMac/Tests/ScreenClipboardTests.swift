// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// ⌘C/⌘V between the Mac and the computer's screen (Pessoa1).
final class ScreenClipboardTests: XCTestCase {
    func testScreenFromViewerPort() {
        XCTAssertEqual(ScreenClipboard.screen(port: 47080), 1)
        XCTAssertEqual(ScreenClipboard.screen(port: 47082), 3)
    }

    func testOnlyLatin1GoesThroughVNC() {
        XCTAssertTrue(ScreenClipboard.fitsVNC("Ação, café e pão\nlinha 2"))
        XCTAssertFalse(ScreenClipboard.fitsVNC("oi 👋"))
        XCTAssertFalse(ScreenClipboard.fitsVNC("€10"))
    }

    func testPasteScriptCarriesTheTextAsBase64() throws {
        let text = "it's $(rm -rf /) 👋"
        let script = ScreenClipboard.pasteScript(text, screen: 2)
        XCTAssertTrue(script.hasPrefix("export DISPLAY=:2;"))
        XCTAssertFalse(script.contains("rm -rf"), "the text never shows up as shell")
        let b64 = try XCTUnwrap(script.components(separatedBy: "echo ").last?.components(separatedBy: " ").first)
        XCTAssertEqual(String(decoding: try XCTUnwrap(Data(base64Encoded: b64)), as: UTF8.self), text)
        XCTAssertTrue(script.hasSuffix("xdotool key --clearmodifiers ctrl+v"))
    }
}
