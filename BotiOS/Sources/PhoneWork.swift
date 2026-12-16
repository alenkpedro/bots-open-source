// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A tap on "Nova clicando por aí": what the Bots in this chat are doing, like the background tasks
/// sheet of a coding app (Alex, 20/10). Running first (each Bot with what it's on, for how long, its
/// steps as they come, its screen when it's using its computer, and Parar for that one alone, also
/// inside a team: Pessoa1's item 12), then the last few done, with their steps and time.
struct PhoneWorkSheet: View {
    let conversationId: String
    /// Opens a Bot's computer (the sheet closes first).
    var openComputer: (String) -> Void = { _ in }
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var openDone: Set<String> = []

    private var botIds: [String] { model.conversations[conversationId]?.botIds ?? [] }
    private var running: [Run] {
        botIds.compactMap { model.activeRun(botId: $0, in: conversationId) }.sorted { $0.createdAt < $1.createdAt }
    }
    /// Its finished turns here, newest first, with their steps (the folded "Passo a passo" messages).
    private var done: [(message: Message, run: Run?)] {
        model.mainThread(conversationId)
            .filter { $0.kind == "status" && $0.payload["steps"] != nil && $0.payload["done"] != nil }
            .suffix(12).reversed()
            .map { m in (m, m.payload[snake: "run_id"]?.string.flatMap { model.runs[$0] }) }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if running.isEmpty {
                        Text("Ninguém está trabalhando aqui agora.").textStyle(.small).foregroundStyle(Color.textMuted)
                    }
                    ForEach(running, id: \.id) { run in runningCard(run) }
                } header: { Text("Em execução") }
                if !done.isEmpty {
                    Section {
                        ForEach(done, id: \.message.id) { item in doneRow(item.message, run: item.run) }
                    } header: { Text("Concluídas \(done.count)") }
                }
            }
            // The skin of the settings pages: the groups didn't show on the page's own colour (review, 31/10 and 09/11).
            .settingsPage()
            .navigationTitle(running.count > 1 ? "O que estão fazendo" : "O que está fazendo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Fechar", systemImage: "xmark") { dismiss() } } }
        }
    }

    @ViewBuilder private func runningCard(_ run: Run) -> some View {
        let bot = model.bots[run.botId]
        let steps = model.liveSteps(run, in: conversationId) ?? []
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                BotAvatar(name: bot?.name ?? "Bot", seed: bot?.avatarSeed ?? "", size: 32, state: .working, photo: bot?.avatarUrl, badge: false)
                VStack(alignment: .leading, spacing: 2) {
                    Text(bot?.name ?? "Bot").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
                        let what = run.status == "queued" ? "na fila" : model.activity(run, in: conversationId) ?? "trabalhando"
                        Text(what.prefix(1).uppercased() + what.dropFirst() + " · " + Self.elapsed(run.startedAt ?? run.createdAt, ctx.date))
                            .textStyle(.small).foregroundStyle(run.status == "waiting_user" ? Color.warning : Color.success)
                    }
                }
                Spacer(minLength: Space.sm)
                // Stopping taps lightly, as in the chat; the 24 pt icon takes 44 pt of finger.
                Button { Haptics.light(); model.stop(run) } label: {
                    Image(systemName: "stop.circle").font(.system(size: 24, weight: .regular)).foregroundStyle(Color.text).touchReach(10)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Parar \(bot?.name ?? "o Bot")")
            }
            if !steps.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(steps.suffix(8).enumerated()), id: \.offset) { i, s in
                        let current = i == min(steps.count, 8) - 1 && run.status == "running"
                        HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                            Group {
                                if current { ProgressView().controlSize(.mini) }
                                else { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.success) }
                            }
                            .frame(width: 16)
                            Text(s).textStyle(.small).foregroundStyle(current ? Color.text : Color.textMuted).lineLimit(2)
                        }
                    }
                    if steps.count > 8 { Text("e mais \(steps.count - 8) antes").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.leading, 24) }
                }
                .padding(.leading, 40)
            }
            // On its computer: its screen, live.
            if let last = steps.last, AppModel.activityPhrase(last) == AppModel.Activity.onItsComputer || AppModel.activityPhrase(last) == AppModel.Activity.browsingWeb {
                Button { dismiss(); openComputer(run.botId) } label: {
                    Label("Ver a tela", systemImage: "display").textStyle(.small).fontWeight(.semibold)
                }
                .buttonStyle(.bordered).tint(Color.text)
                .padding(.leading, 40)
            }
        }
        .padding(.vertical, Space.xs)
    }

    @ViewBuilder private func doneRow(_ m: Message, run: Run?) -> some View {
        let bot = (run?.botId ?? m.authorBotId).flatMap { model.bots[$0] }
        let steps: [String] = { if case .array(let a)? = m.payload["steps"] { return a.compactMap(\.string) } else { return [] } }()
        let seconds = m.payload["seconds"]?.int ?? 0
        let open = openDone.contains(m.id)
        VStack(alignment: .leading, spacing: Space.sm) {
            Button { withAnimation(.easeOut(duration: Motion.fast)) { if open { openDone.remove(m.id) } else { openDone.insert(m.id) } } } label: {
                HStack(spacing: Space.sm) {
                    BotAvatar(name: bot?.name ?? "Bot", seed: bot?.avatarSeed ?? "", size: 26, photo: bot?.avatarUrl)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(steps.last ?? "Concluiu").textStyle(.small).foregroundStyle(Color.text).lineLimit(1)
                        Text("\(bot?.name ?? "Bot") · \(steps.count) \(steps.count == 1 ? "passo" : "passos")\(seconds > 0 ? " · " + Self.duration(seconds) : "") · \(m.createdAt.formatted(date: .omitted, time: .shortened))")
                            .textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    Spacer(minLength: Space.xs)
                    Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        .rotationEffect(.degrees(open ? 90 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(steps.enumerated()), id: \.offset) { _, s in
                        HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                            Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.success).frame(width: 16)
                            Text(s).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(3).textSelection(.enabled)
                        }
                    }
                }
                .padding(.leading, 34)
            }
        }
    }

    static func elapsed(_ from: Date, _ now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(from)))
        return s < 60 ? "\(s) s" : s < 3600 ? "\(s / 60) min" : "\(s / 3600) h \(s % 3600 / 60) min"
    }
    static func duration(_ s: Int) -> String { s < 60 ? "\(s) s" : "\(s / 60) min \(s % 60) s" }
}
