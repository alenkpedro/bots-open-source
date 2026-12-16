// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import Foundation
import Network
import CryptoKit
import AppKit

/// Signing in to Google with your own OAuth app (type "Desktop app"): the browser opens Google's
/// consent page, Google sends the code back to a one-time server on 127.0.0.1, and the code is
/// exchanged (with PKCE) for a refresh token. Everything stays on this Mac.
enum GoogleSignIn {
    /// `shared`: signed in through the project's own Google client (its secret stays in the
    /// google-oauth Edge Function), so there's no secret here and botd refreshes through it too.
    struct Credentials: Codable { let client_id: String; let client_secret: String; let refresh_token: String; let email: String?; var shared: Bool? = nil }
    /// What the token exchange answers (from Google, or from the google-oauth function).
    struct TokenAnswer: Decodable { let access_token: String?; let refresh_token: String?; let error: String?; let error_description: String? }
    enum Service: String, CaseIterable, Identifiable {
        case gmail, calendar, drive
        var id: String { rawValue }
        var label: String { switch self { case .gmail: "Gmail"; case .calendar: "Agenda"; case .drive: "Drive" } }
        var detail: String {
            switch self {
            case .gmail: "Ler, buscar e organizar e-mails (arquivar, marcar), salvar rascunhos. Nunca apaga"
            case .calendar: "Ver eventos e criar eventos com a sua aprovação"
            case .drive: "Buscar e ler arquivos"
            }
        }
        var scopes: [String] {
            switch self {
            // modify: organizing many e-mails at once (botd gmail-organize.ts); it can't delete for good.
            case .gmail: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.modify"]
            case .calendar: ["https://www.googleapis.com/auth/calendar.events"]
            case .drive: ["https://www.googleapis.com/auth/drive.readonly"]
            }
        }
    }

    enum Failure: LocalizedError {
        case cancelled, denied(String), noCode, exchange(String)
        var errorDescription: String? {
            switch self {
            case .cancelled: "O login demorou demais e foi cancelado. Tente de novo."
            case .denied(let why): "O Google não autorizou: \(why)."
            case .noCode: "O Google não devolveu o código de acesso. Tente de novo."
            case .exchange(let why): "Não deu para concluir o login: \(why)."
            }
        }
    }

    /// With your own Google Cloud client (ID and secret on this Mac).
    static func signIn(clientID: String, clientSecret: String, services: [Service]) async throws -> Credentials {
        let (refresh, email) = try await flow(clientID: clientID, services: services) { code, verifier, redirect in
            var req = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
            req.httpMethod = "POST"
            req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            req.httpBody = form(["client_id": clientID, "client_secret": clientSecret, "code": code, "code_verifier": verifier,
                                 "grant_type": "authorization_code", "redirect_uri": redirect])
            return try JSONDecoder().decode(TokenAnswer.self, from: try await URLSession.shared.data(for: req).0)
        }
        return Credentials(client_id: clientID, client_secret: clientSecret, refresh_token: refresh, email: email)
    }

    /// With the project's own Google client: no ID or secret to paste; the code is exchanged by the
    /// google-oauth Edge Function, which holds the secret.
    static func signInShared(store: SupabaseStore, clientID: String, services: [Service]) async throws -> Credentials {
        let (refresh, email) = try await flow(clientID: clientID, services: services) { code, verifier, redirect in
            try await store.googleOAuth(["action": "exchange", "code": code, "code_verifier": verifier, "redirect_uri": redirect])
        }
        return Credentials(client_id: clientID, client_secret: "", refresh_token: refresh, email: email, shared: true)
    }

    /// The browser part: Google's consent page, the code back on 127.0.0.1, then `exchange`.
    private static func flow(clientID: String, services: [Service],
                             exchange: (_ code: String, _ verifier: String, _ redirect: String) async throws -> TokenAnswer) async throws -> (String, String?) {
        let verifier = randomURLSafe(64)
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        let state = randomURLSafe(24)
        let receiver = try LoopbackReceiver()
        let port = try await receiver.start()
        defer { receiver.stop() }
        let redirect = "http://127.0.0.1:\(port)"

        var auth = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        auth.queryItems = [
            .init(name: "client_id", value: clientID), .init(name: "redirect_uri", value: redirect),
            .init(name: "response_type", value: "code"),
            .init(name: "scope", value: (["openid", "email"] + services.flatMap(\.scopes)).joined(separator: " ")),
            .init(name: "code_challenge", value: challenge), .init(name: "code_challenge_method", value: "S256"),
            .init(name: "access_type", value: "offline"), .init(name: "prompt", value: "consent"),
            .init(name: "state", value: state),
        ]
        guard let openURL = auth.url else { throw Failure.noCode }
        await MainActor.run { _ = NSWorkspace.shared.open(openURL) }

        let query = try await receiver.waitForRequest(timeout: 300, state: state)
        if let error = query["error"] { throw Failure.denied(error) }
        guard query["state"] == state, let code = query["code"] else { throw Failure.noCode }

        let token = try await exchange(code, verifier, redirect)
        guard let refresh = token.refresh_token, let access = token.access_token else {
            throw Failure.exchange(token.error_description ?? token.error ?? "resposta sem token")
        }
        var who = URLRequest(url: URL(string: "https://openidconnect.googleapis.com/v1/userinfo")!)
        who.setValue("Bearer \(access)", forHTTPHeaderField: "Authorization")
        struct Me: Decodable { let email: String? }
        let email = (try? JSONDecoder().decode(Me.self, from: try await URLSession.shared.data(for: who).0))?.email
        return (refresh, email)
    }

    private static func form(_ fields: [String: String]) -> Data {
        var allowed = CharacterSet.urlQueryAllowed; allowed.remove(charactersIn: "+&=")
        return Data(fields.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }.joined(separator: "&").utf8)
    }

    private static func randomURLSafe(_ count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return Data(bytes).base64URL
    }
}

extension Data {
    var base64URL: String { base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
}

#endif
