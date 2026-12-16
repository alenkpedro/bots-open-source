// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

/// Your other accounts for the brains (a second Claude, another ChatGPT for Codex, another Google
/// for Antigravity…): each one a folder under BotClone/accounts/<id> that keeps that engine's
/// sign-in apart (botd's accounts.ts says how). A Bot picks one in its profile (Cérebro → Conta).
enum EngineAccounts {
    static var root: URL { MacSetup.engineRoot.appending(path: "accounts") }
    /// Engines that can have more than one account, with the CLI and how it signs in.
    static let engines: [(id: String, label: String, bins: [String])] = [
        ("claude", "Claude Code", ["~/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"]),
        ("codex", "Codex (ChatGPT)", ["~/.local/bin/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex", "~/.npm-global/bin/codex"]),
        ("antigravity", "Antigravity", ["~/.local/bin/agy", "/opt/homebrew/bin/agy", "/usr/local/bin/agy"]),
        ("grok", "Grok CLI", ["~/.grok/bin/grok", "/opt/homebrew/bin/grok", "/usr/local/bin/grok"]),
        ("opencode", "OpenCode", ["~/.npm-global/bin/opencode", "~/.opencode/bin/opencode", "/opt/homebrew/bin/opencode", "/usr/local/bin/opencode"]),
    ]
    static func bin(_ engine: String) -> String? {
        engines.first { $0.id == engine }?.bins.map { NSString(string: $0).expandingTildeInPath }.first { FileManager.default.isExecutableFile(atPath: $0) }
    }
    static var installed: [(id: String, label: String)] { engines.filter { bin($0.id) != nil }.map { ($0.id, $0.label) } }

    /// Makes the account's folder and opens its sign-in. Returns the new id.
    @discardableResult
    static func add(engine: String, label: String) -> String? {
        let id = String(UUID().uuidString.lowercased().filter(\.isLetter).prefix(4)) + String(Int.random(in: 10...99))
        let dir = root.appending(path: id)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let meta = try JSONSerialization.data(withJSONObject: ["engine": engine, "label": String(label.prefix(40))])
            try meta.write(to: dir.appending(path: "account.json"))
            if engine == "codex" {
                try Data("# Codex for one of the Bots' accounts: no routers or plugins.\n".utf8).write(to: dir.appending(path: "config.toml"))
            }
        } catch { NSSound.beep(); return nil }
        signIn(id: id, engine: engine, label: label)
        return id
    }

    static func remove(id: String) {
        guard !id.isEmpty, !id.contains("/") else { return }
        try? FileManager.default.removeItem(at: root.appending(path: id))
    }

    /// The engine's sign-in, in Terminal, with this account's folder; "signed-in" marks it done.
    static func signIn(id: String, engine: String, label: String) {
        guard let bin = bin(engine) else { NSSound.beep(); return }
        let dir = root.appending(path: id).path
        let done = "touch \((dir + "/signed-in").shellQuoted) && echo && echo 'Pronto. Pode fechar esta janela.'"
        let body: String
        switch engine {
        case "claude":
            body = "CLAUDE_CONFIG_DIR=\(dir.shellQuoted) \(bin.shellQuoted) auth login && \(done)"
        case "codex":
            body = "CODEX_HOME=\(dir.shellQuoted) \(bin.shellQuoted) login && \(done)"
        case "opencode":
            body = "XDG_DATA_HOME=\((dir + "/data").shellQuoted) \(bin.shellQuoted) auth login && \(done)"
        default:
            // Antigravity and Grok keep their sign-in in the home folder: a home of links to yours,
            // with its own .gemini / .grok (the same one botd makes).
            let own = engine == "grok" ? ".grok" : ".gemini"
            let login = engine == "grok" ? "\(bin.shellQuoted) login && \(done)"
                : "echo 'Entre com a outra conta quando ele pedir. Depois de entrar, saia com /exit.'; \(bin.shellQuoted); echo; read '?Entrou com a outra conta? (s/n) ' ok; [[ $ok == [sS]* ]] && \(done)"
            body = """
            H=\((dir + "/home").shellQuoted); mkdir -p "$H/\(own)"
            for f in "$HOME"/* "$HOME"/.[!.]*; do b="${f##*/}"; [[ "$b" == "\(own)" || -e "$H/$b" || -L "$H/$b" ]] || ln -s "$f" "$H/$b"; done
            export HOME="$H"; \(login)
            """
        }
        // The label is yours, but it comes back through the agent (and from your other devices): quoted
        // as a whole, never read by the shell ("$(…)" in it used to run).
        let script = "#!/bin/zsh\nclear\nprintf '%s\\n\\n' \(("Entrando na conta \u{201C}" + oneLine(label) + "\u{201D} (o navegador pode abrir).").shellQuoted)\n\(body)\n"
        let url = FileManager.default.temporaryDirectory.appending(path: "Entrar na conta.command")
        do {
            try script.write(to: url, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
            NSWorkspace.shared.open(url)
        } catch { NSSound.beep() }
    }
}

/// Ajustes → Contas dos cérebros: the accounts you added, and adding one.
struct EngineAccountsSettings: View {
    @Environment(AppModel.self) private var model
    @State private var adding: String?
    @State private var name = ""
    @State private var removing: (engine: EngineInfo, account: EngineAccount)?

    var body: some View {
        let rows = model.engines.flatMap { e in (e.accounts ?? []).map { (e, $0) } }
        SettingsGroup("Outras contas") {
            ForEach(rows, id: \.1.id) { e, a in
                SettingsRow(a.label, detail: a.ready ? e.label : "\(e.label) · falta entrar") {
                    HStack(spacing: Space.xs) {
                        if !a.ready {
                            Button("Entrar") { EngineAccounts.signIn(id: a.id, engine: String(e.id.dropFirst(4)), label: a.label) }
                                .buttonStyle(.settingsLink)
                        }
                        Button("Remover") { removing = (e, a) }.buttonStyle(.settingsDanger)
                    }
                }
            }
            SettingsRow("Adicionar uma conta", detail: "Outro Claude, outro ChatGPT ou outro Google. Cada Bot escolhe a sua no perfil") {
                Menu("Adicionar") {
                    ForEach(EngineAccounts.installed, id: \.id) { e in Button(e.label) { name = ""; adding = e.id } }
                }
                .menuStyle(.borderlessButton).fixedSize()
                .disabled(EngineAccounts.installed.isEmpty)
            }
        }
        // The app's sheet with its floating field, not the system's alert with a text field (10/11).
        .sheet(isPresented: Binding(get: { adding != nil }, set: { if !$0 { adding = nil } })) {
            NameSheet(title: "Nome da conta", subtitle: "Abre o Terminal para entrar com a outra conta. Aparece aqui uns segundos depois.",
                      field: "Ex.: Claude do trabalho", action: "Entrar", text: $name, onCancel: { adding = nil }) {
                if let engine = adding { EngineAccounts.add(engine: engine, label: name.trimmingCharacters(in: .whitespaces).isEmpty ? "Outra conta" : name) }
                adding = nil
            }
        }
        .confirmSheet(item: $removing, symbol: "person.crop.circle.badge.minus", title: { "Remover \($0.account.label)?" },
                      message: { _ in "Os Bots que usam essa conta passam a dar erro até você escolher outra no perfil deles." },
                      action: { _ in "Remover conta" }) { EngineAccounts.remove(id: $0.account.id) }
    }
}
