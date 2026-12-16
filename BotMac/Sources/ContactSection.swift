// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Pagamentos e logins › Contatos (Meus dados, Alex 23/10): your details for forms, one row each (Nome, E-mail,
/// Telefone, Endereço, CPF), then "Quais Bots podem usar". The rows go inside a SettingsGroup:
/// `SettingsGroup("Contatos") { ContactSection() }`. Needs AppModel in the environment (the Bots to pick).
/// The details are in the Mac's Keychain (ContactInfo.swift); the iPhone reads and changes them through the Mac.
struct ContactSection: View {
    @Environment(AppModel.self) private var model
    @State private var store = ContactInfo()
    @State private var sheet: ContactSheet?
    @State private var error: String?

    enum Field: String, Identifiable, CaseIterable {
        case name, email, phone, address, cpf
        var id: String { rawValue }
        var title: String {
            switch self {
            case .name: "Nome"
            case .email: "E-mail"
            case .phone: "Telefone"
            case .address: "Endereço"
            case .cpf: "CPF"
            }
        }
    }

    enum ContactSheet: Identifiable {
        case edit(Field), who
        var id: String { switch self { case .edit(let f): f.id; case .who: "who" } }
    }

    /// The SelectMenu's two choices; Escolher opens the list of Bots.
    private enum Who: Hashable { case all, pick }

    var body: some View {
        Group {
            if store.isEmpty {
                SettingsNote(store.failure ?? "Nenhum dado salvo ainda. Os Bots usam estes dados para preencher formulários por você.", symbol: "person.text.rectangle")
            }
            ForEach(Field.allCases) { f in
                let value = shown(f)
                SettingsRow(f.title, detail: value ?? (f == .cpf ? "Opcional. Só vai quando o formulário pede." : "Não salvo")) {
                    Button(value == nil ? "Adicionar" : "Editar") { sheet = .edit(f) }.buttonStyle(.settingsLink)
                        .accessibilityLabel("\(value == nil ? "Adicionar" : "Editar") \(f.title.lowercased())")
                }
            }
            SettingsRow("Quais Bots podem usar", detail: whoDetail) {
                HStack(spacing: Space.sm) {
                    if case .only = store.contact.allowed {
                        Button("Mudar") { sheet = .who }.buttonStyle(.settingsLink)
                    }
                    SelectMenu(whoTitle, selection: whoBinding) {
                        Text("Todos os Bots").tag(Who.all)
                        Text("Escolher…").tag(Who.pick)
                    }
                }
            }
            if let error { SettingsNote(error, symbol: "exclamationmark.triangle") }
        }
        .task {
            if !ContactInfo.available { store.remote = { [model] change in try await model.store.manageContact(change) } }
            await store.reload()
        }
        .sheet(item: $sheet) { s in
            switch s {
            case .edit(let f): ContactFieldSheet(store: store, field: f) { sheet = nil }
            case .who: ContactWhoSheet(store: store) { sheet = nil }.environment(model)
            }
        }
    }

    /// The row's value, or nil when it's not saved. The CPF never whole on screen: only its end.
    private func shown(_ f: Field) -> String? {
        let c = store.contact
        let v: String = switch f {
        case .name: c.name
        case .email: c.email
        case .phone: c.phone
        case .address: c.address.oneLine
        case .cpf: !c.cpf.isEmpty ? "Termina em \(String(c.cpf.filter(\.isNumber).suffix(2)))" : store.cpfEnd.isEmpty ? "" : "Termina em \(store.cpfEnd)"
        }
        return v.isEmpty ? nil : v
    }

    private var whoTitle: String {
        guard case .only(let ids) = store.contact.allowed else { return "Todos os Bots" }
        return ids.count == 1 ? "1 Bot" : "\(ids.count) Bots"
    }

    private var whoDetail: String {
        guard case .only(let ids) = store.contact.allowed else { return "Todos os seus Bots usam sem perguntar." }
        let names = model.myBots.filter { ids.contains($0.id) }.map(\.name).sorted()
        return names.isEmpty ? "Nenhum Bot usa." : "Só \(names.joined(separator: ", "))."
    }

    private var whoBinding: Binding<Who> {
        Binding(get: { if case .only = store.contact.allowed { .pick } else { .all } }) { new in
            switch new {
            case .pick: sheet = .who
            case .all:
                guard case .only = store.contact.allowed else { return }
                Task {
                    do { try await store.setAllowed(.all); error = nil } catch { self.error = error.localizedDescription }
                }
            }
        }
    }
}

/// Editar um dado de contato: um campo, ou os do endereço. Apagar o texto e salvar tira o dado.
private struct ContactFieldSheet: View {
    let store: ContactInfo
    let field: ContactSection.Field
    let close: () -> Void
    @State private var draft = ContactInfo.Contact()
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        ModalSheet(symbol: symbol, title: title, subtitle: "Fica no Keychain do Mac. Os Bots usam para preencher formulários por você.") {
            switch field {
            case .name: text("Nome completo", "Como aparece nos seus documentos", $draft.name)
            case .email: text("E-mail", "voce@exemplo.com", $draft.email)
            case .phone: text("Telefone", "(11) 99999-0000", $draft.phone)
            case .cpf:
                text("CPF", "000.000.000-00", $draft.cpf)
                Label("Opcional. Só vai para o Bot quando o formulário pede o CPF.", systemImage: "lock")
                    .textStyle(.small).foregroundStyle(Color.textSubtle)
            case .address:
                HStack(alignment: .top, spacing: Space.sm) {
                    text("Rua", "Rua das Flores", $draft.address.street)
                    text("Número", "123", $draft.address.number, focus: false).frame(width: 90)
                }
                HStack(alignment: .top, spacing: Space.sm) {
                    text("Complemento", "Apto 4", $draft.address.complement, focus: false)
                    text("Bairro", "Centro", $draft.address.district, focus: false)
                }
                HStack(alignment: .top, spacing: Space.sm) {
                    text("Cidade", "São Paulo", $draft.address.city, focus: false)
                    text("Estado", "SP", $draft.address.state, focus: false).frame(width: 70)
                    text("CEP", "01000-000", $draft.address.zip, focus: false).frame(width: 110)
                }
            }
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
        } footer: {
            ModalButtons(action: "Salvar", busy: busy, onCancel: close) {
                busy = true
                Task {
                    do { try await store.save(draft); close() }
                    catch { self.error = error.localizedDescription; busy = false }
                }
            }
        }
        .onAppear { draft = store.contact; focused = true }
    }

    private var title: String {
        switch field {
        case .name: "Seu nome"
        case .email: "Seu e-mail"
        case .phone: "Seu telefone"
        case .address: "Seu endereço"
        case .cpf: "Seu CPF"
        }
    }

    private var symbol: String {
        switch field {
        case .name: "person.fill"
        case .email: "envelope.fill"
        case .phone: "phone.fill"
        case .address: "house.fill"
        case .cpf: "person.text.rectangle.fill"
        }
    }

    /// A field with its name above it; the first one of the window gets the cursor. The app's compact field
    /// for rows of short inputs (the address is several in a row), not the system's rounded box (10/11).
    @ViewBuilder private func text(_ label: String, _ prompt: String, _ value: Binding<String>, focus: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            ModalLabel(label)
            if focus {
                TextField(prompt, text: value).modifier(QuietField()).focused($focused)
            } else {
                TextField(prompt, text: value).modifier(QuietField())
            }
        }
    }
}

/// Quais Bots podem usar seus dados de contato: só os marcados (Todos os Bots fica no menu da linha).
private struct ContactWhoSheet: View {
    @Environment(AppModel.self) private var model
    let store: ContactInfo
    let close: () -> Void
    @State private var picked: Set<String> = []
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        ModalSheet(symbol: "person.2.fill", title: "Quais Bots podem usar seus dados", subtitle: "Só esses Bots preenchem formulários com eles.") {
            ModalList {
                ForEach(model.myBots, id: \.id) { b in
                    Toggle(isOn: Binding(get: { picked.contains(b.id) }, set: { if $0 { picked.insert(b.id) } else { picked.remove(b.id) } })) {
                        HStack(spacing: Space.xs) { BotAvatar(name: b.name, seed: b.avatarSeed, size: 20, photo: b.avatarUrl); Text(b.name).textStyle(.body) }
                    }
                    #if os(macOS)
                    .toggleStyle(.checkbox)
                    #endif
                }
            }
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
        } footer: {
            ModalButtons(action: "Salvar", enabled: !picked.isEmpty, busy: busy, onCancel: close) {
                busy = true
                Task {
                    do { try await store.setAllowed(.only(picked.sorted())); close() }
                    catch { self.error = error.localizedDescription; busy = false }
                }
            }
        }
        .onAppear {
            if case .only(let ids) = store.contact.allowed { picked = Set(ids) }
        }
    }
}
