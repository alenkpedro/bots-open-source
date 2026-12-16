// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import BotKitUI

/// Which brain a new Bot thinks with: "Automático", an engine, or an engine's model.
struct BrainMenu: View {
    @Environment(AppModel.self) private var model
    @Binding var selection: String?

    var body: some View {
        SelectMenu(Self.short(title), selection: Binding(get: { selection ?? "" }, set: { selection = $0.isEmpty ? nil : $0 })) {
            Text("Automático").tag("")
            ForEach(model.engines.filter(\.isReady)) { e in
                if let models = e.models, !models.isEmpty {
                    Section(e.label) {
                        Text("\(e.label) · padrão").tag(e.id)
                        ForEach(models, id: \.id) { m in Text("\(e.label) · \(m.label)").tag(e.id + "#" + m.id) }
                    }
                } else {
                    Text(e.label).tag(e.id)
                }
            }
        }
    }

    /// What the closed menu shows: "Automático", "Codex" or "Codex · GPT-5".
    private var title: String {
        guard let selection, !selection.isEmpty else { return "Automático" }
        let parts = selection.split(separator: "#", maxSplits: 1).map(String.init)
        guard let e = model.engines.first(where: { $0.id == parts[0] }) else { return selection }
        if parts.count > 1, let m = e.models?.first(where: { $0.id == parts[1] }) { return "\(e.label) · \(m.label)" }
        return parts.count > 1 ? e.label : "\(e.label) · padrão"
    }
    /// The closed menu sizes to its text: a long name is cut in the middle so it fits the sheet
    /// ("OpenCode · DeepSeek grátis (computador dos Bots) · padrão" pushed the sheet's fields off its edge).
    static func short(_ s: String, max: Int = 34) -> String {
        guard s.count > max else { return s }
        return String(s.prefix(max / 2 - 1)) + "…" + String(s.suffix(max / 2 - 1))
    }
}

/// "Novo Bot": a live preview of the Bot beside its name, twelve shapes, twelve colours and its role,
/// brain and job, Cancelar / Criar.
/// The new Bot greets you and asks what to help with first.
struct NewBotSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var draft = AppModel.NewBotDraft()
    @State private var shape = Int.random(in: 0..<MascotShape.everyday.count)
    @State private var hue = Int.random(in: 0..<BotHue.all.count)
    @FocusState private var nameFocused: Bool
    @State private var working = false
    /// Creating failed: why, said in the sheet. The notice above the composer sits behind it (review, 09/11).
    @State private var failure: String?
    /// "Do zero" or "Bots prontos" (BotRoles.swift). Debug builds: `-previewRoute new-bot -newBotReady YES` opens on the second.
    #if DEBUG
    @State private var ready = UserDefaults.standard.bool(forKey: "newBotReady")
    #else
    @State private var ready = false
    #endif
    private var folder: Conversation? { model.newBotFolder.flatMap { model.conversations[$0] } }
    private var seed: String { MascotShape.seed(shape: shape, hue: hue) }

    var body: some View {
        VStack(spacing: Space.lg) {
            HStack(spacing: Space.sm) {
                Text(folder.map { "Novo Bot em \($0.title ?? "pasta")" } ?? "Novo Bot").textStyle(.title).foregroundStyle(Color.text)
                Spacer()
                SegmentTabs([(false, "Do zero"), (true, "Bots prontos")], selection: $ready, compact: true)
                // The kit's round button at the glyph's size: a bare glyph had no hover and no press (review, 09/11).
                IconButton("xmark", label: "Fechar", size: 24) { close() }
            }
            if ready {
                ReadyBots(folder: folder?.id) { close() }
            } else {
                fromScratch
            }
        }
        .padding(Space.lg).frame(width: ready ? 560 : 640).background(Color.bg)
        .motion(Motion.spring, value: ready)   // calm with Reduzir movimento
        .animation(.easeOut(duration: Motion.fast), value: failure)
        .onAppear { if draft.brain == nil { draft.brain = model.defaultBrain }; nameFocused = true }
    }

    // Alex, 23/10 (he picked "B" from two drawings): a live preview of the Bot on the left (its face, name
    // and role change as you choose), and on the right its name, the twelve shapes as tiles, the colours and
    // one card of rows for role, brain and job. Before, a column with boxed fields and ringed picks.
    @ViewBuilder private var fromScratch: some View {
            HStack(alignment: .top, spacing: Space.lg) {
                preview
                VStack(alignment: .leading, spacing: Space.md) {
                    TextField("Nome do Bot", text: Binding(get: { draft.name }, set: { draft.name = String($0.prefix(60)) }))
                        .textFieldStyle(.plain).textStyle(.body).focused($nameFocused).onSubmit(create)
                        .padding(.horizontal, Space.sm).frame(height: 36)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(nameFocused ? Color.accent.opacity(0.7) : Color.border, lineWidth: 1))
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text("Forma").textStyle(.caption).foregroundStyle(Color.textSubtle)
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.xxs), count: 6), spacing: Space.xxs) {
                            ForEach(MascotShape.shapes, id: \.self) { s in
                                let on = shape == s.rawValue
                                Button { shape = s.rawValue } label: {
                                    Mascot(seed: MascotShape.seed(shape: s.rawValue, hue: hue), size: 28)
                                        .frame(maxWidth: .infinity).frame(height: 44)
                                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(on ? Color.surface2 : .clear))
                                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(on ? Color.border : .clear, lineWidth: 1))
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).help(s.label).accessibilityLabel(s.label)
                                .accessibilityAddTraits(on ? .isSelected : [])
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text("Cor").textStyle(.caption).foregroundStyle(Color.textSubtle)
                        HStack(spacing: 0) {
                            ForEach(BotHue.all.indices, id: \.self) { i in
                                Button { hue = i } label: {
                                    Circle().fill(BotHue.all[i]).frame(width: 18, height: 18)
                                        .padding(3)
                                        .overlay(Circle().strokeBorder(Color.text, lineWidth: hue == i ? 1.5 : 0))
                                        .frame(maxWidth: .infinity).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).accessibilityLabel("Cor \(i + 1)").accessibilityAddTraits(hue == i ? .isSelected : [])
                            }
                        }
                    }
                    details
                }
            }
            HStack {
                if let failure {
                    Label(failure, systemImage: "exclamationmark.triangle.fill")
                        .textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                Button("Cancelar") { close() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                Button(working ? "Criando…" : "Criar") { create() }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                    .disabled(draft.name.trimmingCharacters(in: .whitespaces).isEmpty || working)
            }
    }

    /// The Bot as it will be: its face blinking, its name and role, as you type and pick.
    private var preview: some View {
        let name = draft.name.trimmingCharacters(in: .whitespaces), role = draft.label.trimmingCharacters(in: .whitespaces)
        return VStack(spacing: Space.xs) {
            Mascot(seed: seed, size: 96, blinks: true)
                .motion(.spring(response: 0.35, dampingFraction: 0.7), value: seed)   // its morph keeps its bounce; a short ease with Reduzir movimento
                .padding(.bottom, Space.xs)
            // Two lines, centred, and the whole name under the pointer: a long one was cut to a line with no way to read it.
            Text(name.isEmpty ? "Novo Bot" : name).textStyle(.body).fontWeight(.semibold)
                .foregroundStyle(name.isEmpty ? Color.textSubtle : Color.text).lineLimit(2).multilineTextAlignment(.center)
                .help(name)
            Text(role.isEmpty ? "Sem cargo" : role).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
        }
        .padding(Space.md)
        .frame(width: 200).frame(maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
    }

    /// Role, brain and job, one card of rows like Ajustes.
    private var details: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.sm) {
                Text("Cargo").textStyle(.body).foregroundStyle(Color.text)
                Spacer(minLength: Space.sm)
                TextField("Opcional", text: Binding(get: { draft.label }, set: { draft.label = String($0.prefix(40)) }))
                    .textFieldStyle(.plain).multilineTextAlignment(.trailing).textStyle(.body).frame(maxWidth: 200)
            }
            .padding(.horizontal, Space.md).frame(minHeight: 40)
            Divider().padding(.leading, Space.md)
            // Not fixedSize: a long engine name ("OpenCode · DeepSeek grátis (computador dos Bots) · padrão")
            // made the row wider than the sheet and pushed everything here off its left edge (João's Mac, 21/10).
            HStack(spacing: Space.sm) {
                Text("Cérebro").textStyle(.body).foregroundStyle(Color.text).fixedSize()
                Spacer(minLength: Space.sm)
                BrainMenu(selection: $draft.brain)
            }
            .padding(.horizontal, Space.md).frame(minHeight: 40)
            Divider().padding(.leading, Space.md)
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text("Função").textStyle(.body).foregroundStyle(Color.text)
                ZStack(alignment: .topLeading) {
                    if draft.job.isEmpty {
                        // The editor's own font and lines, so the hint sits where the words will.
                        Text("O objetivo, como trabalhar, o que precisa da sua aprovação").font(.system(size: TypeToken.body.size)).foregroundStyle(Color.textSubtle)
                            .allowsHitTesting(false)
                    }
                    TextEditor(text: $draft.job)
                        .font(.system(size: TypeToken.body.size)).scrollContentBackground(.hidden)
                        .padding(.leading, -5)   // the editor's own inset: the words line up with "Função"
                        .accessibilityLabel("Função do Bot")
                }
                .frame(height: 52)
            }
            .padding(.horizontal, Space.md).padding(.top, Space.sm).padding(.bottom, Space.xs)
        }
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
    }

    private func close() { model.newBotFolder = nil; dismiss() }

    /// The Bot is made the way the first one was (it introduces itself and asks what to help with),
    /// then gets its look, and its role, job and brain.
    private func create() {
        let name = String(draft.name.trimmingCharacters(in: .whitespaces).prefix(60))
        guard !name.isEmpty, !working else { return }
        working = true; failure = nil
        let d = draft, look = seed, into = folder?.id
        Task {
            // By the id that comes back: it used to look for a Bot of the same name made in the last
            // few seconds, by this Mac's clock, and close without a word (losing the job, brain and
            // folder) when it didn't find one.
            let botId: String?
            // Through lastError so it reaches the app's diary, and taken back to be said here instead of behind the sheet.
            do { botId = try await model.store.createBot(name: name) } catch { model.lastError = error.localizedDescription; failure = model.takeError(); working = false; return }
            guard let bot = botId else {
                working = false
                model.lastError = "\(name) foi criado, mas não deu para terminar de configurá-lo. Abra o Bot na lista e ajuste o que faltou."
                close(); return
            }
            model.setAvatarSeed(bot, look)
            let job = d.job.trimmingCharacters(in: .whitespacesAndNewlines), label = d.label.trimmingCharacters(in: .whitespaces)
            if !job.isEmpty || !label.isEmpty { model.updateBot(bot, label: label.isEmpty ? nil : label, description: job.isEmpty ? nil : job) }
            if let brain = d.brain { model.setEngine(bot, brain) }
            if let into { model.moveToFolder(bot, into) }
            // Its chat comes with the live updates: opened as soon as it's here.
            for _ in 0..<60 where model.directConversation(of: bot) == nil { try? await Task.sleep(for: .milliseconds(100)) }
            working = false
            if let chat = model.directConversation(of: bot) { model.selectedConversationId = chat.id }
            close()
        }
    }
}

/// Bots prontos: a card per role; the one picked shows its routine, apps and what it asks first,
/// the brain, and Criar. The Bot greets you, offers the routine and waits for your yes.
struct ReadyBots: View {
    @Environment(AppModel.self) private var model
    let folder: String?
    let done: () -> Void
    @State private var picked: BotRole = BotRole.all[0]
    @State private var brain: String?
    @State private var working = false
    /// Hiring failed: why, beside Criar. On the first launch there's no chat, and in Novo Bot the sheet covers it,
    /// so the button only came back from "Criando…" (review, 09/11).
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: Space.xs), GridItem(.flexible(), spacing: Space.xs)], spacing: Space.xs) {
                ForEach(BotRole.all) { r in
                    Button { picked = r } label: {
                        HStack(spacing: Space.sm) {
                            Mascot(seed: r.seed, size: 30)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(r.label).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                                Text(r.name).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(Space.xs + 2)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(picked == r ? Color.surface2 : Color.surface))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(picked == r ? Color.text.opacity(0.5) : .clear, lineWidth: 1))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(r.label), \(r.name)").accessibilityAddTraits(picked == r ? .isSelected : [])
                }
            }
            VStack(alignment: .leading, spacing: Space.sm) {
                Text(picked.blurb).textStyle(.body).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                detail("clock", "Rotina", "\(picked.when.prefix(1).uppercased() + picked.when.dropFirst()): \(picked.routine) Ele pergunta antes de criar.")
                detail("hand.raised", "Pede sua aprovação antes de", picked.asks)
                detail("app.connected.to.app.below.fill", "Apps que ajudam", picked.apps.map(ReadyBotsText.appName).joined(separator: ", ") + ". Ele pede para conectar quando precisar.")
            }
            .padding(Space.md)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
            HStack {
                Text("Cérebro").textStyle(.small).foregroundStyle(Color.textMuted)
                BrainMenu(selection: $brain).fixedSize()
                Spacer()
                Button(working ? "Criando…" : "Criar \(picked.name)") { hire() }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction).disabled(working)
            }
            if let failure {
                Label(failure, systemImage: "exclamationmark.triangle.fill")
                    .textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: failure)
        .onAppear { if brain == nil { brain = model.defaultBrain } }
    }

    private func detail(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: Space.sm) {
            Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textMuted).frame(width: 18).padding(.top, 2)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).textStyle(.caption).foregroundStyle(Color.textMuted)
                Text(text).textStyle(.small).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func hire() {
        working = true; failure = nil
        let role = picked, brain = brain, into = folder
        Task {
            do {
                if let ids = try await model.hire(role, brain: brain) {
                    if let into { model.moveToFolder(ids.bot, into) }
                    model.selectedConversationId = ids.chat
                }
                done()
            } catch {
                // Through lastError for the app's diary, then said here (the window doesn't repeat it).
                model.lastError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                failure = model.takeError()
            }
            working = false
        }
    }
}

/// "Mudar o cérebro de vários Bots": pick them (all, a folder, a team, or one by one) and one brain.
struct BrainForManySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var picked: Set<String> = []
    @State private var brain: String?
    @State private var done: String?

    private var bots: [Bot] { model.myBots.filter { !$0.hidden }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending } }

    var body: some View {
        ModalSheet(symbol: "cpu", tint: TileColor.ai, title: "Trocar a IA de vários Bots",
                   subtitle: "Escolha a IA e os Bots que passam a usar ela. A reserva de cada um continua.", width: 520) {
            HStack(spacing: Space.sm) {
                ModalLabel("IA")
                BrainMenu(selection: $brain).fixedSize()
            }
            HStack(spacing: Space.md) {
                Button("Todos") { picked = Set(bots.map(\.id)) }.buttonStyle(.settingsLink)
                Button("Nenhum") { picked = [] }.buttonStyle(.settingsLink)
                ForEach(model.conversations.values.filter(\.isContainer).sorted { ($0.title ?? "") < ($1.title ?? "") }) { c in
                    Button(c.title ?? "Equipe") { picked.formUnion(c.botIds) }.buttonStyle(.settingsLink)
                }
            }
            ScrollView {
                ModalList {
                    ForEach(bots) { bot in
                        let on = picked.contains(bot.id)
                        Button { if on { picked.remove(bot.id) } else { picked.insert(bot.id) } } label: {
                            HStack(spacing: Space.sm) {
                                Image(systemName: on ? "checkmark.square.fill" : "square").foregroundStyle(on ? Color.accent : Color.textSubtle)
                                BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 22)
                                Text(bot.name).textStyle(.body).foregroundStyle(Color.text)
                                Spacer()
                                Text("hoje: " + (model.modelBadge(bot) ?? "Automático")).textStyle(.small).foregroundStyle(Color.textSubtle)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .frame(height: 280)
            if let done { Label(done, systemImage: "checkmark.circle").textStyle(.small).foregroundStyle(Color.success) }
        } footer: {
            ModalButtons(cancel: "Fechar", action: picked.count < 2 ? "Trocar" : "Trocar \(picked.count) Bots", enabled: !picked.isEmpty, onCancel: { dismiss() }) {
                for id in picked {
                    // The reserve each Bot has stays.
                    let reserve = BrainChoice(model.bots[id]?.model).reserve
                    model.setEngine(id, brain.map { $0 + (reserve.map { "|\($0)" } ?? "") })
                }
                done = "Pronto: \(picked.count) Bot\(picked.count == 1 ? "" : "s") com a IA nova."
            }
        }
        .onAppear { brain = model.defaultBrain }
    }
}

/// The brain menu of one Bot, opened from its logo in the list.
@MainActor func brainMenuItems(_ model: AppModel, _ bot: Bot) -> [AppMenuItem] {
    let reserve = BrainChoice(bot.model).reserve.map { "|\($0)" } ?? ""
    var items: [AppMenuItem] = [.item("wand.and.stars", "Automático") { model.setEngine(bot.id, nil) }, .divider]
    for e in model.engines.filter(\.isReady) {
        if let models = e.models, !models.isEmpty {
            for m in models { items.append(.item("cpu", "\(e.label) · \(m.label)") { model.setEngine(bot.id, "\(e.id)#\(m.id)" + reserve) }) }
        } else {
            items.append(.item("cpu", e.label) { model.setEngine(bot.id, e.id + reserve) })
        }
    }
    items.append(.divider)
    items.append(.item("square.stack.3d.up", "Mudar o cérebro de vários Bots…") { model.showBrainForMany = true })
    return items
}

/// Novo servidor / Editar servidor (12/11): a server is a folder with a name, an icon (a letter or an emoji), a colour and
/// "Sobre o projeto", which each of its Bots reads. A new one also picks the teams and Bots that move in (none is fine:
/// they can be dragged onto its tile later); each Bot lives in one server at most, and a team is in a server when all its
/// Bots are. In the sheets' frame (title and ✕, rounded groups).
struct ServerSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// The server being edited; nil makes a new one.
    var editing: Conversation? = nil
    @State private var name = ""
    @State private var icon = ""
    @State private var photo: String?
    @State private var hue = 0
    @State private var about = ""
    @State private var bots: Set<String> = []
    @State private var teams: Set<String> = []

    private var allBots: [Bot] { model.myBots.filter { !$0.hidden && $0.id != model.primaryBot?.id }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending } }
    private var allTeams: [Conversation] { model.ownTeams }
    /// The Bots that go in: the ones picked and every Bot of the teams picked.
    private var botIds: [String] {
        let fromTeams = allTeams.filter { teams.contains($0.id) }.flatMap(\.botIds).filter { $0 != model.primaryBot?.id }
        return Array(bots.union(fromTeams))
    }
    private func teamOf(_ bot: Bot) -> Conversation? { allTeams.first { teams.contains($0.id) && $0.botIds.contains(bot.id) } }
    private var summary: String {
        let t = teams.count, b = botIds.count
        if t == 0 && b == 0 { return "Dá para arrastar Bots para ele depois" }
        return [t > 0 ? "\(t) \(t == 1 ? "equipe" : "equipes")" : nil, "\(b) \(b == 1 ? "Bot" : "Bots")"].compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Space.sm) {
                Text(editing == nil ? "Novo servidor" : "Editar servidor").textStyle(.title).foregroundStyle(Color.text)
                Spacer()
                IconButton("xmark", label: "Fechar", size: 28) { close() }
                    .keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 20).padding(.top, 16)
            ScrollView {
                VStack(alignment: .leading, spacing: Space.lg) {
                    ServerFormFields(name: $name, icon: $icon, photo: $photo, hue: $hue, about: $about)
                    if editing == nil && !allTeams.isEmpty {
                        SheetSection(title: "Equipes") {
                            ForEach(allTeams) { t in
                                let members = model.members(t)
                                row(on: teams.contains(t.id), {
                                    GroupAvatar(members: members.map { ($0.name, $0.avatarSeed) }, size: 28)
                                }, title: AppModel.groupTitle(t, members),
                                    detail: [model.folder(ofTeam: t).map { "no servidor \($0.title ?? "")" }, "\(t.botIds.count) Bots"].compactMap { $0 }.joined(separator: " · ")) {
                                    if teams.contains(t.id) { teams.remove(t.id) } else { teams.insert(t.id) }
                                }
                            }
                        }
                    }
                    if editing == nil && !allBots.isEmpty {
                        SheetSection(title: "Bots") {
                            ForEach(allBots) { b in
                                let team = teamOf(b)
                                row(on: team != nil || bots.contains(b.id), {
                                    BotAvatar(name: b.name, seed: b.avatarSeed, size: 28, photo: b.avatarUrl)
                                }, title: b.name, detail: team.map { "com a equipe \(AppModel.groupTitle($0, model.members($0)))" }
                                    ?? model.folder(of: b.id).map { "no servidor \($0.title ?? "")" }, locked: team != nil) {
                                    if bots.contains(b.id) { bots.remove(b.id) } else { bots.insert(b.id) }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20).padding(.top, Space.md).padding(.bottom, Space.xs)
            }
            .frame(maxHeight: 560)
            .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Space.sm) {
                if editing == nil { Text(summary).textStyle(.small).foregroundStyle(Color.textMuted) }
                Spacer()
                Button("Cancelar") { close() }.buttonStyle(BotButtonStyle(.secondary))
                Button(editing == nil ? "Criar servidor" : "Salvar") { save() }
                    .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || about.count > ServerFormFields.aboutLimit)
            }
            .padding(.horizontal, 20).padding(.top, Space.sm).padding(.bottom, 18)
        }
        .frame(width: 480)
        .background(Color.settingsCard)
        .onAppear {
            if let f = editing {
                name = f.title ?? ""; icon = f.team?.icon ?? ""; photo = ServerLook.photo(f.team?.photo); about = f.team?.about ?? ""
                hue = ServerLook.hue(f.team?.hue, id: f.id)
            } else {
                // A colour no server has yet, so tiles side by side don't look alike.
                let used = Set(model.folders.map { ServerLook.hue($0.team?.hue, id: $0.id) })
                hue = BotHue.all.indices.first { !used.contains($0) } ?? 0
                if let b = model.newFolderWith { bots = [b] }
                if let t = model.newFolderTeam { teams = [t] }
            }
        }
    }

    private func save() {
        if let f = editing { model.editServer(f, name: name, icon: icon, photo: photo, hue: hue, about: about) }
        else { model.createServer(name: name, icon: icon, photo: photo, hue: hue, about: about, botIds: botIds) }
        close()
    }

    private func close() { model.newFolderWith = nil; model.newFolderTeam = nil; dismiss() }

    /// One choice: its picture, name and where it is now, and the check. Locked: it comes with a team picked.
    private func row<Leading: View>(on: Bool, @ViewBuilder _ leading: () -> Leading, title: String, detail: String?, locked: Bool = false, _ toggle: @escaping () -> Void) -> some View {
        Button(action: toggle) {
            HStack(spacing: Space.sm) {
                leading()
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).textStyle(.body).foregroundStyle(Color.text).lineLimit(1)
                    if let detail { Text(detail).textStyle(.caption).foregroundStyle(Color.textSubtle).lineLimit(1) }
                }
                Spacer(minLength: Space.sm)
                Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.system(size: 18))
                    .foregroundStyle(on ? (locked ? Color.textSubtle : Color.accent) : Color.textSubtle)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(locked)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
#endif
