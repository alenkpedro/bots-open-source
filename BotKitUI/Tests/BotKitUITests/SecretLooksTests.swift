// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
@testable import BotKitUI

/// The composer's "isso parece uma chave": keys yes, ordinary text and links no.
@Test func keysAreSeen() {
    // Synthetic values exercise each prefix without embedding credential-shaped literals.
    let letters = String(repeating: "x", count: 35)
    #expect(SecretLooks.key(in: "minha chave é sk-proj-" + letters))
    #expect(SecretLooks.key(in: "ghp_" + letters))
    #expect(SecretLooks.key(in: "AIza" + letters))
    #expect(!SecretLooks.key(in: "AIza" + String(letters.prefix(29))))
    #expect(SecretLooks.key(in: "token: " + String(repeating: "Abc9", count: 8)))
}

@Test func textAndLinksAreNot() {
    #expect(!SecretLooks.key(in: "manda pro Pessoa2 que amanhã eu chego às 10"))
    #expect(!SecretLooks.key(in: "https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/view"))
    #expect(!SecretLooks.key(in: "o arquivo 2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae"))
    #expect(!SecretLooks.key(in: "inconstitucionalissimamentedemaisdetudoissoaqui"))
}
