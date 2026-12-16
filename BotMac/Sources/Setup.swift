// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import UserNotifications
import BotKitUI

// "Preparar este Mac": everything the Bots need on a new Mac, one button each, no Terminal
// knowledge needed. The app carries botd and its own Node (scripts/bundle-botd.sh) and installs
// them as a login service, signs botd in for you, and opens a guided installer for the rest (the
// brain, the Bots' computer, the local voice). Each row shows what's there and what's missing.

enum MacSetup {
    static let support = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone")
    static let runtime = support.appending(path: "runtime")
    static let label = "com.pedroalencar.botclone.botd"
    static let plist = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/LaunchAgents/\(label).plist")
    static let logs = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Logs/BotClone")
    static var bundled: URL? { Bundle.main.resourceURL?.appending(path: "runtime") }
    static var setupFiles: URL? { Bundle.main.resourceURL?.appending(path: "setup") }

    enum Agent: Equatable { case missing, installed, developer(String) }

    /// The login service as it is now: not there, ours, or a developer's own botd (left alone).
    static func agent() -> Agent {
        guard let dict = NSDictionary(contentsOf: plist) as? [String: Any],
              let args = dict["ProgramArguments"] as? [String], let first = args.first else { return .missing }
        return first.hasPrefix(runtime.path) ? .installed : .developer(dict["WorkingDirectory"] as? String ?? first)
    }

    /// Copies botd and Node out of the app (when they changed), writes the login service and starts
    /// it. A developer's own botd (npm run agent:install) is never replaced.
    static func installAgent() throws {
        guard !LocalServer.archived, !LocalServer.migrated else { return }
        if case .developer = agent() { return }
        guard let bundled, FileManager.default.fileExists(atPath: bundled.appending(path: "botd/src/main.ts").path) else {
            throw SetupError("Este app não traz o agente (é uma versão de desenvolvimento).")
        }
        let fm = FileManager.default
        try fm.createDirectory(at: support, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try fm.createDirectory(at: logs, withIntermediateDirectories: true)
        let version = (try? String(contentsOf: bundled.appending(path: "VERSION"), encoding: .utf8)) ?? "?"
        let installed = try? String(contentsOf: runtime.appending(path: "VERSION"), encoding: .utf8)
        if installed != version {
            let fresh = support.appending(path: "runtime-new")
            try? fm.removeItem(at: fresh)
            try fm.copyItem(at: bundled, to: fresh)
            try? fm.removeItem(at: runtime)
            try fm.moveItem(at: fresh, to: runtime)
        }
        if DevChannel.isOn { try? "beta".write(to: betaMark, atomically: true, encoding: .utf8) } else { try? fm.removeItem(at: betaMark) }
        // Where botd finds the project (the same one the app uses).
        let config = support.appending(path: "supabase.json")
        SupabaseStore.replaceRetiredConfig()
        if !fm.fileExists(atPath: config.path), let shipped = Bundle.main.url(forResource: "supabase", withExtension: "json") {
            try fm.copyItem(at: shipped, to: config)
            try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: config.path)
        }
        let service: [String: Any] = [
            "Label": label,
            // boot.mjs: the newest agent update downloaded, or the app's own copy (botd/src/agent-update.ts).
            "ProgramArguments": [runtime.appending(path: "node").path,
                                 fm.fileExists(atPath: runtime.appending(path: "botd/boot.mjs").path) ? "boot.mjs" : "src/main.ts"],
            "WorkingDirectory": runtime.appending(path: "botd").path,
            "RunAtLoad": true,
            // Always back: botd is meant to be running whenever you're signed in to the Mac.
            "KeepAlive": true,
            "ThrottleInterval": 10,
            "ProcessType": "Interactive",
            "StandardOutPath": logs.appending(path: "botd.log").path,
            "StandardErrorPath": logs.appending(path: "botd.log").path,
        ]
        try fm.createDirectory(at: plist.deletingLastPathComponent(), withIntermediateDirectories: true)
        try (service as NSDictionary).write(to: plist)
        try load(restart: true)
    }

    static var domain: String { "gui/\(getuid())" }
    static var loaded: Bool { launchctl(["print", "\(domain)/\(label)"]) == 0 }

    /// Puts the login service in launchd. bootout finishes in the background, and a bootstrap sent
    /// while it does fails quietly (that left botd unregistered): wait for it, then check.
    static func load(restart: Bool) throws {
        guard !LocalServer.archived, !LocalServer.migrated else { return }
        if restart, loaded {
            launchctl(["bootout", "\(domain)/\(label)"])
            for _ in 0..<40 where loaded { Thread.sleep(forTimeInterval: 0.25) }
        }
        guard !loaded else { return }
        launchctl(["enable", "\(domain)/\(label)"])
        var status: Int32 = -1
        for attempt in 0..<4 {
            status = launchctl(["bootstrap", domain, plist.path])
            if status == 0 || loaded { return }
            Thread.sleep(forTimeInterval: 0.5 * Double(attempt + 1))
        }
        throw SetupError("O macOS não ligou o agente (código \(status)). Veja em Ajustes do Sistema → Geral → Itens de Início se \"node\" está permitido em segundo plano, e tente de novo.")
    }

    /// "Ligar o agente": installs it if it isn't there, puts it back in launchd and restarts it.
    static func turnOnAgent(_ store: DataStore) async throws {
        if let d = DirectServer.current {
            guard d.local else { throw StoreError.said("Ligue o serviço na máquina que hospeda os Bots.") }
            try await LocalServer.startIndependent()
            return
        }
        if case .developer = agent() {
            // Back in launchd first: a kickstart of a service launchd lost does nothing (the eternal "Na fila").
            if !loaded, FileManager.default.fileExists(atPath: plist.path) { try? load(restart: false) }
            launchctl(["kickstart", "-k", "\(domain)/\(label)"]); return
        }
        try await Task.detached { try installAgent() }.value
        // No sign-in to hand it: botd opens this Mac's database with this Mac's key (LocalServer, 14/11).
        if !loaded { try load(restart: false) }
        launchctl(["kickstart", "-k", "\(domain)/\(label)"])
    }

    /// Why the agent didn't come back, from the end of its log, in words; where to look otherwise.
    static var agentFailure: String {
        let tail = logTail(6000)
        let lines = tail.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if tail.contains("Bad CPU type") || tail.contains("bad CPU type") { return "O agente não roda neste Mac (o processador não é compatível com esta versão). Me avise com o modelo do Mac." }
        if let l = lines.last, l.contains("isn't signed in") || l.contains("hand-off failed") {
            return "O agente não conseguiu entrar na sua conta. Saia do Bots (Ajustes › Conta › Sair), entre de novo e clique em Ligar o agente."
        }
        if tail.contains("EADDRINUSE") { return "O agente não ligou porque outro programa está usando a porta dele. Reinicie o Mac e tente de novo." }
        if let l = lines.last(where: { $0.localizedCaseInsensitiveContains("error") || $0.contains("Error") }) {
            return "O agente não ligou. O último erro dele: \(l.prefix(200)). O registro completo está em ~/Library/Logs/BotClone/botd.log."
        }
        return lines.isEmpty
            ? "O agente não ligou e não deixou registro. Veja em Ajustes do Sistema › Geral › Itens de Início se \"node\" está permitido em segundo plano, e tente de novo."
            : "O agente não respondeu em um minuto. O registro dele está em ~/Library/Logs/BotClone/botd.log."
    }

    /// What "Enviar feedback" attaches when you tick "Anexar os registros": the end of the agent's log and the
    /// app's own diary (AppLog), with anything that looks like a secret removed (LogScrubber), plus the versions.
    static func feedbackLog() -> String {
        let header = "Bots \(AppInstall.version) · \(AppInstall.system) · \(ProcessInfo.processInfo.processorCount) núcleos\n\n"
        let agent = LogScrubber.tail(header + logTail(160_000), limit: 120_000)
        return agent + "\n\n— Registro do app —\n" + AppLog.recent(limit: 40_000)
    }

    private static func logTail(_ bytes: UInt64) -> String {
        guard let h = try? FileHandle(forReadingFrom: logs.appending(path: "botd.log")) else { return "" }
        defer { try? h.close() }
        let end = (try? h.seekToEnd()) ?? 0
        try? h.seek(toOffset: end > bytes ? end - bytes : 0)
        return String(decoding: h.readDataToEndOfFile(), as: UTF8.self)
    }

    /// The agent's log ends saying it isn't signed in (it then quits, and launchd starts it again,
    /// forever): the app signs it in again. This kept the agent "Desligado" on a new Mac.
    static var agentNeedsSignIn: Bool {
        guard let h = try? FileHandle(forReadingFrom: logs.appending(path: "botd.log")) else { return false }
        defer { try? h.close() }
        let end = (try? h.seekToEnd()) ?? 0
        try? h.seek(toOffset: end > 4000 ? end - 4000 : 0)
        let tail = String(decoding: h.readDataToEndOfFile(), as: UTF8.self)
        guard let last = tail.split(separator: "\n").last(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }) else { return false }
        return last.contains("isn't signed in") || last.contains("hand-off failed")
    }
    /// When the agent last wrote to its log: a sign-in is tried again only after botd tried the last one.
    static var logModified: Date? {
        (try? FileManager.default.attributesOfItem(atPath: logs.appending(path: "botd.log").path))?[.modificationDate] as? Date
    }

    /// At launch: an installed agent that launchd lost (it ended, or was unloaded) is put back.
    static func ensureAgentLoaded() {
        guard !LocalServer.archived, !LocalServer.migrated else { return }
        guard !loaded, FileManager.default.fileExists(atPath: plist.path) else { return }
        switch agent() { case .installed, .developer: try? load(restart: false); default: break }
    }

    /// Bots and Bots Beta on one Mac share one agent: the beta's while it's installed (it's what is
    /// being tried), so Bots doesn't put its own back when it opens. The mark sits in the runtime.
    static var betaMark: URL { runtime.appending(path: "CHANNEL") }
    static var betaOwnsAgent: Bool {
        (try? String(contentsOf: betaMark, encoding: .utf8)) == "beta" && FileManager.default.fileExists(atPath: "/Applications/Bots Beta.app")
    }

    /// After an update: if the app carries a newer botd than the one installed, install it.
    static func refreshAgentIfNeeded() {
        guard !LocalServer.archived, !LocalServer.migrated else { return }
        guard DirectServer.current == nil else { return }
        if !DevChannel.isOn, betaOwnsAgent { ensureAgentLoaded(); return }
        guard agent() == .installed, let bundled,
              let v = try? String(contentsOf: bundled.appending(path: "VERSION"), encoding: .utf8),
              v != (try? String(contentsOf: runtime.appending(path: "VERSION"), encoding: .utf8)) else { ensureAgentLoaded(); return }
        try? installAgent()
    }

    /// A flag only one caller can raise at a time.
    final class Gate: @unchecked Sendable {
        private let lock = NSLock(); private var busy = false
        func begin() -> Bool { lock.lock(); defer { lock.unlock() }; if busy { return false }; busy = true; return true }
        func end() { lock.lock(); busy = false; lock.unlock() }
    }

    @discardableResult
    static func launchctl(_ args: [String]) -> Int32 {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        p.arguments = args
        p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
        try? p.run(); p.waitUntilExit()
        return p.terminationStatus
    }

    // MARK: installers (run by the app, see SetupInstaller; "▸ " lines are the step shown, "✗ " the error)

    /// The Bots' own Claude folder: with the marker in it, botd runs Claude Code with this folder
    /// (CLAUDE_CONFIG_DIR), so the Bots use another Claude account than yours on this Mac.
    static var engineRoot: URL { DirectServer.current == nil ? support : DirectServer.root }
    static var claudeDir: URL { engineRoot.appending(path: "claude") }
    static var claudeOwnAccount: Bool { FileManager.default.fileExists(atPath: claudeDir.appending(path: "bots-own-account").path) }
    static func setClaudeOwnAccount(_ on: Bool) {
        let marker = claudeDir.appending(path: "bots-own-account")
        if on {
            try? FileManager.default.createDirectory(at: claudeDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            FileManager.default.createFile(atPath: marker.path, contents: Data("Os Bots usam a conta do Claude desta pasta.\n".utf8))
        } else {
            try? FileManager.default.removeItem(at: marker)
        }
    }

    /// Codex: the Bots' own ChatGPT sign-in (default), or the one already on this Mac (~/.codex).
    static var codexDir: URL { engineRoot.appending(path: "codex") }
    static var codexMacAccount: Bool { FileManager.default.fileExists(atPath: codexDir.appending(path: "use-mac-account").path) }
    static var codexMacSignedIn: Bool { FileManager.default.fileExists(atPath: FileManager.default.homeDirectoryForCurrentUser.appending(path: ".codex/auth.json").path) }
    static func setCodexMacAccount(_ on: Bool) {
        let marker = codexDir.appending(path: "use-mac-account")
        if on {
            try? FileManager.default.createDirectory(at: codexDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            FileManager.default.createFile(atPath: marker.path, contents: Data("Os Bots usam o login do Codex deste Mac (~/.codex).\n".utf8))
        } else { try? FileManager.default.removeItem(at: marker) }
    }

    /// Signing in to the Claude Code needs its own screen (it asks for a code), so only that opens Terminal.
    static func signInClaude() {
        let claude = FileManager.default.homeDirectoryForCurrentUser.appending(path: ".local/bin/claude").path
        let which = claudeOwnAccount ? "a conta do Claude que os Bots vão usar (pode ser outra, diferente da sua neste Mac)" : "a sua conta do Claude (Pro ou Max)"
        let env = claudeOwnAccount ? "CLAUDE_CONFIG_DIR=\(claudeDir.path.shellQuoted) " : ""
        let script = "#!/bin/zsh\nclear\necho \"Entre com \(which). O navegador vai abrir; siga o que ele pedir. Depois feche esta janela.\"\necho\n\(env)\(claude.shellQuoted) auth login\n"
        let url = FileManager.default.temporaryDirectory.appending(path: "Entrar no Claude.command")
        do {
            try script.write(to: url, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
            NSWorkspace.shared.open(url)
        } catch { NSSound.beep() }
    }

    static var claudeInstalled: Bool {
        FileManager.default.isExecutableFile(atPath: FileManager.default.homeDirectoryForCurrentUser.appending(path: ".local/bin/claude").path)
    }

    static func script(for kind: SetupInstaller.Kind) -> String? {
        switch kind {
        case .brain:
            return """
            echo "▸ Baixando o Claude Code (instalador oficial da Anthropic)…"
            curl -fsSL https://claude.ai/install.sh | bash || { echo "✗ Não deu para baixar o Claude Code. Veja sua internet e tente de novo."; exit 1; }
            [[ -x "$HOME/.local/bin/claude" ]] || { echo "✗ O instalador terminou, mas o Claude Code não apareceu em ~/.local/bin."; exit 1; }
            echo "▸ Pronto"
            """
        case .codex:
            let home = codexDir.path
            return """
            ARCH=$([[ "$(uname -m)" == arm64 ]] && echo aarch64 || echo x86_64)
            if [[ ! -x "$HOME/.local/bin/codex" ]]; then
              echo "▸ Baixando o Codex (da OpenAI, versão oficial)…"
              mkdir -p "$HOME/.local/bin"
              T=$(mktemp -d)
              curl -fL --progress-bar "https://github.com/openai/codex/releases/latest/download/codex-$ARCH-apple-darwin.tar.gz" | tar -xz -C "$T" \\
                || { echo "✗ Não deu para baixar o Codex. Veja sua internet e tente de novo."; exit 1; }
              mv "$T/codex-$ARCH-apple-darwin" "$HOME/.local/bin/codex" && chmod +x "$HOME/.local/bin/codex"
            fi
            mkdir -p "\(home)"
            [[ -f "\(home)/config.toml" ]] || echo "# Codex for Bots" > "\(home)/config.toml"
            if [[ ! -f "\(home)/use-mac-account" && ! -f "\(home)/auth.json" ]]; then
              echo "▸ Entre com a sua conta do ChatGPT no navegador que abriu…"
              CODEX_HOME="\(home)" "$HOME/.local/bin/codex" login </dev/null 2>&1 \\
                || { echo "✗ O login do ChatGPT não terminou. Tente de novo."; exit 1; }
            fi
            echo "▸ Pronto"
            """
        case .free:
            // The computer first (same steps), then OpenCode inside it, so the first message doesn't wait for it.
            guard let computer = script(for: .computer) else { return nil }
            return computer.replacingOccurrences(of: "echo \"▸ Pronto\"", with: "") + """

            echo "▸ Instalando o cérebro grátis no computador…"
            "$LIMACTL" shell bots-computer -- bash -lc 'test -x "$HOME/.opencode/bin/opencode" || curl -fsSL https://opencode.ai/install | bash' >/dev/null 2>&1 \\
              || { echo "✗ Não deu para instalar o cérebro grátis. Tente de novo."; exit 1; }
            echo "▸ Pronto"
            """
        case .computer:
            guard let files = setupFiles?.path else { return nil }
            let lima = support.appending(path: "lima").path
            return """
            LIMA="\(lima)"
            LIMACTL="$(command -v limactl || true)"
            [[ -z "$LIMACTL" && -x "$LIMA/bin/limactl" ]] && LIMACTL="$LIMA/bin/limactl"
            if [[ -z "$LIMACTL" ]]; then
              echo "▸ Baixando o Lima, o programa que roda o computador…"
              ARCH=$([[ "$(uname -m)" == arm64 ]] && echo arm64 || echo x86_64)
              TAG=$(curl -fsSL https://api.github.com/repos/lima-vm/lima/releases/latest | sed -n 's/.*"tag_name": *"v\\([^"]*\\)".*/\\1/p' | head -1)
              [[ -n "$TAG" ]] || { echo "✗ Não deu para achar o Lima. Veja sua internet e tente de novo."; exit 1; }
              mkdir -p "$LIMA"
              curl -fL --progress-bar "https://github.com/lima-vm/lima/releases/download/v$TAG/lima-$TAG-Darwin-$ARCH.tar.gz" | tar -xz -C "$LIMA" \\
                || { echo "✗ Não deu para baixar o Lima. Veja sua internet e tente de novo."; exit 1; }
              LIMACTL="$LIMA/bin/limactl"
            fi
            mkdir -p "$HOME/BotComputer/workspace" "$HOME/BotComputer/vm-shared"
            # The screen's password (the computer reads it at start; the app uses it to show the screen).
            if [[ ! -s "$HOME/BotComputer/vm-shared/vnc-password" ]]; then
              (umask 077; LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 16 > "$HOME/BotComputer/vm-shared/vnc-password")
            fi
            if ! "$LIMACTL" list -q 2>/dev/null | grep -qx bots-computer; then
              echo "▸ Baixando o Linux dos Bots (uns 330 MB)…"
              "$LIMACTL" create --tty=false --name bots-computer "\(files)/bots-computer.yaml" 2>&1 \\
                || { echo "✗ Não deu para criar o computador. Veja sua internet e tente de novo."; exit 1; }
            fi
            echo "▸ Ligando o computador pela primeira vez…"
            "$LIMACTL" start --tty=false bots-computer 2>&1 || { echo "✗ O computador não ligou. Tente de novo; se continuar, reinicie o Mac."; exit 1; }
            echo "▸ Arrumando a tela e o navegador dele (alguns minutos)…"
            "$LIMACTL" shell bots-computer -- bash -s < "\(files)/desktop.sh" 2>&1 \\
                || { echo "✗ Não deu para arrumar a tela do computador. Tente de novo."; exit 1; }
            echo "▸ Pronto"
            """
        case .voice:
            guard let script = setupFiles?.appending(path: "Instalar voz local.command").path else { return nil }
            return "exec /bin/zsh \"\(script)\""
        }
    }

    static func voiceRunning() async -> Bool {
        var req = URLRequest(url: URL(string: "http://127.0.0.1:8881/v1/audio/voices")!)
        req.timeoutInterval = 1.5
        return ((try? await URLSession.shared.data(for: req))?.1 as? HTTPURLResponse)?.statusCode == 200
    }
}

struct SetupError: LocalizedError {
    let message: String
    init(_ m: String) { message = m }
    var errorDescription: String? { message }
}

/// The checklist: each row says what's there, and has the one button that fixes what isn't.
/// What the first use remembers between launches (Alex, 12/11: it picks up where it stopped): the questions you set
/// aside, and "Agora não" on the Preparar este Mac card in the main Bot's chat.
enum FirstRun {
    static let skippedKey = "firstRun.skipped"
    static let cardKey = "firstRun.cardDismissed"
    static var skipped: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: skippedKey) ?? []) }
        set { UserDefaults.standard.set(Array(newValue).sorted(), forKey: skippedKey) }
    }
}

struct SetupView: View {
    /// The whole thing over the app (the questions, or the list from Ajustes), or what's left as a card in the
    /// main Bot's chat, which installs nothing by itself.
    enum Style { case overlay, card }
    var style: Style = .overlay
    @Environment(AppModel.self) private var model
    /// The app's blue (fill for outlines and washes, ink for text), not the Mac's own highlight colour.
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var agent = MacSetup.agent()
    @State private var busy = false
    @State private var error: String?
    @State private var voice = false
    @State private var notifications = false
    /// "Permitir" opened the system settings (you had said no before): the row says what to do there.
    @State private var notificationsInSettings = false
    /// Pastas do Mac: what botd got when it read Documentos, Mesa and Transferências (nil: not checked yet).
    @State private var folders: [String: String]?
    @State private var checkingFolders = false
    @State private var claudeInstalled = MacSetup.claudeInstalled
    private var installer: SetupInstaller { .shared }
    let close: () -> Void

    private var foldersOk: Bool { folders.map { !$0.isEmpty && $0.values.allSatisfy { $0 == "ok" } } ?? false }
    private var foldersDetail: String {
        guard let folders else { return "Para os Bots abrirem seus projetos em Documentos, Mesa e Transferências. O Mac pergunta uma vez." }
        if foldersOk { return "Liberadas: os Bots abrem Documentos, Mesa e Transferências." }
        let names = ["Documents": "Documentos", "Desktop": "Mesa", "Downloads": "Transferências"]
        let held = folders.filter { $0.value != "ok" }.keys.compactMap { names[$0] }.sorted().joined(separator: ", ")
        return folders.values.contains("denied")
            ? "O Mac recusou: \(held). Ligue o Bots (ou “node”) em Ajustes do Sistema › Privacidade e Segurança › Arquivos e Pastas."
            : "Clique em Permitir nos avisos do Mac para \(held), e depois em Verificar de novo."
    }
    private func checkFolders() async {
        checkingFolders = true; defer { checkingFolders = false }
        do { folders = try await model.store.checkFolders() } catch { self.error = AppModel.plainError(error) }
    }

    /// The checklist's items. You choose two (the brain and the notifications, Alex 29/10: "o resto iria tudo
    /// automático"); the app turns the agent on and installs the computer and the voice by itself, in its own
    /// queue. The folders aren't asked here: the Mac asks the first time a Bot opens one, and the chat says so
    /// (folder-access.ts in botd).
    private enum Item: CaseIterable { case agent, brain, notifications, folders, computer, voice }
    private static let required: [Item] = [.brain, .notifications]
    private static let automatic: [Item] = [.agent, .computer, .voice]
    private func isDone(_ i: Item) -> Bool {
        switch i {
        case .agent: agentOn
        case .brain: brainReady
        case .notifications: notifications
        case .folders: foldersOk
        case .computer: computerReady || installer.job(.computer)?.state == .done
        case .voice: voice || installer.job(.voice)?.state == .done
        }
    }
    private var requiredDone: Int { Self.required.filter(isDone).count }
    /// One blue button at a time: the next thing to do (four of them competed for the eye).
    /// One step at a time (Alex, 29/10: the list of six rows read as settings, not as a welcome). Pular sets one
    /// aside for the end; Ver tudo shows the whole list (what Ajustes → Preparar este Mac is for).
    @State private var skipped: Set<Item> = FirstRun.skipped.reduce(into: []) { set, id in Item.allCases.first { "\($0)" == id }.map { set.insert($0) } }
    @State private var showAll = false
    /// Sets a step aside, and remembers it: the first use picks up where it stopped (Alex, 12/11).
    private func skip(_ i: Item) { skipped.insert(i); FirstRun.skipped.insert("\(i)") }

    /// The rail beside each question: the welcome, the brain, the notices, with what you answered.
    private var rail: [StepRail.Step] {
        func state(_ i: Item) -> StepRail.State { isDone(i) || skipped.contains(i) ? .done : current == i ? .now : .next }
        let brain = isDone(.brain) ? (engineInUse.map { Self.split($0.label) } ?? "Pronto") : skipped.contains(.brain) ? "Agora não" : nil
        let notices = isDone(.notifications) ? "Ligados" : skipped.contains(.notifications) ? "Agora não" : nil
        return [
            StepRail.Step("welcome", title: "Conheça os Bots", answer: "Visto", state: .done),
            StepRail.Step("brain", title: "Sua IA", answer: brain, state: state(.brain)),
            StepRail.Step("notices", title: "Avisos", answer: notices, state: state(.notifications)),
        ]
    }
    /// "Claude Code (no seu plano)" → "Claude Code".
    private static func split(_ label: String) -> String {
        label.range(of: " (", options: .backwards).map { String(label[..<$0.lowerBound]) } ?? label
    }
    private var current: Item? {
        #if DEBUG
        // `-previewSetupStep notifications`: that step, whatever this Mac has (screenshots).
        if let only = UserDefaults.standard.string(forKey: "previewSetupStep") { return only == "brain" ? .brain : .notifications }
        #endif
        return Self.required.first { !isDone($0) && !skipped.contains($0) }
    }
    /// The step on screen, or the list's first missing thing: its button is the one blue one.
    private var leading: Item? { showAll ? Self.required.first { !isDone($0) } : current }
    private var brainLeads: Bool { leading == .brain }
    @State private var buttonSize = BotButtonSize.sm
    private func lead(_ i: Item) -> BotButtonStyle { BotButtonStyle(leading == i ? .primary : .secondary, size: buttonSize) }
    /// What's ready, folded into one line.
    @State private var showDone = false

    var body: some View {
        if let d = DirectServer.current, !d.local {
            if style != .card || !model.engines.contains(where: \.isReady) {
                VStack(alignment: .leading, spacing: Space.md) {
                    Text(d.url.host ?? "Servidor próprio").textStyle(.title)
                    Text(model.engines.contains(where: \.isReady) ? "Escolha a IA em Ajustes → Cérebro." : "Configure Claude Code, Codex, uma chave de API ou um modelo local na VPS. Os Bots verificam as opções a cada 30 segundos.")
                        .textStyle(.body).fixedSize(horizontal: false, vertical: true)
                    Button("Fechar") { close() }.buttonStyle(BotButtonStyle(.secondary, size: .md))
                }.padding(Space.lg)
            }
        } else if style == .card {
            card
                .task { await refresh(); checked = true }
                .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(4)); await refresh() } }
        } else {
            overlay
        }
    }

    // MARK: the card in the chat

    @State private var checked = false
    /// What the card lists: your two questions and what's installed for you. The folders stay with the Mac's own
    /// question the first time a Bot opens one.
    private static let inCard: [Item] = [.agent, .brain, .notifications, .computer, .voice]

    @ViewBuilder private var card: some View {
        let todo = Self.inCard.filter { !isDone($0) }
        if checked, !todo.isEmpty {
            let done = Self.inCard.count - todo.count
            ChecklistCard(title: "Preparar este Mac",
                          line: todo.count == 1 ? "Falta 1 coisa para os Bots trabalharem bem aqui." : "Faltam \(todo.count) coisas para os Bots trabalharem bem aqui.",
                          done: done, total: Self.inCard.count, onLater: close, onAll: { model.showSetup = true }) {
                ForEach(todo, id: \.self) { i in
                    ChecklistRow(symbol: symbol(i), title: name(i), detail: cardDetail(i), done: false) { cardAction(i) }
                }
            }
            .transition(.opacity)
        }
    }

    private func cardDetail(_ i: Item) -> String? {
        let kind: SetupInstaller.Kind? = i == .computer ? .computer : i == .voice ? .voice : nil
        if let job = kind.flatMap({ installer.job($0) }), job.state == .running || job.state == .waiting { return job.step }
        switch i {
        case .agent: return agentDetail
        case .brain: return "Escolha com qual IA os Bots pensam."
        case .notifications: return notificationsInSettings ? "Ligue em Ajustes do Sistema › Notificações › Bots." : "Para saber quando um Bot terminar ou precisar de você."
        case .computer: return "Um Linux só deles, para navegar sem mexer no seu Mac."
        case .voice: return "Para ligar para os Bots e ouvir as respostas."
        case .folders: return nil
        }
    }

    @ViewBuilder private func cardAction(_ i: Item) -> some View {
        if i == .brain {
            Button("Escolher") { model.showSetup = true }.buttonStyle(BotButtonStyle(.primary, size: .sm))
        } else {
            actions(i)
        }
    }

    // MARK: over the app

    private var overlay: some View {
        Group {
            if let c = current, !showAll {
                ZStack {
                    OnboardingBackdrop()
                    if c == .brain { brainStep } else { step(c) }
                }
            } else {
                OverlaySheet(width: 720, height: 640, onClose: close) {
                    VStack(spacing: Space.lg) {
                        list
                        if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
                        footer
                    }
                    .padding(Space.xl)
                }
            }
        }
        .motion(Motion.snappy, value: requiredDone)
        .motion(Motion.snappy, value: current)
        .motion(Motion.snappy, value: showAll)
        .motion(Motion.snappy, value: showDone)
        .task {
            await refresh()
            // Opened with nothing to choose (from Ajustes): the list. Otherwise the steps, and it closes after the last.
            // The first time with nothing left to choose (the tour opens this right after it): nothing to show.
            if current == nil {
                if !UserDefaults.standard.bool(forKey: "setupSeen") { UserDefaults.standard.set(true, forKey: "setupSeen"); close(); return }
                showAll = true; buttonSize = .sm
            } else { hadSteps = true }
            await automate()
        }
        .task {
            // Keep the rows current while the installers run, and carry on with what's automatic.
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(4)); await refresh(); await automate() }
        }
    }

    /// What nobody needs to choose, done without a click: the agent first (everything else talks to it), then,
    /// once your two steps are behind you, the folders (the Mac asks while you're looking) and the installers.
    @State private var autoStarted = false
    @State private var agentTried = false
    @State private var hadSteps = false
    private func automate() async {
        guard !Self.fresh else { return }
        #if DEBUG
        guard !DemoData.on else { return }   // the made-up account installs nothing for real
        #endif
        // Once per opening: if it fails, the error and the row's button say so instead of trying again every 4 s.
        if DirectServer.current == nil, !agentOn, !busy, !agentTried, !isDeveloper, !model.cloudStandby { agentTried = true; await installAgent() }
        // After the brain (its installer goes first in the line): the computer and the voice, no click.
        if !autoStarted, brainReady || skipped.contains(.brain) || installer.job(.brain) != nil || installer.job(.codex) != nil || installer.job(.free) != nil {
            autoStarted = true
            if !computerReady, installer.job(.computer) == nil { installer.start(.computer) }
            if !voice, installer.job(.voice) == nil { installer.start(.voice) }
        }
        // The last step done: nothing more to see, it closes (the installers carry on, Alex 29/10: "essa última
        // tela é sem necessidade").
        if hadSteps, current == nil, !showAll { UserDefaults.standard.set(true, forKey: "setupSeen"); close() }
    }

    @ViewBuilder private var footer: some View {
        HStack {
            if current != nil {
                Button(showAll ? "Passo a passo" : "Ver tudo") { showAll.toggle(); buttonSize = showAll ? .sm : .lg }
                    .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.link)
            }
            Spacer()
            if !showAll, let c = current {
                Button(Self.required.firstIndex(of: c) == Self.required.count - 1 && skipped.isEmpty ? "Agora não" : "Pular") { skip(c) }
                    .buttonStyle(BotButtonStyle(.ghost, size: .md))
            } else {
                Button(agentOn && brainReady ? "Pronto" : "Depois") { UserDefaults.standard.set(true, forKey: "setupSeen"); close() }
                    .buttonStyle(BotButtonStyle(agentOn && brainReady ? .primary : .ghost, size: .md))
                    .keyboardShortcut(.defaultAction)
            }
        }
    }

    /// One thing: the Bots waking up as you go, what it is in plain words, and one big button.
    /// One step as the second or third first-use card (OnboardingCard.swift), after the tour's welcome.
    private func step(_ c: Item) -> some View {
        OnboardingCard(page: (Self.required.firstIndex(of: c) ?? 0) + 1, pages: Self.required.count + 1, title: stepTitle(c), text: stepText(c), rail: rail) {
            Group {
                if c == .brain { brainTiles.frame(width: 470) } else { NotificationDrawing().padding(.horizontal, Space.xl) }
            }
            .id(c)
            .transition(.asymmetric(insertion: .slide(from: .trailing, reduce: reduce), removal: .opacity))
        } actions: {
            VStack(spacing: Space.sm) {
                if c == .brain { brainGo } else { noticeGo }
                if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger).multilineTextAlignment(.center) }
                // What's left after the questions goes to a card in the main Bot's chat (Alex, 12/11), so no "Ver tudo"
                // here; Ajustes › Este Mac › Preparar este Mac still opens the whole list.
                Button(c == Self.required.last ? "Agora não" : "Pular") { skip(c) }
                    .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.textMuted)
                    .frame(minHeight: 32).contentShape(Rectangle())
            }
        }
        .onAppear { buttonSize = .lg }
    }

    @ViewBuilder private var noticeGo: some View {
        OnboardingButton(title: notificationsInSettings ? "Conferir" : "Permitir avisos") {
            Task {
                if !(await Notifier.shared.permitOrOpenSettings()) { notificationsInSettings = true }
                await refresh()
            }
        }
        if let s = status(.notifications) { Text(s).textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true) }
    }

    private func symbolIcon(_ name: String, _ color: Color) -> some View {
        Image(systemName: name).font(.system(size: 20, weight: .semibold)).foregroundStyle(color)
            .frame(width: 40, height: 40)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(color.opacity(0.16)))
            .shadow(color: color.opacity(0.45), radius: 10)
    }

    /// One square tile of the grid: an icon that glows, a name, a line under it.
    private func tile<I: View>(_ icon: I, _ title: String, _ sub: String?, on: Bool) -> some View {
        VStack(spacing: Space.xs) {
            icon
            VStack(spacing: 1) {
                Text(title).textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                if let sub { Text(sub).scaledFont(size: 10).foregroundStyle(Color.textMuted).lineLimit(1) }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 84)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(on ? accent.fill.opacity(0.16) : Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(on ? accent.fill : Color.border, lineWidth: on ? 1.5 : 1))
    }

    /// Everything at once, as rows (from Ajustes, or Ver tudo).
    private var list: some View {
        let todo = Self.required.filter { !isDone($0) }
        let extras = (Self.automatic + [.folders]).filter { !isDone($0) }
        let done = Item.allCases.filter(isDone)
        return VStack(alignment: .leading, spacing: Space.lg) {
            header
            ScrollView { VStack(alignment: .leading, spacing: Space.lg) {
                if !todo.isEmpty { section(todo.count == 1 ? "Falta 1 coisa" : "Faltam \(todo.count) coisas", todo) }
                if !extras.isEmpty { section("Outros", extras) }
                if !done.isEmpty { doneGroup(done) }
            } }.scrollIndicators(.never)
        }
    }

    /// Four Bots asleep, one waking up for each thing ready.
    private var progress: some View {
        let seeds = ["m:0:3", "m:5:5", "m:3:4", "m:9:2"]
        return VStack(spacing: Space.sm) {
            HStack(spacing: Space.xs) {
                ForEach(seeds.indices, id: \.self) { i in
                    let awake = i < requiredDone * seeds.count / Self.required.count
                    Mascot(seed: seeds[i], size: 52, blinks: true).asleep(!awake)
                        .opacity(awake ? 1 : 0.5)
                        .offset(y: awake ? 0 : 5)
                        .scaleEffect(awake ? 1 : 0.9)
                }
            }
            Text(requiredDone == Self.required.count ? "Todos acordados" : "Passo \(min(requiredDone + 1, Self.required.count)) de \(Self.required.count)")
                .textStyle(.caption).monospacedDigit().foregroundStyle(Color.textSubtle)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(requiredDone) de \(Self.required.count) prontos")
    }

    private func symbol(_ i: Item) -> String {
        switch i { case .agent: "power"; case .brain: "brain"; case .notifications: "bell.badge"; case .folders: "folder"; case .computer: "desktopcomputer"; case .voice: "waveform" }
    }
    private func stepTitle(_ i: Item) -> String {
        switch i {
        case .agent: "Ligar os Bots neste Mac"
        case .brain: "Qual IA você já usa?"
        case .notifications: "Saiba quando um Bot precisar de você"
        case .folders: "Deixe os Bots abrirem suas pastas"
        case .computer: "Computador dos Bots"
        case .voice: "Voz local"
        }
    }
    private func stepText(_ i: Item) -> String {
        switch i {
        case .agent: "Um programa pequeno que fica ligado em segundo plano e faz os Bots trabalharem aqui. Começa sozinho quando você entra no Mac."
        case .brain: "Os Bots pensam com ela, pelo plano que você já paga. Sem plano, use o grátis."
        case .notifications: "Avisamos quando um Bot terminar, tiver uma pergunta ou pedir sua aprovação."
        case .folders: "Para abrirem seus projetos em Documentos, Mesa e Transferências. O Mac pergunta uma vez: clique em Permitir."
        default: ""
        }
    }
    /// What changed since the step opened (an install running, the Mac said no), under its button.
    private func status(_ i: Item) -> String? {
        switch i {
        case .agent: busy || model.cloudStandby ? agentDetail : nil
        case .notifications: notificationsInSettings ? "Ligue em Ajustes do Sistema › Notificações › Bots (abrimos para você) e volte aqui." : nil
        case .folders: !agentOn ? "Primeiro ligue os Bots neste Mac." : folders == nil ? nil : foldersDetail
        default: nil
        }
    }

    /// A Bot wakes up for each thing ready, and a bar says how far along it is: a welcome, not a form.
    private var header: some View {
        let seeds = ["m:0:3", "m:5:5", "m:3:4", "m:9:2"]
        let all = requiredDone == Self.required.count
        return HStack(alignment: .center, spacing: Space.lg) {
            HStack(spacing: -10) {
                ForEach(seeds.indices, id: \.self) { i in
                    Mascot(seed: seeds[i], size: 46, blinks: true).asleep(i >= requiredDone)
                        .opacity(i < requiredDone ? 1 : 0.55)
                        .offset(y: i < requiredDone ? 0 : 4)
                }
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Space.xs) {
                Text(all ? "Tudo pronto para os Bots" : "Preparar este Mac").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                Text(all ? "Eles já trabalham neste Mac. O que sobrou é opcional." : "O que os seus Bots precisam para trabalhar aqui. Um botão para cada coisa; o resto é com a gente.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: Space.sm) {
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.surface2)
                            Capsule().fill(all ? Color.success : accent.fill)
                                .frame(width: g.size.width * CGFloat(requiredDone) / CGFloat(Self.required.count))
                        }
                    }
                    .frame(height: 6)
                    Text("\(requiredDone) de \(Self.required.count)").textStyle(.caption).monospacedDigit().foregroundStyle(Color.textMuted)
                }
                .padding(.top, 2)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(requiredDone) de \(Self.required.count) prontos")
            }
        }
    }

    private func section(_ title: String, _ items: [Item]) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text(title).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
            ForEach(items, id: \.self) { item($0) }
        }
    }

    /// Everything ready, as one line with its checks; open, the rows as they were (Trocar for the brain).
    private func doneGroup(_ items: [Item]) -> some View {
        VStack(spacing: 0) {
            Button { showDone.toggle() } label: {
                HStack(spacing: Space.md) {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 22)).foregroundStyle(Color.success).frame(width: 34)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(items.count == 1 ? "1 pronto" : "\(items.count) prontos").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text(items.map(name).joined(separator: " · ")).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    Spacer(minLength: Space.md)
                    Image(systemName: "chevron.down").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        .rotationEffect(.degrees(showDone || choosingBrain ? 180 : 0))
                }
                .padding(Space.md)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(showDone ? "Esconde os itens prontos" : "Mostra os itens prontos")
            if showDone || choosingBrain {
                VStack(spacing: Space.xs) { ForEach(items, id: \.self) { item($0) } }
                    .padding([.horizontal, .bottom], Space.xs)
                    .transition(.opacity)
            }
        }
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
    }

    private func name(_ i: Item) -> String {
        switch i {
        case .agent: "Agente"
        case .brain: engineInUse.map { "Cérebro (\($0.label))" } ?? "Cérebro"
        case .notifications: "Notificações"
        case .folders: "Pastas"
        case .computer: "Computador dos Bots"
        case .voice: "Voz"
        }
    }

    @ViewBuilder private func item(_ i: Item) -> some View {
        switch i {
        case .agent: row(done: agentOn, symbol: symbol(i), title: "Agente do Bots", detail: agentDetail) { actions(i) }
        case .brain: brainSection
        case .computer:
            row(done: computerReady, symbol: symbol(i), title: "Computador dos Bots", detail: computerReady ? "Pronto. Os Bots usam navegador e terminal nele." : "Um Linux só deles, para navegar e rodar programas sem mexer no seu Mac.", job: .computer) { actions(i) }
        case .voice:
            row(done: voice, symbol: symbol(i), title: "Voz local", detail: voice ? "Ligada: os Bots falam nas ligações e nos áudios." : "Para ligar para os Bots e ouvir as respostas.", job: .voice) { actions(i) }
        case .notifications:
            row(done: notifications, symbol: symbol(i), title: "Notificações", detail: notifications ? "Ligadas."
                : notificationsInSettings ? "Ligue em Ajustes do Sistema › Notificações › Bots (abrimos para você) e volte aqui."
                : "Para saber quando um Bot termina ou precisa de você.") { actions(i) }
        case .folders: row(done: foldersOk, symbol: symbol(i), title: "Pastas do Mac", detail: foldersDetail) { actions(i) }
        }
    }

    /// Each item's buttons, the same in its row and in its step.
    @ViewBuilder private func actions(_ i: Item) -> some View {
        switch i {
        case .agent:
            if model.cloudSilent {
                Button("Voltar para o Mac") { model.setCloudStandby(false) }.buttonStyle(BotButtonStyle(.primary, size: buttonSize))
            } else if !agentOn, !isDeveloper {
                Button(busy ? "Ligando…" : agent == .installed ? "Ligar de novo" : "Instalar e ligar") { Task { await installAgent() } }
                    .buttonStyle(lead(.agent)).disabled(busy)
            }
        case .brain: EmptyView()
        case .computer: if !computerReady { installButton(.computer, "Criar computador") }
        case .voice: if !voice { installButton(.voice, "Instalar voz") }
        case .notifications:
            if !notifications {
                Button(notificationsInSettings ? "Conferir" : "Permitir avisos") {
                    Task {
                        if !(await Notifier.shared.permitOrOpenSettings()) { notificationsInSettings = true }
                        await refresh()
                    }
                }
                .buttonStyle(lead(.notifications))
            }
        case .folders:
            // The Mac asks before botd reads Documentos and the others, and waits for a click (25/10: the Bots
            // hung 12 minutes on it with the Mac locked). Checking here makes the Mac ask while you're looking.
            if !foldersOk {
                if folders?.values.contains("denied") == true {
                    Button("Abrir Ajustes") {
                        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders")!)
                    }
                    .buttonStyle(BotButtonStyle(.secondary, size: buttonSize))
                }
                Button(checkingFolders ? "Verificando…" : folders == nil ? "Liberar pastas" : "Verificar de novo") { Task { await checkFolders() } }
                    .buttonStyle(lead(.folders)).disabled(checkingFolders || !agentOn)
            }
        }
    }

    /// Debug builds: `-previewFresh YES` shows the checklist as a Mac that has nothing yet.
    #if DEBUG
    private static let fresh = UserDefaults.standard.bool(forKey: "previewFresh")
    #else
    private static let fresh = false
    #endif
    private var isDeveloper: Bool { if Self.fresh { return false }; if case .developer = agent { return true } else { return false } }
    private var agentOn: Bool { !Self.fresh && !model.agentOffline && model.health != nil }
    private var agentDetail: String {
        // Bots na nuvem: the Mac's agent stands by while the cloud answers.
        if model.cloudStandby { return agentOn ? "Em espera: seus Bots estão trabalhando na nuvem." : "Seus Bots estão na nuvem, e ela não está respondendo agora. Volte para o Mac para eles trabalharem aqui." }
        if agentOn { return isDeveloper ? "Ligado (a sua versão de desenvolvimento)." : "Ligado. Ele começa sozinho quando você entra no Mac." }
        if busy { return "Instalando e entrando na sua conta…" }
        return "O programa que faz os Bots trabalharem neste Mac. Fica ligado em segundo plano."
    }
    private var brainReady: Bool { !Self.fresh && model.engines.contains { $0.isReady } }
    private var brainDetail: String {
        if let e = engineInUse { return "Usando \(e.label)." }
        return "O que faz os Bots pensarem. Escolha um:"
    }

    // MARK: the brain: tiles to pick one, and what the picked one needs

    @State private var choosingBrain = false
    private func ready(_ prefix: String) -> Bool {
        !Self.fresh && model.engines.contains { $0.isReady && ($0.id == prefix || $0.id.hasPrefix(prefix + "/") || (prefix == "local" && $0.id.hasPrefix("local:"))) }
    }
    /// The one "auto" uses: the same order as the agent (Claude, Codex, … local, the free one last).
    @State private var defaultEngine = "auto"
    private var engineInUse: EngineInfo? {
        guard !Self.fresh else { return nil }
        if defaultEngine != "auto", let chosen = model.engines.first(where: { $0.isReady && ($0.id == defaultEngine || $0.id.hasPrefix(defaultEngine + "/")) }) { return chosen }
        let order = ["cli:claude", "cli:codex", "cli:opencode", "cli:antigravity", "cli:grok", "cli:cursor", "local:", "api", "cli:opencode-vm"]
        for o in order {
            if let e = model.engines.first(where: { $0.isReady && ($0.id == o || (o.hasSuffix(":") && $0.id.hasPrefix(o)) || (o == "api" && !$0.id.hasPrefix("cli:") && !$0.id.hasPrefix("local:"))) }) { return e }
        }
        return nil
    }
    private func inUse(_ prefix: String) -> Bool {
        guard let id = engineInUse?.id else { return false }
        return prefix == "local" ? id.hasPrefix("local:") : id == prefix
    }

    /// One brain the Bots can think with, as a tile.
    private struct Brain: Identifiable {
        let id: String; let name: String; let domain: String; let symbol: String; let blurb: String; let engine: String
    }
    private var brains: [Brain] {
        var list = [
            Brain(id: "claude", name: "Claude", domain: "claude.ai", symbol: "sparkle", blurb: "O melhor para tarefas longas. Com a sua conta Claude Pro ou Max de sempre: não precisa de uma conta só para os Bots (nem do app).", engine: "cli:claude"),
            Brain(id: "codex", name: "ChatGPT", domain: "chatgpt.com", symbol: "bubble.left", blurb: "Pelo Codex, da OpenAI, com a sua conta do ChatGPT Plus ou Pro de sempre. No plano grátis do ChatGPT o Codex não roda.", engine: "cli:codex"),
        ]
        // Agent programs you already have here, each with its own sign-in.
        let others: [(String, String, String, String)] = [("cli:grok", "Grok", "x.ai", "bolt"), ("cli:antigravity", "Antigravity", "antigravity.google", "atom"), ("cli:opencode", "OpenCode", "opencode.ai", "chevron.left.forwardslash.chevron.right"), ("cli:cursor", "Cursor", "cursor.com", "cursorarrow")]
        for (engine, name, domain, symbol) in others where ready(engine) {
            list.append(Brain(id: engine, name: name, domain: domain, symbol: symbol, blurb: "Já está no seu Mac e usa o login que você fez nele.", engine: engine))
        }
        list.append(Brain(id: "free", name: "Grátis", domain: "deepseek.com", symbol: "gift", blurb: "DeepSeek, no computador dos Bots. Sem conta e sem custo; mais lento e mais simples.", engine: "cli:opencode-vm"))
        list.append(Brain(id: "local", name: "No seu Mac", domain: "lmstudio.ai", symbol: "desktopcomputer", blurb: "Um modelo que roda aqui, sem internet, pelo LM Studio, Ollama ou oMLX. Pede um Mac com bastante memória.", engine: "local"))
        return list
    }
    @State private var focusedBrain: String?
    private var focused: Brain? {
        // The one in use, else one this Mac already has signed in, else Grátis: Claude first asked a newcomer for a
        // Pro or Max plan before the Bots had done anything (activation review, 28/10).
        let key = focusedBrain ?? brains.first { inUse($0.engine) }?.id ?? brains.first { ready($0.engine) }?.id ?? "free"
        return brains.first { $0.id == key } ?? brains.first
    }

    @ViewBuilder private var brainSection: some View {
        VStack(spacing: 0) {
            row(done: brainReady, symbol: "brain", title: "Cérebro", detail: brainDetail, keepAction: true) {
                if brainReady {
                    Button(choosingBrain ? "Fechar" : "Trocar") { withAnimation(.easeOut(duration: Motion.fast)) { choosingBrain.toggle() } }
                        .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                }
            }
            if !brainReady || choosingBrain {
                brainPicker.padding([.horizontal, .bottom], Space.md).transition(.opacity)
            }
        }
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
    }

    private var brainPicker: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 92, maximum: 140), spacing: Space.xs)], spacing: Space.xs) {
                ForEach(brains) { brainTile($0) }
            }
            if let b = focused { brainDetailPanel(b) }
        }
    }

    /// The brain step as a question about you (Alex, 29/10: cards of engines weren't intuitive): which plan you
    /// already pay for, one row each, and one button that installs and signs in. The account choice and a model
    /// on the Mac stay under Ver tudo.
    @State private var answer: String?
    private var answers: [Brain] { brains.filter { $0.id != "local" } }
    private var chosen: Brain? {
        let key = answer ?? answers.first { inUse($0.engine) || ready($0.engine) }?.id ?? (claudeInstalled ? "claude" : "free")
        return answers.first { $0.id == key }
    }
    /// The brain, laid out like Alex's reference (29/10): on the left the question, a grid of tiles and one wide
    /// button; on the right the chosen one, big, with what it's good for.
    private var brainStep: some View {
        let left = VStack(alignment: .leading, spacing: Space.md) {
            VStack(alignment: .leading, spacing: 4) {
                Text(stepTitle(.brain)).scaledFont(size: 20, weight: .bold).tracking(-0.3).foregroundStyle(Color.text)
                Text(stepText(.brain)).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            }
            brainTiles
            Spacer(minLength: 0)
            brainGo
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
            HStack {
                Spacer()
                Button("Pular") { skip(.brain) }.fontWeight(.semibold)
                    .frame(minHeight: 32).contentShape(Rectangle())
            }
            .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.textMuted)
        }
        .padding(Space.xl)
        .frame(width: 360)
        // The rail on the left; the chosen brain, big, on the right while the window has room for it.
        return FirstRunFrame(steps: rail) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 0) { left; brainPreview.frame(width: 360) }
                left
            }
            .frame(height: 480)
        }
        .onAppear { buttonSize = .lg }
    }

    private var brainPreview: some View {
        let b = chosen
        return ZStack {
            // One hue: the accent fading to itself at 70%, not blue into violet (31/10 S10, 10/11). Kept translucent
            // over the card: the brain's name and blurb sit on it in the text colour.
            LinearGradient(colors: [accent.fill.opacity(0.55), accent.fill.opacity(0.55 * 0.7)], startPoint: .topTrailing, endPoint: .bottomLeading)
            if let b {
                VStack(spacing: Space.md) {
                    AppLogo(domain: b.domain, symbol: b.symbol, size: 72)
                        .shadow(color: accent.fill.opacity(0.7), radius: 24)
                    VStack(spacing: Space.xs) {
                        Text(b.name).scaledFont(size: 18, weight: .bold).foregroundStyle(Color.text)
                        Text(b.blurb).textStyle(.small).foregroundStyle(Color.text.opacity(0.8)).multilineTextAlignment(.center)
                            .frame(maxWidth: 280).fixedSize(horizontal: false, vertical: true)
                    }
                    if ready(b.engine) {
                        Label("Já está pronto neste Mac", systemImage: "checkmark.circle.fill").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.success)
                    }
                }
                .padding(Space.xl)
                .id(b.id)
                .transition(.pop(scale: 0.96, reduce: reduce))
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
        .padding(Space.sm)
        .motion(Motion.snappy, value: b?.id)
        .accessibilityHidden(true)
    }

    private var brainTiles: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.sm), count: 2), spacing: Space.sm) {
            ForEach(answers) { b in
                let on = chosen?.id == b.id
                Button { withAnimation(Motion.snappy) { answer = b.id } } label: {
                    tile(AppLogo(domain: b.domain, symbol: b.symbol, size: 30).shadow(color: on ? accent.fill.opacity(0.8) : .black.opacity(0.3), radius: on ? 12 : 6),
                         b.name, tileLine(b), on: on)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel("\(b.name), \(tileLine(b))")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func tileLine(_ b: Brain) -> String {
        if inUse(b.engine) || ready(b.engine) { return "Já está pronto" }
        switch b.id {
        case "claude": return "Plano Pro ou Max"
        case "codex": return "Plano Plus ou Pro"
        case "free": return "Sem conta, sem custo"
        default: return "Já está neste Mac"
        }
    }

    /// The one button: install, sign in, use. While it installs, its progress in its place.
    @ViewBuilder private var brainGo: some View {
        if let b = chosen ?? answers.first(where: { $0.id == "free" }) {
            let kind: SetupInstaller.Kind? = b.id == "claude" ? .brain : b.id == "codex" ? .codex : b.id == "free" ? .free : nil
            let job = kind.flatMap { installer.job($0) }
            let failed = job.map { if case .failed = $0.state { true } else { false } } ?? false
            if let job, job.state == .running || job.state == .waiting {
                JobStatus(job: job).frame(maxWidth: .infinity, alignment: .leading)
            } else {
                Button {
                    answer = b.id
                    switch b.id {
                    case "claude": use("cli:claude"); if claudeInstalled { MacSetup.signInClaude() } else { installer.start(.brain) }
                    case "codex": use("cli:codex"); installer.start(.codex)
                    case "free": use("cli:opencode-vm"); installer.start(.free)
                    default: use(b.engine)
                    }
                } label: {
                    HStack {
                        Text(failed ? "Tentar de novo" : b.id == "free" ? "Usar o grátis" : ready(b.engine) ? "Usar \(b.name)" : "Continuar com \(b.name)")
                        Spacer()
                        Image(systemName: "arrow.right")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(BotButtonStyle(.primary, size: .md))
                .keyboardShortcut(.defaultAction)
                if let job, failed { JobStatus(job: job) }
                else if b.id == "claude", claudeInstalled, !ready("cli:claude") {
                    Text("Abre o Claude para você entrar com a sua conta.").textStyle(.small).foregroundStyle(Color.textMuted)
                }
            }
        }
    }

    /// The brain step: one card per brain, what it's good for in a few words, and the chosen one's button below.
    private var brainCards: some View {
        VStack(spacing: Space.md) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 220), spacing: Space.sm)], spacing: Space.sm) {
                ForEach(brains) { brainCard($0) }
            }
            if let b = focused { brainDetailPanel(b) }
        }
        .frame(maxWidth: 640)
    }

    private func tagline(_ b: Brain) -> String {
        switch b.id {
        case "claude": "Com o seu Claude Pro ou Max"
        case "codex": "Com o seu ChatGPT Plus ou Pro"
        case "free": "Sem conta e sem custo"
        case "local": "Roda aqui, sem internet"
        default: "Já está neste Mac"
        }
    }

    private func brainCard(_ b: Brain) -> some View {
        let selected = focused?.id == b.id
        let using = inUse(b.engine), isReady = ready(b.engine)
        return Button { withAnimation(Motion.snappy) { focusedBrain = b.id } } label: {
            VStack(alignment: .leading, spacing: Space.sm) {
                HStack(alignment: .top) {
                    AppLogo(domain: b.domain, symbol: b.symbol, size: 40)
                    Spacer()
                    if using || isReady {
                        Text(using ? "Em uso" : "Pronto").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.success)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Capsule().fill(Color.success.opacity(0.14)))
                    } else if b.id == "free" {
                        Text("Para começar").textStyle(.caption).fontWeight(.semibold).foregroundStyle(accent.ink).lineLimit(1).fixedSize()
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Capsule().fill(accent.fill.opacity(0.14)))
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(b.name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    Text(tagline(b)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
            .padding(Space.md)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(selected ? accent.fill.opacity(0.10) : Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(selected ? accent.fill : Color.border, lineWidth: selected ? 2 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel("\(b.name), \(tagline(b)), \(using ? "em uso" : isReady ? "pronto" : "não instalado")")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func brainTile(_ b: Brain) -> some View {
        let selected = focused?.id == b.id
        let using = inUse(b.engine), isReady = ready(b.engine)
        return Button { withAnimation(.easeOut(duration: Motion.fast)) { focusedBrain = b.id } } label: {
            VStack(spacing: 6) {
                AppLogo(domain: b.domain, symbol: b.symbol, size: 30)
                Text(b.name).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                HStack(spacing: 4) {
                    if using { Circle().fill(Color.success).frame(width: 6, height: 6) }
                    Text(using ? "Em uso" : isReady ? "Pronto" : b.id == "claude" && claudeInstalled ? "Entrar" : "Instalar").textStyle(.caption)
                        .foregroundStyle(using ? Color.success : Color.textSubtle)
                }
            }
            .frame(maxWidth: .infinity).padding(.vertical, Space.sm)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(selected ? accent.fill : .clear, lineWidth: 1.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(b.name), \(using ? "em uso" : isReady ? "pronto" : "não instalado")")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    /// What the selected brain needs: its account, its progress, and one button.
    @ViewBuilder private func brainDetailPanel(_ b: Brain) -> some View {
        let job: SetupInstaller.Job? = b.id == "claude" ? installer.job(.brain) : b.id == "codex" ? installer.job(.codex) : b.id == "free" ? installer.job(.free) : nil
        let isReady = ready(b.engine), using = inUse(b.engine)
        VStack(alignment: .leading, spacing: Space.sm) {
            if let job, !isReady, job.state != .done { JobStatus(job: job) }
            else { Text(b.blurb).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true) }
            // The account and the button on one line.
            HStack(spacing: Space.sm) {
                if b.id == "claude" || b.id == "codex" {
                    Text("Conta").textStyle(.small).foregroundStyle(Color.textMuted)
                    SegmentTabs([(true, "Login deste Mac"), (false, "Conta só dos Bots")], selection: Binding(
                        get: { b.id == "claude" ? !ownClaude : macCodex },
                        set: { mac in
                            if b.id == "claude" { ownClaude = !mac; MacSetup.setClaudeOwnAccount(!mac); if !mac { MacSetup.signInClaude() } }
                            else { macCodex = mac; MacSetup.setCodexMacAccount(mac); if !mac { installer.start(.codex) } }
                        }))
                }
                Spacer(minLength: Space.sm)
                brainAction(b, ready: isReady, using: using)
            }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
        .animation(.easeOut(duration: Motion.fast), value: job)
    }

    @ViewBuilder private func brainAction(_ b: Brain, ready isReady: Bool, using: Bool) -> some View {
        if using {
            Label("Em uso", systemImage: "checkmark").textStyle(.small).foregroundStyle(Color.success)
        } else if isReady {
            Button("Usar \(b.name)") { use(b.engine == "local" ? (firstLocal ?? "local") : b.engine) }.buttonStyle(BotButtonStyle(.primary, size: buttonSize))
        } else {
            switch b.id {
            case "claude":
                if !claudeInstalled { installButton(.brain, "Instalar o Claude Code", primary: brainLeads) { use("cli:claude") } }
                else { Button(ownClaude ? "Entrar com a conta dos Bots" : "Entrar no Claude") { MacSetup.signInClaude() }.buttonStyle(lead(.brain)) }
            case "codex": installButton(.codex, macCodex ? "Instalar o Codex" : "Instalar e entrar", primary: brainLeads) { use("cli:codex") }
            case "free": installButton(.free, "Instalar o grátis", primary: brainLeads) { use("cli:opencode-vm") }
            case "local": Button("Baixar o LM Studio") { NSWorkspace.shared.open(URL(string: "https://lmstudio.ai")!) }.buttonStyle(lead(.brain))
            default: EmptyView()
            }
        }
    }

    /// Makes this brain the one every Bot uses (a Bot with its own choice keeps it).
    @State private var savingEngine = 0
    private func use(_ id: String) {
        defaultEngine = id
        savingEngine += 1
        Task {
            do { try await model.store.setDefaultEngine(id) } catch { self.error = error.localizedDescription }
            savingEngine -= 1
        }
    }
    private var firstLocal: String? { model.engines.first { $0.isReady && $0.id.hasPrefix("local:") }?.id }
    @State private var macCodex = MacSetup.codexMacAccount
    @State private var ownClaude = MacSetup.claudeOwnAccount

    private var computerReady: Bool {
        if Self.fresh { return false }
        switch model.computer.phase { case .asleep, .waking, .awake: return true; default: return false }
    }

    private func refresh() async {
        agent = Self.fresh ? .missing : MacSetup.agent()
        claudeInstalled = !Self.fresh && MacSetup.claudeInstalled
        // (Not while a choice is being saved: the read could still bring back the old one.)
        if !Self.fresh, savingEngine == 0, let d = try? await model.store.defaultEngine(), savingEngine == 0 { defaultEngine = d }
        voice = Self.fresh ? false : await MacSetup.voiceRunning()
        notifications = Self.fresh ? false : await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .authorized
        await model.computer.refresh()
    }

    private func installAgent() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            if DirectServer.current != nil { try await LocalServer.startIndependent(); return }
            try await Task.detached { try MacSetup.installAgent() }.value
            agent = MacSetup.agent()
        } catch { self.error = error.localizedDescription }
    }

    /// The row's button while its installer isn't running (it shows its progress instead).
    /// `chosen`: what tapping it also decides (the brain you installed becomes the one in use).
    @ViewBuilder private func installButton(_ kind: SetupInstaller.Kind, _ title: String, primary: Bool = false, chosen: (() -> Void)? = nil) -> some View {
        switch installer.job(kind)?.state {
        case .running?, .waiting?: EmptyView()
        case .failed?: Button("Tentar de novo") { chosen?(); installer.start(kind) }.buttonStyle(BotButtonStyle(primary ? .primary : .secondary, size: buttonSize))
        default: Button(title) { chosen?(); installer.start(kind) }.buttonStyle(BotButtonStyle(primary ? .primary : .secondary, size: buttonSize))
        }
    }

    private func row<C: View>(done: Bool, symbol: String, title: String, detail: String, job kind: SetupInstaller.Kind? = nil, keepAction: Bool = false, @ViewBuilder action: () -> C) -> some View {
        let job = kind.flatMap { installer.job($0) }
        // Its installer just finished: done now, before the next check confirms it.
        // (Not the brain: after installing, it still needs your Claude sign-in.)
        let done = done || (job?.state == .done && kind != .brain)
        let working = job?.state == .running || job?.state == .waiting
        let failed = job.map { if case .failed = $0.state { true } else { false } } ?? false
        return HStack(alignment: .center, spacing: Space.md) {
            Group {
                if working && !done { ProgressView().controlSize(.small) }
                else if done { Image(systemName: "checkmark.circle.fill").font(.system(size: 22)).foregroundStyle(Color.success) }
                else if failed { Image(systemName: "exclamationmark.circle.fill").font(.system(size: 22)).foregroundStyle(Color.danger) }
                else {
                    // Still to do: what it is, in the app's color, instead of an empty dashed circle.
                    Image(systemName: symbol).font(.system(size: 15, weight: .medium)).foregroundStyle(accent.ink)
                        .frame(width: 34, height: 34)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(accent.fill.opacity(0.14)))
                }
            }
            .frame(width: 34, height: 34)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                if let job, !done, job.state != .done { JobStatus(job: job) } else {
                    Text(detail).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: Space.md)
            if !done || keepAction { action() }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(done ? Color.surface2.opacity(0.5) : Color.surface))
        .animation(.easeOut(duration: Motion.fast), value: job)
    }
}

/// What an installer is doing: its step, a bar when it knows how far it is, and the time so far;
/// or what went wrong. Also on the computer's screen, where "Criar computador" starts the same installer.
struct JobStatus: View {
    let job: SetupInstaller.Job
    var body: some View {
        switch job.state {
        case .failed(let why):
            Text(why).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
        case .done:
            Text("Pronto.").textStyle(.small).foregroundStyle(Color.textMuted)
        case .waiting:
            Text("Esperando a instalação anterior terminar…").textStyle(.small).foregroundStyle(Color.textMuted)
        case .running:
            VStack(alignment: .leading, spacing: 6) {
                TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
                    Text(job.step + (job.startedAt.map { " · " + Self.elapsed($0, ctx.date) } ?? ""))
                        .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                }
                if let p = job.progress { ProgressView(value: p).progressViewStyle(.linear).frame(maxWidth: 260) }
            }
        }
    }
    static func elapsed(_ from: Date, _ now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(from)))
        return s < 60 ? "\(s) s" : "\(s / 60) min \(s % 60) s"
    }
}

