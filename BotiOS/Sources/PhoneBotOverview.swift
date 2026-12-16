// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The pieces of a Bot's profile on the iPhone that follow the Mac's page (Alex, 12/11), as list rows: no tabs and
// no row of action buttons (his decision of 28/10), the same order (what waits for you, what it does, its card,
// memory, activity).

/// A row of the profile: its icon, the title and a line under it, then a value or a state chip; a chevron when it opens.
struct PhoneOverviewRow: View {
    let symbol: String
    let title: String
    var detail: String?
    var value: String?
    var chip: StateChip?
    var tint: Color?
    var opens = true

    var body: some View {
        HStack(spacing: Space.md) {
            RowIcon(symbol, fill: tint.map { $0.opacity(0.16) } ?? Color.surface2, ink: tint ?? Color.text)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).foregroundStyle(Color.text).lineLimit(2)
                if let detail, !detail.isEmpty { Text(detail).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                if let chip { chip.padding(.top, Space.xxs) }
            }
            .layoutPriority(1)
            Spacer(minLength: Space.sm)
            if let value { Text(value).foregroundStyle(Color.textMuted).lineLimit(2).multilineTextAlignment(.trailing) }
            if opens { Chevron() }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// "Esperando você" with its count in amber, the one look it has everywhere.
struct PhoneWaitingHeader: View {
    let count: Int
    var body: some View {
        HStack(spacing: Space.xs) {
            Text("Esperando você")
            Text("\(count)").scaledFont(size: 12, weight: .bold).monospacedDigit().foregroundStyle(Color.bg)
                .padding(.horizontal, 6).frame(minWidth: 20, minHeight: 20).background(Capsule().fill(Color.warning))
        }
    }
}

/// What a Bot knows, grouped (lessons, preferences and facts, summaries): tap to rewrite one, swipe to forget it,
/// and add one of your own. The phone had no way to see it before.
struct PhoneMemoryPage: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    @State private var editing: Memory?
    @State private var adding = false
    @State private var text = ""
    @State private var kind = "fact"

    private struct MemoryGroup { let title: String; let holds: (Memory) -> Bool }
    private static let groups = [
        MemoryGroup(title: "Lições") { $0.text.hasPrefix("Lição: ") },
        MemoryGroup(title: "Preferências e fatos") { !$0.text.hasPrefix("Lição: ") && $0.kind != "summary" },
        MemoryGroup(title: "Resumos de trabalho") { !$0.text.hasPrefix("Lição: ") && $0.kind == "summary" },
    ]
    private static func shown(_ m: Memory) -> String { m.text.hasPrefix("Lição: ") ? String(m.text.dropFirst(7)) : m.text }

    var body: some View {
        let all = model.memories(of: bot.id)
        List {
            if all.isEmpty {
                Section {
                    Text("Nada ainda. \(bot.name) guarda aqui o que vale lembrar entre as conversas, e você pode adicionar também.")
                        .textStyle(.small).foregroundStyle(Color.textMuted)
                }
            }
            ForEach(Self.groups, id: \.title) { group in
                let rows = all.filter { group.holds($0) }
                if !rows.isEmpty {
                    Section(group.title) {
                        ForEach(rows) { m in
                            Button { text = Self.shown(m); editing = m } label: {
                                Text(Self.shown(m)).foregroundStyle(Color.text).multilineTextAlignment(.leading)
                            }
                            .swipeActions { Button("Esquecer", role: .destructive) { model.deleteMemory(m.id) } }
                            .accessibilityHint("Toque para editar")
                        }
                    }
                }
            }
            Section {
                Button { text = ""; kind = "fact"; adding = true } label: {
                    HStack(spacing: Space.md) { RowIcon("plus", ink: Color.link); Text("Adicionar memória").foregroundStyle(Color.link) }
                }
            }
        }
        .settingsPage()
        .navigationTitle("Memória").navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) { m in
            editor(title: "Editar memória", canForget: true, forget: { model.deleteMemory(m.id); editing = nil }) {
                let clean = oneLine(text)
                if !clean.isEmpty { model.editMemory(m, text: m.text.hasPrefix("Lição: ") ? "Lição: \(clean)" : clean) }
                editing = nil
            } cancel: { editing = nil }
        }
        .sheet(isPresented: $adding) {
            editor(title: "Nova memória", canForget: false, forget: {}) {
                model.addMemory(bot.id, kind: kind, text: text); adding = false
            } cancel: { adding = false }
        }
    }

    private func editor(title: String, canForget: Bool, forget: @escaping () -> Void, save: @escaping () -> Void, cancel: @escaping () -> Void) -> some View {
        NavigationStack {
            List {
                if !canForget {
                    Section { SegmentTabs([("fact", "Fato"), ("preference", "Preferência")], selection: $kind) }
                        .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
                Section {
                    TextField("Ex.: prefere respostas curtas", text: $text, axis: .vertical).lineLimit(2...8)
                }
                if canForget {
                    Section {
                        Button("Esquecer", role: .destructive, action: forget)
                    } footer: { Text("\(bot.name) deixa de saber disso.") }
                }
            }
            .settingsPage()
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar", action: cancel) }
                ToolbarItem(placement: .confirmationAction) { Button("Salvar", action: save).disabled(oneLine(text).isEmpty) }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
