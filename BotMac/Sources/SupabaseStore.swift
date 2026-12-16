// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import CryptoKit
import Foundation
import UniformTypeIdentifiers
import Supabase
import BotKitUI
import AuthenticationServices
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The account: signing in at the central point (central/, Cloudflare), the same for the Mac and the iPhone. The data
/// isn't there: it lives in botd's database on the person's computer (botd/src/bolso), reached with a session of its
/// own (LocalServer on the Mac, MacLink on the iPhone). LocalBotdStore doesn't need an account.
protocol AccountStore: AnyObject, Sendable {
    /// A central session is kept on this device (no network asked).
    func isSignedIn() async -> Bool
    /// The signed-in account's e-mail, for the settings screen.
    func email() async -> String?
    /// A 6-digit code by e-mail: signs in, or makes the account the first time.
    func sendCode(to email: String) async throws
    func verify(email: String, code: String) async throws
    /// Back from Google or GitHub in the browser (bots-app://auth-callback?code=…, PKCE).
    func signIn(fromCallback url: URL) async throws
    func signOut() async throws
    func deleteAccount() async throws
    /// This iPhone's push token (APNs), so the "push" function can reach it when it's locked.
    func registerPushToken(_ token: String) async throws
    /// The sign-in services turned on in the project ("google", "github"), in that order.
    func providers() async -> [String]
    /// Signs in with one of them, in a browser sheet that comes back to the app.
    func signIn(with provider: String) async throws
    /// Your profile (name, picture), with what the sign-in service knows to start from.
    func profile() async throws -> UserProfile
    func saveProfile(_ profile: UserProfile) async throws
    /// This account's access: "approved", "pending" or "denied" ("approved" where there's no list yet).
    func accessStatus() async -> String
    /// Whether this account decides who gets in.
    func isAccessAdmin() async -> Bool
    /// Features the admin turned on for this account (access.features, migration 40): "plugins"…
    func myFeatures() async -> [String]
    /// Accounts waiting for (or refused) access, newest first; only the admin gets any.
    func accessRequests() async throws -> [AccessRequest]
    func decideAccess(userId: String, approve: Bool) async throws
    /// End-to-end encryption: the account's key proof (a sealed known text), nil when it's off.
    func e2eCheck() async throws -> String?
    /// Turning it on: stores the proof of the new key.
    func setE2ECheck(_ check: String) async throws
    /// "Sugerir uma ideia": goes to roadmap_ideas, which the admin board on the site reads.
    func suggestIdea(_ text: String) async throws
    /// "Enviar feedback": the text and, if the person chose, the end of the agent's log (already scrubbed).
    func sendFeedback(_ text: String, logs: String?) async throws
    /// The same with a picture of the screen (a JPEG, "Relatar um problema" on the iPhone). True when the
    /// picture went too; false when the database can't take it yet (migration 43), and the text went alone.
    func sendFeedback(_ text: String, logs: String?, screenshot: Data?) async throws -> Bool
    /// This device's app version and "last opened", for the admin panel (one row per person and device).
    func reportInstall() async
    /// The notices for everyone who tests that are on now, newest first.
    func announcements() async -> [Announcement]
    /// A crash or hang from MetricKit (Diagnostics.swift), for the admin panel's "Travamentos".
    func sendCrashReport(_ report: CrashReport) async throws
}

extension AccountStore {
    func myFeatures() async -> [String] { [] }
}

/// A notice from the admin panel ("Versões e avisos"), shown once in the app while it's on.
struct Announcement: Identifiable, Hashable, Sendable, Decodable {
    let id: String; let title: String; let body: String; let link: String?
}

/// Which device and version is talking, for app_installs and feedback.
enum AppInstall {
    static var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?" }
    static var device: String {
        #if os(macOS)
        "macos"
        #else
        "ios"
        #endif
    }
    static var system: String {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        #if os(macOS)
        return "macOS \(v.majorVersion).\(v.minorVersion)"
        #else
        return "iOS \(v.majorVersion).\(v.minorVersion)"
        #endif
    }
}

/// Someone who signed up and is waiting for you to let them in.
struct AccessRequest: Identifiable, Hashable, Sendable {
    let id: String; let email: String?; let name: String?; let status: String; let requestedAt: Date
}

/// The data layer for the Mac and the iPhone, in Supabase's shape: botd's database on the person's computer
/// (botd/src/bolso) answers the same way, so the screens didn't change. The account is the central point's
/// (`central`); the data, this Mac's database (LocalServer) or, on the iPhone, the paired computer's through the
/// bridge (MacLink), each with a session of its own (a 0600 file, see FileSessionStorage).
final class SupabaseStore: DataStore, AccountStore, @unchecked Sendable {
    /// Where the data is. Set when the computer's database is ready (useData); until then, a connection that goes
    /// nowhere, so nothing is read from or written to any server.
    private let dataLock = NSLock()
    private var dataClient: SupabaseClient
    private var dataBase: URL?
    private var dataKey: String?
    private var client: SupabaseClient { dataLock.withLock { dataClient } }
    var base: URL? { dataLock.withLock { dataBase } }
    private var key: String? { dataLock.withLock { dataKey } }
    /// The account at the central point. Its session is never renewed in the background: every renewal is a write in
    /// the free plan's database (central/README.md), and it's only needed to open the data session, see the approval
    /// and, for the admin, the access list. `central.session` renews it only when it's asked for and expired.
    let central: AuthClient
    private let index = ConversationIndex()
    private static let groupTables = ["conversation_members", "group_keys", "group_settings"]
    private static let tables = ["bots", "conversations", "conversation_bots", "messages", "questions", "approvals", "runs", "files", "computers", "memories", "reactions", "routines", "routine_runs", "connectors", "skills", "pages"]

    /// Projects the app no longer uses: the hosted one was locked for going over its traffic quota (28/10) and the
    /// Bots moved to their own server. A copy of supabase.json still pointing there (botd reads it to bring the data
    /// home) gives way to the one this app carries.
    static let retiredProjects: Set<String> = ["projeto-antigo.supabase.co"]
    #if os(macOS)
    static func replaceRetiredConfig() {
        let fm = FileManager.default
        let own = fm.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone/supabase.json")
        guard let data = try? Data(contentsOf: own),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: String],
              let host = obj["url"].flatMap(URL.init(string:))?.host, retiredProjects.contains(host),
              let shipped = Bundle.main.url(forResource: "supabase", withExtension: "json"),
              let fresh = try? Data(contentsOf: shipped), fresh != data else { return }
        try? fresh.write(to: own, options: .atomic)
        try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: own.path)
    }
    #endif

    /// The account, and the data where it already is: this Mac's database once botd made it (bolso/local.json), the
    /// paired computer on the iPhone (bolso-mac.json). Never the old server: it's only where data comes home from.
    static func fromConfig() -> SupabaseStore? {
        let store = SupabaseStore(central: Central.client())
        if let d = DirectServer.current {
            store.useData(url: d.url, key: d.key, sessionDir: d.directory)
            return store
        }
        #if os(macOS)
        if let c = LocalServer.config, let url = URL(string: c.url) { store.useData(url: url, key: c.publishable_key, sessionDir: LocalServer.dir) }
        #else
        if let c = MacLink.config, let url = URL(string: c.url) { store.useData(url: url, key: c.key, sessionDir: MacLink.sessionDir) }
        #endif
        return store
    }

    init(central: AuthClient) {
        self.central = central
        dataClient = SupabaseClient(supabaseURL: URL(string: "https://bots.invalid")!, supabaseKey: "sem-dados",
                                    options: SupabaseClientOptions(auth: .init(storage: NoSessionStorage(), autoRefreshToken: false)))
    }

    /// The computer's database is ready (the Mac's, or the paired one through the bridge): the data goes there.
    func useData(url: URL, key: String, sessionDir: URL) {
        let c = SupabaseClient(supabaseURL: url, supabaseKey: key,
                               options: SupabaseClientOptions(auth: .init(storage: FileSessionStorage(dir: sessionDir, legacy: false))))
        dataLock.withLock { dataClient = c; dataBase = url; dataKey = key }
    }
    /// Whether the data has somewhere to go yet.
    var hasData: Bool { base != nil }
    /// Signed in on the computer's database (nothing asked over the network).
    var hasDataSession: Bool { client.auth.currentSession != nil }
    /// Whose that session is (lowercase id).
    var dataUserId: String? { client.auth.currentSession?.user.id.uuidString.lowercased() }
    /// Forgets the session on the computer's database here (another account's, or this iPhone unpaired).
    func dropDataSession() async { try? await client.auth.signOut(scope: .local) }

    /// True when this copy of the app came without its server's address (the iPhone's supabase.json).
    nonisolated(unsafe) static var configMissing = false
    /// A connection that goes nowhere, so the app can still draw the screen that says what's missing instead of closing.
    static func unconfigured() -> SupabaseStore {
        configMissing = true
        return SupabaseStore(central: Central.client())
    }

    // MARK: account

    func isSignedIn() async -> Bool {
        if let d = DirectServer.current { return dataUserId == d.user.uuidString.lowercased() }
        return central.currentSession != nil
    }
    /// The central account (id in lowercase, e-mail), from the session kept here.
    var centralUser: (id: String, email: String)? {
        central.currentSession.map { ($0.user.id.uuidString.lowercased(), ($0.user.email ?? "").lowercased()) }
    }

    /// A session on the computer's database for the central account. With the central token while it's still fresh
    /// (botd checks it, makes the account there the first time and copies the approval); on the Mac, once the token
    /// expired, with this Mac's key instead, so opening the app renews nothing at the central point. `fresh`: the
    /// central token even if it has to be renewed (a first sign-in here, or the approval just changed).
    func openDataSession(fresh: Bool = false) async throws {
        guard let base, let key, let me = centralUser else { throw StoreError.said("Este aparelho ainda não está ligado ao seu computador.") }
        #if os(macOS)
        if !fresh, LocalServer.active?.user_id == me.id, central.currentSession?.isExpired ?? true {
            let s = try await LocalServer.session(user: me.id)
            try await client.auth.setSession(accessToken: s.access, refreshToken: s.refresh)
            return
        }
        #endif
        let token: String
        do { token = try await central.session.accessToken } catch { throw SignInError(error) }
        var req = URLRequest(url: base.appending(path: "auth/v1/token").appending(queryItems: [URLQueryItem(name: "grant_type", value: "bots_central")]), timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(key, forHTTPHeaderField: "apikey")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["central_token": token])
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            let code = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error_code"] as? String ?? ""
            throw DataSessionError(status: status, code: code)
        }
        struct S: Decodable { let access_token: String; let refresh_token: String }
        let s = try JSONDecoder().decode(S.self, from: data)
        try await client.auth.setSession(accessToken: s.access_token, refreshToken: s.refresh_token)
    }

    /// A request to the central point as this account (the token renewed only if it expired).
    private func centralCall(_ path: String, query: [URLQueryItem] = [], method: String = "GET", body: [String: Any]? = nil) async throws -> Data {
        guard DirectServer.current == nil else { throw StoreError.said("Indisponível no modo independente.") }
        let token = try await central.session.accessToken
        var url = Central.url.appending(path: path)
        if !query.isEmpty { url = url.appending(queryItems: query) }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw CentralError(status: status, message: (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["msg"] as? String)
        }
        return data
    }

    /// "Pedir seus dados ao Alex" (LocalStartScreen): a note in his panel's feedback, straight to the central point (the
    /// computer's database isn't open yet). He keeps the old server's full copy and sends it.
    func askForServerCopy(email: String) async throws {
        _ = try await centralCall("signals/v1/feedback", method: "POST", body: [
            "body": "Pedido de dados: \(email) não conseguiu trazer os dados do servidor antigo para um computador novo (nem por backup). Mande a cópia.",
            "device": AppInstall.device, "app_version": AppInstall.version, "os_version": AppInstall.system,
        ])
    }

    /// The project's shared Google sign-in (Edge Function google-oauth). nil when it isn't set up.
    func googleSharedClientID() async -> String? {
        struct Config: Decodable { let client_id: String? }
        guard let data = try? await callFunction("google-oauth", ["action": "config"]) else { return nil }
        return (try? JSONDecoder().decode(Config.self, from: data))?.client_id
    }
    #if os(macOS)
    func googleOAuth(_ body: [String: String]) async throws -> GoogleSignIn.TokenAnswer {
        try JSONDecoder().decode(GoogleSignIn.TokenAnswer.self, from: try await callFunction("google-oauth", body, allowError: true))
    }
    #endif
    /// A link (a few minutes long) to an update file in the private repository (Edge Function download).
    func downloadLink(_ file: String) async throws -> URL {
        struct Link: Decodable { let url: URL }
        return try JSONDecoder().decode(Link.self, from: try await callFunction("download", ["file": file])).url
    }
    /// POSTs JSON to one of the project's Edge Functions, as you.
    private func callFunction(_ name: String, _ body: [String: String], allowError: Bool = false) async throws -> Data {
        guard let base, let key else { throw StoreError.http(500, "Sem configuração do Supabase") }
        let session = try await client.auth.session
        var req = URLRequest(url: base.appending(path: "functions/v1/\(name)"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(session.accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue(key, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 || (allowError && status == 400) else { throw StoreError.http(status, "função \(name)") }
        return data
    }

    func email() async -> String? { DirectServer.current == nil ? central.currentSession?.user.email : client.auth.currentSession?.user.email }
    /// Google and GitHub come back to the app here (PKCE: the browser brings a one-time code).
    static let authCallback = URL(string: "bots-app://auth-callback")!
    func sendCode(to email: String) async throws {
        do { try await central.signInWithOTP(email: email, shouldCreateUser: true) }
        catch { throw SignInError(error) }
    }
    func verify(email: String, code: String) async throws {
        do { _ = try await central.verifyOTP(email: email, token: code.filter(\.isNumber), type: .email) }
        catch { throw SignInError(error) }
    }
    func signIn(fromCallback url: URL) async throws {
        do { _ = try await central.session(from: url) }
        catch { throw SignInError(error) }
    }
    /// Only this device: the session on the computer's database and the central one (the other devices stay in).
    func signOut() async throws {
        if hasDataSession { try? await client.auth.signOut(scope: .local) }
        if DirectServer.current != nil {
            DirectServer.current = nil
            dataLock.withLock {
                dataBase = nil; dataKey = nil
                dataClient = SupabaseClient(supabaseURL: URL(string: "https://bots.invalid")!, supabaseKey: "sem-dados",
                    options: SupabaseClientOptions(auth: .init(storage: NoSessionStorage(), autoRefreshToken: false)))
            }
            return
        }
        try? await central.signOut(scope: .local)
    }
    func registerPushToken(_ token: String) async throws {
        struct Row: Encodable { let user_id: String; let platform = "ios"; let apns_token: String; let last_seen_at: String }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("devices")
            .upsert(Row(user_id: uid, apns_token: token, last_seen_at: ISO8601DateFormatter().string(from: .now)), onConflict: "user_id,apns_token")
            .execute()
    }
    /// The data on the computer first (Bots, conversations, files), then the account at the central point.
    func deleteAccount() async throws {
        guard DirectServer.current == nil else { throw StoreError.said("Para remover dados independentes, use o computador que hospeda o servidor.") }
        if hasData { try await client.rpc("delete_my_account").execute() }
        _ = try await centralCall("auth/v1/user", method: "DELETE")
        if hasDataSession { try? await client.auth.signOut(scope: .local) }
        try? await central.signOut(scope: .local)
    }
    func providers() async -> [String] {
        let request = URLRequest(url: Central.url.appending(path: "auth/v1/settings"), timeoutInterval: 8)
        guard let (data, _) = try? await URLSession.shared.data(for: request),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let external = obj["external"] as? [String: Any] else { return [] }
        return ["google", "github"].filter { external[$0] as? Bool == true }
    }
    func signIn(with provider: String) async throws {
        guard let p = Provider(rawValue: provider) else { return }
        do { try await central.signInWithOAuth(provider: p, redirectTo: Self.authCallback, launchFlow: OAuthBrowser.run) }
        catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin { throw CancellationError() }
        catch { throw SignInError(error) }
    }
    /// What the central token says, with no request while it says "approved" (the usual case). Waiting or refused:
    /// asked again (the waiting screen's look); a change renews the token once, so the next look is free again, and
    /// the computer's database gets the new approval (it hides the data until then).
    func accessStatus() async -> String {
        if DirectServer.current != nil { return "approved" }
        guard let session = central.currentSession else { return "approved" }
        let said = session.user.appMetadata["access"]?.stringValue
        if said == "approved" { return "approved" }
        struct Answer: Decodable { let status: String }
        guard let data = try? await centralCall("auth/v1/access"), let now = (try? JSONDecoder().decode(Answer.self, from: data))?.status else {
            return said ?? "approved"
        }
        if now != said, (try? await central.refreshSession()) != nil, hasData { try? await openDataSession(fresh: true) }
        return now
    }
    func e2eCheck() async throws -> String? {
        struct Row: Decodable { let check_value: String }
        do {
            let rows: [Row] = try await decode(client.from("e2e_keys").select("check_value").execute().data, plain: true)
            return rows.first?.check_value
        } catch let e as PostgrestError where e.code == "PGRST205" || e.code == "42P01" {
            return nil // migration 28 not run yet: encryption isn't available, so it's off
        }
    }
    func setE2ECheck(_ check: String) async throws {
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("e2e_keys").upsert(["user_id": uid, "check_value": check], onConflict: "user_id").execute()
    }
    func sendFeedback(_ text: String, logs: String?) async throws {
        _ = try await sendFeedback(text, logs: logs, screenshot: nil)
    }
    func sendFeedback(_ text: String, logs: String?, screenshot: Data?) async throws -> Bool {
        // screenshot_path is left out of the row when there's no picture, so this works before migration 43 too.
        struct Row: Encodable { let user_id: String; let body: String; let logs: String?; let device: String; let app_version: String; let os_version: String; var screenshot_path: String? }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        var row = Row(user_id: uid, body: text, logs: logs, device: AppInstall.device, app_version: AppInstall.version, os_version: AppInstall.system)
        // The picture goes in your own folder of "uploads" (the policy that already lets you write there), never
        // sealed: it's meant for whoever reads the feedback. A picture that can't go up doesn't hold the text back.
        if let screenshot {
            let path = "\(uid)/feedback/\(UUID().uuidString.lowercased()).jpg"
            do {
                try await client.storage.from("uploads").upload(path, data: screenshot, options: FileOptions(contentType: "image/jpeg", upsert: true))
                row.screenshot_path = path
            } catch { AppLog.note("feedback", "a captura não subiu: \(error.localizedDescription)") }
        }
        do {
            try await client.from("feedback").insert(row).execute()
            return row.screenshot_path != nil
        } catch let e as PostgrestError where row.screenshot_path != nil && (e.code == "PGRST204" || e.code == "42703") {
            // Migration 43 not run yet (no column for the picture): the text goes alone and the file is removed.
            if let path = row.screenshot_path { _ = try? await client.storage.from("uploads").remove(paths: [path]) }
            row.screenshot_path = nil
            try await client.from("feedback").insert(row).execute()
            return false
        }
    }
    func sendCrashReport(_ report: CrashReport) async throws {
        struct Row: Encodable { let user_id: String; let report: CrashReport
            enum K: String, CodingKey { case user_id, kind, signature, reason, payload, app_version, os_version, device, occurred_at }
            func encode(to e: Encoder) throws {
                var c = e.container(keyedBy: K.self)
                try c.encode(user_id, forKey: .user_id); try c.encode(report.kind, forKey: .kind); try c.encode(report.signature, forKey: .signature)
                try c.encode(report.reason, forKey: .reason); try c.encode(report.payload, forKey: .payload); try c.encode(report.app_version, forKey: .app_version)
                try c.encode(report.os_version, forKey: .os_version); try c.encode(report.device, forKey: .device); try c.encode(report.occurred_at, forKey: .occurred_at)
            }
        }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("crash_reports").insert(Row(user_id: uid, report: report)).execute()
    }
    func reportInstall() async {
        struct Row: Encodable { let user_id: String; let device: String; let app_version: String; let os_version: String; let last_seen_at: String }
        guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { return }
        _ = try? await client.from("app_installs")
            .upsert(Row(user_id: uid, device: AppInstall.device, app_version: AppInstall.version, os_version: AppInstall.system,
                        last_seen_at: ISO8601DateFormatter().string(from: .now)), onConflict: "user_id,device")
            .execute()
    }
    /// The notices on now, newest first (up to 5): they live at the central point, and the computer's server asks it as
    /// this computer (botd bolso/link.ts CENTRAL_ROUTES). None when the computer can't say (an older botd, offline).
    func announcements() async -> [Announcement] {
        guard let data = try? await viaComputer("announcements/v1") else { return [] }
        return (try? JSONDecoder().decode([Announcement].self, from: data)) ?? []
    }
    /// "Sugerir uma ideia": straight to Alex's board at the central point through the computer. When the computer can't
    /// send it now (an older botd, not linked yet, the central point unreachable), it's kept in the computer's database
    /// and botd sends it later (bolso/signals.ts), so it's never lost and never goes twice.
    func suggestIdea(_ text: String) async throws {
        let version = "\(AppInstall.device == "macos" ? "Mac" : "iPhone") \(AppInstall.version)"
        do {
            _ = try await viaComputer("signals/v1/idea", method: "POST", body: ["body": text, "app_version": version])
            return
        } catch StoreError.http(let status, _) where status == 404 || status >= 500 {}
        struct Row: Encodable { let user_id: String; let body: String; let source = "app"; let app_version: String }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("roadmap_ideas").insert(Row(user_id: uid, body: text, app_version: version)).execute()
    }
    /// A central route the computer's server sends on as this computer (botd bolso/link.ts CENTRAL_ROUTES), with the
    /// data session. A refusal comes back as what the central point said (`{error}`), so it reads as a sentence.
    private func viaComputer(_ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> Data {
        guard let base, let key else { throw StoreError.http(500, "Sem configuração do Supabase") }
        let session = try await client.auth.session
        var req = URLRequest(url: base.appending(path: path), timeoutInterval: 20)
        req.httpMethod = method
        req.setValue("Bearer \(session.accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue(key, forHTTPHeaderField: "apikey")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let said = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            if let said, status == 400 || status == 429 { throw StoreError.said(said) }
            throw StoreError.http(status, said ?? path)
        }
        return data
    }
    /// Admin or moderator at the central point (/admin/me). Kept on this device per account and asked again only
    /// while the token is fresh, so it never renews one by itself.
    func isAccessAdmin() async -> Bool {
        if DirectServer.current != nil { return false }
        guard let session = central.currentSession else { return false }
        let remembered = "centralRole:" + session.user.id.uuidString.lowercased()
        if !session.isExpired || UserDefaults.standard.string(forKey: remembered) == nil {
            struct Me: Decodable { let role: String }
            do {
                let me = try JSONDecoder().decode(Me.self, from: try await centralCall("admin/me"))
                UserDefaults.standard.set(me.role, forKey: remembered)
            } catch let e as CentralError where e.status == 401 || e.status == 403 {
                UserDefaults.standard.set("none", forKey: remembered)
            } catch {}
        }
        return ["admin", "moderator"].contains(UserDefaults.standard.string(forKey: remembered) ?? "")
    }
    func myFeatures() async -> [String] {
        guard let data = try? await client.rpc("my_features").execute().data else { return [] }   // before migration 40: none
        return (try? JSONDecoder().decode([String].self, from: data)) ?? []
    }
    func usage(since: Date) async throws -> [UsageRow] {
        try decode(try await client.from("runs").select("bot_id,created_at,input_tokens,output_tokens,cost_microusd")
            .gte("created_at", value: ISO8601DateFormatter().string(from: since)).order("created_at", ascending: false).limit(10_000).execute().data)
    }
    func accessRequests() async throws -> [AccessRequest] {
        struct Row: Decodable { let user_id: String; let email: String?; let name: String?; let status: String; let requested_at: Double }
        let data = try await centralCall("admin/access", query: [URLQueryItem(name: "status", value: "waiting")])
        return try JSONDecoder().decode([Row].self, from: data).map {
            AccessRequest(id: $0.user_id, email: $0.email, name: $0.name, status: $0.status, requestedAt: Date(timeIntervalSince1970: $0.requested_at))
        }
    }
    func decideAccess(userId: String, approve: Bool) async throws {
        _ = try await centralCall("admin/access/\(userId)", method: "POST", body: ["approve": approve])
    }

    func profile() async throws -> UserProfile {
        struct Row: Decodable { let display_name: String?; let avatar_url: String?; let profile_done: Bool? }
        let rows: [Row] = try await decode(client.from("user_settings").select("display_name,avatar_url,profile_done").execute().data, plain: true)
        // What Google or GitHub said is in the central account (the computer's copy has only the id and e-mail).
        let meta = central.currentSession?.user.userMetadata ?? [:]
        var p = UserProfile()
        if let r = rows.first { p.name = r.display_name ?? ""; p.photo = r.avatar_url; p.done = r.profile_done ?? false }
        p.suggestedName = [meta["full_name"], meta["name"], meta["user_name"]].lazy.compactMap { $0?.stringValue }.first { !$0.isEmpty }
        p.suggestedPhoto = [meta["avatar_url"], meta["picture"]].lazy.compactMap { $0?.stringValue }.compactMap(URL.init(string:)).first { $0.scheme == "https" }
        return p
    }
    func saveProfile(_ profile: UserProfile) async throws {
        struct Row: Encodable {
            let user_id: String; let display_name: String; let avatar_url: String?; let profile_done: Bool
            enum K: String, CodingKey { case user_id, display_name, avatar_url, profile_done }
            func encode(to e: Encoder) throws {
                var c = e.container(keyedBy: K.self)
                try c.encode(user_id, forKey: .user_id); try c.encode(display_name, forKey: .display_name)
                try c.encode(avatar_url, forKey: .avatar_url)            // null takes the picture off
                try c.encode(profile_done, forKey: .profile_done)
            }
        }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let name = String(profile.name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        try await client.from("user_settings")
            .upsert(Row(user_id: uid, display_name: name, avatar_url: profile.photo, profile_done: profile.done), onConflict: "user_id")
            .execute()
    }

    // MARK: reads

    func health() async throws -> Health {
        struct Computer: Decodable { var kind: String?; var status: String?; var model: String?; var lastSeenAt: Date?; var engines: [EngineInfo]? }
        let rows: [Computer] = try await decode(client.from("computers").select("kind, status, model, last_seen_at, engines").in("kind", values: ["host", "cloud"])
            .order("last_seen_at", ascending: false, nullsFirst: false).limit(4).execute().data)   // an old Mac's row doesn't hide the live one
        let isFresh = { (c: Computer) in (c.lastSeenAt ?? .distantPast) > Date().addingTimeInterval(-120) }
        // The Mac's agent when it's up; with Bots na nuvem on, the Mac's stands by and the cloud's answers.
        guard let c = rows.first(where: { $0.kind == "host" && isFresh($0) }) ?? rows.first(where: { $0.kind == "cloud" && $0.status == "awake" && isFresh($0) })
                ?? rows.first(where: { $0.kind == "host" }) else { return Health(ok: false, version: "supabase", model: "offline", providers: []) }
        let fresh = isFresh(c)
        return Health(ok: fresh, version: "supabase", model: fresh ? (c.model ?? "auto") : "offline", providers: [], engines: c.engines)
    }

    /// Bot messages worth a notification since a moment, with their Bot's name (the iPhone's
    /// background check). Bots talking to each other are left out, as in the push.
    func newsForNotifications(since: Date) async throws -> [(message: Message, botName: String)] {
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let rows: [Message] = try await decode("messages", client.from("messages").select()
            .eq("author_kind", value: "bot").eq("status", value: "done")
            .in("kind", values: ["text", "question", "approval", "draft", "voice"])
            .gt("created_at", value: iso.string(from: since))
            .order("created_at", ascending: true).limit(20).execute().data)
        guard !rows.isEmpty else { return [] }
        struct Named: Decodable { let id: String; let name: String }
        struct Kind: Decodable { let id: String; let kind: String }
        let bots: [Named] = try await decode("bots", client.from("bots").select("id,name").in("id", values: Array(Set(rows.compactMap(\.authorBotId)))).execute().data, plain: true)
        let convs: [Kind] = try await decode("conversations", client.from("conversations").select("id,kind").in("id", values: Array(Set(rows.map(\.conversationId)))).execute().data, plain: true)
        let names = Dictionary(bots.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        let pairs = Set(convs.filter { $0.kind == "pair" }.map(\.id))
        return rows.filter { !pairs.contains($0.conversationId) && $0.payload["ack"] == nil && !$0.body.isEmpty }
            .map { ($0, $0.authorBotId.flatMap { names[$0] } ?? "Bot") }
    }

    /// The Bots' finished messages in a chat after a moment (the Atalhos actions wait for an answer with it).
    func botMessages(conversationId: String, after: Date) async throws -> [Message] {
        try await decode("messages", client.from("messages").select().eq("conversation_id", value: conversationId).eq("author_kind", value: "bot")
            .gt("created_at", value: after.ISO8601Format(.iso8601.year().month().day().time(includingFractionalSeconds: true)))
            .order("created_at", ascending: true).limit(20).execute().data)
    }
    /// The questions, approvals and files these ids name, for messages whose card isn't here yet.
    func cardRows(approvals: [String], questions: [String], files: [String]) async -> CardRows {
        func rows<T: Decodable>(_ table: String, _ ids: [String]) async -> [T] {
            var out: [T] = []
            for chunk in stride(from: 0, to: ids.count, by: 100).map({ Array(ids[$0..<min($0 + 100, ids.count)]) }) {
                if let got: [T] = try? await decode(table, client.from(table).select().in("id", values: chunk).execute().data) { out += got }
            }
            return out
        }
        return CardRows(approvals: await rows("approvals", approvals), questions: await rows("questions", questions), files: await rows("files", files))
    }

    func messages(conversationId: String, before: Date?, limit: Int) async throws -> [Message] {
        var q = client.from("messages").select().eq("conversation_id", value: conversationId)
        if let before {
            let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            q = q.lt("created_at", value: iso.string(from: before))
        }
        return try await decode("messages", q.order("created_at", ascending: false).limit(limit).execute().data)
    }

    /// The latest 2000 messages, in pages of 250 filtered by this account (the (user_id, created_at)
    /// index): one query for all 2000 hit the database's statement timeout and the app couldn't open
    /// (Alex, 20/10: "Não consegui falar com o agente"). A page that times out is asked again smaller.
    func recentMessages(from start: Int = 0, max: Int = 2000, ready: Task<Void, Never>? = nil) async throws -> [Message] {
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        var out: [Message] = [], seen = Set<String>()
        var page = 250, from = start
        while from < max {
            var rows: [Message] = []
            for attempt in 1...4 {
                let size = min(page, max - from)
                do {
                    rows = try await decode(after: ready, "messages", client.from("messages").select().eq("user_id", value: uid)
                        .order("created_at", ascending: false).range(from: from, to: from + size - 1).execute().data)
                    break
                } catch {
                    guard attempt < 4, "\(error)".contains("statement timeout") || "\(error)".contains("57014") else { throw error }
                    page = Swift.max(25, page / 2)
                    try await Task.sleep(for: .seconds(Double(attempt)))
                }
            }
            // A message written meanwhile shifts the pages: no duplicates.
            for m in rows where seen.insert(m.id).inserted { out.append(m) }
            if rows.count < min(page, max - from) { break }
            from += rows.count
        }
        return out
    }

    /// How long each of the opening's queries took: the slowest go to the app's log (abertura).
    private actor Timings {
        var all: [(String, Int)] = []
        func add(_ name: String, _ ms: Int) { all.append((name, ms)) }
        func slowest(_ n: Int) -> [(String, Int)] { Array(all.sorted { $0.1 > $1.1 }.prefix(n)) }
    }
    private let timings = Timings()
    private func timed<T>(_ name: String, _ work: () async throws -> T) async rethrows -> T {
        let t = Date()
        defer { let ms = Int(Date().timeIntervalSince(t) * 1000); Task { await timings.add(name, ms) } }
        return try await work()
    }
    /// What the app opens with: every table asked at once (they were asked one after another, about
    /// twenty trips, and the app took long to open: Alex, 20/10), and only the newest 250 messages,
    /// one page (each page of 250 takes 1.5 to 6 s on the server); the rest of the 2000 comes right
    /// after, with the app already open (AppModel.backfill), and each chat loads its own on opening.
    static let openingMessages = 250
    /// Questions, approvals and files at opening: the newest ones (the server's own limit is 1000).
    static let cardRows = 1000
    func snapshot() async throws -> Snapshot {
        let started = Date()
        // Groups with colleagues at the same time as the rest: their keys open the rows that follow, so each table
        // is asked at once and read once they're here (asked first, they held everything for a few trips; Alex, 29/10).
        let groupsReady = Task { _ = try? await timed("groups") { try await loadGroups() } }
        async let linksQ: [Link] = timed("links") { try await decode(client.from("conversation_bots").select("conversation_id, bot_id").execute().data) }
        async let convQ: [[String: AnyJSON]] = timed("conv") { try await decode(after: groupsReady, "conversations", client.from("conversations").select().execute().data, plain: true) }
        async let botsQ: [Bot] = timed("bots") { try await decode(after: groupsReady, "bots", client.from("bots").select().execute().data) }
        async let messagesQ = timed("messages") { try await recentMessages(max: Self.openingMessages, ready: groupsReady) }
        async let guestQ = timed("guest") { await groupsReady.value; return await guestMessages(max: Self.openingMessages) }
        // The newest of each: without an order the server handed back its first 1000 (its limit), so in an
        // account with more, a new approval never came and the chat said "Pediu sua permissão" with no card
        // (Owen, 24/10). An older one a message points to comes on its own (AppModel.fillCards).
        async let questionsQ: [Question] = timed("questions") { try await decode(after: groupsReady, "questions", client.from("questions").select().order("created_at", ascending: false).limit(Self.cardRows).execute().data) }
        async let approvalsQ: [Approval] = timed("approvals") { try await decode(after: groupsReady, "approvals", client.from("approvals").select().order("created_at", ascending: false).limit(Self.cardRows).execute().data) }
        async let runsQ: [Run] = timed("runs") { try await decode(after: groupsReady, "runs", client.from("runs").select().order("created_at", ascending: false).limit(300).execute().data) }
        async let filesQ: [FileRow] = timed("files") { try await decode(after: groupsReady, "files", client.from("files").select().order("created_at", ascending: false).limit(Self.cardRows).execute().data) }
        async let memoriesQ: [Memory] = timed("memories") { try await decode(after: groupsReady, "memories", client.from("memories").select().execute().data) }
        async let reactionsQ: [Reaction] = timed("reactions") { try await decode(client.from("reactions").select().execute().data) }
        async let routinesQ: [Routine] = timed("routines") { try await decode(after: groupsReady, "routines", client.from("routines").select().execute().data) }
        async let routineRunsQ: [RoutineRun] = timed("routineRuns") { try await decode(after: groupsReady, "routine_runs", client.from("routine_runs").select().order("created_at", ascending: false).limit(500).execute().data) }
        async let connectorsQ: [Connector] = timed("connectors") { try await decode(client.from("connectors").select().execute().data) }
        async let skillsQ: [Skill]? = timed("skills") { try? await decode(after: groupsReady, "skills", client.from("skills").select().execute().data) }
        async let teamQ = timed("team") { await teamItems(ready: groupsReady) }
        await index.reset(try await linksQ)
        var conversations: [Conversation] = []
        for row in try await convQ { conversations.append(try JSONDecoder.botd.decode(Conversation.self, from: try await index.withBotIds(row))) }
        await groupsReady.value
        let snap = Snapshot(
            bots: try await botsQ, conversations: conversations, messages: try await messagesQ + (await guestQ),
            questions: try await questionsQ, approvals: try await approvalsQ, runs: try await runsQ,
            files: try await filesQ, memories: try await memoriesQ, reactions: try await reactionsQ,
            routines: try await routinesQ, routineRuns: try await routineRunsQ, connectors: try await connectorsQ,
            skills: await skillsQ, teamItems: await teamQ,
            groups: groupState.read { $0.ready ? Array($0.info.values) : nil }, me: groupState.read { $0.me }
        )
        let slowest = await timings.slowest(5).map { "\($0.0) \($0.1) ms" }.joined(separator: ", ")
        AppLog.note("abertura", "Dados em \(Int(Date().timeIntervalSince(started) * 1000)) ms (\(snap.messages.count) mensagens; mais lentos: \(slowest))")
        return snap
    }
    /// Teams' notes and tasks; nil until migration 0031 has run (then the live stream skips the table too).
    private func teamItems(ready: Task<Void, Never>? = nil) async -> [TeamItem]? {
        let items: [TeamItem]? = try? await decode(after: ready, "team_items", client.from("team_items").select().order("position").execute().data)
        hasTeams = items != nil
        return items
    }
    private var hasTeams = false

    /// One Realtime channel, one stream per table, merged. conversation_bots rows are folded
    /// into the conversation's bot_ids so the app sees the same Conversation shape as before.
    func changes() -> AsyncThrowingStream<Change, Error> {
        let channel = client.channel("app-\(UUID().uuidString)")
        // Groups with colleagues' tables only once they exist (migration 49): a missing one fails the channel.
        let streams = (Self.tables + (hasTeams ? ["team_items"] : []) + (hasGroups ? Self.groupTables : [])).map { ($0, channel.postgresChange(AnyAction.self, schema: "public", table: $0)) }
        let index = self.index
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    try await channel.subscribeWithError()
                    await withTaskGroup(of: Void.self) { group in
                        for (table, stream) in streams {
                            group.addTask {
                                for await action in stream {
                                    for change in await Self.translate(table: table, action: action, index: index) { continuation.yield(change) }
                                }
                            }
                        }
                    }
                    continuation.finish(throwing: StoreError.notRunning)
                } catch { continuation.finish(throwing: error) }
            }
            continuation.onTermination = { [client] _ in
                task.cancel()
                Task { await client.removeChannel(channel) }
            }
        }
    }

    private static func translate(table: String, action: AnyAction, index: ConversationIndex) async -> [Change] {
        do {
            switch (table, action) {
            case ("computers", _):
                return [] // health is polled; nothing in the UI mirrors this table yet
            case (let t, _) where groupTables.contains(t):
                return [Change(table: "groups", op: "upsert", row: Data("{}".utf8))] // AppModel reads the groups again
            case ("conversation_bots", .insert(let a)):
                guard let conv = try await index.link(a.record) else { return [] }
                return [Change(table: "conversations", op: "upsert", row: E2E.openRow(E2E.current, table: "conversations", conv))]
            case ("conversation_bots", .delete(let a)):
                guard let conv = try await index.unlink(a.oldRecord) else { return [] }
                return [Change(table: "conversations", op: "upsert", row: E2E.openRow(E2E.current, table: "conversations", conv))]
            case ("conversation_bots", _):
                return []
            case ("conversations", .insert(let a)):
                return [Change(table: table, op: "upsert", row: E2E.openRow(E2E.current, table: table, try await index.withBotIds(a.record)))]
            case ("conversations", .update(let a)):
                return [Change(table: table, op: "upsert", row: E2E.openRow(E2E.current, table: table, try await index.withBotIds(a.record)))]
            case (_, .insert(let a)):
                return [Change(table: table, op: "upsert", row: E2E.openRow(E2E.current, table: table, try JSONEncoder().encode(a.record)))]
            case (_, .update(let a)):
                return [Change(table: table, op: "upsert", row: E2E.openRow(E2E.current, table: table, try JSONEncoder().encode(a.record)))]
            case (_, .delete(let a)):
                return [Change(table: table, op: "delete", row: try JSONEncoder().encode(a.oldRecord))]
            }
        } catch { return [] }
    }

    private func decode<T: Decodable>(_ data: Data, plain: Bool = false) throws -> T {
        try (plain ? JSONDecoder() : JSONDecoder.botd).decode(T.self, from: data)
    }
    /// Rows of a table that may hold sealed content: opened with this device's key, then decoded.
    /// The table's rows, read once `ready` is done (the group keys at opening): the trip itself doesn't wait.
    private func decode<T: Decodable>(after ready: Task<Void, Never>?, _ table: String, _ data: Data, plain: Bool = false) async throws -> T {
        await ready?.value
        return try decode(table, data, plain: plain)
    }
    private func decode<T: Decodable>(_ table: String, _ data: Data, plain: Bool = false) throws -> T {
        try decode(E2E.openRows(E2E.current, table: table, data), plain: plain)
    }

    // MARK: end-to-end encryption (E2E.swift): what's written is sealed when this device has the key

    private var writeKey: SymmetricKey? { DirectServer.current?.localWrites == true ? nil : E2E.current }
    private func sealed(_ text: String) -> String { writeKey.map { E2E.seal($0, text) } ?? text }
    private func sealed(_ text: String?) -> String? { text.map { sealed($0) } }
    /// In a group with colleagues, its key (everyone there opens it); elsewhere, the account's.
    private func sealed(_ text: String, in conversationId: String) -> String {
        guard let g = groupKey(conversationId) else { return sealed(text) }
        return E2E.seal(g.key, text, group: g)
    }
    private func sealed(_ payload: [String: JSONValue], in conversationId: String? = nil) -> [String: JSONValue] {
        let group = conversationId.flatMap { groupKey($0) }
        guard let key = group?.key ?? writeKey, !payload.isEmpty,
              let data = try? JSONEncoder().encode(payload),
              let obj = try? JSONSerialization.jsonObject(with: data),
              let sealedObj = E2E.sealJSON(key, obj, group: group),
              let back = try? JSONSerialization.data(withJSONObject: sealedObj),
              let out = try? JSONDecoder().decode([String: JSONValue].self, from: back) else { return payload }
        return out
    }
    /// In a group, who was @named: the database can't read a sealed message to find out.
    /// The app's own list whenever there's an "@" (not only for sealed text): the database's rule
    /// took "joao@ana.com" for "@Ana". nil (the database decides) only for plain text it can read.
    private func mentions(in body: String, conversationId: String) async -> [String]? {
        // Sealed (the account's key or the group's): the database can't read it, so the app says who.
        let sealing = writeKey != nil || groupKey(conversationId) != nil
        guard body.contains("@") else { return sealing ? [] : nil }
        let ids = await index.botIds(conversationId)
        // Members not known here yet (a group just made): readable text goes to the database's own rule.
        if ids.isEmpty, !sealing { return nil }
        guard ids.count > 1 else { return [] }
        struct Named: Decodable { let id: String; let name: String }
        guard let bots: [Named] = try? await decode(client.from("bots").select("id,name").in("id", values: ids).execute().data, plain: true) else {
            return sealing ? [] : nil
        }
        return bots.filter { Self.mentions(body, $0.name) }.map(\.id)
    }
    /// "@name", any case: not followed by a letter, digit or "_" ("@Anabel" isn't "@Ana"), and not
    /// inside a word or an address ("joao@ana.com" isn't "@Ana"). Every "@name" in the text counts,
    /// not just the first ("@Anabel e @Ana" names Ana). The app sends who it found (p_mentions).
    static func mentions(_ body: String, _ name: String) -> Bool {
        guard !name.isEmpty else { return false }
        let text = body.lowercased(), target = "@" + name.lowercased()
        var from = text.startIndex
        while let r = text.range(of: target, range: from..<text.endIndex) {
            from = r.upperBound
            if r.lowerBound > text.startIndex {
                let before = text[text.index(before: r.lowerBound)]
                if before.isLetter || before.isNumber || before == "_" || before == "." || before == "@" || before == "-" { continue }
            }
            if let next = text[r.upperBound...].first, next.isLetter || next.isNumber || next == "_" { continue }
            return true
        }
        return false
    }

    // MARK: writes (RPCs are atomic and idempotent where it matters; RLS checks ownership)

    func createBot(name: String?) async throws -> String? {
        let data = try await client.rpc("create_bot", params: ["p_name": name ?? "Novo Bot"]).execute().data
        return (try? JSONDecoder().decode(String.self, from: data))?.lowercased()
    }
    func deleteConversation(id: String) async throws {
        // Read back what went: a delete that matched no row (not yours, or already gone elsewhere) used to pass in
        // silence, and the server or channel stayed in the list (Alex, 14/11: "tô apagando um servidor e não tá indo").
        struct Gone: Decodable { let id: String }
        let data = try await client.from("conversations").delete().eq("id", value: id).eq("kind", value: "group").select("id").execute().data
        if ((try? JSONDecoder().decode([Gone].self, from: data)) ?? []).isEmpty {
            throw StoreError.said("Não deu para apagar: o servidor não achou essa conversa como sua. Atualize a lista e tente de novo.")
        }
    }
    func createGroup(title: String?, botIds: [String]) async throws -> String {
        // p_title must be sent even when nil: PostgREST matches functions by the parameter names present.
        struct Params: Encodable {
            let p_title: String?; let p_bot_ids: [String]
            enum K: String, CodingKey { case p_title, p_bot_ids }
            func encode(to e: Encoder) throws { var c = e.container(keyedBy: K.self); try c.encode(p_title, forKey: .p_title); try c.encode(p_bot_ids, forKey: .p_bot_ids) }
        }
        let data = try await client.rpc("create_group", params: Params(p_title: sealed(title), p_bot_ids: botIds)).execute().data
        // Made, but its id didn't come back: said, not passed in silence (the group just didn't open).
        guard let id = try? JSONDecoder().decode(String.self, from: data), !id.isEmpty else {
            throw StoreError.said("A equipe foi criada, mas não deu para abri-la agora. Ele aparece na lista em instantes.")
        }
        return id.lowercased()
    }
    func setEngine(botId: String, engine: String?) async throws {
        struct Patch: Encodable { let model: String?; func encode(to e: Encoder) throws { var c = e.container(keyedBy: K.self); try c.encode(model, forKey: .model) }; enum K: String, CodingKey { case model } }
        // Read back what was saved: an update that touched no row (or saved something else) used to
        // pass in silence, and the picker went back to the old brain on the next refresh.
        struct Saved: Decodable { let model: String? }
        let data = try await client.from("bots").update(Patch(model: engine)).eq("id", value: botId).select("model").execute().data
        let rows = (try? JSONDecoder().decode([Saved].self, from: data)) ?? []
        guard let row = rows.first else { throw BrainNotSaved.noRow }
        guard row.model == engine else { throw BrainNotSaved.different(row.model ?? "Automático") }
    }
    enum BrainNotSaved: LocalizedError {
        case noRow, different(String)
        var errorDescription: String? {
            switch self {
            case .noRow: "O cérebro deste Bot não foi salvo: o servidor não aceitou a mudança. Tente de novo; se repetir, exporte a conversa com diagnóstico."
            case .different(let s): "O cérebro deste Bot não foi salvo: o servidor ficou com \(s)."
            }
        }
    }
    func setAvatar(botId: String, seed: String?, photo: String?) async throws {
        struct Patch: Encodable {
            let seed: String?; let photo: String?
            enum K: String, CodingKey { case avatar_seed, avatar_url }
            func encode(to e: Encoder) throws {
                var c = e.container(keyedBy: K.self)
                if let seed { try c.encode(seed, forKey: .avatar_seed) }
                if let photo { if photo.isEmpty { try c.encodeNil(forKey: .avatar_url) } else { try c.encode(photo, forKey: .avatar_url) } }
            }
        }
        try await client.from("bots").update(Patch(seed: seed, photo: photo)).eq("id", value: botId).execute()
    }
    func updateMessage(id: String, body: String?, payload: [String: JSONValue]) async throws {
        struct Patch: Encodable {
            let body: String?; let payload: [String: JSONValue]
            func encode(to e: Encoder) throws { var c = e.container(keyedBy: K.self); if let body { try c.encode(body, forKey: .body) }; try c.encode(payload, forKey: .payload) }
            enum K: String, CodingKey { case body, payload }
        }
        try await client.from("messages").update(Patch(body: body.map(sealed), payload: sealed(payload))).eq("id", value: id).execute()
    }
    func updateDraft(messageId: String, status: String, body: String, payload: [String: JSONValue]) async throws {
        struct Patch: Encodable { let body: String; let payload: [String: JSONValue] }
        var p = payload; p["draft_status"] = .string(status)
        try await client.from("messages").update(Patch(body: sealed(body), payload: sealed(p))).eq("id", value: messageId).execute()
    }
    func localExecution() async throws -> String {
        struct Row: Decodable { let local_execution: String }
        let rows: [Row] = try await decode(client.from("user_settings").select("local_execution").execute().data, plain: true)
        return rows.first?.local_execution ?? "always_ask"
    }
    func reviewRules() async throws -> ReviewRules {
        struct Row: Decodable { let auto_review_rules: ReviewRules? }
        let rows: [Row] = try await decode(client.from("user_settings").select("auto_review_rules").execute().data, plain: true)
        return rows.first?.auto_review_rules ?? ReviewRules()
    }
    func setReviewRules(_ rules: ReviewRules) async throws {
        try await saveSetting("auto_review_rules", rules)
    }
    func setLocalExecution(_ mode: String) async throws {
        try await saveSetting("local_execution", mode)
    }
    func setPinned(conversationId: String, pinned: Bool) async throws {
        try await client.from("conversations").update(["pinned": pinned]).eq("id", value: conversationId).execute()
    }
    func cancelRun(id: String) async throws {
        try await client.from("runs").update(["status": "cancelled"]).eq("id", value: id).in("status", values: ["queued", "running", "waiting_user"]).execute()
    }
    func defaultEngine() async throws -> String {
        struct Row: Decodable { let default_model: String? }
        let rows: [Row] = try await decode(client.from("user_settings").select("default_model").execute().data, plain: true)
        return rows.first?.default_model ?? "auto"
    }
    func setDefaultEngine(_ id: String) async throws {
        try await saveSetting("default_model", id)
    }
    func botsPaused() async throws -> Bool {
        struct Row: Decodable { let bots_paused: Bool? }
        let rows: [Row] = try await decode(client.from("user_settings").select("bots_paused").execute().data, plain: true)
        return rows.first?.bots_paused ?? false
    }
    func primaryBotId() async throws -> String? {
        struct Row: Decodable { let primary_bot_id: String? }
        let rows: [Row] = try await decode(client.from("user_settings").select("primary_bot_id").execute().data, plain: true)
        return rows.first?.primary_bot_id
    }
    func setPrimaryBot(id: String) async throws {
        try await saveSetting("primary_bot_id", id)
    }
    func setBotsPaused(_ paused: Bool) async throws {
        try await saveSetting("bots_paused", paused)
    }
    func cloudStandby() async throws -> Bool {
        struct Row: Decodable { let cloud_standby: Bool? }
        let rows: [Row] = try await decode(client.from("user_settings").select("cloud_standby").execute().data, plain: true)
        return rows.first?.cloud_standby ?? false
    }
    func setCloudStandby(_ on: Bool) async throws {
        try await saveSetting("cloud_standby", on)
    }
    /// Modo direto (user_settings.direct_mode, migration 57): the Bots write only the result.
    func directMode() async throws -> Bool {
        struct Row: Decodable { let direct_mode: Bool? }
        let rows: [Row] = try await decode(client.from("user_settings").select("direct_mode").execute().data, plain: true)
        return rows.first?.direct_mode ?? false
    }
    func setDirectMode(_ on: Bool) async throws {
        try await saveSetting("direct_mode", on)
    }
    func setLanguage(_ code: String) async throws {
        try await saveSetting("language", code)
    }
    /// "Informar minha cidade" (user_settings.share_city, migration 60): botd sends this Mac's approximate city once a
    /// day for the admin's live map (botd/src/city.ts); off, it sends nothing and erases what it had sent. Empty is on.
    func shareCity() async throws -> Bool {
        struct Row: Decodable { let share_city: Bool? }
        let rows: [Row] = try await decode(client.from("user_settings").select("share_city").execute().data, plain: true)
        return rows.first?.share_city ?? true
    }
    func setShareCity(_ on: Bool) async throws {
        try await saveSetting("share_city", on)
    }
    /// One of your settings. An upsert, not an update: botd makes the row the first time it signs in,
    /// and on a new Mac where it hadn't yet, an update changed nothing and said nothing.
    private func saveSetting<V: Encodable>(_ column: String, _ value: V) async throws {
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("user_settings").upsert(SettingRow(userId: uid, column: column, value: value), onConflict: "user_id").execute()
    }
    /// Straight inserts (no create_bot): that RPC queues the introduction, and a copy already knows who it is.
    func duplicateBot(id: String) async throws -> String? {
        struct BotRow: Codable { let name: String; let label: String?; let description: String; let avatar_seed: String; let avatar_url: String?; let model: String? }
        struct NewBot: Encodable { let id: String; let user_id: String; let name: String; let label: String?; let description: String; let avatar_seed: String; let avatar_url: String?; let model: String? }
        struct NewConv: Encodable { let id: String; let user_id: String; let kind = "direct" }
        struct Member: Encodable { let conversation_id: String; let bot_id: String; let user_id: String }
        struct MemRow: Decodable { let kind: String; let text: String }
        struct NewMem: Encodable { let user_id: String; let bot_id: String; let kind: String; let text: String }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let rows: [BotRow] = try await decode("bots", client.from("bots").select("name,label,description,avatar_seed,avatar_url,model").eq("id", value: id).execute().data, plain: true)
        guard let b = rows.first else { return nil }
        let bot = UUID().uuidString.lowercased(), chat = UUID().uuidString.lowercased()
        do {
        try await client.from("bots").insert(NewBot(id: bot, user_id: uid, name: String("\(b.name) (cópia)".prefix(60)), label: b.label,
                                                    description: sealed(b.description), avatar_seed: b.avatar_seed, avatar_url: b.avatar_url, model: b.model)).execute()
        try await client.from("conversations").insert(NewConv(id: chat, user_id: uid)).execute()
        try await client.from("conversation_bots").insert(Member(conversation_id: chat, bot_id: bot, user_id: uid)).execute()
        let mems: [MemRow] = try await decode("memories", client.from("memories").select("kind,text").eq("bot_id", value: id).execute().data, plain: true)
        if !mems.isEmpty { try await client.from("memories").insert(mems.map { NewMem(user_id: uid, bot_id: bot, kind: $0.kind, text: sealed($0.text)) }).execute() }
        } catch {
            _ = try? await client.from("conversations").delete().eq("id", value: chat).execute()
            _ = try? await client.from("bots").delete().eq("id", value: bot).execute()
            throw error
        }
        return chat
    }
    func importBot(_ template: BotTemplate) async throws -> NewBotIds? {
        let t = try template.validated()
        struct NewBot: Encodable { let id: String; let user_id: String; let name: String; let label: String?; let description: String; let avatar_seed: String; let avatar_url: String?; let model: String? }
        struct NewConv: Encodable { let id: String; let user_id: String; let kind = "direct" }
        struct Member: Encodable { let conversation_id: String; let bot_id: String; let user_id: String }
        struct SkillRow: Encodable { let user_id: String; let bot_id: String; let name: String; let slug: String; let when_to_use: String; let instructions: String; let status = "active" }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let bot = UUID().uuidString.lowercased(), chat = UUID().uuidString.lowercased()
        // Several writes, not one transaction: if one fails, what was made goes away again, so a
        // failed import never leaves a Bot without its chat or without its skills.
        do {
        try await client.from("bots").insert(NewBot(id: bot, user_id: uid, name: String(t.name.prefix(60)), label: t.label.map { String($0.prefix(40)) },
                                                    description: sealed(String(t.description.prefix(20_000))), avatar_seed: t.avatarSeed,
                                                    avatar_url: t.avatarUrl.flatMap { $0.count < 400_000 ? $0 : nil }, model: t.model)).execute()
        try await client.from("conversations").insert(NewConv(id: chat, user_id: uid)).execute()
        try await client.from("conversation_bots").insert(Member(conversation_id: chat, bot_id: bot, user_id: uid)).execute()
        if !t.skills.isEmpty {
            // A /name is unique per account: the same template imported twice gets "-2", "-3"…
            struct SlugRow: Decodable { let slug: String }
            let rows: [SlugRow] = (try? await decode("skills", client.from("skills").select("slug").execute().data, plain: true)) ?? []
            var taken = Set(rows.map(\.slug))
            let skills = t.skills.prefix(50).map { skill -> SkillRow in
                let base = String(skill.slug.prefix(36))
                var slug = String(skill.slug.prefix(40)), n = 2
                while taken.contains(slug) { slug = "\(base)-\(n)"; n += 1 }
                taken.insert(slug)
                return SkillRow(user_id: uid, bot_id: bot, name: String(skill.name.prefix(60)), slug: slug, when_to_use: sealed(String(skill.whenToUse.prefix(300))), instructions: sealed(String(skill.instructions.prefix(30_000))))
            }
            try await client.from("skills").upsert(skills, onConflict: "user_id,slug", ignoreDuplicates: true).execute()
        }
        if let memories = t.memories, !memories.isEmpty {
            struct MemoryRow: Encodable { let user_id: String; let bot_id: String; let kind = "fact"; let text: String }
            try await client.from("memories").insert(memories.filter { !$0.isEmpty }.prefix(40).map {
                MemoryRow(user_id: uid, bot_id: bot, text: sealed(String($0.prefix(500))))
            }).execute()
        }
        } catch {
            _ = try? await client.from("conversations").delete().eq("id", value: chat).execute()
            _ = try? await client.from("bots").delete().eq("id", value: bot).execute()
            throw error
        }
        // It speaks first: botd sees an introduction run for a Bot whose job is set, and the Bot
        // greets in its own words and asks its first getting-started question.
        struct IntroRun: Encodable { let user_id: String; let bot_id: String; let conversation_id: String; let intro = true }
        try? await client.from("runs").insert(IntroRun(user_id: uid, bot_id: bot, conversation_id: chat)).execute()
        return NewBotIds(chat: chat, bot: bot)
    }
    func setHidden(botId: String, hidden: Bool) async throws {
        try await client.from("bots").update(["hidden": hidden]).eq("id", value: botId).execute()
    }
    func setPaused(botId: String, paused: Bool) async throws {
        try await client.from("bots").update(["paused": paused]).eq("id", value: botId).execute()
    }
    func openTopic(conversationId: String, title: String, clientId: String) async throws {
        // To no one ([]): the title wakes no Bot; what's said in the topic does (botd topics.ts).
        try await sendMessage(conversationId: conversationId, body: title, clientId: clientId,
                              payload: ["topic": .object(["title": .string(title), "state": .string("open")])], to: [])
    }
    func setLibraryPins(botId: String, pins: [String]) async throws {
        try await client.from("bots").update(["library_pins": pins]).eq("id", value: botId).execute()
    }
    func renameBot(id: String, name: String) async throws {
        try await client.from("bots").update(["name": name]).eq("id", value: id).execute()
    }
    func deleteBot(id: String) async throws {
        try await client.from("bots").delete().eq("id", value: id).execute()
    }
    /// send_message's parameters. p_mentions only when the text is sealed (the database can't read
    /// it to find the @names); left out otherwise, so it also works before migration 28.
    private struct SendParams: Encodable {
        let p_conversation: String; let p_body: String; let p_client_id: String; let p_payload: [String: JSONValue]; let p_mentions: [String]?
        enum K: String, CodingKey { case p_conversation, p_body, p_client_id, p_payload, p_mentions }
        func encode(to e: Encoder) throws {
            var c = e.container(keyedBy: K.self)
            try c.encode(p_conversation, forKey: .p_conversation); try c.encode(p_body, forKey: .p_body)
            try c.encode(p_client_id, forKey: .p_client_id); try c.encode(p_payload, forKey: .p_payload)
            if let p_mentions { try c.encode(p_mentions, forKey: .p_mentions) }
        }
    }
    /// A group with colleagues whose key hasn't reached this device: nothing goes out until it has. Sealed
    /// with your account's key instead, only you could read it: Pessoa7 and her Bots saw "Mensagem
    /// protegida" for everything Alex wrote in her group (23/10).
    private func groupKeyReady(_ conversationId: String) async throws {
        guard groupInfo(conversationId) != nil, groupKey(conversationId) == nil else { return }
        try? await loadGroups()
        if groupKey(conversationId) == nil {
            throw NSError(domain: "Bots", code: 1, userInfo: [NSLocalizedDescriptionKey: "A chave deste grupo ainda não chegou neste aparelho, então ninguém leria a mensagem. Ela chega quando o computador de quem criou o grupo estiver ligado; tente de novo em um minuto."])
        }
    }
    private func sendMessage(conversationId: String, body: String, clientId: String, payload: [String: JSONValue], to: [String]? = nil) async throws {
        try await groupKeyReady(conversationId)
        var named = to
        if named == nil { named = await mentions(in: body, conversationId: conversationId) }
        // Who the app sent it to (a reply, a name without @), for botd: those answer, no quick read.
        var payload = payload
        if let to, !to.isEmpty { payload["to"] = .array(to.map { .string($0) }) }
        // A colleague in someone's group: group_send (the row is the owner's, signed by you).
        try await client.rpc(isGuest(conversationId) ? "group_send" : "send_message",
                             params: SendParams(p_conversation: conversationId, p_body: sealed(body, in: conversationId), p_client_id: clientId,
                                                p_payload: sealed(payload, in: conversationId), p_mentions: named)).execute()
    }
    func send(conversationId: String, body: String, clientId: String, attachments: [Attachment], replyTo: String?) async throws {
        try await send(conversationId: conversationId, body: body, clientId: clientId, attachments: attachments, replyTo: replyTo, excerpt: nil, to: nil)
    }
    func send(conversationId: String, body: String, clientId: String, attachments: [Attachment], replyTo: String?, excerpt: String?, to: [String]?) async throws {
        var payload: [String: JSONValue] = [:]
        if !attachments.isEmpty { payload["attachments"] = .array(attachments.map { .object($0.json.mapValues { .string($0) }) }) }
        if let replyTo { payload["reply_to"] = .string(replyTo) }
        // "Citar": the passage of that message you quoted (sealed with the rest of the payload).
        if replyTo != nil, let excerpt, !excerpt.isEmpty { payload["reply_excerpt"] = .string(String(excerpt.prefix(2000))) }
        try await sendMessage(conversationId: conversationId, body: body, clientId: clientId, payload: payload, to: to)
    }
    func sendVoice(conversationId: String, body: String, clientId: String, attachment: Attachment, voice: [String: JSONValue],
                   transcript: String?, replyTo: String?, to: [String]?) async throws {
        var payload: [String: JSONValue] = ["attachments": .array([.object(attachment.json.mapValues { .string($0) })]), "voice": .object(voice)]
        // The words by the audio's file, where botd keeps what it heard (audio-text.ts): it reads them as the
        // audio's ("O áudio diz…") and doesn't transcribe it again; without them, botd tries on the Mac.
        if let transcript, !transcript.isEmpty { payload["transcripts"] = .object([attachment.fileId: .string(transcript)]) }
        if let replyTo { payload["reply_to"] = .string(replyTo) }
        try await sendMessage(conversationId: conversationId, body: body, clientId: clientId, payload: payload, to: to)
    }
    /// "Perguntar sobre a tela" (BotIntents.swift): the print and the spoken question, marked so botd answers in one or two lines.
    func sendAboutScreen(conversationId: String, body: String, attachment: Attachment) async throws {
        try await sendMessage(conversationId: conversationId, body: body, clientId: UUID().uuidString,
                              payload: ["attachments": .array([.object(attachment.json.mapValues { .string($0) })]), "screen": .bool(true)])
    }
    func sendAnswer(conversationId: String, body: String, clientId: String, card: String, replyTo: String?, to: [String]?) async throws {
        var payload: [String: JSONValue] = ["card_answer": .string(card)]
        if let replyTo { payload["reply_to"] = .string(replyTo) }
        try await sendMessage(conversationId: conversationId, body: body, clientId: clientId, payload: payload, to: to)
    }
    // MARK: living pages (migration 47)

    /// The list without the text: a page holds up to 600 kB, 300 of them would be a slow start.
    func pages() async throws -> [Page] {
        try await decode("pages", client.from("pages")
            .select("id, conversation_id, bot_id, title, note, version, changed, updated_by_kind, updated_by_bot_id, routine_id, created_at, updated_at")
            .order("updated_at", ascending: false).limit(300).execute().data)
    }
    func page(id: String) async throws -> Page? {
        let rows: [Page] = try await decode("pages", client.from("pages").select().eq("id", value: id).limit(1).execute().data)
        return rows.first
    }
    func pageVersions(pageId: String) async throws -> [PageVersionRow] {
        try await decode("page_versions", client.from("page_versions").select().eq("page_id", value: pageId)
            .order("version", ascending: false).limit(50).execute().data)
    }
    /// Straight to the table, the version checked by the update itself (as botd's updateWhere): no row
    /// back means the page moved on since you started editing. The new number is the database's.
    func savePage(id: String, title: String?, html: String, baseVersion: Int) async throws -> Bool {
        struct Row: Encodable {
            let html: String; let title: String?; let updated_by_kind = "user"
            func encode(to e: Encoder) throws {
                var c = e.container(keyedBy: K.self)
                try c.encode(html, forKey: .html); try c.encode(updated_by_kind, forKey: .updated_by_kind)
                if let title { try c.encode(title, forKey: .title) }
            }
            enum K: String, CodingKey { case html, title, updated_by_kind }
        }
        let row = Row(html: sealed(html), title: title.map { sealed($0) })
        let back = try await client.from("pages").update(row).eq("id", value: id).eq("version", value: baseVersion).select("id").execute().data
        return ((try? JSONSerialization.jsonObject(with: back)) as? [Any])?.isEmpty == false
    }
    func deletePage(id: String) async throws {
        try await client.from("pages").delete().eq("id", value: id).execute()
    }
    func sendAboutPage(conversationId: String, body: String, clientId: String, pageId: String) async throws {
        try await sendMessage(conversationId: conversationId, body: body, clientId: clientId, payload: ["page_id": .string(pageId)])
    }

    /// A passage of a page, changed or explained by its Bot (botd page-assist.ts), over your private channel
    /// ("secrets:<id>"): sealed both ways when encryption is on, the text whole each time it grows. The first
    /// botd that answers is the one listened to (the cloud copy may hear it too). No word in 15 s: the Mac is off.
    func pageAssist(pageId: String, action: String, instruction: String, selection: String, paragraph: String) -> AsyncThrowingStream<String, Error> {
        let client = self.client
        let message: [String: AnyJSON] = ["page_id": .string(pageId), "action": .string(action), "instruction": .string(sealed(instruction)),
                                          "selection": .string(sealed(selection)), "paragraph": .string(sealed(paragraph))]
        return AsyncThrowingStream { continuation in
            let nonce = UUID().uuidString
            let heard = Heard()
            let task = Task {
                let uid: String
                do { uid = try await client.auth.session.user.id.uuidString.lowercased() } catch { continuation.finish(throwing: error); return }
                let channel = client.channel("secrets:\(uid)") { $0.isPrivate = true }
                let texts = channel.broadcastStream(event: "assist_text"), failed = channel.broadcastStream(event: "failed")
                do { try await channel.subscribeWithError() } catch { continuation.finish(throwing: error); return }
                func mine(_ m: JSONObject) -> [String: AnyJSON]? {
                    guard case .object(let p)? = m["payload"], p["nonce"]?.stringValue == nonce else { return nil }
                    return p
                }
                let outcome: Error? = await withTaskGroup(of: Error?.self) { group in
                    group.addTask {
                        var from: String?
                        for await m in texts {
                            guard let p = mine(m) else { continue }
                            let src = p["src"]?.stringValue ?? ""
                            if from == nil { from = src } else if from != src { continue }
                            heard.set()
                            let raw = p["text"]?.stringValue ?? ""
                            continuation.yield(E2E.open(E2E.current, raw) ?? raw)
                            if p["done"]?.boolValue == true { return nil }
                        }
                        return CancellationError()
                    }
                    group.addTask {
                        for await m in failed { if let p = mine(m) { return StoreError.said(p["why"]?.stringValue ?? "O Bot não conseguiu agora.") } }
                        return CancellationError()
                    }
                    group.addTask {
                        try? await Task.sleep(for: .seconds(15))
                        if !heard.value { return StoreError.said("O Mac não respondeu. Abra o Bots no Mac (com o agente ligado) e tente de novo.") }
                        try? await Task.sleep(for: .seconds(150))
                        return StoreError.said("O Bot demorou demais. Tente de novo.")
                    }
                    var m = message; m["nonce"] = .string(nonce)
                    await channel.broadcast(event: "page_assist", message: m)
                    let first = await group.next() ?? nil
                    group.cancelAll()
                    return first
                }
                if Task.isCancelled { await channel.broadcast(event: "page_assist_stop", message: ["nonce": .string(nonce)]) }
                await client.removeChannel(channel)
                if let outcome, !(outcome is CancellationError) { continuation.finish(throwing: outcome) } else { continuation.finish() }
            }
            continuation.onTermination = { reason in if case .cancelled = reason { task.cancel() } }
        }
    }
    /// Whether botd said anything yet (the first 15 s decide if the Mac is there).
    private final class Heard: @unchecked Sendable {
        private let lock = NSLock()
        private var got = false
        func set() { lock.lock(); got = true; lock.unlock() }
        var value: Bool { lock.lock(); defer { lock.unlock() }; return got }
    }

    func sendInThread(conversationId: String, body: String, clientId: String, parentId: String) async throws {
        try await sendMessage(conversationId: conversationId, body: body, clientId: clientId, payload: ["thread_parent_id": .string(parentId)])
    }
    /// The screen channel, private (RLS on realtime.messages, migration 0016): only you can use it.
    private var screenChannel: RealtimeChannelV2?
    func screenFrames() -> AsyncStream<ScreenFrame> {
        let client = self.client
        return AsyncStream { continuation in
            let task = Task {
                guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { continuation.finish(); return }
                let channel = client.channel("screen:\(uid)") { $0.isPrivate = true }
                self.screenChannel = channel
                let frames = channel.broadcastStream(event: "frame")
                let clips = channel.broadcastStream(event: "clipboard")
                let pointers = channel.broadcastStream(event: "pointer")
                do { try await channel.subscribeWithError() } catch { continuation.finish(); return }
                Task {
                    for await message in clips {
                        guard case .object(let p)? = message["payload"] else { continue }
                        continuation.yield(ScreenFrame(jpeg: nil, control: true, off: false, clipboard: p["text"]?.stringValue ?? ""))
                    }
                }
                // Where the Bot just clicked or typed, between the pictures (botd/src/screen-pointer.ts).
                Task {
                    for await message in pointers {
                        guard case .object(let p)? = message["payload"],
                              let pointer = ScreenPointer.from(p.compactMapValues { v -> Any? in
                                  switch v { case .string(let s): s; case .integer(let i): NSNumber(value: i); case .double(let d): NSNumber(value: d); default: nil }
                              }) else { continue }
                        continuation.yield(ScreenFrame(jpeg: nil, control: false, off: false, pointer: pointer))
                    }
                }
                // No "watch" from here: the screen asks with its Bot, so the main screen never flashes first.
                for await message in frames {
                    guard case .object(let p)? = message["payload"] else { continue }
                    continuation.yield(ScreenFrame(jpeg: p["jpg"]?.stringValue.flatMap { Data(base64Encoded: $0) },
                                                   control: p["control"]?.boolValue ?? false, together: p["together"]?.boolValue ?? false,
                                                   stats: p["stats"]?.objectValue.flatMap { s in Self.number(s["cpu"]).map { cpu in
                                                       ComputerStats(cpu: Int(cpu), memUsed: Self.number(s["mem_used"]) ?? 0, memTotal: Self.number(s["mem_total"]) ?? 0,
                                                                     diskUsed: Self.number(s["disk_used"]) ?? 0, diskTotal: Self.number(s["disk_total"]) ?? 0) } },
                                                   off: p["off"]?.boolValue ?? false, none: p["none"]?.boolValue ?? false,
                                                   asleep: p["asleep"]?.boolValue ?? false, full: p["full"]?.boolValue ?? false,
                                                   error: p["error"]?.stringValue))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in
                task.cancel()
                Task { if let c = self.screenChannel { await client.removeChannel(c) }; self.screenChannel = nil }
            }
        }
    }
    /// A number from a broadcast, whole or not (JSON has no difference; AnyJSON does).
    private static func number(_ v: AnyJSON?) -> Double? {
        switch v {
        case .integer(let i)?: Double(i)
        case .double(let d)?: d
        default: nil
        }
    }
    func screenSend(_ event: String, _ payload: [String: JSONValue]) async {
        let message: JSONObject = payload.mapValues(Self.anyJSON)
        await screenChannel?.broadcast(event: event, message: message)
    }
    private static func anyJSON(_ v: JSONValue) -> AnyJSON {
        switch v {
        case .string(let s): .string(s)
        case .number(let n): .double(n)
        case .bool(let b): .bool(b)
        case .array(let a): .array(a.map(anyJSON))
        case .object(let o): .object(o.mapValues(anyJSON))
        case .null: .null
        }
    }

    /// A big file goes in pieces of this size, each sealed on its own, at "<path>.parts-N/0", "/1"…
    /// (one piece in memory at a time, and each fits any plan's limit per file in Storage).
    static let partBytes = 32 * 1024 * 1024
    /// How many pieces a stored path has ("…mov.parts-31"), or nil for a file in one piece.
    nonisolated static func parts(of storagePath: String) -> Int? {
        guard let r = storagePath.range(of: #"\.parts-(\d+)$"#, options: .regularExpression) else { return nil }
        return Int(storagePath[r].dropFirst(".parts-".count))
    }

    func downloadFile(storagePath: String) async throws -> Data {
        let pieces = Self.parts(of: storagePath).map { n in (0..<n).map { "\(storagePath)/\($0)" } } ?? [storagePath]
        var out = Data()
        for path in pieces {
            let raw = try await client.storage.from("uploads").download(path: path)
            guard let plain = E2E.openBytes(E2E.current, raw) else { throw StoreError.http(403, "Este arquivo está protegido e este aparelho não tem a chave.") }
            out.append(plain)
        }
        return out
    }
    func upload(fileAt url: URL, botId: String?, conversationId: String) async throws -> Attachment {
        try await groupKeyReady(conversationId)   // sealed for the group, before a byte goes up
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let isVideo = UTType(filenameExtension: url.pathExtension)?.conforms(to: .movie) == true
        let limit = isVideo ? AppModel.maxVideoBytes : AppModel.maxUploadBytes
        guard size <= limit else { throw StoreError.http(413, "\(url.lastPathComponent) tem mais de \(isVideo ? "1 GB" : "250 MB")") }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let name = url.lastPathComponent
        let safe = name.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
        // A group with colleagues: its own folder (its members read it), sealed with its key.
        let shared = groupInfo(conversationId) != nil
        let group = groupKey(conversationId)
        let key = shared ? group?.key : writeKey
        let seal = { (d: Data) in key.map { E2E.sealBytes($0, d, group: group) } ?? d }
        // Encrypted: the file in Storage has no name to read (only its kind); the name goes in files, sealed.
        let stored = key == nil ? "\(UUID().uuidString.prefix(6).lowercased())-\(safe)"
            : UUID().uuidString.lowercased() + (url.pathExtension.isEmpty ? "" : ".\(url.pathExtension.lowercased())")
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        var storagePath = shared ? "groups/\(conversationId)/\(uid)/\(stored)" : "\(uid)/\(stored)"
        let options = FileOptions(contentType: key == nil ? mime : "application/octet-stream", upsert: true)
        if size <= Self.partBytes {
            let data = try Data(contentsOf: url)
            let body = seal(data)
            try await client.storage.from("uploads").upload(storagePath, data: body, options: options)
        } else {
            // In pieces, read one at a time; a piece that fails (a moment without signal) is tried again.
            let n = (size + Self.partBytes - 1) / Self.partBytes
            storagePath += ".parts-\(n)"
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            for i in 0..<n {
                let chunk = try handle.read(upToCount: Self.partBytes) ?? Data()
                let body = seal(chunk)
                var tries = 0
                while true {
                    do { try await client.storage.from("uploads").upload("\(storagePath)/\(i)", data: body, options: options); break }
                    catch { tries += 1; if tries >= 3 { throw error }; try await Task.sleep(for: .seconds(2 * tries)) }
                }
            }
        }
        struct Row: Encodable { let user_id: String; let bot_id: String?; let conversation_id: String; let origin = "user_upload"; let name: String; let mime: String; let size_bytes: Int; let local_path: String; let storage_path: String }
        struct Id: Decodable { let id: String }
        let relative = "anexos/\(stored)"
        if isGuest(conversationId) {
            // Someone else's group: registered as the owner's file (group_add_file), so his botd brings it in.
            struct P: Encodable { let p_conversation: String; let p_name: String; let p_mime: String; let p_size: Int; let p_storage_path: String }
            let id: String = try await client.rpc("group_add_file", params: P(p_conversation: conversationId, p_name: sealed(name, in: conversationId),
                                                                               p_mime: mime, p_size: size, p_storage_path: storagePath)).execute().value
            return Attachment(fileId: id, name: name, path: relative, mime: mime, storagePath: storagePath)
        }
        let made: Id = try await client.from("files")
            .insert(Row(user_id: uid, bot_id: botId, conversation_id: conversationId, name: sealed(name, in: conversationId), mime: mime, size_bytes: size,
                        local_path: AppModel.workspace.appending(path: relative).path, storage_path: storagePath))
            .select("id").single().execute().value
        return Attachment(fileId: made.id, name: name, path: relative, mime: mime, storagePath: storagePath)
    }
    func setTeam(conversationId: String, leaderBotId: String?, team: TeamInfo?) async throws {
        struct Patch: Encodable {
            let leader_bot_id: String?; let team: AnyJSON
            func encode(to e: Encoder) throws { var c = e.container(keyedBy: K.self); try c.encode(leader_bot_id, forKey: .leader_bot_id); try c.encode(team, forKey: .team) }
            enum K: String, CodingKey { case leader_bot_id, team }
        }
        var json: AnyJSON = .null
        if let team, let data = try? JSONEncoder().encode(team), let obj = try? JSONSerialization.jsonObject(with: data) {
            let value = writeKey.flatMap { E2E.sealJSON($0, obj) } ?? obj
            if let back = try? JSONSerialization.data(withJSONObject: value) { json = (try? JSONDecoder().decode(AnyJSON.self, from: back)) ?? .null }
        }
        try await client.from("conversations").update(Patch(leader_bot_id: leaderBotId, team: json)).eq("id", value: conversationId).execute()
    }
    func saveTeamItem(_ item: TeamItem, isNew: Bool) async throws {
        struct Row: Encodable {
            let id: String; let conversation_id: String; let kind: String; let title: String; let body: String
            let status: String; let assignee_bot_id: String?; let position: Double
            func encode(to e: Encoder) throws {
                var c = e.container(keyedBy: K.self)
                try c.encode(id, forKey: .id); try c.encode(conversation_id, forKey: .conversation_id); try c.encode(kind, forKey: .kind)
                try c.encode(title, forKey: .title); try c.encode(body, forKey: .body); try c.encode(status, forKey: .status)
                try c.encode(assignee_bot_id, forKey: .assignee_bot_id); try c.encode(position, forKey: .position)
            }
            enum K: String, CodingKey { case id, conversation_id, kind, title, body, status, assignee_bot_id, position }
        }
        let row = Row(id: item.id, conversation_id: item.conversationId, kind: item.kind, title: sealed(item.title), body: sealed(item.body),
                      status: item.status, assignee_bot_id: item.assigneeBotId, position: item.position)
        if isNew { try await client.from("team_items").insert(row).execute() }
        else { try await client.from("team_items").update(row).eq("id", value: item.id).execute() }
    }
    func deleteTeamItem(id: String) async throws {
        try await client.from("team_items").delete().eq("id", value: id).execute()
    }
    func renameGroup(id: String, title: String) async throws {
        struct P: Encodable { let p_conversation: String; let p_title: String }
        try await client.rpc("rename_group", params: P(p_conversation: id, p_title: sealed(title))).execute()
    }
    func addGroupMember(conversationId: String, botId: String) async throws {
        // Someone else's group (you're an admin there): your Bot visits it, answering from your computer (migration 53).
        if isGuest(conversationId) {
            struct G: Encodable { let p_conversation: String; let p_bot_ids: [String] }
            try await client.rpc("add_group_bots", params: G(p_conversation: conversationId, p_bot_ids: [botId])).execute()
            return
        }
        struct P: Encodable { let p_conversation: String; let p_bot: String }
        try await client.rpc("add_group_member", params: P(p_conversation: conversationId, p_bot: botId)).execute()
    }
    func removeGroupMember(conversationId: String, botId: String) async throws {
        struct P: Encodable { let p_conversation: String; let p_bot: String }
        // Someone else's group: your visiting Bot leaves through remove_group_bot (migration 53).
        if isGuest(conversationId) {
            try await client.rpc("remove_group_bot", params: P(p_conversation: conversationId, p_bot: botId)).execute()
            return
        }
        try await client.rpc("remove_group_member", params: P(p_conversation: conversationId, p_bot: botId)).execute()
        // Your group with colleagues: a colleague's visiting Bot is their row, which the call above can't touch.
        if groupInfo(conversationId) != nil {
            _ = try? await client.rpc("remove_group_bot", params: P(p_conversation: conversationId, p_bot: botId)).execute()
        }
    }
    func createFolder(title: String, botIds: [String]) async throws -> String {
        struct P: Encodable { let p_title: String?; let p_bot_ids: [String] }
        do {
            let data = try await client.rpc("create_folder", params: P(p_title: sealed(Optional(title)), p_bot_ids: botIds)).execute().data
            guard let id = try? JSONDecoder().decode(String.self, from: data), !id.isEmpty else {
                throw StoreError.said("A pasta foi criada, mas não deu para abri-la agora. Ela aparece na lista em instantes.")
            }
            return id.lowercased()
        } catch where Self.missingFunction(error) && botIds.count >= 2 {
            // The database without migration 39 yet: a folder of 2 or more still works the old way.
            return try await createGroup(title: title, botIds: botIds)
        }
    }
    func removeFolderMember(conversationId: String, botId: String) async throws {
        struct P: Encodable { let p_conversation: String; let p_bot: String }
        do { try await client.rpc("remove_folder_member", params: P(p_conversation: conversationId, p_bot: botId)).execute() }
        catch where Self.missingFunction(error) { try await removeGroupMember(conversationId: conversationId, botId: botId) }
    }
    /// PostgREST's "no such function" (a migration not run yet).
    private static func missingFunction(_ error: Error) -> Bool {
        let s = String(describing: error)
        return s.contains("PGRST202") || s.contains("Could not find the function")
    }
    func addConnector(_ draft: ConnectorDraft) async throws -> String {
        struct Row: Encodable { let user_id: String; let kind: String; let provider: String; let display_name: String; let url: String?; let config: [String: JSONValue]; let approval: String; let catalog_id: String? }
        struct Id: Decodable { let id: String }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let made: Id = try await client.from("connectors")
            .insert(Row(user_id: uid, kind: draft.kind, provider: draft.provider, display_name: draft.name, url: draft.config["url"]?.string,
                        config: draft.config, approval: draft.approval, catalog_id: draft.catalogId))
            .select("id").single().execute().value
        try? await addSkills(draft.skills, connectorId: made.id)
        return made.id
    }
    func addSkills(_ skills: [BundledSkill], connectorId: String) async throws {
        guard !skills.isEmpty else { return }
        struct SkillRow: Encodable { let user_id: String; let name: String; let slug: String; let when_to_use: String; let instructions: String; let status = "active"; let connector_id: String }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("skills").upsert(skills.map {
            SkillRow(user_id: uid, name: $0.name, slug: $0.slug, when_to_use: sealed($0.whenToUse), instructions: sealed($0.instructions), connector_id: connectorId)
        }, onConflict: "user_id,slug", ignoreDuplicates: true).execute()
    }
    func updateConnector(id: String, status: String?, approval: String?) async throws {
        var patch: [String: String] = [:]
        if let status { patch["status"] = status }
        if let approval { patch["approval"] = approval }
        guard !patch.isEmpty else { return }
        try await client.from("connectors").update(patch).eq("id", value: id).execute()
    }
    func deleteConnector(id: String) async throws { try await client.from("connectors").delete().eq("id", value: id).execute() }
    /// Over your private channel "secrets:<id>" (migration 29): never stored, sealed when encryption
    /// is on. botd on the Mac writes it into its token file and answers; no answer means the Mac
    /// (or its Bots) isn't on, and the caller undoes the connection.
    /// Atualizar on an engine's update notice: botd on the Mac runs that CLI's own update (a few
    /// minutes at most) and answers over the private channel.
    func updateEngine(id: String, progress: @escaping @Sendable (Int) -> Void) async throws {
        _ = try await sendPrivate(event: "engine_update", ["engine": .string(id)], refused: "O Mac não conseguiu atualizar.", wait: .seconds(330), progress: progress)
    }
    func sendConnectorSecret(connectorId: String, secret: String) async throws {
        try await sendPrivate(event: "put", ["id": .string(connectorId), "secret": .string(sealed(secret))], refused: "O Mac recusou o token.")
    }

    func sendLogin(messageId: String, values: [String: String]?) async throws {
        var msg: [String: AnyJSON] = ["message_id": .string(messageId)]
        if let values {
            let json = String(decoding: try JSONSerialization.data(withJSONObject: values), as: UTF8.self)
            msg["values"] = .string(sealed(json))
        } else { msg["dismiss"] = .bool(true) }
        try await sendPrivate(event: "login", msg, refused: "O Mac não conseguiu preencher.")
    }

    func sendKey(messageId: String, value: String?) async throws {
        var msg: [String: AnyJSON] = ["message_id": .string(messageId)]
        if let value { msg["value"] = .string(sealed(value)) } else { msg["dismiss"] = .bool(true) }
        try await sendPrivate(event: "key_put", msg, refused: "O Mac não conseguiu guardar a chave.")
    }

    func manageKeys(_ event: String, name: String?, value: String?) async throws -> [KeysList.Key] {
        var msg: [String: AnyJSON] = [:]
        if let name { msg["name"] = .string(name) }
        if let value { msg["value"] = .string(sealed(value)) }
        let answer = try await sendPrivate(event: event, msg, refused: "O Mac não respondeu.")
        guard case .array(let list)? = answer["keys"] else { return [] }
        return list.compactMap { v in
            guard case .object(let o) = v, let n = o["name"]?.stringValue else { return nil }
            return KeysList.Key(name: n, last4: o["last4"]?.stringValue ?? "")
        }
    }

    func manageLogins(_ event: String, host: String?, allowed: SavedLogins.Allowed?, password: String?) async throws -> Data {
        var msg: [String: AnyJSON] = [:]
        if let host { msg["host"] = .string(host) }
        if let allowed { msg["allowed"] = { switch allowed { case .all: .string("all"); case .only(let ids): .array(ids.map { .string($0) }) } }() }
        if let password { msg["value"] = .string(sealed(password)) }
        let answer = try await sendPrivate(event: event, msg, refused: "O Mac não respondeu.")
        guard case .array(let list)? = answer["logins"] else { throw StoreError.said("O Mac respondeu sem os logins. Atualize o Bots no Mac.") }
        return try JSONEncoder().encode(list)
    }

    func manageContact(_ change: String?) async throws -> Data {
        let msg: [String: AnyJSON] = change.map { ["value": .string(sealed($0))] } ?? [:]
        let answer = try await sendPrivate(event: change == nil ? "contact_get" : "contact_set", msg, refused: "O Mac não respondeu.")
        guard case .object(let o)? = answer["contact"] else { throw StoreError.said("O Mac respondeu sem os dados. Atualize o Bots no Mac.") }
        return try JSONEncoder().encode(o)
    }

    /// An app's server started on the computer and its tools listed (secret-relay.ts "app_check").
    func checkApp(id: String) async throws -> AppModel.AppCheck {
        let answer = try await sendPrivate(event: "app_check", ["id": .string(id)], refused: "O computador não respondeu.", wait: .seconds(60))
        guard let ok = answer["ok"]?.boolValue else { throw StoreError.said("O computador não sabe testar apps ainda. Atualize o Bots nele.") }
        return ok ? .ok(answer["tools"]?.arrayValue?.count ?? 0) : .failed(answer["why"]?.stringValue ?? "Não conectou.")
    }

    func checkFolders() async throws -> [String: String] {
        let answer = try await sendPrivate(event: "folders_check", [:], refused: "O Mac não respondeu.")
        guard case .object(let o)? = answer["folders"] else { throw StoreError.said("O Mac respondeu sem as pastas. Atualize o Bots no Mac.") }
        return o.compactMapValues(\.stringValue)
    }

    func manageOnePassword(_ change: OnePasswordInfo?) async throws -> OnePasswordInfo {
        let msg: [String: AnyJSON] = change.map { ["enabled": .bool($0.enabled), "bots": .array($0.bots.map { .string($0) })] } ?? [:]
        let answer = try await sendPrivate(event: change == nil ? "onepassword_get" : "onepassword_set", msg, refused: "O Mac não respondeu.")
        guard case .object(let p)? = answer["onepassword"] else { throw StoreError.said("O Mac respondeu sem o 1Password. Atualize o Bots no Mac.") }
        return OnePasswordInfo(enabled: p["enabled"]?.boolValue ?? false, bots: p["bots"]?.arrayValue?.compactMap(\.stringValue) ?? [], status: p["status"]?.stringValue ?? "missing")
    }

    func managePayments(_ change: PaymentInfo?) async throws -> PaymentInfo {
        var msg: [String: AnyJSON] = [:]
        if let c = change {
            msg = ["enabled": .bool(c.enabled), "per_purchase": .double(c.perPurchase), "per_month": .double(c.perMonth), "bots": .array(c.bots.map { .string($0) })]
        }
        let answer = try await sendPrivate(event: change == nil ? "payments_get" : "payments_set", msg, refused: "O Mac não respondeu.")
        guard case .object(let p)? = answer["payments"] else { throw StoreError.said("O Mac respondeu sem os pagamentos. Atualize o Bots no Mac.") }
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var info = PaymentInfo(enabled: p["enabled"]?.boolValue ?? false, perPurchase: Self.number(p["per_purchase"]) ?? 60, perMonth: Self.number(p["per_month"]) ?? 200,
                               bots: p["bots"]?.arrayValue?.compactMap(\.stringValue) ?? [], month: Self.number(p["month"]) ?? 0)
        info.recent = (p["recent"]?.arrayValue ?? []).compactMap { v in
            guard case .object(let o) = v else { return nil }
            return PaymentInfo.Paid(at: o["at"]?.stringValue.flatMap { iso.date(from: $0) }, amount: Self.number(o["amount"]) ?? 0,
                                    what: o["what"]?.stringValue ?? "", site: o["site"]?.stringValue ?? "", bot: o["bot"]?.stringValue ?? "")
        }
        return info
    }

    /// Unlocking with another device (KeyHandoff): waits on your private channel for the sealed key sent to
    /// this request, up to `wait`; nil if none came.
    func receiveKeyHandoff(request: String, wait: Duration = .seconds(600)) async -> String? {
        guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { return nil }
        let channel = client.channel("secrets:\(uid)") { $0.isPrivate = true }
        let stream = channel.broadcastStream(event: "key_handoff")
        guard (try? await channel.subscribeWithError()) != nil else { return nil }
        let got: String? = await withTaskGroup(of: String?.self) { group in
            group.addTask {
                for await m in stream {
                    guard case .object(let p)? = m["payload"], p["request"]?.stringValue == request else { continue }
                    return p["sealed"]?.stringValue
                }
                return nil
            }
            group.addTask { try? await Task.sleep(for: wait); return nil }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        await client.removeChannel(channel)
        return got
    }
    /// The other side: the sealed key, to that request, over your private channel.
    func sendKeyHandoff(request: String, sealed: String) async throws {
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let channel = client.channel("secrets:\(uid)") { $0.isPrivate = true }
        try await channel.subscribeWithError()
        await channel.broadcast(event: "key_handoff", message: ["request": .string(request), "sealed": .string(sealed)])
        try? await Task.sleep(for: .milliseconds(500))
        await client.removeChannel(channel)
    }

    /// One message to botd over your private channel ("secrets:<id>"), waiting for its answer (returned).
    @discardableResult
    /// `progress`: botd's "engine_progress" for this request (a percentage), while it waits for the answer.
    private func sendPrivate(event: String, _ message: [String: AnyJSON], refused: String, wait: Duration = .seconds(15),
                             progress: (@Sendable (Int) -> Void)? = nil) async throws -> [String: AnyJSON] {
        enum Outcome: Sendable { case saved([String: AnyJSON]), failed(String), timeout }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let channel = client.channel("secrets:\(uid)") { $0.isPrivate = true }
        let saved = channel.broadcastStream(event: "saved"), failed = channel.broadcastStream(event: "failed")
        let steps = channel.broadcastStream(event: "engine_progress")
        try await channel.subscribeWithError()
        let nonce = UUID().uuidString
        func mine(_ m: JSONObject) -> [String: AnyJSON]? {
            guard case .object(let p)? = m["payload"], p["nonce"]?.stringValue == nonce else { return nil }
            return p
        }
        let outcome: Outcome = await withTaskGroup(of: Outcome.self) { group in
            group.addTask { for await m in saved { if let p = mine(m) { return .saved(p) } }; return .timeout }
            group.addTask { for await m in failed { if let p = mine(m) { return .failed(p["why"]?.stringValue ?? refused) } }; return .timeout }
            group.addTask { try? await Task.sleep(for: wait); return .timeout }
            if let progress {
                // Never ends by itself: cancelled with the others once the answer comes.
                group.addTask {
                    for await m in steps { if let p = mine(m), let pct = p["pct"]?.intValue { progress(pct) } }
                    try? await Task.sleep(for: wait); return .timeout
                }
            }
            var m = message; m["nonce"] = .string(nonce)
            await channel.broadcast(event: event, message: m)
            let first = await group.next() ?? .timeout
            group.cancelAll()
            return first
        }
        await client.removeChannel(channel)
        switch outcome {
        case .saved(let p): return p
        case .failed(let why): throw StoreError.http(422, why)
        case .timeout: throw StoreError.http(504, "O Mac não respondeu. Abra o Bots no Mac (com o agente ligado) e tente de novo.")
        }
    }
    func updateConnectorConfig(id: String, config: [String: JSONValue]) async throws {
        struct Patch: Encodable { let config: [String: JSONValue] }
        try await client.from("connectors").update(Patch(config: config)).eq("id", value: id).execute()
    }
    func sendCallMessage(_ m: CallMessage) async throws {
        var payload: [String: JSONValue] = ["voice_call": .string(m.callId)]
        if m.end {
            payload["call_end"] = .bool(true)
            if let late = m.late, !late.isEmpty { payload["late"] = .string(String(late.prefix(2000))) }
        } else {
            payload["voice"] = .string(m.voice); payload["speed"] = .number(m.speed)
            if let endedAt = m.endedAt { payload["ended_at"] = .number(Double(endedAt)) }
            if m.opus { payload["opus"] = .bool(true) }
        }
        if let turn = m.turn { payload["turn_id"] = .string(turn) }
        // The turn's id is its client_id: a resend is the same message (send_message keeps one per
        // client_id, and starts no second run). The hang-up note has one per call, for the same reason.
        let clientId = m.end ? "call-end-\(m.callId)" : m.turn ?? UUID().uuidString
        try await sendMessage(conversationId: m.conversationId, body: m.body, clientId: clientId, payload: payload)
    }

    /// The call's channel: botd broadcasts each spoken piece (base64 Opus or MP3), in order, and
    /// whether the channel is up as it changes (the call ends only after it's been down a while).
    func callAudio(callId: String) -> AsyncStream<CallFeed> {
        let channel = client.channel("call:\(callId)")
        let messages = channel.broadcastStream(event: "audio")
        let client = self.client
        return AsyncStream { continuation in
            let status = Task {
                for await s in channel.statusChange { continuation.yield(.up(s == .subscribed)) }
            }
            let task = Task {
                // Again until it takes: the call's 30 s to connect decide when to give up, not one try.
                while !Task.isCancelled {
                    do { try await channel.subscribeWithError(); break }
                    catch { continuation.yield(.up(false)); try? await Task.sleep(for: .seconds(2)) }
                }
                for await message in messages {
                    guard case .object(let p)? = message["payload"] else { continue }
                    let sound = (p["opus"]?.stringValue ?? p["mp3"]?.stringValue).flatMap { Data(base64Encoded: $0) }
                    let chunk = CallChunk(seq: p["seq"]?.intValue ?? 0, text: p["text"]?.stringValue ?? "", sound: sound,
                                          done: p["done"]?.boolValue ?? false, error: p["error"]?.stringValue, turn: p["turn"]?.stringValue)
                    continuation.yield(.chunk(chunk))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in
                task.cancel(); status.cancel()
                Task { await client.removeChannel(channel) }
            }
        }
    }

    /// "This device is in use" (every 30 s while it is): notices go only where you are (botd skips the
    /// iPhone's push while the Mac is in use; the Mac stays quiet while the iPhone is).
    func sayInUse(device: String, active: Bool = true) async {
        guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { return }
        let channel = client.channel("presence:\(uid)")
        _ = try? await channel.httpSend(event: active ? "active" : "inactive", message: ["device": device])
        await client.removeChannel(channel)
    }
    /// You started typing in a conversation: botd wakes the Bots' computer ahead if its Bot uses it.
    /// A click on a sleeping Bot's Computador tab: botd opens that Bot's screen (and wakes the computer)
    /// now. Only waking the computer left its screen closed, and the card spun forever (Alex, 20/10).
    func sayOpenScreen(botId: String) async {
        guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { return }
        let channel = client.channel("presence:\(uid)")
        _ = try? await channel.httpSend(event: "screen", message: ["bot_id": botId])
        await client.removeChannel(channel)
    }

    /// Back to sleep (you left its chat 30 s ago and it isn't working): botd frees its screen.
    func sayRestScreen(botId: String) async {
        guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { return }
        let channel = client.channel("presence:\(uid)")
        _ = try? await channel.httpSend(event: "screen_rest", message: ["bot_id": botId])
        await client.removeChannel(channel)
    }

    func sayTyping(conversationId: String) async {
        guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { return }
        let channel = client.channel("presence:\(uid)")
        _ = try? await channel.httpSend(event: "typing", message: ["conversation_id": conversationId])
        await client.removeChannel(channel)
    }
    /// The other devices saying they're in use (the device's name each time).
    func inUseElsewhere() -> AsyncStream<String> {
        let client = self.client
        return AsyncStream { continuation in
            let task = Task {
                guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { continuation.finish(); return }
                let channel = client.channel("presence:\(uid)")
                let events = channel.broadcastStream(event: "active")
                do { try await channel.subscribeWithError() } catch { continuation.finish(); return }
                for await message in events {
                    if case .object(let p)? = message["payload"], let d = p["device"]?.stringValue { continuation.yield(d) }
                }
                await client.removeChannel(channel)
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// The key goes only over your private channel ("secrets:<id>"); botd answers there with where it listens.
    func callLine(callId: String, key: String?) async -> CallLineAnswer {
        // Hanging up: botd's answer is its word that it let go of the call (the app waits up to 3 s for it).
        guard let key else {
            do { _ = try await sendPrivate(event: "call_unlink", ["call_id": .string(callId)], refused: "", wait: .seconds(3)); return .noLine }
            catch let StoreError.http(code, _) where code == 422 { return .noLine }   // it answered, without a line
            catch { return .noAnswer }
        }
        // 8 s, not 4: the call goes by the cloud meanwhile, so waiting costs nothing, and a slow
        // private channel (it subscribes first) left every call without its line.
        let p: [String: AnyJSON]
        do { p = try await sendPrivate(event: "call_line", ["call_id": .string(callId), "key": .string(key)], refused: "", wait: .seconds(8)) }
        catch let StoreError.http(code, why) where code == 422 {
            AppLog.note("ligação", "sem linha direta: \(why.isEmpty ? "o Mac não abriu a linha" : why)"); return .noLine
        }
        catch { AppLog.note("ligação", "sem linha direta: o Mac não respondeu ao pedido (\(error.localizedDescription))"); return .noAnswer }
        if p["busy"]?.boolValue == true { return .busy }
        guard let port = p["port"]?.intValue, port > 0, port < 65536, case .array(let hosts)? = p["hosts"] else {
            AppLog.note("ligação", "sem linha direta: resposta do Mac sem porta ou endereços"); return .noLine
        }
        return .line(port: UInt16(port), hosts: hosts.compactMap(\.stringValue))
    }

    /// Asks botd (on the Mac) to load the voice model now and, for a call starting, to start the
    /// Bot's first turn ahead (it answers your first words without starting up).
    func warmVoice(voice: String, conversationId: String?) async {
        guard let uid = try? await client.auth.session.user.id.uuidString.lowercased() else { return }
        let channel = client.channel("voice:\(uid)")
        var message = ["voice": voice]
        if let conversationId { message["conversation_id"] = conversationId }
        _ = try? await channel.httpSend(event: "warm", message: message)
        await client.removeChannel(channel)
    }

    /// "Ouvir" in a call's voices: one sentence from the Mac's voice, over your private channel (secrets:).
    func previewVoice(voice: String, speed: Double, text: String) async throws -> Data {
        let p = try await sendPrivate(event: "voice_preview", ["voice": .string(voice), "speed": .double(speed), "text": .string(text)],
                                      refused: "A voz do Mac não respondeu.", wait: .seconds(30))
        guard let b64 = p["mp3"]?.stringValue, let data = Data(base64Encoded: b64) else { throw StoreError.http(502, "A voz do Mac não respondeu.") }
        return data
    }

    /// Pausing keeps the schedule; turning back on clears next_run_at so botd starts from the next slot.
    func setRoutineEnabled(id: String, enabled: Bool) async throws {
        struct Patch: Encodable {
            let enabled: Bool; let clear: Bool
            enum K: String, CodingKey { case enabled, next_run_at }
            func encode(to e: Encoder) throws {
                var c = e.container(keyedBy: K.self)
                try c.encode(enabled, forKey: .enabled)
                if clear { try c.encodeNil(forKey: .next_run_at) }
            }
        }
        try await client.from("routines").update(Patch(enabled: enabled, clear: enabled)).eq("id", value: id).execute()
    }
    func deleteSkill(id: String) async throws { try await client.from("skills").delete().eq("id", value: id).execute() }
    func setSkillOwner(id: String, botId: String?) async throws {
        struct Patch: Encodable { let bot_id: String?; func encode(to e: Encoder) throws { var c = e.container(keyedBy: K.self); try c.encode(bot_id, forKey: .bot_id) }; enum K: String, CodingKey { case bot_id } }
        try await client.from("skills").update(Patch(bot_id: botId)).eq("id", value: id).execute()
    }
    func createRoutine(botId: String, _ item: RoutineImport.Item) async throws {
        struct Row: Encodable {
            let user_id: String; let bot_id: String; let name: String; let instructions: String; let cron: String; let timezone: String
            let enabled = true; let trigger = "schedule"; let next_run_at: String?; let trigger_config: [String: JSONValue]
        }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        // A cron routine without next_run_at: botd works it out. A one-off ("em"): that moment, then it turns off.
        try await client.from("routines").insert(Row(user_id: uid, bot_id: botId, name: sealed(item.name), instructions: sealed(item.instructions),
                                                    cron: item.cron, timezone: item.timezone, next_run_at: item.at.map { ISO8601DateFormatter().string(from: $0) },
                                                    trigger_config: item.at == nil ? [:] : ["once": .bool(true)])).execute()
    }
    func deleteRoutine(id: String) async throws { try await client.from("routines").delete().eq("id", value: id).execute() }
    /// "Testar agora": a queued test row; botd picks it up and runs the routine right away.
    func testRoutine(id: String) async throws {
        struct Row: Encodable { let user_id: String; let routine_id: String; let scheduled_for: String; let is_test = true; let status = "queued" }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let now = ISO8601DateFormatter().string(from: .now)
        try await client.from("routine_runs").insert(Row(user_id: uid, routine_id: id, scheduled_for: now)).execute()
    }
    func registerFile(name: String, localPath: String, sizeBytes: Int, mime: String, botId: String?, conversationId: String) async throws -> String {
        struct Row: Encodable { let user_id: String; let bot_id: String?; let conversation_id: String; let origin = "user_upload"; let name: String; let mime: String; let size_bytes: Int; let local_path: String }
        struct Id: Decodable { let id: String }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        let made: Id = try await client.from("files")
            .insert(Row(user_id: uid, bot_id: botId, conversation_id: conversationId, name: sealed(name), mime: mime, size_bytes: sizeBytes, local_path: localPath))
            .select("id").single().execute().value
        return made.id
    }
    func toggleReaction(messageId: String, emoji: String) async throws {
        struct Id: Decodable { let id: String }
        let removed: [Id] = try await client.from("reactions").delete()
            .eq("message_id", value: messageId).eq("by_kind", value: "user").eq("emoji", value: emoji)
            .select("id").execute().value
        guard removed.isEmpty else { return }
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("reactions").insert(["user_id": uid, "message_id": messageId, "by_kind": "user", "emoji": emoji]).execute()
    }
    func addMemory(botId: String, kind: String, text: String) async throws {
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("memories").insert(["user_id": uid, "bot_id": botId, "kind": kind, "text": sealed(text)]).execute()
    }
    func deleteMemory(id: String) async throws { try await client.from("memories").delete().eq("id", value: id).execute() }
    func saveDraft(conversationId: String, text: String) async throws {
        try await client.from("conversations").update(["draft": sealed(text)]).eq("id", value: conversationId).execute()
    }
    func updateBot(id: String, label: String?, description: String?) async throws {
        struct Patch: Encodable {
            let label: String?; let description: String?
            enum K: String, CodingKey { case label, description }
            func encode(to e: Encoder) throws {
                var c = e.container(keyedBy: K.self)
                if let label { if label.isEmpty { try c.encodeNil(forKey: .label) } else { try c.encode(label, forKey: .label) } }
                if let description { try c.encode(description, forKey: .description) }
            }
        }
        try await client.from("bots").update(Patch(label: label, description: sealed(description))).eq("id", value: id).execute()
    }
    func markRead(conversationId: String) async throws {
        if isGuest(conversationId) { try await client.rpc("group_mark_read", params: ["p_conversation": conversationId]).execute(); return }
        try await client.from("conversations").update(["last_read_at": Date().ISO8601Format()]).eq("id", value: conversationId).execute()
    }
    func setRoutineConfig(id: String, config: [String: JSONValue]) async throws {
        struct Patch: Encodable { let trigger_config: [String: JSONValue] }
        try await client.from("routines").update(Patch(trigger_config: config)).eq("id", value: id).execute()
    }
    func setRoutineHookSecret(id: String, secret: String, config: [String: JSONValue]) async throws {
        struct Patch: Encodable { let hook_secret: String; let trigger_config: [String: JSONValue] }
        try await client.from("routines").update(Patch(hook_secret: secret, trigger_config: config)).eq("id", value: id).execute()
    }
    func markUnread(conversationId: String, before: Date) async throws {
        let at = before.addingTimeInterval(-1).ISO8601Format(.iso8601.year().month().day().time(includingFractionalSeconds: true))
        try await client.from("conversations").update(["last_read_at": at]).eq("id", value: conversationId).execute()
    }
    func answer(questionId: String, answer: String) async throws {
        if let conv = await conversationOf(question: questionId), groupInfo(conv) != nil {
            try await groupKeyReady(conv)
            // A group with colleagues: sealed with its key; a colleague answers through group_answer.
            try await client.rpc(isGuest(conv) ? "group_answer" : "answer_question", params: ["p_question": questionId, "p_answer": sealed(answer, in: conv)]).execute()
            return
        }
        try await client.rpc("answer_question", params: ["p_question": questionId, "p_answer": sealed(answer)]).execute()
    }
    func dismiss(questionId: String) async throws {
        try await client.from("questions").update(["status": "dismissed"]).eq("id", value: questionId).eq("status", value: "open").execute()
    }
    func decide(approvalId: String, approve: Bool) async throws {
        if let conv = await conversationOf(approval: approvalId), isGuest(conv) {
            // In someone's group: only a card of yours that isn't his alone (group_decide checks both).
            struct P: Encodable { let p_approval: String; let p_approve: Bool }
            try await client.rpc("group_decide", params: P(p_approval: approvalId, p_approve: approve)).execute()
            return
        }
        try await client.from("approvals")
            .update(["status": approve ? "approved" : "rejected", "decided_at": Date().ISO8601Format()])
            .eq("id", value: approvalId).eq("status", value: "pending").execute()
    }

    // MARK: groups with colleagues (migration 49, GroupPeople.swift)

    private final class GroupState: @unchecked Sendable {
        let lock = NSLock()
        var me: String?
        var info: [String: GroupInfo] = [:]
        var keys: [String: E2E.GroupKey] = [:]
        /// The tables are there (migration 49 ran): only then does the live stream ask for them.
        var ready = false
        func read<T>(_ f: (GroupState) -> T) -> T { lock.lock(); defer { lock.unlock() }; return f(self) }
    }
    private let groupState = GroupState()
    var hasGroups: Bool { groupState.read { $0.ready } }
    func groupInfo(_ conversationId: String) -> GroupInfo? { groupState.read { $0.info[conversationId] } }
    func groupKey(_ conversationId: String) -> E2E.GroupKey? { groupState.read { $0.keys[conversationId] } }
    /// Someone else's group you're in (not yours).
    func isGuest(_ conversationId: String) -> Bool {
        groupState.read { s in s.info[conversationId].map { $0.ownerId != s.me } ?? false }
    }

    func groups() async throws -> [GroupInfo] {
        try await loadGroups()
        return groupState.read { Array($0.info.values) }
    }
    func conversations(ids: [String]) async throws -> [Conversation] {
        guard !ids.isEmpty else { return [] }
        let rows: [[String: AnyJSON]] = try await decode("conversations", client.from("conversations").select().in("id", values: ids).execute().data, plain: true)
        var out: [Conversation] = []
        for row in rows { out.append(try JSONDecoder.botd.decode(Conversation.self, from: try await index.withBotIds(row))) }
        return out
    }
    func bots(ids: [String]) async throws -> [Bot] {
        guard !ids.isEmpty else { return [] }
        return try await decode("bots", client.from("bots").select().in("id", values: ids).execute().data)
    }

    /// Who's in each group, what's freed there, and the group's key (opened with this account's key). Your
    /// public key goes up first, so the owner of a group you join can seal the key to you. Before migration
    /// 49: no groups, quietly.
    private func loadGroups() async throws {
        let me = try await client.auth.session.user.id.uuidString.lowercased()
        groupState.read { $0.me = me }
        // In camelCase: the decoder turns the columns' snake_case into it. With snake_case names here every
        // read failed and quietly left the app with no group keys, so a shared group stayed "Mensagem
        // protegida" on the Mac and the iPhone alike (Alex, 23/10).
        struct Person: Decodable { let conversationId: String; let userId: String; let role: String; let name: String; let lastReadAt: Date? }
        struct Setting: Decodable { let conversationId: String; let userId: String; let permissions: GroupPermissions? }
        struct Copy: Decodable { let conversationId: String; let sealed: String }
        struct Photo: Decodable { let userId: String; let avatarUrl: String? }
        // All asked at once: one after another they were four or five trips before the app could open, and
        // each trip to the server is about 0.75 s now (InstaBox, Alex 29/10: "demorando demais de abrir").
        async let peopleQ: [Person] = decode(client.from("conversation_members").select("conversation_id,user_id,role,name,last_read_at").execute().data)
        async let settingsQ: [Setting]? = try? decode(client.from("group_settings").select("conversation_id,user_id,permissions").execute().data)
        async let copiesQ: [Copy]? = try? decode(client.from("group_keys").select("conversation_id,sealed").eq("user_id", value: me).execute().data)
        // Their photos (migration 52); without it yet, initials as before.
        async let photosQ: [Photo]? = try? decode(client.rpc("group_photos").execute().data)
        if let key = E2E.current {
            // Your public key for colleagues: nothing here waits for it.
            struct K: Encodable { let user_id: String; let public_key: String }
            let row = K(user_id: me, public_key: E2E.accountKeyPair(key).publicKey)
            Task { _ = try? await self.client.from("user_keys").upsert(row, onConflict: "user_id").execute() }
        }
        let people: [Person]
        do { people = try await peopleQ } catch { return }
        groupState.read { $0.ready = true }
        let settings = await settingsQ ?? [], copies = await copiesQ ?? []
        var info: [String: GroupInfo] = [:]
        for p in people {
            var g = info[p.conversationId] ?? GroupInfo(conversationId: p.conversationId, ownerId: "", people: [])
            g.people.append(GroupPerson(conversationId: p.conversationId, userId: p.userId, role: p.role, name: p.name, lastReadAt: p.lastReadAt))
            if p.role == "owner" { g.ownerId = p.userId }
            info[p.conversationId] = g
        }
        for st in settings { info[st.conversationId]?.permissions = st.permissions ?? .init(); if info[st.conversationId]?.ownerId == "" { info[st.conversationId]?.ownerId = st.userId } }
        var keys: [String: E2E.GroupKey] = [:]
        if let account = E2E.current {
            for c in copies { if let k = E2E.openGroupKey(account, c.sealed) { keys[c.conversationId] = E2E.addGroupKey(k) } }
        }
        if !info.isEmpty, let photos = await photosQ {
            let byUser = Dictionary(photos.map { ($0.userId.lowercased(), $0.avatarUrl) }) { a, _ in a }
            for id in info.keys { info[id]!.people = info[id]!.people.map { var p = $0; p.photo = byUser[p.userId.lowercased()] ?? nil; return p } }
        }
        groupState.read { $0.info = info; $0.keys = keys }
    }

    private func conversationOf(question id: String) async -> String? {
        struct Q: Decodable { let messageId: String }
        guard let q: [Q] = try? await decode(client.from("questions").select("message_id").eq("id", value: id).execute().data), let m = q.first else { return nil }
        return await conversationOf(message: m.messageId)
    }
    private func conversationOf(approval id: String) async -> String? {
        struct A: Decodable { let messageId: String }
        guard let a: [A] = try? await decode(client.from("approvals").select("message_id").eq("id", value: id).execute().data), let first = a.first else { return nil }
        return await conversationOf(message: first.messageId)
    }
    private func conversationOf(message id: String) async -> String? {
        struct M: Decodable { let conversationId: String }
        let m: [M]? = try? await decode(client.from("messages").select("conversation_id").eq("id", value: id).execute().data)
        return m?.first?.conversationId
    }

    func shareGroup(conversationId: String, name: String) async throws {
        struct P: Encodable { let p_conversation: String; let p_name: String }
        try await client.rpc("share_group", params: P(p_conversation: conversationId, p_name: String(name.prefix(80)))).execute()
        try await loadGroups()
    }
    func createInvite(conversationId: String, hours: Int) async throws -> String {
        struct P: Encodable { let p_conversation: String; let p_hours: Int }
        return try await client.rpc("create_invite", params: P(p_conversation: conversationId, p_hours: hours)).execute().value
    }
    func joinGroup(code: String, name: String) async throws -> String {
        struct P: Encodable { let p_code: String; let p_name: String }
        // The public key first: the owner's botd seals the group's key to it as soon as you're in.
        try await loadGroups()
        let conv: String = try await client.rpc("join_group", params: P(p_code: code, p_name: String(name.prefix(80)))).execute().value
        try await loadGroups()
        return conv
    }
    func setMemberRole(conversationId: String, userId: String, admin: Bool) async throws {
        struct P: Encodable { let p_conversation: String; let p_user: String; let p_role: String }
        try await client.rpc("set_member_role", params: P(p_conversation: conversationId, p_user: userId, p_role: admin ? "admin" : "member")).execute()
        try await loadGroups()
    }
    func removeMember(conversationId: String, userId: String) async throws {
        struct P: Encodable { let p_conversation: String; let p_user: String }
        try await client.rpc("remove_member", params: P(p_conversation: conversationId, p_user: userId)).execute()
        try await loadGroups()
    }
    func setGroupPermissions(conversationId: String, _ permissions: GroupPermissions) async throws {
        struct Row: Encodable { let conversation_id: String; let user_id: String; let permissions: GroupPermissions }
        let me = try await client.auth.session.user.id.uuidString.lowercased()
        try await client.from("group_settings").upsert(Row(conversation_id: conversationId, user_id: me, permissions: permissions), onConflict: "conversation_id").execute()
        try await loadGroups()
    }
    /// The messages of others' groups you're in (recentMessages reads only yours, by its index).
    private func guestMessages(max: Int) async -> [Message] {
        let ids = groupState.read { s in s.info.values.filter { $0.ownerId != s.me }.map(\.conversationId) }
        guard !ids.isEmpty else { return [] }
        return (try? await decode("messages", client.from("messages").select().in("conversation_id", values: ids)
            .order("created_at", ascending: false).limit(max).execute().data)) ?? []
    }
}

struct Link: Decodable { let conversationId: String; let botId: String }

/// Which Bots belong to which conversation, and the last conversation row seen, so a late
/// conversation_bots insert can re-emit the conversation with its bot_ids filled in.
actor ConversationIndex {
    private var bots: [String: [String]] = [:]
    private var rows: [String: [String: AnyJSON]] = [:]

    func reset(_ links: [Link]) { bots = Dictionary(grouping: links, by: \.conversationId).mapValues { $0.map(\.botId) } }
    func botIds(_ conversationId: String) -> [String] { bots[conversationId] ?? [] }

    func withBotIds(_ row: [String: AnyJSON]) throws -> Data {
        guard case .string(let id)? = row["id"] else { return try JSONEncoder().encode(row) }
        rows[id] = row
        var out = row
        out["bot_ids"] = .array((bots[id] ?? []).map { .string($0) })
        return try JSONEncoder().encode(out)
    }

    func link(_ record: [String: AnyJSON]) throws -> Data? {
        guard case .string(let conv)? = record["conversation_id"], case .string(let bot)? = record["bot_id"] else { return nil }
        if !(bots[conv] ?? []).contains(bot) { bots[conv, default: []].append(bot) }
        guard let row = rows[conv] else { return nil }
        return try withBotIds(row)
    }

    /// A Bot left a group (needs replica identity full on conversation_bots, migration 0008).
    func unlink(_ record: [String: AnyJSON]) throws -> Data? {
        guard case .string(let conv)? = record["conversation_id"], case .string(let bot)? = record["bot_id"] else { return nil }
        bots[conv]?.removeAll { $0 == bot }
        guard let row = rows[conv] else { return nil }
        return try withBotIds(row)
    }
}

/// Where the accounts are (central/, a Worker on Cloudflare's free plan): sign-in, approval, moderation.
enum Central {
    static let defaultURL = URL(string: "https://server.example.invalid")!
    static var url: URL {
        #if DEBUG
        // `-centralURL http://127.0.0.1:8787` (Debug): a central point running on this computer (wrangler dev).
        if let u = UserDefaults.standard.string(forKey: "centralURL").flatMap(URL.init(string:)) { return u }
        #endif
        return defaultURL
    }
    /// The central session's folder: next to the app's other files on the Mac; in the App Group on the iPhone.
    static var sessionDir: URL {
        #if os(macOS)
        FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone/central")
        #else
        (SharedGroup.container ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]).appending(path: "central")
        #endif
    }
    /// The sign-in client, with GoTrue's routes (supabase-swift's own), never renewing by itself.
    static func client() -> AuthClient {
        AuthClient(url: url.appending(path: "auth/v1"), flowType: .pkce, storageKey: "central",
                   localStorage: FileSessionStorage(dir: sessionDir, legacy: false), autoRefreshToken: false)
    }
}

/// The central point said no, or didn't answer.
struct CentralError: LocalizedError {
    let status: Int; let message: String?
    var errorDescription: String? {
        if status == 0 || status >= 500 { return "O serviço de contas dos Bots não respondeu. Tente de novo daqui a pouco." }
        return message ?? "O serviço de contas dos Bots recusou o pedido (\(status))."
    }
}

/// The computer's database didn't open a session for the account.
struct DataSessionError: LocalizedError {
    let status: Int; let code: String
    /// Through the bridge, the computer isn't connected (the bridge answers for it).
    var computerAway: Bool { status == 502 || status == 503 || status == 504 }
    /// That computer doesn't have this account (another person's, or never paired).
    var notThisComputer: Bool { status == 403 }
    var errorDescription: String? {
        if computerAway { return ComputerAway.message }
        if code == "email_exists" { return "Este computador já tem outra conta com o seu e-mail. Fale com a gente pelo site." }
        if notThisComputer { return "Este computador não tem a sua conta. Pareie de novo com o seu Mac." }
        return "O seu computador não abriu a sua conta (\(status))."
    }
}

/// The computer that keeps the data is off or offline: said this way everywhere (Alex 14/11, local by default).
enum ComputerAway {
    static let message = "Seu computador está desligado ou sem internet."
    /// A request that didn't reach the computer: no network, or the bridge saying it isn't there.
    static func matches(_ error: Error) -> Bool {
        if let e = error as? DataSessionError { return e.computerAway }
        if let u = error as? URLError {
            return [.notConnectedToInternet, .cannotConnectToHost, .cannotFindHost, .timedOut, .networkConnectionLost, .dnsLookupFailed].contains(u.code)
        }
        // The bridge (relay/) answers for a computer that isn't connected: {code: "host_offline" | "host_timeout"}.
        if let e = error as? PostgrestError, let code = e.code { return code.hasPrefix("host_") }
        if let e = error as? HTTPError { return [502, 503, 504].contains(e.response.statusCode) }
        return String(describing: error).contains("host_offline")
    }
}

/// Sign-in errors in plain words, with what to do.
struct SignInError: LocalizedError {
    let underlying: Error
    init(_ e: Error) { underlying = e }
    var errorDescription: String? {
        let said = (underlying as? LocalizedError)?.errorDescription ?? underlying.localizedDescription
        let text = said.lowercased()
        if let u = underlying as? URLError, u.code == .notConnectedToInternet || u.code == .networkConnectionLost { return "Sem conexão com a internet." }
        if text.contains("expired") || text.contains("invalid") && (text.contains("token") || text.contains("otp")) {
            return "Esse código não confere ou venceu. Use o do e-mail mais recente, ou peça outro."
        }
        if text.contains("refresh token") { return "Sua entrada venceu. Entre de novo." }
        // The central point's own words are in Portuguese already (wait, too many codes, e-mail not sent…).
        return said
    }
}

/// The browser part of signing in with Google or GitHub. The library's own version answers on
/// the main actor from the browser's reply, which arrives on another thread: Swift stops the app
/// there (it crashed right after the login). Here the reply hops back before anything else runs.
@MainActor enum OAuthBrowser {
    private final class Anchor: NSObject, ASWebAuthenticationPresentationContextProviding {
        func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
            #if os(macOS)
            NSApplication.shared.keyWindow ?? NSApplication.shared.windows.first ?? ASPresentationAnchor()
            #else
            UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? ASPresentationAnchor()
            #endif
        }
    }
    private static var running: (ASWebAuthenticationSession, Anchor)?

    static func run(_ url: URL) async throws -> URL {
        let scheme = SupabaseStore.authCallback.scheme
        return try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme, completionHandler: Self.done(continuation))
            let anchor = Anchor()
            session.presentationContextProvider = anchor
            session.prefersEphemeralWebBrowserSession = false
            running = (session, anchor)
            if !session.start() {
                running = nil
                continuation.resume(throwing: ASWebAuthenticationSessionError(.presentationContextInvalid))
            }
        }
    }

    /// Built outside the main actor, so the browser may call it from any thread.
    nonisolated private static func done(_ continuation: CheckedContinuation<URL, Error>) -> @Sendable (URL?, Error?) -> Void {
        { url, error in
            if let url { continuation.resume(returning: url) }
            else { continuation.resume(throwing: error ?? ASWebAuthenticationSessionError(.canceledLogin)) }
            Task { @MainActor in running = nil }
        }
    }
}


/// One column of user_settings with its owner, for saveSetting's upsert.
private struct SettingRow<V: Encodable>: Encodable {
    let userId: String; let column: String; let value: V
    private struct Key: CodingKey {
        let stringValue: String
        init(_ s: String) { stringValue = s }
        init?(stringValue: String) { self.stringValue = stringValue }
        var intValue: Int? { nil }
        init?(intValue: Int) { nil }
    }
    func encode(to e: Encoder) throws {
        var c = e.container(keyedBy: Key.self)
        try c.encode(userId, forKey: Key("user_id"))
        try c.encode(value, forKey: Key(column))
    }
}

private final class NoPairRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

extension SupabaseStore {
    func directCode() async throws -> (String, String) {
        guard let d = DirectServer.current, d.local else {
            throw StoreError.said("Gere o código na VPS com npm run pair.")
        }
        var req = URLRequest(url: d.url.appending(path: "bolso/v1/pair"), timeoutInterval: 10)
        req.httpMethod = "POST"
        let token = try await client.auth.session.accessToken
        req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        let (data, _) = try await URLSession.shared.data(for: req, delegate: NoPairRedirect())
        struct Code: Decodable { let code: String; let expires_at: String }
        let c = try JSONDecoder().decode(Code.self, from: data)
        return (c.code, c.expires_at)
    }

    func pairDirect(address: String, code: String) async throws -> Data {
        let trimmed = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let u = URLComponents(string: trimmed), u.scheme == "https", let host = u.host, !host.isEmpty,
              u.user == nil, u.password == nil, u.query == nil, u.fragment == nil, ["", "/"].contains(u.path),
              let url = u.url else { throw StoreError.said("Use o endereço HTTPS do seu servidor, sem caminho.") }
        return try await directLogin(url, grant: "bots_pair", body: ["code": code.trimmingCharacters(in: .whitespacesAndNewlines)])
    }

    func directLogin(_ url: URL, grant: String, body: [String: String]) async throws -> Data {
        var req = URLRequest(url: url.appending(path: "auth/v1/token").appending(queryItems: [.init(name: "grant_type", value: grant)]), timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await URLSession.shared.data(for: req, delegate: NoPairRedirect())
        struct Reply: Decodable {
            struct User: Decodable { let id: UUID }
            let user: User
            let access_token, refresh_token, publishable_key, independent_key: String
            let local_writes: Bool?
        }
        guard (response as? HTTPURLResponse)?.statusCode == 200, let s = try? JSONDecoder().decode(Reply.self, from: data),
              let secret = Data(base64Encoded: s.independent_key), secret.count == 32 else {
            throw StoreError.said("O servidor recusou a conexão. Confira o endereço e gere outro código.")
        }
        #if os(iOS)
        if let previous = centralUser, DirectServer.current == nil, hasDataSession, previous.id != s.user.id.uuidString.lowercased() {
            throw StoreError.said("O código é de outra conta. Gere o código no Mac original ou saia antes de trocar de conta.")
        }
        #endif
        let direct = DirectServer(url: url, key: s.publishable_key, user: s.user.id, localWrites: s.local_writes)
        let c = SupabaseClient(supabaseURL: url, supabaseKey: direct.key,
            options: SupabaseClientOptions(auth: .init(storage: FileSessionStorage(dir: direct.directory, legacy: false))))
        let session = try await c.auth.setSession(accessToken: s.access_token, refreshToken: s.refresh_token)
        guard session.user.id == direct.user else { throw StoreError.said("A conta do servidor mudou.") }
        dataLock.withLock { dataClient = c; dataBase = url; dataKey = direct.key }
        DirectServer.current = direct
        guard DirectServer.current?.user == direct.user else { throw StoreError.said("Não foi possível salvar o servidor neste aparelho.") }
        return secret
    }
}
