// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import BotKitUI

/// The catalog from the site: adds, replaces and hides apps without a new version of Bots.
final class RemoteCatalogTests: XCTestCase {
    func testSiteCatalogAddsReplacesAndHides() throws {
        let json = #"""
        { "apps": [
          { "id": "novo", "name": "Novo", "category": "Produtividade", "blurb": "Um app novo.", "domain": "novo.app",
            "url": "https://mcp.novo.app/mcp", "login": true,
            "skills": [{ "slug": "novo-hoje", "name": "Novo hoje", "when": "o que tem no Novo", "steps": ["Liste.", "Resuma."] }] },
          { "id": "trello", "name": "Trello", "category": "Produtividade", "blurb": "Trocado pelo site.", "url": "https://mcp.trello.com/v2", "login": true },
          { "id": "linear", "hidden": true },
          { "id": "com-chave", "name": "Com chave", "category": "Código", "blurb": "Pede uma chave.", "url": "https://x.dev/mcp",
            "token": { "label": "Chave da API", "help": "https://x.dev/keys" }, "header": "x-api-key", "prefix": "" },
          { "id": "local", "name": "Local", "category": "Código", "blurb": "Roda no Mac.", "npx": ["-y", "pacote-mcp"], "env": "LOCAL_KEY" },
          { "id": "quebrado", "name": "Sem endereço", "category": "Código", "blurb": "Nada para ligar." }
        ] }
        """#
        let entries = try XCTUnwrap(RemoteCatalog.decode(Data(json.utf8)))
        let all = RemoteCatalog.merge(CatalogConnector.builtIn, entries)
        let ids = all.map(\.id)

        let novo = try XCTUnwrap(all.first { $0.id == "novo" })
        XCTAssertTrue(novo.isLogin)
        XCTAssertEqual(novo.config["url"]?.string, "https://mcp.novo.app/mcp")
        XCTAssertEqual(novo.skills.first?.instructions, "1. Liste.\n2. Resuma.")
        XCTAssertEqual(ids.last, "local", "new apps go at the end, in the site's order")

        XCTAssertEqual(all.first { $0.id == "trello" }?.config["url"]?.string, "https://mcp.trello.com/v2")
        XCTAssertEqual(ids.firstIndex(of: "trello"), CatalogConnector.builtIn.firstIndex { $0.id == "trello" }, "a replaced app keeps its place")
        XCTAssertFalse(ids.contains("linear"))
        XCTAssertFalse(ids.contains("quebrado"), "an app with nothing to connect to is left out")

        let key = try XCTUnwrap(all.first { $0.id == "com-chave" })
        XCTAssertEqual(key.tokenLabel, "Chave da API")
        XCTAssertEqual(key.config["secret"]?.object?["name"]?.string, "x-api-key")
        XCTAssertEqual(all.first { $0.id == "local" }?.config["command"]?.string, "npx")
    }

    func testNoSiteCatalogKeepsTheBuiltInOnes() {
        XCTAssertEqual(RemoteCatalog.merge(CatalogConnector.builtIn, []).map(\.id), CatalogConnector.builtIn.map(\.id))
        XCTAssertNil(RemoteCatalog.decode(Data("nope".utf8)))
    }
}
