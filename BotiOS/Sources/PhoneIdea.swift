// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Ajustes › Ajuda › "Sugerir uma ideia" and "Enviar feedback": an idea goes to roadmap_ideas, feedback to
/// the feedback table (with the app and iOS versions), and both show up in the admin panel.
struct SuggestIdeaPage: View {
    enum Kind { case idea, feedback }
    var kind: Kind = .idea
    @Environment(AppModel.self) private var model
    @State private var text = ""
    @State private var sending = false
    @State private var attachLog = true
    @State private var sent = false
    @State private var error: String?
    @FocusState private var focused: Bool

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var minimum: Int { kind == .idea ? 10 : 3 }

    var body: some View {
        List {
            if sent {
                Section {
                    Label("Recebido. Obrigado!", systemImage: "checkmark.circle.fill").foregroundStyle(Color.success)
                } footer: { Text(kind == .idea ? "Toda ideia é lida antes de decidir o que entra no roadmap." : "Se precisar de mais detalhes, a gente responde no seu e-mail.") }
                Section { Button(kind == .idea ? "Mandar outra ideia" : "Mandar outro") { text = ""; sent = false; focused = true } }
            } else {
                Section {
                    TextField(kind == .idea ? "Ex.: um Bot que acompanha o preço de uma passagem e me avisa quando baixar" : "Conte o que aconteceu ou o que podia ser melhor", text: $text, axis: .vertical)
                        .lineLimit(5...10)
                        .focused($focused)
                } header: { Text(kind == .idea ? "O que os Bots deviam fazer?" : "Seu feedback") } footer: {
                    Text(error ?? (kind == .idea ? "Conte do seu jeito. A ideia vai para a lista que a gente lê antes de decidir o que entra no roadmap." : "A versão do app e do iOS vão junto."))
                        .foregroundStyle(error == nil ? Color.textMuted : Color.danger)
                }
                if kind == .feedback {
                    Section {
                        Toggle("Anexar o registro do app", isOn: $attachLog)
                    } footer: { Text("Os últimos erros que o app anotou (conexão, ligações, avisos), sem senhas, chaves nem tokens.") }
                }
                Section {
                    Button { send() } label: {
                        HStack { Spacer(); Text(sending ? "Enviando…" : (kind == .idea ? "Enviar ideia" : "Enviar feedback")).fontWeight(.semibold); Spacer() }
                    }
                    .disabled(sending || trimmed.count < minimum)
                }
            }
        }
        .settingsPage()
        .navigationTitle(kind == .idea ? "Sugerir uma ideia" : "Enviar feedback")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { focused = true }
    }

    private func send() {
        guard let account = model.account, trimmed.count >= minimum else { return }
        sending = true; error = nil
        Task {
            do {
                if kind == .idea { try await account.suggestIdea(String(trimmed.prefix(2000))) }
                else { try await account.sendFeedback(String(trimmed.prefix(4000)), logs: attachLog ? AppLog.recent() : nil) }
                sent = true
            }
            catch { self.error = "Não deu para enviar agora. Tente de novo." }
            sending = false
        }
    }
}
