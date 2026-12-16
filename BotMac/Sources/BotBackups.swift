// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import AppKit
import BotKitUI

/// Every Bot's past versions, kept on this Mac: when its name, label, função or skills change, the
/// app saves a .bots copy in Application Support/Bots/Versões/<bot>/. The last 30 stay.
enum BotBackups {
    static let keep = 30
    static var root: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Bots/Versões", isDirectory: true)
    }
    static func folder(_ botId: String) -> URL { root.appendingPathComponent(botId, isDirectory: true) }

    struct Version: Identifiable, Hashable {
        let url: URL
        let date: Date
        let template: BotTemplate
        var id: URL { url }
        static func == (a: Version, b: Version) -> Bool { a.url == b.url }
        func hash(into h: inout Hasher) { h.combine(url) }
    }

    /// The saved versions, newest first.
    static func versions(_ botId: String) -> [Version] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder(botId), includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        return files.filter { $0.pathExtension == "bots" }.compactMap { url in
            guard let data = try? Data(contentsOf: url), let t = try? BotTemplate.decode(data) else { return nil }
            let date = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return Version(url: url, date: date, template: t)
        }.sorted { $0.date > $1.date }
    }

    private static let encoder: JSONEncoder = { let e = JSONEncoder(); e.outputFormatting = [.prettyPrinted, .sortedKeys]; return e }()
    private static let stamp: DateFormatter = { let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd HH.mm.ss"; f.locale = Locale(identifier: "en_US_POSIX"); return f }()

    /// Saves a version of each Bot whose template differs from its newest saved one.
    @MainActor static func save(_ model: AppModel) {
        let bots = model.myBots.filter { !$0.hidden }
        let templates = bots.compactMap { b in model.template(of: b.id).map { (b.id, $0) } }
        Task.detached(priority: .background) {
            for (id, t) in templates {
                guard let data = try? encoder.encode(t) else { continue }
                let dir = folder(id)
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let files = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [])
                    .filter { $0.pathExtension == "bots" }.sorted { $0.lastPathComponent > $1.lastPathComponent }
                if let newest = files.first, (try? Data(contentsOf: newest)) == data { continue }
                // The old ones go only once the new one is written (a full disk used to leave fewer, not more).
                guard (try? data.write(to: dir.appendingPathComponent(stamp.string(from: Date()) + ".bots"), options: .atomic)) != nil else { continue }
                for old in files.dropFirst(keep - 1) { try? FileManager.default.removeItem(at: old) }
            }
        }
    }
}

/// "Versões salvas…" on a Bot: its past versions, what changed, and a way back.
struct BotVersionsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    @State private var versions: [BotBackups.Version] = []
    @State private var chosen: BotBackups.Version?
    @State private var done: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text("Versões de \(bot.name)").textStyle(.title).foregroundStyle(Color.text)
            Text("O app guarda uma cópia sempre que o nome, a função ou as habilidades mudam (as últimas \(BotBackups.keep)). Memórias e conversas não entram.")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            if versions.isEmpty {
                Text("Ainda não há versões salvas.").textStyle(.body).foregroundStyle(Color.textSubtle).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                HStack(alignment: .top, spacing: Space.md) {
                    List(versions, selection: $chosen) { v in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(v.date, format: .dateTime.day().month().hour().minute()).textStyle(.body)
                            Text(v == versions.first ? "atual" : "\(v.template.skills.count) habilidade\(v.template.skills.count == 1 ? "" : "s")")
                                .textStyle(.caption).foregroundStyle(Color.textSubtle)
                        }.tag(v)
                    }
                    .frame(width: 190)
                    ScrollView {
                        if let v = chosen {
                            VStack(alignment: .leading, spacing: Space.sm) {
                                Text(v.template.name + (v.template.label.map { " · \($0)" } ?? "")).textStyle(.body).fontWeight(.semibold)
                                Text(v.template.description.isEmpty ? "Sem função." : v.template.description).textStyle(.small).foregroundStyle(Color.textMuted).textSelection(.enabled)
                                if !v.template.skills.isEmpty {
                                    Text("Habilidades: " + v.template.skills.map(\.name).joined(separator: ", ")).textStyle(.caption).foregroundStyle(Color.textSubtle)
                                }
                            }.frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            Text("Escolha uma versão.").textStyle(.small).foregroundStyle(Color.textSubtle)
                        }
                    }
                }
            }
            if let done { Label(done, systemImage: "checkmark.circle").textStyle(.small).foregroundStyle(Color.success) }
            HStack {
                Button("Mostrar no Finder") {
                    let dir = BotBackups.folder(bot.id)
                    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                    NSWorkspace.shared.activateFileViewerSelecting([chosen?.url ?? dir])
                }.buttonStyle(BotButtonStyle(.ghost))
                Spacer()
                Button("Fechar") { dismiss() }.buttonStyle(BotButtonStyle(.ghost)).keyboardShortcut(.cancelAction)
                Button("Abrir como novo Bot") { if let v = chosen { model.importTemplate(at: v.url); dismiss() } }
                    .buttonStyle(BotButtonStyle(.secondary)).disabled(chosen == nil)
                Button("Voltar a esta versão") { restore() }
                    .buttonStyle(BotButtonStyle(.primary)).disabled(chosen == nil || chosen == versions.first)
            }
        }
        .padding(Space.lg).frame(width: 620, height: 480).background(Color.bg)
        .onAppear { versions = BotBackups.versions(bot.id); chosen = versions.first }
    }

    /// Name, label and função come back on this same Bot; skills from that version stay in the file
    /// (open it as a new Bot to get them).
    private func restore() {
        guard let t = chosen?.template else { return }
        if t.name != bot.name { model.rename(bot.id, to: t.name) }
        model.updateBot(bot.id, label: t.label ?? "", description: t.description)
        done = "Pronto: nome, cargo e função voltaram à versão de \(chosen!.date.formatted(date: .abbreviated, time: .shortened))."
    }
}
#endif
