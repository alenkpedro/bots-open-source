// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import Foundation
import SQLite3
import CommonCrypto
import CryptoKit
import Security

/// Your logins from the browser on this Mac (Chrome, Safari, Firefox and their families), for the sites you pick,
/// carried into the browser of the Bots' computer so you don't sign in to everything again there.
/// Only the sites you choose leave this Mac; macOS asks you before the app can read the browser's
/// cookie key ("<Browser> Safe Storage" in the Keychain).
enum BrowserLogins {
    struct Browser: Identifiable, Hashable {
        enum Kind: Hashable { case chromium, firefox, safari }
        let id: String, name: String, folder: String, keychain: String
        var kind: Kind = .chromium
        var root: URL { FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/\(folder)") }
        var installed: Bool {
            switch kind {
            case .chromium: FileManager.default.fileExists(atPath: root.appending(path: "Local State").path)
            case .firefox: FileManager.default.fileExists(atPath: root.appending(path: "profiles.ini").path)
            case .safari: FileManager.default.fileExists(atPath: "/Applications/Safari.app")
            }
        }
    }
    static let browsers: [Browser] = [
        Browser(id: "chrome", name: "Chrome", folder: "Google/Chrome", keychain: "Chrome Safe Storage"),
        Browser(id: "safari", name: "Safari", folder: "", keychain: "", kind: .safari),
        Browser(id: "firefox", name: "Firefox", folder: "Firefox", keychain: "", kind: .firefox),
        Browser(id: "arc", name: "Arc", folder: "Arc/User Data", keychain: "Arc Safe Storage"),
        // Pessoa2 uses Dia (Chromium, from the makers of Arc): same layout as Arc's.
        Browser(id: "dia", name: "Dia", folder: "Dia/User Data", keychain: "Dia Safe Storage"),
        Browser(id: "brave", name: "Brave", folder: "BraveSoftware/Brave-Browser", keychain: "Brave Safe Storage"),
        Browser(id: "edge", name: "Edge", folder: "Microsoft Edge", keychain: "Microsoft Edge Safe Storage"),
        Browser(id: "opera", name: "Opera", folder: "com.operasoftware.Opera", keychain: "Opera Safe Storage"),
        Browser(id: "operagx", name: "Opera GX", folder: "com.operasoftware.OperaGX", keychain: "Opera Safe Storage"),
        Browser(id: "vivaldi", name: "Vivaldi", folder: "Vivaldi", keychain: "Vivaldi Safe Storage"),
        Browser(id: "comet", name: "Comet", folder: "Comet", keychain: "Comet Safe Storage"),
        Browser(id: "yandex", name: "Yandex", folder: "Yandex/YandexBrowser", keychain: "Yandex Safe Storage"),
        Browser(id: "chromium", name: "Chromium", folder: "Chromium", keychain: "Chromium Safe Storage"),
        Browser(id: "thorium", name: "Thorium", folder: "Thorium", keychain: "Thorium Safe Storage"),
        Browser(id: "sidekick", name: "Sidekick", folder: "Sidekick", keychain: "Sidekick Safe Storage"),
        Browser(id: "wavebox", name: "Wavebox", folder: "WaveboxApp", keychain: "Wavebox Safe Storage"),
        Browser(id: "coccoc", name: "Cốc Cốc", folder: "Coccoc/Browser", keychain: "CocCoc Safe Storage"),
        Browser(id: "chrome-beta", name: "Chrome Beta", folder: "Google/Chrome Beta", keychain: "Chrome Safe Storage"),
        Browser(id: "chrome-dev", name: "Chrome Dev", folder: "Google/Chrome Dev", keychain: "Chrome Safe Storage"),
        Browser(id: "chrome-canary", name: "Chrome Canary", folder: "Google/Chrome Canary", keychain: "Chrome Safe Storage"),
        Browser(id: "brave-beta", name: "Brave Beta", folder: "BraveSoftware/Brave-Browser-Beta", keychain: "Brave Safe Storage"),
        Browser(id: "brave-nightly", name: "Brave Nightly", folder: "BraveSoftware/Brave-Browser-Nightly", keychain: "Brave Safe Storage"),
        Browser(id: "edge-beta", name: "Edge Beta", folder: "Microsoft Edge Beta", keychain: "Microsoft Edge Safe Storage"),
        Browser(id: "edge-dev", name: "Edge Dev", folder: "Microsoft Edge Dev", keychain: "Microsoft Edge Safe Storage"),
        // Firefox's family: the same profiles.ini and cookies.sqlite, no key to unlock.
        Browser(id: "zen", name: "Zen", folder: "zen", keychain: "", kind: .firefox),
        Browser(id: "librewolf", name: "LibreWolf", folder: "librewolf", keychain: "", kind: .firefox),
        Browser(id: "waterfox", name: "Waterfox", folder: "Waterfox", keychain: "", kind: .firefox),
        Browser(id: "floorp", name: "Floorp", folder: "Floorp", keychain: "", kind: .firefox),
        Browser(id: "mullvad", name: "Mullvad Browser", folder: "MullvadBrowser", keychain: "", kind: .firefox),
    ]

    /// Where a Chromium profile keeps its cookies: "<profile>/Cookies", or "<profile>/Network/Cookies" in newer builds.
    static func cookieFile(_ b: Browser, _ profile: String) -> URL? {
        let dir = profile.isEmpty ? b.root : b.root.appending(path: profile)
        return [dir.appending(path: "Cookies"), dir.appending(path: "Network/Cookies")].first { FileManager.default.fileExists(atPath: $0.path) }
    }

    struct Profile: Identifiable, Hashable { let id: String; let name: String }
    struct Site: Identifiable, Hashable { let id: String; let cookies: Int; let lastUsed: Date? }
    struct Cookie { let host, name, path: String; let value: String; let secure, httpOnly: Bool; let sameSite: Int; let expires: Double? }

    enum Failure: LocalizedError {
        case noProfile, unreadable, denied, diskAccess, computer(String)
        var errorDescription: String? {
            switch self {
            case .noProfile: "Não achei esse perfil do navegador."
            case .unreadable: "Não deu para ler os cookies do navegador. Feche-o e tente de novo."
            case .denied: "O macOS não liberou a chave dos cookies. Tente de novo e clique em Permitir (ou Sempre permitir)."
            case .diskAccess: "O macOS protege os cookies do Safari. Em Ajustes do Sistema › Privacidade e Segurança › Acesso Total ao Disco, ligue o Bots e tente de novo."
            case .computer(let why): why
            }
        }
    }

    /// The browser's profiles ("Pessoal", "Trabalho"…), from its Local State.
    static func profiles(_ b: Browser) -> [Profile] {
        switch b.kind {
        case .safari: return [Profile(id: "safari", name: "Safari")]
        case .firefox:
            // profiles.ini: [ProfileN] sections with Name= and Path= (relative to the Firefox folder).
            guard let ini = try? String(contentsOf: b.root.appending(path: "profiles.ini"), encoding: .utf8) else { return [] }
            var out: [Profile] = [], name: String?, path: String?
            func flush() { if let path, FileManager.default.fileExists(atPath: b.root.appending(path: "\(path)/cookies.sqlite").path) { out.append(Profile(id: path, name: name ?? path)) } }
            for line in ini.split(separator: "\n").map({ $0.trimmingCharacters(in: .whitespaces) }) {
                if line.hasPrefix("[") { flush(); name = nil; path = nil }
                else if line.hasPrefix("Name=") { name = String(line.dropFirst(5)) }
                else if line.hasPrefix("Path=") { path = String(line.dropFirst(5)) }
            }
            flush()
            return out
        case .chromium: break
        }
        guard let data = try? Data(contentsOf: b.root.appending(path: "Local State")),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let cache = (obj["profile"] as? [String: Any])?["info_cache"] as? [String: Any] else {
            // Opera keeps its one profile in the folder itself.
            return cookieFile(b, "") != nil ? [Profile(id: "", name: "Padrão")] : []
        }
        let found = cache.compactMap { dir, info -> Profile? in
            guard cookieFile(b, dir) != nil else { return nil }
            return Profile(id: dir, name: (info as? [String: Any])?["name"] as? String ?? dir)
        }.sorted { $0.id == "Default" ? true : $1.id == "Default" ? false : $0.name < $1.name }
        return found.isEmpty && cookieFile(b, "") != nil ? [Profile(id: "", name: "Padrão")] : found
    }

    /// The site a cookie belongs to: "mail.google.com" and ".google.com" → "google.com"; "x.com.br" kept whole.
    static func site(of host: String) -> String {
        let parts = host.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased().split(separator: ".").map(String.init)
        guard parts.count > 2 else { return parts.joined(separator: ".") }
        let second = parts[parts.count - 2], tld = parts[parts.count - 1]
        let keep = tld.count == 2 && ["com", "co", "net", "org", "gov", "edu", "ac"].contains(second) ? 3 : 2
        return parts.suffix(keep).joined(separator: ".")
    }

    /// A copy of the cookie database (the browser keeps it open), read-only.
    private static func open(_ b: Browser, _ p: Profile) throws -> (OpaquePointer, URL) {
        guard let src = cookieFile(b, p.id) else { throw Failure.noProfile }
        let dir = FileManager.default.temporaryDirectory.appending(path: "bots-logins-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        for suffix in ["", "-wal", "-shm"] where FileManager.default.fileExists(atPath: src.path + suffix) {
            try FileManager.default.copyItem(atPath: src.path + suffix, toPath: dir.appending(path: "Cookies" + suffix).path)
        }
        var db: OpaquePointer?
        guard sqlite3_open_v2(dir.appending(path: "Cookies").path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK, let db else {
            try? FileManager.default.removeItem(at: dir); throw Failure.unreadable
        }
        return (db, dir)
    }
    private static func close(_ db: OpaquePointer, _ dir: URL) { sqlite3_close(db); try? FileManager.default.removeItem(at: dir) }

    /// Chrome's times: microseconds since 1601.
    private static func date(_ t: Int64) -> Date? { t > 0 ? Date(timeIntervalSince1970: Double(t) / 1_000_000 - 11_644_473_600) : nil }

    /// The sites with logins in a profile, most recently used first (no Keychain needed for this).
    /// Firefox and Safari: every cookie at once (nothing to unlock), with when each was last used.
    private static func plainCookies(_ b: Browser, _ p: Profile) throws -> [(Cookie, Date?)] {
        switch b.kind {
        case .firefox: return try firefoxCookies(b.root.appending(path: "\(p.id)/cookies.sqlite"))
        case .safari:
            let home = FileManager.default.homeDirectoryForCurrentUser
            let paths = ["Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies", "Library/Cookies/Cookies.binarycookies"].map { home.appending(path: $0) }
            for url in paths where FileManager.default.fileExists(atPath: url.path) {
                guard let data = try? Data(contentsOf: url) else { throw Failure.diskAccess }
                return try safariCookies(data)
            }
            throw Failure.diskAccess
        case .chromium: return []
        }
    }

    static func firefoxCookies(_ db: URL) throws -> [(Cookie, Date?)] {
        let dir = FileManager.default.temporaryDirectory.appending(path: "bots-logins-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        for suffix in ["", "-wal", "-shm"] where FileManager.default.fileExists(atPath: db.path + suffix) {
            try FileManager.default.copyItem(atPath: db.path + suffix, toPath: dir.appending(path: "cookies.sqlite" + suffix).path)
        }
        var h: OpaquePointer?
        guard sqlite3_open_v2(dir.appending(path: "cookies.sqlite").path, &h, SQLITE_OPEN_READONLY, nil) == SQLITE_OK, let h else { throw Failure.unreadable }
        defer { sqlite3_close(h) }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(h, "select host, name, value, path, expiry, isSecure, isHttpOnly, sameSite, lastAccessed from moz_cookies", -1, &stmt, nil) == SQLITE_OK else { throw Failure.unreadable }
        defer { sqlite3_finalize(stmt) }
        var out: [(Cookie, Date?)] = []
        let now = Date().timeIntervalSince1970
        while sqlite3_step(stmt) == SQLITE_ROW {
            func text(_ i: Int32) -> String { sqlite3_column_text(stmt, i).map { String(cString: $0) } ?? "" }
            var expiry = Double(sqlite3_column_int64(stmt, 4))
            if expiry > 1e11 { expiry /= 1000 }   // newer Firefox counts milliseconds
            if expiry > 0, expiry < now { continue }
            let last = Double(sqlite3_column_int64(stmt, 8)) / 1_000_000
            out.append((Cookie(host: text(0), name: text(1), path: text(3), value: text(2), secure: sqlite3_column_int(stmt, 5) == 1,
                               httpOnly: sqlite3_column_int(stmt, 6) == 1, sameSite: Int(sqlite3_column_int(stmt, 7)), expires: expiry > 0 ? expiry : nil),
                        last > 0 ? Date(timeIntervalSince1970: last) : nil))
        }
        return out
    }

    /// Safari's Cookies.binarycookies: pages of cookies, numbers little-endian inside a page, dates
    /// in seconds since 2001.
    static func safariCookies(_ d: Data) throws -> [(Cookie, Date?)] {
        let b = [UInt8](d)
        func be32(_ o: Int) -> Int { o + 4 <= b.count ? Int(b[o]) << 24 | Int(b[o + 1]) << 16 | Int(b[o + 2]) << 8 | Int(b[o + 3]) : 0 }
        func le32(_ o: Int) -> Int { o + 4 <= b.count ? Int(b[o]) | Int(b[o + 1]) << 8 | Int(b[o + 2]) << 16 | Int(b[o + 3]) << 24 : 0 }
        func le64d(_ o: Int) -> Double {
            guard o + 8 <= b.count else { return 0 }
            var v: UInt64 = 0
            for i in 0..<8 { v |= UInt64(b[o + i]) << (8 * UInt64(i)) }
            return Double(bitPattern: v)
        }
        func cstr(_ o: Int) -> String {
            guard o < b.count else { return "" }
            var e = o; while e < b.count, b[e] != 0 { e += 1 }
            return String(decoding: b[o..<e], as: UTF8.self)
        }
        guard b.count > 8, String(decoding: b[0..<4], as: UTF8.self) == "cook" else { throw Failure.unreadable }
        let pages = be32(4)
        var sizes: [Int] = [], at = 8
        for _ in 0..<pages { sizes.append(be32(at)); at += 4 }
        var out: [(Cookie, Date?)] = []
        let epoch2001 = 978_307_200.0, now = Date().timeIntervalSince1970
        for size in sizes {
            let page = at
            let count = le32(page + 4)
            for i in 0..<count {
                let c = page + le32(page + 8 + i * 4)
                let flags = le32(c + 8)
                let domain = cstr(c + le32(c + 16)), name = cstr(c + le32(c + 20)), path = cstr(c + le32(c + 24)), value = cstr(c + le32(c + 28))
                let expires = le64d(c + 40) + epoch2001, created = le64d(c + 48) + epoch2001
                if expires < now { continue }
                out.append((Cookie(host: domain, name: name, path: path, value: value, secure: flags & 1 != 0, httpOnly: flags & 4 != 0, sameSite: -1, expires: expires),
                            Date(timeIntervalSince1970: created)))
            }
            at = page + size
        }
        return out
    }

    static func sites(_ b: Browser, _ p: Profile) throws -> [Site] {
        if b.kind != .chromium {
            var count: [String: Int] = [:], last: [String: Date] = [:]
            for (c, used) in try plainCookies(b, p) {
                let s = site(of: c.host)
                count[s, default: 0] += 1
                if let used, used > (last[s] ?? .distantPast) { last[s] = used }
            }
            return count.map { Site(id: $0.key, cookies: $0.value, lastUsed: last[$0.key]) }.sorted { ($0.lastUsed ?? .distantPast) > ($1.lastUsed ?? .distantPast) }
        }
        let (db, dir) = try open(b, p)
        defer { close(db, dir) }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, "select host_key, last_access_utc from cookies", -1, &stmt, nil) == SQLITE_OK else { throw Failure.unreadable }
        defer { sqlite3_finalize(stmt) }
        var count: [String: Int] = [:], last: [String: Int64] = [:]
        while sqlite3_step(stmt) == SQLITE_ROW {
            let host = String(cString: sqlite3_column_text(stmt, 0)), t = sqlite3_column_int64(stmt, 1)
            let s = site(of: host)
            count[s, default: 0] += 1
            last[s] = max(last[s] ?? 0, t)
        }
        return count.map { Site(id: $0.key, cookies: $0.value, lastUsed: date(last[$0.key] ?? 0)) }
            .sorted { ($0.lastUsed ?? .distantPast) > ($1.lastUsed ?? .distantPast) }
    }

    /// The browser's cookie key: its password in the Keychain (macOS asks you), stretched as Chromium does.
    static func key(_ b: Browser) throws -> Data {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: b.keychain, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let password = item as? Data else { throw Failure.denied }
        return derive(password)
    }
    static func derive(_ password: Data, iterations: UInt32 = 1003) -> Data {
        var out = Data(count: 16)
        let salt = Array("saltysalt".utf8)
        _ = out.withUnsafeMutableBytes { o in password.withUnsafeBytes { p in
            CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), p.bindMemory(to: CChar.self).baseAddress, password.count, salt, salt.count,
                                 CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA1), iterations, o.bindMemory(to: UInt8.self).baseAddress, 16)
        } }
        return out
    }

    /// One cookie's value: "v10" + AES-128-CBC (IV of 16 spaces); newer browsers put SHA-256 of the host first.
    static func decrypt(_ blob: Data, key: Data, host: String) -> String? {
        guard blob.count > 3, blob.prefix(3) == Data("v10".utf8) else { return nil }
        let cipher = blob.dropFirst(3)
        let capacity = cipher.count + kCCBlockSizeAES128
        var out = Data(count: capacity)
        var moved = 0
        let iv = Data(repeating: 0x20, count: 16)
        let status = out.withUnsafeMutableBytes { o in cipher.withUnsafeBytes { c in key.withUnsafeBytes { k in iv.withUnsafeBytes { v in
            CCCrypt(CCOperation(kCCDecrypt), CCAlgorithm(kCCAlgorithmAES), CCOptions(kCCOptionPKCS7Padding), k.baseAddress, key.count, v.baseAddress,
                    c.baseAddress, cipher.count, o.baseAddress, capacity, &moved)
        } } } }
        guard status == kCCSuccess else { return nil }
        var plain = out.prefix(moved)
        if plain.count >= 32, plain.prefix(32) == Data(SHA256.hash(data: Data(host.utf8))) { plain = plain.dropFirst(32) }
        return String(data: plain, encoding: .utf8)
    }

    /// The cookies of the chosen sites, readable.
    static func cookies(_ b: Browser, _ p: Profile, sites chosen: Set<String>) throws -> [Cookie] {
        if b.kind != .chromium { return try plainCookies(b, p).map(\.0).filter { chosen.contains(site(of: $0.host)) } }
        let key = try key(b)
        let (db, dir) = try open(b, p)
        defer { close(db, dir) }
        var stmt: OpaquePointer?
        let sql = "select host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite, has_expires from cookies"
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { throw Failure.unreadable }
        defer { sqlite3_finalize(stmt) }
        var out: [Cookie] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            let host = String(cString: sqlite3_column_text(stmt, 0))
            guard chosen.contains(site(of: host)) else { continue }
            var value = String(cString: sqlite3_column_text(stmt, 2))
            if value.isEmpty, let bytes = sqlite3_column_blob(stmt, 3) {
                let blob = Data(bytes: bytes, count: Int(sqlite3_column_bytes(stmt, 3)))
                guard let v = decrypt(blob, key: key, host: host) else { continue }
                value = v
            }
            let expires = sqlite3_column_int(stmt, 9) == 1 ? date(sqlite3_column_int64(stmt, 5))?.timeIntervalSince1970 : nil
            if let expires, expires < Date().timeIntervalSince1970 { continue } // expired
            out.append(Cookie(host: host, name: String(cString: sqlite3_column_text(stmt, 1)), path: String(cString: sqlite3_column_text(stmt, 4)), value: value,
                              secure: sqlite3_column_int(stmt, 6) == 1, httpOnly: sqlite3_column_int(stmt, 7) == 1, sameSite: Int(sqlite3_column_int(stmt, 8)), expires: expires))
        }
        return out
    }

    /// As the DevTools protocol takes it (Storage.setCookies).
    static func cdp(_ c: Cookie) -> [String: Any] {
        let path = c.path.isEmpty ? "/" : c.path
        var d: [String: Any] = ["name": c.name, "value": c.value, "path": path, "secure": c.secure, "httpOnly": c.httpOnly]
        // ".site.com" is for the site and its subdomains; "app.site.com" only for that address (__Host- cookies need it so).
        if c.host.hasPrefix(".") { d["domain"] = c.host } else { d["url"] = "\(c.secure ? "https" : "http")://\(c.host)\(path)" }
        switch c.sameSite { case 0: d["sameSite"] = "None"; case 1: d["sameSite"] = "Lax"; case 2: d["sameSite"] = "Strict"; default: break }
        if let e = c.expires { d["expires"] = e }
        return d
    }

    /// À mão (Pessoa2, whose browser isn't on the list): a site opened in the browser of the Bots'
    /// computer (screen 1), where you sign in yourself; then keep() makes it every screen's login.
    @MainActor static func open(_ address: String, computer: ComputerModel) async throws {
        var text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.contains("://") { text = "https://" + text }
        guard let url = URL(string: text), url.host != nil else { throw Failure.computer("Esse endereço não parece um site.") }
        _ = try await browserSocket(computer: computer)
        var req = URLRequest(url: URL(string: "http://127.0.0.1:47222/json/new?\(url.absoluteString)")!)
        req.httpMethod = "PUT"
        guard (try? await URLSession.shared.data(for: req)) != nil else { throw Failure.computer("O navegador do computador dos Bots não abriu o site. Tente de novo.") }
    }

    /// Screen 1's browser running and reachable from this Mac; its DevTools address. Started the way
    /// botd starts it (a systemd service: a background job dies with the shell; and the pattern's [c]
    /// keeps pgrep from finding its own shell, which used to skip the start). A new user's computer
    /// has no browser open: this used to say "Não achei o navegador" (a test Mac).
    @MainActor static func browserSocket(computer: ComputerModel) async throws -> URL {
        guard await computer.awake() else { throw Failure.computer("O computador dos Bots não ligou. Ligue em Ajustes › Computador dos Bots e tente de novo.") }
        let started = await ComputerModel.shell(#"""
        test -x "$HOME/.local/bin/bots-browser" || { echo missing; exit 0; }
        pgrep -f '[c]hromium.*user-data-dir=[^ ]*\.bot-chrome( |$)' >/dev/null || sudo systemd-run --quiet --unit=bots-browser-1-$(date +%s) --uid=$(id -u) --gid=$(id -g) --setenv=DISPLAY=:1 --setenv=HOME=$HOME --setenv=BOTS_SCREEN=1 $HOME/.local/bin/bots-browser about:blank
        for i in $(seq 1 90); do curl -sf -m 2 http://127.0.0.1:9222/json/version >/dev/null && { echo up; exit 0; }; sleep 0.5; done; echo down
        """#)?.trimmingCharacters(in: .whitespacesAndNewlines)
        if started == "missing" { throw Failure.computer("O navegador do computador dos Bots não está instalado. Em Ajustes › Preparar este Mac, prepare o computador dos Bots de novo.") }
        if started != "up" { throw Failure.computer("O navegador do computador dos Bots não abriu (o computador pode estar lento). Espere um minuto e tente de novo.") }
        // Lima forwards the port once it sees the browser listening: a few seconds, on a slower Mac more.
        for _ in 0..<30 {
            var req = URLRequest(url: URL(string: "http://127.0.0.1:47222/json/version")!); req.timeoutInterval = 2
            if let info = try? await URLSession.shared.data(for: req).0,
               let obj = try? JSONSerialization.jsonObject(with: info) as? [String: Any],
               let ws = (obj["webSocketDebuggerUrl"] as? String).flatMap(URL.init(string:)) { return ws }
            try? await Task.sleep(for: .milliseconds(700))
        }
        throw Failure.computer("O navegador abriu no computador dos Bots, mas este Mac não conseguiu falar com ele. Reinicie o computador dos Bots em Ajustes e tente de novo.")
    }

    /// A cookie (a session token) you paste for a site, as if you had signed in there.
    static func token(site: String, name: String, value: String) -> Cookie? {
        let host = site.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: #"^https?://"#, with: "", options: .regularExpression)
            .components(separatedBy: "/")[0].lowercased()
        let n = name.trimmingCharacters(in: .whitespaces), v = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard host.contains("."), !n.isEmpty, !v.isEmpty else { return nil }
        return Cookie(host: host.hasPrefix("www.") ? "." + host.dropFirst(4) : "." + host, name: n, path: "/", value: v,
                      secure: true, httpOnly: true, sameSite: -1, expires: Date().addingTimeInterval(365 * 86_400).timeIntervalSince1970)
    }

    /// What screen 1's browser has now becomes the login every screen starts with.
    @MainActor static func keep(computer: ComputerModel) async throws { try await carry([], computer: computer) }

    /// Into the browser of the Bots' computer (screen 1), then shared with every screen.
    @MainActor static func carry(_ cookies: [Cookie], computer: ComputerModel) async throws {
        // Its browser has to be running to take them.
        let ws = try await browserSocket(computer: computer)
        let socket = URLSession.shared.webSocketTask(with: ws)
        socket.resume()
        defer { socket.cancel(with: .normalClosure, reason: nil) }
        func call(_ id: Int, _ method: String, _ params: [String: Any]) async throws {
            let msg = try JSONSerialization.data(withJSONObject: ["id": id, "method": method, "params": params])
            try await socket.send(.string(String(decoding: msg, as: UTF8.self)))
            while true {
                guard case .string(let text) = try await socket.receive(),
                      let answer = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any], answer["id"] as? Int == id else { continue }
                if let err = answer["error"] as? [String: Any] { throw Failure.computer("O navegador recusou: \(err["message"] as? String ?? "erro")") }
                return
            }
        }
        for (i, chunk) in stride(from: 0, to: cookies.count, by: 200).map({ Array(cookies[$0..<min($0 + 200, cookies.count)]) }).enumerated() {
            try await call(i + 1, "Storage.setCookies", ["cookies": chunk.map(cdp)])
        }
        // Closing the browser writes the cookies to disk; then they become the ones every screen starts with.
        try? await call(9999, "Browser.close", [:])
        try? await Task.sleep(for: .seconds(2))
        // Python's sqlite3 (a new computer has no sqlite3 program: the copy failed without a word).
        // Says whether it worked: the screen used to say "Pronto" when this copy had failed.
        let copied = await ComputerModel.shell(#"f="$HOME/.bot-chrome/Default/Cookies"; for i in 1 2 3 4 5; do [ -f "$f" ] && break; sleep 1; done; [ -f "$f" ] && mkdir -p "$HOME/.bot-logins" && python3 -c 'import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close()' "$f" "$HOME/.bot-logins/Cookies.new" && mv -f "$HOME/.bot-logins/Cookies.new" "$HOME/.bot-logins/Cookies" && echo copied"#)
        guard copied?.contains("copied") == true else {
            throw Failure.computer("Os logins entraram no navegador do computador dos Bots, mas não foram copiados para as outras telas. Tente de novo; se repetir, reinicie o computador dos Bots.")
        }
    }
}
#endif
