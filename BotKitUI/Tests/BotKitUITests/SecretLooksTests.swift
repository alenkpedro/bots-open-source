// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
@testable import BotKitUI

/// The composer's "isso parece uma chave": keys yes, ordinary text and links no.
@Test func keysAreSeen() {
    #expect(SecretLooks.key(in: "minha chave é sk-proj-abcdEFGH1234ijklMNOP5678"))
    #expect(SecretLooks.key(in: "ghp_abcdefghijklmnopqrstuvwxyz0123"))
    #expect(SecretLooks.key(in: "AIzaSyD-abcdefghijklmnopqrstuvwxyz12345"))
    #expect(SecretLooks.key(in: "token: 9fA3kLm2Qx7Vb1Nc8Rt4Yw6Ze0Ps5Hd3"))
}

@Test func textAndLinksAreNot() {
    #expect(!SecretLooks.key(in: "manda pro Pessoa2 que amanhã eu chego às 10"))
    #expect(!SecretLooks.key(in: "https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/view"))
    #expect(!SecretLooks.key(in: "o arquivo 2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae"))
    #expect(!SecretLooks.key(in: "inconstitucionalissimamentedemaisdetudoissoaqui"))
}
