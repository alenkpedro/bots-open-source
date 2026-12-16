// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import SwiftUI
@testable import BotKitUI

/// The head turn while working, for a look (set BIX_RENDER to a folder): a round mascot and Bix,
/// looking ahead, to each side and up.
final class HeadTurnRenderTests: XCTestCase {
    @MainActor func testRenderHeadTurn() throws {
        guard let dir = ProcessInfo.processInfo.environment["BIX_RENDER"] else { throw XCTSkip("set BIX_RENDER") }
        let looks: [CGSize] = [.zero, CGSize(width: 0.9, height: -0.2), CGSize(width: -0.8, height: -0.1), CGSize(width: 0.3, height: -0.7)]
        let view = VStack(spacing: 18) {
            ForEach(["m:0:3", "m:12:3", "m:5:5"], id: \.self) { seed in
                HStack(spacing: 22) {
                    ForEach(looks.indices, id: \.self) { i in
                        var m = Mascot(seed: seed, size: 84, busy: true)
                        let _ = { m.previewLook = looks[i] }()
                        m
                    }
                }
            }
        }
        .padding(24).background(Color(white: 0.11)).environment(\.colorScheme, .dark)
        let r = ImageRenderer(content: view); r.scale = 2
        let rep = NSBitmapImageRep(data: try XCTUnwrap(r.nsImage?.tiffRepresentation))!
        try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: dir + "/headturn.png"))
    }
}
