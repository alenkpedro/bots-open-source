// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

/// A routine's schedule in plain words. The Bot writes cron; you read "Dias úteis às 9:00".
/// Covers the shapes people ask for; anything else shows the cron itself.
enum RoutineText {
    static let weekdays = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"]

    static func describe(_ cron: String) -> String {
        let f = cron.split(separator: " ").map(String.init)
        guard f.count == 5 else { return cron }
        let (min, hour, dom, month, dow) = (f[0], f[1], f[2], f[3], f[4])

        // Every N minutes / every N hours / every hour.
        if hour == "*", dom == "*", month == "*", dow == "*" {
            if min.hasPrefix("*/"), let n = Int(min.dropFirst(2)) { return "A cada \(n) min" }
            if let m = Int(min) { return m == 0 ? "Toda hora" : "Toda hora, aos \(m) min" }
        }
        if hour.hasPrefix("*/"), let n = Int(hour.dropFirst(2)), let m = Int(min), dom == "*", month == "*", dow == "*" {
            return n == 1 ? "Toda hora" : "A cada \(n) horas" + (m == 0 ? "" : ", aos \(m) min")
        }

        guard let at = times(hour, min) else { return cron }
        if month != "*" { return cron }
        if dom != "*" {
            guard dow == "*", let day = Int(dom) else { return cron }
            return "Todo dia \(day) do mês \(at)"
        }
        switch dow {
        case "*": return "Todo dia \(at)"
        case "1-5", "MON-FRI", "mon-fri": return "Dias úteis \(at)"
        case "0,6", "6,0", "SAT,SUN", "sat,sun": return "Fins de semana \(at)"
        default:
            guard let days = dayList(dow) else { return cron }
            if days.count == 1 { return "Toda \(days[0]) \(at)".replacingOccurrences(of: "Toda sábado", with: "Todo sábado").replacingOccurrences(of: "Toda domingo", with: "Todo domingo") }
            return capitalized(list(days.map { String($0.prefix(3)) })) + " \(at)"
        }
    }

    /// "às 9:00" or "às 9:00 e 18:00".
    private static func times(_ hour: String, _ min: String) -> String? {
        guard let m = Int(min) else { return nil }
        let hours = hour.split(separator: ",").compactMap { Int($0) }
        guard !hours.isEmpty, hours.count == hour.split(separator: ",").count, hours.allSatisfy({ (0...23).contains($0) }) else { return nil }
        return "às " + list(hours.map { String(format: "%d:%02d", $0, m) })
    }

    private static func dayList(_ dow: String) -> [String]? {
        var out: [String] = []
        for part in dow.split(separator: ",") {
            let range = part.split(separator: "-").compactMap { Int($0) }
            if range.count == 2, range[0] <= range[1] { out += (range[0]...range[1]).map { weekdays[$0 % 7] } }
            else if let d = Int(part), (0...7).contains(d) { out.append(weekdays[d % 7]) }
            else { return nil }
        }
        return out.isEmpty ? nil : out
    }

    private static func list(_ items: [String]) -> String {
        items.count <= 1 ? (items.first ?? "") : items.dropLast().joined(separator: ", ") + " e " + items.last!
    }
    private static func capitalized(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }

    /// "hoje 9:00", "amanhã 9:00", "qua 15/10 9:00" in the routine's time zone.
    static func next(_ date: Date?, timezone: String, now: Date = .now) -> String {
        guard let date else { return "pausada" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: timezone) ?? .current
        let time = date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, timeZone: cal.timeZone).locale(Locale(identifier: "pt_BR")))
        if cal.isDate(date, inSameDayAs: now) { return "hoje \(time)" }
        if let tomorrow = cal.date(byAdding: .day, value: 1, to: now), cal.isDate(date, inSameDayAs: tomorrow) { return "amanhã \(time)" }
        let day = date.formatted(Date.FormatStyle(timeZone: cal.timeZone).weekday(.abbreviated).day(.twoDigits).month(.twoDigits).locale(Locale(identifier: "pt_BR")))
        return "\(day) \(time)"
    }
}
