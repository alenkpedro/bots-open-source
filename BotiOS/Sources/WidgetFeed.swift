// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import WidgetKit
import BotKitUI

/// Keeps the widgets' snapshot (WidgetSnapshot, in the App Group) in step with the app: your main
/// Bot and what it's doing, the others, what waits for you and your teams' boards. Written only
/// when it changed, and then the widgets are told to redraw.
extension AppModel {
    /// Changes when anything the widgets show changes (cheap: ids and states, no text).
    var widgetKey: String {
        let r = runs.values.filter { ["running", "queued", "waiting_user"].contains($0.status) }.map { "\($0.id)\($0.status)" }.sorted()
        let a = approvals.values.filter { $0.status == "pending" }.map(\.id).sorted()
        let q = questions.values.filter { $0.status == "open" }.count
        let t = teamItems.count
        let last = conversations.values.filter(\.isTeam).compactMap { thread($0.id).last?.id }.sorted()
        let plans = engines.flatMap { ($0.limits ?? []).flatMap(\.windows).map { "\(Int(($0.used ?? -1).rounded()))" } }.joined(separator: ",")
        return [r.joined(), a.joined(), "\(q)", "\(t)", last.joined(), primaryBotId ?? "", "\(bots.count)", "\(connection == .signedOut)", plans].joined(separator: "|")
    }

    func widgetSnapshot() -> WidgetSnapshot {
        var s = WidgetSnapshot()
        s.signedIn = connection != .signedOut
        let visible = myBots.filter { !$0.hidden }
        func state(_ b: Bot) -> WidgetSnapshot.BotState {
            let conv = directConversation(of: b.id)
            let run = activeRun(botId: b.id)
            let asks = approvals.values.contains { $0.botId == b.id && $0.status == "pending" }
                || run?.status == "waiting_user"
            let working = run?.status == "running"
            return WidgetSnapshot.BotState(
                id: b.id, name: b.name, seed: b.avatarSeed, conversationId: conv?.id,
                state: asks ? "waiting" : working ? "working" : "free",
                doing: working ? run.flatMap { activity($0, in: $0.conversationId) } : nil,
                since: working ? (run?.startedAt ?? run?.createdAt) : nil)
        }
        let all = visible.map(state)
        let rank = ["working": 0, "waiting": 1, "free": 2]
        if let main = primaryBot.map(state) ?? all.first { s.main = main }
        s.bots = all.sorted { (rank[$0.state] ?? 3, $0.name) < (rank[$1.state] ?? 3, $1.name) }.prefix(4).map { $0 }
        s.workingCount = all.filter { $0.state == "working" }.count

        let pending = approvals.values.filter { $0.status == "pending" }
        s.asks = pending.compactMap { a -> WidgetSnapshot.Ask? in
            guard let bot = bots[a.botId] else { return nil }
            let m = messages[a.messageId]
            let title = m?.body.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? a.summary
            let command = (a.payload["command"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            // A command for the Mac's terminal is seen whole in the app. A Bots action ("Mudar Edu?", a team
            // change: its description rides in `command` too) is allowed right here (Pessoa1, 20/10).
            let oneTap = Self.oneTap(a, title: title)
            return WidgetSnapshot.Ask(id: a.id, botName: bot.name, seed: bot.avatarSeed, title: title,
                                      detail: a.summary == title ? "" : a.summary, conversationId: m?.conversationId,
                                      command: command.isEmpty ? nil : String(command.prefix(300)), oneTap: oneTap)
        }
        .sorted { ($0.id) > ($1.id) }
        s.waiting = pending.count + questions.values.filter { $0.status == "open" }.count
        s.picks = questions.values.filter { $0.status == "open" && !$0.options.isEmpty }
            .compactMap { q -> (Date, WidgetSnapshot.Pick)? in
                guard let bot = bots[q.botId] else { return nil }
                let m = messages[q.messageId]
                return (m?.createdAt ?? .distantPast, WidgetSnapshot.Pick(id: q.id, botName: bot.name, seed: bot.avatarSeed, prompt: q.prompt,
                                                                       options: Array(q.options.prefix(4)), conversationId: m?.conversationId,
                                                                       multiple: m?.payload["multiple"]?.bool == true ? true : nil))
            }
            .sorted { $0.0 > $1.0 }.prefix(3).map(\.1)

        let plans = engines.flatMap { e in
            (e.limits ?? []).filter { !$0.windows.isEmpty }.map { l in
                let account = l.account.flatMap { a in e.accounts?.first { $0.id == a }?.label }
                return WidgetSnapshot.Plan(name: Self.shortEngine(e.label) + (account.map { " · \($0)" } ?? ""),
                                           windows: l.windows.map { WidgetSnapshot.Window(kind: $0.kind, used: $0.used, resetsAt: $0.resets, label: $0.label) },
                                           logo: e.logoDomain.flatMap(Self.shareLogo))
            }
        }
        s.plans = plans.isEmpty ? nil : Array(plans.prefix(6))
        let today = Calendar.current.startOfDay(for: .now)
        s.teams = conversations.values.filter(\.isTeam)
            .sorted { ($0.lastMessageAt ?? .distantPast) > ($1.lastMessageAt ?? .distantPast) }
            .prefix(3)
            .map { c in
                let members = self.members(c)
                let tasks = teamItems(c.id, kind: "task")
                let open = tasks.filter { $0.status != "done" }
                    .sorted { ($0.status == "doing" ? 0 : 1, $0.position) < ($1.status == "doing" ? 0 : 1, $1.position) }
                let last = thread(c.id).last { $0.authorKind == "bot" && $0.kind == "text" && !$0.body.isEmpty && $0.payload["hidden"] == nil }
                let lastBot = last?.authorBotId.flatMap { bots[$0] }
                return WidgetSnapshot.Team(
                    conversationId: c.id, title: Self.groupTitle(c, members),
                    seeds: members.prefix(3).map(\.avatarSeed),
                    working: members.filter { activeRun(botId: $0.id, in: c.id)?.status == "running" }.map(\.name),
                    tasks: open.prefix(4).map { t in
                        WidgetSnapshot.Task(id: t.id, title: t.title, status: t.status,
                                            seed: t.assigneeBotId.flatMap { bots[$0]?.avatarSeed })
                    },
                    doneToday: tasks.filter { $0.status == "done" && ($0.updatedAt ?? $0.createdAt) >= today }.count,
                    lastName: lastBot?.name, lastSeed: lastBot?.avatarSeed,
                    lastText: last.map { String($0.body.replacingOccurrences(of: "\n", with: " ").prefix(160)) })
            }
        return s
    }

    /// "Claude Code (assinatura)" → "Claude": short enough for a small widget.
    static func shortEngine(_ label: String) -> String {
        let cut = label.range(of: " (").map { String(label[..<$0.lowerBound]) } ?? label
        return cut.replacingOccurrences(of: "Claude Code", with: "Claude")
    }

    /// Copies an engine's logo (once AppLogo has fetched it) into the App Group, for the widget to draw; its file name.
    static func shareLogo(_ domain: String) -> String? {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("BotsLogos")
        let from = [domain + "-product.png", domain + ".png"].map { caches.appendingPathComponent($0) }.first { FileManager.default.fileExists(atPath: $0.path) }
        guard let from, let dir = SharedGroup.container?.appending(path: "logos") else { return nil }
        let name = domain + ".png", to = dir.appending(path: name)
        if !FileManager.default.fileExists(atPath: to.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            guard (try? FileManager.default.copyItem(at: from, to: to)) != nil else { return nil }
        }
        return name
    }

    func publishWidgets() {
        if widgetSnapshot().save() { WidgetCenter.shared.reloadAllTimelines() }
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
