// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import CryptoKit

/// Unlocking a device with another (KeyHandoff, Alex 29/10): the QR carries what's needed, and only the screen
/// that made the request can open the key; another screen, or the server seeing the bytes, gets nothing.
final class KeyHandoffTests: XCTestCase {
    func testOnlyTheRequestingScreenOpensTheKey() throws {
        let account = SymmetricKey(size: .bits256)
        let lockScreen = KeyHandoff.newRequest(), other = KeyHandoff.newRequest()
        let scanned = try XCTUnwrap(KeyHandoff.parse(lockScreen.qr))
        XCTAssertEqual(scanned.id, lockScreen.id)
        let sealed = try KeyHandoff.seal(account, to: scanned.publicKey)
        let opened = try XCTUnwrap(KeyHandoff.open(sealed, with: lockScreen.privateKey))
        XCTAssertEqual(E2E.keyData(opened), E2E.keyData(account))
        XCTAssertNil(KeyHandoff.open(sealed, with: other.privateKey), "another screen can't open it")
        XCTAssertFalse(sealed.contains(E2E.keyData(account).base64EncodedString()), "the key never travels in the clear")
        XCTAssertNil(KeyHandoff.parse("bots-key:ABCD"), "the recovery-code QR isn't a handoff")
        XCTAssertNil(KeyHandoff.open("bm90IGEga2V5", with: lockScreen.privateKey))
    }
}
