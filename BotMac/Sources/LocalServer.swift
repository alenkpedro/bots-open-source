// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import AppKit
import CryptoKit
import Supabase
import BotKitUI

/// Local by default (replica/local.md, Alex 14/11: "vai ser local como padrão mesmo, só que sem perder nada"): the
/// Bots' data lives in botd's database on this Mac (botd/src/bolso). The account is the central point's (Central);
/// botd opens the database (bolso/ligado), brings the account's data home from the old server the first time
/// (bolso/progresso.json while it does), or starts empty for a new account, or puts back a backup (bolso/restaurar.json),
/// and writes bolso/ativo.json once the account is here. This app then talks to it (bolso/local.json), signed in with
/// the central token or this Mac's key (bolso/app-key), and the iPhone pairs with a QR.
/// "Sem perder nada": the central point says whether the account came from the old server and whether its data already
/// came home to a computer (app_metadata.origin / moved_at, central/src/users.ts). A brand-new Mac of someone whose
/// data is still only on the old server brings it from there (the old server's device-session takes the central token
/// and hands botd a sign-in, handoff.json), never starts empty as if the account were new.
enum LocalServer {
    static let support = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone")
    static let dir = support.appending(path: "bolso")
    struct Active: Decodable { let user_id: String; let email: String; let since: String }
    struct Progress: Decodable { let table: String; let server: Int; let here: Int }
    struct Config: Decodable { let url: String; let publishable_key: String }
    struct Pairing: Decodable { let code: String; let expires_at: String; let bridge: String; let host: String }
    struct RestoreAnswer: Decodable { let ok: Bool; let error: String?; let at: String }

    private static func read<T: Decodable>(_ name: String) -> T? {
        (try? Data(contentsOf: dir.appending(path: name))).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }
    static var requested: Bool { FileManager.default.fileExists(atPath: dir.appending(path: "ligado").path) }
    static var active: Active? { requested ? read("ativo.json") : nil }
    static var progress: Progress? { read("progresso.json") }
    static var config: Config? { read("local.json") }
    /// The last backup's attachments (botd's bolso/backup-status.json): how many went, how many stayed out.
    struct BackupStatus: Decodable { let files: Int; let skipped: Int }
    static var backupStatus: BackupStatus? { read("backup-status.json") }

    /// Backup no iCloud (botd/src/bolso/backup.ts): on unless bolso/sem-backup is there.
    static var backupOn: Bool {
        get { !FileManager.default.fileExists(atPath: dir.appending(path: "sem-backup").path) }
        set {
            let f = dir.appending(path: "sem-backup")
            if newValue { try? FileManager.default.removeItem(at: f) } else { FileManager.default.createFile(atPath: f.path, contents: Data(), attributes: [.posixPermissions: 0o600]) }
        }
    }

    /// One of this account's backups in iCloud Drive (.bots/backups, sealed with the account's key).
    struct Backup: Equatable, Identifiable { let file: URL; let at: Date; let bytes: Int; var id: String { file.path } }
    static var backupFolder: URL { FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Mobile Documents/com~apple~CloudDocs/.bots/backups") }
    /// This account's backups, newest first (botd names them bots-<first 8 of the id>-<day>.bak).
    static func backups(user: String) -> [Backup] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: backupFolder.path)) ?? []
        return names.filter { $0.hasPrefix("bots-\(user.prefix(8))-") && $0.hasSuffix(".bak") }.compactMap { name in
            let url = backupFolder.appending(path: name)
            guard let a = try? FileManager.default.attributesOfItem(atPath: url.path), let at = a[.modificationDate] as? Date else { return nil }
            return Backup(file: url, at: at, bytes: (a[.size] as? Int) ?? 0)
        }.sorted { $0.at > $1.at }
    }
    static func lastBackup(user: String) -> Date? { backups(user: user).first?.at }

    /// This Mac used the old server: botd's session there, or this app's (older versions kept it next to it).
    /// Then the data comes home from there the first time; otherwise there's nothing to bring.
    static var cameFromServer: Bool {
        if ((try? Data(contentsOf: support.appending(path: "session.json")))?.count ?? 0) > 20 { return true }
        let names = (try? FileManager.default.contentsOfDirectory(atPath: support.path)) ?? []
        return names.contains { $0.hasPrefix("app-session-sb-") && $0.hasSuffix("-auth-token.json") }
    }

    /// Where the account's data is, as the central point says (central/src/users.ts homeClaims): from the old server or
    /// not, and whether a computer already brought it home.
    struct AccountHome: Equatable { let fromServer: Bool; let moved: Bool }
    static func home(_ meta: [String: AnyJSON]) -> AccountHome? {
        guard let origin = meta["origin"]?.stringValue else { return nil }   // a token from before the central point said it
        return AccountHome(fromServer: origin == "server", moved: meta["moved_at"]?.stringValue != nil)
    }

    /// What a Mac with nothing of the account yet does first (pure: tested in BotMacTests).
    enum FirstStep: Equatable {
        case restoring
        /// "Trazendo seus dados" from the old server; `handOff`: this Mac has no sign-in there, the central token opens one.
        case bring(handOff: Bool)
        case offerBackup(Backup)
        case fresh
    }
    static func firstStep(restorePending: Bool, cameFromServer: Bool, home: AccountHome?, backup: Backup?, skipBackupOffer: Bool) -> FirstStep {
        if restorePending { return .restoring }
        if cameFromServer { return .bring(handOff: false) }
        // Someone from the old server whose data no computer brought home yet: never a new account.
        if let home, home.fromServer, !home.moved { return .bring(handOff: true) }
        if !skipBackupOffer, let backup { return .offerBackup(backup) }
        return .fresh
    }

    enum HandOff: Equatable { case ok, down, refused }
    /// botd's sign-in on the old server for a Mac that never had one there: the old server's device-session takes the
    /// central token (same account id and e-mail) and answers a one-time token, which botd trades for its own session
    /// (handoff.json, read once by botd's signInFromApp).
    static func handOffFromServer(centralToken: String) async -> HandOff {
        let own = support.appending(path: "supabase.json")
        guard let url = FileManager.default.fileExists(atPath: own.path) ? own : Bundle.main.url(forResource: "supabase", withExtension: "json"),
              let obj = (try? Data(contentsOf: url)).flatMap({ try? JSONSerialization.jsonObject(with: $0) as? [String: String] }),
              let base = obj["url"].flatMap(URL.init(string:)) else { return .down }
        var req = URLRequest(url: base.appending(path: "functions/v1/device-session"), timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("Bearer \(centralToken)", forHTTPHeaderField: "Authorization")
        if let key = obj["publishable_key"] { req.setValue(key, forHTTPHeaderField: "apikey") }
        guard let (data, resp) = try? await URLSession.shared.data(for: req), let status = (resp as? HTTPURLResponse)?.statusCode else { return .down }
        if status >= 500 || status == 409 { return .down }   // 409: InstaBox's machine resting
        struct T: Decodable { let token_hash: String }
        guard status == 200, let t = try? JSONDecoder().decode(T.self, from: data) else { return .refused }
        try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard let body = try? JSONSerialization.data(withJSONObject: ["token_hash": t.token_hash]) else { return .refused }
        FileManager.default.createFile(atPath: support.appending(path: "handoff.json").path, contents: body, attributes: [.posixPermissions: 0o600])
        return .ok
    }

    /// botd's database answers here (any answer: a 401 says it's up).
    static func answers() async -> Bool {
        guard let c = config, let base = URL(string: c.url) else { return false }
        let req = URLRequest(url: base.appending(path: "auth/v1/user"), timeoutInterval: 2)
        return (try? await URLSession.shared.data(for: req)) != nil
    }
    /// The old server, where the data comes home from, still answers.
    static func oldServerAnswers() async -> Bool {
        let own = support.appending(path: "supabase.json")
        guard let url = FileManager.default.fileExists(atPath: own.path) ? own : Bundle.main.url(forResource: "supabase", withExtension: "json"),
              let obj = (try? Data(contentsOf: url)).flatMap({ try? JSONSerialization.jsonObject(with: $0) as? [String: String] }),
              let base = obj["url"].flatMap(URL.init(string:)) else { return false }
        var req = URLRequest(url: base.appending(path: "auth/v1/health"), timeoutInterval: 10)
        if let key = obj["publishable_key"] { req.setValue(key, forHTTPHeaderField: "apikey") }
        guard let (_, resp) = try? await URLSession.shared.data(for: req) else { return false }
        return ((resp as? HTTPURLResponse)?.statusCode ?? 500) < 500
    }

    private static func write(_ name: String, _ obj: [String: Any]) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) else { return }
        FileManager.default.createFile(atPath: dir.appending(path: name).path, contents: data, attributes: [.posixPermissions: 0o600])
    }
    /// botd starts again on this Mac's database (and with whatever was asked for in bolso/).
    static func restartAgent() {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        FileManager.default.createFile(atPath: dir.appending(path: "ligado").path, contents: Data(), attributes: [.posixPermissions: 0o600])
        MacSetup.launchctl(["kickstart", "-k", "\(MacSetup.domain)/\(MacSetup.label)"])
    }
    /// The database opened (and the data brought home) by botd for this Mac, without asking for anything else.
    static func turnOn() { if !requested { restartAgent() } }
    /// A new account: nothing to bring, the database starts empty with it (botd makes its row, bolso/index.ts).
    static func startFresh(id: String, email: String) {
        write("ativo.json", ["user_id": id, "email": email, "since": ISO8601DateFormatter().string(from: .now)])
        restartAgent()
    }
    /// "Restaurar de um backup": botd puts it back before opening the database (backup.ts restoreRequested).
    static func askRestore(_ b: Backup, id: String, email: String) {
        try? FileManager.default.removeItem(at: dir.appending(path: "restaurar-resultado.json"))
        write("restaurar.json", ["file": b.file.path, "user_id": id, "email": email])
        restartAgent()
    }
    static var restorePending: Bool { FileManager.default.fileExists(atPath: dir.appending(path: "restaurar.json").path) }
    static var restoreAnswer: RestoreAnswer? { read("restaurar-resultado.json") }
    /// The account was deleted: this Mac's database has nobody to open for (the next sign-in starts again).
    static func forget() { try? FileManager.default.removeItem(at: dir.appending(path: "ativo.json")) }

    /// A session on this Mac's database for the active account, with this Mac's key (only readable here).
    static func session(user: String) async throws -> (access: String, refresh: String) {
        guard let c = config, let base = URL(string: c.url),
              let key = try? String(contentsOf: dir.appending(path: "app-key"), encoding: .utf8) else { throw StoreError.said("O banco deste Mac ainda não está pronto.") }
        var req = URLRequest(url: base.appending(path: "auth/v1/token").appending(queryItems: [URLQueryItem(name: "grant_type", value: "bots_local")]))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["key": key.trimmingCharacters(in: .whitespacesAndNewlines), "user_id": user])
        let (data, _) = try await URLSession.shared.data(for: req)
        struct S: Decodable { let access_token: String; let refresh_token: String }
        let s = try JSONDecoder().decode(S.self, from: data)
        return (s.access_token, s.refresh_token)
    }

    /// A pairing code for the iPhone (10 minutes, once), with the bridge's address and this Mac's id there.
    static func pairing(accessToken: String) async throws -> Pairing {
        guard let c = config, let base = URL(string: c.url) else { throw StoreError.said("O banco deste Mac ainda não está pronto.") }
        var req = URLRequest(url: base.appending(path: "bolso/v1/pair"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, _) = try await URLSession.shared.data(for: req)
        return try JSONDecoder().decode(Pairing.self, from: data)
    }

    /// What the iPhone reads from the QR: where to reach this Mac, the code to pair once and, when the conversations
    /// are encrypted, the account's key (as its recovery code), so the iPhone opens them at once.
    static func qrPayload(_ p: Pairing, key e2e: SymmetricKey? = nil) -> String? {
        guard let c = config else { return nil }
        var obj: [String: String] = ["bots": "parear", "url": "\(p.bridge)/h/\(p.host)", "key": c.publishable_key, "code": p.code]
        if let e2e { obj["e2e"] = E2E.recoveryCode(e2e) }
        return (try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])).flatMap { String(data: $0, encoding: .utf8) }
    }

    /// The words for a table botd is bringing home.
    static func label(_ table: String) -> String {
        ["bots": "Bots", "conversations": "Conversas", "messages": "Mensagens", "memories": "Memórias", "files": "Arquivos",
         "routines": "Rotinas", "skills": "Habilidades", "pages": "Páginas", "storage": "Arquivos"][table] ?? "Outros dados"
    }
}

/// Where this Mac's database is on its way to opening (AppModel.localStage). The window shows it until it's .none.
enum LocalStage: Equatable {
    case none
    /// botd starting, the database opening: "Preparando este Mac".
    case starting
    /// "Trazendo seus dados" from the old server (progress in bolso/progresso.json).
    case bringing
    /// The old server didn't answer while the data was still there: say so, and offer a backup.
    case serverDown
    /// The old server answered but didn't open the account on this Mac (a new Mac: its device-session doesn't take the
    /// central sign-in yet). The same ways out as serverDown.
    case serverClosed
    /// A new Mac (or one starting again) with a backup of this account in iCloud Drive.
    case offerBackup(LocalServer.Backup)
    case restoring
    /// This Mac's database is another account's.
    case otherAccount(String)
    case failed(String)
}

extension AppModel {
    /// The data's way in on the Mac: this Mac's database for the signed-in account, started, brought home or
    /// restored first. False while a stage screen waits for the person (its buttons call connect() again).
    func openComputer(_ supa: SupabaseStore) async throws -> Bool {
        guard let me = supa.centralUser else { return false }
        var moved = false
        if LocalServer.active == nil {
            moved = true
            let pending = LocalServer.restorePending, came = LocalServer.cameFromServer
            // Asked fresh (a read, no write at the central point): another computer may have brought the data home since.
            let home = (pending || came) ? nil : await accountHome(supa)
            switch LocalServer.firstStep(restorePending: pending, cameFromServer: came, home: home,
                                         backup: LocalServer.backups(user: me.id).first, skipBackupOffer: skipBackupOffer) {
            case .restoring:
                localStage = .restoring
            case .bring(let handOff):
                localStage = .bringing
                guard await ensureAgent() else { return false }
                if handOff {
                    // A brand-new Mac: no sign-in on the old server here, so the central one opens botd's (handoff.json).
                    guard let token = try? await supa.central.session.accessToken else { localStage = .serverDown; return false }
                    switch await LocalServer.handOffFromServer(centralToken: token) {
                    case .ok: LocalServer.restartAgent()
                    case .down: localStage = .serverDown; return false
                    case .refused: localStage = .serverClosed; return false
                    }
                } else {
                    LocalServer.turnOn()
                }
            case .offerBackup(let b):
                localStage = .offerBackup(b)
                return false
            case .fresh:
                localStage = .starting
                guard await ensureAgent() else { return false }
                LocalServer.startFresh(id: me.id, email: me.email)
            }
            // Until botd says the account is here. While bringing, the old server is looked at now and then.
            var looked = Date()
            while !Task.isCancelled, LocalServer.active == nil {
                if let asked = restoreAskedAt, !LocalServer.restorePending, let r = LocalServer.restoreAnswer, !r.ok,
                   let at = ISO8601DateFormatter.withFraction.date(from: r.at), at >= asked.addingTimeInterval(-2) {
                    localStage = .failed(Self.restoreFailure(r.error))
                    return false
                }
                if localStage == .bringing, Date().timeIntervalSince(looked) > 20 {
                    looked = .now
                    // Down, or botd can't sign in there any more (its log says so): the data can't come now.
                    let up = await LocalServer.oldServerAnswers()
                    if MacSetup.agentNeedsSignIn || !up { localStage = .serverDown; return false }
                }
                try? await Task.sleep(for: .seconds(1))
            }
            if Task.isCancelled { return false }
        }
        guard let active = LocalServer.active, active.user_id == me.id else {
            localStage = .otherAccount(LocalServer.active?.email ?? "")
            return false
        }
        if LocalServer.canMigrate && !postponeMigration {
            localStage = .bringing
            do {
                pendingE2EKey = SymmetricKey(data: try await LocalServer.loginIndependent(supa))
                localStage = .none
                return true
            } catch {
                localStage = .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
                return false
            }
        }
        // botd answering on this Mac (it may be starting, after an update or a restart).
        if !(await LocalServer.answers()) {
            if case .failed = localStage { localStage = .starting } else if localStage == .none { localStage = .starting }
            guard await ensureAgent() else { return false }
            var tries = 0
            while !(await LocalServer.answers()) {
                tries += 1
                if Task.isCancelled { return false }   // a new connect() took over
                if tries > 90 { localStage = .failed(MacSetup.agentFailure); return false }
                try? await Task.sleep(for: .seconds(1))
            }
        }
        if let c = LocalServer.config, let url = URL(string: c.url), supa.base != url { supa.useData(url: url, key: c.publishable_key, sessionDir: LocalServer.dir) }
        // Another account's session from before (signed out, then in with another): this one's instead.
        if supa.hasDataSession, supa.dataUserId != me.id { await supa.dropDataSession() }
        if moved || !supa.hasDataSession {
            do { try await supa.openDataSession(fresh: moved) }
            catch { localStage = .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription); return false }
        }
        localStage = .none
        return true
    }

    /// botd installed and in launchd (a new Mac has it only after this).
    private func ensureAgent() async -> Bool {
        if case .missing = MacSetup.agent() {
            do { try await Task.detached { try MacSetup.installAgent() }.value }
            catch { localStage = .failed(error.localizedDescription); return false }
        } else {
            // A botd older than this app's goes first: "Trazendo seus dados" ran on the old one, and the swap only
            // happened once the main screen opened, which waited on it (Alex's Mac, 16/11: stuck at "37 de 37").
            await Task.detached { MacSetup.refreshAgentIfNeeded() }.value
        }
        return true
    }

    /// The account's home as the central point says it now; the session's copy when it doesn't answer.
    private func accountHome(_ supa: SupabaseStore) async -> LocalServer.AccountHome? {
        if let u = try? await supa.central.user(), let h = LocalServer.home(u.appMetadata) { return h }
        return supa.central.currentSession.flatMap { LocalServer.home($0.user.appMetadata) }
    }

    /// The last way out when neither the old server nor a backup brings the data: a note to Alex (his panel's
    /// feedback), who keeps the old server's full copy and sends it. True when it went.
    func askPedroForData() async -> Bool {
        guard let supa = store as? SupabaseStore, let me = supa.centralUser else { return false }
        return (try? await supa.askForServerCopy(email: me.email)) != nil
    }

    static func restoreFailure(_ code: String?) -> String {
        switch code {
        case "no_key": "Esse backup não abre com a chave deste Mac. Abra o Bots num aparelho que já esteja com as suas conversas e tente de novo."
        case "missing": "O arquivo do backup não está no iCloud Drive deste Mac. Espere ele terminar de baixar e tente de novo."
        case "not_this_account": "Esse backup é de outra conta."
        default: "Não deu para restaurar o backup (\(code ?? "erro desconhecido"))."
        }
    }

    /// The stage screen's buttons.
    func restoreLocal(_ b: LocalServer.Backup) {
        guard let me = (store as? SupabaseStore)?.centralUser else { return }
        restoreAskedAt = .now
        localStage = .restoring
        LocalServer.askRestore(b, id: me.id, email: me.email)
        connect()
    }
    func startLocalFresh() { skipBackupOffer = true; localStage = .starting; connect() }
    func retryLocal() { localStage = .none; connect() }

    /// What the iPhone scans (Bots no iPhone › Parear): this Mac on the bridge, a code for once, and the key.
    func makePairing() async throws -> (text: String, expires: Date) {
        if DirectServer.current != nil, let supa = store as? SupabaseStore {
            let (code, expires) = try await supa.directCode()
            return (code, ISO8601DateFormatter.withFraction.date(from: expires) ?? Date().addingTimeInterval(600))
        }
        guard let me = (store as? SupabaseStore)?.centralUser, LocalServer.active?.user_id == me.id else {
            throw StoreError.said("Este Mac ainda está preparando os seus dados.")
        }
        let s = try await LocalServer.session(user: me.id)
        let p = try await LocalServer.pairing(accessToken: s.access)
        guard let text = LocalServer.qrPayload(p, key: encryption == .on ? E2E.current : nil) else { throw StoreError.said("O banco deste Mac ainda não está pronto.") }
        return (text, ISO8601DateFormatter.withFraction.date(from: p.expires_at) ?? Date().addingTimeInterval(600))
    }
}

extension ISO8601DateFormatter {
    /// botd's dates (toISOString: with milliseconds).
    nonisolated(unsafe) static let withFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f
    }()
}

/// The window while this Mac's database is on its way: preparing, bringing the data home (with how far it got), the
/// old server not answering, a backup to restore. In the sign-in's look (AuthStage), one decision at a time.
struct LocalStartScreen: View {
    @Environment(AppModel.self) private var model
    @State private var picking = false
    /// "Pedir seus dados ao Alex": nil until asked, then whether the note went.
    @State private var asked: Bool?

    var body: some View {
        AuthStage(title: title, subtitle: AttributedString(subtitle), cast: .one) { card }
            .confirmationDialog("Restaurar qual backup?", isPresented: $picking) {
                ForEach(backups) { b in
                    Button(b.at.formatted(date: .abbreviated, time: .shortened)) { model.restoreLocal(b) }
                }
            }
    }

    private var title: String {
        switch model.localStage {
        case .bringing: "Trazendo seus dados"
        case .serverDown: "O servidor antigo não respondeu"
        case .serverClosed: "O servidor antigo não abriu sua conta"
        case .offerBackup: "Achamos um backup"
        case .restoring: "Restaurando o backup"
        case .otherAccount: "Este Mac é de outra conta"
        case .failed: "Não deu para abrir"
        case .starting, .none: "Preparando este Mac"
        }
    }

    private var subtitle: String {
        switch model.localStage {
        case .bringing: "Suas conversas, Bots e memórias passam a morar neste\u{00A0}Mac."
        case .serverDown: "Seus dados ainda estão lá e nada se perdeu. Ele só não respondeu\u{00A0}agora."
        case .serverClosed: "Seus dados continuam lá e nada se perdeu. Este Mac só ainda não consegue buscá-los\u{00A0}lá."
        case .offerBackup(let b): "Do seu iCloud Drive, de \(b.at.formatted(date: .abbreviated, time: .shortened))."
        case .restoring: "Suas conversas voltam para este\u{00A0}Mac."
        case .otherAccount(let email): email.isEmpty ? "Os dados deste Mac são de outra\u{00A0}conta." : "Os dados deste Mac são de \(email)."
        case .failed: "Nada foi apagado."
        case .starting, .none: "Suas conversas, Bots e memórias moram neste\u{00A0}Mac."
        }
    }

    private var me: String? { (model.store as? SupabaseStore)?.centralUser?.id }
    private var backups: [LocalServer.Backup] { me.map { LocalServer.backups(user: $0) } ?? [] }

    @ViewBuilder private var card: some View {
        switch model.localStage {
        case .bringing:
            TimelineView(.periodic(from: .now, by: 1)) { _ in progressBlock }
            note("Leva alguns minutos. Deixe o Mac ligado até terminar.")
        case .serverDown, .serverClosed:
            note("Tente de novo daqui a pouco. Se não der, restaure o backup mais recente do seu iCloud\u{00A0}Drive.")
            if let newest = backups.first {
                AuthPrimaryButton(title: "Restaurar de um backup") { model.restoreLocal(newest) }
                note("O mais recente é de \(newest.at.formatted(date: .abbreviated, time: .shortened)).")
                if backups.count > 1 { link("Escolher outro backup") { picking = true } }
            } else {
                note("Não há backup desta conta no iCloud Drive deste\u{00A0}Mac.")
            }
            secondary("Tentar de novo") { model.retryLocal() }
            askPedro
        case .offerBackup(let b):
            note("Restaure para continuar de onde parou. Começar do zero deixa o backup onde\u{00A0}está.")
            AuthPrimaryButton(title: "Restaurar o backup") { model.restoreLocal(b) }
            secondary("Começar do zero") { model.startLocalFresh() }
        case .otherAccount:
            note("Saia e entre com essa conta para ver os dados\u{00A0}dela.")
            secondary("Sair") { model.signOut() }
        case .failed(let why):
            Text(why).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 6)
            AuthPrimaryButton(title: "Tentar de novo") { model.retryLocal() }
            if LocalServer.active != nil, !LocalServer.migrated, !model.postponeMigration {
                secondary("Usar a conta anterior por enquanto") {
                    model.postponeMigration = true
                    model.retryLocal()
                }
            }
            if LocalServer.active == nil, !backups.isEmpty { link("Restaurar de um backup") { picking = true } }
        case .starting, .restoring, .none:
            waiting(model.localStage == .restoring ? "Abrindo o backup…" : "Ligando o banco deste Mac…")
        }
    }

    /// The last way out: the old server's full copy is kept, and Alex sends it.
    @ViewBuilder private var askPedro: some View {
        switch asked {
        case .some(true):
            note("Pedido enviado. O Alex tem a cópia completa do servidor antigo e manda para \((model.store as? SupabaseStore)?.centralUser?.email ?? "o seu e-mail").")
        case .some(false):
            note("O pedido não saiu. Escreva para o Alex pelo site: a cópia completa do servidor antigo está guardada e ele\u{00A0}manda.")
        case .none:
            note("Se nada disso der certo, a cópia completa do servidor antigo está guardada e o Alex pode mandar para\u{00A0}você.")
            link("Pedir seus dados ao Alex") { Task { asked = await model.askPedroForData() } }
        }
    }

    @ViewBuilder private var progressBlock: some View {
        if let p = LocalServer.progress, p.server > 0 {
            VStack(alignment: .leading, spacing: 6) {
                ProgressView(value: Double(min(p.here, p.server)), total: Double(p.server)).tint(Color.accent)
                Text("\(LocalServer.label(p.table)): \(min(p.here, p.server)) de \(p.server)").textStyle(.small).monospacedDigit().foregroundStyle(Color.textMuted)
            }
            .padding(.horizontal, 6).padding(.vertical, 4)
        } else {
            waiting("Começando…")
        }
    }

    private func waiting(_ text: String) -> some View {
        HStack(spacing: Space.sm) {
            ProgressView().controlSize(.small)
            Text(text).textStyle(.body).foregroundStyle(Color.textMuted)
        }
        .frame(maxWidth: .infinity).authPillHeight()
    }

    private func note(_ text: String) -> some View {
        Text(text).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 6)
    }

    private func link(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).padding(.horizontal, 6).padding(.vertical, 2) }
            .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.link)
    }

    private func secondary(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                .frame(maxWidth: .infinity).authPillHeight()
                .background(Capsule().fill(AuthColor.field)).contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// Ajustes › Conta › Seus dados: the daily backup of this Mac's database to iCloud Drive.
struct LocalBackupRow: View {
    @State private var on = LocalServer.backupOn

    var body: some View {
        SettingsRow("Backup no iCloud", detail: detail, help: "Uma vez por dia, com os anexos, cifrado com a sua chave. Ficam os últimos 7.") {
            Toggle("", isOn: Binding(get: { on }, set: { on = $0; LocalServer.backupOn = $0 })).toggleStyle(.bots).labelsHidden()
        }
    }

    private var detail: String {
        guard on else { return "Desligado: se este Mac se perder, as conversas vão junto." }
        guard let user = LocalServer.active?.user_id, let last = LocalServer.lastBackup(user: user) else { return "O primeiro sai em instantes." }
        let when = "Último: \(last.formatted(date: .abbreviated, time: .shortened))."
        // The attachments go too (backup.ts); past iCloud's limits the oldest stay out, and it's said here.
        guard let s = LocalServer.backupStatus, s.skipped > 0 else { return when }
        return "\(when) \(s.skipped == 1 ? "1 anexo ficou" : "\(s.skipped) anexos ficaram") de fora por tamanho (continua\(s.skipped == 1 ? "" : "m") neste\u{00A0}Mac)."
    }
}
#endif

#if os(macOS)
extension LocalServer {
    /// Separate launch service, port and data. Never replaces the existing Bots agent.
    static var migrated: Bool {
        FileManager.default.fileExists(atPath: DirectServer.root.appending(path: "migrado.json").path)
    }

    static var archive: URL { support.appending(path: "agente-anterior.plist") }
    static var archived: Bool { FileManager.default.fileExists(atPath: archive.path) }

    static var canMigrate: Bool {
        if migrated { return true }
        guard let runtime = MacSetup.bundled, (MacSetup.agent() == .installed || archived),
              FileManager.default.fileExists(atPath: runtime.appending(path: "node").path) else { return false }
        return !FileManager.default.fileExists(atPath: DirectServer.root.path)
    }

    static func migrate(_ account: Active) async throws {
        guard let runtime = MacSetup.bundled, canMigrate else {
            throw StoreError.said("Use o app do Mac com o agente instalado para migrar a conta anterior.")
        }
        try await Task.detached {
            let fm = FileManager.default
            if !archived { try fm.moveItem(at: MacSetup.plist, to: archive) }
            do {
                if MacSetup.loaded {
                    MacSetup.launchctl(["bootout", MacSetup.domain + "/" + MacSetup.label])
                    for _ in 0..<60 where MacSetup.loaded { try await Task.sleep(for: .milliseconds(250)) }
                }
                guard !MacSetup.loaded else { throw StoreError.said("Aguarde o agente anterior encerrar e tente novamente.") }
                let process = Process()
                process.executableURL = runtime.appending(path: "node")
                process.currentDirectoryURL = runtime.appending(path: "botd")
                process.arguments = ["src/main.ts", "--migrate-independent", account.user_id]
                var environment = ProcessInfo.processInfo.environment
                environment["BOTD_DATA_DIR"] = support.path
                process.environment = environment
                let errors = Pipe()
                process.standardError = errors
                process.standardOutput = FileHandle.nullDevice
                try process.run()
                let message = errors.fileHandleForReading.readDataToEndOfFile()
                process.waitUntilExit()
                guard process.terminationStatus == 0, migrated else {
                    throw StoreError.said(String(decoding: message, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
                }
            } catch {
                if !migrated {
                    try fm.moveItem(at: archive, to: MacSetup.plist)
                    try MacSetup.load(restart: false)
                }
                throw error
            }
        }.value
    }

    static func startIndependent() async throws {
        let label = MacSetup.label + ".independente"
        let base = URL(string: "http://127.0.0.1:54322")!
        func ready() async -> Bool {
            guard FileManager.default.fileExists(atPath: DirectServer.root.appending(path: "bolso/ativo.json").path) else { return false }
            let req = URLRequest(url: base.appending(path: "auth/v1/user"), timeoutInterval: 1)
            return (try? await URLSession.shared.data(for: req).1 as? HTTPURLResponse)?.statusCode == 401
        }
        if await ready() { return }
        guard let runtime = MacSetup.bundled, FileManager.default.fileExists(atPath: runtime.appending(path: "botd/src/main.ts").path) else {
            throw StoreError.said("Inicie o servidor com npm run standalone na pasta botd.")
        }
        let plist = MacSetup.plist.deletingLastPathComponent().appending(path: label + ".plist")
        let log = DirectServer.root.appending(path: "botd.log").path
        let config: [String: Any] = ["Label": label, "ProgramArguments": [runtime.appending(path: "node").path, "src/main.ts"],
            "WorkingDirectory": runtime.appending(path: "botd").path, "EnvironmentVariables": ["BOTD_STANDALONE": "1", "BOTD_LOCAL_MAC": "1"],
            "RunAtLoad": true, "KeepAlive": true, "ThrottleInterval": 10, "StandardErrorPath": log, "StandardOutPath": log]
        try FileManager.default.createDirectory(at: DirectServer.root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try FileManager.default.createDirectory(at: plist.deletingLastPathComponent(), withIntermediateDirectories: true)
        try (config as NSDictionary).write(to: plist)
        if MacSetup.launchctl(["print", MacSetup.domain + "/" + label]) != 0 {
            MacSetup.launchctl(["bootstrap", MacSetup.domain, plist.path])
        } else { MacSetup.launchctl(["kickstart", MacSetup.domain + "/" + label]) }
        for _ in 0..<60 {
            try await Task.sleep(for: .seconds(1))
            if await ready() { return }
        }
        throw StoreError.said("O servidor local não iniciou. Consulte " + log)
    }

    static func loginIndependent(_ store: SupabaseStore) async throws -> Data {
        let existing = DirectServer.root.appending(path: "bolso/ativo.json")
        if active == nil, !FileManager.default.fileExists(atPath: existing.path),
           cameFromServer || restorePending || FileManager.default.fileExists(atPath: dir.appending(path: "banco").path) {
            throw StoreError.said("Encontramos dados anteriores neste Mac. Abra a conta anterior no app de transição para concluir a transferência antes de começar.")
        }
        if let old = active {
            if migrated {
                let record = try JSONDecoder().decode(Active.self, from: Data(contentsOf: DirectServer.root.appending(path: "bolso/ativo.json")))
                guard record.user_id == old.user_id else { throw StoreError.said("A conta migrada pertence a outro usuário.") }
            } else if !FileManager.default.fileExists(atPath: existing.path) {
                try await migrate(old)
            }
        }
        try await startIndependent()
        let dir = DirectServer.root.appending(path: "bolso")
        let a = try JSONDecoder().decode(Active.self, from: Data(contentsOf: dir.appending(path: "ativo.json")))
        let key = try String(contentsOf: dir.appending(path: "app-key"), encoding: .utf8)
        return try await store.directLogin(URL(string: "http://127.0.0.1:54322")!, grant: "bots_local", body: ["key": key, "user_id": a.user_id])
    }
}
#endif
