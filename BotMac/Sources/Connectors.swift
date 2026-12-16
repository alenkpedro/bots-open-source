// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI
#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#endif

/// The apps you can connect in one step: MCP servers that exist and are public. The token, when
/// one is needed, you create on the app's site and paste here; it never leaves this Mac.
struct CatalogConnector: Identifiable, Hashable {
    let id: String
    var name: String
    let category: String
    let blurb: String
    /// SF Symbol for the card.
    let symbol: String
    let config: [String: JSONValue]
    let approval: String
    /// What to paste and where to get it (nil: nothing to paste).
    let tokenLabel: String?
    let tokenHelp: URL?
    /// The endpoint is yours (e.g. your n8n): ask for it, with where to find it.
    var urlLabel: String? = nil
    var urlExample: String? = nil
    var urlHelp: String? = nil
    /// "oauth" items sign in instead of asking for a token.
    var kind = "mcp"
    /// What a Bot knows how to do with it, ready as /shortcuts.
    var skills: [BundledSkill] = []
    /// A folder on this Mac the server works on (an Obsidian vault): asked for, and added as its last argument.
    var folderLabel: String? = nil


    /// An address you typed: https, or your own computer (an n8n running here).
    /// An SSH address ("usuario@servidor", ":porta" optional), for Servidor (SSH): the same check as botd's serverAddress.
    static func sshOK(_ text: String) -> Bool {
        text.range(of: #"^\s*(ssh\s+)?[A-Za-z0-9._-]+@[A-Za-z0-9.-]+(:\d{1,5})?\s*$"#, options: .regularExpression) != nil
    }
    static func addressOK(_ text: String) -> Bool {
        let s = text.trimmingCharacters(in: .whitespaces)
        return s.hasPrefix("https://") || s.range(of: #"^http://(localhost|127\.0\.0\.1)(:\d+)?(/|$)"#, options: .regularExpression) != nil
    }

    var draft: ConnectorDraft { ConnectorDraft(name: name, provider: id, catalogId: id, config: config, approval: approval, kind: kind, skills: skills) }

    /// Another account of the same app ("Notion · Trabalho"): its own connector, token and tools; the
    /// Bots see both by name (Alex, 20/10). Apps that sign in with their own login (Google, Frame.io) keep one.
    func account(_ label: String) -> CatalogConnector {
        var c = self
        let l = label.trimmingCharacters(in: .whitespaces)
        if !l.isEmpty { c.name = "\(name) · \(l)" }
        return c
    }
    /// Google too (several Gmails: each sign-in is its own account, named by its e-mail); Frame.io keeps one.
    var allowsAccounts: Bool { kind != "oauth" || id == "google" }
}

extension CatalogConnector {
    /// You log in to it in the browser (MCP OAuth) instead of pasting a token.
    var isLogin: Bool { config["secret"]?.object?["as"]?.string == "oauth" }
}
extension Connector {
    var isLogin: Bool { config["secret"]?.object?["as"]?.string == "oauth" }
}

#if os(macOS)
/// Connector tokens, on this Mac only: a 0600 file next to botd's session, read by botd.
enum ConnectorSecrets {
    static let url = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone/connector-secrets.json")

    static func all() -> [String: String] { (try? load()) ?? [:] }

    struct Unreadable: LocalizedError {
        var errorDescription: String? { "O arquivo dos tokens dos apps (connector-secrets.json) não pôde ser lido; nada foi gravado para não apagar os outros tokens. Reinicie o agente e tente de novo." }
    }
    /// The file's tokens: none when it doesn't exist yet, an error when it exists and can't be read
    /// (writing over it then would lose every other app's token).
    static func load() throws -> [String: String] {
        guard FileManager.default.fileExists(atPath: url.path) else { return [:] }
        guard let data = try? Data(contentsOf: url) else { throw Unreadable() }
        if data.isEmpty { return [:] }
        guard let all = try? JSONDecoder().decode([String: String].self, from: data) else { throw Unreadable() }
        return all
    }
    static func has(_ id: String) -> Bool { all()[id]?.isEmpty == false }
    /// The account of a Google connector (its secret is the sign-in, as JSON).
    static func googleEmail(_ id: String) -> String? {
        guard let json = all()[id]?.data(using: .utf8) else { return nil }
        return (try? JSONDecoder().decode(GoogleSignIn.Credentials.self, from: json))?.email
    }

    /// nil removes it.
    static func save(_ secret: String?, for id: String) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        // botd writes this file too (a phone's token, a refreshed login): one writer at a time,
        // each reading what's there right before it writes.
        let lock = url.path + ".lock"
        let locked = acquire(lock)
        defer { if locked { rmdir(lock) } }
        var all = try load()
        all[id] = secret?.trimmingCharacters(in: .whitespacesAndNewlines)
        if all[id]?.isEmpty == true { all[id] = nil }
        let data = try JSONEncoder().encode(all)
        // Created 0600 before it holds anything, then put in place in one step.
        let tmp = url.path + ".app.tmp"
        unlink(tmp)
        guard FileManager.default.createFile(atPath: tmp, contents: data, attributes: [.posixPermissions: 0o600]) else { throw CocoaError(.fileWriteUnknown) }
        guard rename(tmp, url.path) == 0 else { unlink(tmp); throw CocoaError(.fileWriteUnknown) }
    }
    /// The lock is a folder (made in one step, by one writer only); one left by a writer that died
    /// is taken over after 10 s. Gives up waiting after 2 s (the write still re-reads first).
    private static func acquire(_ lock: String) -> Bool {
        for _ in 0..<40 {
            if mkdir(lock, 0o700) == 0 { return true }
            if let made = (try? FileManager.default.attributesOfItem(atPath: lock))?[.creationDate] as? Date, Date().timeIntervalSince(made) > 10 {
                rmdir(lock); continue
            }
            usleep(50_000)
        }
        return false
    }
}

/// S09 "Conectar apps", like the original: a window inside the window with search, category
/// pills, the apps of each category in two columns (icon, name, one line, Adicionar), what
/// you've connected on top, and your own MCP server at the end.
struct ConnectorsSheet: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var category = "Todos"
    @State private var adding: CatalogConnector?
    /// "+ Conta": the app whose other account is being named.
    @State private var accountFor: CatalogConnector?
    /// "+ Conta" on Google: another Gmail, signed in on its own.
    @State private var googleAnother = false
    @State private var accountName = ""
    /// The account named in "Outra conta", added when that sheet has closed.
    @State private var accountPicked: CatalogConnector?
    @State private var custom = false
    @State private var google = false
    @State private var frameio = false
    @State private var macApps = false
    @State private var secretsVersion = 0     // re-reads the secrets file after a change
    /// Picking several connected apps: Todas and Remover; each disconnects only when the notice goes (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    /// The tab with your connected apps, beside the categories.
    private static let connectedTab = "Conectados"

    private var catalog: [CatalogConnector] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return CatalogConnector.all.filter { c in
            (category == "Todos" || c.category == category) && (q.isEmpty || c.name.lowercased().contains(q) || c.blurb.lowercased().contains(q))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text("Conectar apps").screenTitleFont(24).foregroundStyle(Color.text)
                Text("Os apps que os Bots podem usar por você. O acesso fica só neste Mac.").textStyle(.small).foregroundStyle(Color.textMuted)
            }
            .padding(.trailing, 44)   // the window's X
            HStack(spacing: Space.xs) {
                Image(systemName: "magnifyingglass").foregroundStyle(Color.textMuted)
                TextField("Buscar apps", text: $query).textFieldStyle(.plain).textStyle(.small)
            }
            .padding(.horizontal, Space.sm).frame(height: 34)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Space.xs) {
                    ForEach(tabs, id: \.self) { c in
                        Button { category = c } label: {
                            HStack(spacing: 4) {
                                Text(c)
                                if c == Self.connectedTab { Text("\(model.connectors.count)").foregroundStyle(category == c ? Color.bg.opacity(0.6) : Color.textMuted) }
                            }
                        }
                            .buttonStyle(.plain).textStyle(.small)
                            .foregroundStyle(category == c ? Color.bg : Color.text)
                            .padding(.horizontal, Space.sm + 2).frame(height: 28)
                            .background(Capsule().fill(category == c ? Color.text : Color.surface2))
                            .contentShape(Capsule())
                    }
                }
            }
            .wheelScrollsSideways()
            .padding(.top, Space.xxs)
            ScrollView {
                VStack(alignment: .leading, spacing: Space.xl) {
                    if category == Self.connectedTab {
                        connectedList
                    } else {
                        // Yours first, while you browse everything.
                        if category == "Todos", query.isEmpty, !model.connectors.isEmpty {
                            section("Seus apps (\(model.connectors.count))") { connectedList }
                        }
                        // WhatsApp and iMessage: here with the other apps, no longer in Ajustes (Alex, 20/10).
                        if category == "Todos", query.isEmpty || "mensagens whatsapp imessage".contains(query.lowercased()) {
                            section("Mensagens") {
                                MessagingSettings()
                                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                                    .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
                            }
                        }
                        ForEach(CatalogConnector.categories.dropFirst().filter { cat in catalog.contains { $0.category == cat } }, id: \.self) { cat in
                            section(cat) {
                                LazyVGrid(columns: [GridItem(.flexible(), spacing: Space.xs, alignment: .top), GridItem(.flexible(), spacing: Space.xs, alignment: .top)],
                                          alignment: .leading, spacing: 0) {
                                    ForEach(catalog.filter { $0.category == cat }) { c in
                                        CatalogCard(item: c, added: model.connectors.values.contains { $0.catalogId == c.id }, another: { if c.id == "google" { googleAnother = true; google = true } else { accountFor = c; accountName = "" } }) {
                                            if c.id == "mac-apps" { macApps = true } else if c.kind == "oauth" { if c.id == "frameio" { frameio = true } else { google = true } } else { adding = c }
                                        }
                                    }
                                }
                                .padding(Space.xs)
                                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
                            }
                        }
                        // Other apps on this Mac reading the Bots with a key of their own (Pessoa2, 23/10).
                        if category == "Todos", query.isEmpty || "apps conectados chave api plugin".contains(query.lowercased()) {
                            section("Apps conectados") {
                                AppKeysSettings()
                                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                                    .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
                            }
                        }
                        if catalog.isEmpty { Text("Nenhum app com esse nome.").textStyle(.small).foregroundStyle(Color.textMuted) }
                        section("Outro app") {
                            AppTile(logo: AppLogo(domain: nil, symbol: "plus"), name: "Servidor MCP próprio",
                                    blurb: "Qualquer app com um servidor MCP: o endereço ou o comando.", added: false, action: "Conectar") { custom = true }
                                .padding(Space.xs)
                                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
                        }
                    }
                    Text("Os tokens ficam num arquivo deste Mac que só a sua conta lê. Os apps funcionam com o motor Claude Code.")
                        .textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
                .padding(.vertical, Space.sm)
            }
        }
        .padding(.horizontal, Space.xl).padding(.top, Space.lg)
        // The app's sheet with its floating field, not the system's alert with a text field (10/11). The app's
        // own sheet opens once this one is gone: two sheets can't swap places on the same view at once.
        .sheet(isPresented: Binding(get: { accountFor != nil }, set: { if !$0 { accountFor = nil } }),
               onDismiss: { if let c = accountPicked { accountPicked = nil; adding = c } }) {
            NameSheet(title: "Outra conta", subtitle: "Ela entra separada, com o próprio token, e os Bots veem as duas pelo nome.",
                      field: "Nome da conta, como Trabalho", action: "Continuar", text: $accountName, onCancel: { accountFor = nil }) {
                if let c = accountFor { accountPicked = c.account(accountName.isEmpty ? "2" : accountName) }
                accountFor = nil
            }
        }
        .sheet(item: $adding) { item in AddConnectorSheet(item: item) { secretsVersion += 1 } }
        .task {
            // Opened from a card in a chat: go straight to that app.
            guard let id = model.connectorToAdd, let c = CatalogConnector.all.first(where: { $0.id == id }) else { return }
            model.connectorToAdd = nil
            if c.id == "mac-apps" { macApps = true } else if c.kind == "oauth" { if c.id == "frameio" { frameio = true } else { google = true } } else { adding = c }
        }
        .sheet(isPresented: $custom) { CustomConnectorSheet { secretsVersion += 1 } }
        .sheet(isPresented: $google, onDismiss: { googleAnother = false }) { GoogleConnectSheet(another: googleAnother) { secretsVersion += 1 } }
        .sheet(isPresented: $frameio) { FrameioConnectSheet { secretsVersion += 1 } }
        .sheet(isPresented: $macApps) { MacAppsSheet { secretsVersion += 1 } }
        .onChange(of: model.connectors.isEmpty) { _, empty in if empty && category == Self.connectedTab { category = "Todos" } }
    }

    /// Todos, then Conectados (when you have any), then the categories.
    private var tabs: [String] {
        let cats = CatalogConnector.categories
        return model.connectors.isEmpty ? cats : [cats[0], Self.connectedTab] + cats.dropFirst()
    }

    /// The Conectados tab: each app you've added, with its switch and settings.
    private var connectedList: some View {
        let list = bulk.visible(model.connectorList)
        let uses = model.connectorUses(list)
        return VStack(alignment: .leading, spacing: Space.sm) {
            if list.count > 1 || bulk.batch != nil {
                BulkHeader(bulk, title: "Conectados", count: list.count,
                           destroy: BulkAction("Remover \(bulk.selected.count)", role: .destroy) { removeSelected(list) })
                UndoStackToast(bulk)
            }
            VStack(spacing: 0) {
                ForEach(Array(list.enumerated()), id: \.element.id) { i, c in
                    if i > 0 { Divider().overlay(Color.border.opacity(0.6)).padding(.leading, 56) }
                    ConnectedRow(connector: c, version: secretsVersion, uses: uses[c.id] ?? [], reconnect: { if c.provider == "frameio" { frameio = true } else { google = true } }) { secretsVersion += 1 }
                        // The circle only while picking (on hover it pushed the row sideways), clear of the card's edge.
                        .bulkRow(c.id, in: bulk, label: c.displayName, onHover: false)
                        .padding(.leading, bulk.active ? Space.sm : 0)
                }
            }
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
            BulkActionBar(bulk, actions: [
                BulkAction("Todas") { bulk.selectAll() },
                BulkAction("Remover \(bulk.selected.count)", role: .destroy) { removeSelected(list) },
            ])
        }
        .bulkList(bulk)
        .onChange(of: list.map(\.id), initial: true) { _, ids in bulk.order = ids }
        .onDisappear { bulk.finishBatch() }
    }

    /// Out of the list now; disconnected (and their tokens gone) only when the notice goes.
    private func removeSelected(_ list: [Connector]) {
        let picked = list.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 app removido" : "\(picked.count) apps removidos",
                    titles: picked.map(\.displayName)) { ids in await model.removeConnectors(ids) }
    }

    private func section<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text(title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
            content()
        }
    }
}


/// An app in the catalog: its logo, name, two lines on what it does, and Conectar.
private struct CatalogCard: View {
    let item: CatalogConnector
    let added: Bool
    var another: (() -> Void)? = nil
    let add: () -> Void
    var body: some View {
        AppTile(logo: AppLogo(domain: item.domain, symbol: item.symbol), name: item.name, blurb: item.blurb, added: added,
                action: "Conectar", another: item.allowsAccounts ? another : nil, add: add)
    }
}

/// One row of a category's card: same height for every app, so the two columns line up.
struct AppTile: View {
    let logo: AppLogo
    let name: String
    let blurb: String
    let added: Bool
    let action: String
    /// Already added: another account of it.
    var another: (() -> Void)? = nil
    let add: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(alignment: .center, spacing: Space.sm) {
            logo
            VStack(alignment: .leading, spacing: 2) {
                Text(name).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                Text(blurb).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .help(blurb)
            if added {
                if let another {
                    Button("+ Conta", action: another).buttonStyle(BotButtonStyle(.ghost, size: .sm)).help("Conectar outra conta deste app")
                }
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.success).accessibilityLabel("Conectado")
            } else {
                Button(action, action: add).buttonStyle(BotButtonStyle(.secondary, size: .sm))
            }
        }
        .padding(.horizontal, Space.sm).padding(.vertical, Space.sm)
        .frame(height: 64)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(hover ? Color.surface2 : .clear))
        .onHover { hover = $0 }
    }
}

/// One connected app: on/off, ask before each use, the token (paste or change), remove.
struct ConnectedRow: View {
    @Environment(AppModel.self) private var model
    let connector: Connector
    let version: Int
    /// How many times its Bots used it each day, the last 14 (oldest first).
    var uses: [Int] = []
    var reconnect: () -> Void = {}
    let changed: () -> Void
    @State private var token = ""
    @State private var confirmRemove = false
    @State private var open = false
    @State private var signingIn = false
    /// Why the last sign-in or token didn't take (it used to fail in silence).
    @State private var problem: String?

    private var item: CatalogConnector? { CatalogConnector.all.first { $0.id == connector.catalogId } }

    var body: some View {
        let hasToken = version >= 0 && ConnectorSecrets.has(connector.id)
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                AppLogo(domain: item?.domain ?? ownDomain, symbol: item?.symbol ?? "puzzlepiece.extension", size: 32)
                    // A live dot on its corner: green working, amber missing a sign-in or token, red failing, grey off.
                    .overlay(alignment: .bottomTrailing) {
                        Circle().fill(dot(hasToken)).frame(width: 9, height: 9)
                            .overlay(Circle().stroke(Color.surface, lineWidth: 2)).offset(x: 2, y: 2)
                    }
                VStack(alignment: .leading, spacing: 1) {
                    Text(connector.displayName).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(status(hasToken)).textStyle(.caption).foregroundStyle(failed || (connector.needsSecret && !hasToken) ? (failed ? Color.danger : Color.warning) : Color.textMuted)
                        .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if connector.enabled, !uses.isEmpty { UseTicks(uses: uses) }
                Button { withAnimation(.easeOut(duration: Motion.fast)) { open.toggle() } } label: {
                    Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted)
                        .rotationEffect(.degrees(open ? 180 : 0)).frame(width: 24, height: 24).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel(open ? "Esconder opções" : "Mostrar opções")
                Toggle("Ligado", isOn: Binding(get: { connector.enabled }, set: { model.setConnectorEnabled(connector, $0) }))
                    .labelsHidden().toggleStyle(.bots).controlSize(.small)
                    .accessibilityLabel(connector.enabled ? "Desligar \(connector.displayName)" : "Ligar \(connector.displayName)")
            }
            if open || (connector.needsSecret && !hasToken) { details(hasToken) }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        // Tested when the list shows, once per session: "Ligado" alone didn't say whether its server answers (Alex, 30/10).
        .task { if connector.kind == "mcp", connector.enabled, model.appChecks[connector.id] == nil { model.checkApp(connector.id) } }
        .confirmSheet("Remover \(connector.displayName)?", isPresented: $confirmRemove, symbol: "minus.circle",
                      message: "Os Bots deixam de usar esse app, e o token sai deste Mac.", action: "Remover") { model.removeConnector(connector); changed() }
    }

    @ViewBuilder private func details(_ hasToken: Bool) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            if connector.kind == "oauth" {
                HStack {
                    Text(hasToken ? "Conta: \(ConnectorSecrets.googleEmail(connector.id) ?? "conectada")" : "Falta entrar com a conta")
                        .textStyle(.small).foregroundStyle(Color.textMuted)
                    Spacer()
                    Button(hasToken ? "Entrar de novo" : connector.provider == "frameio" ? "Entrar com Adobe" : "Entrar com Google", action: reconnect).buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
                Text(connector.provider == "frameio" ? "Procurar e baixar não pede aprovação: os vídeos chegam na pasta do Bot e no chat."
                     : "Ler e salvar rascunhos não pede aprovação; criar eventos na Agenda pede.").textStyle(.caption).foregroundStyle(Color.textSubtle)
            } else {
                HStack {
                    Text("Aprovação").textStyle(.small).foregroundStyle(Color.textMuted)
                    Spacer()
                    SelectMenu(AppModel.connectorApprovals.first { $0.id == connector.approval }?.label ?? connector.approval,
                               selection: Binding(get: { connector.approval }, set: { model.setConnectorApproval(connector, $0) })) {
                        ForEach(AppModel.connectorApprovals, id: \.id) { Text($0.label).tag($0.id) }
                    }
                }
            }
            if connector.isLogin {
                HStack {
                    Text(hasToken ? "Conta conectada neste Mac" : "Falta entrar na conta").textStyle(.small).foregroundStyle(Color.textMuted)
                    Spacer()
                    Button(signingIn ? "Esperando…" : (hasToken ? "Entrar de novo" : "Entrar")) {
                        signingIn = true; problem = nil
                        Task {
                            do {
                                let t = try await McpOAuth.signIn(mcpURL: connector.config["url"]?.string ?? connector.url ?? "", only: connector.config.loginScopes)
                                try ConnectorSecrets.save(String(decoding: try JSONEncoder().encode(t), as: UTF8.self), for: connector.id); changed()
                            } catch { problem = error.localizedDescription }
                            signingIn = false
                        }
                    }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(signingIn)
                }
            } else if connector.needsSecret {
                HStack {
                    // The app's compact field in a row, not the system's rounded box (10/11).
                    SecureField(hasToken ? "Trocar o token" : "Cole o token aqui", text: $token).modifier(QuietField())
                    Button(hasToken ? "Trocar" : "Salvar") {
                        do { try ConnectorSecrets.save(token, for: connector.id); token = ""; problem = nil; changed(); model.checkApp(connector.id) }
                        catch { problem = error.localizedDescription }
                    }
                        .buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(token.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            if let problem { Text(problem).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
            HStack {
                // Starts its server on this computer and lists its tools, as a Bot's turn would (Pessoa3, 30/10).
                if connector.kind == "mcp" && connector.enabled {
                    Button(model.appChecks[connector.id] == .checking ? "Testando…" : "Testar conexão") { model.checkApp(connector.id) }
                        .buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(model.appChecks[connector.id] == .checking)
                }
                Spacer()
                Button("Remover", role: .destructive) { confirmRemove = true }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
            }
        }
        .padding(.leading, 44)
    }

    /// Your own server's site, for its icon (catalog apps have theirs).
    private var ownDomain: String? {
        guard let host = URL(string: connector.config["url"]?.string ?? connector.url ?? "")?.host() else { return nil }
        return host.split(separator: ".").count > 2 && host.hasPrefix("mcp.") ? String(host.dropFirst(4)) : host
    }

    private var failed: Bool { if case .failed? = model.appChecks[connector.id], connector.enabled { true } else { false } }

    private func dot(_ hasToken: Bool) -> Color {
        if connector.status == "error" || failed { return Color.danger }
        if !connector.enabled { return Color.textSubtle }
        if connector.status == "needs_auth" || ((connector.kind == "oauth" || connector.needsSecret || connector.isLogin) && !hasToken) { return Color.warning }
        // Green only once its server answered; grey while it's being tested.
        if connector.kind == "mcp" { if case .ok? = model.appChecks[connector.id] { return Color.success } else { return Color.textSubtle } }
        return Color.success
    }

    private func status(_ hasToken: Bool) -> String {
        if !connector.enabled { return "Desligado" }
        if connector.kind == "oauth" { return hasToken ? "Ligado" : "Falta entrar com a conta" }
        if connector.isLogin && !hasToken { return "Falta entrar na conta" }
        if connector.needsSecret && !hasToken { return "Falta o token" }
        // The last test: how many tools the Bots get, or why none.
        switch model.appChecks[connector.id] {
        case .checking?: return "Testando a conexão…"
        case .failed(let why)?: return why
        case .ok(let n)?: return "Conectado · \(n == 1 ? "1 ferramenta" : "\(n) ferramentas")"
        case nil: break
        }
        return connector.approval == "ask" ? "Ligado · pede aprovação" : connector.approval == "auto" ? "Ligado · pergunta só o que muda" : "Ligado · usa sem perguntar"
    }
}

/// Adding a catalog app: what it does, the token if it needs one.
private struct AddConnectorSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let item: CatalogConnector
    let added: () -> Void
    @State private var token = ""
    @State private var url = ""
    @State private var ask: Bool
    @State private var signingIn = false
    @State private var adding = false
    @State private var error: String?
    @State private var folder: String?
    private var login: Bool { item.isLogin }

    #if os(macOS)
    private func pickFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.allowsMultipleSelection = false
        panel.prompt = "Escolher"
        if let folder { panel.directoryURL = URL(fileURLWithPath: folder) }
        if panel.runModal() == .OK, let url = panel.url { folder = url.path }
    }
    #endif

    init(item: CatalogConnector, added: @escaping () -> Void) {
        self.item = item; self.added = added
        _ask = State(initialValue: item.approval == "ask")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text("Adicionar \(item.name)").textStyle(.title).foregroundStyle(Color.text)
            Text(item.blurb).textStyle(.body).foregroundStyle(Color.textMuted)
            if !item.skills.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Vem com \(item.skills.count == 1 ? "a habilidade" : "as habilidades")").textStyle(.caption).foregroundStyle(Color.textSubtle)
                    ForEach(item.skills, id: \.slug) { s in
                        Text("/\(s.slug)  ").font(.system(size: TypeToken.small.size, weight: .semibold)).foregroundStyle(Color.text)
                            + Text(s.name).font(.system(size: TypeToken.small.size)).foregroundStyle(Color.textMuted)
                    }
                }
            }
            // The labelled field this file's other sheet uses, not the system's rounded box (10/11).
            if let label = item.urlLabel {
                VStack(alignment: .leading, spacing: Space.xs) {
                    FieldBox(label: label, prompt: item.urlExample ?? "https://…", text: $url)
                    if let help = item.urlHelp {
                        Text(help).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            #if os(macOS)
            if let label = item.folderLabel {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text(label).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                    HStack(spacing: Space.sm) {
                        Text(folder.map { ($0 as NSString).abbreviatingWithTildeInPath } ?? "Nenhuma escolhida")
                            .textStyle(.small).foregroundStyle(folder == nil ? Color.textSubtle : Color.text).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: Space.sm)
                        Button("Escolher…") { pickFolder() }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    }
                    Text("Os Bots leem e escrevem as notas dessa pasta direto, com o Obsidian aberto ou não.")
                        .textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
                .onAppear { if folder == nil { folder = ObsidianVaults.last() } }
            }
            #endif
            if let label = item.tokenLabel {
                VStack(alignment: .leading, spacing: Space.xs) {
                    FieldBox(label: label, prompt: "Cole aqui", secure: true, text: $token)
                    if let help = item.tokenHelp {
                        SwiftUI.Link("Criar o token no site", destination: help).textStyle(.small)
                    }
                    Text("Fica só neste Mac. Dá para colar depois, em Conectados.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
            }
            if login {
                Text("O navegador abre para você entrar na sua conta do \(item.name) e autorizar. O acesso fica só neste Mac; dá para desligar ou remover quando quiser.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            }
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
            Toggle("Pedir minha aprovação antes de cada uso", isOn: $ask).toggleStyle(.checkbox)
            HStack {
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                if login {
                    Button(signingIn ? "Esperando o login…" : "Entrar no \(item.name)") {
                        signingIn = true; error = nil
                        Task {
                            do {
                                let tokens = try await McpOAuth.signIn(mcpURL: item.config["url"]?.string ?? "", only: item.config.loginScopes)
                                var d = item.draft; d.approval = ask ? "ask" : (item.approval == "auto" ? "auto" : "free")
                                if await model.addConnectorNow(d, secret: String(decoding: try JSONEncoder().encode(tokens), as: UTF8.self)) { added(); dismiss() }
                                else { self.error = model.takeError() }
                            } catch { self.error = error.localizedDescription }
                            signingIn = false
                        }
                    }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction).disabled(signingIn)
                } else {
                Button(adding ? "Adicionando…" : "Adicionar") {
                    var d = item.draft; d.approval = ask ? "ask" : (item.approval == "auto" ? "auto" : "free")
                    if item.urlLabel != nil { d.config["url"] = .string(url.trimmingCharacters(in: .whitespaces)) }
                    if item.folderLabel != nil, let folder, case .array(let args)? = d.config["args"] { d.config["args"] = .array(args + [.string(folder)]) }
                    adding = true; error = nil
                    Task {
                        if await model.addConnectorNow(d, secret: token) { added(); dismiss() } else { error = model.takeError() }
                        adding = false
                    }
                }
                .disabled(adding)
                .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                .disabled(item.urlLabel != nil && !(item.id == "ssh" ? CatalogConnector.sshOK(url) : CatalogConnector.addressOK(url)))
                .disabled(item.folderLabel != nil && folder == nil)
                }
            }
        }
        .padding(Space.lg).frame(width: 440).background(Color.bg)
    }
}

/// Google with your own OAuth app: the steps, the app's ID and secret, which services, then the browser.
private struct GoogleConnectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// Another Google account (another Gmail) next to the one already connected.
    var another = false
    let added: () -> Void
    @State private var clientID = ""
    @State private var clientSecret = ""
    @State private var services: Set<GoogleSignIn.Service> = [.gmail, .calendar, .drive]
    @State private var working = false
    @State private var error: String?
    /// The project's shared Google client (google-oauth function), when it's set up.
    @State private var sharedClientID: String?
    @State private var ownClient = false

    private var existing: Connector? { another ? nil : anyGoogle }
    private var anyGoogle: Connector? { model.connectors.values.first { $0.kind == "oauth" && $0.provider == "google" } }

    var body: some View {
        Group {
            if let sharedClientID, !ownClient { simple(sharedClientID) } else { advanced }
        }
        .task { sharedClientID = await (model.store as? SupabaseStore)?.googleSharedClientID() }
    }

    /// One button: your Google account, the services, done (the project's client, nothing to paste).
    private func simple(_ clientID: String) -> some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text("Conectar Google").textStyle(.title).foregroundStyle(Color.text)
            Text("Entre com a sua conta do Google e escolha o que os Bots podem usar. Dá para mudar ou desconectar depois.")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            Form { serviceToggles }.formStyle(.grouped)
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
            if working { HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text("Termine o login no navegador…").textStyle(.small).foregroundStyle(Color.textMuted) } }
            HStack {
                Button("Usar meu próprio cliente do Google Cloud") { ownClient = true }
                    .buttonStyle(.plain).textStyle(.caption).foregroundStyle(Color.textSubtle)
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                Button("Entrar com Google") { Task { await connect(shared: clientID) } }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                    .disabled(working || services.isEmpty)
            }
        }
        .padding(Space.lg).frame(width: 520).background(Color.bg)
    }

    private var serviceToggles: some View {
        ForEach(GoogleSignIn.Service.allCases) { sv in
            Toggle(isOn: Binding(get: { services.contains(sv) }, set: { if $0 { services.insert(sv) } else { services.remove(sv) } })) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(sv.label)
                    Text(sv.detail).textStyle(.caption).foregroundStyle(Color.textMuted)
                }
            }
        }
    }

    /// Your own Google Cloud client: the steps, its ID and secret (they stay on this Mac).
    private var advanced: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text("Conectar Google").textStyle(.title).foregroundStyle(Color.text)
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Uma vez só, no Google Cloud:").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                step(1, "Crie um projeto e ative as APIs do Gmail, do Google Calendar e do Google Drive.")
                step(2, "Na tela de consentimento, escolha Externo e publique o app (Em produção). Em teste, o login expira a cada 7 dias.")
                step(3, "Em Credenciais, crie um ID do cliente OAuth do tipo App para computador e copie o ID e a chave secreta.")
                SwiftUI.Link("Abrir o Google Cloud", destination: URL(string: "https://console.cloud.google.com/apis/credentials")!).textStyle(.small)
            }
            Form {
                TextField("ID do cliente", text: $clientID, prompt: Text("…apps.googleusercontent.com"))
                SecureField("Chave secreta do cliente", text: $clientSecret)
                serviceToggles
            }
            .formStyle(.grouped)
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
            if working { HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text("Termine o login no navegador…").textStyle(.small).foregroundStyle(Color.textMuted) } }
            HStack {
                Text("O ID, a chave e o login ficam só neste Mac.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                Button("Entrar com Google") { Task { await connect(shared: nil) } }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                    .disabled(working || services.isEmpty || clientID.trimmingCharacters(in: .whitespaces).isEmpty || clientSecret.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(Space.lg).frame(width: 520).background(Color.bg)
        .onAppear {
            // Your own Google client, from the account already connected (another account signs in with the same one).
            if let e = existing ?? anyGoogle, let json = ConnectorSecrets.all()[e.id]?.data(using: .utf8),
               let c = try? JSONDecoder().decode(GoogleSignIn.Credentials.self, from: json) {
                clientID = c.client_id; clientSecret = c.client_secret
            }
        }
    }

    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            Text("\(n).").textStyle(.small).foregroundStyle(Color.textMuted).monospacedDigit()
            Text(text).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func connect(shared: String?) async {
        working = true; error = nil
        defer { working = false }
        do {
            let chosen = GoogleSignIn.Service.allCases.filter { services.contains($0) }
            let creds: GoogleSignIn.Credentials
            if let shared, let store = model.store as? SupabaseStore {
                creds = try await GoogleSignIn.signInShared(store: store, clientID: shared, services: chosen)
            } else {
                creds = try await GoogleSignIn.signIn(clientID: clientID.trimmingCharacters(in: .whitespaces),
                                                      clientSecret: clientSecret.trimmingCharacters(in: .whitespaces), services: chosen)
            }
            let json = String(decoding: try JSONEncoder().encode(creds), as: UTF8.self)
            let config: [String: JSONValue] = ["services": .array(chosen.map { .string($0.rawValue) })]
            if let e = existing {
                try ConnectorSecrets.save(json, for: e.id)
                model.updateConnectorConfig(e, config: config)
                if !e.enabled { model.setConnectorEnabled(e, true) }
            } else {
                // A second one is named by its e-mail ("Google · trabalho@empresa.com"), so you and the Bots tell them apart.
                let name = anyGoogle == nil ? "Google" : "Google · \(creds.email ?? "outra conta")"
                guard await model.addConnectorNow(ConnectorDraft(name: name, provider: "google", catalogId: "google", config: config, approval: "ask", kind: "oauth"), secret: json) else {
                    self.error = model.takeError(); return
                }
            }
            added(); dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// "Apps do Mac": the Bots use this Mac's own apps through Cua Driver (open source, MIT, by Cua).
/// Three steps: install it (its official installer, no admin password), switch on its two macOS
/// permissions (Acessibilidade and Gravação de Tela), connect. Nothing to paste.
private struct MacAppsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let added: () -> Void
    @State private var installed = FileManager.default.isExecutableFile(atPath: MacAppsSheet.binary)
    @State private var permissions: String?
    @State private var ready = false
    @State private var working: String?
    @State private var error: String?

    static let binary = FileManager.default.homeDirectoryForCurrentUser.appending(path: ".local/bin/cua-driver").path

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text("Apps do Mac").textStyle(.title).foregroundStyle(Color.text)
            Text("Os Bots passam a usar os apps deste Mac (Finder, Premiere, DaVinci, Ajustes…) em segundo plano, sem tirar o seu mouse nem a janela da frente. Cada tarefa pede a sua permissão uma vez.")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            row(1, "Instalar o Cua Driver", done: installed, action: installed ? nil : ("Instalar", install))
            row(2, "Ligar Acessibilidade e Gravação de Tela para o CuaDriver", done: ready, action: installed && !ready ? ("Pedir permissões", grant) : nil)
            if let permissions, installed, !ready {
                Text(permissions).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                Button("Conferir de novo") { Task { await check() } }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
            }
            if let working { HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text(working).textStyle(.small).foregroundStyle(Color.textMuted) } }
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
            Text("Cua Driver é de código aberto (licença MIT), da Cua. Ele roda neste Mac; nada sai daqui.")
                .textStyle(.caption).foregroundStyle(Color.textSubtle)
            HStack {
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.secondary, size: .md))
                Button("Conectar") { Task { await connect() } }.buttonStyle(BotButtonStyle(.primary, size: .md))
                    .disabled(!installed || !ready || working != nil)
            }
        }
        .padding(Space.lg).frame(width: 500).background(Color.bg)
        .task { if installed { await check() } }
    }

    private func row(_ n: Int, _ text: String, done: Bool, action: (String, () -> Void)?) -> some View {
        HStack(spacing: Space.sm) {
            Image(systemName: done ? "checkmark.circle.fill" : "\(n).circle").foregroundStyle(done ? Color.success : Color.textMuted)
            Text(text).textStyle(.body).foregroundStyle(Color.text)
            Spacer()
            if let action { Button(action.0, action: action.1).buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(working != nil) }
        }
    }

    private func install() {
        working = "Instalando…"; error = nil
        Task {
            let (ok, out) = await Self.run("/bin/bash", ["-c", "curl -fsSL https://cua.ai/driver/install.sh | /bin/bash -s -- --no-modify-path"])
            working = nil
            installed = FileManager.default.isExecutableFile(atPath: Self.binary)
            if !ok || !installed { error = "Não deu para instalar: " + String(out.suffix(300)) } else { await check() }
        }
    }

    private func grant() {
        working = "Abrindo os pedidos do macOS…"; error = nil
        Task {
            _ = await Self.run(Self.binary, ["permissions", "grant"])
            working = nil
            permissions = "Em Ajustes do Sistema › Privacidade e Segurança, ligue o CuaDriver em Acessibilidade e em Gravação de Tela e Áudio do Sistema. Se o macOS pedir para reabrir o CuaDriver, aceite."
            await check()
        }
    }

    /// Both permissions on? `permissions status` prints a line for each ("Accessibility: ✅ granted");
    /// "❓ unknown" (its daemon isn't running yet), missing or denied all mean not yet.
    private func check() async {
        let (ok, out) = await Self.run(Self.binary, ["permissions", "status"])
        let lines = out.lowercased().split(separator: "\n")
        func on(_ name: String) -> Bool {
            lines.contains { $0.hasPrefix(name) && $0.contains("granted") && !$0.contains("not granted") && !$0.contains("unknown") }
        }
        ready = ok && on("accessibility") && on("screen recording")
        if !ready && permissions == nil && installed { permissions = { let t = out.trimmingCharacters(in: .whitespacesAndNewlines); return t.isEmpty ? nil : t }() }
    }

    private func connect() async {
        let item = CatalogConnector.all.first { $0.id == "mac-apps" }
        let config: [String: JSONValue] = ["transport": .string("stdio"), "command": .string(Self.binary), "args": .array([.string("mcp")])]
        guard await model.addConnectorNow(ConnectorDraft(name: "Apps do Mac", provider: "mac-apps", catalogId: "mac-apps", config: config,
                                                          approval: "auto", kind: "mcp", skills: item?.skills ?? []), secret: nil) else {
            error = model.takeError(); return
        }
        added(); dismiss()
    }

    /// Runs a program, off the main thread: did it end well, and what it printed.
    static func run(_ path: String, _ args: [String]) async -> (Bool, String) {
        await withCheckedContinuation { done in
            DispatchQueue.global().async {
                let p = Process(); let pipe = Pipe()
                p.executableURL = URL(fileURLWithPath: path); p.arguments = args
                p.standardOutput = pipe; p.standardError = pipe
                var env = ProcessInfo.processInfo.environment
                env["PATH"] = "\(FileManager.default.homeDirectoryForCurrentUser.path)/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
                p.environment = env
                do { try p.run() } catch { done.resume(returning: (false, error.localizedDescription)); return }
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                done.resume(returning: (p.terminationStatus == 0, String(decoding: data, as: UTF8.self)))
            }
        }
    }
}

/// Frame.io with your own Adobe app: the steps, its ID and secret (they stay on this Mac), then
/// the Adobe sign-in in the browser.
private struct FrameioConnectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let added: () -> Void
    @State private var clientID = ""
    @State private var clientSecret = ""
    @State private var working = false
    @State private var error: String?

    private var existing: Connector? { model.connectors.values.first { $0.kind == "oauth" && $0.provider == "frameio" } }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text("Conectar Frame.io").textStyle(.title).foregroundStyle(Color.text)
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Uma vez só, no Adobe Developer Console:").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                step(1, "Crie um projeto (Create new project) e clique em Add API → Frame.io API.")
                step(2, "Escolha User Authentication → OAuth Web App.")
                step(3, "Em Default redirect URI e em Redirect URI pattern, cole o endereço abaixo.")
                HStack(spacing: Space.xs) {
                    Text(FrameioSignIn.redirect).textStyle(.caption).foregroundStyle(Color.text).textSelection(.enabled)
                    Button("Copiar") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(FrameioSignIn.redirect, forType: .string) }
                        .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                }
                .padding(.leading, Space.md)
                step(4, "Salve e copie o Client ID e o Client Secret para cá.")
                SwiftUI.Link("Abrir o Adobe Developer Console", destination: URL(string: "https://developer.adobe.com/console")!).textStyle(.small)
            }
            Form {
                TextField("Client ID", text: $clientID)
                SecureField("Client Secret", text: $clientSecret)
            }
            .formStyle(.grouped)
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
            if working { HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text("Termine o login no navegador e volte para o Bots…").textStyle(.small).foregroundStyle(Color.textMuted) } }
            HStack {
                Text("O ID, a chave e o login ficam só neste Mac.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                Button("Entrar com Adobe") { Task { await connect() } }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                    .disabled(working || clientID.trimmingCharacters(in: .whitespaces).isEmpty || clientSecret.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(Space.lg).frame(width: 540).background(Color.bg)
        .onAppear {
            if let e = existing, let json = ConnectorSecrets.all()[e.id]?.data(using: .utf8),
               let c = try? JSONDecoder().decode(FrameioSignIn.Credentials.self, from: json) {
                clientID = c.client_id; clientSecret = c.client_secret
            }
        }
    }

    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            Text("\(n).").textStyle(.small).foregroundStyle(Color.textMuted).monospacedDigit()
            Text(text).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func connect() async {
        working = true; error = nil
        defer { working = false }
        do {
            let creds = try await FrameioSignIn.signIn(clientID: clientID.trimmingCharacters(in: .whitespaces), clientSecret: clientSecret.trimmingCharacters(in: .whitespaces))
            let json = String(decoding: try JSONEncoder().encode(creds), as: UTF8.self)
            if let e = existing {
                try ConnectorSecrets.save(json, for: e.id)
                if !e.enabled { model.setConnectorEnabled(e, true) }
            } else {
                let item = CatalogConnector.all.first { $0.id == "frameio" }
                guard await model.addConnectorNow(ConnectorDraft(name: "Frame.io", provider: "frameio", catalogId: "frameio", config: [:], approval: "free", kind: "oauth", skills: item?.skills ?? []), secret: json) else {
                    self.error = model.takeError(); return
                }
            }
            added(); dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A labelled field in the app's look: the name above, a calm box that lights up when typing, a hint under it.
private struct FieldBox: View {
    let label: String
    let prompt: String
    var hint: String? = nil
    var secure = false
    @Binding var text: String
    @FocusState private var focused: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted)
            Group {
                // The example in a quieter colour than what's typed.
                if secure { SecureField(text: $text, prompt: Text(prompt).foregroundStyle(Color.textSubtle)) { EmptyView() } }
                else { TextField(text: $text, prompt: Text(prompt).foregroundStyle(Color.textSubtle)) { EmptyView() } }
            }
            .textFieldStyle(.plain).textStyle(.body).focused($focused)
            .padding(.horizontal, Space.sm + 2).frame(height: 36)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(focused ? Color.accent : Color.border.opacity(0.7), lineWidth: focused ? 1.5 : 1))
            if let hint { Text(hint).textStyle(.caption).foregroundStyle(Color.textSubtle) }
        }
    }
}

/// Your own MCP server: a URL (with an optional token in a header) or a command.
struct CustomConnectorSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let added: () -> Void
    @State private var name = ""
    @State private var remote = true
    @State private var url = ""
    @State private var command = ""
    @State private var secretName = ""
    @State private var token = ""
    @State private var ask = true
    @State private var saving = false
    @State private var error: String?

    private var valid: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty &&
        (remote ? URL(string: url).flatMap { $0.scheme?.hasPrefix("http") } == true : !command.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    /// The same window as the rest of Ajustes, with the app's own fields (Alex, 30/10: the system form looked out of place).
    var body: some View {
        ModalSheet(symbol: "puzzlepiece.extension.fill", tint: .accent, title: "Servidor MCP próprio",
                   subtitle: "Um app seu que fala MCP. Ao adicionar, o Bots testa a conexão e mostra as ferramentas.", width: 500) {
            ChoiceCards([.init(true, symbol: "globe", title: "Endereço", detail: "Um servidor na internet, como https://…/mcp"),
                         .init(false, symbol: "terminal", title: "Comando neste Mac", detail: "Um programa que roda aqui, como npx")],
                        selection: remote) { remote = $0 }
                .padding(-Space.md)   // ChoiceCards keeps its own margin; here it lines up with the fields
            FieldBox(label: "Nome", prompt: "ex.: Linear", text: $name)
            if remote {
                FieldBox(label: "Endereço", prompt: "https://…/mcp", text: $url)
                FieldBox(label: "Cabeçalho do token", prompt: "Authorization", hint: "Opcional. Deixe vazio se o servidor não pede token.", text: $secretName)
            } else {
                FieldBox(label: "Comando", prompt: "npx -y pacote-do-servidor", text: $command)
                FieldBox(label: "Variável do token", prompt: "API_KEY", hint: "Opcional. Deixe vazio se o programa não pede token.", text: $secretName)
            }
            if !secretName.trimmingCharacters(in: .whitespaces).isEmpty {
                FieldBox(label: "Token", prompt: "Cole o token aqui", secure: true, text: $token)
            }
            HStack(spacing: Space.sm) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Pedir minha aprovação").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                    Text("Cada uso desse app vira um cartão para você permitir.").textStyle(.small).foregroundStyle(Color.textMuted)
                }
                Spacer()
                Toggle("", isOn: $ask).toggleStyle(.bots).labelsHidden()
            }
            .padding(Space.sm + 4)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
        } footer: {
            ModalButtons(action: "Adicionar", enabled: valid, busy: saving, onCancel: { dismiss() }) { save() }
        }
    }

    private func save() {
        var config: [String: JSONValue] = [:]
        let header = secretName.trimmingCharacters(in: .whitespaces)
        if remote {
            config["transport"] = .string("http"); config["url"] = .string(url.trimmingCharacters(in: .whitespaces))
            if !header.isEmpty {
                config["secret"] = .object(["as": .string("header"), "name": .string(header),
                                            "prefix": .string(header.lowercased() == "authorization" ? "Bearer " : "")])
            }
        } else {
            let parts = command.split(separator: " ").map { JSONValue.string(String($0)) }
            config["transport"] = .string("stdio"); config["command"] = parts.first ?? .string("")
            config["args"] = .array(Array(parts.dropFirst()))
            if !header.isEmpty { config["secret"] = .object(["as": .string("env"), "name": .string(header)]) }
        }
        let draft = ConnectorDraft(name: name.trimmingCharacters(in: .whitespaces), provider: "custom", catalogId: nil, config: config, approval: ask ? "ask" : "free")
        saving = true; error = nil
        Task {
            if await model.addConnectorNow(draft, secret: token) { added(); dismiss() } else { error = model.takeError() }
            saving = false
        }
    }
}
#endif

#if os(macOS)
/// Mensagens: WhatsApp, linked straight to this Mac by botd (whatsapp.ts), and iMessage. Many people
/// don't know they can ask "conecte meu WhatsApp", so the row has a Conectar that asks the main Bot in
/// its chat, which shows the QR card (Alex, 28/10).
struct MessagingSettings: View {
    @Environment(AppModel.self) private var model
    @State private var linked = false
    /// botd writes this when WhatsApp is linked and open, and removes it with the session (nothing secret in it).
    static let session = MacSetup.support.appending(path: "whatsapp/linked")

    /// Rows like the connected apps' (logo, name, one line, the action).
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.sm) {
                AppLogo(domain: "whatsapp.com", symbol: "message", size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text("WhatsApp").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(linked ? "Conectado neste Mac · cada envio tem Desfazer" : "Os Bots leem e mandam mensagens no seu WhatsApp").textStyle(.caption).foregroundStyle(Color.textMuted)
                }
                Spacer(minLength: Space.sm)
                if !linked { Button("Conectar", action: connect).buttonStyle(BotButtonStyle(.secondary, size: .sm)) }
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
            Divider().overlay(Color.border.opacity(0.6)).padding(.leading, 56)
            HStack(spacing: Space.sm) {
                AppLogo(domain: "apple.com", symbol: "message.fill", size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text("iMessage").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text("Pelo app Mensagens deste Mac · cada envio espera o seu Enviar").textStyle(.caption).foregroundStyle(Color.textMuted)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        }
        .onAppear { linked = FileManager.default.fileExists(atPath: Self.session.path) }
    }

    /// The main Bot's chat, with "Conecte meu WhatsApp" sent as you: the Bot answers with the QR card.
    private func connect() {
        guard let bot = model.primaryBot, let chat = model.directConversation(of: bot.id) else {
            model.lastError = "Crie um Bot primeiro e peça a ele: “Conecte meu WhatsApp”."; return
        }
        model.showConnectors = false
        model.openBot(bot.id)
        model.send("Conecte meu WhatsApp", to: chat.id)
    }
}
#endif

#if os(macOS)
/// The vaults the Obsidian app knows (its own obsidian.json): the one open last comes ready in the sheet.
enum ObsidianVaults {
    static func last(file: URL = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/obsidian/obsidian.json")) -> String? {
        struct Config: Decodable { struct Vault: Decodable { let path: String; let ts: Double?; let open: Bool? }; let vaults: [String: Vault] }
        guard let data = try? Data(contentsOf: file), let config = try? JSONDecoder().decode(Config.self, from: data) else { return nil }
        let vaults = config.vaults.values.filter { FileManager.default.fileExists(atPath: $0.path) }
        return (vaults.first { $0.open == true } ?? vaults.max { ($0.ts ?? 0) < ($1.ts ?? 0) })?.path
    }
}
#endif
