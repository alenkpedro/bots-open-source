// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The conversation's work, Mac and iPhone (design pass of 12/11): the pill above the composer that speaks for every Bot
// working here, the steps line with "Parado por você · Continuar" under work you stopped, the line when botd stops a
// Bot going in circles, and the team card. Parar, Continuar and the answers are the actions that already exist
// (stop, continueWork, answer): nothing new goes to botd.

extension AppModel {
    /// Who is working in this conversation now, oldest first, for the work pill. Nil when nobody is (or on a call,
    /// where the answer is heard). A paused Bot's queued run is the banner's, not the pill's.
    struct WorkNow {
        let workers: [WorkPill.Worker]
        let since: Date
        let queued: Bool
        let runs: [Run]
    }
    func workNow(in conversationId: String) -> WorkNow? {
        guard call?.conversationId != conversationId else { return nil }
        let live = runs.values
            .filter { $0.conversationId == conversationId && ($0.status == "running" || $0.status == "queued") && $0.intro != true && !waitingForTeamRead($0) }
            .filter { $0.status != "queued" || !(botsPaused || bots[$0.botId]?.paused == true) }
            .sorted { $0.createdAt < $1.createdAt }
        var seen = Set<String>(), workers: [WorkPill.Worker] = []
        for r in live where seen.insert(r.botId).inserted {
            if let b = bots[r.botId] { workers.append(.init(seed: b.avatarSeed, name: b.name)) }
        }
        guard !workers.isEmpty, let since = live.map({ $0.startedAt ?? $0.createdAt }).min() else { return nil }
        return WorkNow(workers: workers, since: since, queued: live.allSatisfy { $0.status == "queued" }, runs: live)
    }

    /// The run behind a steps card, when you stopped it with Parar. botd also cancels a run to read a message you sent
    /// meanwhile, or one you edited: a message of yours during the run means it wasn't your Parar.
    func runStoppedByYou(_ m: Message) -> Run? {
        guard m.kind == "status", m.payload["steps"] != nil, let id = m.payload[snake: "run_id"]?.string,
              let run = runs[id], run.status == "cancelled" else { return nil }
        let start = run.startedAt ?? run.createdAt, end = (run.finishedAt ?? m.createdAt).addingTimeInterval(1)
        if thread(m.conversationId).contains(where: { $0.authorKind == "user" && $0.createdAt > start && $0.createdAt < end }) { return nil }
        return run
    }
    /// Continuar under work you stopped: nothing from you since, and that Bot isn't working here again.
    func canContinueStopped(_ m: Message) -> Bool {
        guard let run = runStoppedByYou(m), activeRun(botId: run.botId, in: m.conversationId) == nil else { return false }
        return !thread(m.conversationId).contains { $0.createdAt > m.createdAt && $0.authorKind == "user" }
    }

    /// The team the main Bot proposes (botd team-setup.ts, `payload.team_proposal`), ready for the card.
    struct TeamCard {
        let name: String, about: String, leader: String, asksFirst: String
        let members: [TeamProposalCard.Member]
        let status: TeamProposalCard.Status
        /// The server it lives in (botd team-setup.ts `server`), drawn with its id's colour once made.
        var server: ServerEntry? = nil
    }
    func teamCard(_ m: Message) -> TeamCard? {
        guard m.kind == "question", let p = m.payload[snake: "team_proposal"]?.object, let name = p["name"]?.string else { return nil }
        let members: [TeamProposalCard.Member] = {
            guard case .array(let list)? = p["bots"] else { return [] }
            return list.compactMap(\.object).compactMap { b in
                guard let n = b["name"]?.string else { return nil }
                let routines: [String] = {
                    guard case .array(let rs)? = b["routines"] else { return [] }
                    return rs.compactMap(\.object).map { r in
                        [r["cron"]?.string.map(RoutineText.describe), r["name"]?.string].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                    }.filter { !$0.isEmpty }
                }()
                // Once created, the Bot's own mascot; before that, one drawn from its name.
                let seed = bots.values.first { $0.name.caseInsensitiveCompare(n) == .orderedSame }?.avatarSeed ?? n
                return .init(name: n, role: b["role"]?.string ?? "", job: b["job"]?.string ?? "", routines: routines,
                             firstTask: b[snake: "first_task"]?.string ?? "", seed: seed)
            }
        }()
        return TeamCard(name: name, about: p["about"]?.string ?? "", leader: p["leader"]?.string ?? members.first?.name ?? "",
                        asksFirst: p[snake: "asks_first"]?.string ?? "", members: members,
                        status: TeamProposalCard.Status(rawValue: p["status"]?.string ?? "pending") ?? .pending,
                        server: p["server"]?.object.flatMap { sv in
                            sv["name"]?.string.map { n in
                                let id = p["created"]?.object?[snake: "server_id"]?.string ?? n
                                return ServerEntry(serverId: id, name: n, glyph: ServerLook.glyph(icon: sv["icon"]?.string, title: n),
                                                   hue: ServerLook.hue(conversations[id]?.team?.hue, id: id), about: sv["about"]?.string)
                            }
                        })
    }
}

/// The work pill, from the conversation's runs. `offScreen`: the live message is scrolled away, so "Ver" shows.
struct ConversationWorkPill: View {
    @Environment(AppModel.self) private var model
    let conversationId: String
    let offScreen: Bool
    let onShow: () -> Void
    var body: some View {
        if let now = model.workNow(in: conversationId) {
            WorkPill(workers: now.workers, since: now.since, queued: now.queued, onShow: offScreen ? onShow : nil) {
                now.runs.forEach { model.stop($0) }
            }
            .id(conversationId)
        }
    }
}

/// A steps card, and under it "Parado por você · Continuar" when you stopped that work.
struct StepsMessage: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var body: some View {
        if case .array(let steps)? = message.payload["steps"], !steps.isEmpty {
            VStack(alignment: .leading, spacing: Space.xs) {
                StepsLine(steps: steps.compactMap(\.string), seconds: message.payload["seconds"]?.int ?? 0, done: message.payload["done"] != nil,
                          who: message.authorBotId.flatMap { model.bots[$0]?.name },
                          ms: { if case .array(let a)? = message.payload["ms"] { return a.compactMap(\.int) }; return [] }())
                if model.runStoppedByYou(message) != nil {
                    StoppedLine(StoppedLine.byYou, onContinue: model.canContinueStopped(message) ? { model.continueWork(message) } : nil)
                        .padding(.leading, Space.xs)
                }
            }
        }
    }
}

/// botd stopped a Bot going in circles (stuck.ts, `payload.loop`): the same kind of line, with Continuar.
struct LoopStopLine: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var body: some View {
        StoppedLine(StoppedLine.loop(message.payload["loop"]?.string ?? ""),
                    onContinue: model.canContinue(message) ? { model.continueWork(message) } : nil)
            .help(message.body)
            .accessibilityHint(message.body)
    }
}

/// The team card in the chat: its buttons answer the question like the question card's options.
struct TeamProposalMessage: View {
    @Environment(AppModel.self) private var model
    let message: Message
    let team: AppModel.TeamCard
    var body: some View {
        let q = model.question(for: message)
        TeamProposalCard(name: team.name, about: team.about, leader: team.leader, members: team.members, asksFirst: team.asksFirst,
                         status: team.status, answered: q?.status == "answered" ? q?.answer : nil, server: team.server,
                         onAnswer: q.flatMap { q in q.status == "open" ? { model.answer(q, $0) } : nil })
    }
}
