// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Bots prontos (BotRoles.swift): the roles, one row each; tapping one shows its routine, what it
/// asks first and its apps, with Criar. The Bot greets you, offers the routine and waits for your yes.
struct PhoneReadyBots: View {
    let open: (String) -> Void

    var body: some View {
        List {
            Section {
                ForEach(BotRole.all) { r in
                    NavigationLink { PhoneReadyBot(role: r, open: open) } label: {
                        HStack(spacing: Space.md) {
                            BotAvatar(name: r.name, seed: r.seed, size: 40, photo: nil)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(r.label) · \(r.name)").foregroundStyle(Color.text)
                                Text(r.blurb).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                            }
                        }
                        .padding(.vertical, 2)
                    }
                }
            } footer: {
                Text("Cada um já vem com o trabalho escrito. Ele se apresenta, oferece uma rotina e só cria depois do seu sim.")
            }
        }
        .settingsPage()   // the grouped list of the settings pages (review, 31/10)
        .navigationTitle("Bots prontos").navigationBarTitleDisplayMode(.inline)
    }
}

private struct PhoneReadyBot: View {
    @Environment(AppModel.self) private var model
    let role: BotRole
    let open: (String) -> Void
    @State private var working = false
    @State private var problem: String?

    var body: some View {
        List {
            Section {
                VStack(spacing: Space.sm) {
                    BotAvatar(name: role.name, seed: role.seed, size: 72, photo: nil)
                    Text(role.name).textStyle(.display).fontWeight(.bold).foregroundStyle(Color.text)
                    Text(role.label).textStyle(.small).foregroundStyle(Color.textMuted)
                    Text(role.blurb).textStyle(.body).foregroundStyle(Color.text).multilineTextAlignment(.center).padding(.top, Space.xs)
                }
                .frame(maxWidth: .infinity).padding(.vertical, Space.sm)
            }
            .listRowBackground(Color.clear)
            Section("Rotina") { Text("\(role.when.prefix(1).uppercased() + role.when.dropFirst()): \(role.routine) Ele pergunta antes de criar.") }
            Section("Pede sua aprovação antes de") { Text(role.asks) }
            Section("Apps que ajudam") { Text(role.apps.map(ReadyBotsText.appName).joined(separator: ", ") + ". Ele pede para conectar quando precisar.") }
            Section {
                Button { hire() } label: {
                    Text(working ? "Criando…" : "Criar \(role.name)").frame(maxWidth: .infinity)
                }
                .disabled(working)
            }
        }
        .settingsPage()
        .navigationTitle(role.label).navigationBarTitleDisplayMode(.inline)
        .alert("Não deu certo", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(problem ?? "") }
    }

    private func hire() {
        working = true
        Task {
            do { if let ids = try await model.hire(role, brain: model.defaultBrain) { open(ids.chat) } }
            catch { problem = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription }
            working = false
        }
    }
}
