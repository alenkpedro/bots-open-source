// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

/// The list as the iPhone last saw it, shown the moment the app opens and replaced when the server's
/// answer comes (Alex, 29/10: "tá demorando demais de abrir no iOS"; each trip to the server is about
/// 0.75 s since it moved to InstaBox, and the app showed only the loading face until all of it came).
/// One file in Application Support, protected by iOS's file protection, gone when you sign out.
enum SnapshotCache {
    private static var url: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appending(path: DirectServer.current.map { "Bots/abertura-" + $0.user.uuidString + ".json" } ?? "Bots/abertura.json")
    }

    /// The last one, or nil (none yet, or from a version whose format changed: the server's comes anyway).
    static func load() -> Snapshot? {
        guard let url, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: data)
    }

    /// Kept off the main thread; the newest messages only, as at opening.
    static func save(_ snapshot: Snapshot) {
        guard let url else { return }
        Task.detached(priority: .utility) {
            var s = snapshot
            s.messages = Array(s.messages.sorted { $0.createdAt > $1.createdAt }.prefix(SupabaseStore.openingMessages))
            guard let data = try? JSONEncoder().encode(s) else { return }
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            #if os(iOS)
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
            try? data.write(to: url, options: .atomic)
            #endif
        }
    }

    /// Signing out (or another account coming in): nothing of this one stays on the phone.
    static func clear() {
        guard let url else { return }
        try? FileManager.default.removeItem(at: url)
    }
}
