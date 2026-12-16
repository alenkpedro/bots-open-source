// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// Ajustes › Pagamentos e logins on the iPhone, redone in the grammar of the other pages (design/settings,
// rounds r5 and r6; Alex, 25/10: "esse layout tá muito feio, deve seguir o estilo das anteriores"): a
// native grouped list, one left edge, values on the right with a chevron, no Mac cards or chips. What's
// kept lives on the Mac (botd payments.ts, saved-logins.ts, contact-info.ts); this page asks it.

/// A login kept on the Mac, as the phone sees it: never a password.
struct PhoneLogin: Decodable, Identifiable, Hashable {
    var site: String
    let host: String
    let user: String
    let usedAt: String?
    let usedBy: String?
    let allowed: SavedLogins.Allowed
    var id: String { host }
    enum CodingKeys: String, CodingKey { case site, host, user, usedAt = "used_at", usedBy = "used_by", allowed }
}

struct PaymentsLoginsPage: View {
    @Environment(AppModel.self) private var model
    @State private var pay: PaymentInfo?
    @State private var onePassword: OnePasswordInfo?
    @State private var logins: [PhoneLogin]?
    @State private var contact = ContactInfo()
    @State private var editing: ContactSection.Field?
    /// Why the Mac gave no payments (it stayed on "Perguntando ao Mac…" for good; review, 09/11), and no logins.
    @State private var failure: String?
    @State private var loginsFailure: String?
    /// A change that didn't reach the Mac: the value went back, and this says why (it went back in silence; review, 31/10 B3).
    @State private var payNote: String?
    @State private var loginsNote: String?
    @State private var contactNote: String?
    /// What the Mac last confirmed: a save that fails goes back to it, not to a value that was never saved.
    @State private var savedPay: PaymentInfo?

    var body: some View {
        List {
            paymentsSection
            loginsSection
            dataSection
            Section {
                EmptyView()
            } header: {
                HStack(spacing: 6) {
                    Text("Cartões")
                    Text("Em breve").textStyle(.caption).foregroundStyle(Color.textMuted)
                        .padding(.horizontal, 7).padding(.vertical, 1).background(Color.surface2, in: RoundedRectangle(cornerRadius: Radius.sm))
                }
            } footer: {
                Text("Os Bots vão poder usar seus cartões, sempre pedindo seu ok antes de pagar.")
            }
        }
        .settingsPage()
        .barTitle("Pagamentos e logins")
        .task { await load() }
        .refreshable { await load() }
        .sheet(item: $editing) { f in PhoneContactSheet(store: contact, field: f) { editing = nil } }
    }

    // MARK: Pagamentos

    @ViewBuilder private var paymentsSection: some View {
        Section {
            if let pay {
                Toggle(isOn: Binding(get: { pay.enabled }, set: { v in savePay { $0.enabled = v } })) {
                    titled("Bots podem pagar sozinhos", "Só o que você pediu")
                }
                if pay.enabled {
                    NavigationLink { MoneyPage(title: "Por compra", footer: "O máximo de cada pagamento. Acima disso, o Bot pede seu ok no cartão.", value: pay.perPurchase) { v in savePay { $0.perPurchase = v } } } label: {
                        valued("Por compra", Self.reais(pay.perPurchase))
                    }
                    NavigationLink { MoneyPage(title: "Por mês", footer: "Quando o mês chega nisso, os Bots param de pagar sozinhos até o mês seguinte.", value: pay.perMonth) { v in savePay { $0.perMonth = v } } } label: {
                        HStack {
                            titled("Por mês", "\(Self.reais(pay.month)) usados em \(Self.monthName)")
                            Spacer(minLength: Space.sm)
                            Text(Self.reais(pay.perMonth)).foregroundStyle(Color.textMuted)
                        }
                    }
                    NavigationLink {
                        PhoneBotPicker(title: "Bots que podem pagar", header: "Podem pagar", footer: "Os outros Bots pedem seu ok no cartão.",
                                       allowed: pay.bots.isEmpty ? .all : .only(pay.bots)) { a in savePay { $0.bots = { if case .only(let ids) = a { ids } else { [] } }() } }
                    } label: { valued("Bots que podem pagar", names(pay.bots.isEmpty ? .all : .only(pay.bots))) }
                    // The last one says more than a count (critic, round 2): "Ontem, R$ 32,90".
                    NavigationLink { PaymentsHistoryPage(paid: pay.recent) } label: { valued("Últimos pagamentos", lastPaid(pay.recent.first)) }
                }
            } else if let failure {
                ErrorState("Não deu para carregar os pagamentos", line: failure) { retry() }
            } else {
                loadingRow
            }
        } header: { Text("Pagamentos") } footer: {
            if let payNote { Text("Não foi salvo: \(payNote)").foregroundStyle(Color.danger) }
        }
    }

    // MARK: Logins

    @ViewBuilder private var loginsSection: some View {
        Section {
            ForEach(logins ?? []) { l in
                NavigationLink { PhoneLoginPage(login: l) { logins = $0 } } label: { titled(l.site, usedLine(l)) }
            }
            if let onePassword {
                Toggle(isOn: Binding(get: { onePassword.enabled }, set: { v in saveOnePassword(v) })) {
                    titled("Usar o 1Password", onePassword.status == "ready" ? "Com o Touch ID do Mac" : "Falta ligar a integração no Mac")
                }
            }
            if logins?.isEmpty == true && onePassword == nil { Text("Nenhum login salvo ainda.").foregroundStyle(Color.textMuted) }
            // No answer isn't "nenhum login": said as what it is. One Tentar de novo on the page (the one above, when both failed).
            if logins == nil, let loginsFailure {
                if failure == nil || pay != nil { ErrorState("Não deu para carregar os logins", line: loginsFailure) { retry() } }
                else { Text("Não deu para carregar os logins.").foregroundStyle(Color.textMuted) }
            }
        } header: { Text("Logins") } footer: {
            if let loginsNote { Text("Não foi salvo: \(loginsNote)").foregroundStyle(Color.danger) }
            else {
                Text(logins?.isEmpty == false ? "As senhas ficam no Mac. Os Bots usam sem ver."
                     : "Quando um Bot pedir para você entrar num site, dá para salvar o login ali mesmo. Fica no Mac.")
            }
        }
    }

    // MARK: Seus dados

    @ViewBuilder private var dataSection: some View {
        Section {
            ForEach(ContactSection.Field.allCases) { f in
                Button { editing = f } label: {
                    HStack {
                        Text(f.title).foregroundStyle(Color.text)
                        Spacer(minLength: Space.sm)
                        Text(shown(f) ?? "Adicionar").foregroundStyle(shown(f) == nil ? Color.link : Color.textMuted).lineLimit(1)
                        Chevron()
                    }
                }
            }
            NavigationLink {
                PhoneBotPicker(title: "Bots que podem usar", header: "Podem usar seus dados", footer: "Os outros Bots pedem os dados a você, quando precisarem.",
                               allowed: contact.contact.allowed) { a in
                    Task { do { try await contact.setAllowed(a); contactNote = nil } catch { contactNote = AppModel.plainError(error) } }
                }
            } label: { valued("Bots que podem usar", names(contact.contact.allowed)) }
        } header: { Text("Seus dados para formulários") } footer: {
            if let contactNote { Text("Não foi salvo: \(contactNote)").foregroundStyle(Color.danger) }
            else { Text(contact.failure ?? "O CPF só vai quando o site pede.") }
        }
    }

    // MARK: Pieces

    private var loadingRow: some View { HStack { ProgressView(); Text("Perguntando ao Mac…").foregroundStyle(Color.textMuted) } }

    private func titled(_ title: String, _ detail: String?) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).foregroundStyle(Color.text)
            if let detail { Text(detail).textStyle(.small).foregroundStyle(Color.textMuted) }
        }
    }

    private func valued(_ title: String, _ value: String) -> some View {
        HStack {
            Text(title).foregroundStyle(Color.text)
            Spacer(minLength: Space.sm)
            Text(value).foregroundStyle(Color.textMuted).lineLimit(1)
        }
    }

    private func names(_ a: SavedLogins.Allowed) -> String {
        guard case .only(let ids) = a else { return "Todos" }
        let n = model.myBots.filter { ids.contains($0.id) }.map(\.name)
        return n.count == 1 ? n[0] : n.isEmpty ? "Nenhum" : "\(n.count) Bots"
    }

    private func shown(_ f: ContactSection.Field) -> String? {
        let c = contact.contact
        let v: String = switch f {
        case .name: c.name
        case .email: c.email
        case .phone: c.phone
        case .address: c.address.street.isEmpty ? c.address.oneLine : [c.address.street, c.address.number].filter { !$0.isEmpty }.joined(separator: ", ")
        case .cpf: contact.cpfEnd.isEmpty ? "" : "Termina em \(contact.cpfEnd)"
        }
        return v.isEmpty ? nil : v
    }

    private func lastPaid(_ p: PaymentInfo.Paid?) -> String {
        guard let p else { return "Nenhum" }
        guard let at = p.at else { return Self.reais(p.amount) }
        let day = Calendar.current.isDateInToday(at) ? "Hoje" : Calendar.current.isDateInYesterday(at) ? "Ontem" : at.formatted(.dateTime.day(.twoDigits).month(.twoDigits))
        return "\(day), \(Self.reais(p.amount))"
    }

    private func usedLine(_ l: PhoneLogin) -> String {
        guard let at = l.usedAt.flatMap(Self.date) else { return l.user }
        let day = Calendar.current.isDateInToday(at) ? "hoje" : Calendar.current.isDateInYesterday(at) ? "ontem" : "em \(at.formatted(.dateTime.day(.twoDigits).month(.twoDigits)))"
        return "\(l.user) · usado \(day)"
    }

    static func reais(_ v: Double) -> String { v.formatted(.currency(code: "BRL").locale(Locale(identifier: "pt_BR"))).replacingOccurrences(of: ",00", with: "") }
    static var monthName: String { Date.now.formatted(.dateTime.month(.wide).locale(Locale(identifier: "pt_BR"))) }
    static func date(_ s: String) -> Date? {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
    }

    // MARK: Loading and saving

    private func load() async {
        #if DEBUG
        // The made-up account has no Mac to ask: the same sample the Mac's page shows (screenshots).
        if DemoData.on {
            let d = { (days: Double) in Date.now.addingTimeInterval(-86_400 * days) }
            pay = PaymentInfo(enabled: true, perPurchase: 60, perMonth: 200, bots: ["pixel"], month: 87.4, recent: [
                .init(at: d(1), amount: 32.9, what: "almoço da equipe", site: "iFood", bot: "Pixel"),
                .init(at: d(3), amount: 54.5, what: "domínio lawbymike.com.br", site: "Registro.br", bot: "Pixel")])
            onePassword = OnePasswordInfo(enabled: true, bots: [], status: "ready")
            let iso = { (days: Double) in ISO8601DateFormatter().string(from: d(days)) }
            logins = [PhoneLogin(site: "Mercado Livre", host: "mercadolivre.com.br", user: "voce@exemplo.com", usedAt: iso(1), usedBy: "Pixel", allowed: .all),
                      PhoneLogin(site: "Registro.br", host: "registro.br", user: "voce", usedAt: iso(3), usedBy: "Pixel", allowed: .all)]
            return
        }
        #endif
        contact.remote = { [model] change in try await model.store.manageContact(change) }
        async let p = Self.result { try await model.store.managePayments(nil) }
        async let o = try? model.store.manageOnePassword(nil)
        async let l = Self.result { try await model.store.manageLogins("logins_list", host: nil, allowed: nil, password: nil) }
        // A Mac that doesn't answer is said as such, with Tentar de novo, not "Perguntando…" for good or "Nenhum login".
        switch await p {
        case .success(let v): pay = v; savedPay = v; failure = nil
        case .failure(let e): if pay == nil { failure = AppModel.plainError(e) }
        }
        onePassword = await o ?? onePassword
        switch await l {
        case .success(let data): logins = (try? JSONDecoder().decode([PhoneLogin].self, from: data)) ?? []; loginsFailure = nil
        case .failure(let e): if logins == nil { loginsFailure = AppModel.plainError(e) }
        }
        await contact.reload()
    }

    private static func result<T>(_ work: () async throws -> T) async -> Result<T, Error> {
        do { return .success(try await work()) } catch { return .failure(error) }
    }

    private func retry() {
        failure = nil; loginsFailure = nil
        Task { await load() }
    }

    private func savePay(_ change: (inout PaymentInfo) -> Void) {
        guard var next = pay else { return }
        change(&next)
        let before = savedPay ?? pay
        pay = next
        Task {
            do { pay = try await model.store.managePayments(next); savedPay = pay; payNote = nil }
            catch { pay = before; payNote = AppModel.plainError(error) }
        }
    }

    private func saveOnePassword(_ on: Bool) {
        guard var next = onePassword else { return }
        next.enabled = on
        let before = onePassword
        onePassword = next
        Task {
            do { onePassword = try await model.store.manageOnePassword(next); loginsNote = nil }
            catch { onePassword = before; loginsNote = AppModel.plainError(error) }
        }
    }
}

extension ContactSection.Field: Hashable {}

/// A value in reais, typed on its own page (Por compra, Por mês).
private struct MoneyPage: View {
    let title: String
    let footer: String
    @State var value: Double
    let save: (Double) -> Void
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool

    var body: some View {
        List {
            Section {
                HStack {
                    Text("R$").foregroundStyle(Color.textMuted)
                    TextField("0", value: $value, format: .number.precision(.fractionLength(0...2)))
                        .keyboardType(.decimalPad).focused($focused).font(.system(size: 28, weight: .semibold))
                }
            } footer: { Text(footer) }
        }
        .settingsPage()
        .barTitle(title)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Salvar") { save(max(0, value)); dismiss() } } }
        .onAppear { focused = true }
    }
}

/// Who may use something: everyone, or only the Bots checked.
struct PhoneBotPicker: View {
    @Environment(AppModel.self) private var model
    let title: String
    let header: String
    let footer: String
    @State var allowed: SavedLogins.Allowed
    let save: (SavedLogins.Allowed) -> Void
    /// Tried to untick the last Bot: an empty list means every Bot, so it stays ticked (as on the Mac, review 31/10 B2).
    @State private var needOne = false

    private var picked: Set<String> { if case .only(let ids) = allowed { Set(ids) } else { [] } }

    var body: some View {
        List {
            Section {
                choice("Todos os Bots", on: allowed == .all) { needOne = false; allowed = .all; save(.all) }
                choice("Só alguns", on: allowed != .all) { if allowed == .all { allowed = .only([]) } }
            }
            if allowed != .all {
                Section {
                    ForEach(model.myBots.filter { !$0.hidden }) { b in
                        Button {
                            var ids = picked
                            if ids.contains(b.id) { ids.remove(b.id) } else { ids.insert(b.id) }
                            if ids.isEmpty && picked.contains(b.id) { needOne = true; return }
                            needOne = false
                            allowed = .only(ids.sorted())
                            save(allowed)
                        } label: {
                            HStack(spacing: Space.md) {
                                BotAvatar(name: b.name, seed: b.avatarSeed, size: 30, photo: b.avatarUrl)
                                Text(b.name).foregroundStyle(Color.text)
                                Spacer()
                                if picked.contains(b.id) { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.accent) }
                            }
                        }
                        .accessibilityAddTraits(picked.contains(b.id) ? .isSelected : [])
                    }
                } header: { Text(header) } footer: {
                    if needOne { Text("Deixe ao menos um Bot marcado, ou escolha Todos.").foregroundStyle(Color.warning) }
                    else { Text(footer) }
                }
            }
        }
        .settingsPage()
        .barTitle(title)
    }

    private func choice(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title).foregroundStyle(Color.text)
                Spacer()
                if on { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.accent) }
            }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// One login kept on the Mac: who may use it, a new password, or Apagar.
private struct PhoneLoginPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let login: PhoneLogin
    let changed: ([PhoneLogin]) -> Void
    @State private var password = ""
    @State private var confirmDelete = false
    @State private var note: String?

    var body: some View {
        List {
            Section {
                LabeledContent("Usuário", value: login.user)
                LabeledContent("Site", value: login.host)
            }
            Section {
                NavigationLink {
                    PhoneBotPicker(title: "Bots que podem usar", header: "Podem entrar com ele", footer: "Os outros Bots pedem para você entrar.",
                                   allowed: login.allowed) { a in run("logins_allow", allowed: a) }
                } label: { Text("Bots que podem usar") }
            }
            Section {
                SecureField("Senha nova", text: $password)
                Button("Trocar a senha") { run("logins_password", password: password); password = "" }.disabled(password.isEmpty)
            } footer: { Text(note ?? "Vai lacrada para o Keychain do Mac. Os Bots usam sem ver.") }
            Section {
                Button("Apagar login", role: .destructive) { confirmDelete = true }
            }
        }
        .settingsPage()
        .barTitle(login.site)
        .confirmationDialog("Apagar o login do \(login.site)?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Apagar", role: .destructive) { run("logins_delete") { dismiss() } }
        } message: { Text("Sai do Mac na hora. Na próxima vez, o Bot pede para você entrar.") }
    }

    private func run(_ event: String, allowed: SavedLogins.Allowed? = nil, password: String? = nil, then: (() -> Void)? = nil) {
        Task {
            do {
                let data = try await model.store.manageLogins(event, host: login.host, allowed: allowed, password: password)
                changed((try? JSONDecoder().decode([PhoneLogin].self, from: data)) ?? [])
                note = event == "logins_password" ? "Senha trocada." : nil
                then?()
            } catch { note = AppModel.plainError(error) }
        }
    }
}

/// Últimos pagamentos: what the Bots paid, newest first.
private struct PaymentsHistoryPage: View {
    @Environment(AppModel.self) private var model
    let paid: [PaymentInfo.Paid]
    var body: some View {
        List {
            Section {
                if paid.isEmpty { Text("Nenhum pagamento ainda.").foregroundStyle(Color.textMuted) }
                ForEach(Array(paid.enumerated()), id: \.offset) { _, p in
                    HStack(spacing: Space.md) {
                        if let b = model.myBots.first(where: { $0.name == p.bot }) {
                            BotAvatar(name: b.name, seed: b.avatarSeed, size: 30, photo: b.avatarUrl)
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(p.site.isEmpty ? p.what : p.site).foregroundStyle(Color.text)
                            Text([p.bot, p.what, p.at.map { $0.formatted(.dateTime.day(.twoDigits).month(.twoDigits)) }].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · "))
                                .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                        }
                        Spacer()
                        Text(PaymentsLoginsPage.reais(p.amount)).fontWeight(.semibold).foregroundStyle(Color.text)
                    }
                }
            }
        }
        .settingsPage()
        .barTitle("Últimos pagamentos")
    }
}

/// Editing one of your details, as a sheet: glass buttons, the fields in a grouped list (the address
/// starts with the CEP).
private struct PhoneContactSheet: View {
    let store: ContactInfo
    let field: ContactSection.Field
    let close: () -> Void
    @State private var draft = ContactInfo.Contact()
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                switch field {
                case .name: Section { row("Nome", "Como nos documentos", $draft.name) }
                case .email: Section { row("E-mail", "voce@exemplo.com", $draft.email).keyboardType(.emailAddress).textInputAutocapitalization(.never) }
                case .phone: Section { row("Telefone", "(11) 99999-0000", $draft.phone).keyboardType(.phonePad) }
                case .cpf: Section { row("CPF", "000.000.000-00", $draft.cpf).keyboardType(.numberPad) } footer: { Text("O CPF só vai quando o site pede.") }
                case .address:
                    Section {
                        row("CEP", "00000-000", $draft.address.zip).keyboardType(.numberPad)
                        row("Rua", "Rua das Flores", $draft.address.street)
                        row("Número", "123", $draft.address.number).keyboardType(.numbersAndPunctuation)
                        row("Complemento", "Apto 4", $draft.address.complement)
                        row("Bairro", "Centro", $draft.address.district)
                    }
                    Section {
                        row("Cidade", "São Paulo", $draft.address.city)
                        row("Estado", "SP", $draft.address.state).textInputAutocapitalization(.characters)
                    } footer: { Text("Fica no Mac. Os Bots usam quando um formulário pede o endereço.") }
                }
                if let error { Section { Text(error).foregroundStyle(Color.danger) } }
            }
            .settingsPage()
            .navigationTitle(field.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(action: close) { Image(systemName: "xmark") }.accessibilityLabel("Cancelar") }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        busy = true
                        Task {
                            do { try await store.save(draft); close() } catch { self.error = error.localizedDescription; busy = false }
                        }
                    } label: { Image(systemName: "checkmark") }
                    // The fill made for white on top (the primary button's), not the root's link blue: in the dark theme that one is light.
                    .buttonStyle(.borderedProminent).tint(Color.bubbleUser).disabled(busy).accessibilityLabel("Salvar")
                }
            }
        }
        .onAppear { draft = store.contact; draft.cpf = "" }
    }

    private func row(_ label: String, _ prompt: String, _ value: Binding<String>) -> some View {
        HStack {
            Text(label).foregroundStyle(Color.text).frame(width: 118, alignment: .leading)
            TextField(prompt, text: value)
        }
    }
}
