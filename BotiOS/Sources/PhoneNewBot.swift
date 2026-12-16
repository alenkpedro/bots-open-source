// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// "Novo Bot", as on the Mac (Alex, 23/10: on the iPhone it made a nameless Bot at once): "Do zero" with
/// the mascot big on top, its name, the shapes and colours, and "Mais opções" (role, job, brain); or
/// "Bots prontos", the roles already written. The new Bot greets you and asks what to help with first.
struct PhoneNewBot: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let open: (String) -> Void
    @State private var draft = AppModel.NewBotDraft()
    @State private var shape = Int.random(in: 0..<MascotShape.everyday.count)
    @State private var hue = Int.random(in: 0..<BotHue.all.count)
    @State private var ready = false
    @State private var more = false
    @State private var working = false
    @FocusState private var naming: Bool
    private var seed: String { MascotShape.seed(shape: shape, hue: hue) }
    private var canCreate: Bool { !draft.name.trimmingCharacters(in: .whitespaces).isEmpty && !working }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("", selection: $ready) {
                    Text("Do zero").tag(false)
                    Text("Bots prontos").tag(true)
                }
                .pickerStyle(.segmented).padding(.horizontal, Space.lg).padding(.bottom, Space.sm)
                if ready { PhoneReadyBots { chat in dismiss(); open(chat) } }
                else { fromScratch }
            }
            // Bots prontos is a grouped list on the settings pages' colour: the strip with the picker follows it (no seam).
            .background(ready ? Color.settingsPage : Color.bg)
            .navigationTitle("Criar novo Bot").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                if !ready {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(working ? "Criando…" : "Criar") { create() }.fontWeight(.semibold).disabled(!canCreate)
                    }
                }
            }
            .onAppear { if draft.brain == nil { draft.brain = model.defaultBrain } }
        }
    }

    private var fromScratch: some View {
        ScrollView {
            VStack(spacing: Space.md) {
                Mascot(seed: seed, size: 96, blinks: true)
                    .padding(.vertical, Space.xs)
                    // The mascot's own bounce stays (whether mascots keep it is Alex's and Iago's call); with Reduzir
                    // movimento it is a short ease.
                    .motion(.spring(response: 0.35, dampingFraction: 0.7), value: seed)
                FloatingField("Nome do Bot", text: $draft.name, limit: 60, onSubmit: create)
                    .focused($naming)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.xs), count: 6), spacing: Space.sm) {
                    ForEach(MascotShape.shapes, id: \.self) { s in
                        Button { shape = s.rawValue } label: {
                            Mascot(seed: MascotShape.seed(shape: s.rawValue, hue: hue), size: 38)
                                .padding(4)
                                .background(Circle().stroke(Color.text.opacity(0.7), lineWidth: shape == s.rawValue ? 1.5 : 0))
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain).accessibilityLabel(s.label).accessibilityAddTraits(shape == s.rawValue ? .isSelected : [])
                    }
                }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.xs), count: 6), spacing: Space.sm) {
                    ForEach(BotHue.all.indices, id: \.self) { i in
                        Button { hue = i } label: {
                            Circle().fill(BotHue.all[i]).frame(width: 28, height: 28).padding(3)
                                .overlay(Circle().stroke(Color.text, lineWidth: hue == i ? 2 : 0))
                                .touchReach(x: 5, y: 4)   // 34 pt drawn; the finger gets 44 across and, down, up to the next row
                        }
                        .buttonStyle(.plain).accessibilityLabel(BotHue.name(i)).accessibilityAddTraits(hue == i ? .isSelected : [])
                    }
                }
                DisclosureGroup(isExpanded: $more) {
                    VStack(alignment: .leading, spacing: Space.sm) {
                        FloatingField("Cargo (opcional)", text: $draft.label, limit: 40)
                        TextBox("Função: o objetivo, como trabalhar, o que precisa da sua aprovação", text: $draft.job, minHeight: 110, accessibilityLabel: "Função do Bot")
                            .frame(height: 110)
                        HStack(spacing: Space.sm) {
                            Text("Cérebro").textStyle(.small).foregroundStyle(Color.textMuted)
                            Spacer(minLength: 0)
                            brainMenu
                        }
                    }
                    .padding(.top, Space.xs)
                } label: {
                    Text("Mais opções").textStyle(.small).foregroundStyle(Color.textMuted)
                }
                .tint(Color.textMuted)
            }
            .padding(.horizontal, Space.lg).padding(.bottom, Space.xl)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    /// Which brain it thinks with: "Automático", an engine, or one of its models (the Mac's BrainMenu).
    private var brainMenu: some View {
        Picker("Cérebro", selection: Binding(get: { draft.brain ?? "" }, set: { draft.brain = $0.isEmpty ? nil : $0 })) {
            Text("Automático").tag("")
            ForEach(model.engines.filter(\.isReady)) { e in
                if let models = e.models, !models.isEmpty {
                    Text("\(e.label) · padrão").tag(e.id)
                    ForEach(models, id: \.id) { m in Text("\(e.label) · \(m.label)").tag(e.id + "#" + m.id) }
                } else {
                    Text(e.label).tag(e.id)
                }
            }
        }
        .pickerStyle(.menu).tint(Color.text)
    }

    /// As on the Mac: made by name, then its look and anything under "Mais opções"; its chat opens.
    private func create() {
        let name = String(draft.name.trimmingCharacters(in: .whitespaces).prefix(60))
        guard !name.isEmpty, !working else { return }
        working = true
        // A server open in the list (12/11): the new Bot starts in it.
        let d = draft, look = seed, into = model.newBotFolder
        model.newBotFolder = nil
        Task {
            let botId: String?
            do { botId = try await model.store.createBot(name: name) } catch { model.lastError = error.localizedDescription; working = false; return }
            guard let bot = botId else {
                working = false
                model.lastError = "\(name) foi criado, mas não deu para terminar de configurá-lo. Abra o Bot na lista e ajuste o que faltou."
                dismiss(); return
            }
            model.setAvatarSeed(bot, look)
            let job = d.job.trimmingCharacters(in: .whitespacesAndNewlines), label = d.label.trimmingCharacters(in: .whitespaces)
            if !job.isEmpty || !label.isEmpty { model.updateBot(bot, label: label.isEmpty ? nil : label, description: job.isEmpty ? nil : job) }
            if let brain = d.brain { model.setEngine(bot, brain) }
            if let into { model.moveToFolder(bot, into) }
            for _ in 0..<60 where model.directConversation(of: bot) == nil { try? await Task.sleep(for: .milliseconds(100)) }
            working = false
            let chat = model.directConversation(of: bot)?.id
            dismiss()
            if let chat { open(chat) }
        }
    }
}
