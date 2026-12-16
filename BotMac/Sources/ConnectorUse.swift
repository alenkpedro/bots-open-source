// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// The last 14 days of a connector, a tick each (Cue's MCP connection manager, Alex 29/10): taller the more its
/// Bots used it that day, faint when they didn't. Read from the steps on this device, so it's how it's been used here.
struct UseTicks: View {
    let uses: [Int]
    var body: some View {
        let top = max(1, uses.max() ?? 1), total = uses.reduce(0, +)
        HStack(alignment: .bottom, spacing: 2) {
            ForEach(Array(uses.enumerated()), id: \.offset) { _, n in
                RoundedRectangle(cornerRadius: 1, style: .continuous)
                    .fill(n == 0 ? Color.border : Color.success.opacity(0.85))
                    .frame(width: 3, height: n == 0 ? 3 : 4 + 12 * CGFloat(n) / CGFloat(top))
            }
        }
        .frame(height: 16, alignment: .bottom)
        .help(total == 0 ? "Sem uso nos últimos 14 dias" : total == 1 ? "1 uso nos últimos 14 dias" : "\(total) usos nos últimos 14 dias")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(total == 0 ? "Sem uso nos últimos 14 dias" : "\(total) usos nos últimos 14 dias")
    }
}

extension AppModel {
    /// Each connector's uses per day, the last `days` (oldest first), counted from its Bots' steps in this device's
    /// messages (botd names a connector's steps "<its name>: <action>", connectors.ts). One pass for the whole list.
    func connectorUses(_ list: [Connector], days: Int = 14) -> [String: [Int]] {
        let cal = Calendar.current, today = cal.startOfDay(for: Date())
        guard let since = cal.date(byAdding: .day, value: -(days - 1), to: today) else { return [:] }
        let slug = { (name: String) in
            name.folding(options: .diacriticInsensitive, locale: nil).lowercased()
                .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        }
        let prefixes: [(id: String, prefix: String)] = list.map { c in
            switch c.provider {
            case "google": (c.id, "google:")
            case "frameio": (c.id, "frame.io")
            default: (c.id, String(slug(c.displayName).prefix(24)).trimmingCharacters(in: .whitespaces) + ":")
            }
        }
        var out: [String: [Int]] = Dictionary(uniqueKeysWithValues: list.map { ($0.id, Array(repeating: 0, count: days)) })
        for m in messages.values where m.kind == "status" && m.createdAt >= since {
            guard case .array(let steps)? = m.payload["steps"] else { continue }
            let day = cal.dateComponents([.day], from: since, to: cal.startOfDay(for: m.createdAt)).day ?? 0
            guard day >= 0, day < days else { continue }
            for step in steps {
                guard let s = step.string?.lowercased() else { continue }
                for p in prefixes where s.hasPrefix(p.prefix) || (p.prefix == "frame.io" && s.contains("frame.io")) { out[p.id]?[day] += 1 }
            }
        }
        return out
    }
}
