// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Connecting an app from the iPhone. The Bots use it on the Mac, so that's where the token is kept:
/// you log in here (or paste it), and it goes to botd over your private channel, sealed when
/// encryption is on. If the Mac doesn't answer, nothing is left half-connected.
struct PhoneConnectorCatalog: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var adding: CatalogConnector?
    @State private var accountFor: CatalogConnector?
    @State private var accountName = ""
    @State private var category: String?

    /// What the iPhone can add (Google and the others that sign in through the Mac stay listed, marked).
    private var items: [CatalogConnector] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        // Apps do Mac is set up on the Mac itself (it installs there and asks macOS for permissions).
        return CatalogConnector.all.filter { $0.id != "mac-apps" } .filter { q.isEmpty || $0.name.lowercased().contains(q) || $0.blurb.lowercased().contains(q) }
    }
    private static let featured = ["google", "notion", "github", "slack"]
    private func added(_ c: CatalogConnector) -> Bool { model.connectors.values.contains { $0.catalogId == c.id } }

    var body: some View {
        List {
            let home = query.isEmpty && category == nil
            if home {
                let featured = Self.featured.compactMap { id in CatalogConnector.all.first { $0.id == id } }
                if !featured.isEmpty { section("Destaques", featured, all: nil) }
            }
            if home || "mensagens whatsapp".contains(query.lowercased().trimmingCharacters(in: .whitespaces)), category == nil { messaging }
            ForEach(CatalogConnector.categories.dropFirst().filter { category == nil || $0 == category }, id: \.self) { cat in
                // On the first screen, what's in Destaques isn't shown again in its category (GitHub came twice; Iago's audit, 22/10).
                let list = items.filter { $0.category == cat && !(home && Self.featured.contains($0.id)) }
                if !list.isEmpty {
                    // A few per category; "Ver tudo" opens the rest (like the original's marketplace).
                    section(cat, query.isEmpty && category == nil ? Array(list.prefix(4)) : list, all: list.count > 4 && query.isEmpty && category == nil ? cat : nil)
                }
            }
            if items.isEmpty { Text("Nenhum app com esse nome.").foregroundStyle(Color.textMuted) }
        }
        // One plain list on the page, no boxes, like the original's marketplace.
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Color.settingsPage)
        .searchable(text: $query, prompt: "Buscar apps")
        .barTitle(category ?? "Conectar apps")
        // The large title, like Memórias, Habilidades and Regras (Iago's audit, 22/10).
        .toolbar {
            if !model.connectors.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { InstalledApps() } label: { InstalledPill() }
                        .accessibilityLabel("\(model.connectors.count) instalados")
                }
            }
        }
        .sheet(item: $adding) { item in PhoneConnectorAdd(item: item) }
        .alert("Outra conta", isPresented: Binding(get: { accountFor != nil }, set: { if !$0 { accountFor = nil } })) {
            TextField("Nome da conta, como Trabalho", text: $accountName)
            Button("Continuar") { if let c = accountFor { adding = c.account(accountName.isEmpty ? "2" : accountName) }; accountFor = nil }
            Button("Cancelar", role: .cancel) { accountFor = nil }
        } message: { Text("Ela entra separada, com o próprio token, e os Bots veem as duas pelo nome.") }
    }

    /// WhatsApp links straight to the Mac (botd whatsapp.ts). Many people don't know they can ask "conecte
    /// meu WhatsApp", so Conectar asks the main Bot in its chat, which shows the QR card (as on the Mac, 28/10).
    private var messaging: some View {
        Section {
            HStack(spacing: Space.md) {
                AppLogo(domain: "whatsapp.com", symbol: "message", size: 36)
                VStack(alignment: .leading, spacing: 1) {
                    Text("WhatsApp").fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    Text("Os Bots leem e mandam suas mensagens").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                }
                Spacer(minLength: Space.sm)
                Button { Haptics.light(); connectWhatsApp() } label: { RowPill("Conectar") }.buttonStyle(.plain)
            }
            .padding(.vertical, Space.xxs)
            .listRowBackground(Color.clear).listRowSeparator(.hidden)
        } header: {
            Text("Mensagens").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted).textCase(nil)
        }
    }

    private func connectWhatsApp() {
        guard let bot = model.primaryBot, let chat = model.directConversation(of: bot.id) else {
            model.lastError = "Crie um Bot primeiro e peça a ele: “Conecte meu WhatsApp”."; return
        }
        model.send("Conecte meu WhatsApp", to: chat.id)
        Notifier.shared.openConversation = chat.id
    }

    @ViewBuilder private func section(_ title: String, _ list: [CatalogConnector], all: String?) -> some View {
        Section {
            ForEach(list) { item in row(item).listRowBackground(Color.clear).listRowSeparator(.hidden) }
        } header: {
            HStack {
                Text(title).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted).textCase(nil)
                Spacer()
                if let all {
                    NavigationLink { PhoneConnectorCatalog(category: all) } label: {
                        // The reach is in the label: only the letters took the tap (review, 09/11).
                        Text("Ver tudo").textCase(nil).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.link)
                            .touchReach(x: Space.sm, y: 14)
                    }
                }
            }
        }
    }

    private func row(_ item: CatalogConnector) -> some View {
        HStack(spacing: Space.md) {
            AppLogo(domain: item.domain, symbol: item.symbol, size: 36)
            VStack(alignment: .leading, spacing: 1) {
                Text(item.name).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                Text(item.blurb).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
            }
            Spacer(minLength: Space.sm)
            if added(item) {
                if item.allowsAccounts && PhoneConnectorAdd.works(item) {
                    // Another account of the same app ("Notion · Trabalho").
                    Button { Haptics.light(); accountFor = item; accountName = "" } label: { RowPill("+ Conta") }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Adicionar outra conta de \(item.name)")
                } else {
                    Text("Adicionado").textStyle(.small).foregroundStyle(Color.textSubtle)
                        .padding(.horizontal, Space.md).frame(minHeight: 30)
                        .background(Capsule().fill(Color.surface2.opacity(0.6)))
                }
            } else if PhoneConnectorAdd.works(item) {
                Button { Haptics.light(); adding = item } label: { RowPill("Adicionar") }.buttonStyle(.plain)
            } else {
                Text("No Mac").textStyle(.small).foregroundStyle(Color.textSubtle)
                    .padding(.horizontal, Space.md).frame(minHeight: 30)
                    .background(Capsule().stroke(Color.border))
                    .accessibilityHint("Este app se conecta pelo Bots no Mac")
            }
        }
        .padding(.vertical, Space.xxs)
    }
}

extension PhoneConnectorCatalog {
    /// One category on its own ("Ver tudo").
    init(category: String) { _category = State(initialValue: category) }
}

/// The grey pill at the end of an app's row (Conectar, Adicionar, + Conta), as the button's label: the padding and
/// the capsule were outside the button, so only the letters took the tap (review, 09/11). 30 pt drawn, 44 for the finger.
private struct RowPill: View {
    let title: LocalizedStringKey
    init(_ title: LocalizedStringKey) { self.title = title }
    var body: some View {
        Text(title).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
            .padding(.horizontal, Space.md).frame(minHeight: 30)
            .background(Capsule().fill(Color.surface2))
            .contentShape(Capsule())
            .touchReach(y: 7)
    }
}

/// "◎◎◎ 5 instalados": the logos of the first apps you connected, overlapping, and how many.
private struct InstalledPill: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        let first = model.connectorList.prefix(3)
        HStack(spacing: Space.xs) {
            HStack(spacing: -7) {
                ForEach(Array(first)) { c in
                    AppLogo(domain: CatalogConnector.all.first { $0.id == c.catalogId }?.domain, symbol: "square.grid.2x2", size: 20)
                        .background(Circle().fill(Color.bg).padding(-1.5))
                }
            }
            Text("\(model.connectors.count) instalados").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
        }
        .padding(.horizontal, Space.sm).frame(minHeight: 32)
    }
}

/// Seus apps: the ones you connected; those that need signing in again say Autenticar.
private struct InstalledApps: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    var body: some View {
        let list = model.connectorList.filter { query.isEmpty || $0.displayName.lowercased().contains(query.lowercased()) }
        let uses = model.connectorUses(list)
        List {
            Section("Instalados") {
                ForEach(list) { c in
                    let item = CatalogConnector.all.first { $0.id == c.catalogId }
                    let skills = model.skills.values.filter { $0.connectorId == c.id }.count
                    HStack(spacing: Space.md) {
                        AppLogo(domain: item?.domain, symbol: item?.symbol ?? "square.grid.2x2", size: 36)
                            // A live dot, as on the Mac: green working, amber needs a sign-in, red failing, grey off.
                            .overlay(alignment: .bottomTrailing) {
                                Circle().fill(c.status == "error" ? Color.danger : !c.enabled && c.status != "needs_auth" ? Color.textSubtle : c.status == "needs_auth" ? Color.warning : Color.success)
                                    .frame(width: 10, height: 10).overlay(Circle().stroke(Color.surface, lineWidth: 2)).offset(x: 2, y: 2)
                            }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(c.displayName).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                            // The last Testar conexão (Pessoa3, 30/10): how many tools the Bots get, or why none.
                            switch model.appChecks[c.id] {
                            case .checking?: Text("Testando a conexão…").textStyle(.small).foregroundStyle(Color.textMuted)
                            case .failed(let why)?: Text(why).textStyle(.small).foregroundStyle(Color.danger).lineLimit(2)
                            case .ok(let n)?: Text("Conectado · \(n == 1 ? "1 ferramenta" : "\(n) ferramentas")").textStyle(.small).foregroundStyle(Color.textMuted)
                            case nil: Text(skills > 0 ? "\(skills) \(skills == 1 ? "habilidade" : "habilidades")" : "Conector").textStyle(.small).foregroundStyle(Color.textMuted)
                            }
                        }
                        Spacer(minLength: Space.sm)
                        if c.enabled, let u = uses[c.id] { UseTicks(uses: u) }
                        if c.status == "needs_auth" || c.status == "error" {
                            NavigationLink { PhoneConnectorCatalog() } label: {
                                Text("Autenticar").textStyle(.small).fontWeight(.semibold).foregroundStyle(.white)
                                    .padding(.horizontal, Space.md).frame(minHeight: 30)
                                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.bubbleUser))
                            }
                            .buttonStyle(.plain).fixedSize()
                        } else {
                            // No tap of our own: the system's switch already gives one.
                            Toggle(c.displayName, isOn: Binding(get: { c.enabled }, set: { model.setConnectorEnabled(c, $0) })).labelsHidden()
                        }
                    }
                    .padding(.vertical, Space.xxs)
                    .contextMenu {
                        if c.kind == "mcp" && c.enabled {
                            Button { model.checkApp(c.id) } label: { Label("Testar conexão", systemImage: "bolt.horizontal.circle") }
                        }
                    }
                }
            }
        }
        .settingsPage()
        .searchable(text: $query, prompt: "Buscar nos seus apps")
        .navigationTitle("Seus apps")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct PhoneConnectorAdd: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let item: CatalogConnector
    @State private var token = ""
    @State private var url = ""
    @State private var ask = true
    @State private var working = false
    @State private var error: String?

    /// Google signs in with its own client, set up on the Mac; the rest work from here.
    static func works(_ item: CatalogConnector) -> Bool { item.kind != "oauth" }

    private var ready: Bool {
        (item.urlLabel == nil || CatalogConnector.addressOK(url))
            && (item.isLogin || item.tokenLabel == nil || !token.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: Space.sm) {
                        AppLogo(domain: item.domain, symbol: item.symbol, size: 40)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.name).font(.headline)
                            Text(item.blurb).textStyle(.small).foregroundStyle(Color.textMuted)
                        }
                    }
                }
                if let label = item.urlLabel {
                    Section {
                        TextField(item.urlExample ?? "https://…", text: $url).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    } header: { Text(label) } footer: {
                        if let help = item.urlHelp { Text(help) }
                    }
                }
                if item.isLogin {
                    Section {
                        Text("Abre a tela de login do \(item.name) para você entrar e autorizar. O acesso vai para o seu Mac, onde os Bots trabalham.")
                            .textStyle(.small).foregroundStyle(Color.textMuted)
                    }
                } else if let label = item.tokenLabel {
                    Section {
                        SecureField("Cole aqui", text: $token).textInputAutocapitalization(.never).autocorrectionDisabled()
                        if let help = item.tokenHelp { SwiftUI.Link("Criar o token no site", destination: help) }
                    } header: { Text(label) } footer: {
                        Text("O token vai direto para o seu Mac, onde os Bots trabalham; não fica guardado no servidor.")
                    }
                }
                Section {
                    Toggle("Pedir minha aprovação antes de cada uso", isOn: $ask)
                } footer: {
                    Text("O Bots no Mac precisa estar aberto para concluir.")
                }
                if let error { Section { Text(error).foregroundStyle(Color.danger) } }
            }
            .settingsPage()   // the grouped list of the settings pages (review, 31/10)
            .navigationTitle("Conectar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(working ? "Conectando…" : item.isLogin ? "Entrar" : "Conectar") { connect() }
                        .disabled(!ready || working)
                }
            }
        }
    }

    private func connect() {
        working = true; error = nil
        Task {
            do {
                var d = item.draft
                d.approval = ask ? "ask" : (item.approval == "auto" ? "auto" : "free")
                if item.urlLabel != nil { d.config["url"] = .string(url.trimmingCharacters(in: .whitespaces)) }
                let secret: String?
                if item.isLogin {
                    let tokens = try await McpOAuth.signIn(mcpURL: d.config["url"]?.string ?? "", only: item.config.loginScopes)
                    secret = String(decoding: try JSONEncoder().encode(tokens), as: UTF8.self)
                } else {
                    let t = token.trimmingCharacters(in: .whitespacesAndNewlines)
                    secret = t.isEmpty ? nil : t
                }
                try await model.connectFromPhone(d, secret: secret)
                dismiss()
            } catch is CancellationError {
            } catch {
                self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
            working = false
        }
    }
}
