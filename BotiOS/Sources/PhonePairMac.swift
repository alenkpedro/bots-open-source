// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import CryptoKit
import VisionKit
import Supabase
import BotKitUI

/// Local by default (replica/local.md, Alex 14/11): the data lives on the person's Mac, and this iPhone talks to it
/// through the bridge. After the central sign-in, the iPhone pairs once: the Mac shows a QR (Bots no iPhone › Parear, or
/// Ajustes › Conta › Parear o iPhone) with its address on the bridge, its publishable key, a code for once and, when
/// the conversations are encrypted, the key; here the code becomes a session of its own (bolso/), and bolso-mac.json
/// (PairedComputer, in the App Group) is where the app, the share extension and the widgets reach the data.
enum MacLink {
    typealias Config = PairedComputer.Config
    static var folder: URL { PairedComputer.folder ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0] }
    static var sessionDir: URL { folder.appending(path: "bolso") }
    static var file: URL { folder.appending(path: "bolso-mac.json") }
    static var config: Config? { PairedComputer.config }

    struct Paired { let url: URL; let key: String; let e2e: SymmetricKey? }

    /// The QR's text → a session on the Mac for this account (`expecting`: the central account's id), kept for the
    /// next time the app opens. A Mac signed in to another account is refused before anything is written.
    static func pair(_ qr: String, expecting userId: String) async throws -> Paired {
        struct QR: Decodable { let bots: String; let url: String; let key: String; let code: String; let e2e: String? }
        guard let q = try? JSONDecoder().decode(QR.self, from: Data(qr.utf8)), q.bots == "parear", let base = URL(string: q.url) else {
            throw StoreError.said("Esse QR não é o de parear com o Mac.")
        }
        var req = URLRequest(url: base.appending(path: "auth/v1/token").appending(queryItems: [URLQueryItem(name: "grant_type", value: "bots_pair")]), timeoutInterval: 30)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(q.key, forHTTPHeaderField: "apikey")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["code": q.code])
        let (data, resp) = try await URLSession.shared.data(for: req)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            throw StoreError.said([502, 503, 504].contains(status) ? ComputerAway.message : "O código não serve mais: gere outro no Mac.")
        }
        struct S: Decodable { struct U: Decodable { let id: String; let email: String? }; let access_token: String; let refresh_token: String; let user: U }
        let s = try JSONDecoder().decode(S.self, from: data)
        guard s.user.id.lowercased() == userId else {
            throw StoreError.said("Esse Mac está com outra conta (\(s.user.email ?? "outro e-mail")). Entre nele com a mesma conta deste iPhone.")
        }
        try FileManager.default.createDirectory(at: sessionDir, withIntermediateDirectories: true)
        let client = SupabaseClient(supabaseURL: base, supabaseKey: q.key,
                                    options: SupabaseClientOptions(auth: .init(storage: FileSessionStorage(dir: sessionDir, legacy: false), autoRefreshToken: false)))
        try await client.auth.setSession(accessToken: s.access_token, refreshToken: s.refresh_token)
        try JSONEncoder().encode(Config(url: q.url, key: q.key)).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return Paired(url: base, key: q.key, e2e: q.e2e.flatMap(E2E.key(fromRecoveryCode:)))
    }

    static func disconnect() {
        try? FileManager.default.removeItem(at: file)
        try? FileManager.default.removeItem(at: sessionDir)
    }
}

extension AppModel {
    /// The data's way in on the iPhone: the paired computer, through the bridge. Not paired yet (or that computer
    /// doesn't have this account): the pairing screen. The computer off or offline throws, and the app stays on what it
    /// kept, saying so (connect's ComputerAway).
    func openComputer(_ supa: SupabaseStore) async throws -> Bool {
        guard let me = supa.centralUser, let c = MacLink.config, let url = URL(string: c.url) else { needsComputer = true; return false }
        if supa.base != url { supa.useData(url: url, key: c.key, sessionDir: MacLink.sessionDir) }
        // Another account's session from before (signed out, then in with another): this one's instead.
        if supa.hasDataSession, supa.dataUserId != me.id { await supa.dropDataSession() }
        if !supa.hasDataSession {
            // Paired before, signed out since: the central token opens it again through the bridge, no new QR.
            do { try await supa.openDataSession() }
            catch let e as DataSessionError where e.notThisComputer { needsComputer = true; return false }
        }
        needsComputer = false
        return true
    }

    /// The Mac's QR read: paired, the data goes there, and the key it brought opens the conversations.
    func pairComputer(_ qr: String) async throws {
        guard let supa = store as? SupabaseStore, let me = supa.centralUser else { throw StoreError.said("Entre na sua conta primeiro.") }
        let paired = try await MacLink.pair(qr, expecting: me.id)
        supa.useData(url: paired.url, key: paired.key, sessionDir: MacLink.sessionDir)
        if let key = paired.e2e { pendingE2EKey = key }
        needsComputer = false
        connect()
    }
}

/// After the central sign-in, the way in on the iPhone: pair with the Mac where the data lives (one QR, once).
struct PairMacScreen: View {
    @Environment(AppModel.self) private var model
    @State private var reconnect = false
    @State private var scanning = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        AuthStage(title: "Parear com o seu Mac", subtitle: AttributedString("Suas conversas e seus Bots moram no Mac. O iPhone fala com ele de onde\u{00A0}estiver."), cast: .three) {
            VStack(alignment: .leading, spacing: Space.sm) {
                step(1, "No Mac, abra o Bots e vá em Ajustes › Conta › Parear o\u{00A0}iPhone.")
                step(2, "Toque abaixo e aponte a câmera para o código.")
            }
            .padding(.horizontal, 6).padding(.bottom, 4)
            if let error {
                Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 6)
            }
            if DataScannerViewController.isSupported {
                AuthPrimaryButton(title: "Ler o QR do Mac", busy: busy) { error = nil; scanning = true }
            } else {
                Text("Este iPhone não consegue ler QR pela câmera do Bots.").textStyle(.small).foregroundStyle(Color.textMuted).padding(.horizontal, 6)
            }
            Button("Já migrei o Mac. Conectar com código") { reconnect = true }
                .sheet(isPresented: $reconnect) { SignInScreen(reconnectMac: true) }
            Button { model.signOut() } label: {
                Text("Sair").textStyle(.small).foregroundStyle(Color.link).frame(maxWidth: .infinity).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(busy)
        }
        .fullScreenCover(isPresented: $scanning) {
            QRScanner(prefix: "{\"bots\":\"parear\"") { text in
                scanning = false
                Task {
                    busy = true
                    do { try await model.pairComputer(text) } catch { self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription }
                    busy = false
                }
            }
        }
    }

    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
            Text("\(n)").textStyle(.caption).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.accent)
                .frame(width: 20, height: 20).background(Circle().fill(Color.accent.opacity(0.16)))
                .alignmentGuide(.firstTextBaseline) { $0.height / 2 + 4 }
                .accessibilityHidden(true)
            Text(text).textStyle(.body).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Ajustes › Conta › Seu Mac: which Mac this iPhone talks to, and pairing with another one.
struct PhonePairMacPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var reconnect = false
    @State private var scanning = false
    @State private var working = false
    @State private var failed: String?

    var body: some View {
        List {
            Section {
                Button("Conectar ao Mac com código") { reconnect = true }
                    .sheet(isPresented: $reconnect) { SignInScreen(reconnectMac: true) }
                if MacLink.config != nil {
                    Label("Pareado com o seu Mac", systemImage: "checkmark.circle.fill").foregroundStyle(Color.success)
                }
                Button { scanning = true } label: { Label(working ? "Pareando…" : "Parear com outro Mac", systemImage: "qrcode.viewfinder") }
                    .disabled(working || !DataScannerViewController.isSupported)
                if let failed { Text(failed).textStyle(.small).foregroundStyle(Color.danger) }
            } footer: {
                Text("Suas conversas, Bots e memórias moram no Mac, e o iPhone chega até ele pela ponte, de onde estiver. No Mac: Ajustes › Conta › Parear o iPhone.")
            }
        }
        .settingsPage()   // it's a settings page: the same grouped list as the others (review, 31/10)
        .barTitle("Seu Mac")
        .sheet(isPresented: $scanning) {
            QRScanner(prefix: "{\"bots\":\"parear\"") { text in
                scanning = false
                Task {
                    working = true; failed = nil
                    do { try await model.pairComputer(text); dismiss() } catch { failed = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription }
                    working = false
                }
            }
        }
    }
}
