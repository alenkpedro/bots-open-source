// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UniformTypeIdentifiers
import BotKitUI

/// "+": a new Bot, a group with some of your Bots, or one of your Bots (hidden ones too).
struct PhoneNewChat: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let open: (String) -> Void
    /// Where it starts: the whole list, or straight at one of the + menu's choices.
    var start: Start = .menu
    enum Start { case menu, bot, group, importing }
    @State private var picking = false
    @State private var chosen: Set<String> = []
    /// Making a Bot or a group: it opens by the id that comes back (it used to wait for the list to
    /// grow, and the spinner stayed for good when the live updates didn't bring it).
    @State private var working = false
    @State private var importing = false
    @State private var askingLink = false
    @State private var link = ""
    @State private var linkProblem: String?
    /// The Bot read from the link, shown before it's brought in (TemplatePreview).
    @State private var previewed: BotTemplate?
    @State private var fetching = false


    private var bots: [Bot] { model.myBots.sorted { $0.createdAt < $1.createdAt } }

    var body: some View {
        NavigationStack {
            List {
                if picking {
                    Section("Quem entra na equipe") {
                        ForEach(bots) { b in
                            Button { if chosen.contains(b.id) { chosen.remove(b.id) } else { chosen.insert(b.id) } } label: {
                                HStack(spacing: Space.sm) {
                                    BotAvatar(name: b.name, seed: b.avatarSeed, size: 34, photo: b.avatarUrl)
                                    Text(b.name).textStyle(.body).foregroundStyle(Color.text)
                                    Spacer()
                                    Image(systemName: chosen.contains(b.id) ? "checkmark.circle.fill" : "circle")
                                        .foregroundStyle(chosen.contains(b.id) ? Color.accent : Color.textSubtle)
                                }
                            }
                            .accessibilityAddTraits(chosen.contains(b.id) ? .isSelected : [])
                        }
                    }
                } else {
                    Section {
                        Button { newBot() } label: { Label("Criar novo Bot", systemImage: "plus") }.disabled(working)
                        NavigationLink { PhoneReadyBots { chat in dismiss(); open(chat) } } label: { Label("Bots prontos", systemImage: "sparkles").foregroundStyle(.tint) }   // blue like the rows around it
                        Button {
                            link = UIPasteboard.general.string.flatMap { MarketplaceImport.pageURL(from: $0) != nil ? $0 : nil } ?? ""
                            askingLink = true
                        } label: { Label("Importar Bots", systemImage: "square.and.arrow.down") }
                    }
                    Section("Seus Bots") {
                        ForEach(bots) { b in
                            Button {
                                model.openBot(b.id)
                                if let c = model.directConversation(of: b.id) { open(c.id) }
                            } label: {
                                HStack(spacing: Space.sm) {
                                    BotAvatar(name: b.name, seed: b.avatarSeed, size: 34, photo: b.avatarUrl)
                                    Text(b.name).textStyle(.body).foregroundStyle(Color.text)
                                    if b.hidden { Text("oculto").textStyle(.caption).foregroundStyle(Color.textSubtle) }
                                }
                            }
                        }
                    }
                }
            }
            // The settings pages' skin: on the page's own colour the groups didn't show in the light theme (review, 31/10).
            .settingsPage()
            .navigationTitle(picking ? "Nova equipe" : "Nova conversa").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(picking ? "Voltar" : "Fechar") { if picking { picking = false } else { dismiss() } } }
                if picking {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Criar") { newGroup() }.disabled(chosen.count < 2 || working)
                    }
                }
            }
            .overlay { if working || fetching { ProgressView().controlSize(.large) } }
            .onAppear {
                switch start {
                case .menu: break
                case .bot: if !working { newBot() }
                case .group: picking = true
                case .importing:
                    link = UIPasteboard.general.string.flatMap { MarketplaceImport.pageURL(from: $0) != nil ? $0 : nil } ?? ""
                    askingLink = true
                }
            }
            .alert("Importar Bot", isPresented: $askingLink) {
                TextField("Link do Bot (opcional)", text: $link).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                Button("Importar") { importLink() }
                Button("Arquivos .bots…") { importing = true }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("Escolha um ou vários arquivos .bots, ou cole o link de um Bot compartilhado.")
            }
            .sheet(isPresented: Binding(get: { previewed != nil }, set: { if !$0 { previewed = nil } })) {
                if let t = previewed {
                    NavigationStack {
                        TemplatePreview(template: t).padding(Space.lg)
                            .frame(maxHeight: .infinity, alignment: .top)
                            .toolbar {
                                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { previewed = nil } }
                                ToolbarItem(placement: .confirmationAction) { Button("Importar") { bring(t) }.disabled(fetching) }
                            }
                    }
                    .presentationDetents([.medium, .large])
                }
            }
            .alert("Não deu certo", isPresented: Binding(get: { linkProblem != nil }, set: { if !$0 { linkProblem = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(linkProblem ?? "") }
            .fileImporter(isPresented: $importing, allowedContentTypes: [UTType(exportedAs: "com.pedroalencar.bots.template")], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                if urls.count == 1 { model.importTemplate(at: urls[0]) { id in dismiss(); open(id) } }
                else { Task { let r = await model.importTemplates(urls); if !r.failed.isEmpty { linkProblem = "\(r.ok) importados. Não deu para ler: \(r.failed.joined(separator: ", "))." } else { dismiss() } } }
            }
        }
    }

    /// First what the Bot comes with (previewed), then Importar brings it.
    private func importLink() {
        fetching = true
        Task {
            do { previewed = try await model.previewMarketplace(link: link) }
            catch { linkProblem = (error as? LocalizedError)?.errorDescription ?? "Tente de novo daqui a pouco." }
            fetching = false
        }
    }
    private func bring(_ t: BotTemplate) {
        fetching = true
        Task {
            do {
                let chat = try await model.importTemplate(t)
                previewed = nil
                if let chat { dismiss(); open(chat) }
            } catch { previewed = nil; linkProblem = (error as? LocalizedError)?.errorDescription ?? "Tente de novo daqui a pouco." }
            fetching = false
        }
    }

    private func newBot() {
        working = true
        Task {
            let chat = await model.createBotOpening()
            working = false
            if let chat { open(chat) } else { linkProblem = model.lastError ?? "Não deu para criar o Bot. Tente de novo." }
        }
    }
    private func newGroup() {
        working = true
        Task {
            let id = await model.createGroupNow(botIds: Array(chosen))
            working = false
            if let id { open(id) } else { linkProblem = model.lastError ?? "Não deu para criar a equipe. Tente de novo." }
        }
    }
}
