// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import Foundation
import AppKit

/// Signing in to Frame.io (V4, Adobe's sign-in) with your own Adobe app (an "OAuth Web App"
/// credential with the Frame.io API). Adobe only sends the code back to an https address, so it
/// goes to a small page on the Bots site, which hands it to the app (bots-app://frameio-callback).
/// The code is exchanged here, on this Mac, for a refresh token; botd uses it from then on.
enum FrameioSignIn {
    struct Credentials: Codable { let client_id: String; let client_secret: String; let refresh_token: String; var email: String? = nil }
    // Stays on github.io (the site also lives on updates.example.invalid): each person put this exact address
    // in their own Adobe app, and changing it would break their next sign-in.
    static let redirect = "https://updates.example.invalid/bots/frameio.html"
    static let scopes = "openid,email,profile,offline_access,additional_info.roles"

    enum Failure: LocalizedError {
        case cancelled, denied(String), exchange(String)
        var errorDescription: String? {
            switch self {
            case .cancelled: "O login demorou demais e foi cancelado. Tente de novo."
            case .denied(let why): "A Adobe não autorizou: \(why)."
            case .exchange(let why): "Não deu para concluir o login: \(why)."
            }
        }
    }

    @MainActor private static var waiting: (state: String, done: CheckedContinuation<URL, Error>)?

    /// The page sent the browser back to the app: the sign-in that's waiting takes it.
    @MainActor static func finish(_ url: URL) {
        guard let w = waiting, URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "state" })?.value == w.state else { return }
        waiting = nil
        w.done.resume(returning: url)
    }

    @MainActor static func signIn(clientID: String, clientSecret: String) async throws -> Credentials {
        let state = UUID().uuidString
        var auth = URLComponents(string: "https://ims-na1.adobelogin.com/ims/authorize/v2")!
        auth.queryItems = [
            .init(name: "client_id", value: clientID), .init(name: "redirect_uri", value: redirect),
            .init(name: "scope", value: scopes), .init(name: "response_type", value: "code"), .init(name: "state", value: state),
        ]
        if let old = waiting { waiting = nil; old.done.resume(throwing: Failure.cancelled) }
        let back: URL = try await withCheckedThrowingContinuation { c in
            waiting = (state, c)
            NSWorkspace.shared.open(auth.url!)
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 600_000_000_000)
                if waiting?.state == state { waiting = nil; c.resume(throwing: Failure.cancelled) }
            }
        }
        let items = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let e = items.first(where: { $0.name == "error" })?.value {
            throw Failure.denied(items.first(where: { $0.name == "error_description" })?.value ?? e)
        }
        guard let code = items.first(where: { $0.name == "code" })?.value else { throw Failure.denied("sem código") }

        var req = URLRequest(url: URL(string: "https://ims-na1.adobelogin.com/ims/token/v3")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var form = URLComponents()
        form.queryItems = [.init(name: "grant_type", value: "authorization_code"), .init(name: "client_id", value: clientID),
                           .init(name: "client_secret", value: clientSecret), .init(name: "code", value: code)]
        req.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        struct Answer: Decodable { let access_token: String?; let refresh_token: String?; let error: String?; let error_description: String? }
        let answer = try JSONDecoder().decode(Answer.self, from: try await URLSession.shared.data(for: req).0)
        guard let refresh = answer.refresh_token, let access = answer.access_token else {
            throw Failure.exchange(answer.error_description ?? answer.error ?? "a Adobe não devolveu o acesso (o app tem o escopo offline_access?)")
        }
        return Credentials(client_id: clientID, client_secret: clientSecret, refresh_token: refresh, email: await email(access))
    }

    /// Who signed in, for the connector's line ("Conta: …"). Best effort.
    private static func email(_ token: String) async -> String? {
        var req = URLRequest(url: URL(string: "https://ims-na1.adobelogin.com/ims/userinfo/v2")!)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let data = try? await URLSession.shared.data(for: req).0,
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return obj["email"] as? String
    }
}
#endif
