// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UIKit
import BotKitUI

/// The Bots' computer on the iPhone, like the original's: the screen, live (botd sends a picture
/// about once a second while you look), across the whole phone. Take control and your fingers work
/// it: tap to click, drag to drag, hold for a right click, two fingers to scroll, pinch to zoom; or
/// trackpad mode, where one finger moves a pointer. The keyboard and the clipboard are in the bar
/// at the bottom; "Terminei" hands it back to the Bot, which waits meanwhile.
struct PhoneComputer: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The phone on its side: the screen takes the whole height and the buttons a column at the right.
    private var sideways: Bool { verticalSize == .compact }
    /// The side column, wide enough for "Mexer junto" at any text size up to a point.
    @ScaledMetric(relativeTo: .callout) private var sideWidth: CGFloat = 156
    /// Whose screen: a Bot's own (botd picks it), or the first one.
    var botId: String? = nil
    @State private var image: UIImage?
    @State private var control = false
    /// "Mexer junto": your fingers work on the screen and the Bot keeps going (it doesn't wait).
    @State private var together = false
    /// The screen in a small window over the other apps (picture-in-picture).
    @State private var pip = ScreenPiP()
    @State private var stats: ComputerStats?
    /// Your input goes to the screen (in control, or together).
    private var hands: Bool { control || together }
    @State private var off = false
    @State private var none = false
    /// Its own screen is off (it's resting): "Acordar" switches it on. full: every screen on has a Bot working.
    @State private var asleep = false
    @State private var full = false
    @State private var waking = false
    /// When the last picture (or a clear "asleep" / "no screen") came: botd sends one a second while
    /// you look, so 20 s without any means this screen isn't answering, not that the computer sleeps.
    @State private var lastWord = Date()
    @State private var stalled = false
    private var botName: String? { botId.flatMap { model.bots[$0]?.name } }
    @State private var confirmRestart = false
    @State private var help = false
    @AppStorage("computerTrackpad") private var trackpad = false
    /// The pointer in trackpad mode, 0…1 each way.
    @State private var pointer = CGPoint(x: 0.5, y: 0.5)
    @State private var zoom: CGFloat = 1
    @State private var pan: CGSize = .zero
    @State private var keyboard = false
    @State private var typed = KeyboardCatcher.idle
    @FocusState private var typing: Bool
    @State private var note: String?
    /// The Bot's last click or typing on this screen: its mascot flies there while you watch (ScreenBuddy.swift).
    @State private var buddy: ScreenPointer?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            PiPLayerView(pip: pip).allowsHitTesting(false)
            // The mascot waking the screen fades into the picture (and into "dormindo"): it cut (review, 09/11).
            // Not keyed on the picture itself, which changes every second.
            screen.animation(.easeOut(duration: Motion.base), value: screenPhase)
            if let note {
                Text(note).textStyle(.small).fontWeight(.medium).foregroundStyle(.white)
                    .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                    .background(Capsule().fill(.black.opacity(0.7)))
                    .frame(maxHeight: .infinity, alignment: .top).padding(.top, Space.md)
                    .transition(.opacity)
            }
            // The keyboard: an invisible field that turns what you type into keys on the computer.
            TextField("", text: $typed).focused($typing)
                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.asciiCapable)
                .opacity(0.01).frame(width: 1, height: 1)
                .accessibilityHidden(true)   // VoiceOver found an unnamed 1 pt field; the Teclado button is the way in
                .onChange(of: typed) { old, new in forward(old: old, new: new) }
                .onSubmit { send(["type": .string("key"), "key": .string("Return")]); typed = KeyboardCatcher.idle; typing = true }
        }
        .safeAreaInset(edge: .bottom) { if !sideways { bar } }
        .safeAreaInset(edge: .trailing) { if sideways { sideBar } }
        .turnsWithPhone("computer")
        // A zoom made for the other shape no longer fits the picture: start from the whole screen again.
        .onChange(of: sideways) { zoom = 1; pan = .zero }
        .navigationTitle(botName.map { "Tela de \($0)" } ?? "Computador dos Bots")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.black, for: .navigationBar)
        // Always dark, whatever the app's theme: in the light one the title was black on black and "Assumir" came
        // out as the lightest button (review, 31/10). The app's own theme (set at the root) wins over the
        // .preferredColorScheme below, so the colours here are told directly, as the Mac's notch island does.
        // (A bar only takes a colour scheme while its background shows: black on this black page.)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(.dark, for: .navigationBar)
        .environment(\.colorScheme, .dark)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { help = true } label: { Image(systemName: "questionmark") }.accessibilityLabel("Como usar o computador")
                Menu {
                    // In a menu it is a checked item: the system's own style, not the app's switch.
                    Toggle(isOn: $trackpad) { Label("Modo trackpad", systemImage: "cursorarrow.motionlines") }.toggleStyle(.automatic)
                    if trackpad {
                        Button { pointer = CGPoint(x: 0.5, y: 0.5); withAnimation(Motion.snappy) { zoom = 1; pan = .zero }; movePointer(force: true) } label: { Label("Recentralizar o ponteiro", systemImage: "scope") }
                    }
                    if ScreenPiP.supported {
                        // Like Cua's live view: the screen keeps showing in a small window while you use other apps.
                        Button { pip.toggle() } label: { Label(pip.active ? "Fechar a janelinha" : "Ver numa janelinha", systemImage: "pip.enter") }
                            .disabled(image == nil)
                    }
                    Divider()
                    Button(role: .destructive) { confirmRestart = true } label: { Label("Reiniciar o computador", systemImage: "arrow.clockwise") }
                } label: { Image(systemName: "ellipsis") }
                .accessibilityLabel("Mais")
            }
        }
        .sheet(isPresented: $help) { ComputerHelp().presentationDetents([.medium, .large]) }
        .confirmationDialog("Reiniciar o computador dos Bots?", isPresented: $confirmRestart, titleVisibility: .visible) {
            Button("Reiniciar") {
                image = nil; control = false; off = true
                Task { await model.store.screenSend("restart", [:]) }
            }
        } message: { Text("Use se a tela ou o teclado travarem. O que um Bot estiver fazendo nele para; os arquivos continuam.") }
        .task {
            for await f in model.store.screenFrames() {
                if let clip = f.clipboard { copied(clip); continue }
                if let p = f.pointer { if p.botId == botId || botId == nil { buddy = p }; continue }
                control = f.control; together = f.together; off = f.off; none = f.none
                asleep = f.none && f.asleep
                if f.full { full = true; waking = false } else if !f.none { full = false; waking = false }
                if let s = f.stats { stats = s }
                if f.none { image = nil }
                if let data = f.jpeg, let ui = UIImage(data: data) { image = ui; pip.show(ui); lastWord = .now; stalled = false }
                else if f.off || f.none { lastWord = .now; stalled = false }
                // botd says the screen didn't come up: the "não respondeu" state, not "dormindo".
                if f.error != nil { stalled = true }
            }
        }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                stalled = !off && !none && Date().timeIntervalSince(lastWord) > 20
            }
        }
        // "I'm looking": botd only sends pictures while someone is.
        .task {
            while !Task.isCancelled {
                await model.store.screenSend("watch", botId.map { ["bot_id": .string($0)] } ?? [:])
                try? await Task.sleep(for: .seconds(5))
            }
        }
        .onDisappear {
            // Its invisible field gives the keyboard back: kept, it followed you into the chat with nothing to type in,
            // didn't close by dragging and came back after a tap (Alex, 14/11, after typing a password on Theo's screen).
            typing = false; keyboard = false
            if hands { Task { await model.store.screenSend("input", ["type": .string("control"), "on": .bool(false)]) } }
        }
        // Leaving the app hands the computer back too: the Bot stayed stuck waiting for a phone in a pocket.
        .onChange(of: scenePhase) { _, phase in if phase == .background, hands { setControl(false) } }
        .preferredColorScheme(.dark)
    }

    // MARK: the screen

    /// The zoomed picture moves only as far as it sticks out of the view: it could be dragged off the screen,
    /// with nothing left to bring it back but zooming out (review, 09/11).
    private func clampedPan(_ p: CGSize, zoom: CGFloat, fit: CGSize, box: CGSize) -> CGSize {
        let mx = max(0, (fit.width * zoom - box.width) / 2), my = max(0, (fit.height * zoom - box.height) / 2)
        return CGSize(width: min(mx, max(-mx, p.width)), height: min(my, max(-my, p.height)))
    }

    /// The 0, 1 or 2 of what the screen shows: the picture, the mascot waking it, or a status. It cross-fades between them.
    private var screenPhase: Int { image != nil ? 0 : !stalled && (!none && !off || none && waking) ? 1 : 2 }

    private func touchSurface(_ fit: CGSize, in box: CGSize) -> some View {
        TouchSurface(trackpad: trackpad, zoomed: zoom > 1,
                     onTap: { p in trackpad ? click() : click(at: p) },
                     onDoubleTap: { p in send(point("doubleclick", trackpad ? pointer : p)) },
                     onRightClick: { p in send(point("rightclick", trackpad ? pointer : p)) },
                     onHold: { phase, p, d in hold(phase, p, d, in: fit) },
                     onDrag: { from, to in drag(from, to) },
                     onPointer: { d in nudge(d, in: fit) },
                     onPointerEnd: { movePointer(force: true) },
                     onScroll: { dx, dy in scroll(dx, dy) },
                     onPinch: { k in
                         let z = min(4, max(1, zoom * k))
                         zoom = z
                         // Back at 1×, the picture settles in the middle (it snapped); zooming out, it stays inside the view.
                         if z == 1 { if pan != .zero { withAnimation(Motion.snappy) { pan = .zero } } }
                         else { pan = clampedPan(pan, zoom: z, fit: fit, box: box) }
                     },
                     onPan: { d in if zoom > 1 { pan = clampedPan(CGSize(width: pan.width + d.width, height: pan.height + d.height), zoom: zoom, fit: fit, box: box) } })
    }

    /// "Acordar": botd switches the Bot's own screen on (as a click on its sleeping card on the Mac);
    /// the pictures come with the next "watch".
    private func wake() {
        guard let botId else { return }
        waking = true; full = false
        Task {
            await model.store.screenSend("wake", ["bot_id": .string(botId)])
            try? await Task.sleep(for: .seconds(2))
            await model.store.screenSend("watch", ["bot_id": .string(botId)])
            try? await Task.sleep(for: .seconds(20))
            waking = false
        }
    }

    /// "Tentar de novo": ask now (botd starts the Bot's screen again when it isn't running).
    private func retry() {
        lastWord = .now; stalled = false
        Task { await model.store.screenSend("watch", botId.map { ["bot_id": .string($0)] } ?? [:]) }
    }

    @ViewBuilder private var screen: some View {
        if let image {
            GeometryReader { geo in
                let fit = fitted(image.size, in: geo.size)
                ZStack {
                    Image(uiImage: image).resizable().interpolation(.medium).frame(width: fit.width, height: fit.height)
                    // While you only watch: with your hands on it, the pointer is yours.
                    if !hands, let id = buddy?.botId {
                        ScreenBuddyLayer(pointer: buddy, seed: model.bots[id]?.avatarSeed ?? id, mascotSize: 26)
                            .frame(width: fit.width, height: fit.height)
                    }
                    if hands && trackpad {
                        // The Mac's pointer (Alex, 31/10): black arrow, white edge, its tip right on the point.
                        MacPointer().frame(width: 14, height: 21)
                            .shadow(color: .black.opacity(0.35), radius: 1.5, y: 1)
                            .position(x: pointer.x * fit.width + 7, y: pointer.y * fit.height + 10.5)
                            .frame(width: fit.width, height: fit.height)
                            .allowsHitTesting(false)
                    }
                }
                .frame(width: fit.width, height: fit.height)
                .overlay { if hands && !trackpad { touchSurface(fit, in: geo.size) } }
                .overlay(RoundedRectangle(cornerRadius: 2).stroke(hands ? Color.accent : .clear, lineWidth: 2))
                .opacity(stalled ? 0.55 : 1)
                .overlay(alignment: .top) {
                    if stalled {
                        Label("Sem conexão", systemImage: "wifi.slash").textStyle(.small).foregroundStyle(.white)
                            .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
                            .background(Capsule().fill(.black.opacity(0.7))).padding(.top, Space.sm)
                    }
                }
                .scaleEffect(zoom).offset(pan)
                .frame(width: geo.size.width, height: geo.size.height)
                .clipped()
                // A trackpad is the whole black area too, not only the picture (Alex, 31/10).
                .overlay { if hands && trackpad { touchSurface(fit, in: geo.size) } }
            }
            .accessibilityLabel(hands ? "Tela do computador. Toque para clicar." : "Tela do computador, ao vivo")
        } else if !stalled && (!none && !off || none && waking) {
            // The screen turning on, as on the Mac (Alex, 28/10): the Bot's mascot and colour, not a spinner.
            ScreenWaking(seed: botId.flatMap { model.bots[$0]?.avatarSeed } ?? "bots",
                         label: botName.map { "Abrindo a tela de \($0)…" } ?? "Abrindo a tela…")
                .environment(\.colorScheme, .dark)
        } else {
            VStack(spacing: Space.md) {
                if none { Image(systemName: "display").font(.system(size: 32)) }
                else if off { Image(systemName: "moon.zzz").font(.system(size: 32)) }
                else if stalled { Image(systemName: "exclamationmark.triangle").font(.system(size: 32)) }
                else { ProgressView().tint(.white) }
                Text(status).textStyle(.small).multilineTextAlignment(.center)
                if stalled && !none && !off {
                    Button("Tentar de novo", action: retry).buttonStyle(CardButtonStyle(.outline))
                }
                if none && asleep && botId != nil {
                    Button(waking ? "Acordando…" : "Acordar", action: wake).buttonStyle(CardButtonStyle(.outline)).disabled(waking)
                }
            }
            .foregroundStyle(.white.opacity(0.7)).padding(Space.xl)
        }
    }

    private var status: String {
        if none && full { return "Nenhuma tela livre agora: todas as telas ligadas estão com Bots trabalhando. Tente de novo daqui a pouco." }
        if none && asleep { return "\(botName ?? "Este Bot") está descansando. A tela dele liga quando ele trabalha, ou quando você o acorda." }
        if none { return "\(botName ?? "Este Bot") não está usando o computador agora. Quando começar, a tela dele aparece aqui." }
        if off { return "O computador está dormindo. Ele acorda quando um Bot precisar dele." }
        if stalled { return "A tela de \(botName ?? "este Bot") não respondeu. O computador está ligado; tente de novo em instantes." }
        return "Conectando…"
    }

    // MARK: the bar

    private var bar: some View {
        VStack(spacing: Space.sm) {
            // Like the original's: who has the screen now.
            Label(control ? "Você está no controle" : together ? "Você e o Bot, juntos: ele continua trabalhando" : "Assistindo · assuma o controle ou mexa junto",
                  systemImage: control ? "hand.point.up.left.fill" : together ? "person.2.fill" : "eye")
                .textStyle(.small).foregroundStyle(.white.opacity(0.75))
            if let stats { Text(stats.line).textStyle(.caption).foregroundStyle(.white.opacity(0.5)).monospacedDigit() }
            buttons
        }
        .padding(.horizontal, Space.lg).padding(.vertical, Space.sm)
    }

    /// Sideways: only the buttons, one under the other (they say who has the screen: Assumir or Terminei).
    /// A set width, since the buttons fill whatever they're given; it scrolls when large text makes the
    /// column taller than the phone.
    private var sideBar: some View {
        ViewThatFits(in: .vertical) {
            buttons.padding(.vertical, Space.sm)
            ScrollView { buttons.padding(.vertical, Space.sm) }.scrollIndicators(.hidden)
        }
        .frame(width: min(sideWidth, 260))
        .padding(.horizontal, Space.sm)
    }

    /// The circle, Assumir and Mexer junto in one row; at accessibility text sizes (they no longer fit
    /// side by side) and in the side column, one under the other.
    private var buttons: some View {
        let layout = sideways || typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Space.sm)) : AnyLayout(HStackLayout(spacing: Space.md))
        return layout {
            if hands {
                round("keyboard", "Teclado") { typing.toggle(); keyboard = typing }
                Button(together ? "Parar" : "Terminei") { let handBack = control; setControl(false); if handBack { dismiss() } }
                    .buttonStyle(CardButtonStyle(.primary))
                    .accessibilityHint("Devolve o computador para o Bot")
                Menu {
                    Button { pasteFromPhone() } label: { Label("Colar do telefone", systemImage: "doc.on.clipboard") }
                    Button { send(["type": .string("key"), "key": .string("ctrl+c")]); send(["type": .string("copy")]) } label: { Label("Copiar para o telefone", systemImage: "iphone.and.arrow.forward") }
                    // The keyboard shortcuts a computer has and the phone's keyboard doesn't (Pessoa1).
                    Section("Atalhos") {
                        ForEach(Self.shortcuts, id: \.key) { s in
                            Button { send(["type": .string("key"), "key": .string(s.key)]) } label: { Label(s.title, systemImage: s.symbol) }
                        }
                    }
                } label: { roundLabel("doc.on.clipboard") }
                .accessibilityLabel("Área de transferência")
            } else {
                // Always in sight: watching, it wasn't there and people thought the phone had no keyboard
                // (Alex, 21/10). A tap takes control and opens it.
                round("keyboard", "Teclado") { setControl(true); typing = true; keyboard = true }
                    .disabled(off || image == nil)
                Button { setControl(true) } label: { Label("Assumir", systemImage: "hand.raised") }
                    .buttonStyle(CardButtonStyle(.primary))
                    .disabled(off || image == nil)
                Button { setControl(true, together: true) } label: { Label("Mexer junto", systemImage: "person.2") }
                    .buttonStyle(CardButtonStyle(.outline))
                    .disabled(off || image == nil)
                    .accessibilityHint("Você mexe na tela e o Bot continua trabalhando")
            }
        }
        // Taking the screen (or handing it back) swaps the buttons with a fade, not a cut.
        .animation(.easeOut(duration: Motion.base), value: hands)
    }

    private func round(_ symbol: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { roundLabel(symbol) }.buttonStyle(.plain).accessibilityLabel(label)
    }
    private func roundLabel(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.system(size: 18, weight: .medium)).foregroundStyle(.white)
            .frame(width: 48, height: 48).glassSurface(Circle())
    }

    // MARK: input

    private func fitted(_ size: CGSize, in box: CGSize) -> CGSize {
        guard size.width > 0, size.height > 0 else { return box }
        let k = min(box.width / size.width, box.height / size.height)
        return CGSize(width: size.width * k, height: size.height * k)
    }

    private func point(_ type: String, _ p: CGPoint) -> [String: JSONValue] { ["type": .string(type), "x": .number(p.x), "y": .number(p.y)] }

    private func click(at p: CGPoint? = nil) {
        Haptics.light()
        let at = p ?? pointer
        if p != nil { pointer = at }
        send(point("tap", at))
    }

    /// A finger held on the screen holds the mouse button (Alex, 31/10): moving it drags, lifting it lets go.
    private func hold(_ phase: TouchSurface.HoldPhase, _ p: CGPoint, _ d: CGSize, in fit: CGSize) {
        switch phase {
        case .down:
            if !trackpad { pointer = p }
            send(point("down", pointer))
        case .move:
            if trackpad { nudge(d, in: fit) } else { pointer = p; movePointer() }
        case .up:
            if !trackpad { pointer = p }
            send(point("up", pointer))
        }
    }

    private func drag(_ from: CGPoint, _ to: CGPoint) {
        guard !trackpad else { return }
        send(["type": .string("drag"), "x": .number(from.x), "y": .number(from.y), "x2": .number(to.x), "y2": .number(to.y)])
        pointer = to
    }

    /// Trackpad: the finger moves the pointer by how far it went, a little faster than the finger.
    private func nudge(_ d: CGSize, in fit: CGSize) {
        pointer.x = min(1, max(0, pointer.x + d.width / fit.width * 1.4 / zoom))
        pointer.y = min(1, max(0, pointer.y + d.height / fit.height * 1.4 / zoom))
        movePointer()
    }
    @State private var lastMove = Date.distantPast
    /// force: the finger lifted (or Recentralizar): always send where it ended.
    private func movePointer(force: Bool = false) {
        guard force || Date().timeIntervalSince(lastMove) > 0.05 else { return }
        lastMove = .now
        send(point("move", pointer))
    }

    @State private var scrollRest = CGSize.zero
    private func scroll(_ dx: CGFloat, _ dy: CGFloat) {
        // About 28 points of finger travel per wheel step, keeping the rest for the next move.
        scrollRest.width += dx; scrollRest.height += dy
        let sx = Int(scrollRest.width / 28), sy = Int(scrollRest.height / 28)
        guard sx != 0 || sy != 0 else { return }
        scrollRest.width -= CGFloat(sx) * 28; scrollRest.height -= CGFloat(sy) * 28
        send(["type": .string("scroll"), "dx": .number(Double(-sx)), "dy": .number(Double(-sy)), "x": .number(pointer.x), "y": .number(pointer.y)])
    }

    /// What you type on the invisible field: new letters go as text, a deleted one as Backspace.
    private func forward(old: String, new: String) {
        guard new != KeyboardCatcher.idle else { return }
        if new.count < KeyboardCatcher.idle.count {
            send(["type": .string("key"), "key": .string("BackSpace")])
        } else if new.hasPrefix(KeyboardCatcher.idle) {
            let added = String(new.dropFirst(KeyboardCatcher.idle.count))
            if !added.isEmpty { send(["type": .string("text"), "text": .string(added)]) }
        }
        typed = KeyboardCatcher.idle
    }

    private func pasteFromPhone() {
        guard let text = UIPasteboard.general.string, !text.isEmpty else { show("A área de transferência do telefone está vazia"); return }
        send(["type": .string("paste"), "text": .string(text)])
        show("Colado no computador")
    }

    private func copied(_ text: String) {
        if text.isEmpty { show("Nada copiado no computador"); return }
        UIPasteboard.general.string = text
        Haptics.success()
        show("Copiado para o telefone")
    }

    private func show(_ text: String) {
        withAnimation(Motion.snappy) { note = text }
        Task { try? await Task.sleep(for: .seconds(2)); withAnimation(Motion.snappy) { if note == text { note = nil } } }
    }

    private func setControl(_ on: Bool, together alongside: Bool = false) {
        control = on && !alongside
        together = on && alongside
        if !on { typing = false }
        Haptics.light()
        send(["type": .string("control"), "on": .bool(on), "together": .bool(alongside)])
    }

    /// Each one a key botd accepts (KEYS in botd/src/screen-relay.ts).
    static let shortcuts: [(title: String, key: String, symbol: String)] = [
        ("Selecionar tudo", "ctrl+a", "selection.pin.in.out"),
        ("Recortar", "ctrl+x", "scissors"),
        ("Desfazer", "ctrl+z", "arrow.uturn.backward"),
        ("Refazer", "ctrl+shift+z", "arrow.uturn.forward"),
        ("Procurar na página", "ctrl+f", "magnifyingglass"),
        ("Barra de endereço", "ctrl+l", "link"),
        ("Nova aba", "ctrl+t", "plus.square.on.square"),
        ("Fechar aba", "ctrl+w", "xmark.square"),
        ("Voltar", "alt+Left", "chevron.backward"),
        ("Recarregar", "ctrl+r", "arrow.clockwise"),
    ]

    private func send(_ payload: [String: JSONValue]) {
        Task { await model.store.screenSend("input", payload) }
    }
}

/// The invisible field always holds this, so Backspace has something to delete.
private enum KeyboardCatcher { static let idle = "\u{200B}\u{200B}" }

/// "Usando o computador": what each gesture does, like the original's help.
private struct ComputerHelp: View {
    @Environment(\.dismiss) private var dismiss
    private let groups: [(String, [(String, String, String)])] = [
        ("Movimentação", [
            ("hand.draw", "Rolar", "Arraste com dois dedos."),
            ("cursorarrow.click", "Clicar e arrastar", "Toque para clicar onde você tocou. Um dedo arrasta. Segure o dedo para segurar o botão do mouse: mexa sem soltar para arrastar e solte para largar."),
            ("contextualmenu.and.cursorarrow", "Clique com o botão direito", "Toque com dois dedos."),
            ("plus.magnifyingglass", "Aumentar o zoom", "Pince para dar zoom. Com zoom, dois dedos movem a tela em vez de rolar."),
        ]),
        ("Digitação e área de transferência", [
            ("keyboard", "Digitar", "Toque no botão do teclado na barra de baixo."),
            ("doc.on.clipboard", "Copiar e colar", "No botão da área de transferência: Colar do telefone, Copiar para o telefone e atalhos como desfazer, nova aba e voltar."),
        ]),
        ("Quando um ponteiro é mais fácil", [
            ("cursorarrow.motionlines", "Modo trackpad", "No menu ···. Um dedo move o ponteiro; toque para clicar ali, toque duas vezes para um clique duplo, segure para segurar o botão (e arrastar) e toque com dois dedos para o botão direito. Se o ponteiro sumir, Recentralizar aparece no mesmo menu."),
        ]),
        ("Devolvendo o controle", [
            ("arrow.uturn.backward", "Terminei", "Toque em Terminei quando acabar. Sair desta tela faz o mesmo."),
        ]),
    ]

    var body: some View {
        NavigationStack {
            List {
                ForEach(groups, id: \.0) { g in
                    Section(g.0) {
                        ForEach(g.1, id: \.1) { item in
                            HStack(alignment: .top, spacing: Space.md) {
                                Image(systemName: item.0).font(.system(size: 17)).foregroundStyle(Color.textMuted).frame(width: 26)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.1).fontWeight(.semibold).foregroundStyle(Color.text)
                                    Text(item.2).textStyle(.small).foregroundStyle(Color.textMuted)
                                }
                            }
                            .padding(.vertical, Space.xxs)
                        }
                    }
                }
            }
            .settingsPage()
            .navigationTitle("Usando o computador").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Fechar") } }
        }
    }
}

/// The fingers on the screen, through UIKit's recognizers (two-finger scroll and pinch need them).
/// Points come back as 0…1 of the view.
private struct TouchSurface: UIViewRepresentable {
    let trackpad: Bool
    /// Zoomed in, two fingers move the picture instead of scrolling the page.
    let zoomed: Bool
    let onTap: (CGPoint) -> Void
    let onDoubleTap: (CGPoint) -> Void
    enum HoldPhase { case down, move, up }
    let onRightClick: (CGPoint) -> Void
    /// Held: down where the finger is, then where it goes (and how far since the last time), then up.
    let onHold: (HoldPhase, CGPoint, CGSize) -> Void
    let onDrag: (CGPoint, CGPoint) -> Void
    let onPointer: (CGSize) -> Void
    let onPointerEnd: () -> Void
    let onScroll: (CGFloat, CGFloat) -> Void
    let onPinch: (CGFloat) -> Void
    let onPan: (CGSize) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UIView {
        let v = UIView(); v.backgroundColor = .clear
        let c = context.coordinator
        let double = UITapGestureRecognizer(target: c, action: #selector(Coordinator.doubleTap(_:))); double.numberOfTapsRequired = 2
        let tap = UITapGestureRecognizer(target: c, action: #selector(Coordinator.tap(_:))); tap.require(toFail: double)
        let hold = UILongPressGestureRecognizer(target: c, action: #selector(Coordinator.hold(_:))); hold.minimumPressDuration = 0.4
        // Two fingers tapping: the right click (holding one finger holds the left button).
        let twoTap = UITapGestureRecognizer(target: c, action: #selector(Coordinator.twoTap(_:))); twoTap.numberOfTouchesRequired = 2
        let one = UIPanGestureRecognizer(target: c, action: #selector(Coordinator.one(_:))); one.maximumNumberOfTouches = 1
        let two = UIPanGestureRecognizer(target: c, action: #selector(Coordinator.two(_:))); two.minimumNumberOfTouches = 2
        let pinch = UIPinchGestureRecognizer(target: c, action: #selector(Coordinator.pinch(_:)))
        for g in [double, tap, twoTap, hold, one, two, pinch] as [UIGestureRecognizer] { g.delegate = c; v.addGestureRecognizer(g) }
        return v
    }
    func updateUIView(_ v: UIView, context: Context) { context.coordinator.parent = self }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var parent: TouchSurface
        private var start: CGPoint = .zero
        private var last: CGPoint = .zero
        init(_ p: TouchSurface) { parent = p }

        private func unit(_ p: CGPoint, _ v: UIView?) -> CGPoint {
            guard let v, v.bounds.width > 0 else { return .zero }
            return CGPoint(x: min(1, max(0, p.x / v.bounds.width)), y: min(1, max(0, p.y / v.bounds.height)))
        }
        @objc func tap(_ g: UITapGestureRecognizer) { parent.onTap(unit(g.location(in: g.view), g.view)) }
        @objc func twoTap(_ g: UITapGestureRecognizer) {
            Haptics.medium()   // obeys Ajustes › Retorno tátil (the raw generator didn't)
            parent.onRightClick(unit(g.location(in: g.view), g.view))
        }
        @objc func doubleTap(_ g: UITapGestureRecognizer) { parent.onDoubleTap(unit(g.location(in: g.view), g.view)) }
        @objc func hold(_ g: UILongPressGestureRecognizer) {
            let p = g.location(in: g.view), at = unit(p, g.view)
            switch g.state {
            case .began:
                Haptics.medium()
                last = p
                parent.onHold(.down, at, .zero)
            case .changed:
                parent.onHold(.move, at, CGSize(width: p.x - last.x, height: p.y - last.y))
                last = p
            case .ended, .cancelled, .failed: parent.onHold(.up, at, .zero)
            default: break
            }
        }
        @objc func one(_ g: UIPanGestureRecognizer) {
            let p = g.location(in: g.view)
            switch g.state {
            case .began: start = p; last = p
            case .changed:
                if parent.trackpad { parent.onPointer(CGSize(width: p.x - last.x, height: p.y - last.y)) }
                last = p
            case .ended: if parent.trackpad { parent.onPointerEnd() } else { parent.onDrag(unit(start, g.view), unit(p, g.view)) }
            default: break
            }
        }
        @objc func two(_ g: UIPanGestureRecognizer) {
            let p = g.translation(in: g.view)
            g.setTranslation(.zero, in: g.view)
            if parent.zoomed { parent.onPan(CGSize(width: p.x, height: p.y)) } else { parent.onScroll(p.x, p.y) }
        }
        @objc func pinch(_ g: UIPinchGestureRecognizer) {
            parent.onPinch(g.scale)
            g.scale = 1
        }
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            (g is UIPinchGestureRecognizer && other is UIPanGestureRecognizer) || (other is UIPinchGestureRecognizer && g is UIPanGestureRecognizer)
        }
    }
}

/// The Mac's arrow pointer, drawn: black, with a white edge (the tip is the shape's top left corner).
private struct MacPointer: View {
    var body: some View {
        ZStack {
            Arrow().fill(.white)
            Arrow().inset(1.6).fill(.black)
        }
    }
    struct Arrow: Shape {
        var amount: CGFloat = 0
        func inset(_ by: CGFloat) -> Arrow { Arrow(amount: by) }
        func path(in r: CGRect) -> Path {
            // The arrow on a 14 × 21 grid, scaled to the frame; inset pulls every point toward the middle.
            let pts: [CGPoint] = [(0, 0), (0, 17.5), (3.8, 13.9), (6.4, 20.4), (10.2, 18.9), (7.4, 12.6), (12.4, 12.6)].map { CGPoint(x: $0.0, y: $0.1) }
            let c = CGPoint(x: 4.6, y: 11)
            var p = Path()
            for (i, q) in pts.enumerated() {
                let dx = c.x - q.x, dy = c.y - q.y, d = max(0.001, (dx * dx + dy * dy).squareRoot())
                let pt = CGPoint(x: (q.x + dx / d * amount) / 14 * r.width, y: (q.y + dy / d * amount) / 21 * r.height)
                if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
            }
            p.closeSubpath()
            return p
        }
    }
}
