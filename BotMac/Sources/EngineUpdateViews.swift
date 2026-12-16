// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import BotKitUI

/// "Atualização do Claude Code disponível · 2.1.304 → 2.1.306 · Atualizar": one card per engine with
/// a newer version, under the conversation's header (with no conversation open, at the top of the window). The X
/// hides that version; the next one shows again. botd runs the CLI's own update (engine-updates.ts).
/// It used to float over the whole window and covered the first messages and the title of Conectar apps
/// (design review, 28/10): in the header's bar, the messages start below it.
struct EngineUpdateCards: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduce
    /// In the conversation's header bar: a little room under it before the messages.
    var inHeader = false
    /// Two or more come as one stacked card; a click opens them one per engine (Alex, 22/10).
    @State private var open = false

    var body: some View {
        let list = Array(model.engineUpdates.prefix(3))
        if model.announcement == nil, !list.isEmpty {
            VStack(spacing: Space.xs) {
                if list.count > 1 && !open {
                    stack(list)
                } else {
                    ForEach(list) { e in card(e) }
                    if list.count > 1 {
                        Button { withAnimation(Motion.snappy) { open = false } } label: {
                            Label("Recolher", systemImage: "chevron.up").textStyle(.caption).foregroundStyle(Color.textMuted)
                                .padding(.horizontal, Space.sm).frame(height: 24).background(Capsule().fill(Color.surface))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .frame(maxWidth: 440)
            .padding(.top, inHeader ? Space.xs : Space.md)
            .padding(.bottom, inHeader ? Space.sm : 0)
            .padding(.horizontal, Space.md)
            .transition(.slide(from: .top, reduce: reduce))
            .onChange(of: list.count) { _, n in if n < 2 { open = false } }
        }
    }

    /// "2 atualizações de cérebro · Claude Code e Grok CLI", with the others' edges peeking under it like the
    /// iPhone's stacked notifications. Atualizar todos runs each; a click on the card opens them.
    private func stack(_ list: [EngineInfo]) -> some View {
        let names = list.map(\.label)
        let said = names.count == 2 ? "\(names[0]) e \(names[1])" : names.dropLast().joined(separator: ", ") + " e " + names.last!
        let busy = list.contains { model.updatingEngines.contains($0.id) }
        return HStack(spacing: Space.sm) {
            ZStack(alignment: .leading) {
                ForEach(Array(list.enumerated().reversed()), id: \.element.id) { i, e in
                    BrainSettings.logo(e).offset(x: CGFloat(i) * 10)
                }
            }
            .frame(width: 32 + CGFloat(list.count - 1) * 10, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(list.count) atualizações de cérebro").fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                Text(said).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            }
            Spacer(minLength: Space.xs)
            Button(busy ? "Atualizando…" : "Atualizar todos") { for e in list where !model.updatingEngines.contains(e.id) { model.updateEngine(e) } }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(busy)
            // The app's own ✕ (it was a bare glyph; review, 09/11). The label is also the tooltip.
            IconButton("xmark", label: "Esconder estas versões", size: 24) { withAnimation(Motion.snappy) { for e in list { model.hideEngineUpdate(e) } } }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.text.opacity(0.08)))
        // The others, peeking under it.
        .background(alignment: .bottom) {
            RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface.opacity(0.7))
                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.text.opacity(0.06)))
                .padding(.horizontal, Space.md).offset(y: 7)
        }
        .compositingGroup().elevation(Elevation.pop)
        .contentShape(Rectangle())
        .onTapGesture { withAnimation(Motion.snappy) { open = true } }
        .accessibilityElement(children: .contain)
        .accessibilityHint("Mostra cada atualização")
    }

    private func card(_ e: EngineInfo) -> some View {
        let u = e.update!
        let busy = model.updatingEngines.contains(e.id)
        let done = model.engineDone.contains { $0.id == e.id }
        return HStack(spacing: Space.sm) {
            BrainSettings.logo(e)   // the engine's own logo, as in Ajustes › Cérebro
            VStack(alignment: .leading, spacing: 2) {
                Text(done ? "\(e.label) atualizado" : "Atualização do \(e.label) disponível").fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(2)
                Text(done ? "Agora na \(u.latest)" : "\(u.current) → \(u.latest)").textStyle(.small).foregroundStyle(Color.textMuted).monospacedDigit()
            }
            Spacer(minLength: Space.xs)
            if done {
                // Updated: a green check for a moment, then the card goes (AppModel.engineDone).
                Label("Atualizado", systemImage: "checkmark.circle.fill")
                    .font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.success)
                    .transition(.pop(scale: 0.6, reduce: reduce))
                    .accessibilityLabel("\(e.label) atualizado")
            } else {
                EngineUpdateButton(engine: e)
                IconButton("xmark", label: "Esconder esta versão", size: 24) { withAnimation(Motion.snappy) { model.hideEngineUpdate(e) } }
            }
        }
        .motion(Motion.snappy, value: done)
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.text.opacity(0.08)))
        .compositingGroup().elevation(Elevation.pop)
    }
}
/// Atualizar, and while it updates the button is the progress bar: it fills with the percentage the
/// engine's own update prints ("Atualizando 42%"). An engine that prints none fills by an estimate
/// (up to 90% while it works) and says only "Atualizando…", so no number is ever made up.
struct EngineUpdateButton: View {
    @Environment(AppModel.self) private var model
    let engine: EngineInfo

    var body: some View {
        if model.updatingEngines.contains(engine.id) {
            TimelineView(.periodic(from: .timelineAnchor, by: 0.25)) { ctx in
                let real = model.engineProgress[engine.id]
                let since = model.engineUpdateStarted[engine.id] ?? ctx.date
                let fill = Double(real ?? Int(90 * (1 - exp(-ctx.date.timeIntervalSince(since) / 25)))) / 100
                Text(real.map { "Atualizando \($0)%" } ?? "Atualizando…")
                    .font(.system(size: 13, weight: .medium)).foregroundStyle(Color.text).monospacedDigit()
                    .padding(.horizontal, 12).frame(minWidth: 128).frame(height: 28)
                    .background {
                        GeometryReader { g in
                            Color.text.opacity(0.08)
                                .overlay(alignment: .leading) {
                                    Color.accent.opacity(0.55).frame(width: g.size.width * fill)
                                        .animation(.easeOut(duration: 0.25), value: fill)
                                }
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                    .accessibilityLabel(real.map { "Atualizando o \(engine.label), \($0) por cento" } ?? "Atualizando o \(engine.label)")
            }
        } else {
            Button("Atualizar") { model.updateEngine(engine) }.buttonStyle(.settingsLink)
        }
    }
}

/// The layers over the window from 21/10: engine update cards at the top, and, after the tour and
/// what's new, the encryption code to keep (a new account's) or the invitation to turn it on.
struct SetupLayers: ViewModifier {
    @Environment(AppModel.self) private var model
    let ready: Bool
    /// "Depois" on the recovery code: gone until the app opens again.
    @State private var postponedCode = false
    /// The key the encryption invitation offers (its code is the one shown to keep).
    @State private var offeredKey = E2E.newKey()

    func body(content: Content) -> some View {
        content
            // Over the window only with no conversation open; an open one has them under its header.
            .overlay(alignment: .top) { if ready, model.selectedConversationId == nil { EngineUpdateCards() } }   // never over the tour
            .motion(Motion.snappy, value: model.engineUpdates.map(\.id))
            .overlay { encryption }
    }

    @ViewBuilder private var encryption: some View {
        if ready {
            if DirectServer.current == nil, model.recoveryCodePending, !postponedCode, model.encryption == .on, let key = E2E.current {
                OverlaySheet(width: 480, height: 560, fitsContent: true, onClose: { postponedCode = true }) {
                    EncryptionSetupSheet(key: key, alreadyOn: true) { postponedCode = true }
                }
                .transition(.opacity)
            } else if model.offerEncryption {
                OverlaySheet(width: 480, height: 560, fitsContent: true, onClose: { model.offerEncryption = false }) {
                    EncryptionSetupSheet(key: offeredKey) { model.offerEncryption = false }
                }
                .transition(.opacity)
            }
        }
    }
}
#endif
