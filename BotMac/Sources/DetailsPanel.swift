// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UniformTypeIdentifiers
import QuickLook
import BotKitUI

/// S05: the Bot's page, beside the chat and as Editar Bot (DetailsPanel(bot:, editor: true), from the Bot's
/// right-click menu in the sidebar). The page itself is BotPage.swift (12/11); this keeps the parts it reuses.
struct DetailsPanel: View {
    @Environment(AppModel.self) private var model
    @AppStorage(AppModel.advancedKey) private var advanced = false
    let bot: Bot
    @State private var showScreen = false
    /// Editar Bot (the right-click menu): the same page, in a sheet.
    var editor = false
    @Environment(\.dismiss) private var dismiss
    @State private var openRoutine: Routine?
    /// Picking several routines: Pausar and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var routineBulk = BulkSelection<String>()
    @State private var routineNote: String?

    /// Routines from a JSON file (RoutineImport.swift) for this Bot.
    private func importRoutines() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]; panel.message = "Escolha o arquivo de rotinas (veja o modelo)"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task {
            do { let n = try await model.importRoutines(from: url, botId: bot.id); routineNote = n == 1 ? "1 rotina importada." : "\(n) rotinas importadas." }
            catch { routineNote = error.localizedDescription }
        }
    }
    private func saveRoutineTemplate() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "modelo-rotina.json"; panel.allowedContentTypes = [.json]
        guard panel.runModal() == .OK, let url = panel.url else { return }
        routineNote = (try? Data(RoutineImport.template.utf8).write(to: url)) == nil ? "Não deu para salvar o modelo." : "Modelo salvo. Edite e importe aqui."
    }

    private var current: Bot { model.bots[bot.id] ?? bot }
    private var conversationId: String? { model.directConversation(of: bot.id)?.id }

    var body: some View {
        // The Bot's page (BotPage.swift, 12/11): the panel and Editar Bot are one page now, which reuses the
        // routines, queue, brain, usage and access below as they are.
        BotPage(bot: current, inSheet: editor, parts: BotPageParts(
            brain: AnyView(brain), routines: AnyView(routinesTab), queue: AnyView(queue), usage: AnyView(usageTab), access: AnyView(access),
            openRoutine: { openRoutine = $0 }, openScreen: { showScreen = true }))
            .sheet(isPresented: $showScreen) { ScreenSheet(bot: current) }
            .sheet(item: $openRoutine) { r in RoutineSheet(routine: r) }
    }

    // MARK: Detalhes

    /// Its routines, and a line on how to make one (in the chat, like Grok Bot).
    @ViewBuilder private var details: some View {
        let routines = routineBulk.visible(model.routines(of: bot.id))
        if routines.count > 1 || routineBulk.batch != nil {
            VStack(alignment: .leading, spacing: Space.xs) {
                BulkHeader(routineBulk, title: "Rotinas", count: routines.count,
                           destroy: BulkAction("Apagar \(routineBulk.selected.count)", role: .destroy) { deleteRoutines(routines) })
                UndoStackToast(routineBulk)
            }
        }
        if routines.isEmpty {
            noRoutines
        } else {
            PanelGroup(routines.count > 1 ? "" : "Rotinas") {
                ForEach(routines) { r in
                    PanelRow("clock", r.name, detail: when(r), action: { if !routineBulk.active { openRoutine = r } }) {
                        Toggle(r.name, isOn: Binding(get: { r.enabled }, set: { model.setRoutineEnabled(r, $0) }))
                            .toggleStyle(.bots).labelsHidden().controlSize(.mini)
                    }
                    .bulkRow(r.id, in: routineBulk, label: r.name)
                }
            }
            .bulkList(routineBulk)
            .onChange(of: routines.map(\.id), initial: true) { _, ids in routineBulk.order = ids }
            .onDisappear { routineBulk.finishBatch() }
            BulkActionBar(routineBulk, actions: [
                BulkAction("Pausar \(routineBulk.selected.count)") { pauseRoutines(routines) },
                BulkAction("Apagar \(routineBulk.selected.count)", role: .destroy) { deleteRoutines(routines) },
            ])
        }
    }

    /// Paused now; Desfazer turns back on the ones that were on.
    private func pauseRoutines(_ items: [Routine]) {
        let picked = items.filter { routineBulk.isSelected($0.id) }
        let wereOn = picked.filter(\.enabled)
        for r in wereOn { model.setRoutineEnabled(r, false) }
        routineBulk.applied(picked.map(\.id), label: picked.count == 1 ? "1 rotina pausada" : "\(picked.count) rotinas pausadas", titles: picked.map(\.name)) { _ in
            for r in wereOn { if let now = model.routines[r.id] { model.setRoutineEnabled(now, true) } }
        }
    }

    private func deleteRoutines(_ items: [Routine]) {
        let picked = items.filter { routineBulk.isSelected($0.id) }
        routineBulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 rotina apagada" : "\(picked.count) rotinas apagadas",
                           titles: picked.map(\.name)) { ids in await model.deleteRoutines(ids) }
    }

    @ViewBuilder private var routinesTab: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            details
            // The JSON tools as two quiet buttons under the list, not two blue rows (Alex, 28/10: "tem que mudar").
            if advanced {
                HStack(spacing: Space.xs) {
                    Button { importRoutines() } label: { Label("Importar JSON", systemImage: "square.and.arrow.down") }
                        .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    Button { saveRoutineTemplate() } label: { Label("Baixar modelo", systemImage: "doc.badge.arrow.up") }
                        .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    Spacer()
                }
                if let routineNote {
                    Text(routineNote).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    /// No routines yet: what they are and a way to make one, in a card like the rest of Editar Bot.
    private var noRoutines: some View {
        VStack(spacing: Space.sm) {
            Image(systemName: "clock.badge.checkmark").font(.system(size: 18, weight: .semibold))
                .foregroundStyle(BotHue.inkColor(for: current.avatarSeed))
                .frame(width: 40, height: 40)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(BotHue.color(for: current.avatarSeed).opacity(0.16)))
            Text("Nenhuma rotina ainda").scaledFont(size: 15, weight: .semibold).foregroundStyle(Color.text)
            Text("Rotinas são tarefas que \(current.name) faz sozinho, no horário que você escolher.")
                .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            // Opens the Bot's chat: you say what and when, it sets the routine up.
            Button {
                if editor { dismiss() }
                model.openBot(bot.id)
            } label: { Label("Criar no chat", systemImage: "bubble.left.and.text.bubble.right") }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm)).padding(.top, Space.xxs)
        }
        .padding(.horizontal, Space.lg).padding(.vertical, Space.lg)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2.opacity(0.55)))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
    }

    @ViewBuilder private var usageTab: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            // How much of its brain's plan is used, as the engine says it: for everyone, like Grok Bot's "9% da cota
            // semanal" (Alex 01/11). Brains that don't say it (an API key, Grok, Gemini) show what the week cost.
            if let plan = model.planLimits(of: bot) {
                PanelGroup("Plano do \(plan.brain)") {
                    ForEach(plan.limits.windows, id: \.id) { w in
                        PanelRow(w.kind == "5h" ? "clock" : "calendar", w.name, value: w.line)
                    }
                    if plan.limits.nearLimit {
                        Text("Perto do limite. Quando acabar, o Bot passa para o cérebro reserva, se tiver um.").textStyle(.caption).foregroundStyle(Color.warning)
                            .fixedSize(horizontal: false, vertical: true).padding(.horizontal, Space.md).padding(.vertical, Space.xs)
                    }
                }
            } else if !advanced {
                PanelGroup("Uso") {
                    PanelRow("calendar", "Últimos 7 dias", value: model.usage(of: bot.id, since: AppModel.usageWeek).label)
                }
                .task { model.loadUsage() }
            }
            if advanced {
                PanelGroup("Uso") {
                    PanelRow("chart.bar", "Hoje", value: model.usage(of: bot.id, since: AppModel.usageToday).label)
                    PanelRow("calendar", "Últimos 7 dias", value: model.usage(of: bot.id, since: AppModel.usageWeek).label)
                    Text(usageNote).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
                }
                .task { model.loadUsage() }
            }
            access
        }
    }

    /// What waits for this Bot (routines, other Bots' messages, yours while it's paused), each one
    /// cancelable, and the switch that holds the queue.
    @ViewBuilder private var queue: some View {
        let waiting = model.queue(of: bot.id)
        PanelGroup("Fila") {
            PanelRow("pause.fill", current.paused == true ? "Pausado" : "Pausar \(current.name)",
                     detail: current.paused == true ? "Nada novo começa até você retomar." : "O que está fazendo termina, o resto espera.") {
                // The style draws its label: an empty one, named for VoiceOver.
                Toggle("", isOn: Binding(get: { current.paused == true }, set: { model.setPaused(bot.id, $0) }))
                    .toggleStyle(.bots).labelsHidden().controlSize(.mini).accessibilityLabel("Pausar \(current.name)")
            }
            ForEach(waiting) { run in
                let q = model.queueTitle(run)
                PanelRow(q.symbol, q.title, detail: [q.detail, AppModel.waitingFor(run.createdAt)].compactMap { $0 }.joined(separator: " · "),
                         action: { model.selectedConversationId = run.conversationId }) {
                    IconButton("xmark", label: "Tirar da fila", size: 24) { model.stop(run) }   // was a bare glyph
                        .accessibilityLabel("Tirar da fila: \(q.title)")
                }
            }
            if waiting.isEmpty {
                Text("Nada esperando. Rotinas e mensagens de outros Bots aparecem aqui enquanto \(current.name) está ocupado ou pausado.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
            }
        }
    }

    /// Motor, Modelo, Conta and Reserva, each a menu in its row.
    @ViewBuilder private var brain: some View {
        let choice = BrainChoice(current.model)
        // Motor, Modelo and Reserva in the picker with search and groups (Iago, 26/10): system menus of every
        // engine × model, with "(configurar)" written in the names.
        PanelRow("cpu", "Motor") {
            PickerMenu(title: choice.engine.map { e in model.engines.first { $0.id == e }?.label ?? e } ?? "Automático",
                       items: engineItems(current: choice.engine), noun: "motores", selected: choice.engine ?? "auto") { e in
                let reserve = BrainChoice(current.model).reserve
                model.setEngine(bot.id, e == "auto" ? nil : (e + (reserve.map { "|\($0)" } ?? "")))
            }
        }
        if let engine = model.engine(of: current), let models = engine.models, !models.isEmpty {
            let picked = EngineModel.split(choice.model)
            PanelRow("sparkles", "Modelo") {
                PickerMenu(title: models.first { $0.id == picked.model }?.label ?? "Padrão",
                           items: [PickItem(id: "", title: "Padrão", subtitle: "O que o \(engine.label) escolher")] + models.map { PickItem(id: $0.id, title: $0.label) },
                           noun: "modelos", selected: picked.model ?? "") { m in
                    model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.model = m.isEmpty ? nil : m })
                }
                }
            // Codex and Claude: how much the model thinks, for the model picked (Pessoa4, 24/10; Claude, Alex 30/10).
            if let m = models.first(where: { $0.id == picked.model }), let efforts = m.efforts, !efforts.isEmpty {
                PanelRow("gauge.with.dots.needle.50percent", "Raciocínio") {
                    SelectMenu(picked.effort.map(EngineModel.effortLabel) ?? "Padrão", selection: Binding(get: { picked.effort ?? "" },
                                                        set: { e in model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.model = e.isEmpty ? m.id : "\(m.id):\(e)" }) })) {
                        Text("Padrão").tag("")
                        Divider()
                        ForEach(efforts, id: \.self) { e in Text(EngineModel.effortLabel(e)).tag(e) }
                    }
                }
            }
        }
        if advanced, let engine = model.engine(of: current), let accounts = engine.accounts, !accounts.isEmpty {
            PanelRow("person.crop.circle", "Conta") {
                SelectMenu(accounts.first { $0.id == choice.account }?.label ?? "Principal", selection: Binding(get: { choice.account ?? "" },
                                                   set: { a in model.setEngine(bot.id, model.brain(current, engine: engine.id) { $0.account = a.isEmpty ? nil : a }) })) {
                    Text("Principal").tag("")
                    Divider()
                    ForEach(accounts) { a in Text(a.ready ? a.label : "\(a.label) (falta entrar)").tag(a.id) }
                }
                }
        }
        if advanced {
        PanelRow("arrow.triangle.2.circlepath", "Reserva") {
            PickerMenu(title: reserveTitle(choice.reserve), items: reserveItems(), noun: "opções", selected: choice.reserve ?? "") { model.setReserve(current, $0) }
        }
        .help("Quando a cota do cérebro deste Bot acabar, ele avisa e continua com a reserva.")
        }
    }

    /// The engines to pick, grouped by where they run; one not set up yet says so under its name.
    private func engineItems(current: String?) -> [PickItem] {
        let logo = { (e: EngineInfo) in AnyView(AppLogo(domain: e.logoDomain, symbol: "cpu", size: 24)) }
        let place = ["cli": "Agentes neste Mac", "local": "Modelos locais", "api": "Pela internet (chave de API)"]
        var items = [PickItem(id: "auto", title: "Automático", subtitle: "O melhor que estiver pronto neste Mac",
                              leading: AnyView(TileIcon(symbol: "wand.and.stars", size: 24)))]
        items += model.engines.map { e in
            PickItem(id: e.id, title: e.label, subtitle: e.isReady ? "" : "Falta configurar", section: place[e.kind] ?? "Outros", leading: logo(e))
        }
        if let current, current != "auto", !model.engines.contains(where: { $0.id == current }) {
            items.append(PickItem(id: current, title: current, subtitle: "Indisponível neste Mac", section: "Outros"))
        }
        return items
    }

    /// Nenhuma, then each ready agent and its models, grouped by agent.
    private func reserveItems() -> [PickItem] {
        [PickItem(id: "", title: "Nenhuma", subtitle: "Quando a cota acabar, o Bot avisa e para")]
            + model.engines.filter { $0.kind == "cli" && $0.isReady }.flatMap { e in
                [PickItem(id: e.id, title: e.label, subtitle: "Modelo padrão", section: e.label, leading: AnyView(AppLogo(domain: e.logoDomain, symbol: "cpu", size: 24)))]
                    + (e.models ?? []).map { m in PickItem(id: "\(e.id)#\(m.id)", title: m.label, section: e.label, leading: AnyView(AppLogo(domain: e.logoDomain, symbol: "cpu", size: 24))) }
            }
    }

    /// "Nenhuma", "Codex" or "Codex · GPT-5": the reserve as its menu shows it.
    private func reserveTitle(_ value: String?) -> String {
        guard let value, !value.isEmpty else { return "Nenhuma" }
        let parts = value.split(separator: "#", maxSplits: 1).map(String.init)
        guard let e = model.engines.first(where: { $0.id == parts[0] }) else { return value }
        if parts.count > 1, let m = e.models?.first(where: { $0.id == parts[1] }) { return "\(e.label) · \(m.label)" }
        return e.label
    }

    private func when(_ r: Routine) -> String {
        if r.isGitHub { return "Quando houver eventos no GitHub" }
        if r.isSlack { return "Quando chegar algo no Slack" }
        if let w = r.watchWhen { return w }
        if r.isWebhook { return r.webhookWhen }
        let what = r.isOnce ? "Uma vez" : RoutineText.describe(r.cron)
        guard r.enabled else { return "\(what) · pausada" }
        return r.nextRunAt == nil ? what : "\(what) · próxima \(RoutineText.next(r.nextRunAt, timezone: r.timezone))"
    }

    @ViewBuilder private var access: some View {
        let apps = model.connectorList.filter(\.enabled)
        let used = apps.filter { model.botUses($0, bot.id) }
        PanelGroup("O que pode acessar") {
            PanelRow("display", "Computador", value: "Tudo liberado", chevron: true) { showScreen = true }
            PanelRow("apple.terminal.fill", "Comandos") {
                SelectMenu(AppModel.localExecutionModes.first { $0.id == model.localExecution }?.label ?? "Sempre perguntar",
                           selection: Binding(get: { model.localExecution }, set: { model.requestLocalExecution($0) })) {
                    ForEach(AppModel.localExecutionModes, id: \.id) { Text($0.label).tag($0.id) }
                }
            }
            PanelRow("square.grid.2x2.fill", "Apps conectados", value: apps.isEmpty ? "Nenhum" : "\(used.count) de \(apps.count)", chevron: true) {
                model.showConnectors = true
            }
        }
        .onAppear { model.loadLocalExecution() }
    }

}

/// Documentos, Links and Mídia of a Bot or a group: what it made or got, the links said in the
/// chat, and its photos and videos in a grid.
struct PanelFiles: View {
    @Environment(AppModel.self) private var model
    enum Kind { case files, links, media, library }
    let kind: Kind
    let conversationId: String?
    var botId: String? = nil
    let name: String
    /// Quick Look on a click (space-bar style), with arrows to the other files of the list.
    @State private var preview: URL?

    var body: some View {
        Group {
            switch kind {
            case .files: files
            case .links: links
            case .media: media
            case .library: library
            }
        }
        .quickLookPreview($preview, in: allFiles.map { URL(fileURLWithPath: $0.localPath) })
    }

    /// The Bot's Biblioteca, like the iPhone's: links, files and pictures together, newest first, by
    /// week (Alex, 20/10: it only showed documents; the photos, prints and PDFs were missing).
    private enum Item: Identifiable {
        case link(URL, Date), file(FileRow)
        var id: String { switch self { case .link(let u, _): "l:\(u.absoluteString)"; case .file(let f): "f:\(f.id)" } }
        var date: Date { switch self { case .link(_, let d): d; case .file(let f): f.createdAt } }
    }

    private var items: [Item] {
        var seen = Set<String>(), out: [Item] = []
        for m in (conversationId.map(model.thread) ?? []).reversed() {
            for url in PanelLinks.find(in: [m]) where !PanelLinks.isLocal(url) && seen.insert(url.absoluteString).inserted { out.append(.link(url, m.createdAt)) }
        }
        out += allFiles.map { .file($0) }
        return out.sorted { $0.date > $1.date }
    }

    private func week(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDate(d, equalTo: .now, toGranularity: .weekOfYear) { return "Esta semana" }
        if let last = cal.date(byAdding: .weekOfYear, value: -1, to: .now), cal.isDate(d, equalTo: last, toGranularity: .weekOfYear) { return "Semana passada" }
        return d.formatted(.dateTime.month(.wide).year().locale(Locale(identifier: "pt_BR"))).capitalized
    }

    /// What you pinned on top (painel de ideias, 26/10), in the order you pinned it, newest first.
    private var pins: [String] { botId.flatMap { model.bots[$0]?.libraryPins } ?? [] }
    private var pinnedItems: [Item] {
        pins.compactMap { id -> Item? in
            let ref = String(id.dropFirst(2))
            if id.hasPrefix("f:") { return model.files[ref].map { .file($0) } }
            return URL(string: ref).map { .link($0, .distantPast) }
        }
    }

    @ViewBuilder private var library: some View {
        let pinned = pinnedItems
        let all = items.filter { !pins.contains($0.id) }
        if all.isEmpty && pinned.isEmpty {
            empty("Nada ainda", "Os links, arquivos e imagens de \(name) aparecem aqui: o que ele fizer e o que você mandar.", "books.vertical")
        } else {
            let groups = Dictionary(grouping: all) { week($0.date) }
            let order = all.map { week($0.date) }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
            VStack(alignment: .leading, spacing: Space.lg) {
                if !pinned.isEmpty { PanelGroup("Fixados") { ForEach(pinned) { libraryRow($0) } } }
                ForEach(order, id: \.self) { title in
                    PanelGroup(title) { ForEach(groups[title] ?? []) { libraryRow($0) } }
                }
            }
        }
    }

    /// Fixar no topo / Desafixar, first in the row's menu; only in a Bot's own Biblioteca.
    private func pinItem(_ item: Item) -> [AppMenuItem] {
        guard let botId else { return [] }
        let on = pins.contains(item.id)
        return [.item(on ? "pin.slash" : "pin", on ? "Desafixar" : "Fixar no topo") { model.toggleLibraryPin(botId, item.id) }, .divider]
    }

    @ViewBuilder private func libraryRow(_ item: Item) -> some View {
        switch item {
        case .link(let url, _):
            Button { Platform.open(url) } label: {
                HStack(spacing: Space.sm) {
                    AppLogo(domain: url.host(), symbol: "link", size: 30)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(PanelLinks.site(url)).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                        Text(PanelLinks.place(url) ?? url.host() ?? "").textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                }
                .padding(.horizontal, Space.md).padding(.vertical, Space.xs + 1)
                .contentShape(Rectangle())
            }
            .buttonStyle(HoverRowStyle())   // the row lights under the pointer, like the pickers'
            .help(url.absoluteString)
            .appMenu(id: "lib-\(item.id)") { pinItem(item) + [.item("doc.on.doc", "Copiar link") { Platform.copy(url.absoluteString) }] }
        case .file(let f):
            Button { preview = URL(fileURLWithPath: f.localPath) } label: {
                HStack(spacing: Space.sm) {
                    if isMedia(f) { FileThumb(file: f).frame(width: 30, height: 30).clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)) }
                    else { FileTypeTile(name: f.name) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text((f.name as NSString).lastPathComponent).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1).truncationMode(.middle)
                        Text([f.mime.hasPrefix("image/") ? "Imagem" : f.mime.hasPrefix("video/") ? "Vídeo" : ByteCountFormatter.string(fromByteCount: Int64(f.sizeBytes), countStyle: .file),
                              f.origin == "user_upload" ? "você mandou" : nil,
                              f.createdAt.formatted(.relative(presentation: .named).locale(Locale(identifier: "pt_BR")))].compactMap { $0 }.joined(separator: " · "))
                            .textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Space.md).padding(.vertical, Space.xs + 1)
                .contentShape(Rectangle())
            }
            .buttonStyle(HoverRowStyle())   // the row lights under the pointer, like the pickers'
            .help(f.name)
            .appMenu(id: "lib-\(f.id)") { pinItem(item) + FileActions.menu(f, model: model) }
        }
    }


    private var allFiles: [FileRow] {
        model.files.values
            .filter { !$0.isVoiceMessage && ((botId != nil && $0.botId == botId) || ($0.conversationId != nil && $0.conversationId == conversationId)) }
            .sorted { $0.createdAt > $1.createdAt }
    }
    private func isMedia(_ f: FileRow) -> Bool { f.mime.hasPrefix("image/") || f.mime.hasPrefix("video/") }

    @ViewBuilder private var files: some View {
        let docs = allFiles.filter { !isMedia($0) }
        if docs.isEmpty {
            empty("Nenhum arquivo ainda", "Os arquivos que \(name) criar ou que você mandar aparecem aqui.", "doc")
        } else {
            PanelGroup("") {
                ForEach(docs) { f in
                    Button { model.open(f) } label: {
                        HStack(spacing: Space.sm) {
                            FileTypeTile(name: f.name)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(f.name).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1).truncationMode(.middle)
                                Text([ByteCountFormatter.string(fromByteCount: Int64(f.sizeBytes), countStyle: .file),
                                      f.createdAt.formatted(.relative(presentation: .named))].joined(separator: " · "))
                                    .textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, Space.md).padding(.vertical, Space.xs + 1)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(HoverRowStyle())   // the row lights under the pointer, like the pickers'
                    .appMenu(id: "lib-\(f.id)") { FileActions.menu(f, model: model) }
                }
            }
        }
    }

    @ViewBuilder private var links: some View {
        let found = conversationId.map { PanelLinks.find(in: model.thread($0)) } ?? []
        if found.isEmpty {
            empty("Nenhum link", "Os links que aparecerem na conversa ficam reunidos aqui.", "link")
        } else {
            PanelGroup("") {
                ForEach(found, id: \.self) { url in
                    Button { Platform.open(url) } label: {
                        HStack(spacing: Space.sm) {
                            AppLogo(domain: url.host(), symbol: "link", size: 30)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(PanelLinks.site(url)).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                                if let place = PanelLinks.place(url) { Text(place).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1) }
                            }
                            Spacer(minLength: 0)
                            Image(systemName: "arrow.up.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        }
                        .padding(.horizontal, Space.md).padding(.vertical, Space.xs + 1)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(HoverRowStyle())   // the row lights under the pointer, like the pickers'
                    .help(url.absoluteString)
                }
            }
        }
    }

    @ViewBuilder private var media: some View {
        let items = allFiles.filter(isMedia)
        if items.isEmpty {
            empty("Nenhuma imagem ou vídeo", "Fotos e vídeos desta conversa aparecem aqui.", "photo")
        } else {
            VStack(spacing: Space.sm) {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 3), spacing: 2) {
                    ForEach(items) { f in MediaTile(file: f) }
                }
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                let photos = items.filter { $0.mime.hasPrefix("image/") }.count, videos = items.count - photos
                Text([photos > 0 ? "\(photos) \(photos == 1 ? "foto" : "fotos")" : nil, videos > 0 ? "\(videos) \(videos == 1 ? "vídeo" : "vídeos")" : nil]
                    .compactMap { $0 }.joined(separator: ", "))
                    .textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
        }
    }

    private func empty(_ title: String, _ detail: String, _ icon: String) -> some View {
        VStack(spacing: Space.xs) {
            Image(systemName: icon).font(.system(size: 26)).foregroundStyle(Color.textSubtle).padding(.bottom, Space.xxs)
            Text(title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
            Text(detail).textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity).padding(.vertical, Space.xl)
    }
}

/// A group of rows in the panel: its name small above, the rows in one rounded card.
struct PanelGroup<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content
    init(_ title: String, @ViewBuilder content: @escaping () -> Content) { self.title = title; self.content = content }
    @Environment(\.sheetGroups) private var inSheet
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if !title.isEmpty {
                Text(loc(title)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted).padding(.leading, Space.xxs)
                    .accessibilityAddTraits(.isHeader)
            }
            // Like Editar Bot everywhere (Alex, 28/10: "leva esse estilo para as outras telas"): a line between
            // rows and an edge around the group; in a sheet, on the sheet's lighter card.
            VStack(alignment: .leading, spacing: 0) {
                Group(subviews: content()) { rows in
                    ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                        if i > 0 { Rectangle().fill(Color.border).frame(height: 1).padding(.leading, Space.md) }
                        row.padding(.vertical, Space.xxs)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(inSheet ? Color.surface2.opacity(0.55) : Color.surface))
            .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
        }
    }
}

extension EnvironmentValues {
    /// PanelGroups drawn as a sheet's groups (Editar Bot), not the side panel's.
    @Entry var sheetGroups = false
}

/// One row: an icon in a tile, the title (and a line under it), a value or a control on the right.
struct PanelRow<Trailing: View>: View {
    let symbol: String
    let title: String
    var detail: String?
    var value: String?
    var chevron = false
    var tint: Color = Color.text
    var action: (() -> Void)?
    @ViewBuilder var trailing: () -> Trailing

    init(_ symbol: String, _ title: String, detail: String? = nil, value: String? = nil, chevron: Bool = false, tint: Color = Color.text,
         action: (() -> Void)? = nil, @ViewBuilder trailing: @escaping () -> Trailing) {
        self.symbol = symbol; self.title = title; self.detail = detail; self.value = value; self.chevron = chevron; self.tint = tint
        self.action = action; self.trailing = trailing
    }

    var body: some View {
        if let action {
            // A row that opens something lights under the pointer and when pressed, like the pickers' rows (it answered
            // nothing; review, 09/11): the padding is inside the button so the light reaches the row's edges.
            let bare = Trailing.self == EmptyView.self
            HStack(spacing: Space.sm) {
                Button(action: action) {
                    label.padding(.leading, Space.md).padding(.trailing, bare ? Space.md : 0).padding(.vertical, Space.xs)
                        .frame(minHeight: 40).contentShape(Rectangle())
                }
                .buttonStyle(HoverRowStyle())
                if !bare { trailing() }
            }
            .padding(.trailing, bare ? 0 : Space.md)
        } else {
            HStack(spacing: Space.sm) {
                label
                trailing()
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
            .frame(minHeight: 40)
        }
    }

    private var label: some View {
        HStack(spacing: Space.sm) {
            Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).foregroundStyle(tint == Color.text ? Color.text : tint)
                .frame(width: 26, height: 26)
                .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(loc(title)).textStyle(.small).fontWeight(.medium).foregroundStyle(tint).lineLimit(1)
                if let detail { Text(loc(detail)).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2) }
            }
            .layoutPriority(1)
            Spacer(minLength: Space.xs)
            if let value { Text(loc(value)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
            if chevron { Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textSubtle) }
        }
    }
}

extension PanelRow where Trailing == EmptyView {
    init(_ symbol: String, _ title: String, detail: String? = nil, value: String? = nil, chevron: Bool = false, tint: Color = Color.text, action: (() -> Void)? = nil) {
        self.init(symbol, title, detail: detail, value: value, chevron: chevron, tint: tint, action: action) { EmptyView() }
    }
}


/// The links said in the conversation, for the Links tab.
enum PanelLinks {
    /// The Bots' own pages on this Mac (localhost, the agent's ports): not links worth keeping.
    static func isLocal(_ url: URL) -> Bool {
        guard let h = url.host()?.lowercased() else { return true }
        return h == "localhost" || h == "127.0.0.1" || h == "0.0.0.0" || h.hasSuffix(".local") || h.hasSuffix(".localhost")
    }
    @MainActor static func find(in messages: [Message]) -> [URL] {
        var seen = Set<String>(), out: [URL] = []
        for m in messages.reversed() {
            for url in links(m) where seen.insert(url.absoluteString).inserted { out.append(url) }
        }
        return out
    }

    /// Each message is read once (Alex, 22/10: opening a Bot's profile ran the link detector over the
    /// whole conversation at every redraw); a message still being written is read again as it grows.
    private static let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
    @MainActor private static var cache: [String: (length: Int, urls: [URL])] = [:]
    @MainActor private static func links(_ m: Message) -> [URL] {
        let text = m.body
        if let hit = cache[m.id], hit.length == text.utf16.count { return hit.urls }
        let urls = (detector?.matches(in: text, range: NSRange(text.startIndex..., in: text)) ?? [])
            .compactMap { $0.url }.filter { $0.scheme?.hasPrefix("http") == true }
        cache[m.id] = (text.utf16.count, urls)
        return urls
    }
    static func site(_ url: URL) -> String {
        let h = url.host() ?? url.absoluteString
        return h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
    }
    static func place(_ url: URL) -> String? {
        let parts = url.pathComponents.filter { $0 != "/" }.prefix(5)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// The file's extension in a small coloured tile: each type keeps its own colour.
private struct FileTypeTile: View {
    let name: String
    private var ext: String { (name as NSString).pathExtension.uppercased() }
    private var fill: Color { TileColor.file(ext) }
    var body: some View {
        Text(ext.isEmpty ? "DOC" : String(ext.prefix(4)))
            .font(.system(size: ext.count > 3 ? 8 : 10, weight: .bold)).foregroundStyle(.white)
            .frame(width: 30, height: 30)
            .background(fill, in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// One square of the Mídia grid: the picture, a play mark on videos.
private struct MediaTile: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    @State private var image: NSImage?

    var body: some View {
        Button { model.open(file) } label: {
            Color.surface2
                .aspectRatio(1, contentMode: .fit)
                .overlay {
                    if let image { Image(nsImage: image).resizable().scaledToFill() }
                    else { Image(systemName: file.mime.hasPrefix("video/") ? "film" : "photo").foregroundStyle(Color.textSubtle) }
                }
                .clipped()
                .overlay(alignment: .bottomTrailing) {
                    if file.mime.hasPrefix("video/") {
                        Image(systemName: "play.fill").font(.system(size: 14, weight: .bold)).foregroundStyle(.white).shadow(radius: 3).padding(6)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(file.name)
        .appMenu(id: "media-\(file.id)") { FileActions.menu(file, model: model) }
        .task(id: file.id) {
            if let cached = ChatImage.cache.object(forKey: file.id as NSString) { image = cached; return }
            guard ChatImage.shows(file), let loaded = await ChatThumbnail.load(file.localPath) else { return }
            ChatImage.remember(loaded.image, for: file.id, cost: loaded.cost)
            image = loaded.image
        }
    }
}

/// A picture's small square in the Biblioteca list (a film mark on videos).
private struct FileThumb: View {
    let file: FileRow
    @State private var image: NSImage?
    var body: some View {
        Color.surface2
            .overlay {
                if let image { Image(nsImage: image).resizable().scaledToFill() }
                else { Image(systemName: file.mime.hasPrefix("video/") ? "film" : "photo").font(.system(size: 12)).foregroundStyle(Color.textSubtle) }
            }
            .clipped()
            .accessibilityHidden(true)
            .task(id: file.id) {
                if let cached = ChatImage.cache.object(forKey: file.id as NSString) { image = cached; return }
                guard ChatImage.shows(file), let loaded = await ChatThumbnail.load(file.localPath) else { return }
                ChatImage.remember(loaded.image, for: file.id, cost: loaded.cost)
                image = loaded.image
            }
    }
}

/// A card in Editar Bot (the instructions, skills, memory): the whole card is the button.
private struct EditorCard<Content: View>: View {
    let action: () -> Void
    @ViewBuilder let content: () -> Content
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 4) { content() }
                .padding(Space.sm + 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(hover ? Color.surfaceHover : Color.surface2.opacity(0.55)))
                .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }
}

/// Editar: the name and the short label under it.
struct BotEditSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    @State private var name: String
    @State private var label: String
    init(bot: Bot) { self.bot = bot; _name = State(initialValue: bot.name); _label = State(initialValue: bot.label ?? "") }

    // The app's sheet frame and floating fields, not the system's rounded boxes (Iago, approved by Alex 26/10).
    var body: some View {
        ModalSheet(title: "Editar \(bot.name)", subtitle: "O rótulo aparece embaixo do nome.", width: 400) {
            FloatingField("Nome", text: $name, limit: 60, autofocus: true, onSubmit: save)
            FloatingField("Rótulo (ex.: edição de vídeo)", text: $label, limit: 40, onSubmit: save)
        } footer: {
            ModalButtons(action: "Salvar", enabled: !oneLine(name).isEmpty, onCancel: { dismiss() }, onAction: save)
        }
    }

    private func save() {
        let n = oneLine(name)
        guard !n.isEmpty else { return }
        if n != bot.name { model.rename(bot.id, to: String(n.prefix(60))) }
        let l = String(oneLine(label).prefix(40))
        if l != (bot.label ?? "") { model.updateBot(bot.id, label: l) }
        dismiss()
    }
}

/// The Bot's screen on the Bots' computer, in a window.
struct ScreenSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    var body: some View {
        if ComputerModel.hasScreen(bot.id) {
            ComputerViewer(computer: model.computer(for: bot.id), botName: bot.name, bot: bot)
        } else {
            // No screen of its own yet: say so (and why, if its brain can't use the computer).
            VStack(alignment: .leading, spacing: Space.md) {
                Text("Tela de \(bot.name)").textStyle(.title).foregroundStyle(Color.text)
                ComputerPanel(computer: model.computer(for: bot.id), botName: bot.name, ownScreen: false, bot: bot)
                if let note = model.computerNote(bot) {
                    Label(note, systemImage: "exclamationmark.triangle").textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
                    AntigravityToolsButton()
                }
                HStack { Spacer(); Button("Fechar") { dismiss() }.buttonStyle(BotButtonStyle(.primary, size: .sm)).keyboardShortcut(.defaultAction) }
            }
            .padding(Space.xl).frame(width: 640)
        }
    }
}

/// What the Bot remembers, in a window.
private struct MemorySheet: View {
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    var body: some View {
        // The frame of Editar Bot, where it opens from (Alex, 28/10).
        PartSheet(title: "Memória de \(bot.name)") { MemoryList(bot: bot) }
    }
}

/// One routine with all it can do (Testar agora, the last runs, delete), in a window.
private struct RoutineSheet: View {
    @Environment(\.dismiss) private var dismiss
    let routine: Routine
    var body: some View {
        PartSheet(title: "Rotina", width: 460) { RoutineCard(routine: routine) }
    }
}

/// The job, in a window of its own. Its text starts from the Bot's job when the window opens (its own
/// state, so a long job never opens empty), and nothing is ever cut: past the limit it says so.
struct JobEditor: View {
    static let limit = 20_000
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    @State private var text: String
    init(bot: Bot) { self.bot = bot; _text = State(initialValue: bot.description) }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text("Função de \(bot.name)").textStyle(.title).foregroundStyle(Color.text)
            Text("O objetivo, como trabalhar, que ferramentas usar e o que precisa da sua aprovação.").textStyle(.small).foregroundStyle(Color.textMuted)
            TextBox("Ex.: Cuida da minha caixa de entrada. Responde o que for simples e me pergunta antes de mandar algo importante.",
                    text: $text, minHeight: 200, size: TypeToken.body.size + 1, accessibilityLabel: "Função do Bot")
            HStack {
                let over = text.count > Self.limit
                Text(over ? "\(text.count.formatted()) de \(Self.limit.formatted()): encurte para salvar" : "\(text.count.formatted()) de \(Self.limit.formatted())")
                    .textStyle(.caption).foregroundStyle(over ? Color.danger : Color.textSubtle)
                Spacer()
                Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.secondary, size: .md)).keyboardShortcut(.cancelAction)
                Button("Salvar") { model.updateBot(bot.id, description: text); dismiss() }
                    .buttonStyle(BotButtonStyle(.primary, size: .md)).keyboardShortcut(.return, modifiers: .command)
                    .disabled(over)
            }
        }
        .padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 18).frame(width: 640, height: 520).background(Color.settingsCard)
    }
}

/// A Bot's skills in a window of their own: the panel shows only how many and the first names.
private struct SkillsSheet: View {
    @Environment(\.dismiss) private var dismiss
    let bot: Bot
    var body: some View {
        PartSheet(title: "Habilidades de \(bot.name)") {
            Text("Digite /nome na conversa para usar.").textStyle(.small).foregroundStyle(Color.textMuted)
            SkillList(botId: bot.id)
        }
    }
}

/// Text that turns into a field when clicked: Return or clicking away saves, Esc puts it back.
private struct InlineField: View {
    let text: String
    let placeholder: String
    let font: Font
    let color: Color
    var required = false
    let save: (String) -> Void
    @State private var editing = false
    @State private var draft = ""
    @State private var hover = false
    @FocusState private var focused: Bool

    init(text: String, placeholder: String, font: Font, color: Color, required: Bool = false, save: @escaping (String) -> Void) {
        self.text = text; self.placeholder = placeholder; self.font = font; self.color = color; self.required = required; self.save = save
    }

    var body: some View {
        if editing {
            TextField(placeholder, text: $draft)
                .textFieldStyle(.plain).font(font).foregroundStyle(Color.text)
                .multilineTextAlignment(.center).fixedSize()
                .focused($focused)
                .onSubmit(commit)
                .onExitCommand { editing = false }
                .onChange(of: focused) { _, on in if !on { commit() } }
                .onAppear { focused = true }
        } else {
            Text(text.isEmpty ? placeholder : text).font(font)
                .foregroundStyle(text.isEmpty ? Color.textSubtle : color)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 4)
                .background(RoundedRectangle(cornerRadius: Radius.xs).fill(hover ? Color.surface2 : .clear))
                .onHover { hover = $0 }
                .onTapGesture { draft = text; editing = true }
                .help("Clique para mudar")
        }
    }

    private func commit() {
        guard editing else { return }
        editing = false
        let value = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if value == text || (required && value.isEmpty) { return }
        save(value)
    }
}

extension View {
    /// A quiet capsule for a panel's facts under its name (a Bot's brain and state, a group's people and Bots).
    func panelPill() -> some View {
        padding(.horizontal, Space.sm).frame(height: 24)
            .background(Capsule().fill(Color.surface2))
    }
}

/// A value typed on the right of a panel row, saved as you leave the field (or press Enter).
private struct ProfileField: View {
    let text: String
    let placeholder: String
    var required = false
    let save: (String) -> Void
    @State private var draft = ""
    @FocusState private var focused: Bool
    var body: some View {
        TextField(placeholder, text: $draft)
            .textFieldStyle(.plain).multilineTextAlignment(.trailing).textStyle(.body).frame(maxWidth: 260)
            .focused($focused)
            .onAppear { draft = text }
            .onChange(of: text) { _, t in if !focused { draft = t } }
            .onSubmit(commit)
            .onChange(of: focused) { _, f in if !f { commit() } }
    }
    private func commit() {
        let v = String(draft.trimmingCharacters(in: .whitespaces).prefix(required ? 60 : 40))
        if required && v.isEmpty { draft = text; return }
        if v != text { save(v) }
    }
}

/// The Bot's brain in the conversation's header ("Opus · Alto ⌄"), beside the call: a short menu with its engine's
/// models, the levels of the one picked and, at the end, another engine. Before, changing the model took the profile,
/// Editar and three menus (a Windows tester, 28/10: "igual o OpenBot"); the picker with every engine's models was
/// too much for this (Alex, 28/10).
struct BrainChip: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    @State private var open = false
    @State private var hover = false

    var body: some View {
        let label = BrainChipMenu.label(model, bot)
        Button { open = true } label: {
            // Only the engine's logo (Alex, 14/11): the name and model are in the menu and in the tooltip.
            HStack(spacing: 5) {
                if BrainChoice(bot.model).engine != nil, let engine = model.engine(of: bot) { AppLogo(domain: engine.logoDomain, symbol: "cpu", size: 16) }
                else { Image(systemName: "wand.and.stars").font(.system(size: 12, weight: .medium)) }
                Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
            }
            .foregroundStyle(hover ? Color.text : Color.textMuted)
            .padding(.horizontal, Space.sm).frame(height: 28)
            .background(Capsule().fill(hover ? Color.surfaceHover : Color.surface2))
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .help("Cérebro de \(bot.name): \(label)")
        .accessibilityLabel("Cérebro de \(bot.name): \(label). Trocar")
        .popover(isPresented: $open, arrowEdge: .bottom) {
            BrainChipMenu(bot: bot) { open = false }.solidPopover()
                #if os(iOS)
                .presentationCompactAdaptation(.popover)
                #endif
        }
    }
}

