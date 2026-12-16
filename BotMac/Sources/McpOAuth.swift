// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import CryptoKit
#if os(macOS)
import AppKit
#endif

/// Signing in to an app's MCP server the way the MCP spec describes: find its login server
/// (/.well-known/…), register the Bots app there (Dynamic Client Registration, so you don't
/// create anything), open the browser for you to log in, take the code back on 127.0.0.1 and
/// exchange it (PKCE) for tokens. They stay on this Mac; botd renews them when they expire.
enum McpOAuth {
    /// What's kept in the connector's secret (JSON).
    struct Tokens: Codable {
        var access_token: String
        var refresh_token: String?
        var expires_at: Double?          // seconds since 1970
        var token_endpoint: String
        var client_id: String
        var client_secret: String?
        var resource: String
    }

    enum Failure: LocalizedError {
        case noLoginServer, noRegistration, registration(String), denied(String), noCode, exchange(String)
        var errorDescription: String? {
            switch self {
            case .noLoginServer: "Esse app não informa onde fazer login."
            case .noRegistration: "Esse app não deixa o Bots se registrar sozinho para o login."
            case .registration(let why) where why.lowercased().contains("not registered"):
                "Esse app só aceita o login de programas que ele já conhece, e o Bots não está na lista dele. Conecte com uma chave de API do app, se ele tiver."
            case .registration(let why): "O app recusou o registro do Bots: \(why)."
            case .denied(let why): "O login não foi autorizado: \(why)."
            case .noCode: "O app não devolveu o código de acesso. Tente de novo."
            case .exchange(let why): "Não deu para concluir o login: \(why)."
            }
        }
    }

    struct AuthServer: Decodable {
        let authorization_endpoint: String
        let token_endpoint: String
        let registration_endpoint: String?
        let scopes_supported: [String]?
    }

    /// `only`: the permissions to ask for (e.g. read-only), when the app shouldn't get all it offers.
    static func signIn(mcpURL: String, only: [String]? = nil) async throws -> Tokens {
        guard let resource = URL(string: mcpURL) else { throw Failure.noLoginServer }
        var (server, scopes) = try await discover(resource)
        if let only, !only.isEmpty { scopes = only }
        guard let registration = server.registration_endpoint.flatMap(URL.init(string:)) else { throw Failure.noRegistration }

        let verifier = random(64), state = random(24)
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URLEncoded
        func authURL(client: String, redirect: String, state: String) throws -> URL {
            // Addresses from the app's server: https (or this computer), and a bad one is an error, not a crash.
            guard var auth = URLComponents(string: server.authorization_endpoint), auth.url.map(McpOAuth.safe) == true else { throw Failure.noLoginServer }
            auth.queryItems = (auth.queryItems ?? []) + [
                .init(name: "response_type", value: "code"), .init(name: "client_id", value: client),
                .init(name: "redirect_uri", value: redirect), .init(name: "state", value: state),
                .init(name: "code_challenge", value: challenge), .init(name: "code_challenge_method", value: "S256"),
                .init(name: "resource", value: mcpURL),
            ] + (scopes.isEmpty ? [] : [.init(name: "scope", value: scopes.joined(separator: " "))])
            guard let url = auth.url else { throw Failure.noLoginServer }
            return url
        }

        // Where the login comes back. Each app accepts some addresses only: Stripe, Zapier, Airtable,
        // Mercado Livre… refuse the app's own (bots-app://), Calendly refuses this computer's 127.0.0.1
        // (only https). The next way is tried when an app refuses one (Alex, 20/10: "vários apps
        // para conectar dão erro"). The page is ours, on https: it passes the code on (Self.returnPage).
        let app = "\(SupabaseStore.authCallback.scheme!)://mcp-callback"
        let receiver = try LoopbackReceiver()
        let port = try await receiver.start()
        defer { receiver.stop() }
        #if os(macOS)
        let ways: [Way] = [.loopback, .page]
        #else
        let ways: [Way] = [.app, .loopback, .page]
        receiver.backTo = app   // the login sheet closes once the code reached the app
        #endif
        var chosen: (client: (id: String, secret: String?), redirect: String, way: Way)?
        var refused: Error = Failure.noRegistration
        for way in ways {
            let redirect = switch way { case .loopback: "http://127.0.0.1:\(port)/callback"; case .app: app; case .page: Self.returnPage }
            do { chosen = (try await register(at: registration, redirect: redirect), redirect, way); break } catch { refused = error }
        }
        guard let (client, redirect, way) = chosen else { throw refused }
        // Through the page, the state says where to: this computer's 127.0.0.1 (its port), else the app.
        let sent = way == .page && ways.first == .loopback ? "p\(port).\(state)" : state
        let openURL = try authURL(client: client.id, redirect: redirect, state: sent)
        #if os(macOS)
        await MainActor.run { _ = NSWorkspace.shared.open(openURL) }
        let query = try await receiver.waitForRequest(timeout: 300, state: sent)
        #else
        let query: [String: String]
        if way == .loopback {
            // The sheet loads 127.0.0.1, this app's receiver takes the code and sends the sheet back to the app.
            query = try await withThrowingTaskGroup(of: [String: String]?.self) { group in
                group.addTask { try await receiver.waitForRequest(timeout: 300, state: sent) }
                group.addTask { _ = try await OAuthBrowser.run(openURL); return nil }
                while let next = try await group.next() {
                    if let got = next { group.cancelAll(); return got }
                    // The sheet ended first (it went back to the app): the code is a moment away.
                    group.addTask { try await receiver.waitForRequest(timeout: 5, state: sent) }
                }
                throw Failure.noCode
            }
        } else {
            let back = try await OAuthBrowser.run(openURL)
            query = Dictionary((URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { a, _ in a }
        }
        #endif
        if let error = query["error"] { throw Failure.denied(query["error_description"] ?? error) }
        guard query["state"] == sent, let code = query["code"] else { throw Failure.noCode }

        var fields = ["grant_type": "authorization_code", "code": code, "redirect_uri": redirect, "code_verifier": verifier,
                      "client_id": client.id, "resource": mcpURL]
        if let secret = client.secret { fields["client_secret"] = secret }
        let token = try await post(server.token_endpoint, fields)
        guard let access = token.access_token else { throw Failure.exchange(token.error_description ?? token.error ?? "resposta sem token") }
        return Tokens(access_token: access, refresh_token: token.refresh_token,
                      expires_at: token.expires_in.map { Date().timeIntervalSince1970 + $0 },
                      token_endpoint: server.token_endpoint, client_id: client.id, client_secret: client.secret, resource: mcpURL)
    }

    /// How the login comes back to Bots.
    enum Way: Equatable { case loopback, app, page }
    /// Our https page for apps that only take https: it passes the code to 127.0.0.1 (state "p<port>.…")
    /// or to the app (site/oauth.html).
    static let returnPage = "https://updates.example.invalid/oauth.html"

    /// The login server: from the resource's metadata, else the server's own origin.
    static func discover(_ resource: URL) async throws -> (AuthServer, [String]) {
        guard let origin = URL(string: "\(resource.scheme ?? "https")://\(resource.host() ?? "")\(resource.port.map { ":\($0)" } ?? "")") else { throw Failure.noLoginServer }
        struct Protected: Decodable { let authorization_servers: [String]?; let scopes_supported: [String]? }
        var issuer = origin.absoluteString, scopes: [String] = []
        let path = resource.path == "/" ? "" : resource.path
        for candidate in ["/.well-known/oauth-protected-resource\(path)", "/.well-known/oauth-protected-resource"] {
            if let p: Protected = try? await get(origin.absoluteString + candidate) {
                if let first = p.authorization_servers?.first { issuer = first }
                scopes = p.scopes_supported ?? []
                break
            }
        }
        guard let issuerURL = URL(string: issuer) else { throw Failure.noLoginServer }
        let base = "\(issuerURL.scheme ?? "https")://\(issuerURL.host() ?? "")\(issuerURL.port.map { ":\($0)" } ?? "")"
        let ipath = issuerURL.path == "/" ? "" : issuerURL.path
        for candidate in ["\(base)/.well-known/oauth-authorization-server\(ipath)", "\(base)\(ipath)/.well-known/oauth-authorization-server",
                          "\(base)/.well-known/openid-configuration\(ipath)", "\(base)\(ipath)/.well-known/openid-configuration"] {
            if let s: AuthServer = try? await get(candidate) { return (s, scopes) }
        }
        throw Failure.noLoginServer
    }

    private static func register(at url: URL, redirect: String) async throws -> (id: String, secret: String?) {
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: [
            "client_name": "Bots", "redirect_uris": [redirect], "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"], "token_endpoint_auth_method": "none",
        ])
        let (data, response) = try await URLSession.shared.data(for: req)
        struct Reg: Decodable { let client_id: String?; let client_secret: String?; let error: String?; let error_description: String? }
        let reg = try? JSONDecoder().decode(Reg.self, from: data)
        guard let id = reg?.client_id else {
            throw Failure.registration(reg?.error_description ?? reg?.error ?? "HTTP \((response as? HTTPURLResponse)?.statusCode ?? 0)")
        }
        return (id, reg?.client_secret)
    }

    struct TokenResponse: Decodable {
        let access_token: String?; let refresh_token: String?; let expires_in: Double?
        let error: String?; let error_description: String?
    }

    /// https, or http only to this computer (a server you run yourself).
    static func safe(_ url: URL) -> Bool {
        url.scheme == "https" || (url.scheme == "http" && ["localhost", "127.0.0.1", "::1"].contains(url.host() ?? ""))
    }

    private static func post(_ url: String, _ fields: [String: String]) async throws -> TokenResponse {
        guard let target = URL(string: url), safe(target) else { throw Failure.exchange("o endereço de login do app é inválido") }
        var req = URLRequest(url: target)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        var allowed = CharacterSet.urlQueryAllowed; allowed.remove(charactersIn: "+&=:/")
        req.httpBody = Data(fields.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }.joined(separator: "&").utf8)
        let (data, _) = try await URLSession.shared.data(for: req)
        return try JSONDecoder().decode(TokenResponse.self, from: data)
    }

    private static func get<T: Decodable>(_ url: String) async throws -> T {
        guard let u = URL(string: url) else { throw Failure.noLoginServer }
        var req = URLRequest(url: u); req.timeoutInterval = 10
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: req)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure.noLoginServer }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private static func random(_ count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return Data(bytes).base64URLEncoded
    }
}

private extension Data {
    var base64URLEncoded: String { base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
}
