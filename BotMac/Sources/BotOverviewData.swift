// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// What a Bot's page shows on Visão geral, from the model, for the Mac and the iPhone alike (BotKitUI BotOverview).
extension AppModel {
    /// `logins`: how many saved site logins it may use (the Mac reads them from its Keychain; nil hides the row).
    /// `computer`: the computer's state in a word when the caller knows better (the Mac's screen).
    func botOverview(_ bot: Bot, logins: Int? = nil, computer: String? = nil) -> BotOverview {
        BotOverview(name: bot.name, waiting: overviewWaiting(bot), does: bot.description,
                    howItWorks: overviewHow(bot, logins: logins, computer: computer),
                    withWhom: overviewTeams(bot), recent: overviewWork(bot, limit: 5))
    }

    /// Its open questions, approvals and screens waiting for you, newest first.
    func overviewWaiting(_ bot: Bot) -> [BotOverview.Waiting] {
        waitingForYou.filter { $0.message.authorBotId == bot.id }.map { w in
            let kind = w.kind == "approval" ? "Pede sua aprovação" : w.kind == "takeover" ? "Quer que você assuma a tela" : "Pergunta"
            let place = conversations[w.message.conversationId].flatMap { $0.kind == "direct" ? nil : $0.title }
            let detail = [place.map { "\(kind) em \($0)" } ?? kind, Self.ago(w.message.createdAt)].joined(separator: " · ")
            let symbol = w.kind == "approval" ? "checkmark.shield" : w.kind == "takeover" ? "hand.point.up.left" : "questionmark.bubble"
            let body = w.message.body.replacingOccurrences(of: "\n", with: " ")
            return BotOverview.Waiting(id: w.message.id, symbol: symbol, title: body.isEmpty ? kind : body, detail: detail)
        }
    }

    /// Computador, cérebro and conta, navegador, comandos, apps and where it works.
    func overviewHow(_ bot: Bot, logins: Int?, computer: String?) -> [BotOverview.Fact] {
        var out: [BotOverview.Fact] = []
        out.append(.init(id: "computer", symbol: "display", title: "Computador", value: computer ?? overviewComputer(bot)))
        if !engines.isEmpty || bot.model != nil {
            out.append(.init(id: "brain", symbol: "cpu", title: "Cérebro", value: overviewBrain(bot)))
        }
        let choice = BrainChoice(bot.model)
        if let engine = engine(of: bot), let accounts = engine.accounts, !accounts.isEmpty, let id = choice.account,
           let account = accounts.first(where: { $0.id == id }) {
            out.append(.init(id: "account", symbol: "person.crop.circle", title: "Conta", value: account.label))
        }
        if let logins {
            out.append(.init(id: "browser", symbol: "safari", title: "Navegador",
                             value: logins == 0 ? "Nenhum login salvo" : logins == 1 ? "1 login salvo" : "\(logins) logins salvos"))
        }
        out.append(.init(id: "commands", symbol: "apple.terminal.fill", title: "Comandos no Mac",
                         value: Self.localExecutionModes.first { $0.id == localExecution }?.label ?? "Sempre perguntar"))
        let apps = connectorList.filter(\.enabled)
        out.append(.init(id: "apps", symbol: "square.grid.2x2.fill", title: "Apps conectados",
                         value: apps.isEmpty ? "Nenhum" : "\(apps.filter { botUses($0, bot.id) }.count) de \(apps.count)"))
        out.append(.init(id: "files", symbol: "folder.fill", title: "Onde trabalha", value: "Pasta BotComputer", opens: false))
        return out
    }

    /// "Claude Code · Opus · Alto", or "Automático".
    func overviewBrain(_ bot: Bot) -> String {
        let choice = BrainChoice(bot.model)
        guard choice.engine != nil else { return "Automático" }
        let engine = engine(of: bot)
        var label = engine?.label ?? choice.engine ?? ""
        if label.hasSuffix(")"), let open = label.range(of: " (", options: .backwards) { label = String(label[..<open.lowerBound]) }
        let picked = EngineModel.split(choice.model)
        let model = picked.model.map { m in engine?.models?.first { $0.id == m }?.label ?? m }
        return [label, model, picked.effort.map(EngineModel.effortLabel)].compactMap { $0 }.joined(separator: " · ")
    }

    /// The computer in a word, from its work.
    func overviewComputer(_ bot: Bot) -> String {
        if agentOffline { return "Desligado" }
        let mine = runs.values.filter { $0.botId == bot.id }
        if mine.contains(where: { $0.status == "waiting_user" }) { return "Esperando você" }
        if mine.contains(where: { $0.status == "running" }) { return "Trabalhando" }
        return "Livre"
    }

    /// The groups and teams it's in, with its part there (coordinates, or its role).
    func overviewTeams(_ bot: Bot) -> [BotOverview.Fact] {
        conversations.values.filter { $0.kind == "group" && $0.botIds.contains(bot.id) }
            .sorted { ($0.lastMessageAt ?? $0.createdAt) > ($1.lastMessageAt ?? $1.createdAt) }
            .map { c in
                let part = c.leaderBotId == bot.id ? "Coordena" : c.team?.roles?[bot.id]
                return .init(id: c.id, symbol: c.isFolder ? "folder.fill" : "person.3.fill", title: c.title ?? (c.isFolder ? "Pasta" : "Equipe"), value: part)
            }
    }

    /// Its latest tasks with how each stands, then its routines that are on with when they run next.
    func overviewWork(_ bot: Bot, limit: Int) -> [BotOverview.Work] {
        let tasks = runs.values.filter { $0.botId == bot.id && $0.intro != true }
            .sorted { $0.createdAt > $1.createdAt }.prefix(limit)
            .map { r -> BotOverview.Work in
                let q = queueTitle(r)
                return .init(id: r.id, symbol: q.symbol, title: q.title.replacingOccurrences(of: "\n", with: " "),
                             detail: [q.detail, Self.ago(r.finishedAt ?? r.startedAt ?? r.createdAt)].compactMap { $0 }.joined(separator: " · "),
                             state: Self.workState(r))
            }
        let room = max(0, limit + 1 - tasks.count)
        let routines = routines(of: bot.id).filter { $0.enabled && $0.nextRunAt != nil }
            .sorted { ($0.nextRunAt ?? .distantFuture) < ($1.nextRunAt ?? .distantFuture) }.prefix(room)
            .map { r in BotOverview.Work(id: "routine:\(r.id)", symbol: "clock", title: r.name, detail: "Rotina",
                                         state: .scheduled(RoutineText.next(r.nextRunAt, timezone: r.timezone))) }
        return Array(tasks) + routines
    }

    static func workState(_ r: Run) -> WorkState {
        switch r.status {
        case "running": .working
        case "waiting_user": .waiting
        case "queued": .queued
        case "done": .done
        case "error": .failed
        default: .stopped
        }
    }

    /// "agora", "há 5 min", "ontem".
    static func ago(_ date: Date) -> String {
        if Date().timeIntervalSince(date) < 60 { return "agora" }
        return date.formatted(.relative(presentation: .named).locale(Locale(identifier: "pt_BR")))
    }
}
