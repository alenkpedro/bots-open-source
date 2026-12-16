// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A Bot's plan to organize many e-mails at once (botd gmail-organize.ts): what it found, a few examples,
/// what it will do. Testar com 50 first, then Aplicar no resto; Desfazer for 30 days. Never deletes
/// (Pessoa12's idea 3, Alex 22/10).
public struct GmailPlanCard: View {
    public struct Plan: Hashable {
        public let title: String
        public let why: String
        public let query: String
        public let total: Int
        public let capped: Bool
        public let sample: [(from: String, subject: String)]
        public let status: String
        public let done: Int
        public let error: String?
        public init(title: String, why: String, query: String, total: Int, capped: Bool, sample: [(from: String, subject: String)], status: String, done: Int, error: String?) {
            self.title = title; self.why = why; self.query = query; self.total = total; self.capped = capped; self.sample = sample
            self.status = status; self.done = done; self.error = error
        }
        public static func == (a: Plan, b: Plan) -> Bool { a.status == b.status && a.done == b.done && a.total == b.total && a.error == b.error && a.title == b.title }
        public func hash(into h: inout Hasher) { h.combine(status); h.combine(done); h.combine(total) }
    }

    let plan: Plan
    /// "test_requested", "apply_requested", "undo_requested" or "cancelled".
    let ask: (String) -> Void

    public init(plan: Plan, ask: @escaping (String) -> Void) { self.plan = plan; self.ask = ask }

    private var working: Bool { ["test_requested", "testing", "apply_requested", "applying", "undo_requested", "undoing"].contains(plan.status) }
    private var count: String { "\(plan.total)\(plan.capped ? "+" : "")" }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                Image(systemName: "tray.full.fill").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.link)
                    .frame(width: 26, height: 26).background(Circle().fill(Color.link.opacity(0.14)))
                VStack(alignment: .leading, spacing: 1) {
                    Text(plan.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(2)
                    Text(plan.why.isEmpty ? plan.query : plan.why).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                }
            }
            if plan.status == "proposed" || plan.status == "cancelled" {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(plan.sample.prefix(4).enumerated()), id: \.offset) { _, s in
                        HStack(spacing: Space.xs) {
                            Text(s.from).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1).frame(maxWidth: 120, alignment: .leading)
                            Text(s.subject).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                        }
                    }
                    if plan.total > plan.sample.prefix(4).count {
                        Text("e mais \(plan.total - plan.sample.prefix(4).count)\(plan.capped ? "+" : "")").textStyle(.caption).foregroundStyle(Color.textSubtle)
                    }
                }
                .padding(Space.sm).frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
            }
            if working || ["tested", "applied", "undone"].contains(plan.status) { progress }
            if let error = plan.error, plan.status == "failed" {
                Text(error).textStyle(.caption).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
            }
            buttons
        }
        .padding(Space.md)
        .frame(maxWidth: 440, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        .animation(.easeOut(duration: Motion.fast), value: plan)
    }

    private var progress: some View {
        let total = max(plan.status == "tested" || plan.status.hasPrefix("test") ? min(50, plan.total) : plan.total, 1)
        let line: String = switch plan.status {
        case "test_requested", "testing": "Testando em \(min(50, plan.total))…"
        case "apply_requested", "applying": "Aplicando… \(plan.done) de \(count)"
        case "undo_requested", "undoing": "Desfazendo… \(plan.done)"
        case "tested": "Feito em \(plan.done). Confira no Gmail antes de seguir."
        case "applied": "Feito em \(plan.done) e-mails. Dá para desfazer por 30 dias."
        case "undone": "Desfeito: \(plan.done) e-mails voltaram como estavam."
        default: ""
        }
        return VStack(alignment: .leading, spacing: 4) {
            if working {
                GeometryReader { g in
                    Capsule().fill(Color.surface2).overlay(alignment: .leading) {
                        Capsule().fill(Color.link).frame(width: g.size.width * min(1, CGFloat(plan.done) / CGFloat(total)))
                    }
                }
                .frame(height: 4)
            }
            Label(line, systemImage: plan.status == "undone" ? "arrow.uturn.backward" : working ? "hourglass" : "checkmark.circle.fill")
                .textStyle(.small).foregroundStyle(working ? Color.textMuted : plan.status == "undone" ? Color.textMuted : Color.success)
        }
    }

    @ViewBuilder private var buttons: some View {
        switch plan.status {
        case "proposed", "failed":
            HStack(spacing: Space.xs) {
                Button("Agora não") { ask("cancelled") }.buttonStyle(CardButtonStyle(.outline))
                Button("Testar com \(min(50, plan.total))") { ask("test_requested") }.buttonStyle(CardButtonStyle(.primary))
            }
        case "tested":
            HStack(spacing: Space.xs) {
                Button("Desfazer") { ask("undo_requested") }.buttonStyle(CardButtonStyle(.outline))
                Button(plan.total > plan.done ? "Aplicar no resto (\(max(0, plan.total - plan.done))\(plan.capped ? "+" : ""))" : "Pronto") {
                    if plan.total > plan.done { ask("apply_requested") }
                }
                .buttonStyle(CardButtonStyle(.primary)).disabled(plan.total <= plan.done)
            }
        case "applied":
            Button("Desfazer") { ask("undo_requested") }.buttonStyle(CardButtonStyle(.outline))
        case "cancelled":
            Text("Nada foi mudado.").textStyle(.caption).foregroundStyle(Color.textSubtle)
        default: EmptyView()
        }
    }
}
