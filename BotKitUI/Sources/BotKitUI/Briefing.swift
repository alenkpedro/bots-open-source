// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A video edit's briefing (botd ask_briefing; Alex 30/10, from InVideo's agent): the 2 to 5 things the Bot needs before
/// editing, in one card. Each question has its options (one, or several), "Você decide", and "Outra" for your own words;
/// one without options is answered by writing. Enviar sends them all at once, what's left as "Você decide".
public struct BriefingCard: View {
    public struct Question: Hashable {
        let prompt: String
        let options: [String]
        let multiple: Bool
        public init(prompt: String, options: [String], multiple: Bool = false) { self.prompt = prompt; self.options = options; self.multiple = multiple }
    }
    static let leaveIt = "Você decide"

    let title: String
    let questions: [Question]
    let onAnswer: (String) -> Void
    let onDismiss: () -> Void
    @State private var picked: [Int: Set<String>] = [:]
    @State private var written: [Int: String] = [:]
    @State private var writing: Set<Int> = []
    @Environment(\.accentColors) private var accent

    public init(title: String, questions: [Question], onAnswer: @escaping (String) -> Void = { _ in }, onDismiss: @escaping () -> Void = {}) {
        self.title = title; self.questions = questions; self.onAnswer = onAnswer; self.onDismiss = onDismiss
    }

    private func answer(_ i: Int) -> String? {
        let own = written[i]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let chosen = questions[i].options.filter { picked[i]?.contains($0) == true } + (picked[i]?.contains(Self.leaveIt) == true ? [Self.leaveIt] : [])
        let all = chosen + (own.isEmpty ? [] : [own])
        return all.isEmpty ? nil : all.joined(separator: "; ")
    }
    private var answered: Int { questions.indices.filter { answer($0) != nil }.count }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                Text(title).textStyle(.callout).fontWeight(.semibold).foregroundStyle(Color.text)
                Spacer(minLength: Space.xs)
                IconButton("xmark", label: "Fechar perguntas", action: onDismiss).scaleEffect(0.8)
            }
            ForEach(Array(questions.enumerated()), id: \.offset) { i, q in question(i, q) }
            HStack(spacing: Space.sm) {
                Text("\(answered) de \(questions.count) respondidas").textStyle(.small).foregroundStyle(Color.textMuted)
                Spacer()
                Button("Enviar respostas") {
                    onAnswer(questions.indices.map { "\($0 + 1). \(questions[$0].prompt) → \(answer($0) ?? Self.leaveIt)" }.joined(separator: "\n"))
                }
                .buttonStyle(BotButtonStyle(.primary, size: .sm))
                .keyboardShortcut(.return, modifiers: .command)
            }
            if answered < questions.count {
                Text("O que ficar sem resposta vai como \"Você decide\".").textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private func question(_ i: Int, _ q: Question) -> some View {
        VStack(alignment: .leading, spacing: Space.xs + 2) {
            Text(q.prompt).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
            if q.multiple { Text("Escolha quantas quiser").textStyle(.small).foregroundStyle(Color.textMuted) }
            if q.options.isEmpty {
                field(i, prompt: "Sua resposta…")
            } else {
                ChipFlow(spacing: Space.xs) {
                    ForEach(q.options + [Self.leaveIt], id: \.self) { o in chip(i, q, o) }
                    Button { withAnimation(.easeOut(duration: Motion.fast)) { if writing.contains(i) { writing.remove(i); written[i] = nil } else { writing.insert(i) } } } label: {
                        Label("Outra", systemImage: writing.contains(i) ? "xmark" : "plus").textStyle(.small).fontWeight(.medium)
                            .foregroundStyle(Color.textMuted).padding(.horizontal, Space.sm + 2).scaledHeight(32, like: .small)
                            .background(Capsule().stroke(Color.textSubtle.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3, 3])))
                    }
                    .buttonStyle(.plain)
                }
                if writing.contains(i) { field(i, prompt: "Com as suas palavras…") }
            }
        }
    }

    private func chip(_ i: Int, _ q: Question, _ o: String) -> some View {
        let on = picked[i]?.contains(o) == true
        return Button {
            withAnimation(.easeOut(duration: Motion.fast)) {
                var set = picked[i] ?? []
                if on { set.remove(o) }
                else if q.multiple && o != Self.leaveIt { set.remove(Self.leaveIt); set.insert(o) }
                else { set = [o] }
                picked[i] = set
            }
        } label: {
            Text(o).textStyle(.small).fontWeight(on ? .semibold : .medium).foregroundStyle(on ? Color.text : Color.textMuted)
                .lineLimit(2).multilineTextAlignment(.leading)
                .padding(.horizontal, Space.sm + 2).padding(.vertical, 6).frame(minHeight: 32)
                .background(Capsule().fill(on ? accent.ink.opacity(0.14) : Color.bg))
                .overlay(Capsule().stroke(on ? accent.ink : Color.border, lineWidth: on ? 1.5 : 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func field(_ i: Int, prompt: String) -> some View {
        TextField(text: Binding(get: { written[i] ?? "" }, set: { written[i] = $0 }), prompt: Text(prompt).foregroundStyle(Color.textSubtle), axis: .vertical) { EmptyView() }
            .textFieldStyle(.plain).textStyle(.body).lineLimit(1...4)
            .padding(.horizontal, Space.sm + 2).padding(.vertical, Space.xs + 2)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.bg))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
    }
}

/// Chips in rows, wrapping like words.
struct ChipFlow: SwiftUI.Layout {
    var spacing: CGFloat
    func sizeThatFits(proposal: ProposedViewSize, subviews: LayoutSubviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0 && x + size.width > width { x = 0; y += row + spacing; row = 0 }
            x += size.width + spacing; row = max(row, size.height); widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + row)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: LayoutSubviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
            if x > bounds.minX && x + size.width > bounds.maxX { x = bounds.minX; y += row + spacing; row = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing; row = max(row, size.height)
        }
    }
}
