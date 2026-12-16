// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import CryptoKit
import Security

/// End-to-end encryption, the app's side of botd/src/e2e.ts (same format, so each reads the other):
/// "e1:" + base64(nonce ‖ ciphertext ‖ tag), AES-256-GCM, one key per account. The database sees
/// only that; ids, kinds and times stay readable so it can still link things and hand out work.
enum E2E {
    static let prefix = "e1:"
    static let locked = "🔒 Mensagem protegida"
    static let checkText = "bots-e2e-ok"

    static func newKey() -> SymmetricKey { SymmetricKey(size: .bits256) }

    /// The account's key on this device while signed in (nil: encryption off, or not set up here yet).
    static var current: SymmetricKey? {
        get { lock.lock(); defer { lock.unlock() }; return _current }
        set { lock.lock(); _current = newValue; lock.unlock() }
    }
    nonisolated(unsafe) private static var _current: SymmetricKey?
    private static let lock = NSLock()
    static func keyData(_ k: SymmetricKey) -> Data { k.withUnsafeBytes { Data($0) } }

    static func isSealed(_ s: String) -> Bool { s.hasPrefix(prefix) || s.hasPrefix(groupPrefix) }

    // MARK: groups with colleagues (botd's e2e.ts, migration 0049)
    // A shared group has its own key: what's written there is "g1:<key id>:" + the same box, opened with the
    // group's key whatever the account's is. The keys this device holds, by id, come from group_keys.

    static let groupPrefix = "g1:"
    struct GroupKey { let id: String; let key: SymmetricKey }
    nonisolated(unsafe) private static var ring: [String: SymmetricKey] = [:]
    static func groupKeyId(_ k: SymmetricKey) -> String { SHA256.hash(data: keyData(k)).map { String(format: "%02x", $0) }.joined().prefix(16).description }
    @discardableResult static func addGroupKey(_ k: SymmetricKey) -> GroupKey {
        let g = GroupKey(id: groupKeyId(k), key: k)
        lock.lock(); ring[g.id] = k; lock.unlock()
        return g
    }
    static func groupKey(id: String) -> SymmetricKey? { lock.lock(); defer { lock.unlock() }; return ring[id] }
    static func forgetGroupKeys() { lock.lock(); ring = [:]; lock.unlock() }
    /// "e1:" for the account's key, or the group key's id.
    private static func sealedWith(_ v: String) -> String {
        v.hasPrefix(groupPrefix) ? String(v.dropFirst(groupPrefix.count).prefix { $0 != ":" }) : prefix
    }

    static func seal(_ key: SymmetricKey, _ text: String, group: GroupKey? = nil) -> String {
        if text.isEmpty { return text }
        let key = group?.key ?? key, head = group.map { "\(groupPrefix)\($0.id):" } ?? prefix
        // Already sealed with this key: as it is. A text you wrote that only starts with "e1:" is
        // sealed like any other (it used to go to the server in the clear).
        if isSealed(text), sealedWith(text) == (group?.id ?? prefix), open(key, text) != nil { return text }
        // Never the text itself when sealing fails: an unreadable value, not one anyone can read.
        guard let box = try? AES.GCM.seal(Data(text.utf8), using: key), let combined = box.combined else { return head }
        return head + combined.base64EncodedString()
    }

    /// Plain text passes through (written before encryption was on); a wrong or missing key gives nil.
    /// A group's text opens with that group's key, whatever key is passed.
    static func open(_ key: SymmetricKey?, _ value: String) -> String? {
        guard isSealed(value) else { return value }
        var key = key, body = String(value.dropFirst(prefix.count))
        if value.hasPrefix(groupPrefix) {
            let id = sealedWith(value)
            key = groupKey(id: id)
            body = String(value.dropFirst(groupPrefix.count + id.count + 1))
        }
        guard let key, let raw = Data(base64Encoded: body),
              let box = try? AES.GCM.SealedBox(combined: raw),
              let plain = try? AES.GCM.open(box, using: key) else { return nil }
        return String(decoding: plain, as: UTF8.self)
    }

    // MARK: rows

    /// Which columns hold what people wrote (as in botd's FIELDS).
    static let fields: [String: (text: [String], json: [String])] = [
        "messages": (["body"], ["payload"]),
        "approvals": (["summary"], ["payload"]),
        "questions": (["prompt", "answer"], ["options"]),
        "memories": (["text"], []),
        "conversations": (["title", "draft"], ["team"]),
        "team_items": (["title", "body"], []),
        "bots": (["description"], []),
        "routines": (["name", "instructions"], []),
        "routine_runs": (["summary"], []),
        "skills": (["when_to_use", "instructions"], []),
        "runs": (["error"], []),
        "files": (["name"], []),
        // Living pages: what the Bot or you wrote (botd's FIELDS.pages); the history the same.
        "pages": (["title", "html", "note"], []),
        "page_versions": (["title", "html", "note"], []),
    ]

    static func isSealedJSON(_ v: Any?) -> Bool {
        guard let d = v as? [String: Any], let e = d["e1"] as? String else { return false }
        return isSealed(e)
    }

    /// A JSON value sealed whole as {"e1": …}; what send_message reads stays outside (attachment ids, thread_parent_id).
    static func sealJSON(_ key: SymmetricKey, _ value: Any?, group: GroupKey? = nil) -> Any? {
        guard let value, !(value is NSNull), !isSealedJSON(value) else { return value }
        if let d = value as? [String: Any], d.isEmpty { return value }
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
              let text = String(data: data, encoding: .utf8) else { return value }
        var out: [String: Any] = ["e1": seal(key, text, group: group)]
        if let att = (value as? [String: Any])?["attachments"] as? [[String: Any]] {
            out["attachments"] = att.map { ["file_id": $0["file_id"] ?? NSNull()] }
        }
        if let parent = (value as? [String: Any])?["thread_parent_id"] as? String { out["thread_parent_id"] = parent } // send_message reads it
        return out
    }

    static func openJSON(_ key: SymmetricKey?, _ value: Any?) -> Any? {
        guard isSealedJSON(value), let e = (value as? [String: Any])?["e1"] as? String else { return value }
        guard let text = open(key, e), let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]) else {
            return ["locked": true]
        }
        return obj
    }

    /// A row (or an update) on its way to the database. No key: unchanged.
    /// In a shared group, `group`'s key (with or without an account key).
    static func sealRow(_ key: SymmetricKey?, table: String, _ row: [String: Any], group: GroupKey? = nil) -> [String: Any] {
        guard let key = group?.key ?? key, let f = fields[table] else { return row }
        var out = row
        for c in f.text { if let s = out[c] as? String { out[c] = seal(key, s, group: group) } }
        for c in f.json where out.keys.contains(c) { out[c] = sealJSON(key, out[c], group: group) }
        return out
    }

    /// A row from the database (JSON bytes), readable again; what can't be opened says so.
    static func openRow(_ key: SymmetricKey?, table: String, _ data: Data) -> Data {
        guard let f = fields[table], mightBeSealed(data),
              var row = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return data }
        for c in f.text { if let s = row[c] as? String, isSealed(s) { row[c] = open(key, s) ?? locked } }
        for c in f.json where isSealedJSON(row[c]) {
            let opened = openJSON(key, row[c])
            // Can't be opened: keep the column's shape (a list stays a list), so one row never breaks the load.
            if let d = opened as? [String: Any], d["locked"] as? Bool == true, c == "options" { row[c] = [String]() } else { row[c] = opened }
        }
        return (try? JSONSerialization.data(withJSONObject: row)) ?? data
    }

    /// Rows from a REST response (an array, or one object), each readable again.
    static func openRows(_ key: SymmetricKey?, table: String, _ data: Data) -> Data {
        guard fields[table] != nil, mightBeSealed(data) else { return data }
        guard let any = try? JSONSerialization.jsonObject(with: data) else { return data }
        func one(_ o: Any) -> Any {
            guard let d = try? JSONSerialization.data(withJSONObject: o),
                  let back = try? JSONSerialization.jsonObject(with: openRow(key, table: table, d)) else { return o }
            return back
        }
        let opened: Any = (any as? [Any]).map { $0.map(one) } ?? one(any)
        return (try? JSONSerialization.data(withJSONObject: opened)) ?? data
    }

    private static func mightBeSealed(_ data: Data) -> Bool {
        data.range(of: Data(prefix.utf8)) != nil || data.range(of: Data(groupPrefix.utf8)) != nil
    }

    // MARK: files

    static let fileMagic = Data("BOTSE1".utf8)
    /// A group's file: "BOTSG1" + the key's id (16 letters), then the same box.
    static let groupFileMagic = Data("BOTSG1".utf8)
    static func sealBytes(_ key: SymmetricKey, _ bytes: Data, group: GroupKey? = nil) -> Data {
        let head = group.map { groupFileMagic + Data($0.id.utf8) } ?? fileMagic
        // Never the file itself when sealing fails (it would be stored readable).
        guard let box = try? AES.GCM.seal(bytes, using: group?.key ?? key), let c = box.combined else { return head }
        return head + c
    }
    static func openBytes(_ key: SymmetricKey?, _ bytes: Data) -> Data? {
        var key = key, start = fileMagic.count
        if bytes.starts(with: groupFileMagic), bytes.count >= 22 {
            key = groupKey(id: String(decoding: bytes.dropFirst(6).prefix(16), as: UTF8.self))
            start = 22
        } else if !bytes.starts(with: fileMagic) { return bytes }
        guard let key, let box = try? AES.GCM.SealedBox(combined: bytes.dropFirst(start)) else { return nil }
        return try? AES.GCM.open(box, using: key)
    }

    // MARK: handing a group's key to a member
    // Each account has an X25519 pair derived from its own key (HKDF-SHA256, info "bots-x25519-v1"), so the
    // Mac, the iPhone and botd have the same one; the public half goes in user_keys. A group's key reaches a
    // member sealed to it: base64(ephemeral public ‖ nonce ‖ ciphertext ‖ tag), the box's key HKDF-SHA256 of
    // the shared secret, salt ephemeral‖recipient public, info "bots-group-key-v1". As botd's e2e.ts.

    static func accountKeyPair(_ account: SymmetricKey) -> (priv: Curve25519.KeyAgreement.PrivateKey, publicKey: String) {
        let seed = HKDF<SHA256>.deriveKey(inputKeyMaterial: account, salt: Data(), info: Data("bots-x25519-v1".utf8), outputByteCount: 32)
        let priv = try! Curve25519.KeyAgreement.PrivateKey(rawRepresentation: keyData(seed))   // any 32 bytes are a key
        return (priv, priv.publicKey.rawRepresentation.base64EncodedString())
    }

    private static func wrapKey(_ shared: SharedSecret, eph: Data, recipient: Data) -> SymmetricKey {
        shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: eph + recipient, sharedInfo: Data("bots-group-key-v1".utf8), outputByteCount: 32)
    }

    static func sealGroupKey(_ group: SymmetricKey, to recipientPublic: String) -> String? {
        guard let r = Data(base64Encoded: recipientPublic), let pub = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: r) else { return nil }
        let eph = Curve25519.KeyAgreement.PrivateKey()
        guard let shared = try? eph.sharedSecretFromKeyAgreement(with: pub),
              let box = try? AES.GCM.seal(keyData(group), using: wrapKey(shared, eph: eph.publicKey.rawRepresentation, recipient: r)),
              let c = box.combined else { return nil }
        return (eph.publicKey.rawRepresentation + c).base64EncodedString()
    }

    /// The group's key from what was sealed to this account; nil if it isn't for it.
    static func openGroupKey(_ account: SymmetricKey, _ sealed: String) -> SymmetricKey? {
        guard let b = Data(base64Encoded: sealed), b.count == 32 + 12 + 32 + 16 else { return nil }
        let (priv, publicKey) = accountKeyPair(account)
        let eph = b.prefix(32)
        guard let ephKey = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: eph),
              let shared = try? priv.sharedSecretFromKeyAgreement(with: ephKey),
              let box = try? AES.GCM.SealedBox(combined: b.dropFirst(32)),
              let plain = try? AES.GCM.open(box, using: wrapKey(shared, eph: Data(eph), recipient: Data(base64Encoded: publicKey)!)) else { return nil }
        return SymmetricKey(data: plain)
    }

    // MARK: recovery code (and what the QR carries)

    private static let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")

    /// 32 bytes + 3 of checksum → 56 letters in groups of 4.
    static func recoveryCode(_ key: SymmetricKey) -> String {
        let k = keyData(key)
        let bytes = k + Data(SHA256.hash(data: k)).prefix(3)
        var bits = bytes.map { String($0, radix: 2).leftPad(8) }.joined()
        var s = ""
        while bits.count >= 5 && s.count < 56 {
            s.append(alphabet[Int(bits.prefix(5), radix: 2)!]); bits.removeFirst(5)
        }
        return stride(from: 0, to: s.count, by: 4).map { i in
            String(s[s.index(s.startIndex, offsetBy: i)..<s.index(s.startIndex, offsetBy: i + 4)])
        }.joined(separator: "-")
    }

    /// Back from the code (spaces, dashes, case and look-alike letters forgiven); nil if it doesn't check out.
    static func key(fromRecoveryCode code: String) -> SymmetricKey? {
        let clean = code.uppercased().filter { !$0.isWhitespace && $0 != "-" }
            .replacingOccurrences(of: "O", with: "0").replacingOccurrences(of: "I", with: "1").replacingOccurrences(of: "L", with: "1")
        guard clean.count == 56 else { return nil }
        var bits = ""
        for ch in clean {
            guard let v = alphabet.firstIndex(of: ch) else { return nil }
            bits += String(v, radix: 2).leftPad(5)
        }
        var bytes = Data()
        var rest = Substring(bits.prefix(280))
        while rest.count >= 8 { bytes.append(UInt8(rest.prefix(8), radix: 2)!); rest = rest.dropFirst(8) }
        let k = bytes.prefix(32), sum = bytes.suffix(3)
        guard Data(SHA256.hash(data: k)).prefix(3) == sum else { return nil }
        return SymmetricKey(data: k)
    }

    static func matches(_ key: SymmetricKey, check: String) -> Bool { open(key, check) == checkText }
}

/// Where this device keeps the account's key. On the Mac, a file only you can read next to botd's
/// settings (botd reads it too, to seal what the Bots write); on the iPhone, the Keychain.
enum E2EKeyStore {
    #if os(macOS)
    static var file: URL {
        if let d = DirectServer.current { return d.directory.appending(path: "e2e.key") }
        #if DEBUG
        // The Bots-local proof's Debug app (-bolsoURL) signs in to a test account: its key goes to a folder of its
        // own. It used to land here and take the place of the real account's key (Alex, 29/10).
        if UserDefaults.standard.string(forKey: "bolsoURL") != nil {
            return FileManager.default.temporaryDirectory.appending(path: "bolso-session/e2e.key")
        }
        #endif
        return FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone/e2e.key")
    }
    static func load() -> SymmetricKey? {
        guard let text = try? String(contentsOf: file, encoding: .utf8), let d = Data(base64Encoded: text.trimmingCharacters(in: .whitespacesAndNewlines)), d.count == 32 else { return nil }
        return SymmetricKey(data: d)
    }
    static func save(_ key: SymmetricKey) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        // A different key already here (another account signed in, a new key made): the old one is kept beside it,
        // never lost (e2e.key.<when>.bak, 0600). One overwritten by mistake left Alex's Mac asking for his code.
        if let old = load(), E2E.keyData(old) != E2E.keyData(key) {
            let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "-")
            let backup = file.path + ".\(stamp).bak"
            _ = FileManager.default.createFile(atPath: backup, contents: Data(E2E.keyData(old).base64EncodedString().utf8), attributes: [.posixPermissions: 0o600])
        }
        // 0600 from the first byte, then put in place whole (it used to be readable for a moment).
        let tmp = file.path + ".tmp"
        unlink(tmp)
        guard FileManager.default.createFile(atPath: tmp, contents: Data(E2E.keyData(key).base64EncodedString().utf8), attributes: [.posixPermissions: 0o600]),
              rename(tmp, file.path) == 0 else { unlink(tmp); throw CocoaError(.fileWriteUnknown) }
        copyToCloud(key)
    }

    /// A copy in the person's own iCloud Drive (a hidden .bots folder), so a new Mac of the same Apple account
    /// opens by itself: no recovery code (Alex, 29/10: "não vai precisar mais de código"). One file per key
    /// (its fingerprint), 0600 like the one here. iCloud Keychain would be nicer, but the app's signature has no
    /// keychain entitlement. Without iCloud Drive, nothing happens.
    static var cloudFolder: URL? {
        let drive = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Mobile Documents/com~apple~CloudDocs")
        return FileManager.default.fileExists(atPath: drive.path) ? drive.appending(path: ".bots") : nil
    }
    static func fingerprint(_ key: SymmetricKey) -> String {
        SHA256.hash(data: E2E.keyData(key)).prefix(8).map { String(format: "%02x", $0) }.joined()
    }
    static func copyToCloud(_ key: SymmetricKey) {
        guard DirectServer.current == nil else { return }
        #if DEBUG
        if UserDefaults.standard.string(forKey: "bolsoURL") != nil { return }   // a test account's key stays out of iCloud
        #endif
        guard let dir = cloudFolder else { return }
        let file = dir.appending(path: "chave-\(fingerprint(key))")
        guard !FileManager.default.fileExists(atPath: file.path) else { return }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        _ = FileManager.default.createFile(atPath: file.path, contents: Data(E2E.keyData(key).base64EncodedString().utf8), attributes: [.posixPermissions: 0o600])
    }
    /// The keys kept in iCloud Drive (one per account this person used), for loadEncryption to try.
    static func cloudKeys() -> [SymmetricKey] {
        guard DirectServer.current == nil else { return [] }
        guard let dir = cloudFolder, let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return [] }
        return names.filter { $0.hasPrefix("chave-") }.compactMap { name in
            guard let text = try? String(contentsOf: dir.appending(path: name), encoding: .utf8),
                  let d = Data(base64Encoded: text.trimmingCharacters(in: .whitespacesAndNewlines)), d.count == 32 else { return nil }
            return SymmetricKey(data: d)
        }
    }
    #else
    private static var query: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "bots.e2e", kSecAttrAccount as String: DirectServer.current?.user.uuidString ?? "key"] }
    static func load() -> SymmetricKey? {
        var q = query; q[kSecReturnData as String] = true
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data, d.count == 32 else { return nil }
        return SymmetricKey(data: d)
    }
    static func save(_ key: SymmetricKey) throws {
        SecItemDelete(query as CFDictionary)
        var q = query; q[kSecValueData as String] = E2E.keyData(key); q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(q as CFDictionary, nil)
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }
    #endif
}

/// What the QR on the Mac carries: the recovery code, marked as ours.
enum E2EQR {
    static let scheme = "bots-key:"
    static func text(_ key: SymmetricKey) -> String { scheme + E2E.recoveryCode(key) }
    static func key(from scanned: String) -> SymmetricKey? {
        guard scanned.hasPrefix(scheme) else { return nil }
        return E2E.key(fromRecoveryCode: String(scanned.dropFirst(scheme.count)))
    }
}

private extension String {
    func leftPad(_ n: Int) -> String { String(repeating: "0", count: max(0, n - count)) + self }
}

/// One of your devices unlocking another without the recovery code (Alex, 29/10: "nem todo mundo salvou"),
/// like WhatsApp's: the locked one (the Mac's lock screen) shows a QR with a request id and a public key made for
/// this once; the open one (the iPhone, Ajustes › Privacidade) seals the account's key to that public key and
/// sends it over your private channel (secrets:). Only that screen can open it: the server, the bridge and
/// anyone else see sealed bytes.
enum KeyHandoff {
    static let scheme = "bots-unlock:"
    struct Request { let id: String; let privateKey: P256.KeyAgreement.PrivateKey
        var qr: String { "\(KeyHandoff.scheme)\(id).\(privateKey.publicKey.x963Representation.urlSafeBase64)" } }
    static func newRequest() -> Request { Request(id: UUID().uuidString.lowercased(), privateKey: P256.KeyAgreement.PrivateKey()) }

    static func parse(_ qr: String) -> (id: String, publicKey: P256.KeyAgreement.PublicKey)? {
        guard qr.hasPrefix(scheme) else { return nil }
        let parts = qr.dropFirst(scheme.count).split(separator: ".", maxSplits: 1).map(String.init)
        guard parts.count == 2, let raw = Data(urlSafeBase64: parts[1]), let pub = try? P256.KeyAgreement.PublicKey(x963Representation: raw) else { return nil }
        return (parts[0], pub)
    }
    private static func box(_ mine: P256.KeyAgreement.PrivateKey, _ theirs: P256.KeyAgreement.PublicKey) throws -> SymmetricKey {
        try mine.sharedSecretFromKeyAgreement(with: theirs)
            .hkdfDerivedSymmetricKey(using: SHA256.self, salt: Data("bots-unlock-v1".utf8), sharedInfo: Data(), outputByteCount: 32)
    }
    /// The account's key, for that public key only: a one-time key pair of our own, then AES-GCM.
    static func seal(_ key: SymmetricKey, to theirs: P256.KeyAgreement.PublicKey) throws -> String {
        let once = P256.KeyAgreement.PrivateKey()
        let sealed = try AES.GCM.seal(E2E.keyData(key), using: box(once, theirs))
        return (once.publicKey.x963Representation + sealed.combined!).base64EncodedString()
    }
    static func open(_ text: String, with mine: P256.KeyAgreement.PrivateKey) -> SymmetricKey? {
        guard let d = Data(base64Encoded: text), d.count > 65,
              let theirs = try? P256.KeyAgreement.PublicKey(x963Representation: d.prefix(65)),
              let sym = try? box(mine, theirs), let boxed = try? AES.GCM.SealedBox(combined: d.dropFirst(65)),
              let raw = try? AES.GCM.open(boxed, using: sym), raw.count == 32 else { return nil }
        return SymmetricKey(data: raw)
    }
}

private extension Data {
    var urlSafeBase64: String { base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
    init?(urlSafeBase64 s: String) {
        var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b.count % 4 != 0 { b += "=" }
        self.init(base64Encoded: b)
    }
}
