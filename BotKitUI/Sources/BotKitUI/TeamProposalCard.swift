// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The team the main Bot proposes (botd team-setup.ts, `payload.team_proposal` on a question): the whole team on one
// card instead of a plain question. One row per Bot (its mascot in its colour, name, role, a line of what it does, its
// routines in words and its first task), who coordinates and what asks before acting. "Criar o time", "Ajustar" and
// "Agora não" answer the question exactly as the question card's options do. Once decided it folds to one line.

public struct TeamProposalCard: View {
    public enum Status: String, Sendable { case pending, created, declined, undone }

    public struct Member: Hashable, Sendable {
        public let name: String
        public let role: String
        public let job: String
        /// Each routine in words ("Dias úteis às 9:00 · Resumo da caixa").
        public let routines: [String]
        public let firstTask: String
        public let seed: String
        public init(name: String, role: String, job: String, routines: [String], firstTask: String, seed: String) {
            self.name = name; self.role = role; self.job = job; self.routines = routines; self.firstTask = firstTask; self.seed = seed
        }
    }

    /// botd's words for the buttons (team-setup.ts CREATE, ADJUST, LATER): the answer sent is the button's text.
    public static let create = "Criar o time", adjust = "Ajustar", later = "Agora não"

    let name: String
    let about: String
    let leader: String
    let members: [Member]
    let asksFirst: String
    let status: Status
    /// What you answered while it was still pending (Ajustar or your own words).
    var answered: String?
    /// The question is open: the buttons answer it. Nil once answered.
    var onAnswer: ((String) -> Void)?
    /// The project's server the team will live in (12/11), when the card brings one.
    var server: ServerEntry?
    /// The folded line opens the whole card again.
    @State private var unfolded = false

    public init(name: String, about: String = "", leader: String, members: [Member], asksFirst: String = "", status: Status,
                answered: String? = nil, unfolded: Bool = false, server: ServerEntry? = nil, onAnswer: ((String) -> Void)? = nil) {
        self.server = server
        self.name = name; self.about = about; self.leader = leader; self.members = members; self.asksFirst = asksFirst
        self.status = status; self.answered = answered; self.onAnswer = onAnswer
        _unfolded = State(initialValue: unfolded)
    }

    private var folded: Bool { status != .pending && !unfolded }

    public var body: some View {
        Group {
            if folded { line } else { card }
        }
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
    }

    // MARK: folded

    private var line: some View {
        let (symbol, tint, title): (String, Color, String) = switch status {
        case .created: ("checkmark.circle.fill", .success, "Time criado")
        case .declined: ("xmark.circle", .textSubtle, "Time não criado")
        case .undone: ("arrow.uturn.backward.circle", .textSubtle, "Time desfeito")
        case .pending: ("person.3", .textSubtle, "Time proposto")
        }
        return Button { withAnimation(Motion.snappy) { unfolded = true } } label: {
            HStack(spacing: Space.sm) {
                Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(tint)
                Text(title).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).fixedSize()
                Text("· \(name) · \(members.count == 1 ? "1 Bot" : "\(members.count) Bots")")
                    .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                Spacer(minLength: Space.sm)
                faces
                Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
            }
            .padding(.horizontal, Space.md).frame(minHeight: 40)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(title): \(name), \(members.map(\.name).joined(separator: ", "))")
        .accessibilityHint("Mostra o time")
    }

    private var faces: some View {
        HStack(spacing: -6) {
            ForEach(Array(members.prefix(4).enumerated()), id: \.offset) { i, m in
                Mascot(seed: m.seed, size: 18).zIndex(Double(10 - i))
            }
        }
        .accessibilityHidden(true)
    }

    // MARK: the whole card

    private var card: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    Text("Time proposto").textStyle(.caption).foregroundStyle(Color.textMuted)
                    Text(name).textStyle(.title).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                    if !about.isEmpty {
                        Text(about).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                    }
                    if let server {
                        HStack(spacing: Space.sm) {
                            ServerTile(server, size: 20)
                            Text("No servidor \(server.name)").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                        }
                        .padding(.top, Space.xs)
                        .accessibilityElement(children: .combine)
                    }
                }
                Spacer(minLength: 0)
                if status != .pending {
                    IconButton("chevron.up", label: "Recolher", size: 24) { withAnimation(Motion.snappy) { unfolded = false } }
                }
            }
            .padding(.bottom, Space.md)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(members.enumerated()), id: \.offset) { i, m in
                    memberRow(m)
                        .padding(.vertical, Space.md)
                        .overlay(alignment: .top) { if i > 0 { Rectangle().fill(Color.border).frame(height: 1) } }
                }
            }
            if !asksFirst.isEmpty {
                Label { Text("Pede sua aprovação antes de: \(asksFirst)").fixedSize(horizontal: false, vertical: true) }
                    icon: { Image(systemName: "hand.raised").font(.system(size: 12, weight: .semibold)) }
                    .textStyle(.small).foregroundStyle(Color.textMuted)
                    .padding(.top, Space.sm)
            }
            footer.padding(.top, Space.md)
        }
        .padding(Space.lg)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
        .accessibilityElement(children: .contain)
    }

    private func memberRow(_ m: Member) -> some View {
        let leads = members.count > 1 && m.name.caseInsensitiveCompare(leader) == .orderedSame
        return HStack(alignment: .top, spacing: Space.md) {
            Mascot(seed: m.seed, size: 32).looking(CGSize(width: 0.3, height: 0.2))
            VStack(alignment: .leading, spacing: Space.xxs) {
                HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                    Text(m.name).textStyle(.callout).foregroundStyle(BotHue.inkColor(for: m.seed)).lineLimit(1)
                    if !m.role.isEmpty {
                        Text("· \(m.role)").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    if leads { TeamRoleChip("Coordena", symbol: "star") }
                }
                if !m.job.isEmpty {
                    Text(m.job).textStyle(.small).foregroundStyle(Color.text).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                }
                ForEach(m.routines, id: \.self) { r in
                    Label { Text(r).lineLimit(1) } icon: { Image(systemName: "clock").font(.system(size: 11, weight: .semibold)) }
                        .textStyle(.small).foregroundStyle(Color.textMuted)
                }
                if !m.firstTask.isEmpty {
                    Label { Text("Primeira tarefa: \(m.firstTask)").lineLimit(2).fixedSize(horizontal: false, vertical: true) }
                        icon: { Image(systemName: "flag").font(.system(size: 11, weight: .semibold)) }
                        .textStyle(.small).foregroundStyle(Color.textMuted)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var footer: some View {
        if let onAnswer, status == .pending {
            HStack(spacing: Space.sm) {
                Button(Self.create) { onAnswer(Self.create) }
                    .buttonStyle(BotButtonStyle(.primary))
                    .keyboardShortcut(.return, modifiers: .command)
                Button(Self.adjust) { onAnswer(Self.adjust) }.buttonStyle(BotButtonStyle(.secondary))
                Spacer(minLength: 0)
                Button(Self.later) { onAnswer(Self.later) }.buttonStyle(BotButtonStyle(.ghost))
            }
        } else if status == .pending {
            // Answered but not created yet: Ajustar, or your own words, which the Bot is reading.
            Label(answered.map { "Você respondeu: \($0)" } ?? "Esperando a resposta", systemImage: "checkmark")
                .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
        } else {
            Label(status == .created ? "Time criado" : status == .declined ? "Você preferiu não criar" : "Time desfeito",
                  systemImage: status == .created ? "checkmark.circle.fill" : "minus.circle")
                .textStyle(.small).foregroundStyle(status == .created ? Color.success : Color.textMuted)
        }
    }
}

/// A state in a chip: icon and word, 22 tall, round, 12 semibold, on a sunken ground.
private struct TeamRoleChip: View {
    let text: String
    let symbol: String
    init(_ text: String, symbol: String) { self.text = text; self.symbol = symbol }
    var body: some View {
        HStack(spacing: Space.xs) {
            Image(systemName: symbol).font(.system(size: 9, weight: .bold))
            Text(text).scaledFont(size: TypeToken.small.size, weight: .semibold, relativeTo: .caption)
        }
        .foregroundStyle(Color.textMuted)
        .padding(.horizontal, Space.sm).scaledHeight(22, relativeTo: .caption)
        .background(Capsule().fill(Color.surface))
        .fixedSize()
    }
}
