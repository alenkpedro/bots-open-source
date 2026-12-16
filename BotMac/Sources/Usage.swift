// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// What each Bot spent: tokens and the estimated cost that botd writes on every run (usage.ts),
/// summed for today and the last 7 days. In the Bot's panel and in Ajustes › Uso (Mac and iPhone).
struct UsageRow: Decodable, Sendable {
    let botId: String
    let createdAt: Date
    let inputTokens: Int
    let outputTokens: Int
    let costMicrousd: Int
}

struct UsageTotals: Equatable {
    var input = 0, output = 0, costMicro = 0, runs = 0
    var tokens: Int { input + output }
    var isEmpty: Bool { tokens == 0 && costMicro == 0 }

    /// "1,2 mi tokens · US$ 0,42"
    var label: String {
        if isEmpty { return runs == 0 ? "Nada" : "Sem medição" }
        return "\(Self.tokens(tokens)) tokens · \(Self.money(costMicro))"
    }
    static func tokens(_ n: Int) -> String {
        if n >= 1_000_000 { return String(format: "%.1f mi", Double(n) / 1e6).replacingOccurrences(of: ".", with: ",") }
        if n >= 1_000 { return "\(n / 1_000) mil" }
        return "\(n)"
    }
    static func money(_ micro: Int) -> String {
        let usd = Double(micro) / 1e6
        return "US$ " + String(format: usd < 10 ? "%.2f" : "%.0f", usd).replacingOccurrences(of: ".", with: ",")
    }
}

extension AppModel {
    /// Fetches the last 7 days of usage (when it's older than a minute).
    func loadUsage(force: Bool = false) {
        if !force, let at = usageLoadedAt, Date().timeIntervalSince(at) < 60 { return }
        usageLoadedAt = .now
        if usageRows.isEmpty { usageLoading = true }
        Task { @MainActor in
            defer { usageLoading = false }
            do {
                usageRows = try await store.usage(since: Calendar.current.date(byAdding: .day, value: -7, to: Calendar.current.startOfDay(for: .now))!)
                usageFailure = nil
            } catch {
                usageLoadedAt = nil
                if usageRows.isEmpty { usageFailure = AppModel.plainError(error) }
            }
        }
    }

    /// One Bot's (or every Bot's, with nil) usage since a moment.
    func usage(of botId: String?, since: Date) -> UsageTotals {
        var t = UsageTotals()
        for r in usageRows where r.createdAt >= since && (botId == nil || r.botId == botId) {
            t.input += r.inputTokens; t.output += r.outputTokens; t.costMicro += r.costMicrousd; t.runs += 1
        }
        return t
    }

    static var usageToday: Date { Calendar.current.startOfDay(for: .now) }
    static var usageWeek: Date { Calendar.current.date(byAdding: .day, value: -6, to: usageToday)! }

    /// Bots by what they spent this week, most first.
    var usageByBot: [(botId: String, today: UsageTotals, week: UsageTotals)] {
        Set(usageRows.map(\.botId)).map { id in (id, usage(of: id, since: Self.usageToday), usage(of: id, since: Self.usageWeek)) }
            .sorted { ($0.2.costMicro, $0.2.tokens) > ($1.2.costMicro, $1.2.tokens) }
    }
}

/// The note under every usage list: what the numbers mean.
let usageNote = "Custo estimado pelo preço da API de cada modelo. Numa assinatura (Claude, ChatGPT) você não paga isso à parte, mas mostra quem consome mais da sua cota. Contado a partir da versão 0.9.6 do agente."
