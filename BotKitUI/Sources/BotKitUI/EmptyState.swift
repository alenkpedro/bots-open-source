// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A place with nothing in it yet (Memórias, Habilidades, Biblioteca, Regras, notas, Pedidos de acesso):
/// a sleeping mascot, what's missing, one line on how it fills, and a way to start when there is one.
/// Centered in its space, no box. A grey sentence alone read like an error (Iago's audit, 22/10).
public struct EmptyState: View {
    let title: String
    let line: String
    var action: (label: String, run: () -> Void)?
    /// A small section among others (a Bot's panel): a smaller mascot, less room around.
    var compact = false

    public init(_ title: String, line: String, action: (label: String, run: () -> Void)? = nil, compact: Bool = false) {
        self.title = title; self.line = line; self.action = action; self.compact = compact
    }

    public var body: some View {
        VStack(spacing: compact ? Space.xs : Space.sm) {
            SleepingMascot(seed: "bots", size: compact ? 44 : 72).accessibilityHidden(true)
            Text(loc(title)).textStyle(.title).foregroundStyle(Color.text).multilineTextAlignment(.center)
            Text(loc(line)).textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true).frame(maxWidth: 320)
            if let action {
                Button(action.label, action: action.run).buttonStyle(BotButtonStyle(.secondary, size: .sm)).padding(.top, Space.xxs)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, compact ? Space.md : Space.xxl)
        .accessibilityElement(children: .combine)
    }
}

/// While a list is on its way: a few still rows in its own shape (a circle and two lines), instead of a
/// spinner or a blank space (Alex, 23/10, HextaUI's loading states). Still on purpose: nothing animates.
public struct LoadingRows: View {
    let count: Int
    var avatar = true
    public init(_ count: Int = 3, avatar: Bool = true) { self.count = count; self.avatar = avatar }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            ForEach(0..<count, id: \.self) { i in
                HStack(spacing: Space.sm) {
                    if avatar { Circle().fill(Color.surface2).frame(width: 28, height: 28) }
                    VStack(alignment: .leading, spacing: 6) {
                        RoundedRectangle(cornerRadius: Radius.xs).fill(Color.surface2).frame(height: 10).frame(maxWidth: [220, 180, 240][i % 3])
                        RoundedRectangle(cornerRadius: Radius.xs).fill(Color.surface2).frame(height: 8).frame(maxWidth: [140, 110, 160][i % 3])
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(Space.md)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Carregando")
    }
}

/// Something that couldn't load: what happened, in one line, and Tentar de novo (HextaUI's error states).
public struct ErrorState: View {
    let title: String
    let line: String
    let retry: (() -> Void)?
    public init(_ title: String, line: String, retry: (() -> Void)? = nil) { self.title = title; self.line = line; self.retry = retry }
    public var body: some View {
        VStack(spacing: Space.xs) {
            Image(systemName: "wifi.exclamationmark").font(.system(size: 22, weight: .medium)).foregroundStyle(Color.danger).accessibilityHidden(true)
            Text(loc(title)).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).multilineTextAlignment(.center)
            Text(loc(line)).textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true).frame(maxWidth: 320)
            if let retry { Button("Tentar de novo", action: retry).buttonStyle(BotButtonStyle(.secondary, size: .sm)).padding(.top, Space.xxs) }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Space.lg)
        .accessibilityElement(children: .combine)
    }
}

/// A Bot that stopped before finishing, in the chat: a quiet card, what happened in plain words and, when it
/// can, Continuar on the right. The red line with a triangle read like an alarm (Alex, 23/10).
public struct StoppedCard: View {
    let text: String
    let onContinue: (() -> Void)?
    public init(_ text: String, onContinue: (() -> Void)? = nil) { self.text = text; self.onContinue = onContinue }

    /// "Parei: fiquei 12 minutos…" → title "Parei por aqui", detail "Fiquei 12 minutos…".
    private var parts: (title: String, detail: String) {
        guard let r = text.range(of: ": "), text[..<r.lowerBound].count <= 24 else { return ("Parei antes de terminar", text) }
        let rest = text[r.upperBound...]
        return ("Parei por aqui", rest.prefix(1).uppercased() + rest.dropFirst())
    }

    public var body: some View {
        HStack(alignment: .top, spacing: Space.sm) {
            Image(systemName: "pause.fill").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.warning)
                .frame(width: 28, height: 28).background(Circle().fill(Color.warning.opacity(0.14)))
            VStack(alignment: .leading, spacing: 2) {
                Text(parts.title).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                Text(parts.detail).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                // Under the words, not beside them: on the iPhone a button on the side squeezed them into a column.
                if let onContinue {
                    Button(action: onContinue) {
                        Label("Continuar", systemImage: "arrow.clockwise").textStyle(.small).fontWeight(.semibold)
                            .padding(.horizontal, Space.md).scaledHeight(30, like: .small)
                            .background(Capsule().fill(Color.surface2))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain).foregroundStyle(Color.text)
                    .padding(.top, Space.xs)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Space.md)
        .frame(maxWidth: 520, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        .accessibilityElement(children: .contain)
    }
}

/// A routine that didn't run (botd routines.ts fatigue): which one, why, and what happens next, in the
/// "Parei por aqui" card's frame. It used to show as a routine starting, "Rotina ·" with no name and the
/// whole text in a grey box (Alex, 28/10).
public struct RoutineNotice: View {
    let name: String
    let reason: String?
    let off: Bool
    let fallback: String
    let action: (label: String, symbol: String, run: () -> Void)?
    public init(name: String, reason: String?, off: Bool, fallback: String, action: (label: String, symbol: String, run: () -> Void)? = nil) {
        self.name = name; self.reason = reason; self.off = off; self.fallback = fallback; self.action = action
    }

    private var detail: String {
        guard let reason, !reason.isEmpty else { return fallback }
        let why = reason.prefix(1).uppercased() + reason.dropFirst() + "."
        return off ? "\(why) Falhou 10 vezes seguidas; ligue de novo em Rotinas, no perfil do Bot." : "\(why) A rotina continua ligada e tenta de novo no próximo horário."
    }

    public var body: some View {
        HStack(alignment: .top, spacing: Space.sm) {
            Image(systemName: off ? "clock.badge.xmark" : "clock.badge.exclamationmark").font(.system(size: 12, weight: .semibold))
                .foregroundStyle(off ? Color.danger : Color.warning)
                .frame(width: 28, height: 28).background(Circle().fill((off ? Color.danger : Color.warning).opacity(0.14)))
            VStack(alignment: .leading, spacing: 2) {
                Text(off ? "Rotina desligada" : "A rotina não rodou").textStyle(.caption).foregroundStyle(Color.textMuted)
                Text(name).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(2)
                Text(detail).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
                if let action {
                    Button(action: action.run) {
                        Label(action.label, systemImage: action.symbol).textStyle(.small).fontWeight(.semibold)
                            .padding(.horizontal, Space.md).scaledHeight(30, like: .small)
                            .background(Capsule().fill(Color.surface2))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain).foregroundStyle(Color.text)
                    .padding(.top, Space.xs)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Space.md)
        .frame(maxWidth: 520, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        .accessibilityElement(children: .contain)
    }
}

