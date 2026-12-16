// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// The list kept on the iPhone for opening at once (SnapshotCache, Alex 29/10): what's saved reads back the same.
final class SnapshotCacheTests: XCTestCase {
    func testSavedSnapshotReadsBackTheSame() throws {
        let s = DemoData.snapshot()
        let back = try JSONDecoder().decode(Snapshot.self, from: JSONEncoder().encode(s))
        XCTAssertEqual(back.bots.map(\.id), s.bots.map(\.id))
        XCTAssertEqual(back.bots.map(\.name), s.bots.map(\.name))
        XCTAssertEqual(back.conversations.map(\.id), s.conversations.map(\.id))
        XCTAssertEqual(back.conversations.map(\.botIds), s.conversations.map(\.botIds))
        XCTAssertEqual(back.conversations.map(\.isFolder), s.conversations.map(\.isFolder))
        XCTAssertEqual(back.messages.map(\.id), s.messages.map(\.id))
        XCTAssertEqual(back.messages.map(\.body), s.messages.map(\.body))
        XCTAssertEqual(back.messages.map(\.createdAt), s.messages.map(\.createdAt))
        XCTAssertEqual(back.approvals.map(\.id), s.approvals.map(\.id))
    }

    @MainActor func testTheListOpensFromWhatWasSaved() throws {
        let s = DemoData.snapshot()
        let model = AppModel(store: FakeStore(try JSONDecoder().decode(Snapshot.self, from: JSONEncoder().encode(s))))
        model.apply(try JSONDecoder().decode(Snapshot.self, from: JSONEncoder().encode(s)))
        XCTAssertEqual(Set(model.bots.keys), Set(s.bots.map(\.id)))
        XCTAssertFalse(model.sidebar.isEmpty)
    }
}
