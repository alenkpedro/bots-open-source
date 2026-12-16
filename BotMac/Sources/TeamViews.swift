// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// A team, on the Mac and the iPhone: who leads and each member's role, the task board and the
// knowledge base. The Bots see the same board and notes in every turn (botd's teams.ts) and keep
// them up to date; you can add, move and fix things here too.

/// "Equipe": turn a group into a team (a leader and roles), or back into a plain group.
struct TeamSetup: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    @State private var about = ""
    @State private var roles: [String: String] = [:]

    var body: some View {
        let members = model.members(conversation)
        let leader = conversation.leaderBotId
        VStack(alignment: .leading, spacing: Space.sm) {
            Toggle(isOn: Binding(get: { leader != nil }, set: { on in
                model.setTeam(conversation, leader: on ? (model.primaryBot.flatMap { b in members.contains { $0.id == b.id } ? b.id : nil } ?? members.first?.id) : nil,
                              roles: roles, about: about)
            })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Equipe com líder").textStyle(.body).foregroundStyle(Color.text)
                    Text("Você fala com o líder; ele divide o trabalho e chama os outros pelo cargo.").textStyle(.small).foregroundStyle(Color.textMuted)
                }
            }
            .toggleStyle(.bots)
            if let leader {
                HStack(spacing: Space.sm) {
                    Text("Líder").textStyle(.body).foregroundStyle(Color.text)
                    // The same picker as Adicionar Bot, with the mascots (Iago, 26/10): it was a menu of bare names.
                    PickerMenu(title: members.first { $0.id == leader }?.name ?? "",
                               items: model.botPickItems(members).map { var i = $0; i.section = ""; return i }, selected: leader) {
                        model.setTeam(conversation, leader: $0, roles: roles, about: about)
                    }
                }
                Text("Cargos").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.top, Space.xxs)
                ForEach(members) { bot in
                    HStack(spacing: Space.sm) {
                        BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 22, photo: bot.avatarUrl)
                        Text(bot.name).textStyle(.small).foregroundStyle(Color.text).frame(minWidth: 70, alignment: .leading)
                        TextField(bot.id == leader ? "Líder" : "Cargo (ex.: Design)", text: Binding(get: { roles[bot.id] ?? "" }, set: { roles[bot.id] = String($0.prefix(40)) }))
                            .modifier(QuietField())
                            .onSubmit { save() }
                    }
                }
            }
            // The channel's topic, with or without a leader: it's the line beside # name in the header (12/11).
            Text("Assunto do canal").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.top, Space.xxs)
            TextBox("Ex.: pautas da semana", text: $about, minHeight: 60, accessibilityLabel: "Assunto do canal")
        }
        .onAppear { roles = conversation.team?.roles ?? [:]; about = conversation.team?.about ?? "" }
        // Saved as you leave (Pronto, or closing): one way out instead of a Salvar next to a Pronto (Alex, 22/10).
        .onDisappear { if roles != (conversation.team?.roles ?? [:]) && conversation.leaderBotId != nil || about != (conversation.team?.about ?? "") { save() } }
        .onChange(of: conversation.team) { _, t in roles = t?.roles ?? [:]; about = t?.about ?? "" }
    }

    private func save() { model.setTeam(conversation, leader: conversation.leaderBotId, roles: roles, about: about) }
}

/// The task board: to do, doing, done; who has each task.
struct TeamBoard: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    @State private var newTask = ""
    @State private var showDone = false
    /// Picking several tasks: Mover para… and Apagar, with the pile and Desfazer; "Limpar feitas" starts with the done
    /// ones picked (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    private static let columns: [(id: String, label: String)] = [("todo", "A fazer"), ("doing", "Fazendo"), ("done", "Feito")]

    var body: some View {
        let tasks = bulk.visible(model.teamItems(conversation.id, kind: "task"))
        let doneOnes = tasks.filter { $0.status == "done" }
        VStack(alignment: .leading, spacing: Space.sm) {
            if tasks.count > 1 {
                HStack(spacing: Space.xs) {
                    BulkHeader(bulk, title: "Quadro", count: tasks.count,
                               destroy: BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(tasks) })
                    if !bulk.active && doneOnes.count > 1 {
                        Button("Limpar feitas (\(doneOnes.count))") {
                            withAnimation(Motion.spring) { showDone = true; bulk.start(with: Set(doneOnes.map(\.id))) }
                        }
                        .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    }
                }
            }
            UndoStackToast(bulk)
            HStack(spacing: Space.xs) {
                FloatingField("Nova tarefa", text: $newTask, limit: 400, onSubmit: add)
                Button("Adicionar", action: add).buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    .disabled(newTask.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            if !tasks.isEmpty {
                // How far the team is: "3 de 7 feitas", with a bar that fills.
                let done = tasks.filter { $0.status == "done" }.count
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(done) de \(tasks.count) feitas").textStyle(.caption).monospacedDigit().foregroundStyle(Color.textMuted)
                        .contentTransition(.numericText())
                    GeometryReader { g in
                        Capsule().fill(Color.surfaceHover)
                            .overlay(alignment: .leading) {
                                Capsule().fill(Color.success).frame(width: g.size.width * CGFloat(done) / CGFloat(max(1, tasks.count)))
                            }
                    }
                    .frame(height: 4)
                }
                .motion(Motion.spring, value: done)
                .accessibilityElement(children: .combine)
            }
            if tasks.isEmpty {
                // The same empty state as the knowledge base next to it, not a grey sentence (Iago, approved by Alex 26/10).
                EmptyState("Nenhuma tarefa ainda", line: "O líder monta o quadro quando você passa um trabalho para a equipe.", compact: true)
            }
            ForEach(Self.columns, id: \.id) { col in
                let list = tasks.filter { $0.status == col.id }
                if !list.isEmpty {
                    if col.id == "done" {
                        Button { withAnimation(.easeOut(duration: Motion.fast)) { showDone.toggle() } } label: {
                            // One arrow that turns, as in the other sections (it swapped symbols, with no animation).
                            Label { Text("\(col.label) (\(list.count))") } icon: { Image(systemName: "chevron.right").rotationEffect(.degrees(showDone ? 90 : 0)) }
                                .textStyle(.caption).foregroundStyle(Color.textSubtle)
                        }
                        .buttonStyle(.plain)
                    } else {
                        Text("\(col.label) (\(list.count))").textStyle(.caption).foregroundStyle(Color.textSubtle)
                    }
                    if col.id != "done" || showDone {
                        ForEach(list) { t in
                            TaskRow(item: t, conversation: conversation, picking: bulk.active)
                                .bulkRow(t.id, in: bulk, label: t.title)
                        }
                    }
                }
            }
            BulkActionBar(bulk, actions: [
                BulkAction("Mover para…", menu: Self.columns.map { col in (col.label, { moveSelected(tasks, to: col.id) }) }),
                BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(tasks) },
            ])
        }
        .bulkList(bulk)
        .onChange(of: Self.columns.flatMap { col in tasks.filter { $0.status == col.id && (col.id != "done" || showDone) }.map(\.id) }, initial: true) { _, ids in bulk.order = ids }
        .onDisappear { bulk.finishBatch() }
    }

    /// Moved now; Desfazer puts each back where it was.
    private func moveSelected(_ tasks: [TeamItem], to status: String) {
        let picked = tasks.filter { bulk.isSelected($0.id) }
        for t in picked where t.status != status { var i = t; i.status = status; model.updateTeamItem(i) }
        let label = Self.columns.first { $0.id == status }?.label ?? status
        bulk.applied(picked.map(\.id), label: picked.count == 1 ? "1 tarefa em \(label)" : "\(picked.count) tarefas em \(label)", titles: picked.map(\.title)) { _ in
            for t in picked { model.updateTeamItem(t) }
        }
    }

    private func deleteSelected(_ tasks: [TeamItem]) {
        let picked = tasks.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 tarefa apagada" : "\(picked.count) tarefas apagadas",
                    titles: picked.map(\.title)) { ids in await model.deleteTeamItems(ids) }
    }

    private func add() {
        model.addTeamItem(conversation.id, kind: "task", title: newTask)
        newTask = ""
    }
}

private struct TaskRow: View {
    @Environment(AppModel.self) private var model
    let item: TeamItem
    let conversation: Conversation
    /// While picking several, the selection circle takes the place of the status one (Bento's spec).
    var picking: Bool = false
    @State private var choosing = false
    @State private var confirmDelete = false
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let who = item.assigneeBotId.flatMap { model.bots[$0] }
        let done = item.status == "done"
        HStack(alignment: .top, spacing: Space.sm) {
            if !picking {
            Button { move(done ? "todo" : item.status == "doing" ? "done" : "doing") } label: {
                AnimatedCheck(done: done, doing: item.status == "doing", size: 18)
                    .frame(width: 24, height: 24).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .sensoryFeedback(.success, trigger: done) { _, now in now && Haptics.on }   // only with Ajustes › Retorno tátil on
            .accessibilityLabel(done ? "Feita. Reabrir" : item.status == "doing" ? "Fazendo. Marcar como feita" : "A fazer. Começar")
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).textStyle(.small).foregroundStyle(done ? Color.textMuted : Color.text)
                    .modifier(StrikeThrough(done))
                    .animation(.easeOut(duration: 0.3), value: done)
                if !item.body.isEmpty { Text(item.body).textStyle(.caption).foregroundStyle(Color.textSubtle).lineLimit(3) }
            }
            Spacer(minLength: Space.xs)
            // Who has it: their mascot (it pops in when it changes); a tap picks someone else.
            Button { choosing = true } label: {
                ZStack {
                    if let who {
                        BotAvatar(name: who.name, seed: who.avatarSeed, size: 22, photo: who.avatarUrl)
                            .id(who.id)
                            .transition(.pop(scale: 0.3, reduce: reduce))
                    } else {
                        Circle().strokeBorder(Color.textSubtle, style: StrokeStyle(lineWidth: 1.2, dash: [3, 2]))
                            .overlay(Image(systemName: "plus").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.textMuted))
                            .frame(width: 22, height: 22)
                            .transition(.opacity)
                    }
                }
                .frame(width: 24, height: 24).contentShape(Circle())
                .motion(.spring(response: 0.35, dampingFraction: 0.55), value: who?.id)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(who.map { "Com \($0.name). Trocar" } ?? "Ninguém. Escolher quem cuida")
            .popover(isPresented: $choosing, arrowEdge: Self.pickerEdge) {
                AssigneePicker(members: model.members(conversation), chosen: item.assigneeBotId) { id in
                    var i = item; i.assigneeBotId = id; model.updateTeamItem(i)
                    choosing = false
                }
                .presentationCompactAdaptation(.popover)
            }
        }
        .padding(.vertical, Space.xxs)
        .contentShape(Rectangle())
        .contextMenu {
            Section("Situação") {
                Button("A fazer") { move("todo") }
                Button("Fazendo") { move("doing") }
                Button("Feito") { move("done") }
            }
            // Pasted in any chat, the Bot reads the task (botd: resolvePastedIds).
            Button("Copiar ID da tarefa") { Platform.copy(String(item.id.prefix(6))) }
            Button("Apagar tarefa…", role: .destructive) { confirmDelete = true }
        }
        .confirmSheet("Apagar a tarefa “\(item.title)”?", isPresented: $confirmDelete,
                      message: "Ela sai do quadro da equipe para todos os Bots.", action: "Apagar") { model.deleteTeamItem(item) }
    }

    private func move(_ status: String) { var i = item; i.status = status; model.updateTeamItem(i) }

    /// Mac: beside the avatar. iPhone: under it (beside, it would leave the screen).
    #if os(macOS)
    private static let pickerEdge: Edge = .leading
    #else
    private static let pickerEdge: Edge = .top
    #endif
}

/// "Com quem": the team's Bots with their mascots; the one who has the task is checked.
private struct AssigneePicker: View {
    let members: [Bot]
    let chosen: String?
    let choose: (String?) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Com quem").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.horizontal, Space.sm).padding(.top, Space.xs)
            row(nil, name: "Ninguém") { Circle().strokeBorder(Color.textSubtle, style: StrokeStyle(lineWidth: 1.2, dash: [3, 2])).frame(width: 24, height: 24) }
            ForEach(members) { b in
                row(b.id, name: b.name) { Mascot(seed: b.avatarSeed, size: 24) }
            }
        }
        .padding(Space.xs)
        .frame(width: 220)
    }

    private func row<I: View>(_ id: String?, name: String, @ViewBuilder icon: () -> I) -> some View {
        Button { choose(id) } label: {
            HStack(spacing: Space.sm) {
                icon()
                Text(name).textStyle(.small).foregroundStyle(Color.text)
                Spacer()
                if chosen == id { Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(Color.accent) }   // the app's blue, not the Mac's highlight colour
            }
            .padding(.horizontal, Space.sm).frame(height: 34)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(chosen == id ? .isSelected : [])
    }
}

/// The knowledge base: what the team should remember. Tap a note to read or fix it.
struct TeamKnowledge: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    @State private var editing: TeamItem?
    @State private var adding = false

    var body: some View {
        let notes = model.teamItems(conversation.id, kind: "note").reversed()
        VStack(alignment: .leading, spacing: Space.xs) {
            if notes.isEmpty {
                EmptyState("Nenhuma nota ainda", line: "Os Bots guardam aqui decisões, links e como as coisas são feitas; você também pode escrever.", compact: true)
            }
            ForEach(Array(notes)) { n in
                Button { editing = n } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(n.title).textStyle(.small).foregroundStyle(Color.text).lineLimit(1)
                            Spacer(minLength: Space.xs)
                            if let b = n.authorBotId.flatMap({ model.bots[$0] }) { Text(b.name).textStyle(.caption).foregroundStyle(Color.textSubtle) }
                        }
                        if !n.body.isEmpty { Text(n.body).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2) }
                    }
                    .padding(.vertical, Space.xxs).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            Button { adding = true } label: { Label("Nova nota", systemImage: "plus") }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm)).padding(.top, Space.xxs)
        }
        .sheet(item: $editing) { n in NoteEditor(note: n, conversation: conversation) }
        .sheet(isPresented: $adding) { NoteEditor(note: nil, conversation: conversation) }
    }
}

struct NoteEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let note: TeamItem?
    let conversation: Conversation
    @State private var title = ""
    @State private var body_ = ""
    @State private var confirmDelete = false

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text(note == nil ? "Nova nota" : "Nota").textStyle(.title).foregroundStyle(Color.text)
            FloatingField("Título", text: $title, limit: 400, autofocus: note == nil)
            TextBox("O que a equipe precisa saber", text: $body_, minHeight: 180, accessibilityLabel: "Texto da nota")
            HStack {
                if let note {
                    Button("Apagar", role: .destructive) { confirmDelete = true }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                        .confirmSheet("Apagar a nota “\(note.title)”?", isPresented: $confirmDelete,
                                      message: "Os Bots da equipe deixam de consultá-la.", action: "Apagar") { model.deleteTeamItem(note); dismiss() }
                }
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                Button("Salvar") {
                    if var n = note { n.title = String(title.prefix(400)); n.body = body_; model.updateTeamItem(n) }
                    else { model.addTeamItem(conversation.id, kind: "note", title: title, body: body_) }
                    dismiss()
                }
                .buttonStyle(BotButtonStyle(.primary, size: .sm))
                .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(Space.lg)
        #if os(macOS)
        .frame(width: 460)
        #endif
        .onAppear { title = note?.title ?? ""; body_ = note?.body ?? "" }
    }
}

/// "Regras da equipe": what every Bot here follows ("cada um fala na sua vez", "respostas curtas").
struct GroupRules: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    @State private var text = ""
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            TextBox("Ex.: cada um fala na sua vez; respostas curtas; nada é publicado sem mim", text: $text, minHeight: 140, limit: 2000,
                    accessibilityLabel: "Regras da equipe")
            Text("Todos os Bots desta equipe seguem estas regras. Salvo quando você fecha.").textStyle(.caption).foregroundStyle(Color.textSubtle)
        }
        .onAppear { text = conversation.team?.rules ?? "" }
        // Saved as you leave: one way out (Pronto) instead of a Salvar next to it (Alex, 22/10).
        .onDisappear { if text.trimmingCharacters(in: .whitespacesAndNewlines) != (conversation.team?.rules ?? "") { model.setGroupRules(conversation, text) } }
        .onChange(of: conversation.team?.rules) { _, r in text = r ?? "" }
    }
}

/// Ajustes › Memórias: every Bot's memory in one place, to fix or remove; and a line to teach all of
/// them at once (it goes to your main Bot's memory, which every Bot reads). One block per Bot, closed
/// (the main Bot's open); each memory two lines, with edit and delete on hover (it was a wall of text).
struct WhatBotsKnow: View {
    @Environment(AppModel.self) private var model
    @State private var newFact = ""
    @State private var search = ""
    @State private var open: Set<String> = []
    /// You opened or closed one: from then on only `open` decides (the main Bot's starts open, and
    /// closing it used to put it right back, so it never closed — Alex, 20/10).
    @State private var touched = false
    @State private var editing: Memory?
    @State private var editText = ""
    @State private var deleting: Memory?
    /// Picking several memories (any Bots'): Todas and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    var body: some View {
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        let byBot = Dictionary(grouping: model.memories.values.filter { $0.kind != "summary" && !bulk.pending.contains($0.id) && (q.isEmpty || $0.text.lowercased().contains(q)) }, by: \.botId)
            .compactMap { id, list in model.bots[id].map { ($0, list.sorted { $0.createdAt < $1.createdAt }) } }
            .sorted { ($0.0.id == model.primaryBot?.id ? 0 : 1, $0.0.name) < ($1.0.id == model.primaryBot?.id ? 0 : 1, $1.0.name) }
        let shown = openMemories(byBot, searching: !q.isEmpty)
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("Ensinar a todos os Bots") {
                HStack(spacing: Space.xs) {
                    TextField("Ex.: prefiro respostas curtas", text: $newFact).modifier(QuietField())
                        .onSubmit(teach)
                    Button("Ensinar", action: teach).buttonStyle(.settingsLink)
                        .disabled(newFact.trimmingCharacters(in: .whitespaces).isEmpty || model.primaryBot == nil)
                }
                .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
            }
            VStack(alignment: .leading, spacing: Space.xs) {
                HStack {
                    Text("O que cada Bot guardou").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                    Spacer()
                    HStack(spacing: Space.xxs) {
                        Image(systemName: "magnifyingglass").foregroundStyle(Color.textSubtle)
                        TextField("Buscar", text: $search).textFieldStyle(.plain).frame(width: 160)
                    }
                    .textStyle(.small)
                    .padding(.horizontal, Space.sm).frame(height: 26)
                    .background(Capsule().fill(Color.surface))
                    .overlay(Capsule().stroke(Color.border.opacity(0.6), lineWidth: 1))
                }
                .padding(.leading, Space.xs)
                if !shown.isEmpty || bulk.batch != nil {
                    BulkHeader(bulk, title: "Memórias abertas", count: shown.count,
                               destroy: BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(shown) })
                        .padding(.leading, Space.xs)
                    UndoStackToast(bulk)
                }
                if byBot.isEmpty {
                    if q.isEmpty { EmptyState("Nenhuma memória ainda", line: "Os Bots ainda não guardaram nada sobre você.") }
                    else { Text("Nenhuma memória com “\(search)”.").textStyle(.small).foregroundStyle(Color.textMuted).padding(.leading, Space.xs) }
                }
                ForEach(byBot, id: \.0.id) { bot, list in
                    let isOpen = !q.isEmpty || open.contains(bot.id) || (!touched && bot.id == model.primaryBot?.id)
                    VStack(alignment: .leading, spacing: 0) {
                        Button {
                            withAnimation(.easeOut(duration: Motion.fast)) {
                                if !touched, let main = model.primaryBot?.id { open.insert(main) }
                                touched = true
                                if open.contains(bot.id) { open.remove(bot.id) } else { open.insert(bot.id) }
                            }
                        } label: {
                            HStack(spacing: Space.sm) {
                                BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 22, photo: bot.avatarUrl)
                                Text(bot.name).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                                if bot.id == model.primaryBot?.id {
                                    Text("vale para todos").textStyle(.caption).foregroundStyle(Color.textSubtle)
                                }
                                Spacer()
                                Text("\(list.count)").textStyle(.small).foregroundStyle(Color.textSubtle).monospacedDigit()
                                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                                    .rotationEffect(.degrees(isOpen ? 90 : 0))
                            }
                            .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if isOpen {
                            ForEach(list) { m in
                                Rectangle().fill(Color.border.opacity(0.5)).frame(height: 1).padding(.leading, Space.md)
                                MemoryRow(memory: m, editing: editing?.id == m.id, editText: $editText,
                                          edit: { editing = m; editText = m.text },
                                          save: { model.editMemory(m, text: editText); editing = nil },
                                          cancel: { editing = nil },
                                          delete: { deleting = m })
                                    .bulkRow(m.id, in: bulk, label: m.text)
                            }
                        }
                    }
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.settingsCard))
                    .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
                }
                BulkActionBar(bulk, actions: [
                    BulkAction("Todas") { bulk.selectAll() },
                    BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(shown) },
                ])
            }
            .bulkList(bulk)
            .onChange(of: shown.map(\.id), initial: true) { _, ids in bulk.order = ids }
        }
        .onDisappear { bulk.finishBatch() }
        .confirmSheet(item: $deleting, title: { _ in "Apagar esta memória?" }, message: { "“\($0.text)”. \(model.bots[$0.botId]?.name ?? "O Bot") deixa de saber disso." },
                      action: { _ in "Apagar" }) { model.deleteMemory($0.id) }
    }

    /// The memories in the open blocks, in order: what can be picked.
    private func openMemories(_ byBot: [(Bot, [Memory])], searching: Bool) -> [Memory] {
        var out: [Memory] = []
        for (bot, list) in byBot where searching || open.contains(bot.id) || (!touched && bot.id == model.primaryBot?.id) { out += list }
        return out
    }

    private func deleteSelected(_ shown: [Memory]) {
        let picked = shown.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 memória apagada" : "\(picked.count) memórias apagadas",
                    titles: picked.map(\.text)) { ids in await model.deleteMemories(ids) }
    }

    private func teach() {
        guard let main = model.primaryBot else { return }
        model.addMemory(main.id, kind: "preference", text: newFact)
        newFact = ""
    }
}

/// One memory: two lines (a click shows it all), edit and delete as icons on hover.
private struct MemoryRow: View {
    let memory: Memory
    let editing: Bool
    @Binding var editText: String
    let edit: () -> Void
    let save: () -> Void
    let cancel: () -> Void
    let delete: () -> Void
    @State private var hover = false
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver   // hover-only actions stay reachable
    @State private var whole = false

    var body: some View {
        HStack(alignment: .top, spacing: Space.sm) {
            if editing {
                TextField("", text: $editText, axis: .vertical).modifier(QuietField()).lineLimit(1...6)
                    .onSubmit(save)
                    #if os(macOS)
                    .onExitCommand(perform: cancel)
                    #endif
                Button("Salvar", action: save).buttonStyle(BotButtonStyle(.primary, size: .sm))
                    .disabled(editText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            } else {
                Text(memory.text).textStyle(.small).foregroundStyle(Color.text)
                    .lineLimit(whole ? nil : 2).fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture { whole.toggle() }
                    .accessibilityAction(named: whole ? "Mostrar menos" : "Mostrar tudo") { whole.toggle() }
                HStack(spacing: Space.xxs) {
                    icon("pencil", "Editar", edit)
                    icon("trash", "Apagar", delete)
                }
                .opacity(hover || voiceOver ? 1 : 0)
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .background(hover && !editing ? Color.surface2.opacity(0.5) : .clear)
        .onHover { hover = $0 }
    }

    private func icon(_ symbol: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Color.textMuted).frame(width: 24, height: 22) }
            .buttonStyle(.plain).help(label).accessibilityLabel(label)
    }
}

/// Ajustes › Biblioteca de habilidades: the ones every Bot uses (Bots can't change or remove them),
/// and each Bot's own, with a way to put one in the library.
/// Ajustes › Bots › Habilidades, laid out like Memórias (Alex, 20/10: a flat list of 67 "/slug slug ·
/// Bot  Pôr na biblioteca  Apagar" rows was "ridículo"): a search, the library (every Bot uses it) on top,
/// then one closed block per Bot with its mascot and count; each skill on one line, its command and
/// what it's for, with its actions as icons on hover.
struct SkillLibrary: View {
    @Environment(AppModel.self) private var model
    @State private var deleting: Skill?
    @State private var query = ""
    @State private var open: Set<String> = []
    /// Picking several skills (library or any Bot's): Exportar and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let all = model.skills.values.filter { $0.connectorId == nil && !bulk.pending.contains($0.id) }
            .filter { q.isEmpty || $0.slug.lowercased().contains(q) || $0.name.lowercased().contains(q) || $0.whenToUse.lowercased().contains(q) }
            .sorted { $0.slug < $1.slug }
        let library = all.filter { $0.botId == nil }
        let byBot = Dictionary(grouping: all.filter { $0.botId != nil }, by: { $0.botId! })
            .compactMap { id, list in model.bots[id].map { ($0, list) } }
            .sorted { $0.0.name < $1.0.name }
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.xs) {
                Image(systemName: "magnifyingglass").font(.system(size: 12)).foregroundStyle(Color.textSubtle)
                TextField("Buscar habilidades", text: $query).textFieldStyle(.plain).textStyle(.small)
            }
            .padding(.horizontal, Space.sm).frame(height: 30)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
            let shown = openSkills(library, byBot, searching: !q.isEmpty)
            if !shown.isEmpty || bulk.batch != nil {
                BulkHeader(bulk, title: "Habilidades abertas", count: shown.count,
                           destroy: BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(shown) })
                UndoStackToast(bulk)
            }
            block(id: "library", header: AnyView(
                HStack(spacing: Space.sm) {
                    Image(systemName: "books.vertical").font(.system(size: 13)).foregroundStyle(Color.textMuted).frame(width: 22)
                    Text("Biblioteca").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                    Text("todos os Bots usam").textStyle(.caption).foregroundStyle(Color.textSubtle)
                }), list: library, empty: "Nenhuma ainda. Ponha aqui as que valem para todos.", q: q)
            ForEach(byBot, id: \.0.id) { bot, list in
                block(id: bot.id, header: AnyView(
                    HStack(spacing: Space.sm) {
                        BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 22, photo: bot.avatarUrl)
                        Text(bot.name).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                    }), list: list, empty: nil, q: q)
            }
            if all.isEmpty && !q.isEmpty { Text("Nenhuma habilidade com esse nome.").textStyle(.small).foregroundStyle(Color.textMuted) }
            BulkActionBar(bulk, actions: [
                BulkAction("Exportar") { export(shown) },
                BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(shown) },
            ])
        }
        .bulkList(bulk)
        .onChange(of: openSkills(library, byBot, searching: !q.isEmpty).map(\.id), initial: true) { _, ids in bulk.order = ids }
        .onDisappear { bulk.finishBatch() }
        .confirmSheet(item: $deleting, title: { "Apagar a habilidade /\($0.slug)?" }, message: { "\($0.name). Nenhum Bot vai saber mais fazer isso pelo /\($0.slug)." },
                      action: { _ in "Apagar" }) { model.deleteSkill($0) }
    }

    /// The skills in the open blocks, in order: what can be picked.
    private func openSkills(_ library: [Skill], _ byBot: [(Bot, [Skill])], searching: Bool) -> [Skill] {
        var out = (searching || open.contains("library") || library.count <= 5) ? library : []
        for (bot, list) in byBot where searching || open.contains(bot.id) { out += list }
        return out
    }

    private func deleteSelected(_ shown: [Skill]) {
        let picked = shown.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 habilidade apagada" : "\(picked.count) habilidades apagadas",
                    titles: picked.map { "/\($0.slug)" }) { ids in await model.deleteSkills(ids) }
    }

    /// The picked ones in one .bots file (named after the first one's Bot, or your main Bot for the library's).
    private func export(_ shown: [Skill]) {
        let picked = shown.filter { bulk.isSelected($0.id) }
        guard let owner = picked.first?.botId ?? model.primaryBot?.id, let url = model.skillsFile(of: owner, picked) else { return }
        #if os(macOS)
        let panel = NSSavePanel()
        panel.nameFieldStringValue = url.lastPathComponent
        panel.allowedContentTypes = [.init(filenameExtension: "bots") ?? .data]
        if panel.runModal() == .OK, let dest = panel.url {
            try? FileManager.default.removeItem(at: dest)
            try? FileManager.default.copyItem(at: url, to: dest)
        }
        #endif
        withAnimation(Motion.spring) { bulk.clear() }
    }

    @ViewBuilder private func block(id: String, header: AnyView, list: [Skill], empty: String?, q: String) -> some View {
        if !list.isEmpty || (empty != nil && q.isEmpty) {
            let isOpen = !q.isEmpty || open.contains(id) || (id == "library" && list.count <= 5)
            VStack(alignment: .leading, spacing: 0) {
                Button {
                    withAnimation(.easeOut(duration: Motion.fast)) { if open.contains(id) { open.remove(id) } else { open.insert(id) } }
                } label: {
                    HStack(spacing: Space.sm) {
                        header
                        Spacer()
                        Text("\(list.count)").textStyle(.small).foregroundStyle(Color.textSubtle).monospacedDigit()
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                            .rotationEffect(.degrees(isOpen ? 90 : 0))
                    }
                    .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if isOpen {
                    if list.isEmpty, let empty {
                        Text(empty).textStyle(.small).foregroundStyle(Color.textMuted).padding(.horizontal, Space.md).padding(.bottom, Space.sm)
                    }
                    ForEach(list) { sk in
                        Rectangle().fill(Color.border.opacity(0.5)).frame(height: 1).padding(.leading, Space.md)
                        SkillRow(skill: sk, inLibrary: sk.botId == nil,
                                 toLibrary: { model.setSkillOwner(sk, nil) }, delete: { deleting = sk })
                            .bulkRow(sk.id, in: bulk, label: "/\(sk.slug): \(sk.name)")
                    }
                }
            }
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.settingsCard))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
        }
    }
}

/// One skill: its command and what it's for on one line; "Pôr na biblioteca" and "Apagar" as icons on hover.
private struct SkillRow: View {
    let skill: Skill
    let inLibrary: Bool
    let toLibrary: () -> Void
    let delete: () -> Void
    @State private var hover = false
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver   // hover-only actions stay reachable
    var body: some View {
        HStack(spacing: Space.sm) {
            Text("/\(skill.slug)").font(.system(size: TypeToken.small.size, weight: .semibold, design: .monospaced)).foregroundStyle(Color.text)
            Text(skill.whenToUse.isEmpty ? skill.name : skill.whenToUse).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            Spacer(minLength: Space.xs)
            HStack(spacing: 2) {
                if !inLibrary {
                    IconButton("books.vertical", label: "Pôr na biblioteca (todos os Bots usam)", size: 24, action: toLibrary)
                }
                IconButton("trash", label: "Apagar", size: 24, action: delete)
            }
            .opacity(hover || voiceOver ? 1 : 0)
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.xs + 2)
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .help(skill.name)
    }
}

/// "Agora" in the team chat's top bar, where the gallery button was (the Biblioteca is the gallery): who's working,
/// waiting for you or for a teammate, at a glance; a click lists each member with its step, time and task. It used to
/// be a section of the panel, repeating the members listed right under it (Alex, 28/10).
struct TeamNowButton: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    /// Opens a member's own chat (the Mac selects it; the iPhone navigates to it).
    let openChat: (String) -> Void
    @State private var open = false

    var body: some View {
        let all = model.teamNow(conversation)
        let working = all.filter { $0.kind == .working }
        let waitingYou = all.contains { $0.kind == .waitingYou }
        let label = waitingYou ? "Esperando você" : !working.isEmpty ? "\(working.count) trabalhando"
            : all.contains { $0.kind == .waitingBot } ? "Esperando" : all.contains { $0.kind == .queued } ? "Na fila" : nil
        Button { open.toggle() } label: {
            HStack(spacing: Space.xs) {
                if let label {
                    ZStack(alignment: .leading) {
                        ForEach(Array(working.prefix(3).enumerated()).reversed(), id: \.offset) { i, m in
                            Mascot(seed: m.bot.avatarSeed, size: 18, blinks: true, busy: true)
                                .background(Circle().fill(Color.bg).padding(-1.5)).offset(x: CGFloat(i) * 12)
                        }
                    }
                    .frame(width: working.isEmpty ? 0 : 18 + CGFloat(min(working.count, 3) - 1) * 12, alignment: .leading)
                    Circle().fill(waitingYou ? Color.warning : working.isEmpty ? Color.link : Color.success).frame(width: 6, height: 6)
                    Text(label).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                } else {
                    Image(systemName: "person.3").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.textMuted)
                }
            }
            // 32 like the other round buttons of the header's top row (10/11).
            .padding(.horizontal, label == nil ? 0 : Space.sm).frame(minWidth: 32, minHeight: 32)
            .background(Capsule().fill(label == nil ? Color.clear : Color.surface2))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .help("Quem está fazendo o quê agora")
        .accessibilityLabel(label.map { "Equipe: \($0)" } ?? "Equipe: ninguém trabalhando")
        .popover(isPresented: $open, arrowEdge: .bottom) {
            TeamNowList(conversation: conversation) { open = false; openChat($0) }.frame(width: 340).solidPopover()
                #if os(iOS)
                .presentationCompactAdaptation(.popover)
                #endif
        }
    }
}

/// One line per member at work, in a queue or waiting: its face, its name and what it's doing (and since when);
/// the free ones together at the end, by face and name (Alex, 28/10: two lines and the board's icon on each
/// was too much). A click opens that member's own chat.
struct TeamNowList: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    var open: (String) -> Void = { _ in }

    var body: some View {
        let all = model.teamNow(conversation)
        let busy = all.filter { $0.kind != .free }
        let free = all.filter { $0.kind == .free }
        VStack(alignment: .leading, spacing: 0) {
            Text("Agora").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                .padding(.horizontal, Space.md).padding(.top, Space.md).padding(.bottom, Space.xs)
            ForEach(busy) { m in
                Button { go(m.bot.id) } label: {
                    TimelineView(.periodic(from: .now, by: 30)) { ctx in
                        HStack(spacing: Space.sm) {
                            BotAvatar(name: m.bot.name, seed: m.bot.avatarSeed, size: 20, state: m.kind == .working ? .working : .idle, photo: m.bot.avatarUrl)
                            Text(m.bot.name).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1).layoutPriority(1)
                            // What it's doing, its task on the board when that says more ("Esperando Otto · Montar os selects").
                            Text([m.state, m.kind == .working ? nil : m.task].compactMap { $0 }.joined(separator: " · "))
                                .textStyle(.small).foregroundStyle(m.kind == .working ? Color.textMuted : Self.tint(m.kind)).lineLimit(1)
                            Spacer(minLength: Space.xs)
                            if m.kind == .working, let since = m.since {
                                Text(TypingIndicator.elapsedText(since, ctx.date).trimmingCharacters(in: CharacterSet(charactersIn: " ·")))
                                    .textStyle(.caption).foregroundStyle(Color.textSubtle).monospacedDigit()
                            }
                        }
                    }
                    .padding(.horizontal, Space.md).frame(height: 32).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(m.task.map { "\(m.bot.name): \($0)" } ?? "Abrir a conversa de \(m.bot.name)")
            }
            if !free.isEmpty {
                if !busy.isEmpty { Divider().padding(.horizontal, Space.md).padding(.vertical, Space.xs) }
                FlowRow(spacing: Space.sm) {
                    Text(busy.isEmpty ? "Todos livres" : "Livres").textStyle(.small).foregroundStyle(Color.textSubtle)
                    ForEach(free) { m in
                        Button { go(m.bot.id) } label: {
                            HStack(spacing: 4) {
                                BotAvatar(name: m.bot.name, seed: m.bot.avatarSeed, size: 16, photo: m.bot.avatarUrl)
                                Text(m.bot.name).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                        }
                        .buttonStyle(.plain)
                        .help(m.task.map { "\(m.bot.name): \($0)" } ?? "Abrir a conversa de \(m.bot.name)")
                    }
                }
                .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
            }
        }
        .padding(.bottom, Space.sm)
    }

    private func go(_ botId: String) {
        if let d = model.directConversation(of: botId) { open(d.id) }
    }

    static func tint(_ k: AppModel.MemberNow.Kind) -> Color {
        switch k { case .working: Color.success; case .waitingYou: Color.warning; case .waitingBot: Color.link; case .queued: Color.textMuted; case .free: Color.textSubtle }
    }
}

