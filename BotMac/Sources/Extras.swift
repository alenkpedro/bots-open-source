// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import SwiftUI
import UniformTypeIdentifiers
import AVFoundation
import BotKitUI

// Small things people asked for: pin a chat, stop a task, pause every Bot, copy a Bot, export
// (one chat, or everything you have), and hear a message read aloud.

extension AppModel {
    // MARK: threads

    /// The replies in a message's thread, oldest first.
    func replies(to parent: Message) -> [Message] {
        thread(parent.conversationId).filter { $0.threadParentId == parent.id && $0.payload["hidden"] == nil }
    }
    /// The conversation as it reads on screen: thread replies stay in their threads.
    /// What's said on a call stays in the call's transcript, not in the chat.
    /// The chat: no thread replies, and a call shows as one line (its "A ligação terminou.", drawn as
    /// CallSummaryRow), like the Grok app's "Chat de voz · 0:30", not everything said on it.
    func mainThread(_ conversationId: String) -> [Message] {
        thread(conversationId).filter { $0.threadParentId == nil && ($0.callId == nil || $0.payload[snake: "call_end"] != nil) }
    }
    /// A call's lines (what you said and what the Bot answered) and how long it lasted, for its row.
    func callLines(_ callId: String, in conversationId: String) -> (lines: [Message], seconds: Int) {
        let all = thread(conversationId).filter { $0.callId == callId || $0.payload[snake: "from_call"]?.string == callId }
        let lines = all.filter { $0.payload[snake: "call_end"] == nil && !$0.body.isEmpty }
        let start = all.map(\.createdAt).min() ?? .now, end = all.map(\.createdAt).max() ?? start
        return (lines, max(0, Int(end.timeIntervalSince(start))))
    }
    func sendInThread(_ text: String, parent: Message) {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return }
        perform { try await self.store.sendInThread(conversationId: parent.conversationId, body: body, clientId: UUID().uuidString, parentId: parent.id) }
    }

    // MARK: pin

    func togglePin(_ conversationId: String) {
        let next = conversations[conversationId]?.pinned != true
        conversations[conversationId]?.pinned = next
        perform { try await self.store.setPinned(conversationId: conversationId, pinned: next) }
    }

    // MARK: stop, pause

    /// The run a conversation is waiting on (to stop it).
    func activeRun(in conversationId: String) -> Run? {
        runs.values.filter { $0.conversationId == conversationId && ["queued", "running", "waiting_user"].contains($0.status) }
            .min { $0.createdAt < $1.createdAt }
    }
    func stop(_ run: Run) {
        runs[run.id]?.status = "cancelled"
        perform { try await self.store.cancelRun(id: run.id) }
    }
    /// A command rule as the Ajustes show it, on the Mac and the iPhone.
    /// "exact:cd \"/Users/…/Bots\" && grep -n …" → ("igual", "grep -n …", "Bots", whole).
    nonisolated static func ruleParts(_ rule: String) -> (tag: String, command: String, folder: String?, whole: String) {
        if rule.hasPrefix("tool:") {
            let action = rule.dropFirst(5).split(separator: "__").last.map(String.init) ?? String(rule.dropFirst(5))
            return ("app", action.replacingOccurrences(of: "_", with: " "), nil, String(rule.dropFirst(5)))
        }
        let exact = rule.hasPrefix("exact:"), like = rule.hasPrefix("like:")
        let whole = exact ? String(rule.dropFirst(6)) : like ? String(rule.dropFirst(5)) : rule
        var command = whole.trimmingCharacters(in: .whitespaces)
        var folder: String?
        // A leading "cd <folder> &&" or ";" says where it runs: kept as the folder's name, not as the command.
        if let m = command.firstMatch(of: /^cd\s+("([^"]+)"|(\S+))\s*(&&|;)\s*/) {
            let path = String(m.output.2 ?? m.output.3 ?? "")
            folder = (path as NSString).lastPathComponent
            command = String(command[m.range.upperBound...])
        }
        return (exact ? "igual" : like ? "como" : "começa com", command, folder, whole)
    }

    /// Bots na nuvem on and nobody answering: the Mac stands by on purpose, so it's the cloud that's down
    /// (Pessoa7's Mac, 22/10: "Ligar de novo" restarted an agent that went straight back to waiting).
    var cloudSilent: Bool { cloudStandby && agentOffline }

    func setCloudStandby(_ on: Bool) {
        let before = cloudStandby
        cloudStandby = on
        perform(undo: { self.cloudStandby = before }) { try await self.store.setCloudStandby(on) }
    }

    func setDirectMode(_ on: Bool) {
        let before = directMode
        directMode = on
        perform(undo: { self.directMode = before }) { try await self.store.setDirectMode(on) }
    }

    func setShareCity(_ on: Bool) {
        let before = shareCity
        shareCity = on
        perform(undo: { self.shareCity = before }) { try await self.store.setShareCity(on) }
    }

    func setBotsPaused(_ paused: Bool) {
        botsPaused = paused
        perform { try await self.store.setBotsPaused(paused) }
    }

    // MARK: links

    /// bots-app://conversa/<id>, bots-app://bot/<name or id>, both with an optional ?texto=… that
    /// waits in the composer (you send it). Works from Atalhos, Notes, a browser, another app.
    func conversation(forLink url: URL) -> String? {
        let key = url.pathComponents.dropFirst().first?.removingPercentEncoding ?? ""
        switch url.host() {
        case "conversa": return conversations[key] != nil ? key : nil
        case "bot":
            let k = key.lowercased()
            guard let bot = bots[key] ?? bots.values.first(where: { $0.name.lowercased() == k }) else { return nil }
            if bot.hidden { setHidden(bot.id, false) }
            return directConversation(of: bot.id)?.id
        default: return nil
        }
    }
    static func link(to conversationId: String) -> String { "bots-app://conversa/\(conversationId)" }

    // MARK: templates (.bots)

    func template(of botId: String) -> BotTemplate? {
        guard let b = bots[botId] else { return nil }
        let mine = skills.values.filter { $0.botId == botId && $0.status == "active" }.sorted { $0.name < $1.name }
        return BotTemplate(name: b.name, label: b.label, description: b.description, avatarSeed: b.avatarSeed, avatarUrl: b.avatarUrl,
                           skills: mine.map { .init(name: $0.name, slug: $0.slug, whenToUse: $0.whenToUse, instructions: $0.instructions) },
                           model: BotTemplate.portableBrain(b.model))
    }
    /// The template as a file in the temporary folder ("Lupa.bots").
    func templateFile(of botId: String) -> URL? {
        guard let t = template(of: botId) else { return nil }
        let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(Self.safeName(t.name) + ".bots")
        return (try? enc.encode(t).write(to: url)) == nil ? nil : url
    }
    /// A .bots file with just some of a Bot's skills ("Lupa · 3 habilidades.bots"): the bulk Exportar.
    func skillsFile(of botId: String, _ picked: [Skill]) -> URL? {
        guard var t = template(of: botId) else { return nil }
        t.skills = picked.sorted { $0.name < $1.name }.map { .init(name: $0.name, slug: $0.slug, whenToUse: $0.whenToUse, instructions: $0.instructions) }
        let enc = JSONEncoder(); enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(Self.safeName("\(t.name) · \(picked.count) habilidades") + ".bots")
        return (try? enc.encode(t).write(to: url)) == nil ? nil : url
    }
    /// Opens a .bots file: a new Bot (same name is fine), its skills, its own chat.
    func importTemplate(at url: URL, then open: ((String) -> Void)? = nil) {
        perform {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let t = try BotTemplate.read(url)
            guard let ids = try await self.store.importBot(t) else { return }
            if let open { open(ids.chat) } else { self.selectedConversationId = ids.chat }
        }
    }

    /// Several .bots at once (a whole team exported elsewhere): one after the other. Says how many
    /// came in and which files couldn't be read.
    func importTemplates(_ urls: [URL], brain: String? = nil) async -> (ok: Int, failed: [String], lastChat: String?) {
        var ok = 0, failed: [String] = [], last: String?
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let t = try BotTemplate.read(url)
                if let ids = try await store.importBot(t) { ok += 1; last = ids.chat; await setBrain(ofBot: ids.bot, brain) } else { failed.append(url.lastPathComponent) }
            } catch {
                // The file's name and why ("… : uma habilidade está incompleta"), not just that it failed.
                let why = (error as? LocalizedError)?.errorDescription
                failed.append(why.map { "\(url.lastPathComponent) (\($0))" } ?? url.lastPathComponent)
            }
        }
        return (ok, failed, last)
    }

    /// A Bot from the public marketplace, by its link. Throws a sentence to show when it can't.
    func importMarketplace(link: String, brain: String? = nil) async throws -> String? {
        try await importTemplate(try await MarketplaceImport.fetch(link), brain: brain)
    }
    /// A Bot read from a link (previewMarketplace), brought in once you've seen what it comes with.
    func importTemplate(_ t: BotTemplate, brain: String? = nil) async throws -> String? {
        let ids = try await store.importBot(t)
        if let ids { await setBrain(ofBot: ids.bot, brain) }
        return ids?.chat
    }
    /// What the Bot at that link comes with, read without bringing it yet (TemplatePreview).
    func previewMarketplace(link: String) async throws -> BotTemplate { try await MarketplaceImport.fetch(link) }

    /// A ready-made Bot (Bots prontos): the role's job, look and name, with the brain you picked.
    /// It greets you in its chat, offers its routine and asks before anything.
    func hire(_ role: BotRole, brain: String? = nil) async throws -> NewBotIds? {
        let ids = try await store.importBot(role.template)
        if let ids { await setBrain(ofBot: ids.bot, brain) }
        return ids
    }

    /// An imported Bot thinks with the brain you picked there, never "Automático" without you seeing it
    /// (and when that can't be saved, you're told).
    private func setBrain(ofBot bot: String, _ brain: String?) async {
        guard let brain else { return }
        do { try await store.setEngine(botId: bot, engine: brain); bots[bot]?.model = brain }
        catch { lastError = "O Bot veio, mas o cérebro escolhido não foi salvo: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)" }
    }
    /// The brain new and imported Bots start with: the main Bot's, else the one "Automático" uses now.
    var defaultBrain: String? {
        if let main = primaryBot, let raw = BrainChoice(main.model).raw { return raw.components(separatedBy: "|").first }
        return health?.model.hasPrefix("cli:") == true || health?.model.hasPrefix("local:") == true ? health?.model : nil
    }

    // MARK: copy a Bot

    /// Opens the copy's chat once it arrives (on the Mac; the iPhone gets the id back).
    func duplicateBot(_ id: String, then open: ((String) -> Void)? = nil) {
        perform {
            guard let chat = try await self.store.duplicateBot(id: id) else { return }
            if let open { open(chat) } else { self.selectedConversationId = chat }
        }
    }

    // MARK: export

    func title(of conv: Conversation) -> String {
        conv.kind == "group" ? Self.groupTitle(conv, members(conv))
            : conv.kind == "pair" ? (members(conv).isEmpty ? "Bots que não existem mais" : members(conv).map(\.name).joined(separator: " e "))
            : members(conv).first?.name ?? "Conversa"
    }

    /// One conversation as Markdown: who said what and when, cards as plain lines.
    func markdown(of conversationId: String, diagnosis: Bool = false) -> String {
        guard let conv = conversations[conversationId] else { return "" }
        let when = Date.FormatStyle(date: .abbreviated, time: .shortened).locale(Locale(identifier: "pt_BR"))
        var out = "# \(title(of: conv))\n\n_Exportado do Bots em \(Date().formatted(when))_\n"
        for m in thread(conversationId) where !m.answersQuestion {
            let who = m.authorKind == "user" ? (profile?.name.isEmpty == false ? profile!.name : "Você")
                : m.authorBotId.flatMap { bots[$0]?.name } ?? "Bot"
            let head = "\n**\(who)** · \(m.createdAt.formatted(when))\n\n"
            switch m.kind {
            case "status": out += "\n_\(m.body)_\n"
            case "file": out += head + "📎 \(file(for: m)?.name ?? m.body)\n"
            case "voice": out += head + "🎤 \(m.body)\n"
            case "question":
                let q = question(for: m)
                out += head + (q?.prompt ?? m.body) + "\n" + (q?.answer.map { "\n> \($0)\n" } ?? "")
            case "approval": out += "\n_\(who) pediu permissão: \(m.body) (\(approval(for: m)?.status ?? "pendente"))_\n"
            case "chart": out += head + Self.chartTable(m) + "\n"
            case "widget" where Self.replies(m) != nil:
                out += head + (m.body.isEmpty ? "" : "\(m.body)\n") + (Self.replies(m) ?? []).map { "\($0.number). \($0.who): \($0.draft)" + ($0.decision.map { " (\($0.label.lowercased()))" } ?? "") }.joined(separator: "\n") + "\n"
            case "widget": out += head + "[Widget: \(m.body.isEmpty ? "interativo" : m.body)]\n"
            case "connector_card": out += "\n_\(who) sugeriu conectar \(m.payload["name"]?.string ?? "um app")_\n"
            case "handoff" where m.payload[snake: "pair_conversation_id"] != nil:
                // The line that opens the thread between two Bots: it points there instead of repeating it. The
                // line in a Bot's own chat carried the other Bot's name over this Bot's own answer, and the same
                // words came out three times, here, in the thread and in the other Bot's chat (Pessoa1, 22/10).
                let sent = m.payload["direction"]?.string == "out"
                let other = (sent ? m.payload[snake: "to_bot_id"]?.string : m.authorBotId).flatMap { bots[$0]?.name } ?? "outro Bot"
                let pair = m.payload[snake: "pair_conversation_id"]?.string.flatMap { conversations[$0] }.map { "Entre Bots - " + title(of: $0) } ?? "Entre Bots"
                let count = m.payload["count"]?.int ?? 1
                out += sent ? "\n_Mandou mensagem para \(other) (a conversa está em “\(pair)”)_\n"
                    : "\n_\(count == 1 ? "1 mensagem" : "\(count) mensagens") com \(other) (a conversa está em “\(pair)”)_\n"
            case _ where m.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && attachments(for: m).isEmpty:
                continue   // nothing to read (a reply that never got its text)
            default:
                out += head + m.body + "\n"
                for f in attachments(for: m) { out += "📎 \(f.name)\n" }
            }
        }
        if diagnosis { out += "\n" + self.diagnosis(of: conversationId) }
        return out
    }

    /// For finding out why a Bot stopped: every turn in this chat (who, which brain, how long, how
    /// it ended, the error), the app's notices (errors, "parei", the reserve brain), and versions.
    func diagnosis(of conversationId: String) -> String {
        let t = Date.FormatStyle(date: .numeric, time: .standard).locale(Locale(identifier: "pt_BR"))
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        var out = "---\n\n## Diagnóstico\n\n- App \(version) · agente: \(health?.model ?? "desligado") · conexão: \(connection)\n"
        let msgs = thread(conversationId)
        let mine = runs.values.filter { $0.conversationId == conversationId }.sorted { $0.createdAt < $1.createdAt }
        if mine.isEmpty { out += "- Nenhuma vez registrada neste app (as mais antigas não ficam guardadas).\n" }
        for r in mine.suffix(80) {
            let bot = bots[r.botId]?.name ?? "Bot"
            let took = r.startedAt.flatMap { s in r.finishedAt.map { Int($0.timeIntervalSince(s)) } }.map { "\($0) s" } ?? "—"
            let steps = msgs.first { $0.payload["steps"] != nil && $0.payload[snake: "run_id"]?.string == r.id }
            let exit = steps?.payload["exit"]?.string
            let count = steps.flatMap { m -> Int? in if case .array(let a)? = m.payload["steps"] { return a.count } else { return nil } }
            let trigger = r.triggerMessageId.flatMap { messages[$0] }
            let why = trigger.map { $0.authorKind == "user" ? "sua mensagem" : $0.payload[snake: "routine_id"] != nil ? "rotina" : $0.kind == "handoff" ? "outro Bot" : $0.payload["board"] != nil ? "quadro da equipe" : $0.authorKind } ?? (r.intro == true ? "apresentação" : "—")
            out += "- \(r.createdAt.formatted(t)) · \(bot) · \(r.engine ?? r.model) · \(r.status) · \(took) · por: \(why)"
            if let count { out += " · \(count) passos" }
            if let exit { out += " · motor \(exit)" }
            if let e = r.error, !e.isEmpty { out += "\n  erro: \(e.replacingOccurrences(of: "\n", with: " ").prefix(400))" }
            out += "\n"
        }
        let notices = msgs.filter { $0.kind == "status" && $0.payload["steps"] == nil }
        if !notices.isEmpty {
            out += "\n### Avisos no chat\n\n"
            for m in notices.suffix(60) {
                out += "- \(m.createdAt.formatted(t)) · \(m.status == "error" ? "erro" : "aviso") · \(m.body.replacingOccurrences(of: "\n", with: " ").prefix(300))"
                if let e = m.payload["error"]?.string { out += " (\(e.prefix(200)))" }
                out += "\n"
            }
        }
        return out
    }

    /// The conversation as a .md file in the temporary folder (to share it).
    /// "Exportar conversa" for a ShareLink, written only when it's shared. Writing the file while drawing
    /// the menu ran for every row of the list on each redraw, and froze an iPhone 12 Pro in Low Power
    /// Mode for 2.5 s opening a chat (Pessoa1's hang report, 19/10).
    func export(_ conversationId: String, diagnosis: Bool = false) -> ConversationExport {
        ConversationExport { await MainActor.run { self.markdownFile(conversationId, diagnosis: diagnosis) } }
    }
    func markdownFile(_ conversationId: String, diagnosis: Bool = false) -> URL? {
        guard let conv = conversations[conversationId] else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(Self.safeName(title(of: conv)) + (diagnosis ? " (diagnóstico)" : "") + ".md")
        return (try? markdown(of: conversationId, diagnosis: diagnosis).write(to: url, atomically: true, encoding: .utf8)) == nil ? nil : url
    }

    /// A chart message as a Markdown table (the export can't draw).
    static func chartTable(_ m: Message) -> String {
        guard case .object(let c)? = m.payload["chart"] else { return m.body }
        let labels = c["labels"]?.strings ?? []
        let series: [(String, [Double])] = {
            guard case .array(let a)? = c["series"] else { return [] }
            return a.compactMap { s in
                guard case .object(let o) = s else { return nil }
                let values: [Double] = { if case .array(let v)? = o["values"] { return v.map { if case .number(let n) = $0 { n } else { 0 } } } else { return [] } }()
                return (o["name"]?.string ?? "", values)
            }
        }()
        var t = (m.body.isEmpty ? "" : "\(m.body)\n\n") + "| | " + series.map(\.0).joined(separator: " | ") + " |\n|---|" + series.map { _ in "---|" }.joined() + "\n"
        for (i, l) in labels.enumerated() {
            t += "| \(l) | " + series.map { i < $0.1.count ? ChartCardFormat.short($0.1[i]) : "" }.joined(separator: " | ") + " |\n"
        }
        return t
    }

    /// The chart's data for the view.
    static func chart(_ m: Message) -> (type: String, labels: [String], series: [ChartCard.Series], unit: String)? {
        guard case .object(let c)? = m.payload["chart"], case .array(let a)? = c["series"] else { return nil }
        let series = a.compactMap { s -> ChartCard.Series? in
            guard case .object(let o) = s, case .array(let v)? = o["values"] else { return nil }
            return ChartCard.Series(name: o["name"]?.string ?? "", values: v.map { if case .number(let n) = $0 { n } else { 0 } })
        }
        return (c["type"]?.string ?? "bar", c["labels"]?.strings ?? [], series, c["unit"]?.string ?? "")
    }

    /// The replies on a propose_replies card (a widget message with payload.replies), with what you
    /// already answered on each; nil for any other widget.
    /// Since when a Bot has been left alone (its chat's last message), for its mascot to doze in the list
    /// after a while, like the site's (Alex, 22/10). Nil while it works, waits for you, has news for
    /// you or is open: those keep it awake.
    func idleSince(_ item: SidebarItem) -> Date? {
        // A group dozes too, its picture like its members (Alex, 23/10).
        guard !item.working, !item.unread, item.waiting == nil, item.id != selectedConversationId else { return nil }
        // Working anywhere wins: a Bot busy in a channel dozed on its DM row while the channel's header said it worked
        // (Alex, 14/11: Nara and Tom). Its run in any chat keeps its face awake, and a group's while any member works.
        if item.members.contains(where: { activeRun(botId: $0.id) != nil }) { return nil }
        // A team sleeps when all of its Bots do, as in the list under it (Alex, 23/10: every member dozed and the
        // team's picture stayed awake, because you had opened it a while ago).
        if item.conversation.isContainer {
            let members = teamMembers(item.conversation)
            let naps = members.compactMap { b in memberItem(b.id).flatMap { $0.id == item.id ? nil : idleSince($0) } }
            if !members.isEmpty, naps.count == members.count, let latest = naps.max() { return latest }
        }
        let said = item.conversation.lastMessageAt ?? item.conversation.createdAt
        return max(said, lastSeen[item.id] ?? .distantPast)
    }

    /// A Bot asking for a key (botd keys.ts: payload.key_request), nil for any other widget.
    static func keyRequest(_ m: Message) -> (name: String, why: String, hint: String, status: KeyRequestCard.Status, last4: String?)? {
        guard m.kind == "widget", case .object(let k)? = m.payload["key_request"], let name = k["name"]?.string else { return nil }
        return (name, k["why"]?.string ?? "", k["hint"]?.string ?? "", k["status"]?.string.flatMap(KeyRequestCard.Status.init(rawValue:)) ?? .pending, k["last4"]?.string)
    }

    /// A Bot offering a change to your rules (botd rule-proposal.ts: payload.rule_proposal), nil for any other widget.
    static func ruleProposal(_ m: Message) -> (remove: Bool, kind: RuleProposalCard.Kind, rule: String, replaces: String?, why: String, status: RuleProposalCard.Status)? {
        guard m.kind == "widget", case .object(let r)? = m.payload["rule_proposal"], let rule = r["rule"]?.string,
              let kind = r["kind"]?.string.flatMap(RuleProposalCard.Kind.init(rawValue:)) else { return nil }
        return (r["action"]?.string == "remove", kind, rule, r["replaces"]?.string, r["why"]?.string ?? "",
                r["status"]?.string.flatMap(RuleProposalCard.Status.init(rawValue:)) ?? .pending)
    }

    /// Made once: a new formatter for every list row, at every redraw, was a good part of switching chats (Alex, 22/10).
    nonisolated(unsafe) private static let isoFractional: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
    nonisolated(unsafe) private static let isoPlain = ISO8601DateFormatter()

    /// A Bot's steps card (botd plan.ts: payload.plan), nil for any other widget.
    static func plan(_ m: Message) -> PlanCard.Plan? {
        guard m.kind == "widget", case .object(let p)? = m.payload["plan"], case .array(let a)? = p["steps"] else { return nil }
        let steps = a.compactMap { v -> PlanCard.Step? in
            guard case .object(let o) = v, let text = o["text"]?.string else { return nil }
            return PlanCard.Step(text: text, status: o["status"]?.string.flatMap(PlanCard.Step.Status.init(rawValue:)) ?? .pending)
        }
        let date = { (k: String) -> Date? in
            guard let s = p[k]?.string else { return nil }
            return isoFractional.date(from: s) ?? isoPlain.date(from: s)
        }
        return steps.isEmpty ? nil : PlanCard.Plan(steps: steps, startedAt: date("started_at") ?? m.createdAt, finishedAt: date("finished_at"), outcome: p["outcome"]?.string)
    }
    /// Where a working run is in its steps ("etapa 3 de 5"), from its card in the conversation.
    func planStep(_ run: Run, in conversationId: String) -> (at: Int, of: Int, step: String)? {
        guard let card = thread(conversationId).last(where: { $0.kind == "widget" && $0.payload["plan"]?.object?["run_id"]?.string == run.id }),
              let plan = Self.plan(card), plan.finishedAt == nil,
              let i = plan.steps.firstIndex(where: { $0.status != .completed }) else { return nil }
        // Its "-ndo" form when the engine gave one ("Tirando silêncios"), else the step itself.
        var doing: String?
        if case .array(let a)? = card.payload["plan"]?.object?["steps"], a.indices.contains(i) { doing = a[i].object?["doing"]?.string }
        return (i + 1, plan.steps.count, doing ?? plan.steps[i].text)
    }

    static func replies(_ m: Message) -> [ReplyItem]? {
        guard case .object(let r)? = m.payload["replies"], case .array(let a)? = r["items"] else { return nil }
        let decisions = r["decisions"]?.object ?? [:]
        let items = a.enumerated().compactMap { i, v -> ReplyItem? in
            guard case .object(let o) = v, let who = o["who"]?.string, let draft = o["draft"]?.string else { return nil }
            let n = i + 1
            var item = ReplyItem(number: n, who: who, site: o["site"]?.string, postText: o[snake: "post_text"]?.string,
                             postURL: o[snake: "post_url"]?.string.flatMap(URL.init(string:)).flatMap { ["http", "https"].contains($0.scheme ?? "") ? $0 : nil },
                             picture: ReplyItem.image(dataURI: o["picture"]?.string), draft: draft,
                             decision: decisions["\(n)"]?.string.flatMap(ReplyItem.Decision.init(rawValue:)))
            item.mediaFileId = o[snake: "media_file_id"]?.string
            return item
        }
        return items.isEmpty ? nil : items
    }

    /// Your answer to one reply (nil: all that are left): it goes as your message at once, and the card
    /// keeps it in payload.replies.decisions, so its buttons don't come back (on the other device too).
    /// A Gmail organizing card (botd gmail-organize.ts: payload.gmail_plan), nil for any other widget.
    static func gmailPlan(_ m: Message) -> GmailPlanCard.Plan? {
        guard m.kind == "widget", case .object(let p)? = m.payload["gmail_plan"] else { return nil }
        var list: [JSONValue] = []
        if case .array(let a)? = p["sample"] { list = a }
        let sample: [(from: String, subject: String)] = list.compactMap { v in
            guard case .object(let o) = v else { return nil }
            return (o["from"]?.string ?? "", o["subject"]?.string ?? "")
        }
        let num = { (k: String) -> Int in if case .number(let n)? = p[k] { return Int(n) }; return 0 }
        return GmailPlanCard.Plan(title: m.body, why: p["why"]?.string ?? "", query: p["query"]?.string ?? "", total: num("total"),
                                  capped: p["capped"] == .bool(true), sample: sample, status: p["status"]?.string ?? "proposed", done: num("done"), error: p["error"]?.string)
    }

    /// Testar com 50, Aplicar no resto, Desfazer, Agora não: botd on the Mac does it (watchGmailPlans).
    func askGmailPlan(_ m: Message, _ status: String) {
        let current = messages[m.id] ?? m
        guard case .object(var plan)? = current.payload["gmail_plan"] else { return }
        plan["status"] = .string(status)
        plan["error"] = nil
        var p = current.payload
        p["gmail_plan"] = .object(plan)
        messages[m.id]?.payload = p
        if let now = messages[m.id] { reindex([now]) }
        perform { try await self.store.updateMessage(id: m.id, body: nil, payload: p) }
    }

    func answerReplies(_ m: Message, _ items: [ReplyItem], _ decision: ReplyItem.Decision, say text: String) {
        let current = messages[m.id] ?? m
        guard case .object(var r)? = current.payload["replies"] else { return }
        var decisions = r["decisions"]?.object ?? [:]
        for it in items where decisions["\(it.number)"] == nil { decisions["\(it.number)"] = .string(decision.rawValue) }
        r["decisions"] = .object(decisions)
        var p = current.payload
        p["replies"] = .object(r)
        messages[m.id]?.payload = p
        if let now = messages[m.id] { reindex([now]) }
        sendAnswer(text, to: m.conversationId, card: m.id)
        perform { try await self.store.updateMessage(id: m.id, body: nil, payload: p) }
    }

    nonisolated static func safeName(_ s: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:?%*|\"<>\n\r\t")
        let clean = s.components(separatedBy: bad).joined(separator: "-").trimmingCharacters(in: .whitespaces)
        return String((clean.isEmpty ? "Conversa" : clean).prefix(80))
    }

    /// Everything you have, in one folder inside `parent`: each conversation as Markdown, your
    /// Bots (job, memories, skills, routines) and their files. Returns the folder.
    func exportAll(into parent: URL) async throws -> URL {
        let fm = FileManager.default
        let day = Date().formatted(.iso8601.year().month().day())
        var root = parent.appendingPathComponent("Bots \(day)")
        var n = 2
        while fm.fileExists(atPath: root.path) { root = parent.appendingPathComponent("Bots \(day) \(n)"); n += 1 }
        let chats = root.appendingPathComponent("Conversas"), filesDir = root.appendingPathComponent("Arquivos")
        try fm.createDirectory(at: chats, withIntermediateDirectories: true)
        try fm.createDirectory(at: filesDir, withIntermediateDirectories: true)

        var used = Set<String>()
        func unique(_ base: String, _ ext: String) -> String {
            var name = "\(base).\(ext)", i = 2
            while used.contains(name.lowercased()) { name = "\(base) \(i).\(ext)"; i += 1 }
            used.insert(name.lowercased()); return name
        }
        // A chat with nothing to read (only replies that never got their text) makes no file.
        let readable = { (m: Message) in !m.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !self.attachments(for: m).isEmpty }
        for conv in conversations.values.sorted(by: { ($0.lastMessageAt ?? $0.createdAt) > ($1.lastMessageAt ?? $1.createdAt) }) where thread(conv.id).contains(where: readable) {
            let prefix = conv.kind == "group" ? "Equipe - " : conv.kind == "pair" ? "Entre Bots - " : ""
            try markdown(of: conv.id).write(to: chats.appendingPathComponent(unique(Self.safeName(prefix + title(of: conv)), "md")), atomically: true, encoding: .utf8)
        }

        var bots = "# Seus Bots\n"
        for b in self.myBots.sorted(by: { $0.createdAt < $1.createdAt }) {
            bots += "\n## \(b.name)\(b.label.map { " · \($0)" } ?? "")\n\n\(b.description.isEmpty ? "_Sem função escrita._" : b.description)\n"
            bots += "\nMotor: \(engineLabel(b.model))\n"
            let mems = memories(of: b.id)
            if !mems.isEmpty { bots += "\n### Memórias\n" + mems.map { "- \($0.text)" }.joined(separator: "\n") + "\n" }
            let sk = skills.values.filter { $0.botId == b.id }
            if !sk.isEmpty { bots += "\n### Habilidades\n" + sk.map { "- /\($0.slug): \($0.name). \($0.whenToUse)\n\n  \($0.instructions.replacingOccurrences(of: "\n", with: "\n  "))" }.joined(separator: "\n") + "\n" }
            let rs = routines(of: b.id)
            if !rs.isEmpty { bots += "\n### Rotinas\n" + rs.map { "- \($0.name) (\($0.cron), \($0.enabled ? "ligada" : "pausada")): \($0.instructions)" }.joined(separator: "\n") + "\n" }
        }
        try bots.write(to: root.appendingPathComponent("Bots.md"), atomically: true, encoding: .utf8)

        // Files: the Mac copies them from the workspace; the iPhone downloads what's in the cloud.
        for f in files.values {
            let folder = filesDir.appendingPathComponent(Self.safeName(f.botId.flatMap { self.bots[$0]?.name } ?? "Enviados por você"))
            try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
            var dest = folder.appendingPathComponent(Self.safeName(f.name)), i = 2
            while fm.fileExists(atPath: dest.path) {
                let u = URL(fileURLWithPath: f.name)
                dest = folder.appendingPathComponent(Self.safeName("\(u.deletingPathExtension().lastPathComponent) \(i)" + (u.pathExtension.isEmpty ? "" : ".\(u.pathExtension)"))); i += 1
            }
            if fm.fileExists(atPath: f.localPath) { try? fm.copyItem(at: URL(fileURLWithPath: f.localPath), to: dest) }
            else if let path = f.storagePath, let data = try? await store.downloadFile(storagePath: path) { try? data.write(to: dest) }
        }
        try? """
        Exportado do Bots em \(Date().formatted(date: .long, time: .shortened)).
        Conversas: um arquivo Markdown por conversa (abre em qualquer editor de texto).
        Bots.md: seus Bots, com função, memórias, habilidades e rotinas.
        Arquivos: o que os Bots fizeram e o que você mandou, por Bot.
        """.write(to: root.appendingPathComponent("LEIA-ME.txt"), atomically: true, encoding: .utf8)
        return root
    }

    // MARK: read aloud

    /// Reads a Bot's message in Portuguese with the system voice; again stops it.
    func speak(_ m: Message) {
        let voice = Speaker.shared
        if speakingMessageId == m.id { voice.stop(); speakingMessageId = nil; return }
        speakingMessageId = m.id
        voice.say(Self.plainText(Self.withoutLinks(m.body))) { [weak self] in
            Task { @MainActor in if self?.speakingMessageId == m.id { self?.speakingMessageId = nil } }
        }
    }
    /// Bare URLs read aloud are noise.
    nonisolated static func withoutLinks(_ s: String) -> String {
        s.replacingOccurrences(of: #"https?://\S+"#, with: "", options: .regularExpression)
    }
}

enum ChartCardFormat {
    static func short(_ v: Double) -> String {
        let f = NumberFormatter(); f.locale = Locale(identifier: "pt_BR"); f.numberStyle = .decimal
        // Cents when there are cents (R$ 1.996,99 is not 1.997); big numbers stay whole.
        let cents = v.rounded() != v && abs(v) < 100_000
        f.minimumFractionDigits = cents ? 2 : 0; f.maximumFractionDigits = cents ? 2 : 0
        return f.string(from: NSNumber(value: v)) ?? "\(v)"
    }
}

/// The system voice, Brazilian Portuguese (the best one installed: premium, enhanced, then any).
final class Speaker: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {
    static let shared = Speaker()
    private let synth = AVSpeechSynthesizer()
    private var done: (() -> Void)?
    override init() { super.init(); synth.delegate = self }

    func say(_ text: String, done: @escaping () -> Void) {
        synth.stopSpeaking(at: .immediate)
        self.done = done
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        let u = AVSpeechUtterance(string: text)
        let voices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == "pt-BR" }
        u.voice = voices.max { $0.quality.rawValue < $1.quality.rawValue } ?? AVSpeechSynthesisVoice(language: "pt-BR")
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.02
        synth.speak(u)
    }
    func stop() { synth.stopSpeaking(at: .immediate); done = nil }

    func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { done?(); done = nil }
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) { done?(); done = nil }
}

/// "O que este Bot alcança": where it can act, which of your apps it can use (and whether it asks
/// first), what it did lately that needed you, and the switch that stops every Bot at once.
struct TrustSummary: View {
    @Environment(AppModel.self) private var model
    let botId: String

    var body: some View {
        let apps = model.connectorList.filter(\.enabled)
        let mode = AppModel.localExecutionModes.first { $0.id == model.localExecution }?.label ?? "Sempre perguntar"
        VStack(alignment: .leading, spacing: Space.sm) {
            row("desktopcomputer", "Computador dos Bots", "Livre: um Linux só deles, separado do seu Mac.")
            editable("laptopcomputer", "Comandos no seu Mac", model.localExecution == "off" ? "Desligado: não roda nada no seu Mac." : model.localExecution == "allow_all" ? "Permitir tudo: roda sem perguntar." : "\(mode): cada comando passa por você.", open: $editingCommands) {
                SelectMenu(mode, selection: Binding(get: { model.localExecution }, set: { model.requestLocalExecution($0) })) {
                    ForEach(AppModel.localExecutionModes, id: \.id) { Text($0.label).tag($0.id) }
                }
                Text(AppModel.localExecutionDetail(model.localExecution)).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            }
            row("folder", "Arquivos", "Só a pasta de trabalho dos Bots (~/BotComputer) e o que você anexar.")
            if apps.isEmpty {
                row("square.grid.2x2", "Apps conectados", "Nenhum. Os Bots não alcançam seus apps.")
            } else {
                let used = apps.filter { model.botUses($0, botId) }
                let off = apps.count - used.count
                editable("square.grid.2x2", "Apps conectados", (used.isEmpty ? "Nenhum para este Bot." : used.map { "\($0.displayName) (\(AppModel.approvalShort($0.approval)))" }.joined(separator: ", ")) + (off > 0 && !used.isEmpty ? " · \(off) desligado\(off == 1 ? "" : "s") para ele" : ""), open: $editingApps) {
                    ForEach(apps) { c in
                        let on = model.botUses(c, botId)
                        HStack(spacing: Space.sm) {
                            Toggle(c.displayName, isOn: Binding(get: { on }, set: { model.setBotUses(c, botId, $0) }))
                                .toggleStyle(.bots).controlSize(.mini).labelsHidden()
                                .accessibilityLabel("Este Bot usa \(c.displayName)")
                            Text(c.displayName).textStyle(.small).foregroundStyle(on ? Color.text : Color.textSubtle)
                            Spacer(minLength: Space.sm)
                            if on {
                                SelectMenu(AppModel.connectorApprovals.first { $0.id == c.approval }?.label ?? c.approval,
                                           selection: Binding(get: { c.approval }, set: { model.setConnectorApproval(c, $0) })) {
                                    ForEach(AppModel.connectorApprovals, id: \.id) { Text($0.label).tag($0.id) }
                                }
                            } else {
                                Text("Não usa").textStyle(.caption).foregroundStyle(Color.textSubtle)
                            }
                        }
                    }
                    Text("A chave liga ou desliga o app só para este Bot; os Bots novos usam todos. Pergunta só o que muda: o Bot lê sozinho (abrir, listar, buscar) e pede antes de criar, mudar ou apagar. Livre: não pede nada. Sempre pergunta: cada ação vira um card. Esse modo vale para todos os Bots.")
                        .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                }
            }
            let recent = recentActions
            if !recent.isEmpty {
                Text("Pediu sua permissão").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.top, Space.xxs)
                ForEach(recent, id: \.0.id) { a, when in
                    HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                        Image(systemName: a.status == "approved" ? "checkmark.circle" : a.status == "pending" ? "clock" : "xmark.circle")
                            .foregroundStyle(a.status == "approved" ? Color.success : Color.textMuted).font(.system(size: 11))
                        Text(a.summary).textStyle(.small).foregroundStyle(Color.text).lineLimit(2)
                        Spacer(minLength: Space.xs)
                        if let when { Text(when, format: .relative(presentation: .numeric, unitsStyle: .narrow)).textStyle(.caption).foregroundStyle(Color.textSubtle) }
                    }
                }
            }
        }
    }

    private var recentActions: [(Approval, Date?)] {
        model.approvals.values.filter { $0.botId == botId }
            .map { ($0, model.messages[$0.messageId]?.createdAt) }
            .sorted { ($0.1 ?? .distantPast) > ($1.1 ?? .distantPast) }
            .prefix(5).map { $0 }
    }

    @State private var editingApps = false
    @State private var editingCommands = false

    /// A row you can tap to change it right here.
    private func editable<C: View>(_ symbol: String, _ title: String, _ detail: String, open: Binding<Bool>, @ViewBuilder editor: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Button { withAnimation(.easeOut(duration: Motion.fast)) { open.wrappedValue.toggle() } } label: {
                HStack(alignment: .top, spacing: Space.sm) {
                    row(symbol, title, detail)
                    Spacer(minLength: Space.xs)
                    Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        .rotationEffect(.degrees(open.wrappedValue ? 180 : 0)).padding(.top, 3)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(open.wrappedValue ? "Fecha as opções" : "Mostra as opções para mudar")
            if open.wrappedValue {
                VStack(alignment: .leading, spacing: Space.xs) { editor() }
                    .padding(.leading, 18 + Space.sm)
                    .transition(.opacity)
            }
        }
    }

    private func row(_ symbol: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: Space.sm) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Color.textMuted).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                Text(detail).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}


/// What the review let through on its own, in a row: one quiet line ("3 ações liberadas sozinhas")
/// that opens to the commands. Approvals you decided still show one by one.
struct AutoApprovalsLine: View {
    let approvals: [Approval]
    @State private var open = false
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Button { withAnimation(.easeOut(duration: Motion.fast)) { open.toggle() } } label: {
                HStack(spacing: Space.xs) {
                    Image(systemName: "checkmark.shield").foregroundStyle(Color.success)
                    Text(approvals.count == 1 ? "1 ação liberada sozinha" : "\(approvals.count) ações liberadas sozinhas").foregroundStyle(Color.textMuted)
                    // One arrow that turns, as in the other sections (it swapped chevron.down for chevron.up).
                    Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        .rotationEffect(.degrees(open ? 180 : 0))
                }
                .textStyle(.small)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Mostra os comandos que não mudam nada e rodaram sem perguntar")
            if open {
                ForEach(approvals) { a in
                    Text(a.payload["command"]?.string ?? a.summary)
                        .font(.system(size: TypeToken.small.size, design: .monospaced)).foregroundStyle(Color.textSubtle)
                        .lineLimit(2).textSelection(.enabled)
                        .padding(.leading, Space.lg)
                }
            }
        }
        .padding(.leading, Space.xs)
    }
}

extension AppModel {
    /// What happens behind the scenes, kept out of the conversation: the "Passo a passo" of each
    /// answer and the actions the auto-review let through on its own. Only what you need to see
    /// (a question, an approval to give) shows up, like the original.
    func isBackstage(_ m: Message) -> Bool {
        // What the Bot did shows under its answer once the turn is over (closed, one line), unless that turn
        // already had its steps card (the list it kept), or it was a single step.
        if m.kind == "status", case .array(let steps)? = m.payload["steps"] {
            guard m.payload["done"] != nil, steps.count >= 2, let run = m.payload[snake: "run_id"]?.string else { return true }
            return hasPlanCard(run: run, in: m.conversationId)
        }
        if m.payload["hidden"] != nil { return true }   // a cue for a Bot ("your draft was sent"), not for you
        // …or that cue repeated by the Bot's engine at the start of its answer (botd drops it too).
        if m.authorKind == "bot", m.body.hasPrefix("[O usuário aprovou o rascunho"), m.body.trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("]") { return true }
        if m.kind == "approval", isAutoApproval(m), approval(for: m)?.status != "pending" { return true }
        return false
    }

    private func hasPlanCard(run: String, in conversationId: String) -> Bool {
        thread(conversationId).suffix(80).contains { $0.kind == "widget" && $0.payload["plan"]?.object?["run_id"]?.string == run }
    }

    /// The "Passo a passo" message of a run still going: the conversation shows it as the working
    /// card instead of a line in the list.
    func isLiveSteps(_ m: Message) -> Bool {
        guard m.kind == "status", m.payload["steps"] != nil, m.payload["done"] == nil,
              let run = m.payload[snake: "run_id"]?.string, let r = runs[run] else { return false }
        return r.status == "running" || r.status == "queued"
    }
    /// A Bot's message that answers another Bot (its run was started by that Bot), not you: that Bot's name.
    func answering(_ m: Message) -> String? {
        guard m.authorKind == "bot", let author = m.authorBotId else { return nil }
        let run = runs.values.filter { $0.botId == author && $0.conversationId == m.conversationId && $0.createdAt <= m.createdAt }.max { $0.createdAt < $1.createdAt }
        guard let trigger = run?.triggerMessageId.flatMap({ messages[$0] }), trigger.authorKind == "bot", let other = trigger.authorBotId, other != author else { return nil }
        return bots[other]?.name
    }

    /// Every brain uses the Bots' computer now, but Antigravity only once you allowed the Bots'
    /// tools in its settings (mcp(bots/*)): until then, what it can't do there.
    func computerNote(_ bot: Bot) -> String? {
        let id = BrainChoice(bot.model).engine ?? health?.model ?? ""
        guard id.hasPrefix("cli:antigravity"), !Self.antigravityAllowsBots else { return nil }
        return "\(bot.name) usa o Antigravity, que só usa o computador dos Bots depois que você libera as ferramentas do Bots nele (botão abaixo, ou Ajustes › Motores). Até lá, ele só roda comandos aqui com /computador."
    }
    /// Whether ~/.gemini/antigravity-cli/settings.json allows the Bots' tools.
    nonisolated static var antigravityAllowsBots: Bool {
        #if os(macOS)
        let url = FileManager.default.homeDirectoryForCurrentUser.appending(path: ".gemini/antigravity-cli/settings.json")
        guard let data = try? Data(contentsOf: url), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let allow = (json["permissions"] as? [String: Any])?["allow"] as? [String] else { return false }
        return allow.contains("mcp(bots/*)") || allow.contains("mcp(*)")
        #else
        return true
        #endif
    }

    /// What a working Bot is doing now, in a few words, like the original ("clicando por aí",
    /// "lendo o arquivo", "investigando"…), from its last step. Before the first step it's thinking;
    /// waiting on you, it says so. Thinking and plain work take turns among a few phrases.
    /// `steps: false` in the chat itself, where the steps card already shows which one it's on: the line under it
    /// keeps saying what it's doing ("Kirk lendo o arquivo"), not the step again (Alex, 23/10).
    func activity(_ run: Run, in conversationId: String, steps: Bool = true) -> String? {
        if run.status == "waiting_user" { return Self.lower(Activity.waitingForYou) }
        guard run.status == "running" else { return nil }
        // Working through a list of steps: where it is, for the island and the list ("Kirk na etapa 3 de 5 · …").
        if steps, let p = planStep(run, in: conversationId) { return "na etapa \(p.at) de \(p.of) · " + Self.lower(p.step) }
        let pick = { (list: [String]) in list[abs(run.id.hashValue) % list.count] }
        // What it said it's about to do (modo direto), for a while; then the step as it happens, with what it's
        // on ("lendo club.html"), from botd: the stock phrases only when there's neither, like Grok Bot's (Alex, 01/11).
        let live = liveMessage(run, in: conversationId)?.payload
        if let said = live?["said"]?.string, let at = live?[snake: "said_at"]?.int, Date().timeIntervalSince1970 * 1000 - Double(at) < 15_000 { return said.trimmingCharacters(in: CharacterSet(charactersIn: ".…")) }
        if let now = live?["now"]?.string, !now.isEmpty { return now }
        guard let last = liveSteps(run, in: conversationId)?.last else { return Self.lower(pick(Activity.thinking)) }
        return Self.lower(Self.activityPhrase(last) ?? pick(Activity.working))
    }
    /// What the mascot holds while it works (BotThinking), from the same last step as the phrase.
    func activityProp(_ run: Run, in conversationId: String) -> MascotProp? {
        guard run.status == "running", let last = liveSteps(run, in: conversationId)?.last else { return nil }
        switch Self.activityPhrase(last) {
        case Activity.searchingWeb, Activity.browsingWeb: return .search
        case Activity.readingWeb, Activity.readingFile: return .read
        case Activity.draftingFile: return .write
        case Activity.coding: return .code
        case Activity.onItsComputer: return .computer
        case Activity.runningCommands, Activity.onYourComputer, Activity.organizingFiles, Activity.waitingOnCommand: return .terminal
        case Activity.connectingApp: return .app
        case Activity.messaging, Activity.messagingAssistant: return .message
        case Activity.generatingPhoto, Activity.generatingVideo: return .picture
        default: return nil
        }
    }
    /// Its last step is making a picture (for the grain in the chat while it comes).
    func isMakingPicture(_ run: Run) -> Bool {
        guard run.status == "running", let last = liveSteps(run, in: run.conversationId)?.last else { return false }
        return Self.activityPhrase(last) == Activity.generatingPhoto
    }
    enum Activity {
        static let thinking = ["Pensando bem", "Refletindo", "Juntando as peças"]
        static let working = ["Resolvendo", "Avançando", "Trabalhando nisso", "Cuidando disso", "Avançando aos poucos"]
        static let searchingWeb = "Investigando", readingWeb = "Lendo um pouco", readingFile = "Lendo o arquivo", draftingFile = "Anotando"
        static let onYourComputer = "Trabalhando no seu computador", runningCommands = "Executando alguns comandos", organizingFiles = "Movendo arquivos"
        static let waitingOnCommand = "Aguardando resultados", generatingPhoto = "Esboçando algo", generatingVideo = "Gravando um clipe", coding = "Escrevendo código"
        static let waitingForYou = "Precisa da sua resposta", onItsComputer = "Clicando por aí", messagingAssistant = "Consultando outro Bot"
        static let messaging = "Enviando uma mensagem", connectingApp = "Trabalhando em um app conectado", browsingWeb = "Navegando pelas páginas", checkingUsage = "Verificando seu uso"
    }
    nonisolated static func lower(_ s: String) -> String { s.prefix(1).lowercased() + s.dropFirst() }
    /// botd's step name (cli-agent stepLabel) → the kind of work it is.
    nonisolated static func activityPhrase(_ step: String) -> String? {
        let s = step.lowercased()
        let code = [".swift", ".ts", ".tsx", ".js", ".py", ".go", ".rs", ".rb", ".java", ".kt", ".c", ".cpp", ".h", ".cs", ".php", ".sh", ".sql", ".css", ".html", ".vue", ".jsx"]
        if s.hasPrefix("pediu para você") || s.hasPrefix("fez uma pergunta") { return Activity.waitingForYou }
        if s.contains("navegador") { return s.hasPrefix("abriu") ? Activity.browsingWeb : Activity.onItsComputer }
        if s.hasPrefix("clicou") || s.hasPrefix("preencheu") || s.hasPrefix("mostrou a tela") { return Activity.onItsComputer }
        if s.hasPrefix("rodou no computador") { return Activity.runningCommands }
        if s.hasPrefix("rodou") {
            let cmd = s.replacingOccurrences(of: "rodou: ", with: "")
            if ["mv ", "cp ", "rsync ", "mkdir ", "unzip ", "zip "].contains(where: cmd.hasPrefix) { return Activity.organizingFiles }
            if ["sleep ", "wait", "curl ", "npm install", "brew install"].contains(where: cmd.hasPrefix) { return Activity.waitingOnCommand }
            if cmd.contains("ffmpeg") && (cmd.contains(".mp4") || cmd.contains(".mov")) { return Activity.generatingVideo }
            return Activity.onYourComputer
        }
        if s.hasPrefix("leu") || s.hasPrefix("procurou") { return Activity.readingFile }
        if s.hasPrefix("criou") || s.hasPrefix("editou") { return code.contains(where: s.hasSuffix) ? Activity.coding : Activity.draftingFile }
        if s.hasPrefix("buscou na web") || s.contains("x search") { return Activity.searchingWeb }
        if s.hasPrefix("abriu") { return Activity.readingWeb }
        if s.hasPrefix("chamou") || s.hasPrefix("escreveu no grupo") { return Activity.messagingAssistant }
        if s.hasPrefix("escreveu um rascunho") || s.contains("send voice memo") { return Activity.messaging }
        if s.contains("imagem") || s.contains("image") { return Activity.generatingPhoto }
        if s.hasPrefix("google:") || s.contains("frame.io") || s.contains("relay") { return Activity.connectingApp }
        // A connected app ("notion: search pages").
        if let colon = step.firstIndex(of: ":"), step[..<colon].count < 24 { return Activity.connectingApp }
        return nil
    }

    /// The plan use of a Bot's brain (its first choice, its account), as its engine reports it; nil when it doesn't.
    func planLimits(of bot: Bot) -> (brain: String, limits: EngineLimits)? {
        let first = (bot.model ?? "").split(separator: "|").first.map(String.init) ?? ""
        let parts = first.split(separator: "~", maxSplits: 1).map(String.init)
        // No brain of its own ("auto"): the one this computer runs.
        let picked = parts.first?.split(separator: "#").first.map(String.init) ?? ""
        let engineId = picked.isEmpty || picked == "auto" ? health?.model ?? "" : picked
        let account = parts.count > 1 ? parts[1] : nil
        guard let e = engines.first(where: { $0.id == engineId }),
              let l = e.limits?.first(where: { $0.account == account }), !l.windows.isEmpty else { return nil }
        return (e.label, l)
    }

    /// A question that shows pieces to approve (botd show_preview): its title, files in order and caption.
    func previewOf(_ m: Message) -> (title: String, files: [FileRow], caption: String?)? {
        guard m.kind == "question", let p = m.payload["preview"]?.object else { return nil }
        let files = p[snake: "file_ids"]?.strings.compactMap { files[$0] } ?? []
        guard !files.isEmpty else { return nil }
        return (p["title"]?.string ?? "Prévia", files, p["caption"]?.string)
    }

    /// What that run has done so far, from its live "Passo a passo" message.
    func liveMessage(_ run: Run, in conversationId: String) -> Message? {
        mainThread(conversationId).last { $0.kind == "status" && $0.payload[snake: "run_id"]?.string == run.id && $0.payload["done"] == nil }
    }
    func liveSteps(_ run: Run, in conversationId: String) -> [String]? {
        guard case .array(let steps)? = liveMessage(run, in: conversationId)?.payload["steps"] else { return nil }
        return steps.compactMap(\.string)
    }
}


/// A conversation as a Markdown file, made when it's shared (AppModel.export).
struct ConversationExport: Transferable {
    let make: @Sendable () async -> URL?
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: UTType(filenameExtension: "md") ?? .plainText) { e in
            guard let url = await e.make() else { throw CocoaError(.fileNoSuchFile) }
            return SentTransferredFile(url)
        }
    }
}

// MARK: the conversation screen's extras (Alex, 20/10): pinned messages, Continuar, editing what
// you sent, an answer as a PDF, a message for later, the chat's photos and files, search.

extension AppModel {
    /// Pinned messages in a chat, oldest pin first (the bar on top shows them in turn).
    func pinnedMessages(_ conversationId: String) -> [Message] {
        thread(conversationId).filter { $0.payload["pinned_at"] != nil }
            .sorted { ($0.payload["pinned_at"]?.string ?? "") < ($1.payload["pinned_at"]?.string ?? "") }
    }
    func togglePinMessage(_ m: Message) {
        var p = m.payload
        if p["pinned_at"] != nil { p["pinned_at"] = nil } else { p["pinned_at"] = .string(Date().ISO8601Format()) }
        messages[m.id]?.payload = p
        if let now = messages[m.id] { reindex([now]) }   // the chat's list follows
        perform { try await self.store.updateMessage(id: m.id, body: nil, payload: p) }
    }

    /// Your last message in the chat can be edited (the Bot answers it again).
    func canEdit(_ m: Message) -> Bool {
        guard m.authorKind == "user", m.kind == "text", !m.body.isEmpty else { return false }
        return thread(m.conversationId).last(where: { $0.authorKind == "user" && $0.kind == "text" })?.id == m.id
    }
    func edit(_ m: Message, to text: String) {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, body != m.body else { return }
        var p = m.payload
        p["edited_at"] = .string(Date().ISO8601Format())
        messages[m.id]?.body = body
        messages[m.id]?.payload = p
        if let now = messages[m.id] { reindex([now]) }
        perform { try await self.store.updateMessage(id: m.id, body: body, payload: p) }
    }

    /// A Bot that stopped (an error, "Parei: fiquei 12 minutos…"), nothing after it from you, and not
    /// working now: one tap and it picks up where it was.
    func canContinue(_ m: Message) -> Bool {
        guard m.kind == "status", m.authorKind == "bot", m.status == "error" || m.payload["stuck"] != nil, let bot = m.authorBotId else { return false }
        if activeRun(botId: bot, in: m.conversationId) != nil { return false }
        return !thread(m.conversationId).contains { $0.createdAt > m.createdAt && $0.authorKind == "user" }
    }
    func continueWork(_ m: Message) {
        sendAnswer("Continue de onde parou.", to: m.conversationId, card: m.id, replyTo: m.id)
    }

    /// An answer worth a document: the Bot turns it into a good-looking PDF (make_pdf).
    func canMakePDF(_ m: Message) -> Bool { m.authorKind == "bot" && m.kind == "text" && m.body.count > 400 }
    func askPDF(_ m: Message) {
        sendAnswer("Transforme esta resposta num PDF bonito (make_pdf), com tudo o que ela tem.", to: m.conversationId, card: m.id, replyTo: m.id)
    }

    /// "Mandar depois": the message reaches the Bot at that moment (a one-off routine of its direct chat).
    func canSchedule(_ conversationId: String) -> Bool { conversations[conversationId]?.kind == "direct" }
    func schedule(_ text: String, in conversationId: String, at date: Date) {
        guard let bot = conversations[conversationId]?.botIds.first else { return }
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, date > Date().addingTimeInterval(60) else { lastError = "Escolha um horário daqui a pelo menos um minuto."; return }
        let item = RoutineImport.Item(name: "Mensagem agendada", instructions: "Mensagem que o usuário agendou para agora; trate como se ele tivesse acabado de mandar:\n\n\(body)",
                                      cron: "", timezone: TimeZone.current.identifier, at: date)
        perform { try await self.store.createRoutine(botId: bot, item) }
    }

    /// The chat's photos, videos and files, newest first (Fotos e arquivos).
    func media(of conversationId: String) -> [FileRow] {
        let ids = Set(thread(conversationId).map(\.id))
        return files.values.filter { $0.conversationId == conversationId || ($0.messageId.map(ids.contains) ?? false) }
            .sorted { $0.createdAt > $1.createdAt }
    }

    /// Messages with the words (any case or accent), newest first.
    func search(_ query: String, in conversationId: String) -> [Message] {
        let q = query.trimmingCharacters(in: .whitespaces).folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        guard q.count >= 2 else { return [] }
        return thread(conversationId).filter { ["text", "voice", "question"].contains($0.kind) && $0.body.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).contains(q) }.reversed()
    }

    /// The words of an audio you sent (botd writes them: audio-text.ts), by file.
    func transcript(of f: FileRow, in m: Message) -> String? {
        guard case .object(let t)? = m.payload["transcripts"] else { return nil }
        return t[f.id]?.string
    }
}


// MARK: what a Bot from a link comes with

extension BotTemplate {
    /// Its job before the lists (what it does).
    var summary: String {
        description.components(separatedBy: "\n\n").filter { !$0.hasPrefix("Rotinas para combinar") && !$0.hasPrefix("Aplicativos que ajudam") }.prefix(2).joined(separator: "\n\n")
    }
    /// The "- item" lines under a heading of its job ("Rotinas para combinar com a pessoa:").
    func listed(after heading: String) -> [String] {
        guard let block = description.components(separatedBy: "\n\n").first(where: { $0.hasPrefix(heading) }) else { return [] }
        return block.components(separatedBy: "\n").dropFirst().map { $0.hasPrefix("- ") ? String($0.dropFirst(2)) : $0 }.filter { !$0.isEmpty }
    }
}

/// What a Bot from a link comes with, before you bring it (Alex 01/11, Grok Bot's marketplace page): what it
/// does, what it already knows, its skills, and the routines and apps its job mentions.
struct TemplatePreview: View {
    let template: BotTemplate

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.md) {
                HStack(spacing: Space.sm) {
                    Mascot(seed: template.avatarSeed, size: 36, blinks: true)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(template.name).textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                        if let label = template.label { Text(label).textStyle(.caption).foregroundStyle(Color.textSubtle) }
                    }
                }
                if !template.summary.isEmpty {
                    Text(template.summary).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(6).fixedSize(horizontal: false, vertical: true)
                }
                part("O que já sabe", "brain", template.memories ?? [])
                part("Habilidades", "bolt", template.skills.map { $0.whenToUse.isEmpty ? $0.name : "\($0.name): \($0.whenToUse)" })
                part("Rotinas", "clock", template.listed(after: "Rotinas para combinar"))
                part("Apps que usa", "square.grid.2x2", template.listed(after: "Aplicativos que ajudam"))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxHeight: 360)
    }

    @ViewBuilder private func part(_ title: String, _ symbol: String, _ items: [String]) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: Space.xs) {
                Label("\(title) · \(items.count)", systemImage: symbol).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                ForEach(Array(items.prefix(4).enumerated()), id: \.offset) { _, line in
                    Text(line).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                }
                if items.count > 4 { Text("e mais \(items.count - 4)").textStyle(.caption).foregroundStyle(Color.textSubtle) }
            }
        }
    }
}

// A passage selected in a Bot's message (the Mac's bar under it, the iPhone's menu over it): asked in the chat.
extension AppModel {
    /// The Bot's message a selected passage is from (letters and digits compared: the markdown drawn loses its * and #).
    func message(holding passage: String, in msgs: [Message]) -> Message? {
        let letters = { (s: String) in String(s.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }) }
        let p = letters(passage)
        guard !p.isEmpty else { return nil }
        return msgs.last { $0.authorKind == "bot" && AppModel.canReply($0) && letters($0.body).contains(p) }
    }
    /// The bar's actions in a message: each goes to the chat quoting the passage (the reply's excerpt).
    func ask(about passage: String, in message: Message, _ action: SelectionAction) {
        switch action {
        case .ask: quoteRequest = QuoteRequest(message: message, excerpt: passage)
        case .custom(let question): send(question, attachments: [], to: message.conversationId, replyTo: message.id, excerpt: passage)
        default: send("Me explica este trecho.", attachments: [], to: message.conversationId, replyTo: message.id, excerpt: passage)
        }
    }
}
