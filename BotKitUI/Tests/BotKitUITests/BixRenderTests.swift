// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import SwiftUI
@testable import BotKitUI

/// Renders Bix to a PNG for a look (set BIX_RENDER to a folder).
final class BixRenderTests: XCTestCase {
    @MainActor func testRenderBix() throws {
        guard let dir = ProcessInfo.processInfo.environment["BIX_RENDER"] else { throw XCTSkip("set BIX_RENDER") }
        let view = HStack(spacing: 24) {
            Mascot(seed: MascotShape.bixSeed, size: 260)
            Mascot(seed: MascotShape.bixSeed, size: 64)
            Mascot(seed: MascotShape.bixSeed, size: 30)
            Mascot(seed: "m:12:0", size: 64)
            Mascot(seed: "m:0:3", size: 64)
        }
        .padding(30).background(Color(white: 0.09))
        let r = ImageRenderer(content: view); r.scale = 2
        let img = try XCTUnwrap(r.nsImage)
        let rep = NSBitmapImageRep(data: try XCTUnwrap(img.tiffRepresentation))!
        try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: dir + "/bix.png"))
    }
}
