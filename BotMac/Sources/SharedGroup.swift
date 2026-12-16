// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Security

/// What the iPhone app and its share extension both see: the App Group container. The app keeps
/// its sign-in there (so "Compartilhar → Bots" can send without opening the app) and a small list
/// of where you can send things (your Bots and groups, newest first).
enum SharedGroup {
    /// "Bots Dev" on the iPhone has a group of its own (BotsAppGroup, project.yml), so it never
    /// reads the normal app's sign-in or widgets; an extension finds it in its own Info.plist.
    static let base = Bundle.main.object(forInfoDictionaryKey: "BotsAppGroup") as? String ?? "group.com.pedroalencar.botclone"
    /// The group this install really has. The stores that sign the app with your account
    /// (AltStore, SideStore) register it under a name of their own ("…botclone.ABCDE12345") and
    /// write that name into the app as ALTAppGroups; an extension finds it in its app's Info.plist.
    static let id: String = {
        let app = Bundle.main.bundleURL.pathExtension == "appex"
            ? Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()) : nil
        let bundles = [Bundle.main, app].compactMap { $0 }
        for bundle in bundles {
            if let groups = bundle.object(forInfoDictionaryKey: "ALTAppGroups") as? [String], !groups.isEmpty {
                return groups.first { $0.hasPrefix(base) } ?? groups[0]
            }
        }
        #if os(iOS)
        // Other stores (FlareStore, ESign…) sign with a profile of their own whose groups have other
        // names ("group.e91ebb524534d500.1") and say nothing in Info.plist: the widget then said "A
        // loja que instalou o Bots não deixa o widget ler o app". The profile lists them; the app and
        // its extensions carry the same profile, so the first one that opens is the same for all.
        if FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: base) == nil {
            for bundle in bundles {
                for group in profileGroups(bundle) where FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) != nil {
                    return group
                }
            }
        }
        #endif
        return base
    }()

    /// The App Groups in a bundle's embedded.mobileprovision (a signed plist), in its order.
    static func profileGroups(_ bundle: Bundle) -> [String] {
        guard let url = bundle.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url),
              let start = data.range(of: Data("<?xml".utf8)), let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(from: data[start.lowerBound..<end.upperBound], format: nil) as? [String: Any],
              let ent = plist["Entitlements"] as? [String: Any] else { return [] }
        let groups = ent["com.apple.security.application-groups"] as? [String] ?? []
        let plain = groups.filter { !$0.contains("*") }
        return plain.filter { $0.hasPrefix(base) } + plain.filter { !$0.hasPrefix(base) }
    }

    /// The shared folder, or nil when the build has no App Group (then each keeps its own).
    static var container: URL? {
        #if DEBUG
        // `-noAppGroup YES` (debug builds): act like an install without one, to try the Keychain path.
        if UserDefaults.standard.bool(forKey: "noAppGroup") { return nil }
        #endif
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id)
    }

    /// One place you can share to.
    struct Target: Codable, Hashable, Identifiable {
        var id: String { conversationId }
        let conversationId: String
        let title: String
        /// The Bot's mascot seed (the first Bot's for a group) and photo, for the avatar.
        let seed: String
        let photo: String?
        let isGroup: Bool
    }

    static var targetsURL: URL? { container?.appending(path: "share-targets.json") }

    static func saveTargets(_ targets: [Target]) {
        guard let data = try? JSONEncoder().encode(targets) else { return }
        if let url = targetsURL { try? data.write(to: url, options: .atomic) } else { SharedVault.write(data, "share-targets.json") }
    }

    static func targets() -> [Target] {
        guard let data = targetsURL.flatMap({ try? Data(contentsOf: $0) }) ?? SharedVault.read("share-targets.json") else { return [] }
        return (try? JSONDecoder().decode([Target].self, from: data)) ?? []
    }

    /// Whether the app and its extensions can share anything at all on this install.
    static var canShare: Bool { container != nil || SharedVault.available }
}

/// What the Home and Lock Screen widgets show, written by the app into the App Group whenever it
/// changes: your main Bot, the others, what waits for you and your teams. The widgets never reach
/// the network to draw; only Permitir / Negar does, with the session the app keeps here too.
struct WidgetSnapshot: Codable, Equatable {
    struct BotState: Codable, Equatable, Identifiable {
        let id: String
        let name: String
        let seed: String
        let conversationId: String?
        /// working | waiting | free
        let state: String
        /// "lendo o roteiro" while working; nil otherwise.
        let doing: String?
        let since: Date?
    }
    struct Ask: Codable, Equatable, Identifiable {
        let id: String
        let botName: String
        let seed: String
        let title: String
        let detail: String
        let conversationId: String?
        /// The command asked for, shown on the widget (the Bot's own words above can say anything).
        var command: String? = nil
        /// Allowed straight from the widget: only what isn't a command and isn't dangerous; the
        /// rest opens the card in the app, where you see it whole (and slide for the dangerous).
        var oneTap: Bool? = nil
    }
    /// A Bot's question with buttons (Pessoa1, 19/10: answer it from a widget, like the Mac's menu bar).
    struct Pick: Codable, Equatable, Identifiable {
        let id: String
        let botName: String
        let seed: String
        let prompt: String
        let options: [String]
        let conversationId: String?
        /// Several can be chosen: answered in the app, where they're ticked.
        var multiple: Bool? = nil
    }
    struct Task: Codable, Equatable, Identifiable {
        let id: String
        let title: String
        /// todo | doing
        let status: String
        let seed: String?
    }
    struct Team: Codable, Equatable, Identifiable {
        var id: String { conversationId }
        let conversationId: String
        let title: String
        let seeds: [String]
        let working: [String]
        let tasks: [Task]
        let doneToday: Int
        let lastName: String?
        let lastSeed: String?
        let lastText: String?
    }
    /// How much of each brain's plan is used, as its engine reports it (Alex, 14/11: "se tivesse no widget também").
    struct Plan: Codable, Equatable, Identifiable {
        var id: String { name }
        let name: String
        let windows: [Window]
        /// The engine's logo, a PNG the app copied into the group (`logos/<file>`): the widget can't fetch it itself.
        var logo: String? = nil
        /// The logo's PNG in the shared container, when the app put it there.
        var logoURL: URL? { logo.flatMap { l in SharedGroup.container?.appending(path: "logos/\(l)") } }
    }
    struct Window: Codable, Equatable {
        /// 5h | week | week_opus | day | month | period (plain text: an unknown kind still decodes)
        let kind: String
        let used: Double?
        let resetsAt: Date?
        /// "Gemini", "Auto"…: two windows of one kind (optional: snapshots written before it lack it).
        var label: String? = nil
        var id: String { kind + "|" + (label ?? "") }
        var name: String {
            let base = kind == "5h" ? "5 horas" : kind == "week" ? "Semana" : kind == "week_opus" ? "Semana (Opus)"
                : kind == "day" ? "Dia" : kind == "month" ? "Mês" : "Período"
            return label.map { "\($0) · \(base)" } ?? base
        }
    }
    var main: BotState?
    var bots: [BotState] = []
    /// Optional: snapshots written before it lack it.
    var plans: [Plan]? = nil
    var asks: [Ask] = []
    /// Open questions with buttons, newest first (optional: snapshots written before it lack it).
    var picks: [Pick]? = nil
    /// Approvals and open questions together.
    var waiting = 0
    var workingCount = 0
    var teams: [Team] = []
    var signedIn = true

    static var url: URL? { SharedGroup.container?.appending(path: "widgets.json") }

    static func load() -> WidgetSnapshot? {
        guard let data = url.flatMap({ try? Data(contentsOf: $0) }) ?? SharedVault.read("widgets.json") else { return nil }
        let d = JSONDecoder(); d.dateDecodingStrategy = .iso8601
        return try? d.decode(WidgetSnapshot.self, from: data)
    }

    /// Writes it; true when it changed (so the caller reloads the widgets only then).
    @discardableResult func save() -> Bool {
        if Self.load() == self { return false }
        let e = JSONEncoder(); e.dateEncodingStrategy = .iso8601
        guard let data = try? e.encode(self) else { return false }
        if let url = Self.url { try? data.write(to: url, options: .atomic); return true }
        return SharedVault.write(data, "widgets.json")
    }
}


/// Where the app and its extensions meet when the install has no App Group: stores that sign with
/// a certificate meant for any app (FlareStore, Scarlet, ESign…) can't grant one, but those
/// certificates do allow a Keychain group under the team's prefix ("TEAMID.*"). Readable after the
/// first unlock, so the Lock Screen widgets can read it too.
enum SharedVault {
    static let service = "com.pedroalencar.botclone.shared"

    /// The team prefix this install was signed with, read from an item the app may always write.
    static let prefix: String? = {
        let probe: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.pedroalencar.botclone.probe",
                                    kSecAttrAccount as String: "prefix"]
        var add = probe; add[kSecValueData as String] = Data([1]); add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        _ = SecItemAdd(add as CFDictionary, nil)
        var q = probe; q[kSecReturnAttributes as String] = true
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess,
              let group = (out as? [String: Any])?[kSecAttrAccessGroup as String] as? String,
              let first = group.split(separator: ".").first else { return nil }
        return String(first)
    }()
    static var group: String? { prefix.map { "\($0).\(service)" } }

    private static func query(_ name: String) -> [String: Any]? {
        guard let group else { return nil }
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                kSecAttrAccount as String: name, kSecAttrAccessGroup as String: group]
    }

    @discardableResult static func write(_ data: Data, _ name: String) -> Bool {
        guard let q = query(name) else { return false }
        let status = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecSuccess { return true }
        var add = q; add[kSecValueData as String] = data; add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }

    static func read(_ name: String) -> Data? {
        guard var q = query(name) else { return nil }
        q[kSecReturnData as String] = true
        var out: CFTypeRef?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    static func remove(_ name: String) {
        if let q = query(name) { SecItemDelete(q as CFDictionary) }
    }

    /// The group really works here (the certificate allows it).
    static let available: Bool = write(Data([1]), "probe") && read("probe") != nil
}
