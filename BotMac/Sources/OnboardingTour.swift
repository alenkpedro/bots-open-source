// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// S01: the first time the app opens on a device, what Bots are (the cast of mascots and one sentence),
/// then, on the iPhone, notifications, asked here with a reason instead of at launch.
struct OnboardingTour: View {
    @Binding var isPresented: Bool
    /// Kept between launches: the first use picks up where it stopped (Alex, 12/11).
    @AppStorage("tourStep") private var step = 0
    @Environment(\.accessibilityReduceMotion) private var reduce

    static let doneKey = "tourDone"
    static var done: Bool { UserDefaults.standard.bool(forKey: doneKey) }

    private struct Step { let title: String; let text: String }
    private let steps = [
        Step(title: "Seus Bots trabalham. Você acompanha daqui.", text: "Peça qualquer coisa. Cada Bot tem sua função e seu próprio computador."),
        Step(title: "Saiba na hora quando um Bot precisar de você", text: "Quando ele terminar, perguntar algo ou pedir aprovação."),
    ]

    #if os(iOS)
    private let align = HorizontalAlignment.leading, textAlign = TextAlignment.leading
    #else
    private let align = HorizontalAlignment.center, textAlign = TextAlignment.center
    #endif

    #if os(macOS)
    @Environment(AppModel.self) private var model
    /// The Mac: the first of three cards (then Preparar este Mac's brain and notifications), over the app.
    var body: some View {
        ZStack {
            OnboardingBackdrop()
            // The rail of the first use (Alex, 12/11): this, then the brain and the notices, one at a time.
            OnboardingCard(page: 0, pages: 3, title: "Conheça os Bots", text: "Assistentes com uma função e um computador próprio. Você pede, eles fazem e voltam com o trabalho pronto.",
                           rail: [StepRail.Step("welcome", title: "Conheça os Bots", state: .now),
                                  StepRail.Step("brain", title: "Sua IA", state: .next),
                                  StepRail.Step("notices", title: "Avisos", state: .next)]) {
                CastDrawing().scaleEffect(0.8)
            } actions: {
                OnboardingButton(title: "Continuar") {
                    finish(notify: false)
                    // Straight into the two choices. As if new (setupSeen off), so with nothing to choose it closes
                    // itself instead of showing the list Ajustes shows (Alex, 29/10: "ainda mostra a tela final").
                    UserDefaults.standard.set(false, forKey: "setupSeen")
                    model.showSetup = true
                }
            }
        }
    }
    #else
    var body: some View {
        VStack(alignment: align, spacing: Space.lg) {
            #if os(iOS)
            // One question at a time, with the rail of where you are (Alex, 12/11).
            StepRail([StepRail.Step("welcome", title: "Conheça os Bots", answer: "Visto", state: step == 0 ? .now : .done),
                      StepRail.Step("notices", title: "Avisos", state: step == 0 ? .next : .now)], horizontal: true)
            Spacer(minLength: Space.md)
            #endif
            Group { if step == 0 { CastDrawing() } else { NotificationDrawing() } }
                .frame(height: 240)
                .frame(maxWidth: .infinity)
                .id(step)
                .transition(.asymmetric(insertion: .slide(from: .trailing, reduce: reduce), removal: .opacity))
            VStack(alignment: align, spacing: Space.md) {
                Text(steps[step].title).scaledFont(size: 32, weight: .bold).tracking(-0.5).foregroundStyle(Color.text)
                    .multilineTextAlignment(textAlign).fixedSize(horizontal: false, vertical: true)
                Text(steps[step].text).textStyle(.title).fontWeight(.regular).foregroundStyle(Color.textMuted)
                    .multilineTextAlignment(textAlign).frame(maxWidth: 420, alignment: Alignment(horizontal: align, vertical: .center))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .id("text\(step)")
            #if os(iOS)
            Spacer(minLength: Space.md)
            #else
            Spacer().frame(height: Space.md)
            #endif
            buttons
        }
        .padding(.horizontal, Space.xxl).padding(.vertical, Space.xl)
        .frame(maxWidth: 520)
        .motion(Motion.spring, value: step)
    }

    #endif

    @ViewBuilder private var buttons: some View {
        VStack(spacing: Space.xs) {
            if step == 0 {
                // On the Mac, Preparar este Mac asks for notifications next (its Notificações row): asking here too
                // made it twice before anything happened (activation review, 28/10). The iPhone has no such step.
                Button {
                    #if os(macOS)
                    finish(notify: false)
                    #else
                    step = 1
                    #endif
                } label: { Text("Começar").frame(maxWidth: buttonWidth) }
                    .buttonStyle(BotButtonStyle(.primary, size: .lg))
                    .keyboardShortcut(.defaultAction)
            } else {
                Button { finish(notify: true) } label: { Text("Ativar avisos").frame(maxWidth: buttonWidth) }
                    .buttonStyle(BotButtonStyle(.primary, size: .lg))
                    .keyboardShortcut(.defaultAction)
                Button("Agora não") { finish(notify: false) }
                    .buttonStyle(BotButtonStyle(.ghost, size: .md))
                    .accessibilityHint("Dá para ativar depois nos ajustes")
            }
        }
    }

    /// Full width on the iPhone; a comfortable button on the Mac.
    #if os(iOS)
    private let buttonWidth: CGFloat = .infinity
    #else
    private let buttonWidth: CGFloat = 240
    #endif

    private func finish(notify: Bool) {
        UserDefaults.standard.set(true, forKey: Self.doneKey)
        UserDefaults.standard.removeObject(forKey: "tourStep")
        if notify { Notifier.shared.requestPermission() }
        isPresented = false
    }
}

/// The cast: five Bots of different shapes and colours, one hand, arriving one by one.
struct CastDrawing: View {
    private let cast: [(seed: String, size: CGFloat, x: CGFloat, y: CGFloat)] = [
        ("m:0:3", 96, 0, 0), ("m:5:5", 70, -112, -48), ("m:3:4", 64, 112, -58), ("m:1:1", 58, -104, 70), ("m:9:2", 62, 108, 62),
    ]
    @State private var shown = 0
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        ZStack {
            ForEach(cast.indices, id: \.self) { i in
                Mascot(seed: cast[i].seed, size: cast[i].size, blinks: true)
                    .offset(x: cast[i].x, y: cast[i].y + (i < shown || reduce ? 0 : 14))   // Reduzir movimento: each one only fades in
                    .opacity(i < shown ? 1 : 0)
            }
        }
        .frame(width: 340, height: 230)
        .accessibilityHidden(true)
        .task {
            for i in 1...cast.count {
                try? await Task.sleep(for: .milliseconds(110))
                withAnimation(Motion.adaptive(.spring(response: 0.5, dampingFraction: 0.7), reduce: reduce)) { shown = i }
            }
        }
    }
}

/// Two notifications sliding in, the way they'd show on the lock screen.
struct NotificationDrawing: View {
    @State private var inView = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        VStack(spacing: Space.sm) {
            card("m:0:3", "Léo", "agora", "Terminei o resumo de hoje. Uma coisa precisa da sua aprovação.")
            card("m:5:5", "Bento", "há 5 min", "Tenho uma pergunta sobre o release.")
                .scaleEffect(0.95).opacity(0.65)
        }
        .frame(maxWidth: 360)
        .offset(y: inView || reduce ? 0 : -50)   // Reduzir movimento: they only fade in
        .opacity(inView ? 1 : 0)
        .accessibilityHidden(true)
        .onAppear { withAnimation(Motion.adaptive(.spring(response: 0.55, dampingFraction: 0.7), reduce: reduce).delay(0.15)) { inView = true } }
    }

    private func card(_ seed: String, _ name: String, _ when: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: Space.sm) {
            Mascot(seed: seed, size: 26).frame(width: 38, height: 38)
                .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color(white: 0.09)))
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(name).textStyle(.callout).fontWeight(.semibold).foregroundStyle(Color.text)
                    Spacer()
                    Text(when).textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
                Text(text).textStyle(.small).foregroundStyle(Color.text).lineLimit(2)
            }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Color.surface))
        .compositingGroup().elevation(Elevation.pop)
    }
}
