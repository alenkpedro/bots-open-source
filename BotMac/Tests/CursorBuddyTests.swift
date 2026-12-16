// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// Bot no cursor: the lines botd writes (botd/src/cursor-buddy.ts) read here, and their points
/// land where they should on each screen.
final class CursorBuddyTests: XCTestCase {
    func testWholeLinesOnlyAndNewerThanStart() {
        let text = """
        {"time":10,"bot_id":"b1","tool":"click","x":300,"y":150,"label":"Clicando em Enviar"}
        {"time":5,"bot_id":"b1","tool":"click","x":1,"y":1,"label":"velha"}
        nada disso é JSON
        {"time":11,"bot_id":"b2","tool":"click","x":500,"y":300,"label":"Clicando em Assunto","approx":true}
        {"time":12,"bot_id":"b1","tool":"cli
        """
        let data = Data(text.utf8)
        let (actions, used) = BuddyFeed.parse(data, after: 9)
        XCTAssertEqual(actions.map(\.label), ["Clicando em Enviar", "Clicando em Assunto"])
        XCTAssertEqual(actions[0].point, CGPoint(x: 300, y: 150))
        XCTAssertFalse(actions[0].approx)
        XCTAssertTrue(actions[1].approx)
        // The half-written line stays for the next read.
        XCTAssertEqual(String(decoding: data[used...], as: UTF8.self), #"{"time":12,"bot_id":"b1","tool":"cli"#)
        XCTAssertTrue(BuddyFeed.parse(Data("{\"time\":1".utf8), after: 0).actions.isEmpty)
    }

    func testWindowServerToAppKitAndToEachScreen() {
        // Main display 1440 tall: WindowServer y 150 (from the top) is AppKit y 1290 (from the bottom).
        let p = BuddyFeed.appKit(CGPoint(x: 300, y: 150), mainHeight: 1440)
        XCTAssertEqual(p, CGPoint(x: 300, y: 1290))
        let main = CGRect(x: 0, y: 0, width: 2560, height: 1440)
        XCTAssertEqual(BuddyFeed.local(p, in: main), CGPoint(x: 300, y: 150))
        // A second screen to the right and lower: its own top-left.
        let side = CGRect(x: 2560, y: -300, width: 1920, height: 1080)
        let q = BuddyFeed.appKit(CGPoint(x: 2660, y: 1000), mainHeight: 1440)
        // WindowServer y 1000 → AppKit 440; that screen spans AppKit -300…780, so 340 from its top.
        XCTAssertEqual(BuddyFeed.local(q, in: side), CGPoint(x: 100, y: 340))
    }
}
