// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// The steps of a long piece of work, in the chat: each one ticked as the Bot does it, the current one
/// turning, a bar for how far it is. When the work ends it folds into one line ("5 etapas · 12 min")
/// that opens on a click. Alex, 22/10: "uma lista de processos assim" (the design he approved).
public struct PlanCard: View {
    public struct Step: Hashable {
        public enum Status: String { case pending, inProgress = "in_progress", completed }
        public let text: String
        public let status: Status
        public init(text: String, status: Status) { self.text = text; self.status = status }
    }
    public struct Plan: Hashable {
        public let steps: [Step]
        public let startedAt: Date
        public let finishedAt: Date?
        /// "done" (every step), "stopped" (ended half-way), nil while it works.
        public let outcome: String?
        public init(steps: [Step], startedAt: Date, finishedAt: Date?, outcome: String?) {
            self.steps = steps; self.startedAt = startedAt; self.finishedAt = finishedAt; self.outcome = outcome
        }
        var done: Int { steps.filter { $0.status == .completed }.count }
    }

    let plan: Plan
    @State private var open = false
    public init(plan: Plan) { self.plan = plan }

    public var body: some View {
        Group {
            if plan.finishedAt == nil || open { card } else { folded }
        }
        .animation(.easeOut(duration: Motion.fast), value: open)
        .animation(.easeOut(duration: Motion.fast), value: plan)
    }

    // MARK: working (or opened)

    private var card: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.sm) {
                Text("Etapas").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Spacer(minLength: Space.sm)
                TimelineView(.periodic(from: .timelineAnchor, by: 30)) { ctx in
                    Text("\(plan.done) de \(plan.steps.count) · \(Self.minutes(from: plan.startedAt, to: plan.finishedAt ?? ctx.date))")
                        .textStyle(.small).monospacedDigit().foregroundStyle(Color.textMuted)
                }
                if plan.finishedAt != nil {
                    Button { open = false } label: {
                        Image(systemName: "chevron.up").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted)
                            .frame(width: 24, height: 24).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).accessibilityLabel("Recolher as etapas")
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Array(plan.steps.enumerated()), id: \.offset) { _, step in row(step) }
            }
            if plan.finishedAt == nil {
                GeometryReader { g in
                    Capsule().fill(Color.surface2)
                        .overlay(alignment: .leading) {
                            Capsule().fill(Color.link)
                                .frame(width: g.size.width * CGFloat(plan.done) / CGFloat(max(plan.steps.count, 1)))
                        }
                }
                .frame(height: 3).padding(.top, Space.xxs)
                .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .frame(maxWidth: 440, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Etapas: \(plan.done) de \(plan.steps.count) feitas")
    }

    private func row(_ step: Step) -> some View {
        HStack(spacing: Space.sm) {
            mark(step.status).frame(width: 16, height: 16)
            Text(step.text).textStyle(.body)
                .foregroundStyle(step.status == .inProgress ? Color.text : Color.textMuted)
                .strikethrough(step.status == .completed, color: Color.border)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if step.status == .inProgress && plan.finishedAt == nil {
                Text("agora").textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
        }
        .padding(.vertical, 3)
    }

    @ViewBuilder private func mark(_ s: Step.Status) -> some View {
        switch s {
        case .completed:
            Image(systemName: "checkmark").font(.system(size: 8, weight: .heavy)).foregroundStyle(Color.onSuccess)
                .frame(width: 16, height: 16).background(Circle().fill(Color.success))
        case .inProgress where plan.finishedAt == nil:
            Spinner()
        default:
            Circle().strokeBorder(Color.textSubtle, style: StrokeStyle(lineWidth: 1.5, dash: [2.5, 2.5]))
        }
    }

    // MARK: finished, folded

    private var folded: some View {
        Button { open = true } label: {
            HStack(spacing: Space.sm) {
                if plan.outcome == "done" {
                    Image(systemName: "checkmark").font(.system(size: 8, weight: .heavy)).foregroundStyle(Color.onSuccess)
                        .frame(width: 16, height: 16).background(Circle().fill(Color.success))
                } else {
                    Image(systemName: "pause.fill").font(.system(size: 7, weight: .bold)).foregroundStyle(Color.textMuted)
                        .frame(width: 16, height: 16).background(Circle().fill(Color.surface2))
                }
                Text(plan.outcome == "done" ? "\(plan.steps.count) etapas" : "Parou em \(plan.done) de \(plan.steps.count) etapas")
                    .textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                Text(Self.minutes(from: plan.startedAt, to: plan.finishedAt ?? .now)).textStyle(.small).monospacedDigit().foregroundStyle(Color.textMuted)
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textMuted)
            }
            .padding(.horizontal, Space.md).scaledHeight(32, like: .small)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(plan.outcome == "done" ? "\(plan.steps.count) etapas feitas. Mostrar" : "Parou em \(plan.done) de \(plan.steps.count) etapas. Mostrar")
    }

    /// "agora", "3 min", "1 h 05".
    static func minutes(from a: Date, to b: Date) -> String {
        let m = max(0, Int(b.timeIntervalSince(a) / 60))
        if m < 1 { return "agora" }
        return m < 60 ? "\(m) min" : String(format: "%d h %02d", m / 60, m % 60)
    }
}

/// The current step's mark: a ring with a turning arc, the turning played by the system (LayerAnimations.swift).
private struct Spinner: View {
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        ZStack {
            Circle().stroke(Color.surface2, lineWidth: 2)
            TurningArc(size: 14, color: .link, turning: !reduce)
        }
        .padding(1)
    }
}
