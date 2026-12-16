// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import BotKitUI

/// Antigravity asks before using any tool it doesn't know, and when the Bots run it there's nobody
/// to answer. "Liberar" (the user's tap) adds two rules to its own settings — mcp(bots/*) and
/// mcp(bots_browser/*) — which only cover the Bots' tools, and those only exist in the Bots' folder.
/// Then Bots on Antigravity get questions, reminders, memory, other Bots and the Bots' computer.
enum AntigravityTools {
    static let file = FileManager.default.homeDirectoryForCurrentUser.appending(path: ".gemini/antigravity-cli/settings.json")
    static let rules = ["mcp(bots/*)", "mcp(bots_browser/*)"]

    /// Adds the two rules, keeping everything else (and a copy of the file as it was). Nil when done.
    static func allow() -> String? {
        var json: [String: Any] = [:]
        if let data = try? Data(contentsOf: file) {
            guard let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return "Não consegui ler as configurações do Antigravity."
            }
            json = parsed
            try? data.write(to: file.deletingLastPathComponent().appending(path: "settings.json.bak-bots"))
        }
        var permissions = json["permissions"] as? [String: Any] ?? [:]
        var allow = permissions["allow"] as? [String] ?? []
        for r in rules where !allow.contains(r) { allow.append(r) }
        permissions["allow"] = allow
        json["permissions"] = permissions
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys]).write(to: file, options: .atomic)
            return nil
        } catch {
            return "Não consegui salvar: \(error.localizedDescription)"
        }
    }
}

/// The row in Ajustes › Motores, and the button in a Bot's profile.
struct AntigravityToolsButton: View {
    /// In a settings row: the short "Ferramentas liberadas" and "Liberar" (its detail says the rest).
    var compact = false
    @State private var allowed = AppModel.antigravityAllowsBots
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            if allowed {
                Label(compact ? "Ferramentas liberadas" : "Ferramentas do Bots liberadas no Antigravity", systemImage: "checkmark.circle").textStyle(.small).foregroundStyle(Color.success)
            } else {
                Button(compact ? "Liberar" : "Liberar o Antigravity") {
                    problem = AntigravityTools.allow()
                    allowed = problem == nil && AppModel.antigravityAllowsBots
                }
                .buttonStyle(BotButtonStyle(.primary, size: .sm))
                .help("Deixa os Bots no Antigravity usarem as ferramentas do Bots e o computador dos Bots")
                if let problem { Text(problem).textStyle(.caption).foregroundStyle(Color.danger) }
            }
        }
    }
}
#endif
