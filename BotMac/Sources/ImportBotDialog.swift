// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import UniformTypeIdentifiers
import BotKitUI

/// "Importar Bots": one or many .bots files (a whole team exported from somewhere else), chosen or
/// dropped here; or a link to a shared Bot.
struct ImportBotDialog: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduce
    let close: () -> Void
    @State private var link = ""
    @State private var working = false
    @State private var problem: String?
    @State private var done: String?
    @State private var dropping = false
    /// The Bot read from the link, shown before it's brought in (TemplatePreview).
    @State private var preview: BotTemplate?
    /// Which brain the imported Bots think with: shown and chosen here, not "Automático" by surprise.
    @State private var brain: String?
    @FocusState private var focused: Bool
    private static let botsType = UTType(exportedAs: "com.pedroalencar.bots.template")

    var body: some View {
        ZStack {
            Color.overlay.opacity(0.5).ignoresSafeArea().onTapGesture { if !working { close() } }.accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Space.sm) {
                Text("Importar Bots").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                Text("Escolha um ou vários arquivos .bots (ou arraste para cá). Cada Bot chega com o nome, a função, o que já sabe e as habilidades dele.")
                    .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                Button(action: chooseFiles) {
                    VStack(spacing: Space.xs) {
                        Image(systemName: "square.and.arrow.down.on.square").font(.system(size: 22)).foregroundStyle(Color.textMuted)
                        Text(dropping ? "Solte para importar" : "Escolher arquivos .bots…").textStyle(.body).foregroundStyle(Color.text)
                    }
                    .frame(maxWidth: .infinity).frame(height: 96)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(dropping ? Color.surfaceHover : Color.surface2))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(dropping ? accent.fill : Color.border, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).disabled(working)
                .onDrop(of: [.fileURL], isTargeted: $dropping) { providers in
                    Task {
                        var urls: [URL] = []
                        for p in providers {
                            let item = try? await p.loadItem(forTypeIdentifier: UTType.fileURL.identifier)
                            let url = (item as? URL) ?? (item as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) }
                            if let url, url.pathExtension.lowercased() == "bots" { urls.append(url) }
                        }
                        await importFiles(urls)
                    }
                    return true
                }
                HStack(spacing: Space.sm) {
                    Text("Cérebro dos Bots importados").textStyle(.small).foregroundStyle(Color.textMuted)
                    BrainMenu(selection: $brain).fixedSize()
                }
                .padding(.top, Space.xs)
                if brain == nil {
                    Text("Automático usa o primeiro cérebro pronto deste Mac, e gasta a cota dele.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
                Text("Ou cole o link de um Bot compartilhado").textStyle(.small).foregroundStyle(Color.textSubtle).padding(.top, Space.xs)
                TextField("", text: $link, prompt: Text("Link do Bot (opcional)").foregroundStyle(Color.textSubtle))
                    .textFieldStyle(.plain).font(.system(size: 14)).foregroundStyle(Color.text)
                    .focused($focused)
                    .padding(.horizontal, Space.sm).frame(height: 36)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(focused ? accent.fill : Color.border, lineWidth: 1))
                    .onSubmit(importLink)
                    .onChange(of: link) { preview = nil }
                    .disabled(working)
                if let preview {
                    TemplatePreview(template: preview)
                        .padding(Space.md)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
                }
                if let problem { Text(problem).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
                if let done { Label(done, systemImage: "checkmark.circle").textStyle(.small).foregroundStyle(Color.success) }
                HStack(spacing: Space.sm) {
                    if working { ProgressView().controlSize(.small); Text(preview == nil ? "Lendo o Bot…" : "Importando…").textStyle(.small).foregroundStyle(Color.textMuted) }
                    Spacer()
                    Button(action: close) { Text(done == nil ? "Cancelar" : "Fechar") }
                        .buttonStyle(BotButtonStyle(.secondary, size: .md))
                        .keyboardShortcut(.cancelAction).disabled(working)
                    Button(action: importLink) { Text(preview == nil ? "Ver o Bot" : "Importar \(preview!.name)").frame(minWidth: 60) }
                        .buttonStyle(BotButtonStyle(.primary, size: .md))
                        .keyboardShortcut(.defaultAction)
                        .disabled(working || link.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                .padding(.top, Space.sm)
            }
            .padding(Space.lg)
            .frame(width: 460)
            .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
            .compositingGroup().elevation(Elevation.modal)
            .transition(.pop(scale: 0.96, reduce: reduce))
        }
        .dialogModal()
        .onAppear {
            // A shared Bot's link already on the clipboard fills itself in.
            brain = model.defaultBrain
            if let s = NSPasteboard.general.string(forType: .string), MarketplaceImport.pageURL(from: s) != nil { link = s.trimmingCharacters(in: .whitespacesAndNewlines) }
        }
    }

    private func importLink() {
        guard !working, !link.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        working = true; problem = nil
        Task {
            do {
                // First what it comes with; the second tap brings it.
                if let t = preview {
                    if let chat = try await model.importTemplate(t, brain: brain) { model.selectedConversationId = chat }
                    close()
                } else {
                    preview = try await model.previewMarketplace(link: link)
                }
            } catch {
                problem = (error as? LocalizedError)?.errorDescription ?? "Não deu para importar agora. Tente de novo."
            }
            working = false
        }
    }

    private func chooseFiles() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [Self.botsType]
        panel.allowsMultipleSelection = true
        panel.message = "Escolha um ou vários arquivos .bots"
        if panel.runModal() == .OK { Task { await importFiles(panel.urls) } }
    }

    private func importFiles(_ urls: [URL]) async {
        guard !urls.isEmpty, !working else { return }
        working = true; problem = nil; done = nil
        let r = await model.importTemplates(urls, brain: brain)
        working = false
        if r.ok > 0 { done = r.ok == 1 ? "1 Bot importado." : "\(r.ok) Bots importados." }
        if !r.failed.isEmpty { problem = "Não deu para ler: \(r.failed.joined(separator: ", "))." }
        if r.failed.isEmpty, r.ok == 1, let chat = r.lastChat { model.selectedConversationId = chat; close() }
    }
}
