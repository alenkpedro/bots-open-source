// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// "Enviar feedback" with the agent's log: nothing secret may go along.
final class LogScrubberTests: XCTestCase {
    func testSecretsAreRemovedAndTheRestStays() {
        let log = """
        [08:12] conectado como ana@exemplo.com
        token=abc123def456 renovado; password: "hunter2"
        Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N
        chave sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 e ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789
        {"refresh_token": "v1.Mr5nQ8dT", "client_secret": "GOCSPX-abcdef"}
        hash 4f6a1c0e9b2d7a8c3e5f6a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d
        erro: realtime desconectou (timeout)
        """
        let out = LogScrubber.scrub(log)
        for secret in ["abc123def456", "hunter2", "eyJhbGci", "sk-ant-api03", "ghp_ABCD", "v1.Mr5nQ8dT", "GOCSPX", "4f6a1c0e9b2d7a8c3e5f"] {
            XCTAssertFalse(out.contains(secret), "\(secret) passou")
        }
        XCTAssertTrue(out.contains("ana@exemplo.com"))
        XCTAssertTrue(out.contains("erro: realtime desconectou (timeout)"))
        XCTAssertTrue(out.contains("token=[removido] renovado"))
    }

    func testTailStartsAtAWholeLineAndKeepsTheEnd() {
        let log = (1...5000).map { "linha \($0) com algum texto" }.joined(separator: "\n")
        let t = LogScrubber.tail(log, limit: 1000)
        XCTAssertLessThanOrEqual(t.count, 1000)
        XCTAssertTrue(t.hasPrefix("linha "))
        XCTAssertTrue(t.hasSuffix("linha 5000 com algum texto"))
    }
}
