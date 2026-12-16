// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Ajustes › Bots › Cérebro dos Bots: the brain all your Bots think with, picked here at once. Changing each Bot's
/// profile one by one was the only way (Pessoa7's Bots, all on an OpenCode that failed; Alex, 21/10). It was shown
/// only with the cloud on; now always (Alex, 14/11: "de todos de uma vez no iOS").
struct CloudBrainPage: View {
    @Environment(AppModel.self) private var model
    @State private var asking: EngineInfo?
    @State private var askingAuto = false
    private var cloud: Bool { model.cloudStandby }

    /// The brain every Bot uses, or "Vários" when they differ.
    static func label(_ model: AppModel) -> String {
        let used = Set(model.myBots.map { BrainChoice($0.model).engine })
        guard used.count == 1, let one = used.first else { return used.isEmpty ? "" : "Vários" }
        return one.map { BrainChipMenu.short(model.engineLabel($0)) } ?? "Automático"
    }

    /// Every Bot, hidden ones too: their routines still run with this brain.
    private var bots: [Bot] { model.myBots }
    private func using(_ e: EngineInfo) -> Int { bots.filter { BrainChoice($0.model).engine == e.id }.count }

    var body: some View {
        List {
            Section {
                // Automático: the Bots pick the engine and model for each request.
                Button { askingAuto = true } label: {
                    HStack(spacing: Space.md) {
                        Image(systemName: "wand.and.stars").font(.system(size: 18, weight: .medium)).foregroundStyle(Color.text).frame(width: 28, height: 28)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Automático").foregroundStyle(Color.text)
                            Text(autoDetail).textStyle(.small).foregroundStyle(Color.textMuted)
                        }
                        Spacer(minLength: Space.sm)
                        if !bots.isEmpty && autoCount == bots.count {
                            Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.link)
                        }
                    }
                    .padding(.vertical, Space.xxs)
                }
                .disabled(bots.isEmpty)
                ForEach(model.engines, id: \.id) { e in
                    Button { asking = e } label: {
                        HStack(spacing: Space.md) {
                            AppLogo(domain: e.logoDomain, symbol: "cpu", size: 28)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(BrainChipMenu.short(e.label)).foregroundStyle(usable(e) ? Color.text : Color.textSubtle)
                                Text(detail(e)).textStyle(.small).foregroundStyle(Color.textMuted)
                            }
                            Spacer(minLength: Space.sm)
                            if !bots.isEmpty && using(e) == bots.count {
                                Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.link)
                            }
                        }
                        .padding(.vertical, Space.xxs)
                    }
                    .disabled(!usable(e) || bots.isEmpty)
                }
            } footer: {
                Text("Toque num cérebro para usar em todos os seus Bots e nos que você criar. Para um Bot só, toque no logo no topo da conversa dele."
                     + (cloud ? " Prontos na nuvem ficam os cérebros em que você entrou no Mac antes de ligar a nuvem." : ""))
            }
        }
        .settingsPage()
        .barTitle("Cérebro dos Bots")
        // presenting: keeps the brain picked until the button acts (the dialog clears `asking` as it closes).
        .confirmationDialog(asking.map { "Usar o \($0.label) em todos os Bots?" } ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
                            titleVisibility: .visible, presenting: asking) { e in
            Button("Usar em \(bots.count == 1 ? "1 Bot" : "todos os \(bots.count) Bots")") {
                // The main Bot too: the Bots you create next start with its brain (defaultBrain).
                for b in bots where BrainChoice(b.model).engine != e.id { model.setEngine(b.id, e.id) }
                Haptics.light()
            }
        } message: { _ in
            Text("Cada Bot passa a pensar com ele, com o modelo padrão dele. Dá para trocar de novo quando quiser.")
        }
        .confirmationDialog("Deixar todos os Bots no Automático?", isPresented: $askingAuto, titleVisibility: .visible) {
            Button("Usar em \(bots.count == 1 ? "1 Bot" : "todos os \(bots.count) Bots")") {
                for b in bots where BrainChoice(b.model).engine != nil { model.setEngine(b.id, nil) }
                Haptics.light()
            }
        } message: {
            Text("O Bots escolhe o motor e o modelo para cada pedido. Dá para trocar de novo quando quiser.")
        }
    }

    private var autoCount: Int { bots.filter { BrainChoice($0.model).engine == nil }.count }
    private var autoDetail: String {
        let n = autoCount
        return n == 0 ? "O Bots escolhe para cada pedido" : n == bots.count ? "Todos os Bots usam" : n == 1 ? "1 Bot usa" : "\(n) Bots usam"
    }
    /// LM Studio and Ollama run on the Mac's own models: there's none of them in the cloud.
    private func usable(_ e: EngineInfo) -> Bool { e.isReady && !(cloud && e.kind == "local") }

    private func detail(_ e: EngineInfo) -> String {
        if cloud && e.kind == "local" { return "Só no Mac" }
        if !e.isReady { return cloud ? "Sem login na nuvem" : "Falta configurar no Mac" }
        let n = using(e)
        return n == 0 ? "Nenhum Bot usa" : n == bots.count ? "Todos os Bots usam" : n == 1 ? "1 Bot usa" : "\(n) Bots usam"
    }
}
