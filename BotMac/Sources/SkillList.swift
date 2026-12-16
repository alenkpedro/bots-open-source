// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A Bot's saved skills in its details/profile: name, "/slug", what it's for; remove one.
struct SkillList: View {
    @Environment(AppModel.self) private var model
    let botId: String
    @State private var confirm: Skill?
    @State private var showApps = false
    /// Picking several: Exportar (a .bots with just those) and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    var body: some View {
        let all = bulk.visible(model.skills(for: botId))
        // The Bot's own first; the ones that came with connected apps (the same for every Bot) folded below.
        let own = all.filter { $0.connectorId == nil }, fromApps = all.filter { $0.connectorId != nil }
        VStack(alignment: .leading, spacing: Space.xs) {
            if all.count > 1 {
                BulkHeader(bulk, title: "Habilidades", count: all.count,
                           destroy: BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(all) })
            }
            UndoStackToast(bulk)
            if own.isEmpty {
                EmptyState("Nenhuma habilidade ainda", line: "Depois de uma tarefa de vários passos, o Bot oferece salvar como habilidade; aí é só digitar /nome.", compact: true)
            }
            rows(own)
            if !fromApps.isEmpty {
                Button { withAnimation(.easeOut(duration: Motion.fast)) { showApps.toggle() } } label: {
                    HStack(spacing: Space.xs) {
                        Text("Dos apps conectados (\(fromApps.count))").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted)
                        // One glyph that turns (⌄ to ⌃), so it moves with the list; swapping symbols cut.
                        Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.textSubtle)
                            .rotationEffect(.degrees(showApps ? 180 : 0))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).padding(.top, own.isEmpty ? 0 : Space.xs)
                if showApps { rows(fromApps) }
            }
            BulkActionBar(bulk, actions: [
                BulkAction("Exportar") { export(all) },
                BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(all) },
            ])
        }
        .bulkList(bulk)
        .onChange(of: (own + (showApps ? fromApps : [])).map(\.id), initial: true) { _, ids in bulk.order = ids }
        .onDisappear { bulk.finishBatch() }
        .confirmSheet(item: $confirm, title: { "Apagar /\(model.slug($0))?" }, message: { _ in "O Bot deixa de saber fazer isso por esse atalho." },
                      action: { _ in "Apagar" }) { model.deleteSkill($0) }
    }

    @ViewBuilder private func rows(_ list: [Skill]) -> some View {
            ForEach(list) { s in
                HStack(alignment: .top, spacing: Space.sm) {
                    Image(systemName: "sparkles").foregroundStyle(Color.textMuted).frame(width: 18)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("/\(model.slug(s))").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text(s.whenToUse.isEmpty ? s.name : "\(s.name) · \(s.whenToUse)").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                        if let app = s.connectorId.flatMap({ model.connectors[$0]?.displayName }) {
                            Text("Veio com \(app)").textStyle(.caption).foregroundStyle(Color.textSubtle)
                        }
                    }
                    Spacer(minLength: 0)
                    if !bulk.active {
                        // The kit's round button at the glyph's size: a bare glyph had no hover and no press (review, 09/11).
                        IconButton("trash", label: "Apagar", size: 28) { confirm = s }
                            .accessibilityLabel("Apagar a habilidade \(s.name)")
                    }
                }
                .bulkRow(s.id, in: bulk, label: "/\(model.slug(s)): \(s.name)")
            }
    }

    private func deleteSelected(_ all: [Skill]) {
        let picked = all.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 habilidade apagada" : "\(picked.count) habilidades apagadas",
                    titles: picked.map { "/\(model.slug($0))" }) { ids in await model.deleteSkills(ids) }
    }

    /// The picked ones in a .bots file, like exporting a Bot but with just these skills.
    private func export(_ all: [Skill]) {
        let picked = all.filter { bulk.isSelected($0.id) }
        guard !picked.isEmpty, let url = model.skillsFile(of: botId, picked) else { return }
        #if os(macOS)
        let panel = NSSavePanel()
        panel.nameFieldStringValue = url.lastPathComponent
        panel.allowedContentTypes = [.init(filenameExtension: "bots") ?? .data]
        if panel.runModal() == .OK, let dest = panel.url {
            try? FileManager.default.removeItem(at: dest)
            try? FileManager.default.copyItem(at: url, to: dest)
        }
        #else
        // The share sheet, as the pages' PDF (PagesModel).
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        var top = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController
        while let next = top?.presentedViewController { top = next }
        sheet.popoverPresentationController?.sourceView = top?.view
        top?.present(sheet, animated: true)
        #endif
        withAnimation(Motion.spring) { bulk.clear() }
    }
}
