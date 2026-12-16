// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Observation
import Security

/// Meus dados › Contatos (spec "Meus dados", Alex 23/10): your name, e-mail, phone, address and, if you want,
/// your CPF, for the Bots to fill forms without asking you each time. Kept in this Mac's Keychain; botd reads
/// them when a Bot calls my_contact (botd/src/contact-info.ts), only for the Bots in "Quais Bots podem usar",
/// and the CPF only when the Bot asks for it by name.
///
/// One generic-password item, service `botclone.contact`, account `contato`; its data is base64 of a JSON
/// (base64 because `security -w`, which botd reads it with, prints anything outside ASCII as hex).
///
/// iPhone: the details live in the Mac's Keychain, which the phone can't reach, so there `available` is
/// false and nothing shows (asking botd for them over `secrets:<id>` is for later).
@MainActor @Observable final class ContactInfo {
    /// Who may use them: every Bot on this Mac, or only these (the same as a saved login's).
    typealias Allowed = SavedLogins.Allowed

    struct Address: Codable, Hashable, Sendable {
        var street = ""
        var number = ""
        var complement = ""
        var district = ""
        var city = ""
        var state = ""
        var zip = ""

        init() {}
        // botd and older items may leave any field out.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            street = try c.decodeIfPresent(String.self, forKey: .street) ?? ""
            number = try c.decodeIfPresent(String.self, forKey: .number) ?? ""
            complement = try c.decodeIfPresent(String.self, forKey: .complement) ?? ""
            district = try c.decodeIfPresent(String.self, forKey: .district) ?? ""
            city = try c.decodeIfPresent(String.self, forKey: .city) ?? ""
            state = try c.decodeIfPresent(String.self, forKey: .state) ?? ""
            zip = try c.decodeIfPresent(String.self, forKey: .zip) ?? ""
        }

        var isEmpty: Bool { [street, number, complement, district, city, state, zip].allSatisfy { $0.trimmingCharacters(in: .whitespaces).isEmpty } }

        /// "Rua das Flores, 123, apto 4 · Centro · São Paulo/SP · 01000-000": the row's detail.
        var oneLine: String {
            let t = { (s: String) in s.trimmingCharacters(in: .whitespaces) }
            let street = [t(self.street), t(number), t(complement)].filter { !$0.isEmpty }.joined(separator: ", ")
            let place = [t(city), t(state)].filter { !$0.isEmpty }.joined(separator: "/")
            return [street, t(district), place, t(zip)].filter { !$0.isEmpty }.joined(separator: " · ")
        }
    }

    /// What's kept, as botd reads it (contact-info.ts, Contact).
    struct Contact: Codable, Hashable, Sendable {
        var name = ""
        var email = ""
        var phone = ""
        var address = Address()
        /// Optional, and only handed over when a Bot asks for it by name.
        var cpf = ""
        var allowed: Allowed = .all
        var updated_at: String?

        init() {}
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
            email = try c.decodeIfPresent(String.self, forKey: .email) ?? ""
            phone = try c.decodeIfPresent(String.self, forKey: .phone) ?? ""
            address = try c.decodeIfPresent(Address.self, forKey: .address) ?? Address()
            cpf = try c.decodeIfPresent(String.self, forKey: .cpf) ?? ""
            allowed = try c.decodeIfPresent(Allowed.self, forKey: .allowed) ?? .all
            updated_at = try c.decodeIfPresent(String.self, forKey: .updated_at)
        }

        /// Nothing filled in (who may use it doesn't count).
        var isEmpty: Bool { [name, email, phone, cpf].allSatisfy { $0.trimmingCharacters(in: .whitespaces).isEmpty } && address.isEmpty }
    }

    enum Failure: LocalizedError {
        case notHere, denied, other(OSStatus)
        var errorDescription: String? {
            switch self {
            case .notHere: "Seus dados ficam no Keychain do Mac. Veja e mude em Ajustes no Mac."
            case .denied: "O macOS não liberou o acesso ao Keychain."
            case .other(let s): "O Keychain não aceitou (\(s))."
            }
        }
    }

    nonisolated static let service = "botclone.contact"
    nonisolated static let account = "contato"
    #if os(macOS)
    nonisolated static let available = true
    #else
    nonisolated static let available = false
    #endif

    /// What's kept now (empty when nothing is).
    private(set) var contact = Contact()
    /// Why it couldn't be read, if it couldn't.
    private(set) var failure: String?
    var isEmpty: Bool { contact.isEmpty }

    init() {}

    /// The iPhone: reads and changes go to the Mac over the private channel (botd contact-info.ts); the CPF
    /// comes only as its last two digits (`cpfEnd`), and a change carries only the fields that changed.
    var remote: (@MainActor (String?) async throws -> Data)?
    private(set) var cpfEnd = ""
    var reachable: Bool { Self.available || remote != nil }

    private func fromMac(_ data: Data) {
        if let c = try? JSONDecoder().decode(Contact.self, from: data) { contact = c }
        cpfEnd = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["cpf_end"] as? String ?? ""
    }
    private func toMac(_ change: [String: Any]) async throws {
        guard let remote, let json = try? JSONSerialization.data(withJSONObject: change), let text = String(data: json, encoding: .utf8) else { throw Failure.notHere }
        fromMac(try await remote(text))
    }

    /// Reads it again from the Keychain (or, on the iPhone, from the Mac).
    func reload() async {
        if !Self.available, let remote {
            do { fromMac(try await remote(nil)); failure = nil } catch { failure = "Não deu para ler os seus dados no Mac agora. Ele está ligado, com o Bots aberto?" }
            return
        }
        guard Self.available else { contact = Contact(); return }
        let result = await Task.detached { Self.read() }.value
        switch result {
        case .success(let c): contact = c ?? Contact(); failure = nil
        case .failure(let e): failure = e.errorDescription
        }
    }

    /// Keeps these details (each field as typed, trimmed); who may use them stays as it is in `contact`.
    func save(_ new: Contact) async throws {
        if !Self.available {
            // Only what changed goes: the phone never had the whole CPF to send back.
            let trim = { (v: String) in v.trimmingCharacters(in: .whitespacesAndNewlines) }
            var change: [String: Any] = [:]
            if new.name != contact.name { change["name"] = trim(new.name) }
            if new.email != contact.email { change["email"] = trim(new.email) }
            if new.phone != contact.phone { change["phone"] = trim(new.phone) }
            if !new.cpf.isEmpty { change["cpf"] = trim(new.cpf) }
            if new.address != contact.address, let a = try? JSONSerialization.jsonObject(with: JSONEncoder().encode(Address.trimmed(new.address))) { change["address"] = a }
            if new.allowed != contact.allowed {
                switch new.allowed { case .all: change["allowed"] = "all"; case .only(let ids): change["allowed"] = ids }
            }
            if change.isEmpty { return }
            try await toMac(change)
            return
        }
        var c = new
        let trim = { (s: String) in s.trimmingCharacters(in: .whitespacesAndNewlines) }
        c.name = trim(c.name); c.email = trim(c.email); c.phone = trim(c.phone); c.cpf = trim(c.cpf)
        c.address = Address.trimmed(c.address)
        // Everything erased (and no Bot list to keep): no item left behind with nothing in it.
        if c.isEmpty && c.allowed == .all { try await clear(); return }
        c.updated_at = ISO8601DateFormatter().string(from: Date())
        guard let data = try? JSONEncoder().encode(c) else { throw Failure.other(errSecParam) }
        let blob = Data(data.base64EncodedString().utf8)
        // Off the main thread: macOS may stop to ask for the Keychain password.
        let status = await Task.detached { Self.write(blob) }.value
        if status != errSecSuccess { throw Self.failure(status) }
        contact = c
    }

    /// Quais Bots podem usar: everyone, or only these Bots.
    func setAllowed(_ allowed: Allowed) async throws {
        var c = contact
        c.allowed = allowed
        try await save(c)
    }

    /// Apagar tudo: out of the Keychain right away.
    func clear() async throws {
        guard Self.available else { throw Failure.notHere }
        let status = await Task.detached { SecItemDelete(Self.query() as CFDictionary) }.value
        if status != errSecSuccess && status != errSecItemNotFound { throw Self.failure(status) }
        contact = Contact()
    }

    // MARK: - Keychain

    private nonisolated static func query() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    private nonisolated static func failure(_ status: OSStatus) -> Failure {
        switch status {
        case errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed: .denied
        default: .other(status)
        }
    }

    private nonisolated static func read() -> Result<Contact?, Failure> {
        var q = query()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return .success(nil) }
        guard status == errSecSuccess, let data = out as? Data else { return .failure(failure(status)) }
        guard let text = String(data: data, encoding: .utf8),
              let json = Data(base64Encoded: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              let c = try? JSONDecoder().decode(Contact.self, from: json) else { return .success(nil) }
        return .success(c)
    }

    /// Changes the item, or creates it trusting /usr/bin/security (botd reads it with that, without macOS
    /// asking each time) and the Bots apps on this Mac, like botd's saved logins.
    private nonisolated static func write(_ blob: Data) -> OSStatus {
        let updated = SecItemUpdate(query() as CFDictionary, [kSecValueData as String: blob] as CFDictionary)
        guard updated == errSecItemNotFound else { return updated }
        var add = query()
        add[kSecValueData as String] = blob
        add[kSecAttrLabel as String] = "Meus dados (Bots)"
        add[kSecAttrDescription as String] = "Contato salvo pelos Bots"
        #if os(macOS)
        if let access = trustedAccess() { add[kSecAttrAccess as String] = access }
        #endif
        return SecItemAdd(add as CFDictionary, nil)
    }

    #if os(macOS)
    /// This app, /usr/bin/security and the other Bots apps installed. The trusted-app list is the old
    /// (deprecated) Keychain API, but it's the only way to let botd's `security` read without a prompt.
    private nonisolated static func trustedAccess() -> SecAccess? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let paths = ["/usr/bin/security", "/Applications/Bots.app", "/Applications/Bots Beta.app", home + "/Applications/Bots.app"]
            .filter { FileManager.default.fileExists(atPath: $0) }
        var apps: [SecTrustedApplication] = []
        var me: SecTrustedApplication?
        if SecTrustedApplicationCreateFromPath(nil, &me) == errSecSuccess, let me { apps.append(me) }
        for p in paths {
            var app: SecTrustedApplication?
            if SecTrustedApplicationCreateFromPath(p, &app) == errSecSuccess, let app { apps.append(app) }
        }
        var access: SecAccess?
        guard SecAccessCreate("Meus dados (Bots)" as CFString, apps as CFArray, &access) == errSecSuccess else { return nil }
        return access
    }
    #endif
}

private extension ContactInfo.Address {
    static func trimmed(_ a: Self) -> Self {
        let t = { (s: String) in s.trimmingCharacters(in: .whitespacesAndNewlines) }
        var b = a
        b.street = t(a.street); b.number = t(a.number); b.complement = t(a.complement); b.district = t(a.district)
        b.city = t(a.city); b.state = t(a.state).uppercased(); b.zip = t(a.zip)
        return b
    }
}
