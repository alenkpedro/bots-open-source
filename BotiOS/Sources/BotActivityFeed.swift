// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import ActivityKit
import Foundation
import UIKit

/// The Live Activity follows the app: while a Bot works it sits in the Dynamic Island with what it
/// is doing; when every Bot is done it leaves. One at a time: your main Bot if it's working, else
/// the one that started first (the others count as "+n"). When the last one finishes it doesn't just
/// vanish: like iFood's "Pedido entregue", it turns into "Lia terminou ✓" with the start of the answer,
/// lights up the iPhone, and stays on the Lock Screen a few minutes. Updated while the app runs (no
/// push server), so after a while in the background it shows the last thing it saw.
extension AppModel {
    /// Changes when what the activity shows changes.
    var liveActivityKey: String {
        workingRuns.map { "\($0.id)\($0.status)\(activity($0, in: $0.conversationId) ?? "")" }.joined(separator: "|")
    }

    private var workingRuns: [Run] {
        runs.values.filter { ($0.status == "running" || $0.status == "waiting_user") && $0.intro != true && bots[$0.botId] != nil }
            .sorted { ($0.startedAt ?? $0.createdAt) < ($1.startedAt ?? $1.createdAt) }
    }

    func publishLiveActivity() async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let working = workingRuns
        let current = ActivityKit.Activity<BotWorkAttributes>.activities
        guard let run = working.first(where: { $0.botId == primaryBotId }) ?? working.first, let bot = bots[run.botId] else {
            for a in current { await finish(a) }
            return
        }
        if let a = current.first, a.content.state.done == true, a.attributes.botId == run.botId, a.attributes.conversationId == run.conversationId {
            // Working again where it had finished: a fresh one (its timer starts now).
            await a.end(nil, dismissalPolicy: .immediate)
        }
        let state = BotWorkAttributes.ContentState(
            doing: activity(run, in: run.conversationId) ?? "trabalhando",
            waiting: run.status == "waiting_user",
            others: Set(working.map(\.botId)).count - 1)
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(15 * 60))
        if let same = ActivityKit.Activity<BotWorkAttributes>.activities.first(where: { $0.attributes.botId == run.botId && $0.attributes.conversationId == run.conversationId }) {
            await same.update(content)
            for a in current where a.id != same.id { await a.end(nil, dismissalPolicy: .immediate) }
            return
        }
        for a in ActivityKit.Activity<BotWorkAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
        let conv = conversations[run.conversationId]
        let place: String? = conv.flatMap { $0.kind == "direct" ? nil : Self.groupTitle($0, members($0)) }
        let attributes = BotWorkAttributes(botId: bot.id, name: bot.name, seed: bot.avatarSeed, conversationId: run.conversationId,
                                           place: place, since: run.startedAt ?? run.createdAt)
        do { _ = try ActivityKit.Activity<BotWorkAttributes>.request(attributes: attributes, content: content, pushType: nil) }
        catch {
            #if DEBUG
            NSLog("[live] request failed: \(error)")
            #endif
        }
    }

    /// The Bot is done. Finished well: "terminou ✓" and the start of its answer, with an alert (the
    /// screen lights, the island opens) unless you're looking at that chat; it stays on the Lock Screen
    /// for 10 minutes. Stopped or failed: it just leaves.
    private func finish(_ a: ActivityKit.Activity<BotWorkAttributes>) async {
        if a.content.state.done == true { return }
        let at = a.attributes
        let last = runs.values.filter { $0.botId == at.botId && $0.conversationId == at.conversationId }.max { $0.createdAt < $1.createdAt }
        guard last?.status == "done" else { await a.end(nil, dismissalPolicy: .immediate); return }
        let said = thread(at.conversationId).last { $0.authorKind == "bot" && $0.authorBotId == at.botId && $0.kind == "text" && !$0.body.isEmpty }
            .map { Self.firstLine($0.body) }
        let state = BotWorkAttributes.ContentState(doing: "terminou", waiting: false, others: 0, done: true, said: said)
        let content = ActivityContent(state: state, staleDate: nil)
        let looking = UIApplication.shared.applicationState == .active && selectedConversationId == at.conversationId
        await a.update(content, alertConfiguration: looking ? nil : AlertConfiguration(
            title: "\(at.name) terminou", body: LocalizedStringResource(stringLiteral: said ?? "Toque para ver"), sound: .default))
        await a.end(content, dismissalPolicy: .after(Date().addingTimeInterval(10 * 60)))
    }

    /// The answer's first line, plain: no markdown marks, cut at 120 characters.
    static func firstLine(_ body: String) -> String {
        let line = body.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? ""
        let plain = line.replacingOccurrences(of: #"[*_`#>]+"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return plain.count > 120 ? String(plain.prefix(119)) + "…" : plain
    }
}
