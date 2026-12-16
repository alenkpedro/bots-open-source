// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// The brain's pill in a Bot's chat header (top right, where the computer was): only the engine's logo, as on the Mac
/// (Alex, 14/11). A tap grows it into a glass panel hanging from it, the same way the name's pill opens the chat's
/// panel, with the Mac's picker: the engines on top, the models from fast to capable, the reasoning levels. The computer
/// moved into the name's panel (Computador).
struct BrainPill: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    var size: CGFloat = 22
    var body: some View {
        Group {
            if BrainChoice(bot.model).engine != nil, let engine = model.engine(of: bot) {
                AppLogo(domain: engine.logoDomain, symbol: "cpu", size: size)
            } else {
                Image(systemName: "wand.and.stars").font(.system(size: size * 0.72, weight: .medium)).foregroundStyle(Color.text)
            }
        }
        .frame(width: size, height: size)
    }
}

struct BrainPanel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let bot: Bot
    /// The pill, in window points (its glass, not only the logo).
    let from: CGRect
    @Binding var shown: Bool
    @Namespace private var glass
    @State private var open = false
    @State private var askAll = false

    private static var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 30, style: .continuous) }

    var body: some View {
        GeometryReader { geo in
            let origin = geo.frame(in: .global).origin
            // Not measured yet: just under the status bar, on the right.
            let top = from == .zero ? 54 : from.minY - origin.y
            let right = from == .zero ? Space.lg : geo.size.width - (from.maxX - origin.x)
            let width = min(420, geo.size.width - Space.sm * 2)
            ZStack(alignment: .topTrailing) {
                Color.black.opacity(open ? 0.28 : 0)
                    .contentShape(Rectangle())
                    .onTapGesture { close() }
                    .accessibilityHidden(true)
                stage(top: top, right: right, width: width)
            }
        }
        .ignoresSafeArea()
        .onAppear { withAnimation(reduceMotion ? .easeOut(duration: Motion.base) : Motion.spring) { open = true } }
        .accessibilityAction(.escape) { close() }
    }

    @ViewBuilder private func stage(top: CGFloat, right: CGFloat, width: CGFloat) -> some View {
        if #available(iOS 26, *), !reduceMotion {
            // One glass shape under one ID: the pill and the panel are the same piece, so it grows and folds back.
            GlassEffectContainer {
                if open {
                    panel(width: width).glassEffect(.regular, in: Self.shape).glassEffectID("brain", in: glass)
                        .padding(.trailing, Space.sm).padding(.top, top - Space.xs)
                } else {
                    BrainPill(bot: bot).frame(width: max(from.width, 44), height: max(from.height, 44))
                        .glassEffect(.regular.interactive(), in: Capsule()).glassEffectID("brain", in: glass)
                        .padding(.trailing, right).padding(.top, top)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        } else if open {
            Group {
                if #available(iOS 26, *) { panel(width: width).glassEffect(.regular, in: Self.shape) }
                else {
                    panel(width: width).background(.regularMaterial, in: Self.shape)
                        .overlay(Self.shape.stroke(Color.border.opacity(0.5), lineWidth: 0.5))
                        .shadow(color: .black.opacity(0.18), radius: 24, y: 12)
                }
            }
            .padding(.trailing, Space.sm).padding(.top, top - Space.xs)
            .transition(reduceMotion ? .opacity : .scale(scale: 0.9, anchor: .topTrailing).combined(with: .opacity))
        }
    }

    private func panel(width: CGFloat) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.sm) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Cérebro de \(bot.name)").textStyle(.callout).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    Text(BrainChipMenu.label(model, bot)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                Button { close() } label: {
                    Image(systemName: "xmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.text)
                        .frame(width: 36, height: 36).background(Circle().fill(Color.text.opacity(0.08)))
                }
                .buttonStyle(.plain).accessibilityLabel("Fechar")
            }
            .padding(.leading, Space.lg).padding(.trailing, Space.sm).padding(.top, Space.sm)
            BrainChipMenu(bot: bot, close: { close() }, width: width, inset: Space.md)
            // How much of this brain's plan is used (Alex, 14/11: "arrumar algum lugar pra colocar isso no iOS").
            if let plan = model.planLimits(of: bot) {
                Divider().padding(.horizontal, Space.lg)
                VStack(alignment: .leading, spacing: Space.sm) {
                    Text("Uso do plano").textStyle(.caption).fontWeight(.medium).foregroundStyle(Color.textMuted)
                    PlanMeters(limits: plan.limits)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Space.lg).padding(.vertical, Space.md)
            }
            // The same brain (engine, model and reasoning) for every Bot at once (Alex, 14/11), last, as the
            // panel's footer: it was squeezed between the model and the plan's use (16/11).
            let others = model.myBots.filter { $0.id != bot.id && $0.model != bot.model }
            if !others.isEmpty {
                Divider().padding(.horizontal, Space.lg)
                Button { askAll = true } label: {
                    Label("Usar em todos os Bots", systemImage: "square.stack.3d.up").textStyle(.callout).fontWeight(.medium)
                        .frame(maxWidth: .infinity, alignment: .leading).frame(minHeight: 48).contentShape(Rectangle())
                }
                .buttonStyle(.plain).foregroundStyle(Color.link)
                .padding(.horizontal, Space.lg)
                .confirmationDialog("Usar \(BrainChipMenu.label(model, bot)) em todos os Bots?", isPresented: $askAll, titleVisibility: .visible) {
                    Button("Usar em \(others.count == 1 ? "mais 1 Bot" : "mais \(others.count) Bots")") {
                        for b in others { model.setEngine(b.id, bot.model) }
                        Haptics.light(); close()
                    }
                } message: { Text("Cada Bot passa a pensar com o mesmo cérebro de \(bot.name). Para um Bot só, troque na conversa dele.") }
            } else {
                Spacer().frame(height: Space.xs)
            }
        }
        .frame(width: width)
    }

    private func close() {
        guard open else { return }
        withAnimation(reduceMotion ? .easeOut(duration: Motion.base) : Motion.spring) { open = false } completion: { dismiss() }
        // SwiftUI can lose the completion: the panel would stay presented, unseen, over the chat (as ChannelMenu learned).
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(0.9))
            if shown { dismiss() }
        }
    }

    private func dismiss() { withTransaction(\.disablesAnimations, true) { shown = false } }
}

/// Every brain's plan use, from Início's card: each engine (and account) with its windows as bars.
struct PhonePlans: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let plans = PlansList.rows(model)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Space.lg) {
                    ForEach(Array(plans.enumerated()), id: \.offset) { _, p in
                        VStack(alignment: .leading, spacing: Space.sm) {
                            HStack(spacing: Space.sm) {
                                AppLogo(domain: p.engine.logoDomain, symbol: "cpu", size: 22)
                                Text(PlansList.name(p.engine, p.limits))
                                    .textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                            }
                            if let limits = p.limits { PlanMeters(limits: limits) }
                            else { Text(PlansList.missing(p.engine)).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true) }
                        }
                        .padding(Space.md)
                        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                    }
                    Text("Como cada cérebro informa. Passando de 95%, as rotinas esperam o limite voltar; as conversas com você continuam.")
                        .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                }
                .padding(Space.lg)
            }
            .background(Color.bg)
            .navigationTitle("Uso dos planos").navigationBarTitleDisplayMode(.inline)
            .toolbar { CloseItem { dismiss() } }
        }
    }
}
