// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import SwiftUI
@testable import BotKitUI

/// Renders the thinking line at several moments to a PNG for a look (set BIX_RENDER to a folder).
final class ThinkingRenderTests: XCTestCase {
    @MainActor static func frozen(_ seed: String, _ phase: BotThinking.Phase, _ t: Double) -> BotThinking {
        var v = BotThinking(seed: seed, phase: phase); v.frozenAt = t; return v
    }
    @MainActor func testRenderThinking() throws {
        guard let dir = ProcessInfo.processInfo.environment["BIX_RENDER"] else { throw XCTSkip("set BIX_RENDER") }
        let times: [Double] = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.45, 0.7, 1.0]
        let view = VStack(alignment: .leading, spacing: 10) {
            ForEach(times, id: \.self) { t in
                HStack(spacing: 20) {
                    Text(String(format: "%.2fs", t)).foregroundStyle(.gray).frame(width: 50)
                    Self.frozen("m:0:3", .thinking, t)
                    Self.frozen("m:0:3", .typing, t)
                    Self.frozen("m:12:3", .thinking, t)
                }
            }
        }
        .padding(20).background(Color(white: 0.11)).environment(\.colorScheme, .dark)
        let r = ImageRenderer(content: view); r.scale = 3
        let rep = NSBitmapImageRep(data: try XCTUnwrap(r.nsImage?.tiffRepresentation))!
        try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: dir + "/thinking.png"))
    }
}
