// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Auth

/// Where the app keeps its sign-in: a file only you can read (0600). On the Mac it sits next to
/// botd's own session in ~/Library/Application Support/BotClone (the Keychain asked for your password
/// after every ad-hoc rebuild; an existing Keychain session moves over once). On the iPhone it's in the
/// app's own Application Support, protected by the sandbox and data protection (an unsigned
/// simulator build can't write to the Keychain at all).
struct FileSessionStorage: AuthLocalStorage {
    let dir: URL
    /// The places older versions kept a session (the Keychain on the Mac, the app's own folder on the iPhone) are
    /// looked at only for the old server's session. The central one and the computer's never were there.
    let legacy: Bool
    #if os(macOS)
    init(dir: URL = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone"), legacy: Bool = true) { self.dir = dir; self.legacy = legacy }
    #else
    /// On the iPhone: the App Group folder, so the share extension can send as you too.
    init(dir: URL = SharedGroup.container ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0], legacy: Bool = true) { self.dir = dir; self.legacy = legacy }
    #endif

    #if os(iOS)
    private func vaultKey(_ key: String) -> String {
        let prefix = dir.path.hasPrefix(DirectServer.root.path + "/") ? dir.lastPathComponent + "-" : ""
        return "session-" + prefix + key
    }
    #endif
    private func file(_ key: String) -> URL {
        dir.appending(path: "app-session-\(key.replacingOccurrences(of: "/", with: "_")).json")
    }

    func store(key: String, value: Data) throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = file(key)
        // File protection classes are an iPhone thing; on a Mac (macOS 27) asking for one makes the write fail.
        #if os(iOS)
        try value.write(to: url, options: [.atomic, .completeFileProtection])
        #else
        try value.write(to: url, options: [.atomic])
        #endif
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        #if os(macOS)
        Self.lock.withLock { Self.memory[url.path] = nil }
        #endif
        #if os(iOS)
        // No App Group on this install: the extensions (widgets, share) find it in the shared Keychain.
        if SharedGroup.container == nil { SharedVault.write(value, vaultKey(key)) }
        #endif
    }

    #if os(macOS)
    /// The sign-in is asked for before every request: read from disk (and the Keychain, for a key that
    /// was never saved) only when the file changed, else from memory (Alex, 22/10: opening the Ajustes
    /// read it dozens of times). The file's date is still checked each time: Bots Beta shares it.
    private static let lock = NSLock()
    nonisolated(unsafe) private static var memory: [String: (stamp: Date?, data: Data?)] = [:]
    #endif

    func retrieve(key: String) throws -> Data? {
        #if os(macOS)
        let path = file(key).path
        let stamp = (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date
        if let hit = Self.lock.withLock({ Self.memory[path] }), hit.stamp == stamp { return hit.data }
        let data = try load(key: key)
        let now = (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date
        Self.lock.withLock { Self.memory[path] = (now, data) }
        return data
        #else
        return try load(key: key)
        #endif
    }

    private func load(key: String) throws -> Data? {
        #if os(iOS)
        // No App Group on this install: the shared Keychain holds the newest copy (whoever refreshed
        // the session last, the app or an extension); the app's file seeds it the first time.
        if SharedGroup.container == nil {
            if let shared = SharedVault.read(vaultKey(key)) { return shared }
            if let data = try? Data(contentsOf: file(key)) { SharedVault.write(data, vaultKey(key)); return data }
        }
        #endif
        if let data = try? Data(contentsOf: file(key)) { return data }
        guard legacy else { return nil }
        #if !os(macOS)
        // One-time move from the app's own folder (before the share extension existed).
        let old = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appending(path: file(key).lastPathComponent)
        guard old != file(key), let data = try? Data(contentsOf: old) else { return nil }
        try? store(key: key, value: data)
        try? FileManager.default.removeItem(at: old)
        return data
        #else
        // One-time move from the Keychain (where earlier versions kept it).
        let keychain = KeychainLocalStorage()
        guard let old = try? keychain.retrieve(key: key) else { return nil }
        try store(key: key, value: old)
        try? keychain.remove(key: key)
        return old
        #endif
    }

    func remove(key: String) throws {
        try? FileManager.default.removeItem(at: file(key))
        #if os(macOS)
        Self.lock.withLock { Self.memory[file(key).path] = nil }
        #endif
        #if os(iOS)
        if SharedGroup.container == nil { SharedVault.remove(vaultKey(key)) }
        #endif
        #if os(macOS)
        if legacy { try? KeychainLocalStorage().remove(key: key) }
        #endif
    }
}

/// No session kept anywhere: the data's stand-in before the computer's database is there (SupabaseStore).
struct NoSessionStorage: AuthLocalStorage {
    func store(key: String, value: Data) throws {}
    func retrieve(key: String) throws -> Data? { nil }
    func remove(key: String) throws {}
}

/// The computer this iPhone is paired with (Bots local: the data lives there): where to reach it through the bridge
/// and the folder of its session, in the App Group so the share extension and the widgets go there too (never to
/// the old server). Written by MacLink.pair in the app.
enum PairedComputer {
    struct Config: Codable { let url: String; let key: String }
    static var folder: URL? {
        #if os(iOS)
        SharedGroup.container ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        #else
        nil
        #endif
    }
    static var file: URL? { folder?.appending(path: "bolso-mac.json") }
    static var sessionDir: URL? { DirectServer.current?.directory ?? folder?.appending(path: "bolso") }
    static var config: Config? {
        if let d = DirectServer.current { return Config(url: d.url.absoluteString, key: d.key) }
        return file.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(Config.self, from: $0) }
    }
}

/// A separate session per self-hosted account. The private keys stay out of preferences.
struct DirectServer: Codable {
    let url: URL
    let key: String
    let user: UUID
    let localWrites: Bool?
    var local: Bool { url.absoluteString == "http://127.0.0.1:54322" }
    static var root: URL {
        #if os(macOS)
        FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone/independente")
        #else
        (PairedComputer.folder ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]).appending(path: "independente")
        #endif
    }
    var directory: URL { Self.root.appending(path: user.uuidString) }
    static var current: DirectServer? {
        get {
            #if os(iOS)
            let data: Data?
            if let folder = SharedGroup.container { data = try? Data(contentsOf: folder.appending(path: "direct-server.json")) }
            else { data = UserDefaults.standard.data(forKey: "directServer") ?? SharedVault.read("direct-server.json") }
            #else
            let data = UserDefaults.standard.data(forKey: "directServer")
            #endif
            return data.flatMap { try? JSONDecoder().decode(Self.self, from: $0) }
        }
        set {
            let data = newValue.flatMap { try? JSONEncoder().encode($0) }
            #if os(iOS)
            if let file = SharedGroup.container?.appending(path: "direct-server.json") {
                if let data { try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
                else { try? FileManager.default.removeItem(at: file) }
            } else {
                UserDefaults.standard.set(data, forKey: "directServer")
                if let data { SharedVault.write(data, "direct-server.json") }
                else { SharedVault.remove("direct-server.json") }
            }
            #else
            UserDefaults.standard.set(data, forKey: "directServer")
            #endif
        }
    }
}
