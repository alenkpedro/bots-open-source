// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The Bot's brain picker, shared by the Mac (BrainChip's popover in the conversation's header) and the iPhone (the
// brain's pill in the chat's header, Alex 14/11: "como no macOS mas só o logo dentro da pílula").

/// What the chip opens: the engine on top with its logo (Trocar opens the others), its models each with an icon and
/// what it's for (✓ on the Bot's own), "Raciocínio" as a segmented control when that model has levels. "Só tem texto"
/// (Alex, 29/10): the list of names became a picker you read at a glance. Other engines open in the same menu.
struct BrainChipMenu: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    var close: () -> Void = {}
    /// How wide it is: the Mac's popover, or the iPhone's panel (the width of the screen, less its margins).
    var width: CGFloat = BrainChipMenu.width
    /// The side margin inside: the Mac's popover is tight; the iPhone's panel lines up with its own 16 pt.
    var inset: CGFloat = Space.sm
    /// The engine under the pointer, named where the engine's name goes.
    @State private var hovered: String?

    /// "Opus · Alto", "Automático".
    static func label(_ model: AppModel, _ bot: Bot) -> String {
        let choice = BrainChoice(bot.model)
        guard choice.engine != nil else { return "Automático" }
        let picked = EngineModel.split(choice.model)
        let engine = model.engine(of: bot)
        let name = engine?.models?.first { $0.id == picked.model }?.label ?? picked.model
            ?? engine.map { Self.short($0.label).replacingOccurrences(of: "Claude Code", with: "Claude") } ?? choice.engine ?? ""
        return picked.effort.map { "\(name) · \(EngineModel.effortLabel($0))" } ?? name
    }

    /// A model's icon and line, from its name: the strongest, the everyday one, the fast one. Unknown names get the chip only.
    static func look(_ m: EngineModel) -> (symbol: String, line: String?) {
        let n = "\(m.id) \(m.label)".lowercased()
        if m.id == "rotate" { return ("arrow.up.arrow.down", "Leve na conversa, forte quando precisa") }
        if ["opus", "ultra", "-pro", " pro", "max"].contains(where: n.contains) { return ("brain.head.profile", "O mais capaz, para o difícil") }
        if n.contains("sonnet") { return ("circle.lefthalf.filled", "Equilibrado para o dia a dia") }
        if ["haiku", "mini", "flash", "lite", "nano", "fast"].contains(where: n.contains) { return ("hare", "Rápido e econômico") }
        return ("cpu", nil)
    }

    var body: some View {
        let choice = BrainChoice(bot.model)
        let picked = EngineModel.split(choice.model)
        let automatic = choice.engine == nil
        let engine = automatic ? nil : model.engine(of: bot)
        let models = engine?.models ?? []
        VStack(alignment: .leading, spacing: 0) {
            engines(engine: engine, automatic: automatic)
            // The engine's name, or the one under the pointer (the logos alone don't say which is which).
            VStack(alignment: .leading, spacing: 1) {
                Text(hovered ?? (automatic ? "Automático" : engine.map { Self.short($0.label) } ?? "Motor")).textStyle(.callout).fontWeight(.semibold)
                    .foregroundStyle(Color.text).lineLimit(1)
                Text(automatic && hovered == nil ? "O Bots escolhe o motor e o modelo para cada pedido" : "Motor deste Bot")
                    .textStyle(.caption).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    .opacity(hovered == nil ? 1 : 0)
            }
            .padding(.horizontal, inset).padding(.top, Space.sm).padding(.bottom, Space.md)
            if let engine, !models.isEmpty {
                Divider().padding(.horizontal, inset)
                VStack(alignment: .leading, spacing: Space.sm) {
                    // Named like "Uso do plano" under it: each part of the panel says what it is.
                    Text("Modelo").textStyle(.caption).fontWeight(.medium).foregroundStyle(Color.textMuted)
                    modelSection(engine: engine, models: models, picked: picked)
                }
                .padding(.horizontal, inset).padding(.top, Space.md).padding(.bottom, Space.md)
            }
        }
        .padding(Space.xs).frame(width: width, alignment: .leading)
    }

    /// Automático and every ready engine as logos, wrapping to a second row when there are many (Alex, 14/11: the
    /// engines on top, to switch right there instead of a page behind "Trocar").
    private func engines(engine: EngineInfo?, automatic: Bool) -> some View {
        let ready = model.engines.filter(\.isReady)
        // One row: the logos share the width (a ninth engine dropped alone onto a second row).
        let count = ready.count + 1
        let size = min(Self.dotMax, (width - Space.xs * 2 - inset * 2 - CGFloat(count - 1) * 4) / CGFloat(max(count, 1)))
        return HStack(spacing: 4) {
            EngineDot(engine: nil, on: automatic, size: size) {
                model.setEngine(bot.id, nil); close()
            }
            .onHover { hovered = $0 ? "Automático" : nil }
            ForEach(ready, id: \.id) { e in
                let on = !automatic && e.id == engine?.id
                // Another engine: its own model (Padrão) at once, and the menu stays open to pick one of its models.
                EngineDot(engine: e, on: on, size: size) { if !on { model.setEngine(bot.id, model.brain(bot, engine: e.id) { $0.model = nil }) } }
                    .onHover { hovered = $0 ? Self.short(e.label) : nil }
            }
        }
        .padding(.horizontal, inset).padding(.top, Space.sm)
    }

    static let width: CGFloat = 300
    /// An engine's tile at most: a finger needs more than a pointer.
    #if os(iOS)
    static let dotMax: CGFloat = 40
    #else
    static let dotMax: CGFloat = 32
    #endif

    /// The models: the ones with a place on the scale from fast to capable (Haiku → Sonnet → Opus) as stops on a track,
    /// what the picked one is for under it, then Padrão and the ones off the scale as chips, then the reasoning levels.
    /// An engine with one model or none on the scale gets the chips only.
    @ViewBuilder private func modelSection(engine: EngineInfo, models: [EngineModel], picked: (model: String?, effort: String?)) -> some View {
        let stops = models.enumerated().compactMap { i, m in Self.tier(m).map { (i, m, $0) } }
            .sorted { ($0.2, $0.0) < ($1.2, $1.0) }.map(\.1)
        let offScale = models.filter { Self.tier($0) == nil || stops.count < 2 }
        let current = models.first { $0.id == picked.model }
        VStack(alignment: .leading, spacing: Space.md) {
            if stops.count >= 2 {
                StrengthScale(stops: stops, picked: picked.model) { m in set(engine.id) { $0.model = m.id } }
            }
            // What the pick is for, when there's something to say (a bare model name would repeat its chip).
            if let line = current.flatMap({ Self.look($0).line }) ?? (picked.model == nil ? "O que o \(Self.short(engine.label)) usa normalmente" : nil) {
                Text(line).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            }
            HStack(spacing: Space.xs) {
                ModelChip(title: "Padrão", on: picked.model == nil) { set(engine.id) { $0.model = nil } }
                ForEach(offScale, id: \.id) { m in
                    ModelChip(title: m.label, on: picked.model == m.id) { set(engine.id) { $0.model = m.id } }
                }
            }
            if let current, let efforts = current.efforts, !efforts.isEmpty {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text("Raciocínio").textStyle(.caption).fontWeight(.medium).foregroundStyle(Color.textMuted)
                    // A level picked again goes back to the model's own (Padrão).
                    HStack(spacing: 2) {
                        ForEach(efforts, id: \.self) { e in
                            let on = picked.effort == e
                            Button { set(engine.id) { $0.model = on ? current.id : "\(current.id):\(e)" } } label: {
                                Text(EngineModel.effortLabel(e)).textStyle(.small).fontWeight(on ? .semibold : .regular).lineLimit(1).minimumScaleFactor(0.8)
                                    .foregroundStyle(on ? Color.text : Color.textMuted)
                                    .frame(maxWidth: .infinity).frame(height: 24)
                                    .background {
                                        if on {
                                            RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                                                .fill(Color.adaptive(light: (255, 255, 255), dark: (64, 64, 64)))
                                                .shadow(color: .black.opacity(0.18), radius: 1.5, y: 1)
                                        }
                                    }
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                    .padding(2)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                }
            }
        }
    }

    /// 0 fast, 1 everyday, 2 the strongest; nil off the scale (Inteligente, or a name that says nothing).
    static func tier(_ m: EngineModel) -> Int? {
        if m.id == "rotate" { return nil }
        switch look(m).symbol {
        case "hare": return 0
        case "circle.lefthalf.filled": return 1
        case "brain.head.profile": return 2
        default: return nil
        }
    }

    /// "OpenCode · DeepSeek grátis (computador dos Bots)" → "OpenCode · DeepSeek grátis": the long name ran over
    /// the line under it in the menu (Alex, 29/10). The logo already says where it runs.
    static func short(_ label: String) -> String {
        guard label.hasSuffix(")"), let open = label.range(of: " (", options: .backwards) else { return label }
        return String(label[..<open.lowerBound])
    }

    private func set(_ engine: String, _ change: (inout BrainChoice) -> Void) {
        model.setEngine(bot.id, model.brain(bot, engine: engine, change))
        close()
    }
}

/// An engine in the menu's top row: its logo on a round tile, a ring on the Bot's; Automático's wand when there's none.
private struct EngineDot: View {
    let engine: EngineInfo?
    let on: Bool
    var size: CGFloat = 32
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Group {
                if let engine { AppLogo(domain: engine.logoDomain, symbol: "cpu", size: size * 0.56) }
                else { Image(systemName: "wand.and.stars").font(.system(size: size * 0.4, weight: .medium)).foregroundStyle(on ? Color.accent : Color.textMuted) }
            }
            .frame(width: size, height: size)
            .background(Circle().fill(on ? Color.accent.opacity(0.14) : hover ? Color.surfaceHover : Color.surface2))
            .overlay(Circle().strokeBorder(on ? Color.accent : Color.clear, lineWidth: 1.5))
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityLabel(engine.map { BrainChipMenu.short($0.label) } ?? "Automático")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The models from fast to capable as stops on a track: the picked one large, the track filled up to it, each name
/// under its stop; a click on a stop or a name picks it.
private struct StrengthScale: View {
    let stops: [EngineModel]
    let picked: String?
    let pick: (EngineModel) -> Void
    var body: some View {
        let on = stops.firstIndex { $0.id == picked }
        // No "Rápido … Capaz" row over it any more: the names under the stops and the line under say it, and two rows
        // of labels made the panel busy (Alex, 16/11).
        VStack(spacing: Space.xs) {
            GeometryReader { g in
                let step = (g.size.width - 18) / CGFloat(stops.count - 1)
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.text.opacity(0.12)).frame(height: 4).padding(.horizontal, 9)
                    if let on, on > 0 {
                        Capsule().fill(Color.accent).frame(width: step * CGFloat(on), height: 4).padding(.leading, 9)
                    }
                    ForEach(Array(stops.enumerated()), id: \.offset) { i, m in
                        let here = i == on
                        Button { pick(m) } label: {
                            Circle().fill(here ? Color.accent : Color.adaptive(light: (255, 255, 255), dark: (78, 78, 78)))
                                .overlay(Circle().strokeBorder(here ? Color.accent.opacity(0.3) : Color.border, lineWidth: here ? 4 : 1))
                                .frame(width: here ? 18 : 12, height: here ? 18 : 12)
                                .shadow(color: .black.opacity(0.2), radius: 1.5, y: 1)
                                .frame(width: 24, height: 24).contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .position(x: 9 + step * CGFloat(i), y: 12)
                        .accessibilityLabel(m.label)
                        .accessibilityAddTraits(here ? .isSelected : [])
                    }
                }
            }
            .frame(height: 24)
            HStack(spacing: 0) {
                ForEach(Array(stops.enumerated()), id: \.offset) { i, m in
                    Button { pick(m) } label: {
                        Text(m.label).textStyle(.small).fontWeight(i == on ? .semibold : .regular)
                            .foregroundStyle(i == on ? Color.text : Color.textMuted).lineLimit(1)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHidden(true)
                    if i < stops.count - 1 { Spacer(minLength: Space.xs) }
                }
            }
        }
    }
}

/// Padrão and the models off the scale: a small capsule, in the accent when it's the Bot's.
private struct ModelChip: View {
    let title: String
    let on: Bool
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if on { Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)) }
                Text(title).textStyle(.small).fontWeight(on ? .semibold : .regular).lineLimit(1)
            }
            .foregroundStyle(on ? Color.accent : Color.text)
            .padding(.horizontal, Space.md).frame(height: 30)
            .background(Capsule().fill(on ? Color.accent.opacity(0.14) : Color.text.opacity(hover ? 0.12 : 0.08)))
            .overlay(Capsule().strokeBorder(on ? Color.accent.opacity(0.5) : .clear, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// One plan's use, as its engine reports it (botd limits.ts): a thin bar per window (5 horas, Semana), its percent and
/// when it starts over. Amber from 80%, red from 95% (where routines wait, botd PAUSE_AT). In the Mac's sidebar, as
/// OpenBot shows it, and in the brain's panel on the iPhone (Alex, 14/11).
struct PlanMeters: View {
    let limits: EngineLimits
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs + 2) {
            ForEach(limits.windows, id: \.id) { w in
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: Space.xs) {
                        Text(w.name).textStyle(.caption).foregroundStyle(Color.textMuted)
                        Spacer(minLength: Space.xs)
                        Text(w.line).textStyle(.caption).monospacedDigit()
                            .foregroundStyle((w.used ?? 0) >= 80 ? Self.tint(w.used) : Color.textSubtle)
                    }
                    LimitBar(used: w.used ?? 0)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(w.name): \(w.line)")
            }
        }
    }
    static func tint(_ used: Double?) -> Color {
        let u = used ?? 0
        return u >= 95 ? Color.danger : u >= 80 ? Color.warning : Color.accent
    }
}

/// A window's use as a thin track filled up to it.
struct LimitBar: View {
    let used: Double
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.surface2)
                Capsule().fill(PlanMeters.tint(used)).frame(width: max(used > 0 ? 3 : 0, g.size.width * min(1, used / 100)))
            }
        }
        .frame(height: 4)
    }
}

/// Every plan this computer's engines report: the engine's logo and name, then its meters.
struct PlansList: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            ForEach(Array(Self.rows(model).enumerated()), id: \.offset) { _, p in
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack(spacing: Space.xs) {
                        AppLogo(domain: p.engine.logoDomain, symbol: "cpu", size: 16)
                        Text(Self.name(p.engine, p.limits)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    }
                    if let limits = p.limits { PlanMeters(limits: limits) }
                    else { Text(Self.missing(p.engine)).textStyle(.caption).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true) }
                }
            }
        }
    }

    /// Every ready brain on this computer, with its readings (one row per account that has some), and the ones that
    /// have none yet with nil: only the brains with a reading showed, and the others looked missing (Alex, 14/11:
    /// "não tem como selecionar pra ver o uso de outros cérebros"). The free DeepSeek on the Bots' computer has no plan.
    static func rows(_ model: AppModel) -> [(engine: EngineInfo, limits: EngineLimits?)] {
        model.engines.filter { $0.kind == "cli" && !$0.id.hasPrefix("vm:") && ($0.isReady || !($0.limits ?? []).isEmpty) }.flatMap { e in
            let read = (e.limits ?? []).filter { !$0.windows.isEmpty }
            return read.isEmpty ? [(engine: e, limits: nil)] : read.map { (engine: e, limits: Optional($0)) }
        }
        .sorted { ($0.limits == nil ? 1 : 0) < ($1.limits == nil ? 1 : 0) }
    }
    static func name(_ e: EngineInfo, _ l: EngineLimits?) -> String {
        BrainChipMenu.short(e.label) + (l?.account.flatMap { a in e.accounts?.first { $0.id == a }?.label }.map { " · \($0)" } ?? "")
    }
    /// Why a brain has no number yet.
    static func missing(_ e: EngineInfo) -> String {
        switch e.id {
        case "cli:claude": "Aparece na próxima vez que um Bot usar o Claude."
        case "cli:codex": "Aparece quando o Codex responder (alguns minutos)."
        default: "O Bots ainda não lê o uso deste cérebro."
        }
    }
}

/// The Mac's rail, at its foot: a ring filled up to the fullest window of any plan, its percent inside; the pointer on
/// it (or a click) shows every plan's meters beside it. Nothing when no engine says its use.
struct PlansGauge: View {
    @Environment(AppModel.self) private var model
    @State private var shown = false
    @State private var overGauge = false
    @State private var overPanel = false
    var body: some View {
        let windows = model.engines.flatMap { ($0.limits ?? []).flatMap(\.windows) }
        if let fullest = windows.max(by: { ($0.used ?? 0) < ($1.used ?? 0) }) {
            let used = fullest.used ?? 0
            Button { shown.toggle() } label: {
                ZStack {
                    Circle().stroke(Color.surface2, lineWidth: 4)
                    Circle().trim(from: 0, to: min(1, used / 100))
                        .stroke(PlanMeters.tint(used), style: StrokeStyle(lineWidth: 4, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                    Text("\(Int(used.rounded()))").font(.system(size: 11, weight: .semibold)).monospacedDigit()
                        .foregroundStyle(used >= 80 ? PlanMeters.tint(used) : Color.textMuted)
                }
                .frame(width: 34, height: 34)
                .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .onHover { overGauge = $0; settle() }
            .accessibilityLabel("Uso dos planos: \(Int(used.rounded()))% de \(fullest.name.lowercased())")
            #if DEBUG
            // -previewPlans YES (demo): the panel open by itself, for screenshots.
            .task { if UserDefaults.standard.bool(forKey: "previewPlans") { try? await Task.sleep(for: .seconds(2)); shown = true } }
            #endif
            .popover(isPresented: $shown, arrowEdge: .trailing) {
                VStack(alignment: .leading, spacing: Space.sm) {
                    Text("Uso dos planos").textStyle(.callout).fontWeight(.semibold).foregroundStyle(Color.text)
                    PlansList()
                }
                .padding(Space.md).frame(width: 280)
                .onHover { overPanel = $0; settle() }
            }
        }
    }
    /// Open while the pointer is on the gauge or its panel; a moment's grace to cross from one to the other.
    private func settle() {
        if overGauge || overPanel { shown = true; return }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(250))
            if !overGauge && !overPanel { shown = false }
        }
    }
}
