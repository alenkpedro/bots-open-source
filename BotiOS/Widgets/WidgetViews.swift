// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import WidgetKit
import SwiftUI
import AppIntents
import BotKitUI

// What each widget draws, shared by the extension and the app (the demo shows them).

// MARK: timeline

struct SnapshotEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

struct SnapshotProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: .now, snapshot: .sample) }
    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
        completion(SnapshotEntry(date: .now, snapshot: context.isPreview ? (WidgetSnapshot.load() ?? .sample) : WidgetSnapshot.load()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        // The app reloads the widgets whenever something changes; this is only a fallback.
        completion(Timeline(entries: [SnapshotEntry(date: .now, snapshot: WidgetSnapshot.load())], policy: .after(.now.addingTimeInterval(15 * 60))))
    }
}

extension WidgetSnapshot {
    /// The gallery's preview, before the app has written anything.
    static var sample: WidgetSnapshot {
        var s = WidgetSnapshot()
        s.main = BotState(id: "k", name: "Kirk", seed: "m:1:1", conversationId: nil, state: "working", doing: "lendo o roteiro", since: .now.addingTimeInterval(-180))
        s.bots = [s.main!,
                  BotState(id: "n", name: "Nara", seed: "m:5:5", conversationId: nil, state: "working", doing: "escrevendo", since: .now),
                  BotState(id: "a", name: "Atlas", seed: "m:9:2", conversationId: nil, state: "waiting", doing: nil, since: nil),
                  BotState(id: "p", name: "Pixel", seed: "m:0:3", conversationId: nil, state: "free", doing: nil, since: nil)]
        s.asks = [Ask(id: "x", botName: "Atlas", seed: "m:9:2", title: "Atlas quer enviar um e-mail", detail: "Para Pessoa1 · “Segue o orçamento do episódio 4”", conversationId: nil)]
        s.waiting = 2; s.workingCount = 2
        s.plans = [Plan(name: "Claude", windows: [Window(kind: "5h", used: 42, resetsAt: .now.addingTimeInterval(7200)),
                                                  Window(kind: "week", used: 18, resetsAt: .now.addingTimeInterval(86400 * 3))]),
                   Plan(name: "Codex", windows: [Window(kind: "5h", used: 86, resetsAt: .now.addingTimeInterval(3600))])]
        s.teams = [Team(conversationId: "t", title: "Edição de Vídeos", seeds: ["m:1:1", "m:5:5", "m:3:4"], working: ["Nara", "Tom"],
                        tasks: [Task(id: "1", title: "Decupar o bruto do episódio 4", status: "doing", seed: "m:5:5"),
                                Task(id: "2", title: "Trilha do episódio 4", status: "doing", seed: "m:3:4"),
                                Task(id: "3", title: "Montagem do corte 1", status: "todo", seed: "m:1:1")],
                        doneToday: 2, lastName: "Nara", lastSeed: "m:5:5", lastText: "Já separei as melhores tomadas do bruto.")]
        return s
    }
}

// MARK: look

enum W {
    static let ink = Color(white: 0.96)
    static let muted = Color(white: 0.62)
    static let subtle = Color(white: 0.42)
    static let card = Color(red: 0.11, green: 0.11, blue: 0.12)
    static let working = Color(red: 0.20, green: 0.82, blue: 0.48)
    static let waiting = Color(red: 1.00, green: 0.76, blue: 0.20)
    /// Empty: nothing shared reaches the widget on this install (no App Group and no shared
    /// Keychain), or the app hasn't written yet (open it once).
    static var noGroup: Bool { !SharedGroup.canShare }
    static var notReady: String { noGroup ? "A loja que instalou o Bots não deixa o widget ler o app." : "Abra o Bots uma vez para ver seus Bots aqui." }
    static var notReadyShort: String { noGroup ? "Sem acesso ao Bots" : "Abra o Bots" }
    static func link(_ conversationId: String?) -> URL? { conversationId.flatMap { URL(string: "bots-app://conversa/\($0)") } }
    /// Answers a question with one of its options (the app does it, then opens the chat).
    static func answer(_ questionId: String, _ option: String) -> URL {
        var c = URLComponents(); c.scheme = "bots-app"; c.host = "responder"
        c.queryItems = [URLQueryItem(name: "pergunta", value: questionId), URLQueryItem(name: "resposta", value: option)]
        return c.url ?? URL(string: "bots-app://")!
    }
    static func dot(_ state: String) -> Color? { state == "working" ? working : state == "waiting" ? waiting : nil }
    /// "trabalhando" / "pede você" / "livre", or what it's doing.
    static func word(_ b: WidgetSnapshot.BotState) -> String {
        switch b.state {
        case "working": b.doing ?? "trabalhando"
        case "waiting": "pede você"
        default: "livre"
        }
    }
}

/// Dark, with a colour lit softly from the top corner (the Bot's, or yellow when it waits).
struct CardBackground: View {
    var glow: Color?
    var body: some View {
        ZStack {
            W.card
            if let glow { RadialGradient(colors: [glow.opacity(0.32), .clear], center: .topLeading, startRadius: 0, endRadius: 300) }
        }
    }
}

/// A mascot with its state dot, like the list's.
struct Face: View {
    let seed: String
    var size: CGFloat = 40
    var state: String = "free"
    var body: some View {
        Mascot(seed: seed, size: size)
            .overlay(alignment: .bottomTrailing) {
                if let c = W.dot(state) {
                    Circle().fill(c).frame(width: size * 0.28, height: size * 0.28)
                        .overlay(Circle().stroke(W.card, lineWidth: size * 0.06))
                        .offset(x: size * 0.04, y: size * 0.02)
                }
            }
    }
}

/// Shown before the app has signed in or written anything.
struct NotReady: View {
    var text = W.notReady
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Mascot(seed: "m:0:3", size: 40)
            Spacer(minLength: 0)
            Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(W.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: Bot principal (small, and the Lock Screen)



struct MainBotView: View {
    @Environment(\.widgetFamily) private var systemFamily
    let entry: SnapshotEntry
    /// The app's demo draws the Lock Screen sizes too (the environment's can't be set there).
    var shownAs: WidgetFamily? = nil
    private var family: WidgetFamily { shownAs ?? systemFamily }
    var body: some View {
        let s = entry.snapshot, b = s?.main
        Group {
            switch family {
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    if let b {
                        if b.state == "working" { Circle().trim(from: 0, to: 0.7).stroke(style: StrokeStyle(lineWidth: 3, lineCap: .round)).rotationEffect(.degrees(-90)).padding(2) }
                        Mascot(seed: b.seed, size: 30).widgetAccentable()
                    } else { Image(systemName: "face.smiling") }
                }
            case .accessoryRectangular:
                if let b {
                    HStack(spacing: 8) {
                        Mascot(seed: b.seed, size: 28).widgetAccentable()
                        VStack(alignment: .leading, spacing: 0) {
                            Text(b.name).font(.headline).lineLimit(1)
                            Text(W.word(b)).font(.system(size: 13)).lineLimit(1)
                            if let s, s.workingCount > (b.state == "working" ? 1 : 0) {
                                Text("+\(s.workingCount - (b.state == "working" ? 1 : 0)) trabalhando").font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                    }
                } else { Text(W.notReadyShort) }
            case .accessoryInline:
                if let s { Text(s.workingCount > 0 ? "\(s.workingCount) \(s.workingCount == 1 ? "Bot trabalhando" : "Bots trabalhando")" : "Bots livres") }
                else { Text("Bots") }
            default:
                if let b {
                    VStack(alignment: .leading, spacing: 0) {
                        Face(seed: b.seed, size: 56, state: b.state)
                        Spacer(minLength: 0)
                        Text(b.name).font(.system(size: 17, weight: .bold)).foregroundStyle(W.ink).lineLimit(1)
                        Text(W.word(b)).font(.system(size: 13, weight: .medium)).foregroundStyle(b.state == "waiting" ? W.waiting : W.muted).lineLimit(1)
                        if let since = b.since, b.state == "working" {
                            HStack(spacing: 5) {
                                Circle().fill(W.working).frame(width: 6, height: 6)
                                Text("há \(Text(since, style: .relative))").font(.system(size: 12)).foregroundStyle(W.subtle).lineLimit(1)
                            }
                            .padding(.top, 3)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                } else { NotReady() }
            }
        }
        .widgetURL(W.link(b?.conversationId))
        .containerBackground(for: .widget) { CardBackground(glow: b.map { BotHue.color(for: $0.seed) }) }
    }
}

// MARK: Esperando você (small, and the Lock Screen)



struct WaitingView: View {
    @Environment(\.widgetFamily) private var systemFamily
    let entry: SnapshotEntry
    /// The app's demo draws the Lock Screen sizes too (the environment's can't be set there).
    var shownAs: WidgetFamily? = nil
    private var family: WidgetFamily { shownAs ?? systemFamily }
    var body: some View {
        let s = entry.snapshot, n = s?.waiting ?? 0
        Group {
            if family == .accessoryCircular {
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: 0) {
                        Image(systemName: "hand.raised.fill").font(.system(size: 13, weight: .semibold))
                        Text("\(n)").font(.system(size: 20, weight: .bold))
                    }
                }
            } else if s == nil {
                NotReady()
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .top) {
                        Image(systemName: n > 0 ? "hand.raised.fill" : "checkmark.circle.fill")
                            .font(.system(size: 18, weight: .semibold)).foregroundStyle(n > 0 ? W.waiting : W.working)
                        Spacer()
                        HStack(spacing: -8) { ForEach(Array((s?.asks ?? []).prefix(3).enumerated()), id: \.offset) { _, a in Mascot(seed: a.seed, size: 26) } }
                    }
                    Spacer(minLength: 0)
                    Text("\(n)").font(.system(size: 50, weight: .bold)).tracking(-1.5).foregroundStyle(W.ink)
                    Text(n == 0 ? "nada esperando você" : "esperando você").font(.system(size: 13, weight: .medium)).foregroundStyle(W.muted)
                    if let a = s?.asks.first {
                        Text("\(a.botName): \(a.title)").font(.system(size: 12)).foregroundStyle(W.subtle).lineLimit(1).padding(.top, 2)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .widgetURL(W.link(s?.asks.first?.conversationId))
        .containerBackground(for: .widget) { CardBackground(glow: n > 0 ? W.waiting : nil) }
    }
}

// MARK: Seus Bots (medium)



struct CastView: View {
    let entry: SnapshotEntry
    var body: some View {
        let s = entry.snapshot
        Group {
            if let s, !s.bots.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("Seus Bots").font(.system(size: 15, weight: .bold)).foregroundStyle(W.ink)
                        Spacer()
                        if s.workingCount > 0 { Text("\(s.workingCount) trabalhando").font(.system(size: 12, weight: .medium)).foregroundStyle(W.working) }
                    }
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(s.bots) { b in
                            SwiftUI.Link(destination: W.link(b.conversationId) ?? URL(string: "bots-app://")!) {
                                VStack(spacing: 5) {
                                    Face(seed: b.seed, size: 48, state: b.state)
                                    Text(b.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(W.ink).lineLimit(1)
                                    Text(W.word(b)).font(.system(size: 11, weight: .medium)).foregroundStyle(b.state == "waiting" ? W.waiting : W.muted).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity)
                            }
                        }
                    }
                    Spacer(minLength: 0)
                }
            } else { NotReady() }
        }
        .containerBackground(for: .widget) { CardBackground(glow: nil) }
    }
}

// MARK: Aprovação (medium, with buttons)



struct ApprovalView: View {
    let entry: SnapshotEntry
    var body: some View {
        let s = entry.snapshot, a = s?.asks.first
        Group {
            if s == nil {
                NotReady()
            } else if let a {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .top, spacing: 12) {
                        Face(seed: a.seed, size: 42, state: "waiting")
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(a.botName) pede permissão").font(.system(size: 15, weight: .bold)).foregroundStyle(W.ink).lineLimit(1)
                            Text(a.detail.isEmpty ? a.title : "\(a.title) · \(a.detail)").font(.system(size: 12)).foregroundStyle(W.muted).lineLimit(a.command == nil ? 2 : 1)
                            if let command = a.command {
                                Text(command).font(.system(size: 11, design: .monospaced)).foregroundStyle(W.ink).lineLimit(2).truncationMode(.tail)
                            }
                        }
                        Spacer(minLength: 0)
                        if (s?.asks.count ?? 0) > 1 { Text("+\((s?.asks.count ?? 1) - 1)").font(.system(size: 12, weight: .semibold)).foregroundStyle(W.waiting) }
                    }
                    Spacer(minLength: 8)
                    HStack(spacing: 8) {
                        Button(intent: DecideIntent(approvalId: a.id, approve: false)) {
                            Text("Negar").font(.system(size: 14, weight: .semibold)).frame(maxWidth: .infinity, minHeight: 36)
                        }
                        .buttonStyle(.plain).foregroundStyle(W.ink)
                        .background(Capsule().fill(.white.opacity(0.1)))
                        if a.oneTap == true {
                            Button(intent: DecideIntent(approvalId: a.id, approve: true)) {
                                Text("Permitir").font(.system(size: 14, weight: .semibold)).frame(maxWidth: .infinity, minHeight: 36)
                            }
                            .buttonStyle(.plain).foregroundStyle(.black)
                            .background(Capsule().fill(W.ink))
                        } else {
                            // A command (or something that deletes, pays…): allowed in the app, seen whole.
                            SwiftUI.Link(destination: W.link(a.conversationId) ?? URL(string: "bots-app://")!) {
                                Text("Ver e decidir").font(.system(size: 14, weight: .semibold)).frame(maxWidth: .infinity, minHeight: 36)
                            }
                            .foregroundStyle(.black)
                            .background(Capsule().fill(W.ink))
                        }
                    }
                }
            } else {
                HStack(spacing: 14) {
                    Mascot(seed: s?.main?.seed ?? "m:0:3", size: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Nada para aprovar").font(.system(size: 15, weight: .bold)).foregroundStyle(W.ink)
                        Text("Quando um Bot pedir permissão, ela aparece aqui.").font(.system(size: 12)).foregroundStyle(W.muted)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
        }
        .widgetURL(W.link(a?.conversationId))
        .containerBackground(for: .widget) { CardBackground(glow: a.map { BotHue.color(for: $0.seed) }) }
    }
}

// MARK: Pergunta (medium, large)

/// The newest question with buttons: a tap on an option opens the app, which answers it as you
/// (the answer is sealed with the account's key, which only the app holds) and shows the chat.
struct QuestionView: View {
    let entry: SnapshotEntry
    @Environment(\.widgetFamily) private var family
    var body: some View {
        let s = entry.snapshot, q = s?.picks?.first
        Group {
            if s == nil {
                NotReady()
            } else if let q {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top, spacing: 10) {
                        Face(seed: q.seed, size: 34, state: "waiting")
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(q.botName) pergunta").font(.system(size: 13, weight: .bold)).foregroundStyle(W.waiting).lineLimit(1)
                            Text(q.prompt).font(.system(size: 14, weight: .semibold)).foregroundStyle(W.ink).lineLimit(family == .systemLarge ? 4 : 2)
                        }
                        Spacer(minLength: 0)
                        if (s?.picks?.count ?? 0) > 1 { Text("+\((s?.picks?.count ?? 1) - 1)").font(.system(size: 12, weight: .semibold)).foregroundStyle(W.waiting) }
                    }
                    Spacer(minLength: 0)
                    let shown = Array(q.options.prefix(family == .systemLarge ? 4 : 2))
                    if q.multiple == true {
                        SwiftUI.Link(destination: W.link(q.conversationId) ?? URL(string: "bots-app://")!) {
                            Text("Escolher no app").font(.system(size: 14, weight: .semibold)).frame(maxWidth: .infinity, minHeight: 36)
                        }
                        .foregroundStyle(.black).background(Capsule().fill(W.ink))
                    } else {
                        ForEach(shown, id: \.self) { option in
                            SwiftUI.Link(destination: W.answer(q.id, option)) {
                                Text(option).font(.system(size: 14, weight: .semibold)).lineLimit(1).frame(maxWidth: .infinity, minHeight: 34)
                            }
                            .foregroundStyle(W.ink).background(Capsule().fill(.white.opacity(0.1)))
                        }
                    }
                }
            } else {
                HStack(spacing: 14) {
                    Mascot(seed: s?.main?.seed ?? "m:0:3", size: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Nenhuma pergunta").font(.system(size: 15, weight: .bold)).foregroundStyle(W.ink)
                        Text("Quando um Bot perguntar algo com opções, você responde aqui.").font(.system(size: 12)).foregroundStyle(W.muted)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
        }
        .widgetURL(W.link(q?.conversationId))
        .containerBackground(for: .widget) { CardBackground(glow: q.map { BotHue.color(for: $0.seed) }) }
    }
}

// MARK: Equipe (large)



struct TeamView: View {
    let entry: SnapshotEntry
    var body: some View {
        let t = entry.snapshot?.teams.first
        Group {
            if let t {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 10) {
                        HStack(spacing: -10) { ForEach(Array(t.seeds.enumerated()), id: \.offset) { _, s in Mascot(seed: s, size: 30) } }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(t.title).font(.system(size: 15, weight: .bold)).foregroundStyle(W.ink).lineLimit(1)
                            Text(t.working.isEmpty ? "Todos livres" : names(t.working) + (t.working.count == 1 ? " está trabalhando" : " estão trabalhando"))
                                .font(.system(size: 12, weight: .medium)).foregroundStyle(t.working.isEmpty ? W.muted : W.working).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    Text("QUADRO").font(.system(size: 11, weight: .semibold)).tracking(0.6).foregroundStyle(W.subtle).padding(.top, 16).padding(.bottom, 6)
                    if t.tasks.isEmpty {
                        Text("Nenhuma tarefa aberta.").font(.system(size: 14)).foregroundStyle(W.muted).padding(.vertical, 8)
                    }
                    ForEach(Array(t.tasks.enumerated()), id: \.element.id) { i, task in
                        HStack(spacing: 10) {
                            Image(systemName: task.status == "doing" ? "circle.lefthalf.filled" : "circle")
                                .font(.system(size: 14)).foregroundStyle(task.status == "doing" ? Color(red: 0.36, green: 0.55, blue: 1) : W.subtle)
                            Text(task.title).font(.system(size: 14, weight: .medium)).foregroundStyle(W.ink).lineLimit(1)
                            Spacer(minLength: 6)
                            if let seed = task.seed { Mascot(seed: seed, size: 22) }
                        }
                        .padding(.vertical, 8)
                        if i < t.tasks.count - 1 { Rectangle().fill(.white.opacity(0.06)).frame(height: 1) }
                    }
                    if t.doneToday > 0 {
                        HStack(spacing: 6) {
                            Image(systemName: "checkmark.circle.fill").font(.system(size: 13)).foregroundStyle(W.working)
                            Text("\(t.doneToday) \(t.doneToday == 1 ? "feita" : "feitas") hoje").font(.system(size: 12, weight: .medium)).foregroundStyle(W.muted)
                        }
                        .padding(.top, 6)
                    }
                    Spacer(minLength: 8)
                    if let text = t.lastText, let name = t.lastName {
                        HStack(alignment: .bottom, spacing: 8) {
                            Mascot(seed: t.lastSeed ?? "m:0:3", size: 24)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(name).font(.system(size: 11, weight: .semibold)).foregroundStyle(BotHue.color(for: t.lastSeed ?? ""))
                                Text(text).font(.system(size: 13)).foregroundStyle(W.ink).lineLimit(2)
                            }
                            .padding(.horizontal, 11).padding(.vertical, 8)
                            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(.white.opacity(0.07)))
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else {
                NotReady(text: entry.snapshot == nil ? W.notReady : "Crie uma equipe no Bots e o quadro dela aparece aqui.")
            }
        }
        .widgetURL(W.link(t?.conversationId))
        .containerBackground(for: .widget) { CardBackground(glow: nil) }
    }

    private func names(_ all: [String]) -> String {
        if all.count > 3 { return all.prefix(2).joined(separator: ", ") + " e mais \(all.count - 2)" }
        if all.count < 2 { return all.first ?? "" }
        return all.dropLast().joined(separator: ", ") + " e " + all.last!
    }
}

// MARK: Uso dos planos (Alex, 14/11: "se tivesse no widget também seria bom"; "ficou muito simples", with an example)

/// How much of each brain's plan is used. Small: one brain big (its fullest window, the bar and when it starts over), or
/// every brain as a line with its logo and percent. Medium: a ring per brain with the percent inside, logo and name under
/// it. Large: each brain with a bar per window and when it starts over. Amber from 80%, red from 95% (where the Bots'
/// routines wait). The circle on the Lock Screen is the fullest window.
struct PlansView: View {
    @Environment(\.widgetFamily) private var systemFamily
    let entry: SnapshotEntry
    var shownAs: WidgetFamily? = nil
    private var family: WidgetFamily { shownAs ?? systemFamily }

    static func tint(_ used: Double?) -> Color {
        let u = used ?? 0
        return u >= 95 ? Color(red: 1, green: 0.36, blue: 0.36) : u >= 80 ? W.waiting : Color(red: 0.36, green: 0.58, blue: 1)
    }
    /// "em 1h 10min", "em 4 dias 7h", "em 25min".
    static func left(_ d: Date?, from now: Date) -> String? {
        guard let d, d > now else { return nil }
        let m = Int(d.timeIntervalSince(now) / 60), days = m / 1440, h = (m % 1440) / 60, min = m % 60
        if days > 0 { return "em \(days) \(days == 1 ? "dia" : "dias")" + (h > 0 ? " \(h)h" : "") }
        if h > 0 { return "em \(h)h" + (min > 0 ? " \(min)min" : "") }
        return "em \(max(1, min))min"
    }
    static func percent(_ u: Double?) -> String { u.map { "\(Int($0.rounded()))%" } ?? "–" }
    static func fullest(_ p: WidgetSnapshot.Plan) -> WidgetSnapshot.Window? { p.windows.max { ($0.used ?? 0) < ($1.used ?? 0) } }
    /// "Sessão" for the 5 hours (as the example and Claude call it), "Semanal", "Semanal (Opus)".
    static func label(_ w: WidgetSnapshot.Window) -> String {
        let base = w.kind == "5h" ? "5 horas" : w.kind == "week" ? "Semanal" : w.kind == "week_opus" ? "Semanal (Opus)"
            : w.kind == "day" ? "Diário" : w.kind == "month" ? "Mensal" : "Período"
        return w.label.map { "\($0) · \(base)" } ?? base
    }
    /// The Lock Screen circle's word: "5h", "sem", "dia", "mês".
    static func short(_ w: WidgetSnapshot.Window?) -> String {
        switch w?.kind { case "5h": return "5h"; case "day": return "dia"; case "month": return "mês"; case "period": return "per"; default: return "sem" }
    }

    var body: some View {
        // The fullest plan first: the one about to run out is what you look for.
        let plans = (entry.snapshot?.plans ?? []).sorted { (Self.fullest($0)?.used ?? 0) > (Self.fullest($1)?.used ?? 0) }
        let fullest = plans.first.flatMap(Self.fullest)
        Group {
            if family == .accessoryCircular {
                Gauge(value: min(1, (fullest?.used ?? 0) / 100)) {
                    Text(Self.short(fullest))
                } currentValueLabel: {
                    Text(fullest?.used.map { "\(Int($0.rounded()))" } ?? "–")
                }
                .gaugeStyle(.accessoryCircular)
            } else if family == .accessoryRectangular {
                VStack(alignment: .leading, spacing: 2) {
                    if plans.isEmpty {
                        Text("Uso dos planos").font(.system(size: 13, weight: .semibold))
                        Text(entry.snapshot == nil ? W.notReadyShort : "Ainda sem leitura").font(.system(size: 12))
                    } else {
                        ForEach(plans.prefix(3)) { p in
                            HStack(spacing: 4) {
                                Text(p.name).font(.system(size: 12, weight: .medium)).lineLimit(1)
                                Spacer(minLength: 2)
                                Text(Self.percent(Self.fullest(p)?.used)).font(.system(size: 12, weight: .semibold)).monospacedDigit()
                            }
                        }
                    }
                }
            } else if entry.snapshot == nil {
                NotReady()
            } else if plans.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Image(systemName: "gauge.with.dots.needle.33percent").font(.system(size: 18, weight: .semibold)).foregroundStyle(W.muted)
                    Spacer(minLength: 0)
                    Text("Uso dos planos").font(.system(size: 15, weight: .semibold)).foregroundStyle(W.ink)
                    Text("Aparece depois que um Bot usar o Claude ou o Codex.").font(.system(size: 12)).foregroundStyle(W.muted)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else if family == .systemSmall {
                if plans.count == 1 { single(plans[0]) } else { list(plans) }
            } else if family == .systemLarge {
                large(plans)
            } else {
                grid(plans)
            }
        }
        .containerBackground(for: .widget) { CardBackground(glow: (fullest?.used ?? 0) >= 80 ? Self.tint(fullest?.used) : nil) }
    }

    /// One brain: its fullest window big, the bar, when it starts over.
    private func single(_ p: WidgetSnapshot.Plan) -> some View {
        let w = Self.fullest(p)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                PlanLogo(plan: p, size: 18)
                Text(p.name).font(.system(size: 14, weight: .semibold)).foregroundStyle(W.ink).lineLimit(1)
                Spacer(minLength: 4)
                if let w { Text(Self.label(w)).font(.system(size: 12)).foregroundStyle(W.muted).lineLimit(1) }
            }
            Spacer(minLength: 4)
            HStack(alignment: .firstTextBaseline, spacing: 1) {
                Text(w?.used.map { "\(Int($0.rounded()))" } ?? "–").font(.system(size: 44, weight: .bold, design: .rounded)).monospacedDigit()
                Text("%").font(.system(size: 18, weight: .semibold, design: .rounded))
            }
            .foregroundStyle((w?.used ?? 0) >= 80 ? Self.tint(w?.used) : W.ink)
            Text("usado").font(.system(size: 13)).foregroundStyle(W.muted)
            Spacer(minLength: 6)
            PlanBar(used: w?.used, height: 6)
            if let left = Self.left(w?.resetsAt, from: entry.date) {
                Label("Zera \(left)", systemImage: "arrow.clockwise").font(.system(size: 11, weight: .medium)).foregroundStyle(W.muted).lineLimit(1)
                    .padding(.top, 6)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// Every brain as a line: logo, name, the fullest window's percent.
    private func list(_ plans: [WidgetSnapshot.Plan]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(plans.prefix(6)) { p in
                let w = Self.fullest(p)
                HStack(spacing: 7) {
                    PlanLogo(plan: p, size: 16)
                    Text(p.name).font(.system(size: 13, weight: .medium)).foregroundStyle(W.ink).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(Self.percent(w?.used)).font(.system(size: 14, weight: .bold, design: .rounded)).monospacedDigit()
                        .foregroundStyle((w?.used ?? 0) >= 80 ? Self.tint(w?.used) : W.ink)
                }
                .frame(maxHeight: 24)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// A ring per brain (up to six, three a row): the fullest window's percent inside, logo and name under it.
    private func grid(_ plans: [WidgetSnapshot.Plan]) -> some View {
        let shown = Array(plans.prefix(6)), big = shown.count <= 3
        let rows = stride(from: 0, to: shown.count, by: 3).map { Array(shown[$0..<min($0 + 3, shown.count)]) }
        return VStack(spacing: big ? 0 : 8) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(spacing: 0) {
                    ForEach(row) { p in
                        let w = Self.fullest(p)
                        VStack(spacing: big ? 6 : 4) {
                            PlanRing(used: w?.used, size: big ? 64 : 44, line: big ? 6 : 4.5)
                            HStack(spacing: 4) {
                                PlanLogo(plan: p, size: big ? 15 : 13)
                                Text(p.name).font(.system(size: big ? 13 : 12, weight: .semibold)).foregroundStyle(W.ink).lineLimit(1).minimumScaleFactor(0.75)
                            }
                            if big, let left = Self.left(w?.resetsAt, from: entry.date) {
                                Text("zera \(left)").font(.system(size: 10)).foregroundStyle(W.subtle).lineLimit(1)
                            }
                        }
                        .frame(maxWidth: .infinity)
                    }
                    ForEach(0..<(3 - row.count), id: \.self) { _ in Color.clear.frame(maxWidth: .infinity, maxHeight: 1) }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// Each brain with a bar per window: its name and when it starts over on the left, the percent on the right.
    private func large(_ plans: [WidgetSnapshot.Plan]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(plans.prefix(3).enumerated()), id: \.element.id) { n, p in
                if n > 0 { Rectangle().fill(Color.white.opacity(0.08)).frame(height: 0.5) }
                VStack(alignment: .leading, spacing: 7) {
                    HStack(spacing: 7) {
                        PlanLogo(plan: p, size: 20)
                        Text(p.name).font(.system(size: 16, weight: .semibold)).foregroundStyle(W.ink).lineLimit(1)
                    }
                    ForEach(p.windows.prefix(3), id: \.id) { w in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 4) {
                                Text(Self.label(w)).font(.system(size: 12, weight: .medium)).foregroundStyle(W.ink.opacity(0.85)).lineLimit(1)
                                if let left = Self.left(w.resetsAt, from: entry.date) {
                                    Text("· zera \(left)").font(.system(size: 11)).foregroundStyle(W.subtle).lineLimit(1)
                                }
                                Spacer(minLength: 4)
                                Text("\(Self.percent(w.used)) usado").font(.system(size: 12, weight: .bold, design: .rounded)).monospacedDigit()
                                    .foregroundStyle((w.used ?? 0) >= 80 ? Self.tint(w.used) : W.ink)
                            }
                            PlanBar(used: w.used, height: 5)
                        }
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// A brain's logo, from the PNG the app shared; its initial on a tile when there's none.
struct PlanLogo: View {
    let plan: WidgetSnapshot.Plan
    var size: CGFloat
    var body: some View {
        Group {
            if let url = plan.logoURL, let ui = UIImage(contentsOfFile: url.path) {
                Image(uiImage: ui).resizable().interpolation(.high).aspectRatio(contentMode: .fit)
            } else {
                Text(String(plan.name.prefix(1))).font(.system(size: size * 0.55, weight: .bold)).foregroundStyle(W.ink)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.white.opacity(0.14))
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous))
    }
}

/// How much is used, as a track with the used part lit.
struct PlanBar: View {
    let used: Double?
    var height: CGFloat
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.12))
                Capsule().fill(PlansView.tint(used)).frame(width: max((used ?? 0) > 0 ? height : 0, g.size.width * min(1, (used ?? 0) / 100)))
            }
        }
        .frame(height: height)
    }
}

/// A ring from 12 o'clock with the percent inside.
struct PlanRing: View {
    let used: Double?
    var size: CGFloat
    var line: CGFloat
    var body: some View {
        ZStack {
            Circle().inset(by: line / 2).stroke(Color.white.opacity(0.12), lineWidth: line)
            Circle().inset(by: line / 2).trim(from: 0, to: min(1, max(0, (used ?? 0) / 100)))
                .stroke(PlansView.tint(used), style: StrokeStyle(lineWidth: line, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Text(used.map { "\(Int($0.rounded()))" } ?? "–").font(.system(size: size * 0.3, weight: .bold, design: .rounded)).monospacedDigit()
                .foregroundStyle((used ?? 0) >= 80 ? PlansView.tint(used) : W.ink)
        }
        .frame(width: size, height: size)
    }
}
