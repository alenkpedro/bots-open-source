// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import WebKit
import BotKitUI

// Plugins (Pessoa1's item 15; turned on per person in the admin panel, "plugins"): a folder per
// plugin in ~/Library/Application Support/BotClone/Plugins with a manifest.json and an HTML page. The
// page shows where its manifest says (a button in the sidebar that opens it, or a section in a
// conversation's panel) and talks to the app through window.bots, a stable API: reading is always
// allowed (a snapshot of the Bots, chats, work and what waits for you, and a "change" event);
// acting (sending a message, a task, a notice) only with a permission the manifest asks for and you
// grant once. Saving a file in the folder reloads it, without restarting the app.

/// manifest.json
struct PluginManifest: Codable, Hashable {
    var id: String
    var name: String
    var version: String?
    var description: String?
    /// An SF Symbol for its button.
    var icon: String?
    /// The page, relative to the folder (index.html when missing).
    var entry: String?
    /// Where it shows: "sidebar" (a button that opens it) and/or "conversation" (in the chat's panel).
    var slots: [String]
    /// What it may do besides reading: "send_message", "create_task", "notify".
    var permissions: [String]?
}

struct Plugin: Identifiable, Hashable {
    let manifest: PluginManifest
    let folder: URL
    var id: String { manifest.id }
    var entry: URL { folder.appending(path: manifest.entry ?? "index.html") }
}

@MainActor @Observable
final class PluginHost {
    static let shared = PluginHost()
    static let folder = MacSetup.support.appending(path: "Plugins")
    private(set) var plugins: [Plugin] = []
    /// Bumped when a plugin's files change: its pages reload.
    private(set) var generation = 0
    private(set) var problems: [String] = []
    private var watchers: [DispatchSourceFileSystemObject] = []

    func plugins(in slot: String) -> [Plugin] { plugins.filter { $0.manifest.slots.contains(slot) } }

    /// Reads the folder again (and watches it): new, changed and removed plugins.
    func load() {
        try? FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
        var found: [Plugin] = [], problems: [String] = []
        let dirs = (try? FileManager.default.contentsOfDirectory(at: Self.folder, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
        for dir in dirs.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) where (try? dir.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
            let file = dir.appending(path: "manifest.json")
            guard let data = try? Data(contentsOf: file) else { continue }
            do {
                var m = try JSONDecoder().decode(PluginManifest.self, from: data)
                m.slots = m.slots.filter { ["sidebar", "conversation"].contains($0) }
                guard !m.id.isEmpty, !m.slots.isEmpty else { problems.append("\(dir.lastPathComponent): o manifest precisa de id e de slots (sidebar ou conversation)."); continue }
                found.append(Plugin(manifest: m, folder: dir))
            } catch { problems.append("\(dir.lastPathComponent): manifest.json não está certo (\(error.localizedDescription)).") }
        }
        plugins = found
        self.problems = problems
        generation += 1
        watch([Self.folder] + found.map(\.folder))
    }

    private func watch(_ dirs: [URL]) {
        watchers.forEach { $0.cancel() }
        watchers = dirs.compactMap { dir in
            let fd = open(dir.path, O_EVTONLY)
            guard fd >= 0 else { return nil }
            let src = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete], queue: .main)
            src.setEventHandler { [weak self] in
                // A save is often several writes: one reload after they settle.
                self?.pending?.cancel()
                self?.pending = Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .milliseconds(300))
                    if !Task.isCancelled { self?.load() }
                }
            }
            src.setCancelHandler { close(fd) }
            src.resume()
            return src
        }
    }
    private var pending: Task<Void, Never>?

    // MARK: permissions (asked once per plugin and permission, remembered here)

    private func grantKey(_ plugin: String, _ permission: String) -> String { "pluginGrant.\(plugin).\(permission)" }
    func granted(_ plugin: Plugin, _ permission: String) -> Bool? {
        UserDefaults.standard.object(forKey: grantKey(plugin.id, permission)) as? Bool
    }
    func setGranted(_ plugin: Plugin, _ permission: String, _ on: Bool?) {
        if let on { UserDefaults.standard.set(on, forKey: grantKey(plugin.id, permission)) } else { UserDefaults.standard.removeObject(forKey: grantKey(plugin.id, permission)) }
    }
    static func permissionText(_ p: String) -> String {
        switch p {
        case "send_message": "mandar mensagens aos seus Bots"
        case "create_task": "criar tarefas no quadro das suas equipes"
        case "notify": "mostrar avisos"
        default: p
        }
    }

    /// A small working example, to start from.
    static func writeExample() throws {
        let dir = folder.appending(path: "exemplo")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let manifest = """
        {
          "id": "exemplo",
          "name": "Quem está trabalhando",
          "version": "1.0",
          "description": "Mostra os Bots trabalhando agora e manda um oi para o Bot principal.",
          "icon": "person.2.wave.2",
          "entry": "index.html",
          "slots": ["sidebar", "conversation"],
          "permissions": ["send_message"]
        }
        """
        let page = """
        <!doctype html><meta charset="utf-8">
        <style>body{font:14px -apple-system,sans-serif;margin:16px;color:#e8e8ea;background:transparent}li{margin:6px 0}button{font:inherit;padding:6px 12px;border-radius:99px;border:0;background:#38bdf8;color:#000}</style>
        <h3>Trabalhando agora</h3><ul id="list"></ul>
        <p id="where"></p><button id="hi">Mandar oi</button>
        <script>
        async function draw() {
          const s = await bots.snapshot();
          const names = Object.fromEntries(s.bots.map(b => [b.id, b.name]));
          const working = s.runs.filter(r => r.status === 'running');
          document.getElementById('list').innerHTML = working.length
            ? working.map(r => `<li>${names[r.botId] ?? 'Bot'}: ${r.activity ?? 'trabalhando'}</li>`).join('')
            : '<li>Ninguém trabalhando.</li>';
          document.getElementById('where').textContent = bots.context.conversationId ? 'Nesta conversa: ' + bots.context.conversationId : '';
        }
        bots.on('change', draw); draw();
        document.getElementById('hi').onclick = async () => {
          const s = await bots.snapshot();
          const chat = bots.context.conversationId ?? s.conversations.find(c => c.kind === 'direct')?.id;
          try { await bots.act('send_message', { conversationId: chat, text: 'Oi! (mandado pelo plugin de exemplo)' }); }
          catch (e) { alert(e.message); }
        };
        </script>
        """
        try Data(manifest.utf8).write(to: dir.appending(path: "manifest.json"))
        try Data(page.utf8).write(to: dir.appending(path: "index.html"))
        try Data(apiDoc.utf8).write(to: folder.appending(path: "LEIA-ME.md"))
    }

    static let apiDoc = """
    # Plugins do Bots

    Cada plugin é uma pasta aqui com `manifest.json` e uma página HTML. Salvar um arquivo recarrega o plugin.

    ## manifest.json
    - `id`, `name`, `version`, `description`, `icon` (um SF Symbol), `entry` (index.html se faltar)
    - `slots`: onde aparece. `sidebar` (um botão na barra lateral que abre o plugin) e/ou `conversation` (no painel da conversa)
    - `permissions`: o que pode fazer além de ler. `send_message`, `create_task`, `notify`. Cada uma é pedida a você uma vez.

    ## API (window.bots, versão 1, estável)
    - `bots.version` → 1
    - `bots.context` → `{ slot, conversationId }` (conversationId só no painel da conversa)
    - `await bots.snapshot()` → `{ bots, conversations, messages, runs, questions, approvals, routines, tasks }` (só leitura; as últimas 200 mensagens)
    - `bots.on('change', fn)` → chamado quando algo muda; `bots.on('context', fn)` quando a conversa do painel muda
    - `await bots.act('open_conversation', { conversationId })` → abre a conversa (sem permissão)
    - `await bots.act('send_message', { conversationId, text })` → precisa de `send_message`
    - `await bots.act('create_task', { conversationId, title, body? })` → no quadro da equipe; precisa de `create_task`
    - `await bots.act('notify', { title, body })` → precisa de `notify`
    """
}

// MARK: the page and its bridge

/// What a plugin reads (window.bots.snapshot): plain values only, the last 200 messages.
@MainActor func pluginSnapshot(_ model: AppModel) -> [String: Any] {
    let iso = ISO8601DateFormatter()
    let d = { (date: Date?) in date.map { iso.string(from: $0) } as Any }
    return [
        "bots": model.myBots.filter { !$0.hidden }.map { ["id": $0.id, "name": $0.name, "label": $0.label as Any, "primary": $0.id == model.primaryBotId] },
        "conversations": model.conversations.values.map { c in ["id": c.id, "kind": c.kind, "title": c.title as Any, "botIds": c.botIds, "team": c.isTeam, "folder": c.isFolder,
                                                                 "lastMessageAt": d(c.lastMessageAt)] },
        "messages": model.messages.values.sorted { $0.createdAt < $1.createdAt }.suffix(200).filter { model.isBackstage($0) == false }.map { m in
            ["id": m.id, "conversationId": m.conversationId, "author": m.authorKind, "botId": m.authorBotId as Any, "kind": m.kind, "body": m.body, "createdAt": d(m.createdAt)] },
        "runs": model.runs.values.filter { ["queued", "running", "waiting_user"].contains($0.status) }.map { r in
            ["id": r.id, "botId": r.botId, "conversationId": r.conversationId, "status": r.status, "startedAt": d(r.startedAt), "activity": model.activity(r, in: r.conversationId) as Any] },
        "questions": model.questions.values.filter { $0.status == "open" }.map { ["id": $0.id, "botId": $0.botId, "prompt": $0.prompt, "options": $0.options] },
        "approvals": model.approvals.values.filter { $0.status == "pending" }.map { ["id": $0.id, "botId": $0.botId, "summary": $0.summary] },
        "routines": model.routines.values.map { ["id": $0.id, "botId": $0.botId, "name": $0.name, "enabled": $0.enabled, "nextRunAt": d($0.nextRunAt)] },
        "tasks": model.teamItems.values.filter { $0.kind == "task" }.map { ["id": $0.id, "conversationId": $0.conversationId, "title": $0.title, "status": $0.status] },
    ]
}

struct PluginView: NSViewRepresentable {
    @Environment(AppModel.self) private var model
    let plugin: Plugin
    let slot: String
    var conversationId: String? = nil
    let generation: Int

    func makeCoordinator() -> Bridge { Bridge(plugin: plugin, slot: slot) }

    func makeNSView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        let api = """
        (() => {
          let seq = 0; const waiting = {}; const listeners = {};
          let context = \(Bridge.json(["slot": slot, "conversationId": conversationId as Any]));
          const call = (method, args) => new Promise((ok, fail) => { const id = ++seq; waiting[id] = { ok, fail };
            window.webkit.messageHandlers.bots.postMessage({ id, method, args: args ?? {} }); });
          window.__botsReply = (id, error, value) => { const w = waiting[id]; delete waiting[id]; if (!w) return; error ? w.fail(new Error(error)) : w.ok(value); };
          window.__botsEmit = (event, data) => { if (event === 'context') context = data; (listeners[event] || []).forEach(fn => { try { fn(data); } catch (e) { console.error(e); } }); };
          window.bots = Object.freeze({
            version: 1,
            get context() { return context; },
            snapshot: () => call('snapshot'),
            on: (event, fn) => { (listeners[event] = listeners[event] || []).push(fn); },
            act: (action, args) => call('act', { action, ...(args || {}) }),
          });
        })();
        """
        c.userContentController.addUserScript(WKUserScript(source: api, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        c.userContentController.add(context.coordinator, name: "bots")
        let web = WKWebView(frame: .zero, configuration: c)
        web.setValue(false, forKey: "drawsBackground")
        context.coordinator.web = web
        context.coordinator.model = model
        context.coordinator.conversationId = conversationId
        context.coordinator.startWatching()
        web.loadFileURL(plugin.entry, allowingReadAccessTo: plugin.folder)
        context.coordinator.loaded = generation
        return web
    }

    func updateNSView(_ web: WKWebView, context: Context) {
        let b = context.coordinator
        if b.loaded != generation { b.loaded = generation; web.loadFileURL(plugin.entry, allowingReadAccessTo: plugin.folder) }
        if b.conversationId != conversationId {
            b.conversationId = conversationId
            web.evaluateJavaScript("window.__botsEmit && window.__botsEmit('context', \(Bridge.json(["slot": slot, "conversationId": conversationId as Any])))")
        }
    }

    static func dismantleNSView(_ web: WKWebView, coordinator: Bridge) {
        coordinator.stop()
        web.configuration.userContentController.removeScriptMessageHandler(forName: "bots")
    }

    @MainActor final class Bridge: NSObject, WKScriptMessageHandler {
        let plugin: Plugin
        let slot: String
        weak var web: WKWebView?
        weak var model: AppModel?
        var conversationId: String?
        var loaded = -1
        private var timer: Timer?
        private var lastKey = ""

        init(plugin: Plugin, slot: String) { self.plugin = plugin; self.slot = slot }

        static func json(_ v: Any) -> String {
            (try? JSONSerialization.data(withJSONObject: v, options: [.fragmentsAllowed])).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        }

        /// "change" when what a plugin can read changed (checked twice a second, cheaply).
        func startWatching() {
            timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, let model = self.model else { return }
                    let key = "\(model.messages.count)|\(model.runs.values.filter { $0.status == "running" || $0.status == "queued" }.map(\.id).sorted())|\(model.questions.values.filter { $0.status == "open" }.count)|\(model.approvals.values.filter { $0.status == "pending" }.count)|\(model.teamItems.count)|\(model.bots.count)"
                    if key != self.lastKey { self.lastKey = key; self.web?.evaluateJavaScript("window.__botsEmit && window.__botsEmit('change')") }
                }
            }
        }
        func stop() { timer?.invalidate(); timer = nil }

        nonisolated func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            let body = message.body as? [String: Any] ?? [:]
            let id = body["id"] as? Int ?? 0, method = body["method"] as? String ?? "", args = body["args"] as? [String: Any] ?? [:]
            MainActor.assumeIsolated {
                Task { @MainActor in
                    do { reply(id, nil, try await handle(method, args)) }
                    catch { reply(id, error.localizedDescription, nil) }
                }
            }
        }

        private func reply(_ id: Int, _ error: String?, _ value: Any?) {
            web?.evaluateJavaScript("window.__botsReply(\(id), \(error.map { Self.json($0) } ?? "null"), \(Self.json(value ?? NSNull())))")
        }

        struct Refused: LocalizedError { let errorDescription: String? }

        private func handle(_ method: String, _ args: [String: Any]) async throws -> Any {
            guard let model else { throw Refused(errorDescription: "O app não está pronto.") }
            switch method {
            case "snapshot": return pluginSnapshot(model)
            case "act": break
            default: throw Refused(errorDescription: "Método desconhecido: \(method)")
            }
            let action = args["action"] as? String ?? ""
            let conversation = (args["conversationId"] as? String).flatMap { model.conversations[$0] != nil ? $0 : nil }
            switch action {
            case "open_conversation":
                guard let conversation else { throw Refused(errorDescription: "Conversa não encontrada.") }
                model.selectedConversationId = conversation
                return true
            case "send_message":
                try ask("send_message")
                guard let conversation, let text = (args["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { throw Refused(errorDescription: "Faltou conversationId ou text.") }
                model.send(String(text.prefix(20_000)), to: conversation)
                return true
            case "create_task":
                try ask("create_task")
                guard let conversation, model.conversations[conversation]?.isTeam == true, let title = args["title"] as? String, !title.isEmpty else { throw Refused(errorDescription: "create_task precisa de uma equipe (conversationId) e de title.") }
                model.addTeamItem(conversation, kind: "task", title: String(title.prefix(400)), body: String((args["body"] as? String ?? "").prefix(40_000)))
                return true
            case "notify":
                try ask("notify")
                let title = args["title"] as? String ?? plugin.manifest.name
                Notifier.shared.post(id: "plugin-\(plugin.id)-\(UUID().uuidString.prefix(6))", conversationId: conversation ?? "", title: title, body: args["body"] as? String ?? "")
                return true
            default:
                throw Refused(errorDescription: "Ação desconhecida: \(action)")
            }
        }

        /// The manifest asked for it and you said yes (asked here the first time).
        private func ask(_ permission: String) throws {
            guard plugin.manifest.permissions?.contains(permission) == true else { throw Refused(errorDescription: "O manifest deste plugin não pede \(permission).") }
            switch PluginHost.shared.granted(plugin, permission) {
            case true?: return
            case false?: throw Refused(errorDescription: "Você não permitiu \(PluginHost.permissionText(permission)).")
            case nil:
                let alert = NSAlert()
                alert.messageText = "Permitir que \(plugin.manifest.name) possa \(PluginHost.permissionText(permission))?"
                alert.informativeText = "Vale só para este plugin. Você pode mudar em Ajustes › Plugins."
                alert.addButton(withTitle: "Permitir"); alert.addButton(withTitle: "Não permitir")
                let ok = alert.runModal() == .alertFirstButtonReturn
                PluginHost.shared.setGranted(plugin, permission, ok)
                if !ok { throw Refused(errorDescription: "Você não permitiu \(PluginHost.permissionText(permission)).") }
            }
        }
    }
}

// MARK: where they show

/// The sidebar's plugin buttons; each opens its plugin in a window over the app.
/// The sidebar's plugins: one button that lists them (a button each filled the bar past its edge with
/// a few plugins; Pessoa1 and Alex, 22/10). A click on one opens it, as before.
struct PluginButtons: View {
    @Environment(AppModel.self) private var model
    @State private var open: Plugin?
    @State private var list = false
    private var host: PluginHost { PluginHost.shared }
    var body: some View {
        let plugins = host.plugins(in: "sidebar")
        if model.features.contains("plugins"), !plugins.isEmpty {
            IconButton("puzzlepiece.extension", label: plugins.count == 1 ? plugins[0].manifest.name : "Plugins (\(plugins.count))", size: 36) { list.toggle() }
                .popover(isPresented: $list, arrowEdge: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Plugins").textStyle(.caption).foregroundStyle(Color.textMuted).padding(.horizontal, Space.sm).padding(.top, Space.xs)
                        ForEach(plugins) { p in
                            Button { list = false; open = p } label: {
                                HStack(spacing: Space.sm) {
                                    Image(systemName: p.manifest.icon ?? "puzzlepiece.extension").frame(width: 20).foregroundStyle(Color.textMuted)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(p.manifest.name).textStyle(.body).foregroundStyle(Color.text).lineLimit(1)
                                        if let d = p.manifest.description, !d.isEmpty { Text(d).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                                    }
                                    Spacer(minLength: 0)
                                }
                                .padding(.horizontal, Space.sm).padding(.vertical, 6).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(Space.xs).frame(width: 260).solidPopover()
                }
                .sheet(item: $open) { p in PluginSheet(plugin: p) }
        }
    }
}

struct PluginSheet: View {
    let plugin: Plugin
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label(plugin.manifest.name, systemImage: plugin.manifest.icon ?? "puzzlepiece.extension").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Spacer()
                Button("Recarregar") { PluginHost.shared.load() }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                Button("Fechar") { dismiss() }.buttonStyle(BotButtonStyle(.secondary, size: .sm)).keyboardShortcut(.cancelAction)
            }
            .padding(Space.md)
            Divider()
            PluginView(plugin: plugin, slot: "sidebar", generation: PluginHost.shared.generation)
        }
        .frame(width: 720, height: 560).background(Color.bg)
    }
}

/// A conversation's panel: each "conversation" plugin, with that chat as its context.
struct ConversationPlugins: View {
    @Environment(AppModel.self) private var model
    let conversationId: String
    var body: some View {
        if model.features.contains("plugins") {
            ForEach(PluginHost.shared.plugins(in: "conversation")) { p in
                VStack(alignment: .leading, spacing: Space.xs) {
                    Label(p.manifest.name, systemImage: p.manifest.icon ?? "puzzlepiece.extension").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                    PluginView(plugin: p, slot: "conversation", conversationId: conversationId, generation: PluginHost.shared.generation)
                        .frame(height: 280)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.md))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.border))
                }
            }
        }
    }
}

/// Ajustes › Plugins: the folder, what's in it (and what's wrong with it), each plugin's permissions.
struct PluginSettings: View {
    private var host: PluginHost { PluginHost.shared }
    @State private var note: String?
    var body: some View {
        SettingsGroup("") {
            SettingsRow("Pasta dos plugins", detail: "Cada plugin é uma pasta com manifest.json e uma página HTML. Salvar um arquivo recarrega o plugin; o LEIA-ME explica a API.") {
                HStack(spacing: Space.xs) {
                    Button("Criar exemplo") {
                        do { try PluginHost.writeExample(); host.load(); note = "Exemplo criado em Plugins/exemplo." } catch { note = error.localizedDescription }
                    }
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    Button("Abrir pasta") { try? FileManager.default.createDirectory(at: PluginHost.folder, withIntermediateDirectories: true); NSWorkspace.shared.open(PluginHost.folder) }
                        .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
            }
            if let note { Text(note).textStyle(.small).foregroundStyle(Color.link).padding(.horizontal, Space.md).padding(.bottom, Space.xs) }
            ForEach(host.problems, id: \.self) { p in
                Label(p, systemImage: "exclamationmark.triangle").textStyle(.small).foregroundStyle(Color.warning).padding(.horizontal, Space.md).padding(.bottom, Space.xs)
            }
        }
        if host.plugins.isEmpty {
            Text("Nenhum plugin ainda. Crie o exemplo para ver como funciona.").textStyle(.small).foregroundStyle(Color.textMuted)
        }
        ForEach(host.plugins) { p in
            SettingsGroup(p.manifest.name) {
                SettingsRow(p.manifest.description ?? p.manifest.id, detail: "Versão \(p.manifest.version ?? "—") · aparece \(p.manifest.slots.map { $0 == "sidebar" ? "na barra lateral" : "no painel da conversa" }.joined(separator: " e "))") { EmptyView() }
                ForEach(p.manifest.permissions ?? [], id: \.self) { perm in
                    SettingsRow("Pode \(PluginHost.permissionText(perm))", detail: nil) {
                        Toggle("", isOn: Binding(get: { host.granted(p, perm) == true }, set: { host.setGranted(p, perm, $0) })).labelsHidden().toggleStyle(.switch)
                    }
                }
            }
        }
    }
}
