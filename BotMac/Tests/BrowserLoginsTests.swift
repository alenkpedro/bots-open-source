// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import SQLite3
import CommonCrypto
import CryptoKit

/// Your browser's logins, read the way Chromium writes them — with made-up cookies, never yours.
final class BrowserLoginsTests: XCTestCase {
    func encrypt(_ plain: Data, key: Data) -> Data {
        var out = Data(count: plain.count + kCCBlockSizeAES128); let cap = out.count; var moved = 0
        let iv = Data(repeating: 0x20, count: 16)
        _ = out.withUnsafeMutableBytes { o in plain.withUnsafeBytes { p in key.withUnsafeBytes { k in iv.withUnsafeBytes { v in
            CCCrypt(CCOperation(kCCEncrypt), CCAlgorithm(kCCAlgorithmAES), CCOptions(kCCOptionPKCS7Padding), k.baseAddress, key.count, v.baseAddress, p.baseAddress, plain.count, o.baseAddress, cap, &moved)
        } } } }
        return Data("v10".utf8) + out.prefix(moved)
    }

    func testSitesGroupSubdomainsAndKeepCountryDomains() {
        XCTAssertEqual(BrowserLogins.site(of: ".mail.google.com"), "google.com")
        XCTAssertEqual(BrowserLogins.site(of: "app.frame.io"), "frame.io")
        XCTAssertEqual(BrowserLogins.site(of: "www.mercadolivre.com.br"), "mercadolivre.com.br")
        XCTAssertEqual(BrowserLogins.site(of: "monday.com"), "monday.com")
    }

    func testDecryptsOldAndNewChromiumValues() {
        let key = BrowserLogins.derive(Data("senha-de-teste".utf8))
        XCTAssertEqual(BrowserLogins.decrypt(encrypt(Data("abc123".utf8), key: key), key: key, host: ".frame.io"), "abc123")
        // Newer browsers put SHA-256 of the host in front of the value.
        let withHash = Data(SHA256.hash(data: Data(".frame.io".utf8))) + Data("token-novo".utf8)
        XCTAssertEqual(BrowserLogins.decrypt(encrypt(withHash, key: key), key: key, host: ".frame.io"), "token-novo")
        XCTAssertNil(BrowserLogins.decrypt(Data("x".utf8), key: key, host: "a"))
    }

    func testHostOnlyCookiesGoByAddress() {
        let host = BrowserLogins.cdp(.init(host: "app.frame.io", name: "__Host-s", path: "/", value: "v", secure: true, httpOnly: true, sameSite: 1, expires: nil))
        XCTAssertEqual(host["url"] as? String, "https://app.frame.io/"); XCTAssertNil(host["domain"])
        let domain = BrowserLogins.cdp(.init(host: ".frame.io", name: "s", path: "/", value: "v", secure: true, httpOnly: false, sameSite: 0, expires: 2e9))
        XCTAssertEqual(domain["domain"] as? String, ".frame.io"); XCTAssertEqual(domain["sameSite"] as? String, "None")
    }

    func testListsSitesFromAFakeProfile() throws {
        let home = FileManager.default.temporaryDirectory.appending(path: "fakebrowser-\(UUID().uuidString)")
        let profileDir = home.appending(path: "Default")
        try FileManager.default.createDirectory(at: profileDir, withIntermediateDirectories: true)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(profileDir.appending(path: "Cookies").path, &db), SQLITE_OK)
        sqlite3_exec(db, "create table cookies (host_key text, name text, value text, encrypted_value blob, path text, expires_utc int, is_secure int, is_httponly int, samesite int, has_expires int, last_access_utc int);"
                     + "insert into cookies values ('.frame.io','a','1',x'','/',0,1,1,0,0,13300000000000000);"
                     + "insert into cookies values ('app.frame.io','b','2',x'','/',0,1,1,0,0,13300000000000001);"
                     + "insert into cookies values ('.monday.com','c','3',x'','/',0,1,1,0,0,13200000000000000);", nil, nil, nil)
        sqlite3_close(db)
        // `sites` reads <root>/<profile>/Cookies; point a profile at the fake folder through its id.
        let sites = try BrowserLogins.sites(BrowserLogins.Browser(id: "t", name: "T", folder: "../../../../../../../../.." + home.path, keychain: ""), .init(id: "Default", name: "Default"))
        XCTAssertEqual(sites.map(\.id), ["frame.io", "monday.com"])
        XCTAssertEqual(sites.first?.cookies, 2)
    }

    func testReadsFirefoxCookies() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "ff-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(dir.appending(path: "cookies.sqlite").path, &db), SQLITE_OK)
        let future = Int(Date().timeIntervalSince1970) + 86_400
        sqlite3_exec(db, "create table moz_cookies (host text, name text, value text, path text, expiry int, isSecure int, isHttpOnly int, sameSite int, lastAccessed int);"
                     + "insert into moz_cookies values ('.frame.io','s','abc','/',\(future),1,1,1,1760000000000000);"
                     + "insert into moz_cookies values ('old.com','s','x','/',1000,0,0,0,0);", nil, nil, nil)
        sqlite3_close(db)
        let got = try BrowserLogins.firefoxCookies(dir.appending(path: "cookies.sqlite"))
        XCTAssertEqual(got.map(\.0.host), [".frame.io"], "expired ones are left out")
        XCTAssertEqual(got.first?.0.value, "abc"); XCTAssertEqual(got.first?.0.sameSite, 1)
    }

    func testReadsSafariBinaryCookies() throws {
        // One page with one cookie, built the way Safari writes it.
        func le32(_ v: Int) -> [UInt8] { [UInt8(v & 255), UInt8(v >> 8 & 255), UInt8(v >> 16 & 255), UInt8(v >> 24 & 255)] }
        func be32(_ v: Int) -> [UInt8] { le32(v).reversed() }
        func le64d(_ d: Double) -> [UInt8] { (0..<8).map { UInt8(d.bitPattern >> (8 * UInt64($0)) & 255) } }
        let strings = [".monday.com", "sid", "/", "valor"].map { Array($0.utf8) + [0] }
        var offs: [Int] = [], at = 56
        for s in strings { offs.append(at); at += s.count }
        let expires = Date().timeIntervalSince1970 + 86_400 - 978_307_200
        var cookie = le32(at) + le32(0) + le32(5) + le32(0) + le32(offs[0]) + le32(offs[1]) + le32(offs[2]) + le32(offs[3]) + le32(0) + le32(0) + le64d(expires) + le64d(700_000_000)
        cookie += strings.flatMap { $0 }
        var page = [0, 0, 1, 0] + le32(1) + le32(16) + le32(0)
        page = page.map { UInt8($0) } + cookie
        let file = Array("cook".utf8) + be32(1) + be32(page.count) + page + [0, 0, 0, 0, 0, 0, 0, 0]
        let got = try BrowserLogins.safariCookies(Data(file))
        XCTAssertEqual(got.count, 1)
        XCTAssertEqual(got[0].0.host, ".monday.com"); XCTAssertEqual(got[0].0.name, "sid"); XCTAssertEqual(got[0].0.value, "valor")
        XCTAssertTrue(got[0].0.secure); XCTAssertTrue(got[0].0.httpOnly)
    }

    /// À mão: a token pasted for a site becomes its session cookie, for the site and its subdomains.
    func testPastedToken() {
        let c = BrowserLogins.token(site: "https://www.notion.so/minha-pagina", name: " token_v2 ", value: "abc\n")
        XCTAssertEqual(c?.host, ".notion.so"); XCTAssertEqual(c?.name, "token_v2"); XCTAssertEqual(c?.value, "abc")
        XCTAssertEqual(c?.path, "/"); XCTAssertTrue(c?.secure == true)
        XCTAssertNil(BrowserLogins.token(site: "notion", name: "a", value: "b"), "not a site")
        XCTAssertNil(BrowserLogins.token(site: "notion.so", name: "", value: "b"))
    }
}
