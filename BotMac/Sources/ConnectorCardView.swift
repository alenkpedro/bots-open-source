// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// "Conectar <app>" inside the chat (the Bot's onboarding, or when a task needs an app): the app's
/// icon and name, why the Bot wants it, and Conectar. Once connected it says so. On the iPhone
/// the tokens live on the Mac, so the card points there.
struct ConnectorCardView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accentColors) private var accent
    @Environment(\.openURL) private var openURL
    let message: Message
    #if os(iOS)
    @State private var adding: CatalogConnector?
    #endif
    @State private var opened = false

    var body: some View {
        if let link = message.payload["link"]?.string.flatMap(URL.init(string:)) { linkCard(link) } else { catalogCard }
    }

    /// A Composio link (connect_app): "Conectar GitHub" opens Composio's page; after you authorize there,
    /// the Bot (waiting on Composio) goes on by itself, like OpenDots.
    private func linkCard(_ link: URL) -> some View {
        let name = message.payload["name"]?.string ?? "o app"
        let item = CatalogConnector.all.first { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }
        return VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                AppLogo(domain: item?.domain, symbol: item?.symbol ?? "link", size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(opened ? "Autorize na página que abriu" : "Conectar pelo Composio").textStyle(.small).foregroundStyle(Color.textMuted)
                }
                Spacer(minLength: Space.sm)
            }
            Text(message.body).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            Button(opened ? "Abrir de novo" : "Conectar \(name)") { opened = true; openURL(link) }
                .buttonStyle(CardButtonStyle(opened ? .outline : .primary))
            if opened {
                Text("Depois de autorizar, volte aqui: o Bot continua sozinho.").textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
        }
        .padding(Space.md)
        .frame(maxWidth: 380, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
    }

    @ViewBuilder private var catalogCard: some View {
        let id = message.payload[snake: "catalog_id"]?.string ?? ""
        let item = CatalogConnector.all.first { $0.id == id }
        let name = item?.name ?? message.payload["name"]?.string ?? id
        // A routine that lost this app (botd routine-watch): Reconectar until the routine can look again;
        // the app may still be in the list, with a login that expired.
        let routine = message.payload[snake: "routine_id"]?.string.flatMap { model.routines[$0] }
        let reconnect = message.payload["reconnect"]?.bool == true
        let mine = model.connectors.values.filter { ($0.catalogId == id || $0.provider == id) && $0.enabled }
        // A Bot's own Reconectar (its app refused access): done once the app is connected again after the card.
        let done = reconnect ? routine.map { $0.triggerConfig?["problem"] == nil } ?? mine.contains { $0.createdAt > message.createdAt }
            : !mine.isEmpty
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                AppLogo(domain: item?.domain, symbol: item?.symbol ?? "puzzlepiece.extension", size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(done ? "Conectado" : reconnect ? (routine != nil ? "A rotina espera você reconectar" : "O acesso venceu: entre de novo") : "App para conectar").textStyle(.small).foregroundStyle(Color.textMuted)
                }
                Spacer(minLength: Space.sm)
                if done {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(accent.ink).accessibilityLabel("Conectado")
                }
            }
            Text(message.body).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            // Conectar across the card's foot (like the other cards' buttons).
            if !done {
                #if os(macOS)
                Button(reconnect ? "Reconectar" : "Conectar") { model.connectorToAdd = id; model.showConnectors = true }.buttonStyle(CardButtonStyle(.primary))
                #else
                if let item, PhoneConnectorAdd.works(item) {
                    Button(reconnect ? "Reconectar" : "Conectar") { adding = item }.buttonStyle(CardButtonStyle(.primary))
                }
                #endif
            }
            #if os(iOS)
            if !done, item.map(PhoneConnectorAdd.works) != true {
                Label(reconnect ? "Reconecte pelo Bots no Mac (Conectar apps)." : "Conecte pelo Bots no Mac (Conectar apps).", systemImage: "desktopcomputer")
                    .textStyle(.small).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            }
            #endif
        }
        .padding(Space.md)
        .frame(maxWidth: 380, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
        #if os(iOS)
        .sheet(item: $adding) { item in PhoneConnectorAdd(item: item) }
        #endif
    }
}

/// The square behind an app's symbol.
func appIcon(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.text)
        .frame(width: 32, height: 32)
        .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
}

/// "Entrar no Discord": a site wants a sign-in. Continuar opens a short form; what you type goes
/// straight into the page on the Bot's screen over your private channel, and the Bot never sees it.
/// Afterwards the card says it was sent (or dismissed, or that it couldn't fill the page).
struct LoginCard: View {
    @Environment(AppModel.self) private var model
    let message: Message
    #if DEBUG
    /// `-previewLoginCode YES` (screenshots): the code card's sheet opens by itself.
    @State private var filling = UserDefaults.standard.bool(forKey: "previewLoginCode")
    #else
    @State private var filling = false
    #endif

    private var state: String { message.payload["login"]?.string ?? "waiting" }
    private var site: String { message.payload["site"]?.string ?? "o site" }
    /// A verification code (SMS, e-mail, authenticator) instead of the account and password.
    private var isCode: Bool { LoginSheet.asksCode(message) }

    var body: some View {
        if message.payload[snake: "qr_login"] != nil { qrCard }
        else if let app = message.payload["connector"]?.object, let id = app["id"]?.string { appOrSite(id, name: app["name"]?.string ?? id) }
        else { formCard }
    }

    @Environment(\.accentColors) private var accent
    #if os(iOS)
    @State private var addingApp: CatalogConnector?
    #endif

    /// Entrar no site ou conectar o app (Iago, tela 2): the site has an app in Conectar apps, so it comes on
    /// top, marked as the quicker way; the site's own sign-in stays below. Connected, the card is one line.
    @ViewBuilder private func appOrSite(_ id: String, name: String) -> some View {
        let item = CatalogConnector.all.first { $0.id == id }
        switch state {
        case "connected":
            HStack(spacing: Space.xs) {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.success)
                Text("\(name) conectado").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                if let parts = message.payload["parts"]?.string { Text("· " + parts).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                Spacer(minLength: Space.sm)
                Button("Conectar apps") { model.showConnectors = true }.buttonStyle(.plain).textStyle(.small).foregroundStyle(accent.ink)
            }
            .padding(.horizontal, Space.sm).frame(maxWidth: 420, minHeight: 40, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        case "waiting", "connecting":
            VStack(spacing: Space.xs) {
                // The app: one tap, doesn't break when the site changes, every Bot gets it.
                HStack(spacing: Space.sm) {
                    AppLogo(domain: item?.domain, symbol: item?.symbol ?? "puzzlepiece.extension", size: 40)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: Space.xs) {
                            Text("Conectar o \(name)").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                            Text("Mais rápido").scaledFont(size: 11, weight: .semibold).foregroundStyle(accent.ink)
                                .padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(accent.ink.opacity(0.14)))
                        }
                        Text(state == "connecting" ? "Termine a conexão na janela que abriu; o Bot segue sozinho." : "Um toque, e não cai quando o site muda. Vale para todos os Bots.")
                            .textStyle(.caption).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: Space.xs)
                    Button(state == "connecting" ? "Abrir" : "Conectar") { connect(id, item: item) }.buttonStyle(CardButtonStyle(.primary)).fixedSize()
                }
                .padding(Space.sm)
                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.bg))
                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(accent.ink, lineWidth: 1.5))
                // The site's own sign-in, as before.
                if state == "waiting" {
                    HStack(spacing: Space.sm) {
                        Image(systemName: "globe").font(.system(size: 16)).foregroundStyle(Color.textMuted)
                            .frame(width: 40, height: 40).background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Entrar no site").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                            Text("Você digita o login no navegador do Bot. Pode pedir de novo depois.").textStyle(.caption).foregroundStyle(Color.textMuted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: Space.xs)
                        Button("Entrar") { filling = true }.buttonStyle(CardButtonStyle(.outline)).fixedSize()
                    }
                    .padding(Space.sm)
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.bg))
                    .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
                }
            }
            .padding(Space.sm)
            .frame(maxWidth: 440, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
            .sheet(isPresented: $filling) { LoginSheet(message: message, site: site).environment(model) }
            #if os(iOS)
            .sheet(item: $addingApp) { item in PhoneConnectorAdd(item: item) }
            #endif
        default:
            formCard
        }
    }

    /// Conectar: the app's own connection (Conectar apps), and botd waits for it to be there.
    private func connect(_ id: String, item: CatalogConnector?) {
        if state == "waiting" { Task { try? await model.answerLogin(message, values: ["connect": "1"]) } }
        #if os(macOS)
        model.connectorToAdd = id; model.showConnectors = true
        #else
        if let item, PhoneConnectorAdd.works(item) { addingApp = item } else { model.lastError = "Conecte o app pelo Bots no Mac (Conectar apps)." }
        #endif
    }

    /// A QR sign-in (WhatsApp Web…): the QR itself, or the phone number and the pairing code (BotKitUI's QrLoginCard).
    private var qrCard: some View {
        let p = message.payload
        let phoneSteps = p[snake: "phone_steps"]?.string ?? p["steps"]?.string
        #if os(iOS)
        let numberFirst = phoneSteps != nil   // you can't scan the phone you're holding
        #else
        let numberFirst = false
        #endif
        return QrLoginCard(title: message.body, site: site, state: state, stage: p["stage"]?.string ?? "starting",
                           qr: p["qr"]?.string, code: p["code"]?.string, why: p["why"]?.string, numberError: p[snake: "number_error"]?.string,
                           scan: p["scan"]?.string, steps: phoneSteps, phone: phoneSteps != nil, numberFirst: numberFirst,
                           screen: p[snake: "qr_login"]?.string != "whatsapp-direct") { values in
            try await model.answerLogin(message, values: values)
        }
    }

    private var formCard: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            VStack(alignment: .leading, spacing: Space.xs) {
                Text(message.body).textStyle(.callout).foregroundStyle(Color.text)
                Text(detail).textStyle(.small).foregroundStyle(state == "waiting" ? Color.text : Color.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            switch state {
            case "waiting":
                if message.payload["onepassword"] == .bool(true) {
                    // botd takes the login from 1Password on the Mac (Touch ID there): nothing is typed here.
                    HStack(spacing: Space.xs) {
                        Button("Digitar") { filling = true }.buttonStyle(CardButtonStyle(.outline))
                        Button { Task { try? await model.answerLogin(message, values: ["onepassword": "1"]) } } label: {
                            Label("Usar o 1Password", systemImage: "key.viewfinder")
                        }
                        .buttonStyle(CardButtonStyle(.primary))
                    }
                    Text("O Mac pede o Touch ID e o 1Password preenche a página. A senha não passa por aqui.")
                        .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                } else {
                    Button("Continuar") { filling = true }.buttonStyle(CardButtonStyle(.primary))
                }
            case "sent": outcome("Enviado", "checkmark.circle.fill", Color.success)
            case "escalated": outcome("Na tela", "desktopcomputer", Color.textMuted)
            case "dismissed": outcome("Dispensado", "xmark.circle.fill", Color.textMuted)
            case "failed": outcome("Não deu para preencher", "exclamationmark.triangle.fill", Color.warning)
            default: outcome("Expirou", "clock", Color.textMuted)
            }
        }
        .padding(Space.lg)
        .frame(maxWidth: 420, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
        .sheet(isPresented: $filling) { LoginSheet(message: message, site: site).environment(model) }
    }

    private var detail: String {
        switch state {
        case "waiting": isCode ? "Digite o código que o \(site) te mandou (SMS, e-mail ou app autenticador)."
            : message.payload["onepassword"] == .bool(true) ? "Use o login do \(site) que está no seu 1Password, ou digite o e-mail e a senha."
            : "Digite seu e-mail (ou telefone) e senha do \(site) para eu abrir sua conta."
        case "sent": "Preenchido na página. Os valores nunca foram mostrados ao seu Bot."
        case "escalated": "Você vai digitar direto na tela do computador do Bot."
        case "failed": (message.payload["why"]?.string.map { "A página não aceitou: \($0). " } ?? "A página não tinha onde preencher. ") + "Entre direto na tela, no cartão abaixo."
        default: "Nada foi preenchido."
        }
    }

    private func outcome(_ text: String, _ icon: String, _ color: Color) -> some View {
        Label(text, systemImage: icon).textStyle(.small).fontWeight(.semibold).foregroundStyle(color)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(color.opacity(0.16)))
    }
}

/// The form: account and password, a line on where they go, Dispensar and Continuar.
struct LoginSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let message: Message
    let site: String
    @State private var account = ""
    @State private var password = ""
    @State private var code = ""
    /// "Salvar para a próxima" (Meus dados): on unless you turn it off.
    @State private var save = true
    @State private var working = false
    @State private var failure: String?
    @FocusState private var focus: Int?
    #if os(macOS)
    /// A browser on this Mac where you're already signed in to this site (like Cua's Teleport):
    /// one tap carries that site's login into the Bot's browser, no password typed.
    @State private var signedIn: (browser: BrowserLogins.Browser, profile: BrowserLogins.Profile)?
    @State private var confirmCarry = false
    #endif

    private var host: String { message.payload["host"]?.string ?? site }
    private var isCode: Bool { Self.asksCode(message) }
    static func asksCode(_ m: Message) -> Bool {
        if case .array(let fields)? = m.payload["fields"] { return fields.contains { $0.object?["key"]?.string == "code" } }
        return false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            HStack {
                Text(isCode ? "Código do \(site)" : "Entrar no \(site)").textStyle(.title).foregroundStyle(Color.text)
                Spacer()
                // Like the original's: do it on the Bot's screen yourself instead (the card becomes "Na tela").
                // The kit's round buttons: the same 36 pt circles, now with hover and press (review, 09/11).
                IconButton("desktopcomputer", label: "Digitar direto na tela do computador", size: 36) { answer(["on_screen": "1"]) }
                IconButton("xmark", label: "Fechar", size: 36) { dismiss() }
            }
            Text(isCode ? "Digite o código que o \(site) te mandou (SMS, e-mail ou app autenticador)." : "Digite seu e-mail (ou telefone) e senha do \(site) para eu abrir sua conta.")
                .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            if isCode {
                // The code and its note in the middle of what's left, together (Alex, 22/10: a blank under them).
                Spacer(minLength: 0)
                VStack(spacing: Space.md) {
                    codeBoxes
                    Text("\(Image(systemName: "checkmark.shield")) Preenche só a página aberta no navegador em \(host). O código nunca é mostrado ao Bot.")
                        .textStyle(.caption).foregroundStyle(Color.textSubtle).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                    if let failure { Text(failure).textStyle(.small).foregroundStyle(Color.danger).multilineTextAlignment(.center) }
                }
                .frame(maxWidth: .infinity)
            } else {
            field("E-mail ou telefone") {
                TextField("", text: $account).textContentType(.username).focused($focus, equals: 0)
                    #if os(iOS)
                    .keyboardType(.emailAddress).textInputAutocapitalization(.never)
                    #endif
                    .autocorrectionDisabled().submitLabel(.next).onSubmit { focus = 1 }
            }
            field("Senha") {
                SecureField("", text: $password).textContentType(.password).focused($focus, equals: 1).submitLabel(.go).onSubmit(send)
            }
            // Once the page is filled, botd keeps this login in the Mac's Keychain and types it in by itself
            // the next time a Bot needs the site (saved-logins.ts). Codes never are, so the code form has no switch.
            HStack(alignment: .center, spacing: Space.sm) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Salvar para a próxima").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                    Text("Fica em Meus dados, só neste Mac.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
                Spacer(minLength: Space.sm)
                Toggle("Salvar para a próxima", isOn: $save).toggleStyle(.bots).labelsHidden()
            }
            }
            #if os(macOS)
            if !isCode, let signedIn {
                Button { confirmCarry = true } label: { Label("Usar meu login do \(signedIn.browser.name)", systemImage: "arrow.right.circle") }
                    .buttonStyle(CardButtonStyle(.outline)).disabled(working)
            }
            #endif
            if !isCode {
                Label("Preenche só a página aberta no navegador em \(host). A senha nunca é mostrada ao Bot.", systemImage: "checkmark.shield")
                    .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                if let failure { Text(failure).textStyle(.small).foregroundStyle(Color.danger) }
            }
            Spacer(minLength: 0)
            HStack(spacing: Space.md) {
                Button("Dispensar") { answer(nil) }.buttonStyle(CardButtonStyle(.text))
                Button(working ? "Enviando…" : "Continuar", action: send).buttonStyle(CardButtonStyle(.primary))
                    .disabled(!ready || working)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(Space.xl)
        #if os(macOS)
        .frame(width: 440, height: isCode ? 400 : 500)
        #else
        .presentationDetents([.large])
        #endif
        .background(Color.bg)
        #if os(macOS)
        .task { if !isCode { signedIn = await Self.browserSignedIn(to: host) } }
        .alert("Levar seu login do \(BrowserLogins.site(of: host))?", isPresented: $confirmCarry) {
            Button("Levar") { carryLogin() }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("Só o login de \(BrowserLogins.site(of: host)) sai deste Mac, do \(signedIn?.browser.name ?? "navegador") para o navegador do computador dos Bots. O macOS pode pedir a sua senha para liberar.")
        }
        #endif
        .onAppear {
            // Comes filled: the account the Bot knows, else the one you used last on this site (this device).
            if !isCode, account.isEmpty {
                account = message.payload["prefill"]?.object?["id"]?.string ?? UserDefaults.standard.string(forKey: Self.lastAccountKey(host)) ?? ""
            }
            focus = !isCode && !account.isEmpty ? 1 : 0
        }
    }
    /// The code in boxes, like the app's own sign-in (Alex, 22/10): six to start, up to eight as you type;
    /// letters and numbers both (some sites' codes have letters). A hidden field takes the typing and the
    /// code the system offers from Messages or Mail.
    @ViewBuilder private var codeBoxes: some View {
        let chars = Array(code.uppercased().filter { $0.isLetter || $0.isNumber }.prefix(8))
        let count = max(6, chars.count + (chars.count < 8 && chars.count >= 6 ? 1 : 0))
        let boxes = HStack(spacing: 6) {
            ForEach(0..<count, id: \.self) { i in
                CodeSlot(digit: i < chars.count ? String(chars[i]) : nil, current: focus == 0 && i == chars.count, index: i, checking: working)
            }
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        VStack(alignment: .leading, spacing: Space.sm) {
            #if os(macOS)
            // On the Mac the boxes take the keys themselves: a hidden field's editor is drawn by AppKit over everything,
            // whatever its opacity, so a "0" floated between the boxes and the first one stayed empty (Alex, 23/10).
            boxes
                .focusable()
                .focusEffectDisabled()
                .focused($focus, equals: 0)
                .onTapGesture { focus = 0 }
                .onKeyPress(phases: .down) { press in
                    if press.key == .delete || press.key == .deleteForward { if !code.isEmpty { code.removeLast() }; return .handled }
                    if press.key == .return { send(); return .handled }
                    if press.modifiers.contains(.command) {
                        if press.characters == "v" { code = NSPasteboard.general.string(forType: .string) ?? code; return .handled }
                        return .ignored
                    }
                    let typed = press.characters.filter { $0.isLetter || $0.isNumber }
                    guard !typed.isEmpty, code.count < 12 else { return .ignored }
                    code += typed
                    return .handled
                }
                .accessibilityElement()
                .accessibilityLabel("Código")
                .accessibilityValue(code)
            #else
            ZStack {
                TextField("", text: $code, prompt: Text(""))
                    .textContentType(.oneTimeCode)
                    .keyboardType(.asciiCapable).textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .focused($focus, equals: 0)
                    .onSubmit(send)
                    .opacity(0.02).frame(width: 1, height: 1)
                    .accessibilityLabel("Código")
                boxes
                    .onTapGesture { focus = 0 }
                    .accessibilityHidden(true)
            }
            #endif
            HStack {
                Spacer()
                Button("Colar") {
                    #if os(macOS)
                    code = NSPasteboard.general.string(forType: .string) ?? code
                    #else
                    code = UIPasteboard.general.string ?? code
                    #endif
                }
                .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.link)
                Spacer()
            }
        }
        .motion(Motion.spring, value: count)
    }

    #if os(macOS)
    /// The first browser (and profile) on this Mac with cookies for this site.
    static func browserSignedIn(to host: String) async -> (browser: BrowserLogins.Browser, profile: BrowserLogins.Profile)? {
        let want = BrowserLogins.site(of: host)
        return await Task.detached {
            for b in BrowserLogins.browsers where b.installed {
                for p in BrowserLogins.profiles(b).prefix(3) where (try? BrowserLogins.sites(b, p))?.contains(where: { $0.id == want }) == true {
                    return (b, p)
                }
            }
            return nil
        }.value
    }

    private func carryLogin() {
        guard let signedIn else { return }
        working = true; failure = nil
        Task {
            do {
                let cookies = try BrowserLogins.cookies(signedIn.browser, signedIn.profile, sites: [BrowserLogins.site(of: host)])
                guard !cookies.isEmpty else { throw BrowserLogins.Failure.computer("O \(signedIn.browser.name) não tem um login guardado para esse site.") }
                try await BrowserLogins.carry(cookies, computer: model.computer)
                working = false
                answer(["browser_login": "1"])
            } catch {
                working = false
                failure = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }
    #endif

    /// The account (never the password) last sent to a site from this device.
    static func lastAccountKey(_ host: String) -> String { "loginAccount." + host.lowercased() }

    private func field<C: View>(_ label: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(label + " *").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted)
            content().textStyle(.body).padding(.horizontal, Space.md).frame(height: 48)
                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
        }
    }

    private var ready: Bool {
        isCode ? !code.trimmingCharacters(in: .whitespaces).isEmpty : !account.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
    }

    private func send() {
        guard ready else { return }
        if !isCode { UserDefaults.standard.set(account.trimmingCharacters(in: .whitespaces), forKey: Self.lastAccountKey(host)) }
        answer(isCode ? ["code": code.trimmingCharacters(in: .whitespaces)] : ["id": account.trimmingCharacters(in: .whitespaces), "password": password].merging(save ? ["save": "1"] : [:]) { a, _ in a })
    }

    private func answer(_ values: [String: String]?) {
        working = true; failure = nil
        Task {
            do { try await model.answerLogin(message, values: values); password = ""; code = ""; dismiss() }
            catch { failure = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription }
            working = false
        }
    }
}
