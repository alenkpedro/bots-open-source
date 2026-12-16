// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// Plugins (item 15): the example reads as a plugin, what a page reads is valid JSON, a broken
/// manifest is reported instead of taking the others down.
@MainActor
final class PluginTests: XCTestCase {
    func testExampleLoadsAndSnapshotIsJSON() async throws {
        try PluginHost.writeExample()
        let host = PluginHost.shared
        host.load()
        let example = try XCTUnwrap(host.plugins.first { $0.id == "exemplo" })
        XCTAssertEqual(Set(example.manifest.slots), ["sidebar", "conversation"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: example.entry.path))
        XCTAssertEqual(host.plugins(in: "sidebar").map(\.id).contains("exemplo"), true)

        let model = AppModel(store: FakeStore(DemoData.snapshot()))
        model.connect()
        for _ in 0..<200 where model.connection != .live { try? await Task.sleep(nanoseconds: 5_000_000) }
        let snap = pluginSnapshot(model)
        XCTAssertTrue(JSONSerialization.isValidJSONObject(snap), "a page gets it through JSON")
        XCTAssertFalse((snap["bots"] as? [Any] ?? []).isEmpty)
    }

    func testBrokenManifestIsReported() throws {
        let dir = PluginHost.folder.appending(path: "quebrado-teste")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        try Data("{ \"id\": \"x\" ".utf8).write(to: dir.appending(path: "manifest.json"))
        PluginHost.shared.load()
        XCTAssertTrue(PluginHost.shared.problems.contains { $0.hasPrefix("quebrado-teste") })
        XCTAssertFalse(PluginHost.shared.plugins.contains { $0.folder == dir })
    }
}
