// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Living pages in the app (migration 47, botd's pages.ts): the Bot writes a page, it arrives in the chat
/// as a widget with payload.page (or payload.page_update), and the page itself is read from `pages`, kept
/// live by Realtime. Your edits go straight to the table, only on top of the version you edited
/// (the database gives the number); when the Bot got there first, the page's screen says so.
extension AppModel {
    /// What a chat message says about a page: the one it made, or the update.
    struct PageRef: Equatable { let id: String; let title: String; let version: Int; let update: Bool }
    static func pageRef(_ m: Message) -> PageRef? {
        if let p = m.payload["page"]?.object, let id = p["id"]?.string {
            return PageRef(id: id, title: p["title"]?.string ?? m.body, version: p["version"]?.int ?? 1, update: false)
        }
        if let p = m.payload["page_update"]?.object, let id = p["id"]?.string {
            return PageRef(id: id, title: p["title"]?.string ?? m.body, version: p["version"]?.int ?? 1, update: true)
        }
        return nil
    }

    // MARK: reading

    /// The latest pages (without their text), after the rest has loaded. The text of the ones on screen comes with loadPage.
    func loadPages() async {
        guard let list = try? await store.pages() else { return }
        for p in list where pages[p.id]?.html == nil { pages[p.id] = p }
    }
    /// A page whole (its text); asked once while it's loading.
    func loadPage(_ id: String) async {
        guard !pagesLoading.contains(id) else { return }
        pagesLoading.insert(id); defer { pagesLoading.remove(id) }
        do {
            if let p = try await store.page(id: id) { pages[id] = p; pagesGone.remove(id) } else { pagesGone.insert(id) }
        } catch {}
    }
    func loadPageVersions(_ id: String) async {
        if let rows = try? await store.pageVersions(pageId: id) { pageVersions[id] = rows }
    }

    /// The page for the chat's card and the page's screen. `version`: an older one picked in Versões.
    func pageInfo(_ id: String, title: String, version: Int? = nil) -> PageInfo {
        let page = pages[id]
        let bot = page?.botId.flatMap { bots[$0] }
        let botName = bot?.name ?? "Bot"
        if pagesGone.contains(id) { return PageInfo(id: id, title: page?.title ?? title, bot: botName, botSeed: bot?.avatarSeed ?? "x", version: page?.version ?? 1, updatedAt: page?.updatedAt ?? .now, html: "", state: .deleted(note: nil)) }
        guard let page, let html = page.html else {
            if !pagesLoading.contains(id) { Task { await loadPage(id) } }
            return PageInfo(id: id, title: title, bot: botName, botSeed: bot?.avatarSeed ?? "x", version: 1, updatedAt: .now, html: "", state: .writing)
        }
        let routine = page.routineId.flatMap { routines[$0] }
        // Its routine running right now: the Bot is updating the page, editing waits.
        // Its routine running, or its Bot working in the page's chat: "editando junto" (editing doesn't wait).
        let updating = page.routineId != nil && routineRuns.values.contains { $0.routineId == page.routineId && $0.status == "running" }
            || page.botId.flatMap { activeRun(botId: $0, in: page.conversationId) } != nil
        if let version, version != page.version, let old = pageVersions[id]?.first(where: { $0.version == version }) {
            return PageInfo(id: id, title: old.title, bot: botName, botSeed: bot?.avatarSeed ?? "x", version: old.version, updatedAt: old.createdAt,
                            routine: routine.map { RoutineText.describe($0.cron) }, html: old.html, state: .ready, byYou: old.authorKind == "user")
        }
        return PageInfo(id: id, title: page.title, bot: botName, botSeed: bot?.avatarSeed ?? "x", version: page.version, updatedAt: page.updatedAt,
                        routine: routine.flatMap { $0.enabled ? RoutineText.describe($0.cron) : nil },
                        html: PageText.marking(html, changed: page.changedForYou), state: updating ? .updating : .ready,
                        byYou: page.updatedByKind == "user")
    }

    /// The Versões menu: newest first, "Você" for your edits, what happened in each.
    func pageVersionList(_ id: String) -> [PageVersion] {
        (pageVersions[id] ?? []).map { v in
            let author = v.authorKind == "user" ? "Você" : (v.authorBotId.flatMap { bots[$0]?.name } ?? pages[id]?.botId.flatMap { bots[$0]?.name } ?? "Bot")
            let note = !v.note.isEmpty && v.authorKind != "user" ? v.note : v.version == 1 ? "criou" : v.authorKind == "user" ? "editou o texto" : "atualizou"
            return PageVersion(number: v.version, author: author, date: v.createdAt, note: note)
        }
    }

    // MARK: changing

    /// Your edit, on top of `base`. Not saved because the page moved on: the conflict notice, your text kept.
    func savePage(_ id: String, html: String, base: Int, title: String? = nil) {
        #if DEBUG
        // The made-up account writes nothing anywhere: the page changes here only (screens of Manter).
        if DemoData.on, var p = pages[id] {
            p.html = html; p.version += 1; p.changed = []; p.updatedByKind = "user"; p.updatedAt = .now; pages[id] = p
            return
        }
        #endif
        Task {
            do {
                if try await store.savePage(id: id, title: title, html: html, baseVersion: base) {
                    pageConflicts.remove(id); pendingPageEdits[id] = nil
                    await loadPage(id)
                } else if let merged = try await mergeIntoNewer(id, mine: html, base: base, title: title) {
                    // Editing together: the Bot (or another device) saved first; put both together block
                    // by block and save on top of his. Only a block you both changed shows the notice.
                    pendingPageEdits[id] = nil
                    if merged.conflicts.isEmpty { pageConflicts.remove(id) } else { pageConflicts.insert(id) }
                    await loadPage(id)
                } else {
                    pendingPageEdits[id] = html; pageConflicts.insert(id)
                    await loadPage(id)
                }
            } catch {
                lastError = "A página não foi salva: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)"
            }
        }
    }
    /// Yours and the newest version, merged against the one you edited, saved on top of the newest (twice at
    /// most: the Bot may save again meanwhile). nil when it can't (no history of that version, or no luck).
    private func mergeIntoNewer(_ id: String, mine: String, base: Int, title: String?) async throws -> PageMerge.Result? {
        var baseHTML = pageVersions[id]?.first { $0.version == base }?.html
        if baseHTML == nil { baseHTML = try await store.pageVersions(pageId: id).first { $0.version == base }?.html }
        guard let baseHTML else { return nil }
        for _ in 0..<2 {
            guard let theirs = try await store.page(id: id), let theirsHTML = theirs.html else { return nil }
            let merged = PageMerge.merge(base: baseHTML, mine: mine, theirs: theirsHTML)
            if try await store.savePage(id: id, title: title, html: merged.html, baseVersion: theirs.version) { return merged }
        }
        return nil
    }

    /// "Juntar": your text over the Bot's newer version (his stays in Versões).
    func mergePage(_ id: String) {
        guard let html = pendingPageEdits[id], let page = pages[id] else { pageConflicts.remove(id); return }
        savePage(id, html: html, base: page.version)
    }
    /// "Ver as dele": drop your unsaved edit, show his.
    func dropPageEdit(_ id: String) { pendingPageEdits[id] = nil; pageConflicts.remove(id) }
    /// An older version back, as a new one (the current stays in the list).
    func restorePage(_ id: String, version: Int) {
        guard let old = pageVersions[id]?.first(where: { $0.version == version }), let page = pages[id] else { return }
        savePage(id, html: old.html, base: page.version, title: old.title == page.title ? nil : old.title)
    }
    func deletePage(_ id: String) {
        perform { try await self.store.deletePage(id: id); self.pagesGone.insert(id) }
    }
    /// "Pedir mudança": a message in the page's chat that names the page (payload.page_id), so the Bot reads it first.
    func askAboutPage(_ id: String, _ text: String) {
        guard let conv = pages[id]?.conversationId else { return }
        perform { try await self.store.sendAboutPage(conversationId: conv, body: text, clientId: UUID().uuidString, pageId: id) }
    }
    /// The bar under a selected passage: the page's Bot rewrites or explains it, quietly (no message in its chat).
    func pageAssist(_ id: String, _ request: PageAssistRequest) -> AsyncThrowingStream<String, Error> {
        let wire = request.action.wire
        #if DEBUG
        if DemoData.on { return Self.demoAssist(request) }
        #endif
        return store.pageAssist(pageId: id, action: wire.action, instruction: wire.instruction, selection: request.selection, paragraph: request.paragraph)
    }
    #if DEBUG
    /// The made-up account's Bot: a canned answer, written a few words at a time (screens and videos of the bar).
    private static func demoAssist(_ r: PageAssistRequest) -> AsyncThrowingStream<String, Error> {
        let text: String
        switch r.action {
        case .explain: text = "Quer dizer que, dos quatro episódios da semana, três saíram no dia combinado e um parou na aprovação do cliente. A meta é 90% no prazo, então este é o ponto a destravar."
        case .shorten: text = "três no prazo, um com o cliente"
        case .fix: text = r.selection
        case .tone(.formal): text = "três concluídos dentro do prazo e um aguardando a aprovação do cliente"
        case .tone: text = "três no prazo e só um esperando o ok do cliente"
        default: text = "três entregues no prazo e um aguardando a aprovação do cliente"
        }
        return AsyncThrowingStream { c in
            let t = Task {
                try? await Task.sleep(for: .milliseconds(700))
                var shown = ""
                for word in text.split(separator: " ", omittingEmptySubsequences: false) {
                    if Task.isCancelled { return }
                    shown += (shown.isEmpty ? "" : " ") + word
                    c.yield(shown)
                    try? await Task.sleep(for: .milliseconds(70))
                }
                c.finish()
            }
            c.onTermination = { _ in t.cancel() }
        }
    }
    #endif
    /// "Parar de atualizar": the routine that keeps it up to date pauses.
    func stopUpdatingPage(_ id: String) {
        guard let r = pages[id]?.routineId.flatMap({ routines[$0] }) else { return }
        setRoutineEnabled(r, false)
    }
    /// "Manter atualizada…" / the routine: asked of the Bot in the page's chat.
    func keepPageUpdated(_ id: String) {
        if let r = pages[id]?.routineId.flatMap({ routines[$0] }), !r.enabled { setRoutineEnabled(r, true); return }
        askAboutPage(id, "Quero que você mantenha esta página atualizada. Me diga de quanto em quanto tempo faz sentido e crie a rotina.")
    }
    /// The page as a PDF (the same html as the screen).
    @MainActor func pagePDF(_ id: String) async -> Data? {
        let info = pageInfo(id, title: pages[id]?.title ?? "Página")
        return await PageExport.pdf(info, accent: BotHue.color(for: info.botSeed))
    }
    static func pageLink(_ id: String) -> String { "bots-app://pagina?id=\(id)" }

    /// The team for a page's data-team blocks and live pieces (Alex, 29/10, after Grok Bot's dashboards): what the
    /// app already has, live, so the page doesn't need a routine (nor the Bot's usage) to stay current.
    var pageTeam: PageTeam {
        var t = PageTeam()
        let mine = myBots.filter { !$0.hidden }.sorted { $0.createdAt < $1.createdAt }
        let ids = Set(mine.map(\.id))
        let byId = Dictionary(mine.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let short = { (text: String) in
            let s = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
            return s.count > 110 ? String(s.prefix(109)) + "…" : s
        }
        let what = { (r: Run) -> String in
            if let id = r.routineId, let rt = self.routines[id] { return "Rotina: \(rt.name)" }
            if let m = r.triggerMessageId.flatMap({ self.messages[$0] }), !m.body.isEmpty { return short(m.body) }
            return self.conversations[r.conversationId]?.title.flatMap { $0.isEmpty ? nil : $0 } ?? "Tarefa"
        }
        t.members = mine.map { b in
            switch botNow(b.id) {
            case .working(let r): return .init(id: b.id, name: b.name, seed: b.avatarSeed, state: "working", doing: what(r))
            case .waiting: return .init(id: b.id, name: b.name, seed: b.avatarSeed, state: "waiting", doing: "")
            case .queued: return .init(id: b.id, name: b.name, seed: b.avatarSeed, state: "queued", doing: "")
            case .paused: return .init(id: b.id, name: b.name, seed: b.avatarSeed, state: "paused", doing: "")
            case .free: return .init(id: b.id, name: b.name, seed: b.avatarSeed, state: "free", doing: "")
            }
        }
        t.waiting = waitingForYou.prefix(20).compactMap { w in
            guard let b = w.message.authorBotId.flatMap({ byId[$0] }) else { return nil }
            return .init(bot: b.name, seed: b.avatarSeed, text: short(w.message.body), when: PageText.when(w.message.createdAt), chat: w.message.conversationId)
        }
        let done = runs.values.filter { $0.status == "done" && ids.contains($0.botId) && $0.intro != true }
            .sorted { ($0.finishedAt ?? $0.createdAt) > ($1.finishedAt ?? $1.createdAt) }
        t.finished = done.prefix(15).compactMap { r in
            guard let b = byId[r.botId] else { return nil }
            return .init(bot: b.name, seed: b.avatarSeed, text: what(r), when: PageText.when(r.finishedAt ?? r.createdAt), chat: r.conversationId)
        }
        t.routines = routines.values.filter { $0.enabled && ids.contains($0.botId) && ($0.nextRunAt ?? .distantPast) > .now }
            .sorted { $0.nextRunAt! < $1.nextRunAt! }.prefix(15).compactMap { r in
                guard let b = byId[r.botId] else { return nil }
                return .init(bot: b.name, seed: b.avatarSeed, text: r.name, when: Self.next(r.nextRunAt!), chat: directConversation(of: r.botId)?.id)
            }
        // Finished tasks per Bot per day, the last 14 days (the app keeps the last 300 runs).
        let cal = Calendar.current, today = cal.startOfDay(for: .now)
        let days = (0..<14).compactMap { cal.date(byAdding: .day, value: $0 - 13, to: today) }
        t.days = days.map { $0.formatted(.dateTime.day(.twoDigits).month(.twoDigits)) }
        t.heat = mine.map { b in
            let counts = days.map { d in done.filter { $0.botId == b.id && cal.isDate($0.finishedAt ?? $0.createdAt, inSameDayAs: d) }.count }
            return PageTeam.Heat(bot: b.name, seed: b.avatarSeed, counts: counts)
        }.filter { $0.counts.contains { $0 > 0 } }.sorted { $0.counts.reduce(0, +) > $1.counts.reduce(0, +) }
        return t
    }

    /// When a routine runs next: "hoje 9:00", "amanhã 9:00", "sex 9:00", "4 nov".
    static func next(_ date: Date, now: Date = .now) -> String {
        let cal = Calendar.current, pt = Locale(identifier: "pt_BR")
        let hour = date.formatted(.dateTime.hour(.defaultDigits(amPM: .omitted)).minute().locale(pt))
        if cal.isDate(date, inSameDayAs: now) { return "hoje \(hour)" }
        if let tomorrow = cal.date(byAdding: .day, value: 1, to: now), cal.isDate(date, inSameDayAs: tomorrow) { return "amanhã \(hour)" }
        if date.timeIntervalSince(now) < 6 * 86_400 {
            return date.formatted(.dateTime.weekday(.abbreviated).locale(pt)).replacingOccurrences(of: ".", with: "") + " \(hour)"
        }
        return date.formatted(.dateTime.day().month(.abbreviated).locale(pt)).replacingOccurrences(of: ".", with: "")
    }
}

extension Page {
    /// The green marks only show the Bot's update: your own edit clears them (the database does too).
    var changedForYou: [String] { updatedByKind == "user" ? [] : changed }
}

/// A page on its own: a window on the Mac, a pushed screen on the iPhone (BotKitUI's PageView, wired).
struct PageScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String
    var title = "Página"
    /// An older version picked in Versões (nil: the current one).
    @State private var shown: Int?

    var body: some View {
        let info = model.pageInfo(id, title: title, version: shown)
        PageView(page: info, latest: model.pages[id]?.version ?? info.version, versions: model.pageVersionList(id),
                 conflict: model.pageConflicts.contains(id), offline: model.connection != .live, team: model.pageTeam, actions: actions) {
            Mascot(seed: info.botSeed, size: 20)
        }
        .task(id: id) { await model.loadPage(id); await model.loadPageVersions(id) }
        #if os(macOS)
        .navigationTitle(info.title)
        #endif
    }

    private var actions: PageActions {
        var a = PageActions()
        a.save = { html, base in model.savePage(id, html: html, base: base) }
        a.ask = { model.askAboutPage(id, $0) }
        a.assist = { model.pageAssist(id, $0) }
        a.exportPDF = { Task { await export() } }
        a.copyLink = { Self.copy(AppModel.pageLink(id)) }
        a.routine = { model.keepPageUpdated(id) }
        a.stopUpdating = { model.stopUpdatingPage(id) }
        a.delete = { model.deletePage(id); dismiss() }
        a.pickVersion = { n in shown = n == model.pages[id]?.version ? nil : n }
        a.restore = { n in model.restorePage(id, version: n); shown = nil }
        a.seeTheirs = { model.dropPageEdit(id) }
        a.merge = { model.mergePage(id) }
        a.openLink = { url in
            #if os(macOS)
            NSWorkspace.shared.open(url)
            #else
            UIApplication.shared.open(url)
            #endif
        }
        a.openChat = { chat in
            model.selectedConversationId = chat
            #if os(macOS)
            // The page is a window of its own: the chat opens in the main one.
            NSApp.activate(ignoringOtherApps: true)
            NSApp.windows.first { $0.canBecomeMain && !($0.identifier?.rawValue.hasPrefix("page") ?? false) }?.makeKeyAndOrderFront(nil)
            #else
            dismiss()
            #endif
        }
        a.close = { dismiss() }
        return a
    }

    private static func copy(_ text: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }

    /// Exportar PDF: saved where you choose on the Mac, the share sheet on the iPhone.
    @MainActor private func export() async {
        guard let data = await model.pagePDF(id) else { model.lastError = "Não deu para gerar o PDF da página."; return }
        let name = (model.pages[id]?.title ?? title).replacingOccurrences(of: "/", with: "-") + ".pdf"
        #if os(macOS)
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.allowedContentTypes = [.pdf]
        if panel.runModal() == .OK, let url = panel.url {
            do { try data.write(to: url) } catch { model.lastError = "O PDF não foi salvo: \(error.localizedDescription)" }
        }
        #else
        let url = FileManager.default.temporaryDirectory.appending(path: name)
        guard (try? data.write(to: url)) != nil else { model.lastError = "Não deu para gerar o PDF da página."; return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        var top = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController
        while let next = top?.presentedViewController { top = next }
        sheet.popoverPresentationController?.sourceView = top?.view
        top?.present(sheet, animated: true)
        #endif
    }
}
