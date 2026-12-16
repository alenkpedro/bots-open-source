// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Observation
import Security

/// Meus dados › Logins (spec "Meus dados", Alex 23/10): the site sign-ins kept with "Salvar para a próxima"
/// on the request_login card. botd keeps them in this Mac's Keychain (botd/src/saved-logins.ts) and types
/// them in by itself the next time a Bot asks for that site; this reads them for Ajustes and changes them.
///
/// One generic-password item per site, service `botclone.logins`: label = host, account = "host user",
/// comment = base64 of a JSON with the site, the user, who saved it, the last use and who may use it,
/// data = the password. The list comes from the attributes alone, so showing it never reads a password.
///
/// iPhone: the logins live in the Mac's Keychain, which the phone can't reach, so there `available` is
/// false and the list stays empty (asking botd for it over `secrets:<id>` is for later).
@MainActor @Observable final class SavedLogins {
    /// Who may use a login: every Bot on this Mac, or only these (Bot ids).
    enum Allowed: Hashable, Codable {
        case all
        case only([String])

        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            if let ids = try? c.decode([String].self) { self = .only(ids) } else { self = .all }
        }
        func encode(to encoder: Encoder) throws {
            var c = encoder.singleValueContainer()
            switch self {
            case .all: try c.encode("all")
            case .only(let ids): try c.encode(ids)
            }
        }
        func allows(_ botId: String) -> Bool {
            if case .only(let ids) = self { return ids.contains(botId) }
            return true
        }
    }

    struct Login: Identifiable, Hashable {
        var id: String { host }
        /// "KaBuM!": the name the Bot used.
        let site: String
        /// "kabum.com.br": for the favicon and the key.
        let host: String
        /// The e-mail, phone or user name (never the password).
        let user: String
        /// The Bot that asked when it was saved.
        let botId: String?
        let botName: String?
        let savedAt: Date?
        /// "usado {quando} por {Bot}".
        let usedAt: Date?
        let usedBy: String?
        let usedById: String?
        let allowed: Allowed
        /// The Keychain item's account, to find it again.
        fileprivate let account: String
        fileprivate let meta: Meta
    }

    /// The JSON in the item's comment, as botd writes it (saved-logins.ts, LoginMeta).
    fileprivate struct Meta: Codable, Hashable {
        var site: String
        var host: String
        var user: String
        var bot_id: String?
        var bot_name: String?
        var saved_at: String?
        var used_at: String?
        var used_by: String?
        var used_by_id: String?
        var allowed: Allowed
    }

    enum Failure: LocalizedError {
        case notHere, denied, gone, other(OSStatus)
        var errorDescription: String? {
            switch self {
            case .notHere: "Os logins ficam no Keychain do Mac. Veja e mude em Ajustes no Mac."
            case .denied: "O macOS não liberou o acesso ao Keychain."
            case .gone: "Esse login já não está salvo."
            case .other(let s): "O Keychain não aceitou (\(s))."
            }
        }
    }

    nonisolated static let service = "botclone.logins"
    #if os(macOS)
    nonisolated static let available = true
    #else
    nonisolated static let available = false
    #endif

    /// Newest use first.
    private(set) var logins: [Login] = []
    /// Why the list couldn't be read, if it couldn't.
    private(set) var failure: String?

    init() {}

    /// Reads the list again from the Keychain (attributes only: no password, no macOS prompt).
    func reload() async {
        guard Self.available else { logins = []; return }
        let result = await Task.detached { Self.readAll() }.value
        switch result {
        case .success(let list): logins = list; failure = nil
        case .failure(let e): failure = e.errorDescription
        }
    }

    /// Ver quais Bots podem usar: everyone, or only these Bots.
    func setAllowed(_ login: Login, _ allowed: Allowed) async throws {
        var meta = login.meta
        meta.allowed = allowed
        guard let comment = Self.encode(meta) else { throw Failure.other(errSecParam) }
        try await change(login, .comment(comment))
    }

    /// Trocar senha: only the password changes; the site, the user and who may use it stay.
    func changePassword(_ login: Login, to password: String) async throws {
        guard !password.isEmpty else { return }
        try await change(login, .password(Data(password.utf8)))
    }

    /// Apagar: out of the Keychain right away; the next time a Bot needs the site, the card asks again.
    func delete(_ login: Login) async throws {
        guard Self.available else { throw Failure.notHere }
        let account = login.account
        let status = await Task.detached { SecItemDelete(Self.query(account) as CFDictionary) }.value
        logins.removeAll { $0.account == login.account }
        if status != errSecSuccess && status != errSecItemNotFound { throw Self.failure(status) }
    }

    private enum Change: Sendable { case comment(String), password(Data) }

    private func change(_ login: Login, _ what: Change) async throws {
        guard Self.available else { throw Failure.notHere }
        let account = login.account
        // Off the main thread: macOS may stop to ask for the Keychain password.
        let status = await Task.detached { () -> OSStatus in
            let changes: [String: Any] = switch what {
            case .comment(let c): [kSecAttrComment as String: c]
            case .password(let d): [kSecValueData as String: d]
            }
            return SecItemUpdate(Self.query(account) as CFDictionary, changes as CFDictionary)
        }.value
        if status != errSecSuccess { throw Self.failure(status) }
        await reload()
    }

    // MARK: - Keychain

    private nonisolated static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    private nonisolated static func failure(_ status: OSStatus) -> Failure {
        switch status {
        case errSecItemNotFound: .gone
        case errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed: .denied
        default: .other(status)
        }
    }

    private nonisolated static func readAll() -> Result<[Login], Failure> {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitAll
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return .success([]) }
        guard status == errSecSuccess, let items = out as? [[String: Any]] else { return .failure(failure(status)) }
        let list = items.compactMap { item -> Login? in
            guard let account = item[kSecAttrAccount as String] as? String,
                  let comment = item[kSecAttrComment as String] as? String,
                  let meta = decode(comment) else { return nil }
            return Login(site: meta.site.isEmpty ? meta.host : meta.site, host: meta.host, user: meta.user,
                         botId: meta.bot_id, botName: meta.bot_name, savedAt: date(meta.saved_at), usedAt: date(meta.used_at),
                         usedBy: meta.used_by, usedById: meta.used_by_id, allowed: meta.allowed, account: account, meta: meta)
        }
        return .success(list.sorted { ($0.usedAt ?? $0.savedAt ?? .distantPast) > ($1.usedAt ?? $1.savedAt ?? .distantPast) })
    }

    fileprivate nonisolated static func decode(_ comment: String) -> Meta? {
        guard let data = Data(base64Encoded: comment) else { return nil }
        return try? JSONDecoder().decode(Meta.self, from: data)
    }

    fileprivate nonisolated static func encode(_ meta: Meta) -> String? {
        (try? JSONEncoder().encode(meta))?.base64EncodedString()
    }

    /// botd writes Date.toISOString(): with milliseconds.
    private nonisolated static func date(_ s: String?) -> Date? {
        guard let s else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }
}
