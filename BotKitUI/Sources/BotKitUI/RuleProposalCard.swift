// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A Bot offering a change to your approval rules (botd rule-proposal.ts; Grok Bot 0.75.8, Alex 26/10): what
/// would change, in the words of Ajustes › Aprovações, and why. Nothing changes until Aceitar; then the card folds
/// into one line, like the key card.
public struct RuleProposalCard: View {
    public enum Status: String { case pending, accepted, declined }
    public enum Kind: String { case allow, ask, policy }

    let remove: Bool
    let kind: Kind
    let rule: String
    let replaces: String?
    let why: String
    let status: Status
    let answer: (Bool) async -> String?
    @State private var working = false
    @State private var failure: String?

    /// `answer` gets Aceitar (true) or Agora não (false) and says nil when it worked, or what went wrong.
    public init(remove: Bool, kind: Kind, rule: String, replaces: String?, why: String, status: Status, answer: @escaping (Bool) async -> String?) {
        self.remove = remove; self.kind = kind; self.rule = rule; self.replaces = replaces; self.why = why; self.status = status; self.answer = answer
    }

    private var kindLabel: String {
        switch kind {
        case .allow: "Permitir sem perguntar"
        case .ask: "Sempre perguntar"
        case .policy: "Suas regras em palavras"
        }
    }
    private var title: String { remove ? "Tirar uma regra" : replaces != nil ? "Trocar uma regra" : "Nova regra" }

    public var body: some View {
        Group {
            switch status {
            case .pending: card
            case .accepted: line(remove ? "Regra tirada" : "Regra salva", icon: "checkmark.seal.fill", color: .success)
            case .declined: line("Regra não mudou", icon: "xmark.circle", color: .textMuted)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: status)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                Image(systemName: "checklist").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.accent)
                    .frame(width: 26, height: 26).background(Circle().fill(Color.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    Text(kindLabel).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                }
            }
            if let replaces {
                ruleText(replaces, struck: true)
            }
            ruleText(rule, struck: remove)
            if !why.isEmpty {
                Text(why).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            }
            Label("Senha, dinheiro, compartilhar e apagar continuam pedindo.", systemImage: "lock.fill")
                .textStyle(.caption).foregroundStyle(Color.textSubtle)
            if let failure {
                Text(failure).textStyle(.caption).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: Space.xs) {
                Button("Agora não") { reply(false) }.buttonStyle(CardButtonStyle(.outline))
                Button { reply(true) } label: {
                    if working { ProgressView().controlSize(.small) } else { Text("Aceitar") }
                }
                .buttonStyle(CardButtonStyle(.primary))
            }
            .disabled(working)
        }
        .padding(Space.md)
        .frame(maxWidth: 440, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
    }

    /// A command rule in mono, a sentence in plain text; struck through when it goes away.
    private func ruleText(_ text: String, struck: Bool) -> some View {
        Text(text)
            .font(kind == .policy ? .system(size: 13) : .system(size: 12.5, design: .monospaced))
            .strikethrough(struck, color: Color.textSubtle)
            .foregroundStyle(struck ? Color.textMuted : Color.text)
            .padding(.horizontal, Space.sm).padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
            .fixedSize(horizontal: false, vertical: true)
    }

    private func reply(_ yes: Bool) {
        guard !working else { return }
        Task {
            working = true; failure = nil
            failure = await answer(yes)
            working = false
        }
    }

    private func line(_ text: String, icon: String, color: Color) -> some View {
        HStack(spacing: Space.sm) {
            Image(systemName: icon).font(.system(size: 12, weight: .semibold)).foregroundStyle(color)
            Text(text).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
            Text(rule).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1).truncationMode(.middle)
        }
        .padding(.horizontal, Space.md).scaledHeight(32, like: .small)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}
