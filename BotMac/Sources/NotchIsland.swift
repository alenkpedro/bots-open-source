// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import AppKit
import BotKitUI

/// A ilha no recorte da tela do MacBook: some quando nada acontece; com um Bot trabalhando ou
/// esperando você, abraça o recorte com o mascote de um lado e a contagem do outro. Com o mouse em
/// cima, abre com os pedidos (Permitir/Negar, as opções de uma pergunta) e quem está trabalhando,
/// sem trazer a janela do app. Ou, no modo "Só os mascotes" (como o Codenotch, ideia de um
/// testador), só os mascotes de quem está ativo ao lado do recorte, rebolando; o mouse num deles
/// abre o cartão daquele Bot. Em telas sem recorte (externas), só se você ligar. Ajustes › Avisos.
@MainActor final class NotchIsland {
    static let shared = NotchIsland()
    static let modeKey = "islandMode", externalKey = "islandExternal", edgeKey = "islandEdge"
    /// The main screen without a notch (an external monitor as the main one) gets one drawn in the menu
    /// bar's middle, and the island works there as on a MacBook (Alex, 22/10). Off: just the handle.
    static let imaginaryKey = "islandImaginaryNotch"

    enum Mode: String, CaseIterable { case off, island, mascots, side
        var label: String { switch self { case .off: "Desligado"; case .island: "Ilha no recorte"; case .mascots: "Mascotes no recorte"; case .side: "Mascotes na lateral" } }
        static var current: Mode { Mode(rawValue: UserDefaults.standard.string(forKey: modeKey) ?? "") ?? .island }
    }

    private weak var model: AppModel?
    private var panels: [CGDirectDisplayID: IslandPanel] = [:]
    /// When the mouse came onto (or left) each screen's island: the peek waits 0.3 s either way.
    private var enteredAt: [CGDirectDisplayID: Date] = [:], leftAt: [CGDirectDisplayID: Date] = [:]
    private var timer: Timer?
    private var slowPoll = false
    private let state = IslandState()

    func start(_ model: AppModel) {
        guard self.model == nil else { return }
        self.model = model
        UserDefaults.standard.register(defaults: [Self.modeKey: Mode.island.rawValue, Self.externalKey: false, Self.edgeKey: "right", Self.imaginaryKey: true])
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { NotchIsland.shared.rebuild() }
        }
        // Only its own settings: any default changing (opening a chat saves "lastConversation") rebuilt the island
        // on every chat switch (Alex, 22/10: switching chats went to 70–80% of the CPU).
        NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated {
                let now = NotchIsland.settingsNow()
                guard now != NotchIsland.shared.lastSettings else { return }
                NotchIsland.shared.lastSettings = now
                NotchIsland.shared.rebuild()
            }
        }
        lastSettings = Self.settingsNow()
        rebuild()
        watch()
        // Mascotes na lateral: hold ⌥ and drag the column along its edge (like Codenotch). Each edge
        // remembers where it was left (Self.sideTop).
        NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp]) { event in
            MainActor.assumeIsolated { NotchIsland.shared.drag(event) ? nil : event }
        }
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { _ in
            MainActor.assumeIsolated { NotchIsland.shared.clickedElsewhere() }
        }
    }

    /// The island's own settings as last applied, to tell its changes from any other default's.
    fileprivate var lastSettings: [String] = []
    fileprivate static func settingsNow() -> [String] {
        let d = UserDefaults.standard
        return [modeKey, externalKey, edgeKey, imaginaryKey].map { String(describing: d.object(forKey: $0) ?? "") }
    }

    private var dragFrom: (mouse: CGFloat, top: CGFloat)?

    /// A ⌥-drag on the side column moves it; true when the event was used for that.
    private func drag(_ event: NSEvent) -> Bool {
        guard state.mode == .side, let panel = event.window as? IslandPanel ?? (dragFrom != nil ? panels.values.first { $0.isVisible } : nil),
              let screen = panel.screen else { return false }
        let mouse = NSEvent.mouseLocation.y
        switch event.type {
        case .leftMouseDown:
            guard event.modifierFlags.contains(.option) else { return false }
            dragFrom = (mouse, Self.sideTop(on: screen, left: state.leftEdge))
            return true
        case .leftMouseDragged:
            guard let from = dragFrom else { return false }
            let top = min(screen.frame.maxY - 4, max(screen.frame.minY + 80, from.top + mouse - from.mouse))
            UserDefaults.standard.set((top - screen.frame.minY) / screen.frame.height, forKey: Self.sideTopKey(left: state.leftEdge))
            panel.fit()
            return true
        case .leftMouseUp:
            guard dragFrom != nil else { return false }
            dragFrom = nil
            return true
        default: return false
        }
    }

    static func sideTopKey(left: Bool) -> String { "islandSideTop." + (left ? "left" : "right") }
    /// Where the side column's top is on this screen: where you left it on that edge, or a little above the middle.
    static func sideTop(on screen: NSScreen, left: Bool) -> CGFloat {
        let saved = UserDefaults.standard.double(forKey: sideTopKey(left: left))
        return saved > 0 ? screen.frame.minY + saved * screen.frame.height : screen.frame.midY + 140
    }
    /// "Voltar ao meio" in Ajustes.
    static func recenter() {
        for left in [true, false] { UserDefaults.standard.removeObject(forKey: sideTopKey(left: left)) }
    }

    /// One panel per screen that should have it: those with a notch, and the others if you asked.
    private func rebuild() {
        guard let model else { return }
        let mode = Mode.current, external = UserDefaults.standard.bool(forKey: Self.externalKey)
        let imaginary = UserDefaults.standard.bool(forKey: Self.imaginaryKey)
        let on = mode != .off
        let left = UserDefaults.standard.string(forKey: Self.edgeKey) == "left"
        if state.mode != mode || state.leftEdge != left { state.mode = mode; state.leftEdge = left; state.open = nil; state.hoverBot = nil }
        var keep = Set<CGDirectDisplayID>()
        for screen in NSScreen.screens {
            // On the side, on the main screen (or all of them, with external screens on).
            // The main screen is the one with the menu bar (the first); without a notch it may get one drawn.
            let drawn = imaginary && mode != .side && screen.notch == nil && screen == NSScreen.screens.first
            let wanted = mode == .side ? (screen == NSScreen.main || external) : (screen.notch != nil || drawn || external)
            guard let id = screen.displayID, on, wanted else { continue }
            keep.insert(id)
            if panels[id] == nil { panels[id] = IslandPanel(screen: screen, model: model, state: state) }
            panels[id]?.place(on: screen, imaginaryNotch: drawn)
        }
        for (id, p) in panels where !keep.contains(id) { p.orderOut(nil); panels[id] = nil }
        refresh()
    }

    /// Shown only with something to show; follows the model without polling it.
    private func watch() {
        withObservationTracking { _ = self.model.map(IslandState.hasActivity) } onChange: {
            Task { @MainActor in NotchIsland.shared.refresh(); NotchIsland.shared.watch() }
        }
    }

    /// Who was working on the last look: one that stopped (and isn't waiting on you) just finished.
    private var wasWorking = Set<String>()

    private func refresh() {
        if let model {
            let now = Set(IslandState.working(model).map(\.botId)), waits = Set(model.waitingForYou.compactMap(\.message.authorBotId))
            for id in wasWorking.subtracting(now).subtracting(waits) { state.done[id] = Date() }
            wasWorking = now
            if !state.done.isEmpty { DispatchQueue.main.asyncAfter(deadline: .now() + 3.1) { NotchIsland.shared.refresh() } }
            state.done = state.done.filter { Date().timeIntervalSince($0.value) < 3 }
        }
        // The island stays up at rest (the notch's size, or a small handle without one) so you can open it
        // and talk to a Bot any time, as with Better Clicky; the mascots only show with someone active.
        let busy = (model.map(IslandState.hasActivity) ?? false) || !state.done.isEmpty || state.mode == .island || state.mode == .mascots || state.mode == .side
        for p in panels.values { if busy { p.orderFrontRegardless(); p.fit() } else { p.orderOut(nil); state.open = nil } }
        // The mouse, a few times a second, only while the island is up: hover in a panel that isn't
        // key isn't reliable, and this costs nothing when it's hidden.
        if busy, timer == nil { schedulePoll(slow: false) }
        else if !busy { timer?.invalidate(); timer = nil }
    }

    /// 12.5 times a second near the island, 4 when the mouse is far from it and nothing is open: the
    /// island is up all day, and a fast poll kept the Mac awake the whole time (audit, 13/11). Opening
    /// still needs the mouse to rest 0.3 s on it, so the slower check far away isn't felt.
    private func schedulePoll(slow: Bool) {
        timer?.invalidate()
        slowPoll = slow
        let t = Timer.scheduledTimer(withTimeInterval: slow ? 0.25 : 0.08, repeats: true) { _ in MainActor.assumeIsolated { NotchIsland.shared.track() } }
        t.tolerance = slow ? 0.05 : 0.02
        timer = t
    }

    private func track() {
        #if DEBUG
        // `-islandOpen YES`: open on the first screen and stay open, for screenshots.
        if UserDefaults.standard.bool(forKey: "islandOpen") {
            if state.open == nil {
                state.open = panels.keys.sorted().first
                if state.mode == .mascots || state.mode == .side, let model { state.hoverBot = IslandState.shownBots(model)[safe: UserDefaults.standard.integer(forKey: "islandPage")] }
                // `-islandDetail YES`: the peek with the first request open.
                if UserDefaults.standard.bool(forKey: "islandDetail"), let model { state.detail = model.waitingForYou.first?.message.authorBotId }
                // `-islandChat pixel`: the peek with that Bot's chat open.
                if let id = UserDefaults.standard.string(forKey: "islandChat") { state.chat = id; if state.mode == .side { state.hoverBot = id } }
                panels.values.forEach { $0.setStage(open: true); $0.fit() }
            }
            return
        }
        #endif
        let mouse = NSEvent.mouseLocation
        let far = state.open == nil && panels.values.allSatisfy { !$0.isVisible || !$0.frame.insetBy(dx: -200, dy: -200).contains(mouse) }
        if far != slowPoll { schedulePoll(slow: far) }
        if state.mode == .mascots || state.mode == .side { trackMascots(mouse); return }
        // Like Better Clicky's peek: it opens once the mouse rests on the island 0.3 s (not as it passes
        // by on the way to the menu bar), and closes 0.3 s after it leaves (a slip past the edge is forgiven).
        for (id, p) in panels where p.isVisible {
            let inside = p.islandRect.insetBy(dx: -4, dy: -4).contains(mouse)
            // The stage is bigger than the island: outside what's drawn, clicks go to whatever is below.
            let ignore = !inside && !(p.isKeyWindow && p.islandRect.insetBy(dx: -40, dy: -40).contains(mouse))
            if p.ignoresMouseEvents != ignore { p.ignoresMouseEvents = ignore }
            if inside { leftAt[id] = nil; if enteredAt[id] == nil { enteredAt[id] = Date() } } else { enteredAt[id] = nil; if leftAt[id] == nil { leftAt[id] = Date() } }
            if inside, state.open != id, Date().timeIntervalSince(enteredAt[id] ?? .now) >= 0.3 {
                p.setStage(open: true)
                state.open = id; state.detail = nil; state.chat = nil; p.fit(); NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
            } else if !inside, state.open == id, Date().timeIntervalSince(leftAt[id] ?? .now) >= 0.3,
                      !p.isKeyWindow || !p.islandRect.insetBy(dx: -40, dy: -40).contains(mouse) {
                state.open = nil; state.detail = nil; state.chat = nil; p.fit(); p.resignKey()
                p.setStage(open: false)
            }
        }
    }
}

extension NotchIsland {
    /// Só os mascotes: which mascot the mouse is on (by its place in the row), and the card stays
    /// open while the mouse is on it.
    fileprivate func trackMascots(_ mouse: NSPoint) {
        guard let model else { return }
        let bots = IslandState.shownBots(model)
        if state.mode == .side { trackSide(mouse, bots: bots); return }
        for (id, p) in panels where p.isVisible {
            let step = IslandView.mascotStep, along = CGFloat(bots.count) * step + 12
            let row = (state.notches[id]?.height ?? 24)
            let inRow = mouse.y >= p.frame.maxY - row && mouse.y <= p.frame.maxY + 2 && mouse.x >= p.frame.minX && mouse.x <= p.frame.minX + along - 6
            let i = Int((mouse.x - p.frame.minX - 6) / step)
            if inRow, !bots.isEmpty {
                let i = min(bots.count - 1, max(0, i))
                if state.open != id || state.hoverBot != bots[i] {
                    state.open = id; state.hoverBot = bots[i]; p.fit()
                    NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
                }
            } else if state.open == id, !p.frame.insetBy(dx: -6, dy: -6).contains(mouse) {
                state.open = nil; state.hoverBot = nil; p.fit(); p.resignKey()
            }
        }
    }
}

extension NotchIsland {
    /// Mascotes na lateral: a click on a Bot opens its conversation in the bubble, with a field to answer
    /// right there, the app staying where it is (as OpenBot does; Alex, 14/11). The panel takes the
    /// keyboard without bringing Bots forward (it never activates the app).
    func talk(_ botId: String, on screen: CGDirectDisplayID) {
        state.open = screen; state.hoverBot = botId; state.chat = botId
        panels[screen]?.makeKey()
        NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
    }
    /// Back to the Bot's bubble (Esc, or the chevron): the keyboard goes back to whatever had it.
    func endTalk() {
        state.chat = nil
        for p in panels.values where p.isKeyWindow { p.resignKey() }
    }
    /// A click in another app while a conversation is open on the side folds it away.
    fileprivate func clickedElsewhere() {
        guard state.mode == .side, state.chat != nil else { return }
        let mouse = NSEvent.mouseLocation
        guard !panels.values.contains(where: { $0.isVisible && $0.frame.contains(mouse) }) else { return }
        state.chat = nil; state.open = nil; state.hoverBot = nil
        for p in panels.values { p.resignKey(); p.fit() }
    }

    /// Mascotes na lateral, like Codenotch: folded to a pill on the edge until the mouse comes near it (a
    /// band of 34 pt around: a 10 pt sliver is a fiddly target); open, the Bot under the mouse gets its
    /// bubble; it folds back 0.3 s after the mouse leaves the column and the bubble.
    fileprivate func trackSide(_ mouse: NSPoint, bots: [String]) {
        for (id, p) in panels where p.isVisible {
            let open = state.open == id
            let width = open ? IslandView.columnWidth : IslandView.pillWidth
            let colX = state.leftEdge ? p.frame.minX : p.frame.maxX - width
            if !open {
                let pill = CGRect(x: colX, y: p.frame.maxY - IslandView.pillHeight, width: width, height: IslandView.pillHeight).insetBy(dx: -34, dy: -34)
                if pill.contains(mouse), !bots.isEmpty {
                    state.open = id; state.hoverBot = nil; leftAt[id] = nil; p.fit()
                    NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
                }
                continue
            }
            let top = p.frame.maxY - IslandView.sideInset, column = CGFloat(bots.count) * IslandView.sideStep
            let onColumn = mouse.x >= colX - 2 && mouse.x <= colX + width + 2 && mouse.y <= p.frame.maxY && mouse.y >= p.frame.minY
            if onColumn || p.frame.insetBy(dx: -8, dy: -8).contains(mouse) { leftAt[id] = nil } else if leftAt[id] == nil { leftAt[id] = Date() }
            // A conversation open (a Bot clicked) stays on that Bot: passing over the others doesn't switch it.
            if state.chat == nil, onColumn, mouse.y <= top, mouse.y >= top - column, !bots.isEmpty {
                let i = min(bots.count - 1, max(0, Int((top - mouse.y) / IslandView.sideStep)))
                if state.hoverBot != bots[i] { state.hoverBot = bots[i]; p.fit(); NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now) }
            }
            if let left = leftAt[id], Date().timeIntervalSince(left) >= 0.3, !p.isKeyWindow {
                state.open = nil; state.hoverBot = nil; state.chat = nil; p.fit(); p.resignKey()
            }
        }
    }
}

/// Which island is open (by screen), shared by the panels' views.
@Observable final class IslandState {
    var open: CGDirectDisplayID?
    var mode: NotchIsland.Mode = .island
    /// Mascotes na lateral: on the left edge instead of the right.
    var leftEdge = false
    /// Só os mascotes: the Bot whose card is open (the mascot under the mouse).
    var hoverBot: String?
    /// Each screen's notch (or menu bar strip), observed: the view redraws when its screen is known.
    var notches: [CGDirectDisplayID: CGSize] = [:]
    /// The Bot whose request is open in the island's peek (its Permitir/Negar), nil for the list.
    var detail: String?
    /// The Bot whose chat is open in the peek (its last messages and a field to answer), nil for the list.
    var chat: String?
    /// Bots that just finished: the island says "Concluída" with a check for 3 s (as Better Clicky does).
    var done: [String: Date] = [:]
    /// Pulled in when one finishes; cleared by the timer.
    @MainActor static func justDone(_ state: IslandState) -> [String] {
        state.done.filter { Date().timeIntervalSince($0.value) < 3 }.sorted { $0.value > $1.value }.map(\.key)
    }

    /// The Bots to show as mascots: who waits for you first, then who works, each once.
    @MainActor static func activeBots(_ model: AppModel) -> [String] {
        var seen = Set<String>()
        return (model.waitingForYou.compactMap(\.message.authorBotId) + working(model).map(\.botId)).filter { model.bots[$0] != nil && seen.insert($0).inserted }
    }
    /// The mascots the side and notch modes show: always some, like Codenotch's (they vanished with
    /// nobody working; Alex, 22/10). Who waits or works first, then your main Bot and the latest, up to 5.
    @MainActor static func shownBots(_ model: AppModel) -> [String] {
        var seen = Set<String>()
        let rest = model.sidebar.filter { !$0.isGroup && !$0.bot.hidden }.map(\.bot.id)
            .sorted { ($0 == model.primaryBotId ? 0 : 1) < ($1 == model.primaryBotId ? 0 : 1) }
        return Array((activeBots(model) + rest).filter { model.bots[$0] != nil && seen.insert($0).inserted }.prefix(5))
    }
    @MainActor static func hasActivity(_ model: AppModel) -> Bool { !model.waitingForYou.isEmpty || !working(model).isEmpty }
    /// The Bots working now, longest first (a Bot's own first run, its hello, doesn't count).
    @MainActor static func working(_ model: AppModel) -> [Run] {
        model.runs.values.filter { $0.status == "running" && $0.intro != true && model.bots[$0.botId] != nil && !model.waitingForTeamRead($0) }
            .sorted { ($0.startedAt ?? $0.createdAt) < ($1.startedAt ?? $1.createdAt) }
    }
}

/// The window itself: borderless, above the menu bar, on every Space and over full-screen apps,
/// and it never brings the app forward. It sizes itself to what the island shows, so the menu bar
/// around it stays clickable.
final class IslandPanel: NSPanel {
    private var screenID: CGDirectDisplayID = 0
    private var notch: CGSize = .zero
    private var top: CGFloat = 0
    private var hosting: NSView?
    private weak var state: IslandState?

    @MainActor init(screen: NSScreen, model: AppModel, state: IslandState) {
        super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        isFloatingPanel = true
        level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
        collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        backgroundColor = .clear
        isOpaque = false
        hasShadow = false
        becomesKeyOnlyIfNeeded = true
        isMovable = false
        screenID = screen.displayID ?? 0
        self.state = state
        // The view says when its size changes, and the window follows at once. Measuring it right after a
        // change (fit) sometimes caught the old size: the open island drew 250 pt off to the right in a
        // window still closed-sized, the mouse on it counted as outside, and it closed and opened by
        // itself (Alex's video, 22/10).
        var resized: (CGSize) -> Void = { _ in }
        let view = IslandView(screenID: screenID, onSize: { resized($0) })
            .environment(model).environment(state)
            .environment(\.colorScheme, .dark)   // black like the notch, in any appearance
            .calmMotion()
        let host = NSHostingView(rootView: view)
        hosting = host
        // The view sits in a plain box the window clips: on the notch it keeps the stage's size whatever
        // the window's, so the window changing size never moves what's drawn. Laid out again with the new
        // window size, the mascot jumped left for a frame and a dark box flashed as the island opened
        // (Alex's video, 22/10).
        let box = NSView()
        host.autoresizingMask = [.width, .height]   // the side and notch mascots: the view follows the window
        box.addSubview(host)
        contentView = box
        // After each resize, before it's drawn. (Not an override of setFrame: the side mode resizes through
        // animator(), whose proxy reached the override and crashed the app; 22/10.)
        NotificationCenter.default.addObserver(forName: NSWindow.didResizeNotification, object: self, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.placeHosting() }
        }
        resized = { [weak self] size in
            guard let self, size.width > 0, size.height > 0 else { return }
            self.resize(size)
        }
    }

    override var canBecomeKey: Bool { true }   // a typed answer to a question

    /// On the notch: stage-sized, its top middle at the window's top middle. Elsewhere: the whole window.
    private func placeHosting() {
        guard let hosting, let box = contentView else { return }
        let w = frame.width, h = frame.height
        let island = state?.mode == .island
        hosting.autoresizingMask = island ? [] : [.width, .height]   // the stage keeps its size; elsewhere it follows
        let target = island
            ? CGRect(x: ((w - Self.stage.width) / 2).rounded(), y: h - Self.stage.height, width: Self.stage.width, height: Self.stage.height)
            : box.bounds
        if hosting.frame != target { hosting.frame = target }
    }
    override var canBecomeMain: Bool { false }

    /// Ilha no recorte: the window doesn't change size. It's a fixed, clear frame hanging from the top, and
    /// only what's drawn in it grows and shrinks (clear pixels let clicks through to the menu bar). Resizing
    /// the window with the content made it jump and flash a ghost of the open panel (Alex's video, 22/10).
    static let stage = CGSize(width: 640, height: 900)
    /// What the island draws now, in screen points: where the mouse counts as on it.
    private(set) var islandRect: CGRect = .zero
    /// The stage is tall only while the island is open (or opening); closed, it's just the island's size,
    /// so the middle of the screen below isn't under a clear window (the tips over a reaction, "quem
    /// reagiu", stopped showing under it; Alex 22/10).
    private var stageOpen = false

    @MainActor func setStage(open: Bool) {
        guard state?.mode == .island, stageOpen != open else { return }
        if open {
            stageOpen = true
            if let screen = NSScreen.screens.first(where: { $0.displayID == screenID }) { placeStage(on: screen) }
        } else {
            // After the close has played out (the panel fades), not before: it would be cut off mid-fade.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
                guard let self, self.state?.open != self.screenID else { return }
                self.stageOpen = false
                if let screen = NSScreen.screens.first(where: { $0.displayID == self.screenID }) { self.placeStage(on: screen) }
            }
        }
    }

    @MainActor private func placeStage(on screen: NSScreen) {
        let mid = screen.notchMidX
        let size = stageOpen ? Self.stage : CGSize(width: max(islandRect.width, 40).rounded(.up) + 8, height: max(islandRect.height, 24).rounded(.up) + 4)
        let stage = CGRect(x: (mid - size.width / 2).rounded(), y: top - size.height, width: size.width, height: size.height)
        if frame != stage { setFrame(stage, display: true) }
    }

    /// A MacBook's notch, for the one drawn on a main screen without it (wide as a 14" one, as tall as the menu bar).
    static let imaginaryNotchWidth: CGFloat = 185

    @MainActor func place(on screen: NSScreen, imaginaryNotch: Bool = false) {
        let menuBar = max(24, screen.frame.maxY - screen.visibleFrame.maxY)
        notch = screen.notch ?? CGSize(width: imaginaryNotch ? Self.imaginaryNotchWidth : 0, height: menuBar)
        top = screen.frame.maxY
        state?.notches[screenID] = notch
        // The closed island's size first: a window of size zero never lays its view out.
        if frame.width == 0 { resize(CGSize(width: notch.width + 2 * IslandView.wing + 24, height: notch.height)) }
        fit()
    }

    /// As big as what the island shows now (asked of the view itself, after SwiftUI has caught up;
    /// asked again a few times while the view isn't laid out yet).
    @MainActor func fit(tries: Int = 5) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let size = self.hosting?.fittingSize, size.width > 0, size.height > 0 else {
                if tries > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.fit(tries: tries - 1) } }
                return
            }
            self.resize(size)
        }
    }

    /// Centered on the notch, hanging from the top of the screen (the mascots start right after it).
    @MainActor private func resize(_ size: CGSize) {
        guard let screen = NSScreen.screens.first(where: { $0.displayID == screenID }) else { return }
        if state?.mode == .island {
            let mid = screen.notchMidX
            islandRect = CGRect(x: mid - size.width / 2, y: top - size.height, width: size.width, height: size.height)
            placeStage(on: screen)
            return
        }
        if state?.mode == .side {
            // Pinned to the screen's edge, its top a little above the middle; the card opens inward.
            let x = state?.leftEdge == true ? screen.frame.minX : screen.frame.maxX - size.width
            let columnTop = NotchIsland.sideTop(on: screen, left: state?.leftEdge == true)
            let target = CGRect(x: x.rounded(), y: (columnTop - size.height).rounded(), width: size.width.rounded(.up), height: size.height.rounded(.up))
            guard isVisible, frame.width > 0, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { setFrame(target, display: true); return }
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.3
                ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1)
                animator().setFrame(target, display: true)
            }
            return
        }
        let x = state?.mode == .mascots ? screen.notchMidX + notch.width / 2 + 6 : screen.notchMidX - size.width / 2
        let target = CGRect(x: x.rounded(), y: (top - size.height).rounded(), width: size.width.rounded(.up), height: size.height.rounded(.up))
        // The island grows from the notch with the content's spring (Better Clicky's curve), not in one jump.
        guard state?.mode == .island, isVisible, frame.width > 0, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { setFrame(target, display: true); return }
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.26
            ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1)
            animator().setFrame(target, display: true)
        }
    }
}

struct IslandView: View {
    @Environment(AppModel.self) private var model
    @Environment(IslandState.self) private var state
    /// Reduzir movimento: things fade instead of growing or sliding in, and the lights stop breathing.
    @Environment(\.accessibilityReduceMotion) private var reduce
    let screenID: CGDirectDisplayID
    /// Its own size, every time it changes (IslandPanel follows it).
    var onSize: (CGSize) -> Void = { _ in }
    /// Which of the waiting requests is in front (one at a time, like the iPhone's island).
    #if DEBUG
    @State private var page = UserDefaults.standard.integer(forKey: "islandPage")   // `-islandPage 1`, for screenshots
    #else
    @State private var page = 0
    #endif
    @State private var reply = ""
    static let wing: CGFloat = 60
    static let openWidth: CGFloat = 400
    static let mascotStep: CGFloat = 28
    static let columnWidth: CGFloat = 64
    /// The side column: a Bot every `sideStep` (ring, name, gap), below a flare of `sideFlare` and some room.
    static let sideStep: CGFloat = 70, sideFlare: CGFloat = 26, sideInset: CGFloat = 26 + 14
    /// Folded, Codenotch's pill: a black tab on the edge, 10 × 79 pt.
    static let pillWidth: CGFloat = 10, pillHeight: CGFloat = 79

    var body: some View {
        Group {
            switch state.mode {
            case .mascots: mascots
            case .side: side
            default: island
            }
        }
        .fixedSize()
        .onGeometryChange(for: CGSize.self) { $0.size } action: { onSize($0) }
        // While the window catches up, what's drawn stays where the window will be (from the top's middle).
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: state.mode == .side ? (state.leftEdge ? .topLeading : .topTrailing) : state.mode == .mascots ? .topLeading : .top)
    }

    // MARK: mascotes na lateral (como o Codenotch)

    /// Codenotch's column: black, held to the screen's edge and flaring into it above and below; each Bot
    /// in a ring (blue turning while it works, amber breathing while it waits on you), its name below.
    /// The mouse on one opens a black bubble beside it, its tail pointing at that Bot.
    private var side: some View {
        Group {
            if state.open == screenID { sideOpen.transition(.pop(scale: 0.6, anchor: state.leftEdge ? .leading : .trailing, reduce: reduce)) }
            else { pill.transition(.opacity) }
        }
        // Codenotch's unfold: a slower spring, with a little overshoot.
        .motion(.spring(response: 0.62, dampingFraction: 0.72), value: state.open)
    }

    /// Folded: the pill against the edge, see-through glass like Codenotch's (its default, Liquid Glass;
    /// Alex, 22/10: "mais transparente"), with a thin line of the state's color in it (amber when someone
    /// waits on you, blue while they work).
    private var pill: some View {
        // At rest (it stays up now, like Codenotch's), a quiet grey line instead of the working blue.
        let resting = model.waitingForYou.isEmpty && IslandState.working(model).isEmpty
        let tint = !model.waitingForYou.isEmpty ? Color.warning : resting ? Color(white: 0.55) : Self.workingTint
        let shape = UnevenRoundedRectangle(topLeadingRadius: state.leftEdge ? 0 : 6, bottomLeadingRadius: state.leftEdge ? 0 : 6,
                                           bottomTrailingRadius: state.leftEdge ? 6 : 0, topTrailingRadius: state.leftEdge ? 6 : 0, style: .continuous)
        return PillGlass(shape: shape)
            .overlay {
                Capsule().fill(tint).frame(width: 3, height: 30).shadow(color: tint.opacity(0.8), radius: 3)
                    .phaseAnimator(reduce ? [1.0] : [0.55, 1.0]) { v, o in v.opacity(model.waitingForYou.isEmpty ? 1 : o) } animation: { _ in .easeInOut(duration: 1.1) }
            }
            .frame(width: Self.pillWidth, height: Self.pillHeight)
            .accessibilityLabel(!model.waitingForYou.isEmpty ? "Bots esperando você" : resting ? "Bots. Passe o mouse para ver" : "Bots trabalhando")
    }

    private var sideOpen: some View {
        let waiting = model.waitingForYou, working = IslandState.working(model)
        let bots = IslandState.shownBots(model)
        let column = VStack(spacing: 0) {
            ForEach(Array(bots.enumerated()), id: \.element) { n, id in
                let waits = waiting.contains { $0.message.authorBotId == id }
                let idle = !waits && !working.contains { $0.botId == id }
                VStack(spacing: 5) {
                    BotRing(seed: model.bots[id]?.avatarSeed ?? "x", waiting: waits, lifted: state.hoverBot == id && state.open == screenID, idle: idle)
                    Text(model.bots[id]?.name ?? "Bot").font(.system(size: 11, weight: .semibold)).foregroundStyle(.white)
                        .lineLimit(1).minimumScaleFactor(0.8).frame(width: Self.columnWidth - 10)
                }
                .frame(height: Self.sideStep)
                // Each one comes in a moment after the one above, as Codenotch's rings do.
                .transition(.pop(scale: 0.8, reduce: reduce).animation(Motion.adaptive(.spring(response: 0.48, dampingFraction: 0.8), reduce: reduce).delay(min(Double(n) * 0.045, 0.18))))
                .contentShape(Rectangle())
                .onTapGesture { NotchIsland.shared.talk(id, on: screenID) }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(model.bots[id]?.name ?? "Bot") \(waits ? "esperando você" : idle ? "livre" : "trabalhando")")
                .accessibilityHint("Abre a conversa aqui")
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { NotchIsland.shared.talk(id, on: screenID) }
            }
        }
        .padding(.top, Self.sideInset).padding(.bottom, Self.sideFlare + 10)
        .frame(width: Self.columnWidth)
        .background(SideColumn(flare: Self.sideFlare, corner: 24).fill(.black).scaleEffect(x: state.leftEdge ? -1 : 1))
        // The bubble lines up with the hovered Bot: its tail at that Bot's ring.
        let index = state.hoverBot.flatMap { bots.firstIndex(of: $0) } ?? 0
        // A conversation is taller than a bubble: it hangs from the column's top (so it never runs off the
        // bottom of the screen) and its tail moves down to the Bot instead.
        let chatting = state.chat != nil && state.chat == state.hoverBot
        let top = Self.sideInset - 14 + (chatting ? 0 : CGFloat(index) * Self.sideStep)
        let tail = 34 + (chatting ? CGFloat(index) * Self.sideStep : 0)
        return HStack(alignment: .top, spacing: 2) {
            if !state.leftEdge { bubble(waiting: waiting, working: working, tailOnRight: true, tail: tail).padding(.top, top) }
            column
            if state.leftEdge { bubble(waiting: waiting, working: working, tailOnRight: false, tail: tail).padding(.top, top) }
        }
        .fixedSize()
        .motion(Motion.spring, value: state.hoverBot)
        .motion(Motion.spring, value: state.open)
        .motion(Motion.spring, value: state.chat)
    }

    /// The hovered Bot's bubble, Codenotch's: black, round, a tail toward the column.
    @ViewBuilder private func bubble(waiting: [AppModel.Waiting], working: [Run], tailOnRight: Bool, tail: CGFloat) -> some View {
        if state.open == screenID, let id = state.hoverBot {
            HStack(alignment: .top, spacing: 0) {
                if !tailOnRight { BubbleTail().fill(.black).frame(width: 12, height: 22).scaleEffect(x: -1).padding(.top, tail) }
                Group {
                    if state.chat == id {
                        // Clicked: the conversation itself, answered from here (as OpenBot's notch does).
                        IslandChat(botId: id, back: { NotchIsland.shared.endTalk() }, open: { openApp($0) }, focus: true)
                            .transition(.opacity)
                    } else {
                        VStack(alignment: .leading, spacing: 12) {
                            if let w = waiting.first(where: { $0.message.authorBotId == id }) { request(w, index: 0, of: 1, working: []) }
                            else if working.contains(where: { $0.botId == id }) { workingList(working.filter { $0.botId == id }) }
                            else { idleLine(id) }
                            replyHint(id)
                        }
                        .transition(.opacity)
                    }
                }
                .padding(16).frame(width: state.chat == id ? 360 : 320)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.black))
                if tailOnRight { BubbleTail().fill(.black).frame(width: 12, height: 22).padding(.top, tail) }
            }
            .transition(.pop(scale: 0.94, anchor: tailOnRight ? .trailing : .leading, reduce: reduce))
        }
    }

    /// Under a Bot's bubble: what looks like the chat's field; a click opens the conversation with the cursor in it.
    private func replyHint(_ id: String) -> some View {
        Button { NotchIsland.shared.talk(id, on: screenID) } label: {
            HStack(spacing: 6) {
                Text("Responder a \(model.bots[id]?.name ?? "o Bot")…").font(.system(size: 13)).foregroundStyle(.white.opacity(0.45)).lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "text.bubble").font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.45))
            }
            .padding(.horizontal, 14).frame(height: 34)
            .background(Capsule().fill(.white.opacity(0.08)))
            .contentShape(Capsule())
        }
        .buttonStyle(IslandPress())
        .accessibilityLabel("Responder a \(model.bots[id]?.name ?? "o Bot")")
    }

    /// A Bot with nothing on: who it is and that it's free (the side and notch mascots show them too now).
    private func idleLine(_ id: String) -> some View {
        let bot = model.bots[id]
        return VStack(alignment: .leading, spacing: 4) {
            Text(bot?.name ?? "Bot").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
            Text(bot?.label.flatMap { $0.isEmpty ? nil : "\($0) · livre" } ?? "Livre").font(.system(size: 13)).foregroundStyle(.white.opacity(0.6))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: só os mascotes

    private var mascots: some View {
        let n = state.notches[screenID] ?? CGSize(width: 0, height: 24)
        let waiting = model.waitingForYou, working = IslandState.working(model)
        let bots = IslandState.shownBots(model)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: Self.mascotStep - 22) {
                ForEach(bots, id: \.self) { id in
                    let waits = waiting.contains { $0.message.authorBotId == id }
                    let idle = !waits && !working.contains { $0.botId == id }
                    DancingMascot(seed: model.bots[id]?.avatarSeed ?? "x", waiting: waits, lifted: state.hoverBot == id && state.open == screenID, idle: idle)
                        .frame(width: 22, height: n.height)
                        .accessibilityLabel("\(model.bots[id]?.name ?? "Bot") \(waits ? "esperando você" : idle ? "livre" : "trabalhando")")
                }
            }
            .padding(.leading, 6)
            if state.open == screenID, let id = state.hoverBot {
                Group {
                    if let w = waiting.first(where: { $0.message.authorBotId == id }) { request(w, index: 0, of: 1, working: []) }
                    else if working.contains(where: { $0.botId == id }) { workingList(working.filter { $0.botId == id }) }
                    else { idleLine(id) }
                }
                .padding(16).frame(width: 340)
                .background(RoundedRectangle(cornerRadius: 26, style: .continuous).fill(.black))
                .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).stroke(.white.opacity(0.08)))
                .transition(.pop(scale: 0.94, anchor: .topLeading, reduce: reduce))
            }
        }
        .fixedSize()
        .motion(Motion.spring, value: state.hoverBot)
        .motion(Motion.spring, value: state.open)
    }

    // MARK: a ilha (como a espiadinha do Better Clicky)

    static let ear: CGFloat = 10
    /// The states' colors, from Better Clicky: working blue, finished green; waiting on you is the app's amber.
    // The iPhone island's colours (BotActivity: W.working, green; amber waiting), not a blue of its own (Alex, 22/10).
    static let workingTint = Color(red: 0.20, green: 0.82, blue: 0.48), doneTint = Color(red: 0.20, green: 0.82, blue: 0.48)

    /// A black block hanging from the top of the screen, square up there and round below.
    private func block(_ radius: CGFloat) -> UnevenRoundedRectangle {
        UnevenRoundedRectangle(topLeadingRadius: 0, bottomLeadingRadius: radius, bottomTrailingRadius: radius, topTrailingRadius: 0, style: .continuous)
    }

    @ViewBuilder private var island: some View {
        let open = state.open == screenID
        let waiting = model.waitingForYou, working = IslandState.working(model), done = IslandState.justDone(state)
        // Without a notch (an external screen), just the handle, whatever is going on; it opens the same.
        let noNotch = (state.notches[screenID]?.width ?? 0) == 0
        // With a notch (real or drawn), the closed island is always the same block, quiet when nobody's at
        // work (Alex, 22/10: "sempre deste tamanho"; the bare notch looked empty).
        let idle = !open && noNotch
        ZStack(alignment: .top) {
            if open { peek(waiting: waiting, working: working, done: done).transition(.opacity) }
            else if idle { rest.transition(.opacity) }
            else { compact(waiting: waiting, working: working, done: done).transition(.opacity) }
        }
        // The ears: the block's top corners curve into the screen's edge, as if it came out of it. Block and
        // ears are one shape with one fill, so the state's glow runs into the right ear (Better Clicky's; a
        // separate ear in a flat color broke the gradient at the edge, Alex 22/10).
        .padding(.horizontal, idle ? 0 : Self.ear)
        .background { if !idle { islandFill(open: open, tint: stateTint(waiting: waiting, working: working, done: done)) } }
        .clipShape(IslandShape(ear: idle ? 0 : Self.ear, radius: idle ? 0 : open ? 22 : min(12, (state.notches[screenID]?.height ?? 24) * 0.42)))
        .fixedSize()
        .motion(Motion.spring, value: open)
        .motion(Motion.spring, value: state.detail)
        .motion(Motion.spring, value: state.chat)
        .motion(Motion.spring, value: page)
        .animation(.easeInOut(duration: 0.5), value: step(working))
        .onChange(of: waiting.count) { _, n in if page >= n { page = max(0, n - 1) } }
    }

    /// The handle's color: grey at rest, the state's color while a Bot works or waits on you.
    private var handleTint: Color {
        let waiting = model.waitingForYou, working = IslandState.working(model), done = IslandState.justDone(state)
        return waiting.isEmpty && working.isEmpty && done.isEmpty ? Color(white: 0.32).opacity(0.75) : stateTint(waiting: waiting, working: working, done: done).opacity(0.9)
    }

    /// At rest: just the notch (black on black, invisible), or a small grey handle on a screen without one.
    @ViewBuilder private var rest: some View {
        let n = state.notches[screenID] ?? CGSize(width: 0, height: 24)
        if n.width > 0 {
            block(10).fill(.black).frame(width: n.width, height: n.height)
        } else {
            // A target you can find with the mouse (fully clear pixels get no hover), drawn as a short handle.
            Color.white.opacity(0.001).frame(width: 140, height: n.height)
                .overlay(alignment: .top) {
                    Capsule().fill(handleTint).overlay(Capsule().stroke(.black.opacity(0.35)))
                        .frame(width: 60, height: 7).padding(.top, 4)
                }
        }
    }

    /// Closed: the notch with who's at work beside it, and a light that says how it's going.
    private func compact(waiting: [AppModel.Waiting], working: [Run], done: [String]) -> some View {
        let n = state.notches[screenID] ?? CGSize(width: 0, height: 24)
        let resting = waiting.isEmpty && working.isEmpty && done.isEmpty
        // At rest, your main Bot, blinking; at work, who's working or waiting.
        let ids = resting ? [model.primaryBot?.id].compactMap { $0 } : IslandState.activeBots(model) + done.filter { !IslandState.activeBots(model).contains($0) }
        let tint = stateTint(waiting: waiting, working: working, done: done)
        return HStack(spacing: 0) {
            HStack(spacing: -8) {
                ForEach(Array(ids.prefix(3)), id: \.self) { id in
                    Mascot(seed: model.bots[id]?.avatarSeed ?? "x", size: 22, blinks: resting, busy: !resting && waiting.isEmpty && done.isEmpty)
                        .background(Circle().fill(.black).padding(-1.5))
                }
            }
            .padding(.leading, 14)
            Spacer(minLength: n.width)
            indicator(waiting: waiting, working: working, done: done, tint: tint).padding(.trailing, 14)
        }
        // Always this size, whatever it shows (Alex, 22/10: it changed with the count and moved around).
        .frame(width: n.width + 2 * 56, height: n.height)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(!waiting.isEmpty ? (waiting.count == 1 ? "1 pedido esperando você" : "\(waiting.count) pedidos esperando você")
                            : !working.isEmpty ? "\(working.count) trabalhando" : resting ? "Bots. Passe o mouse para falar com eles." : "Concluída")
    }

    private func stateTint(waiting: [AppModel.Waiting], working: [Run], done: [String]) -> Color {
        !waiting.isEmpty ? Color.warning : !working.isEmpty ? Self.tint(for: step(working)) : !done.isEmpty ? Self.doneTint : Self.restTint
    }

    /// What the Bot that moved last is doing now (its last step), for the island's color and the sign in its ring.
    private func step(_ working: [Run]) -> MascotProp? {
        guard let run = working.max(by: { ($0.startedAt ?? $0.createdAt) < ($1.startedAt ?? $1.createdAt) }) else { return nil }
        return model.activityProp(run, in: run.conversationId)
    }

    /// The island takes the color of the step (Cue's notch activity indicator, Alex 29/10), the same size always:
    /// reading or searching blue, commands and the computer violet, apps and messages teal, a picture pink,
    /// writing and the rest the working green.
    static func tint(for step: MascotProp?) -> Color {
        switch step {
        case .search, .read: Color(red: 0.36, green: 0.62, blue: 1.0)
        case .terminal, .computer: Color(red: 0.70, green: 0.52, blue: 1.0)
        case .app, .message: Color(red: 0.25, green: 0.82, blue: 0.80)
        case .picture: Color(red: 1.0, green: 0.45, blue: 0.70)
        default: workingTint
        }
    }

    static func symbol(for step: MascotProp?) -> String? {
        switch step {
        case .search: "magnifyingglass"
        case .read: "doc.text"
        case .write: "pencil"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .computer: "cursorarrow"
        case .terminal: "terminal"
        case .app: "square.grid.2x2"
        case .message: "bubble.left"
        case .picture: "paintbrush.pointed"
        case nil: nil
        }
    }
    /// Nobody at work: a quiet grey light, almost no glow.
    static let restTint = Color(white: 0.55)
    /// Black, with the state's glow at the right end while closed (behind the light, and into the ear).
    private func islandFill(open: Bool, tint: Color) -> some View {
        ZStack {
            Color.black
            if !open { RadialGradient(colors: [tint.opacity(tint == Self.restTint ? 0.12 : 0.55), .clear], center: .trailing, startRadius: 0, endRadius: 64 + Self.ear) }
        }
    }

    /// Right of the notch: amber breathing with the count (waiting on you), the green ring (working), a green check (done).
    @ViewBuilder private func indicator(waiting: [AppModel.Waiting], working: [Run], done: [String], tint: Color) -> some View {
        Group {
            if !waiting.isEmpty {
                HStack(spacing: 5) {
                    Circle().fill(tint).frame(width: 7, height: 7)
                        .phaseAnimator(reduce ? [true] : [false, true]) { v, on in v.opacity(on ? 1 : 0.45) } animation: { _ in .easeInOut(duration: 1.1) }
                    if waiting.count > 1 { Text("\(waiting.count)").monospacedDigit() }
                }
                .font(.system(size: 13, weight: .semibold)).foregroundStyle(tint)
            } else if !working.isEmpty {
                // The iPhone island's loading ring: an arc going round a faint track (Alex, 22/10).
                LoadingRing(tint: tint).frame(width: 15, height: 15)
                    // Inside the ring, what kind of step it is (a magnifier, a terminal, a pencil).
                    .overlay {
                        if let symbol = Self.symbol(for: step(working)) {
                            Image(systemName: symbol).font(.system(size: 6.5, weight: .bold)).foregroundStyle(tint)
                                .contentTransition(.symbolEffect(.replace))
                        }
                    }
            } else if !done.isEmpty {
                Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(tint)
            } else {
                Circle().fill(tint.opacity(0.7)).frame(width: 5, height: 5)
            }
        }
        .frame(width: 24, height: 16)
        .shadow(color: tint.opacity(0.8), radius: 4)
    }

    // MARK: a espiadinha

    /// Open: a header under the notch, one row per Bot at work or waiting, and "Abrir o Bots".
    private func peek(waiting: [AppModel.Waiting], working: [Run], done: [String]) -> some View {
        let n = state.notches[screenID] ?? CGSize(width: 0, height: 24)
        let busy = IslandState.activeBots(model) + done.filter { !IslandState.activeBots(model).contains($0) }
        // Who's at work first, then your other Bots (the main one, then the latest you talked to), so the
        // peek is always a list of Bots to talk to (Alex, 22/10).
        let others = model.sidebar.filter { !$0.isGroup && !busy.contains($0.bot.id) && $0.bot.userId.map { $0 == model.me } ?? true }.map(\.bot.id)
        // Every Bot, and your teams under them: the list scrolls past about five (Alex, 22/10: only five showed).
        let rows = busy + others.sorted { a, b in (a == model.primaryBotId ? 0 : 1) < (b == model.primaryBotId ? 0 : 1) }
        let teams = model.flatList.filter { $0.isGroup }
        let listHeight = CGFloat(rows.count) * 65 + (teams.isEmpty ? 0 : 30 + CGFloat(teams.count) * 65)
        let detail = state.detail.flatMap { id in waiting.firstIndex { $0.message.authorBotId == id } }
        return VStack(spacing: 0) {
            HStack(spacing: 6) {
                Mascot(seed: model.primaryBot?.avatarSeed ?? "bots", size: 16)
                Text("Bots").font(.system(size: 13, weight: .semibold)).foregroundStyle(.white.opacity(0.85))
                Spacer()
                roundButton("gearshape.fill", label: "Ajustes") { model.showSettings = true; openApp(nil) }
            }
            .padding(.horizontal, 22)
            .frame(height: max(n.height, 46), alignment: .bottom)
            .padding(.bottom, 4)
            if let id = state.chat {
                IslandChat(botId: id, back: { state.chat = nil }, open: { openApp($0) })
                    .padding(.horizontal, 22).padding(.bottom, 18)
                    .transition(.slide(from: .trailing, reduce: reduce))
            } else if let i = detail {
                // A request, big, right here: Permitir/Negar without opening the app.
                VStack(alignment: .leading, spacing: 12) {
                    Button { state.detail = nil } label: {
                        Label("Todos os Bots", systemImage: "chevron.left").font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.6))
                    }
                    .buttonStyle(.plain)
                    request(waiting[i], index: 0, of: 1, working: [])
                }
                .padding(.horizontal, 22).padding(.bottom, 18)
                .transition(.slide(from: .trailing, reduce: reduce))
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        if rows.isEmpty {
                            Text("Nenhum Bot ainda.").font(.system(size: 13)).foregroundStyle(.white.opacity(0.5))
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).padding(.vertical, 10)
                        }
                        ForEach(Array(rows.enumerated()), id: \.element) { i, id in
                            if i > 0 { Rectangle().fill(.white.opacity(0.08)).frame(height: 1).padding(.leading, 66) }
                            PeekRow(botId: id, waiting: waiting.first { $0.message.authorBotId == id }, run: working.first { $0.botId == id },
                                    done: done.contains(id), open: { conv in openApp(conv) }, show: { state.detail = id }, talk: { state.chat = id })
                        }
                        if !teams.isEmpty {
                            Text("Equipes").font(.system(size: 12, weight: .semibold)).foregroundStyle(.white.opacity(0.45))
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).frame(height: 30, alignment: .bottom)
                            ForEach(Array(teams.enumerated()), id: \.element.id) { i, t in
                                if i > 0 { Rectangle().fill(.white.opacity(0.08)).frame(height: 1).padding(.leading, 66) }
                                PeekTeamRow(item: t) { openApp(t.id) }
                            }
                        }
                    }
                }
                .scrollIndicators(.never)
                .frame(height: min(max(listHeight, 44), 5 * 65 + 20))
                .padding(.horizontal, 18)
                .transition(.opacity)
                // Talk to your main Bot from here; its chat opens in the island with the answer.
                HStack(spacing: 8) {
                    if let main = model.primaryBot {
                        IslandField(placeholder: "Fale com \(main.name)…") { text in
                            if let conv = IslandChat.conversation(of: main.id, model) { model.send(text, to: conv); state.chat = main.id }
                        }
                    } else { Spacer() }
                    roundButton("macwindow", label: "Abrir o Bots") { openApp(nil) }
                }
                .padding(.horizontal, 22).frame(height: 62).padding(.bottom, 4)
            }
        }
        .frame(width: max(440, n.width + 240))
    }

    private func roundButton(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white.opacity(0.85))
                .frame(width: 30, height: 30).contentShape(Circle())
        }
        .buttonStyle(IslandPress()).accessibilityLabel(label)
    }

    // MARK: open

    /// One request, big: who asks, what, and the two buttons.
    @ViewBuilder private func request(_ w: AppModel.Waiting, index: Int, of count: Int, working: [Run]) -> some View {
        let bot = w.message.authorBotId.flatMap { model.bots[$0] }
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Mascot(seed: bot?.avatarSeed ?? "x", size: 34, blinks: true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(bot?.name ?? "Bot").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                    Text(w.kind == "approval" ? "pede sua aprovação" : w.kind == "takeover" ? "precisa das suas mãos" : "tem uma pergunta")
                        .font(.system(size: 12)).foregroundStyle(Color.warning)
                }
                Spacer(minLength: 0)
                if count > 1 { pager(index, count) }
            }
            if w.kind == "approval", let a = model.approval(for: w.message) { approval(a, w) }
            else if w.kind == "question", let q = model.question(for: w.message) { question(q, w) }
            else {
                Text(w.message.body).font(.system(size: 15, weight: .medium)).foregroundStyle(.white).lineLimit(3)
                pill("Abrir a conversa", .primary) { openApp(w.message.conversationId, at: w.message.id) }
            }
            if !working.isEmpty { workingLine(working) }
        }
    }

    @ViewBuilder private func approval(_ a: Approval, _ w: AppModel.Waiting) -> some View {
        let command = (a.payload["command"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        Text(w.message.body).font(.system(size: 15, weight: .medium)).foregroundStyle(.white).lineLimit(3).fixedSize(horizontal: false, vertical: true)
        if !command.isEmpty {
            ScrollView {
                Text(command).font(.system(size: 12, design: .monospaced)).foregroundStyle(.white.opacity(0.85))
                    .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxHeight: 84).fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white.opacity(0.08)))
            .accessibilityElement(children: .ignore).accessibilityLabel("Comando: \(command)")
        }
        // Only a command you can read here is allowed here; a dangerous one is decided in the conversation.
        HStack(spacing: 8) {
            pill("Negar", .quiet) { model.decide(a, approve: false) }
            if !command.isEmpty, !ApprovalRisk.isDangerous(command: command, title: w.message.body) {
                pill("Permitir", .go) { model.decide(a, approve: true) }
            } else {
                pill("Ver na conversa", .primary) { openApp(w.message.conversationId, at: w.message.id) }
            }
        }
    }

    @ViewBuilder private func question(_ q: Question, _ w: AppModel.Waiting) -> some View {
        Text(q.prompt.isEmpty ? w.message.body : q.prompt).font(.system(size: 15, weight: .medium)).foregroundStyle(.white).lineLimit(3).fixedSize(horizontal: false, vertical: true)
        if w.message.payload["multiple"]?.bool == true || q.options.count > 4 {
            pill("Escolher na conversa", .primary) { openApp(w.message.conversationId, at: w.message.id) }
        } else {
            VStack(spacing: 6) { ForEach(q.options, id: \.self) { o in pill(o, .quiet, leading: true) { model.answer(q, o) } } }
            if q.allowCustom || q.options.isEmpty {
                TextField("Responder…", text: $reply)
                    .textFieldStyle(.plain).font(.system(size: 13)).foregroundStyle(.white)
                    .padding(.horizontal, 14).frame(height: 36)
                    .background(Capsule().fill(.white.opacity(0.1)))
                    .onSubmit { let t = reply.trimmingCharacters(in: .whitespacesAndNewlines); if !t.isEmpty { model.answer(q, t); reply = "" } }
            }
        }
    }

    private func pager(_ index: Int, _ count: Int) -> some View {
        HStack(spacing: 2) {
            Button { page = max(0, index - 1) } label: { Image(systemName: "chevron.left").frame(width: 22, height: 22) }
                .disabled(index == 0).accessibilityLabel("Pedido anterior")
            Text("\(index + 1) de \(count)").monospacedDigit()
            Button { page = min(count - 1, index + 1) } label: { Image(systemName: "chevron.right").frame(width: 22, height: 22) }
                .disabled(index == count - 1).accessibilityLabel("Próximo pedido")
        }
        .buttonStyle(.plain).font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.6))
    }

    /// Who's working, when nothing waits on you: one row each, tap to open the chat.
    private func workingList(_ working: [Run]) -> some View {
        TimelineView(.periodic(from: .timelineAnchor, by: 30)) { ctx in
            VStack(alignment: .leading, spacing: 4) {
                ForEach(working.prefix(4)) { r in
                    if let bot = model.bots[r.botId] {
                        Button { openApp(r.conversationId) } label: {
                            HStack(spacing: 10) {
                                Mascot(seed: bot.avatarSeed, size: 28, busy: true)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(bot.name).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
                                    Text(Self.workingFor(TypingIndicator.elapsedText(r.startedAt ?? r.createdAt, ctx.date)))
                                        .font(.system(size: 12)).foregroundStyle(.white.opacity(0.55))
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(.white.opacity(0.35))
                            }
                            .padding(.vertical, 6).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                if working.count > 4 { Text("e mais \(working.count - 4)").font(.system(size: 12)).foregroundStyle(.white.opacity(0.5)) }
            }
        }
    }

    /// Under a request: the others still working, in one quiet line.
    private func workingLine(_ working: [Run]) -> some View {
        let names = working.compactMap { model.bots[$0.botId]?.name }
        return HStack(spacing: 6) {
            HStack(spacing: -6) { ForEach(working.prefix(3)) { r in Mascot(seed: model.bots[r.botId]?.avatarSeed ?? "x", size: 16) } }
            Text(names.count == 1 ? "\(names[0]) trabalhando" : "\(names[0]) e mais \(names.count - 1) trabalhando")
                .font(.system(size: 12)).foregroundStyle(.white.opacity(0.5))
        }
        .padding(.top, 2)
    }

    enum PillStyle { case go, quiet, primary }
    /// The island's buttons: tall capsules, easy to hit from the corner of an eye.
    private func pill(_ title: String, _ style: PillStyle, leading: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(2)
                .frame(maxWidth: .infinity, alignment: leading ? .leading : .center)
                .padding(.horizontal, 14).frame(minHeight: 36)
                .foregroundStyle(style == .quiet ? .white : .black)
                .background(Capsule().fill(style == .go ? Color.success : style == .primary ? .white : .white.opacity(0.14)))
                .contentShape(Capsule())
        }
        .buttonStyle(IslandPress())
    }

    /// "trabalhando há 2 min", or "trabalhando agora" under a minute (the elapsed text is empty then, and the line read
    /// "trabalhando há" with nothing after it).
    static func workingFor(_ elapsed: String) -> String {
        let t = elapsed.replacingOccurrences(of: "· ", with: "").trimmingCharacters(in: .whitespaces)
        return t.isEmpty ? "trabalhando agora" : "trabalhando há " + t
    }

    /// `at`: a request's message, so the chat opens on it instead of at the end.
    private func openApp(_ conversationId: String?, at message: String? = nil) {
        if let message { model.jumpRequest = AppModel.JumpRequest(messageId: message) }
        if let conversationId { model.selectedConversationId = conversationId }
        NSApp.activate()
        NSApp.windows.first { $0.canBecomeMain }?.makeKeyAndOrderFront(nil)
    }
}

extension NSScreen {
    var displayID: CGDirectDisplayID? { deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID }
    /// The camera notch's size, or nil on a screen without one.
    var notch: CGSize? {
        guard safeAreaInsets.top > 0, let left = auxiliaryTopLeftArea, let right = auxiliaryTopRightArea else { return nil }
        return CGSize(width: max(0, frame.width - left.width - right.width), height: safeAreaInsets.top)
    }
    /// Where the notch's middle is (the screen's middle when there's none).
    var notchMidX: CGFloat {
        guard notch != nil, let left = auxiliaryTopLeftArea, let right = auxiliaryTopRightArea else { return frame.midX }
        return (left.maxX + right.minX) / 2
    }
}
/// A mascot beside the notch: it sways while its Bot works, and hops with an amber dot when it
/// waits for you. Lifted a little when its card is open.
/// The ring the iPhone's island shows while a Bot works (BotActivity's StatusRing), turning.
private struct LoadingRing: View {
    let tint: Color
    @State private var turn = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        ZStack {
            // Drawn inside its frame: a stroke centred on the edge stuck out half its width and the island cut
            // that off, the left side of the ring flattened (Alex, 23/10).
            Circle().inset(by: 1.25).stroke(Color.white.opacity(0.15), lineWidth: 2.5)
            Circle().inset(by: 1.25).trim(from: 0, to: 0.3).stroke(tint, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(turn ? 270 : -90))
                .animation(reduce ? nil : .linear(duration: 1).repeatForever(autoreverses: false), value: turn)
        }
        .onAppear { turn = true }
    }
}

private struct DancingMascot: View {
    let seed: String
    let waiting: Bool
    let lifted: Bool
    /// Nothing on: it stands still, blinking (it only dances while it works).
    var idle = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        if idle {
            // At rest it only blinks: no animation cycling forever for nothing (the app was heavy, Alex 22/10).
            Mascot(seed: seed, size: 20, blinks: true)
                .scaleEffect(lifted ? 1.18 : 1)
                .motion(.spring(response: 0.25, dampingFraction: 0.6), value: lifted)
        } else { moving }
    }

    private var moving: some View {
        Mascot(seed: seed, size: 20, blinks: idle)
            // Reduzir movimento: one phase, upright and still (the amber dot still says it waits).
            .phaseAnimator(reduce ? [0.0] : [0.0, 1.0]) { v, t in
                v.rotationEffect(.degrees(waiting || idle || reduce ? 0 : (t == 0 ? -9 : 9)), anchor: .bottom)
                 .offset(y: waiting && !reduce ? (t == 0 ? 0 : -3) : 0)
            } animation: { _ in waiting ? .easeInOut(duration: 0.45) : .easeInOut(duration: 0.38) }
            .overlay(alignment: .topTrailing) {
                if waiting { Circle().fill(Color.warning).frame(width: 7, height: 7).overlay(Circle().stroke(.black, lineWidth: 1.5)).offset(x: 3, y: -1) }
            }
            .scaleEffect(lifted ? 1.18 : 1)
            .motion(.spring(response: 0.25, dampingFraction: 0.6), value: lifted)
    }
}

/// One Bot in the peek: its mascot with a light (green working, amber waiting), name, when, and what
/// it's doing; on hover, open its chat and pause it. A tap shows its request, or opens the chat.
private struct PeekRow: View {
    @Environment(AppModel.self) private var model
    let botId: String
    let waiting: AppModel.Waiting?
    let run: Run?
    let done: Bool
    let open: (String?) -> Void
    let show: () -> Void
    let talk: () -> Void
    @State private var hover = false

    var body: some View {
        let bot = model.bots[botId]
        let conv = waiting?.message.conversationId ?? run?.conversationId ?? model.sidebar.first { !$0.isGroup && $0.bot.id == botId }?.id
        // A tap: its request, when it waits on you; else its chat, right here in the island.
        Button { waiting != nil ? show() : talk() } label: {
            HStack(spacing: 14) {
                Mascot(seed: bot?.avatarSeed ?? "x", size: 42, blinks: true, busy: run != nil && waiting == nil)
                    .overlay(alignment: .bottomTrailing) {
                        if waiting != nil || run != nil || done {
                            Circle().fill(waiting != nil ? Color.warning : done ? IslandView.doneTint : Color(red: 0.32, green: 0.86, blue: 0.5))
                                .frame(width: 10, height: 10).overlay(Circle().stroke(.black, lineWidth: 2))
                        }
                    }
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(bot?.name ?? "Bot").font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
                        Spacer(minLength: 6)
                        if !hover { Text(when).font(.system(size: 12)).foregroundStyle(.white.opacity(0.45)) }
                    }
                    Text(status).font(.system(size: 12)).foregroundStyle(waiting != nil ? Color.warning : .white.opacity(0.5)).lineLimit(1)
                }
                if hover {
                    HStack(spacing: 2) {
                        icon("macwindow", "Abrir no Bots") { open(conv) }
                        if run != nil, bot?.paused != true { icon("pause.fill", "Pausar \(bot?.name ?? "o Bot")") { model.setPaused(botId, true) } }
                    }
                    .transition(.opacity)
                }
            }
            .padding(.horizontal, 8).frame(height: 64)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white.opacity(hover ? 0.06 : 0)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
    }

    private var when: String {
        if run != nil || done { return "Agora" }
        guard let at = waiting?.message.createdAt else { return "" }
        let m = Int(Date().timeIntervalSince(at) / 60)
        return m < 1 ? "Agora" : m < 60 ? "\(m) min" : "\(m / 60) h"
    }
    private var status: String {
        if let w = waiting { return w.kind == "approval" ? "Pede sua aprovação" : w.kind == "takeover" ? "Precisa das suas mãos" : "Tem uma pergunta para você" }
        if done { return "Concluída" }
        if let r = run { return model.activity(r, in: r.conversationId).map { $0.prefix(1).uppercased() + $0.dropFirst() + "…" } ?? "Trabalhando…" }
        // Not working: what it does (its role), to tell who to talk to.
        let bot = model.bots[botId]
        if let label = bot?.label?.trimmingCharacters(in: .whitespaces), !label.isEmpty { return label }
        return bot?.description.split(separator: "\n").first.map(String.init) ?? "Livre"
    }
    private func icon(_ symbol: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 13, weight: .semibold)).foregroundStyle(.white.opacity(0.85))
                .frame(width: 30, height: 30).background(Circle().fill(.white.opacity(0.1)))
        }
        .buttonStyle(.plain).accessibilityLabel(label)
    }
}

/// A team in the island's list: its Bots' faces, its name and its last line; a click opens it in the app.
private struct PeekTeamRow: View {
    @Environment(AppModel.self) private var model
    let item: AppModel.SidebarItem
    let open: () -> Void
    @State private var hover = false
    var body: some View {
        let faces = (item.conversation.isContainer ? model.teamAvatar(item.conversation) : item.members).prefix(2)
        Button(action: open) {
            HStack(spacing: 14) {
                ZStack(alignment: .topLeading) {
                    ForEach(Array(faces.enumerated()), id: \.offset) { i, b in
                        Mascot(seed: b.avatarSeed, size: 28).offset(x: CGFloat(i) * 14, y: CGFloat(i) * 14)
                    }
                }
                .frame(width: 42, height: 42, alignment: .topLeading)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
                    Text(item.preview).font(.system(size: 12)).foregroundStyle(.white.opacity(0.5)).lineLimit(1)
                }
                Spacer(minLength: 0)
                if item.unread { Circle().fill(Color.unread).frame(width: 8, height: 8).accessibilityLabel("Não lida") }
            }
            .padding(.horizontal, 8).frame(height: 64)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white.opacity(hover ? 0.06 : 0)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .accessibilityLabel("Abrir a equipe \(item.title)")
    }
}

/// A chat in the island: the Bot's last messages (its answer as it writes it) and a field to answer,
/// without bringing the app forward (Alex, 22/10: "deveria dar pra conversar também").
private struct IslandChat: View {
    @Environment(AppModel.self) private var model
    let botId: String
    let back: () -> Void
    let open: (String?) -> Void
    /// The cursor goes straight into the field (the side's conversation, opened by a click).
    var focus = false

    @MainActor static func conversation(of botId: String, _ model: AppModel) -> String? {
        model.sidebar.first { !$0.isGroup && $0.bot.id == botId }?.id
    }

    var body: some View {
        let bot = model.bots[botId]
        let conv = Self.conversation(of: botId, model)
        let lines = conv.map { model.thread($0).filter { $0.kind == "text" && $0.payload["hidden"] == nil && $0.callId == nil && !$0.body.isEmpty }.suffix(4) } ?? []
        let run = conv.flatMap { c in model.activeRun(botId: botId, in: c) }
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Button(action: back) { Image(systemName: "chevron.left").font(.system(size: 12, weight: .semibold)).frame(width: 22, height: 22) }
                    .buttonStyle(.plain).foregroundStyle(.white.opacity(0.6)).accessibilityLabel("Todos os Bots")
                Mascot(seed: bot?.avatarSeed ?? "x", size: 22, blinks: true, busy: run != nil)
                Text(bot?.name ?? "Bot").font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
                Spacer()
                Button { open(conv) } label: { Image(systemName: "macwindow").font(.system(size: 13, weight: .semibold)).frame(width: 26, height: 26) }
                    .buttonStyle(.plain).foregroundStyle(.white.opacity(0.7)).accessibilityLabel("Abrir no Bots")
            }
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        if lines.isEmpty { Text("Diga oi para \(bot?.name ?? "o Bot").").font(.system(size: 13)).foregroundStyle(.white.opacity(0.5)) }
                        ForEach(Array(lines)) { m in
                            let mine = m.authorKind == "user"
                            Text(AppModel.plainText(m.body)).font(.system(size: 13)).foregroundStyle(.white.opacity(mine ? 0.95 : 0.85))
                                .lineLimit(8).fixedSize(horizontal: false, vertical: true)
                                .padding(.horizontal, 12).padding(.vertical, 8)
                                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(.white.opacity(mine ? 0.14 : 0.06)))
                                .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
                                .id(m.id)
                        }
                        if let run {
                            Text((model.activity(run, in: run.conversationId) ?? "pensando").prefix(1).uppercased() + (model.activity(run, in: run.conversationId) ?? "pensando").dropFirst() + "…")
                                .font(.system(size: 12)).foregroundStyle(IslandView.workingTint).id("run")
                        }
                    }
                }
                .frame(maxHeight: 260).fixedSize(horizontal: false, vertical: true)
                .onAppear { proxy.scrollTo(run != nil ? "run" : lines.last?.id, anchor: .bottom) }
                .onChange(of: lines.last?.id) { _, id in withAnimation(Motion.scroll) { proxy.scrollTo(id, anchor: .bottom) } }
            }
            IslandField(placeholder: "Mensagem para \(bot?.name ?? "o Bot")…", autofocus: focus, cancel: back) { text in if let conv { model.send(text, to: conv) } }
        }
    }
}

/// The island's text field: a dark capsule, Enter sends.
private struct IslandField: View {
    let placeholder: String
    var autofocus = false
    /// Esc in the field.
    var cancel: (() -> Void)? = nil
    let send: (String) -> Void
    @State private var text = ""
    @FocusState private var focused: Bool
    var body: some View {
        HStack(spacing: 6) {
            TextField(placeholder, text: $text)
                .textFieldStyle(.plain).font(.system(size: 13)).foregroundStyle(.white)
                .focused($focused)
                .onSubmit(go)
                .onExitCommand { cancel?() }
                // After the panel has become key (talk), or the focus goes nowhere.
                .task { if autofocus { try? await Task.sleep(for: .milliseconds(120)); focused = true } }
            if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Button(action: go) { Image(systemName: "arrow.up").font(.system(size: 12, weight: .bold)).foregroundStyle(.black).frame(width: 24, height: 24).background(Circle().fill(.white)) }
                    .buttonStyle(.plain).accessibilityLabel("Enviar")
            }
        }
        .padding(.leading, 14).padding(.trailing, 5).frame(height: 34)
        .background(Capsule().fill(.white.opacity(0.08)))
    }
    private func go() {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        send(t); text = ""
    }
}

/// The folded pill's surface: Liquid Glass on macOS 26 (Codenotch's default), a thin material before it,
/// and solid black with Reduzir transparência.
private struct PillGlass<S: Shape>: View {
    let shape: S
    @Environment(\.accessibilityReduceTransparency) private var solid
    var body: some View {
        if solid { shape.fill(.black) }
        else if #available(macOS 26.0, *) { Color.clear.glassEffect(.regular, in: shape) }
        else { shape.fill(.ultraThinMaterial) }
    }
}

/// A Bot in the side column: its mascot in a ring, like Codenotch's usage rings. Blue and turning while it
/// works, amber and breathing while it waits on you.
private struct BotRing: View {
    let seed: String
    let waiting: Bool
    let lifted: Bool
    /// Nothing on: just the quiet ring, no light going round.
    var idle = false
    @State private var turn = false
    /// Reduzir movimento: the arc stands still and the amber ring stays lit, as LoadingRing does.
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        ZStack {
            Circle().inset(by: 2).stroke(.white.opacity(0.16), lineWidth: 4)
            if idle {
                EmptyView()
            } else if waiting {
                Circle().inset(by: 2).stroke(Color.warning, lineWidth: 4)
                    .phaseAnimator(reduce ? [1.0] : [0.45, 1.0]) { v, o in v.opacity(o) } animation: { _ in .easeInOut(duration: 1.1) }
            } else {
                Circle().inset(by: 2).trim(from: 0, to: 0.32).stroke(IslandView.workingTint, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                    .rotationEffect(.degrees(turn ? 270 : -90))
                    .animation(reduce ? nil : .linear(duration: 1.6).repeatForever(autoreverses: false), value: turn)
                    .onAppear { turn = true }
            }
            Mascot(seed: seed, size: 26, blinks: idle)
        }
        .frame(width: 42, height: 42)
        .scaleEffect(lifted ? 1.1 : 1)
        .motion(.spring(response: 0.25, dampingFraction: 0.6), value: lifted)
    }
}

/// The side column (for the right edge; mirrored for the left): its outer side is the screen's edge,
/// flaring into it above and below with concave curves; round corners on the inner side.
private struct SideColumn: Shape {
    let flare: CGFloat
    let corner: CGFloat
    func path(in r: CGRect) -> Path {
        let w = r.width, h = r.height, inner = corner
        var p = Path()
        p.move(to: CGPoint(x: w, y: 0))
        p.addQuadCurve(to: CGPoint(x: inner, y: flare), control: CGPoint(x: w, y: flare))
        p.addQuadCurve(to: CGPoint(x: 0, y: flare + corner), control: CGPoint(x: 0, y: flare))
        p.addLine(to: CGPoint(x: 0, y: h - flare - corner))
        p.addQuadCurve(to: CGPoint(x: inner, y: h - flare), control: CGPoint(x: 0, y: h - flare))
        p.addQuadCurve(to: CGPoint(x: w, y: h), control: CGPoint(x: w, y: h - flare))
        p.closeSubpath()
        return p
    }
}

/// The bubble's tail, pointing right (mirrored to point left).
private struct BubbleTail: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 0, y: 0))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.midY), control: CGPoint(x: r.width * 0.45, y: r.midY * 0.9))
        p.addQuadCurve(to: CGPoint(x: 0, y: r.maxY), control: CGPoint(x: r.width * 0.45, y: r.midY * 1.1))
        p.closeSubpath()
        return p
    }
}

/// The concave corner where the island meets the top of the screen (Better Clicky's "ears").
/// The island's outline: a block hanging from the top edge, square up there and round below, with an
/// ear on each side curving into the edge (Better Clicky's ears, one shape with the block).
private struct IslandShape: Shape {
    let ear: CGFloat
    let radius: CGFloat
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let r = min(radius, (rect.width - 2 * ear) / 2, rect.height - ear)
        p.move(to: CGPoint(x: rect.minX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        p.addQuadCurve(to: CGPoint(x: rect.maxX - ear, y: rect.minY + ear), control: CGPoint(x: rect.maxX - ear, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX - ear, y: rect.maxY - r))
        p.addQuadCurve(to: CGPoint(x: rect.maxX - ear - r, y: rect.maxY), control: CGPoint(x: rect.maxX - ear, y: rect.maxY))
        p.addLine(to: CGPoint(x: rect.minX + ear + r, y: rect.maxY))
        p.addQuadCurve(to: CGPoint(x: rect.minX + ear, y: rect.maxY - r), control: CGPoint(x: rect.minX + ear, y: rect.maxY))
        p.addLine(to: CGPoint(x: rect.minX + ear, y: rect.minY + ear))
        p.addQuadCurve(to: CGPoint(x: rect.minX, y: rect.minY), control: CGPoint(x: rect.minX + ear, y: rect.minY))
        p.closeSubpath()
        return p
    }
}

/// A pressed island button shrinks a little, like the iPhone's.
private struct IslandPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.96 : 1).motion(.spring(response: 0.2, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

extension Array {
    fileprivate subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
#endif
