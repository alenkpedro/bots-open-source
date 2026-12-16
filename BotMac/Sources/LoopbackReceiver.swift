// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Network

// Mac and iPhone (an app's login that only comes back to 127.0.0.1, like Mercado Livre's): moved out
// of GoogleSignIn.swift, which is Mac-only.

/// A one-request HTTP server on 127.0.0.1, for the OAuth redirect.
final class LoopbackReceiver: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "bots.google.loopback")
    private var ready: CheckedContinuation<UInt16, Error>?
    private var got: CheckedContinuation<[String: String], Error>?
    private var result: [String: String]?
    /// The sign-in's own state: any other request to this port (another page, a stale tab) is ignored
    /// instead of taking the place of the real answer.
    private var expected: String?
    /// The iPhone: where the page sends the login sheet once the code is here (it closes on that address).
    var backTo: String?

    init() throws {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: params)
    }

    func start() async throws -> UInt16 {
        try await withCheckedThrowingContinuation { c in
            ready = c
            listener.stateUpdateHandler = { [weak self] state in
                guard let self else { return }
                switch state {
                case .ready: if let p = self.listener.port?.rawValue { self.ready?.resume(returning: p); self.ready = nil }
                case .failed(let e): self.ready?.resume(throwing: e); self.ready = nil
                case .cancelled: self.ready?.resume(throwing: CancellationError()); self.ready = nil   // stopped before it was ready
                default: break
                }
            }
            listener.newConnectionHandler = { [weak self] conn in self?.handle(conn) }
            listener.start(queue: queue)
        }
    }

    func waitForRequest(timeout: TimeInterval, state: String? = nil) async throws -> [String: String] {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { c in
                queue.async {
                    self.expected = state
                    if let r = self.result {
                        if state == nil || r["state"] == state { c.resume(returning: r); return }
                        self.result = nil   // came before we knew what to expect, and wasn't it
                    }
                    self.got = c
                    self.queue.asyncAfter(deadline: .now() + timeout) {
                        self.got?.resume(throwing: CancellationError()); self.got = nil
                    }
                }
            }
        } onCancel: {
            // The sign-in was closed: stop waiting now, not after five minutes.
            queue.async { self.got?.resume(throwing: CancellationError()); self.got = nil }
        }
    }

    func stop() { listener.cancel() }

    private func handle(_ conn: NWConnection) {
        conn.start(queue: queue)
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, _, _ in
            guard let self else { return }
            let head = String(decoding: data ?? Data(), as: UTF8.self).split(separator: "\r\n").first ?? ""
            let path = head.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
            var query: [String: String] = [:]
            for item in URLComponents(string: "http://x\(path)")?.queryItems ?? [] { query[item.name] = item.value }
            let isOAuth = query["code"] != nil || query["error"] != nil
            let page = isOAuth ? (self.backTo.map { "<!doctype html><meta http-equiv=\"refresh\" content=\"0;url=\($0)\"><a href=\"\($0)\">Voltar ao Bots</a>" }
                                  ?? Self.donePage(ok: query["error"] == nil)) : "<html><body></body></html>"
            let response = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(page.utf8.count)\r\nConnection: close\r\n\r\n\(page)"
            conn.send(content: Data(response.utf8), completion: .contentProcessed { _ in conn.cancel() })
            guard isOAuth, self.result == nil else { return }
            if let expected = self.expected, query["state"] != expected { return }
            self.result = query
            self.got?.resume(returning: query); self.got = nil
        }
    }

    /// The page the browser lands on after Google: the app's look, light or dark, and a button back to Bots.
    static func donePage(ok: Bool) -> String {
        let title = ok ? "Google conectado" : "Não deu certo"
        let text = ok ? "Pode fechar esta aba. O Bots já está usando a sua conta do Google."
                      : "O Google não autorizou o acesso. Volte ao Bots e tente de novo."
        return """
        <!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>\(title) · Bots</title><style>
        :root{--bg:#f5f5f5;--card:#fff;--line:#e2e2e2;--text:#171717;--muted:#555;--accent:#2f5bd3;--on:#fff;--ok:#18794e;--bad:#c62828}
        @media (prefers-color-scheme:dark){:root{--bg:#101010;--card:#1c1c1c;--line:#2e2e2e;--text:#ececec;--muted:#a3a3a3;--accent:#7aa2ff;--on:#0b0f1a;--ok:#4ade80;--bad:#ff6b6b}}
        *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:16px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;padding:16px}
        .card{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:40px 32px 32px;text-align:center}
        img{width:76px;height:76px;display:block;margin:0 auto 20px}
        h1{font-size:23px;line-height:1.25;font-weight:600;letter-spacing:-.3px;margin:0 0 8px;display:flex;gap:8px;align-items:center;justify-content:center}
        .dot{width:10px;height:10px;border-radius:50%;background:\(ok ? "var(--ok)" : "var(--bad)")}
        p{color:var(--muted);margin:0 0 24px}
        a.btn{display:inline-block;background:var(--accent);color:var(--on);text-decoration:none;font-weight:600;padding:12px 26px;border-radius:12px}
        </style></head><body><main class="card">
        <img src="https://updates.example.invalid/updates/icon.png" alt="">
        <h1><span class="dot"></span>\(title)</h1><p>\(text)</p>
        <a class="btn" href="bots-app://">Voltar ao Bots</a>
        </main></body></html>
        """
    }
}
