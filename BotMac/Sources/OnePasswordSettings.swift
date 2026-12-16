// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Ajustes › 1Password (Mac and iPhone): sign-in cards get "Usar o 1Password", and botd on the Mac takes the
/// site's login from 1Password (Touch ID there) straight into the page (botd onepassword.ts, Alex 22/10).
struct OnePasswordSettings: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var info: OnePasswordInfo?
    @State private var failure: String?
    /// What the Mac last confirmed: a save that fails goes back to it (review 31/10 B3).
    @State private var saved: OnePasswordInfo?
    @State private var saveError: String?
    /// Tried to untick the last Bot allowed to use it.
    @State private var needOne = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let failure {
                Label(failure, systemImage: "exclamationmark.triangle.fill").textStyle(.small).foregroundStyle(Color.warning)
                    .fixedSize(horizontal: false, vertical: true).padding(.horizontal, Space.md).padding(.vertical, Space.sm)
            } else if let info {
                if let saveError {
                    Label("Não deu para salvar, voltou ao que estava. \(saveError)", systemImage: "exclamationmark.triangle.fill")
                        .textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                }
                SettingsRow("Usar o 1Password", detail: "Os Bots entram com os logins de lá, com o seu Touch ID. Ninguém vê a senha", leading: AnyView(SettingsIcon("key.fill", tint: .tileSky))) {
                    Toggle("", isOn: Binding(get: { info.enabled }, set: { v in save { $0.enabled = v } })).toggleStyle(.bots).labelsHidden()
                        .accessibilityLabel("Entrar em sites com o 1Password")
                }
                if info.enabled {
                    Rectangle().fill(Color.border.opacity(0.5)).frame(height: 1).padding(.leading, Space.md)
                    status(info.status)
                    Rectangle().fill(Color.border.opacity(0.5)).frame(height: 1).padding(.leading, Space.md)
                    who(info)
                }
            } else {
                HStack(spacing: Space.sm) { ProgressView().controlSize(.small); Text("Perguntando ao Mac…").textStyle(.small).foregroundStyle(Color.textMuted) }
                    .frame(minHeight: 44).padding(.horizontal, Space.md)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: info?.enabled)
        .task { await load(nil) }
    }

    /// Whether the 1Password CLI is ready on the Mac, and what to do when it isn't.
    @ViewBuilder private func status(_ s: String) -> some View {
        switch s {
        case "ready":
            Label("Pronto no Mac", systemImage: "checkmark.circle.fill").textStyle(.small).foregroundStyle(Color.success)
                .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        default:
            SettingsRow(s == "missing" ? "Falta o 1Password CLI no Mac" : "Ligue a integração no app 1Password",
                        detail: s == "missing" ? "Instale o 1Password CLI (op) no Mac, depois volte aqui."
                                               : "No app 1Password do Mac: Ajustes › Desenvolvedor › “Integrar com o 1Password CLI”.") {
                Button("Como fazer") { if let u = URL(string: "https://developer.1password.com/docs/cli/get-started/") { openURL(u) } }
                    .buttonStyle(.settingsLink)
            }
        }
    }

    private func who(_ i: OnePasswordInfo) -> some View {
        let bots = model.myBots.filter { !$0.hidden }.sorted { $0.name < $1.name }
        return VStack(alignment: .leading, spacing: Space.xs) {
            Text("Quem pode usar").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
            FlowRow(spacing: Space.xs) {
                Button { needOne = false; save { $0.bots = [] } } label: { Chip("Todos", selected: i.bots.isEmpty) }.buttonStyle(.plain)
                ForEach(bots) { b in
                    Button {
                        var set = Set(i.bots)
                        if set.contains(b.id) { set.remove(b.id) } else { set.insert(b.id) }
                        let next = bots.map(\.id).filter(set.contains)
                        // An empty list means every Bot: unticking the last one let all of them use the
                        // logins (review 31/10 B2). "Todos" is the only way to say that.
                        if next.isEmpty { needOne = true; return }
                        needOne = false
                        save { $0.bots = next }
                    } label: { Chip(b.name, selected: i.bots.contains(b.id)) }.buttonStyle(.plain)
                }
            }
            if needOne {
                Text("Deixe ao menos um Bot marcado, ou escolha Todos.").textStyle(.caption).foregroundStyle(Color.warning)
                    .fixedSize(horizontal: false, vertical: true).transition(.opacity)
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
    }

    private func save(_ edit: (inout OnePasswordInfo) -> Void) {
        guard var next = info else { return }
        edit(&next)
        info = next
        Task { await load(next) }
    }

    private func load(_ change: OnePasswordInfo?) async {
        #if DEBUG
        if DemoData.on { info = change ?? OnePasswordInfo(enabled: true, bots: [], status: "not_linked"); saved = info; return }
        #endif
        do { info = try await model.store.manageOnePassword(change); saved = info; failure = nil; saveError = nil }
        catch {
            let why = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            if info == nil { failure = why }
            // A save that failed: back to what the Mac has, with the reason in view.
            else if change != nil { if let saved { info = saved }; saveError = why }
        }
    }
}
