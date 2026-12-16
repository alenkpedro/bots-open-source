// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
@testable import BotKitUI

// Number columns in chat tables (Grok Bot 0.75.2, Alex 26/10): to the right, decimals lined up, the "Total" row apart.
@Test func numberColumnsAndDecimals() {
    let header = ["Loja", "Preço", "Nota"]
    let rows = [["Mercado Livre", "R$ 1.264,90", "4,5"], ["Magalu", "R$ 1.837", "4"], ["Total", "R$ 3.101,90", "—"]]
    #expect(TableNumbers.columns(header: header, rows: rows) == [1, 2])
    #expect(TableNumbers.fractionDigits("R$ 1.264,90") == 2)
    #expect(TableNumbers.fractionDigits("1.500") == 0)
    #expect(TableNumbers.fractionDigits("1.5") == 1)
    #expect(TableNumbers.padded("R$ 1.837", to: 2) == "R$ 1.837\u{2008}\u{2007}\u{2007}")
    #expect(TableNumbers.padded("12%", to: 1) == "12\u{2008}\u{2007}%")
    #expect(TableNumbers.padded("Magalu", to: 2) == "Magalu")
    #expect(TableNumbers.isTotal("**Total**"))
    #expect(!TableNumbers.columns(header: ["a", "b"], rows: [["x", "12 lojas"], ["y", "3"]]).contains(1))
}
