// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// What this Bot remembers between conversations: preferences, facts, summaries of past work.
/// The Bot adds lines itself; you can add, and remove anything that's wrong or stale.
struct MemoryList: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    @State private var adding = false
    @State private var newText = ""
    @State private var newKind = "fact"
    @State private var forgetting: Memory?
    /// The memory being rewritten in place, and its new text.
    @State private var editingId: String?
    @State private var editText = ""
    /// Picking several at once, the pile and Desfazer (BotKitUI BulkSelection; Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    private let labels = ["preference": "Preferência", "fact": "Fato", "summary": "Trabalho feito"]
    /// A lesson from one of your corrections is a preference that starts "Lição: " (botd memory.ts).
    private func label(_ m: Memory) -> String { m.text.hasPrefix("Lição: ") ? "Lição" : labels[m.kind] ?? m.kind }
    static func shown(_ m: Memory) -> String { m.text.hasPrefix("Lição: ") ? String(m.text.dropFirst(7)) : m.text }

    var body: some View {
        let all = model.memories(of: bot.id)
        let items = bulk.visible(all)
        VStack(alignment: .leading, spacing: Space.xs) {
            if !all.isEmpty {
                BulkHeader(bulk, title: "Memórias", count: items.count,
                           destroy: BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(items) })
                UndoStackToast(bulk)
            }
            if items.isEmpty && !adding {
                Text("Nada ainda. O Bot guarda aqui o que vale lembrar, e você pode adicionar também.")
                    .textStyle(.small).foregroundStyle(Color.textMuted)
            }
            // Grouped by what it is (Alex, 12/11): lessons from your corrections, preferences and facts, summaries.
            ForEach(Self.groups, id: \.title) { group in
                let rows = items.filter { group.holds($0) }
                if !rows.isEmpty {
                    Text(group.title).textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                        .padding(.top, Space.sm).padding(.leading, Space.xxs).accessibilityAddTraits(.isHeader)
                    ForEach(rows) { m in row(m) }
                }
            }
            BulkActionBar(bulk, actions: [
                BulkAction("Todas") { bulk.selectAll() },
                BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(items) },
            ])
            if adding {
                VStack(alignment: .leading, spacing: Space.xs) {
                    SegmentTabs([("fact", "Fato"), ("preference", "Preferência")], selection: $newKind)
                    // The app's field, like the team's facts, not the system's rounded box (10/11).
                    TextField("Ex.: prefere respostas curtas", text: $newText, axis: .vertical)
                        .modifier(QuietField()).lineLimit(1...4)
                        .onSubmit(save)
                        .accessibilityLabel("Nova memória")
                    HStack {
                        Spacer()
                        Button("Cancelar") { adding = false; newText = "" }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                        Button("Guardar", action: save).buttonStyle(BotButtonStyle(.primary, size: .sm))
                            .disabled(oneLine(newText).isEmpty)
                    }
                }
            } else if !bulk.active {
                Button("Adicionar memória") { adding = true }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
            }
        }
        .bulkList(bulk)
        .onChange(of: items.map(\.id), initial: true) { _, ids in bulk.order = ids }
        // Leaving the screen confirms what's waiting in the pile.
        .onDisappear { bulk.finishBatch() }
        .confirmSheet(item: $forgetting, title: { _ in "Esquecer esta memória?" }, message: { "“\($0.text)”. \(bot.name) deixa de saber disso." },
                      action: { _ in "Esquecer" }) { model.deleteMemory($0.id) }
    }

    private struct MemoryGroup { let title: String; let holds: (Memory) -> Bool }
    private static let groups = [
        MemoryGroup(title: "Lições") { $0.text.hasPrefix("Lição: ") },
        MemoryGroup(title: "Preferências e fatos") { !$0.text.hasPrefix("Lição: ") && $0.kind != "summary" },
        MemoryGroup(title: "Resumos de trabalho") { !$0.text.hasPrefix("Lição: ") && $0.kind == "summary" },
    ]

    @ViewBuilder private func row(_ m: Memory) -> some View {
        if editingId == m.id {
            VStack(alignment: .leading, spacing: Space.xs) {
                TextField("O que \(bot.name) deve lembrar", text: $editText, axis: .vertical)
                    .modifier(QuietField()).lineLimit(1...6)
                    .onSubmit { saveEdit(m) }
                    .accessibilityLabel("Editar memória")
                HStack {
                    Spacer()
                    Button("Cancelar") { editingId = nil }.buttonStyle(BotButtonStyle(.ghost, size: .sm)).keyboardShortcut(.cancelAction)
                    Button("Guardar") { saveEdit(m) }.buttonStyle(BotButtonStyle(.primary, size: .sm))
                        .disabled(oneLine(editText).isEmpty)
                }
            }
            .padding(Space.xs)
            .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface))
        } else {
            HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(label(m)).textStyle(.caption).foregroundStyle(Color.textSubtle)
                    Text(Self.shown(m)).textStyle(.small).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Space.xs)
                if !bulk.active {
                    IconButton("pencil", label: "Editar", size: 28) { editText = Self.shown(m); editingId = m.id }
                        .accessibilityLabel("Editar: \(m.text)")
                    // The kit's round button at the glyph's size: a bare glyph had no hover and no press (review, 09/11).
                    IconButton("trash", label: "Esquecer", size: 28) { forgetting = m }
                        .accessibilityLabel("Esquecer: \(m.text)")
                }
            }
            .padding(Space.xs)
            .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface))
            .bulkRow(m.id, in: bulk, label: "\(label(m)): \(Self.shown(m))")
        }
    }

    /// A lesson keeps its "Lição: " mark, so it stays a lesson after the edit.
    private func saveEdit(_ m: Memory) {
        let text = oneLine(editText)
        guard !text.isEmpty else { return }
        model.editMemory(m, text: m.text.hasPrefix("Lição: ") ? "Lição: \(text)" : text)
        editingId = nil
    }

    /// The picked ones leave the list now and are deleted when the notice goes; Desfazer brings them back.
    private func deleteSelected(_ items: [Memory]) {
        let picked = items.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 memória apagada" : "\(picked.count) memórias apagadas",
                    titles: picked.map(\.text)) { ids in await model.deleteMemories(ids) }
    }

    private func save() {
        model.addMemory(bot.id, kind: newKind, text: newText)
        newText = ""; adding = false
    }
}
