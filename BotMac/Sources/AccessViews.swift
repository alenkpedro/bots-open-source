// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A new account, before the owner lets it in: the database gives it nothing yet, so the app
/// says what's going on and opens by itself once it's approved.
struct WaitingForAccessScreen: View {
    @Environment(AppModel.self) private var model
    @State private var email: String?
    @State private var checking = false

    private var denied: Bool { model.access == "denied" }

    var body: some View {
        VStack(spacing: Space.lg) {
            Spacer()
            Mascot(seed: "m:0:4", size: 72, blinks: true)
            VStack(spacing: Space.sm) {
                Text(denied ? "Acesso não liberado" : "Seu acesso está em análise")
                    .textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text).multilineTextAlignment(.center)
                Text(denied
                     ? "O Bots é só para convidados, e esta conta não foi aprovada. Se acha que é engano, fale com quem te mandou o app."
                     : "O Bots é só para convidados. Seu pedido já chegou; assim que for aprovado, o app abre sozinho aqui.")
                    .textStyle(.body).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true).frame(maxWidth: 380)
                if let email { Text(email).textStyle(.small).foregroundStyle(Color.textSubtle) }
            }
            VStack(spacing: Space.xs) {
                if !denied {
                    Button(checking ? "Verificando…" : "Verificar agora") {
                        checking = true
                        Task { await model.refreshAccess(); checking = false }
                    }
                    .buttonStyle(BotButtonStyle(.primary, size: .md)).disabled(checking)
                }
                Button("Sair desta conta") { model.signOut() }.buttonStyle(BotButtonStyle(.ghost, size: .md))
            }
            Spacer()
        }
        .padding(Space.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.bg)
        .task { email = await model.account?.email() }
        .task {
            // Opens on its own when approved, without a button.
            while !Task.isCancelled && model.waitingForAccess {
                try? await Task.sleep(for: .seconds(15))
                await model.refreshAccess()
            }
        }
    }
}

/// For the admin: who signed up and is waiting, with Aprovar / Recusar.
struct AccessRequestsList: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            if model.accessRequests.isEmpty {
                EmptyState("Ninguém esperando", line: "Quando alguém criar uma conta, aparece aqui para você aprovar.")
            }
            ForEach(model.accessRequests) { r in
                HStack(spacing: Space.sm) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.name?.isEmpty == false ? r.name! : (r.email ?? "Sem e-mail")).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                        Text([r.name?.isEmpty == false ? r.email : nil, r.status == "denied" ? "recusado" : "pediu \(r.requestedAt.formatted(.relative(presentation: .named)))"]
                            .compactMap { $0 }.joined(separator: " · "))
                            .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    Spacer(minLength: Space.sm)
                    if r.status != "denied" {
                        Button("Recusar") { model.decideAccess(r, approve: false) }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    }
                    Button("Aprovar") { model.decideAccess(r, approve: true) }.buttonStyle(BotButtonStyle(.primary, size: .sm))
                }
            }
        }
        .task { await model.refreshAccess() }
    }
}
