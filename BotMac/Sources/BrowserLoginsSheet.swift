// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import BotKitUI

/// Ajustes → Computador dos Bots → Logins do seu navegador: pick the browser, the profile and the
/// sites; their logins go to the Bots' computer. Nothing else leaves this Mac.
struct BrowserLoginsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var browser = BrowserLogins.browsers.first { $0.installed } ?? BrowserLogins.browsers[0]
    @State private var profile: BrowserLogins.Profile?
    @State private var sites: [BrowserLogins.Site] = []
    @State private var chosen: Set<String> = []
    @State private var query = ""
    @State private var working = false
    @State private var error: String?
    @State private var done: String?

    private var busy: Bool { model.runs.values.contains { $0.status == "running" } }

    private var shown: [BrowserLogins.Site] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty ? sites : sites.filter { $0.id.contains(q) }
    }

    @State private var byHand = false
    @State private var address = ""
    @State private var tokenSite = ""
    @State private var tokenName = ""
    @State private var tokenValue = ""

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            // The same head as every window of Ajustes (25/10).
            HStack(alignment: .top, spacing: Space.sm + 4) {
                SettingsIcon("globe", tint: .accent, size: 36)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Logins do seu navegador").textStyle(.title).foregroundStyle(Color.text)
                    Text("Os sites em que os Bots podem entrar com a sua conta.").textStyle(.body).foregroundStyle(Color.textMuted)
                }
                Spacer()
                SegmentTabs([(false, "Do navegador"), (true, "À mão")], selection: $byHand, compact: true).fixedSize()
            }
            if byHand { manual } else { fromBrowser }
        }
        .padding(24).frame(width: 560, height: byHand ? 680 : 560).background(Color.settingsCard)
        .task(id: "\(browser.id)/\(profile?.id ?? "")") { load() }
    }

    /// À mão: sign in yourself on the Bots' computer, or paste a site's session cookie (a token).
    @ViewBuilder private var manual: some View {
        Text("Para um navegador que não está na lista, ou um site que você prefere entrar à mão. A senha fica só no navegador do computador dos Bots; o Bots não guarda.")
            .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
        Text("1. Entrar no site").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
        // The app's compact fields for rows of short inputs, not the system's rounded boxes (10/11).
        HStack(spacing: Space.sm) {
            TextField("Endereço, como app.exemplo.com", text: $address).modifier(QuietField())
            Button("Abrir no computador") { act { try await BrowserLogins.open(address, computer: model.computer); done = "Aberto. Clique em Assumir, entre com seu e-mail e senha, devolva e clique em Guardar o login." } }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(address.trimmingCharacters(in: .whitespaces).isEmpty || working)
        }
        ComputerPanel(computer: model.computer).frame(height: 250)
        Text("2. Ou cole um token (o cookie de sessão do site)").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
        HStack(spacing: Space.sm) {
            TextField("Site", text: $tokenSite).modifier(QuietField())
            TextField("Nome do cookie", text: $tokenName).modifier(QuietField())
            SecureField("Valor", text: $tokenValue).modifier(QuietField())
        }
        if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
        if let done { Label(done, systemImage: "checkmark.circle").textStyle(.small).foregroundStyle(Color.success).fixedSize(horizontal: false, vertical: true) }
        if working { HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text("Guardando no computador dos Bots…").textStyle(.small).foregroundStyle(Color.textMuted) } }
        HStack {
            Text("Evite banco e e-mail pessoal: o Bot entra como você nesses sites.").textStyle(.caption).foregroundStyle(Color.textSubtle)
            Spacer()
            Button("Fechar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
            let token = BrowserLogins.token(site: tokenSite, name: tokenName, value: tokenValue)
            Button(token == nil ? "Guardar o login" : "Guardar o token") {
                act {
                    if let token { try await BrowserLogins.carry([token], computer: model.computer); tokenValue = "" } else { try await BrowserLogins.keep(computer: model.computer) }
                    done = "Pronto: o login vale para todos os Bots no computador deles."
                }
            }
            .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction).disabled(working || busy)
        }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            working = true; error = nil; done = nil
            defer { working = false }
            do { try await work() } catch { self.error = error.localizedDescription }
        }
    }

    @ViewBuilder private var fromBrowser: some View {
            Text(browser.kind == .chromium
                 ? "Escolha os sites em que os Bots podem entrar com a sua conta. Só esses logins vão para o computador dos Bots; o resto fica no seu Mac. O macOS vai pedir sua senha para liberar a chave do navegador."
                 : browser.kind == .safari ? "Escolha os sites em que os Bots podem entrar com a sua conta. Só esses logins vão para o computador dos Bots. Para ler os do Safari, o Bots precisa de Acesso Total ao Disco (o app avisa se faltar)."
                 : "Escolha os sites em que os Bots podem entrar com a sua conta. Só esses logins vão para o computador dos Bots; o resto fica no seu Mac.")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Space.sm) {
                Text("Navegador").textStyle(.small).foregroundStyle(Color.textMuted)
                SelectMenu(browser.name, selection: $browser) {
                    ForEach(BrowserLogins.browsers.filter(\.installed)) { Text($0.name).tag($0) }
                }
                let profiles = BrowserLogins.profiles(browser)
                if profiles.count > 1 {
                    Text("Perfil").textStyle(.small).foregroundStyle(Color.textMuted).padding(.leading, Space.xs)
                    SelectMenu((profile ?? profiles.first)?.name ?? "", selection: Binding(get: { profile ?? profiles.first }, set: { profile = $0 })) {
                        ForEach(profiles) { Text($0.name).tag(Optional($0)) }
                    }
                }
                Spacer()
                TextField("Buscar site", text: $query).modifier(QuietField()).frame(width: 180)
            }
            List(shown) { s in
                Toggle(isOn: Binding(get: { chosen.contains(s.id) }, set: { if $0 { chosen.insert(s.id) } else { chosen.remove(s.id) } })) {
                    HStack {
                        Text(s.id).textStyle(.body)
                        Spacer()
                        if let d = s.lastUsed { Text(d, format: .relative(presentation: .named)).textStyle(.caption).foregroundStyle(Color.textSubtle) }
                    }
                }
                .toggleStyle(.checkbox)
            }
            .frame(minHeight: 280)
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
            if let done { Label(done, systemImage: "checkmark.circle").textStyle(.small).foregroundStyle(Color.success) }
            if busy && !working {
                Text("Um Bot está trabalhando agora. O navegador do computador reinicia para guardar os logins; espere ele terminar.").textStyle(.small).foregroundStyle(Color.textMuted)
            }
            if working { HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text("Levando os logins para o computador dos Bots…").textStyle(.small).foregroundStyle(Color.textMuted) } }
            HStack {
                Text("Evite banco e e-mail pessoal: o Bot entra como você nesses sites.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                Spacer()
                Button("Fechar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                Button(chosen.isEmpty ? "Trazer logins" : "Trazer \(chosen.count) site\(chosen.count == 1 ? "" : "s")") { Task { await carry() } }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                    .disabled(chosen.isEmpty || working || busy)
            }
    }

    private func load() {
        error = nil
        let p = profile ?? BrowserLogins.profiles(browser).first
        guard let p else { sites = []; error = "Esse navegador não tem perfis com logins."; return }
        do { sites = try BrowserLogins.sites(browser, p) } catch { sites = []; self.error = error.localizedDescription }
    }

    private func carry() async {
        guard let p = profile ?? BrowserLogins.profiles(browser).first else { return }
        working = true; error = nil; done = nil
        defer { working = false }
        do {
            let cookies = try BrowserLogins.cookies(browser, p, sites: chosen)
            try await BrowserLogins.carry(cookies, computer: model.computer)
            done = "Pronto: \(chosen.count) site\(chosen.count == 1 ? "" : "s") com a sua conta no computador dos Bots."
            chosen = []
        } catch {
            self.error = error.localizedDescription
        }
    }
}
#endif
