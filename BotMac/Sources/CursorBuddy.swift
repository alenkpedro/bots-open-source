// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// "Bot no cursor": while a Bot uses this Mac's apps (Apps do Mac, cua-driver), its mascot flies to
// where each action lands, with a short label ("Clicando em Enviar"). botd writes one JSON line
// per action to agent-activity.jsonl (botd/src/cursor-buddy.ts); this tails it and draws an overlay
// that never takes a click or the focus. Adapted from Better Clicky (AgentGhostCursor, OverlayWindow).

/// One line of agent-activity.jsonl. `point` is in WindowServer points (top-left of the main display).
struct BuddyAction: Equatable {
    var time: Double
    var botId: String
    var tool: String
    var point: CGPoint
    var label: String
    /// Only the window is known (an element without a frame): no pulse at a spot that may be wrong.
    var approx: Bool
}

enum BuddyFeed {
    /// The whole lines in `data` newer than `after` (a line still being written waits), and how many
    /// bytes they took, so the next read starts right after them.
    static func parse(_ data: Data, after: Double) -> (actions: [BuddyAction], consumed: Int) {
        guard let end = data.lastIndex(of: UInt8(ascii: "\n")) else { return ([], 0) }
        let whole = data[data.startIndex...end]
        var out: [BuddyAction] = []
        for line in whole.split(separator: UInt8(ascii: "\n")) {
            guard let o = try? JSONSerialization.jsonObject(with: Data(line)) as? [String: Any],
                  let time = (o["time"] as? NSNumber)?.doubleValue, time > after,
                  let bot = o["bot_id"] as? String, !bot.isEmpty,
                  let x = (o["x"] as? NSNumber)?.doubleValue, let y = (o["y"] as? NSNumber)?.doubleValue else { continue }
            out.append(BuddyAction(time: time, botId: bot, tool: o["tool"] as? String ?? "", point: CGPoint(x: x, y: y),
                                   label: String((o["label"] as? String ?? "").prefix(60)), approx: o["approx"] as? Bool ?? false))
        }
        return (out, whole.count)
    }

    /// WindowServer starts at the main display's top-left, y down; AppKit at its bottom-left, y up.
    static func appKit(_ p: CGPoint, mainHeight: CGFloat) -> CGPoint { CGPoint(x: p.x, y: mainHeight - p.y) }

    /// A global AppKit point inside one screen's overlay (SwiftUI: top-left of that screen, y down).
    static func local(_ p: CGPoint, in screen: CGRect) -> CGPoint { CGPoint(x: p.x - screen.minX, y: screen.maxY - p.y) }
}

/// One Bot's mascot on the overlay.
struct BuddyState: Identifiable {
    let id: String              // bot_id
    var seed: String
    var position: CGPoint       // global AppKit, where the mascot is now
    var target: CGPoint         // global AppKit, the action's spot
    var label = ""
    var shown = ""              // the label as typed so far
    var labelVisible = false
    var visible = true
    var scale: CGFloat = 1
    var tilt: Double = 0
    var pulse = 0               // bumps on each action with a known spot
    var approx = false
}

@MainActor @Observable
final class CursorBuddy {
    static let shared = CursorBuddy()
    static let fileURL = MacSetup.support.appending(path: "agent-activity.jsonl")
    static let hideAfter: TimeInterval = 4
    /// The mascot sits beside the target (right and below), not on top of it, so what it points at stays readable.
    static let beside = CGSize(width: 24, height: -20)

    var buddies: [String: BuddyState] = [:]

    @ObservationIgnored private weak var model: AppModel?
    @ObservationIgnored private var offset: UInt64 = 0
    @ObservationIgnored private var lastTime: Double = 0
    @ObservationIgnored private var fileSource: DispatchSourceFileSystemObject?
    @ObservationIgnored private var dirSource: DispatchSourceFileSystemObject?
    @ObservationIgnored private var windows: [NSWindow] = []
    @ObservationIgnored private var flights: [String: Timer] = [:]
    @ObservationIgnored private var hides: [String: DispatchWorkItem] = [:]
    @ObservationIgnored private var typing: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var teardown: DispatchWorkItem?
    @ObservationIgnored var demo = false

    private var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    // ── the file ────────────────────────────────────────────────────────────

    /// Watches the file (no timer: nothing runs while it doesn't change). Only lines written from now on show.
    func start(_ model: AppModel) {
        self.model = model
        guard fileSource == nil, dirSource == nil else { return }
        lastTime = Date().timeIntervalSince1970
        offset = (try? FileManager.default.attributesOfItem(atPath: Self.fileURL.path)[.size] as? UInt64) ?? 0
        watch()
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { if let self, !self.windows.isEmpty { self.closeWindows(); self.openWindows() } }
        }
    }

    func stop() {
        fileSource?.cancel(); fileSource = nil
        dirSource?.cancel(); dirSource = nil
        flights.values.forEach { $0.invalidate() }; flights = [:]
        hides.values.forEach { $0.cancel() }; hides = [:]
        typing.values.forEach { $0.cancel() }; typing = [:]
        buddies = [:]
        closeWindows()
    }

    /// The file when it's there; otherwise its folder, until botd makes it.
    private func watch() {
        fileSource?.cancel(); fileSource = nil
        let fd = open(Self.fileURL.path, O_EVTONLY)
        if fd >= 0 {
            dirSource?.cancel(); dirSource = nil
            let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .extend, .delete, .rename], queue: .main)
            s.setEventHandler { [weak self, weak s] in
                MainActor.assumeIsolated {
                    guard let self, let s else { return }
                    // botd trims the file by writing a new one in its place: read the new one from the start
                    // (the times already seen are skipped).
                    if !s.data.isDisjoint(with: [.delete, .rename]) { self.offset = 0; self.watch() }
                    self.read()
                }
            }
            s.setCancelHandler { close(fd) }
            s.resume()
            fileSource = s
            read()
        } else if dirSource == nil {
            let dir = Self.fileURL.deletingLastPathComponent()
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let dfd = open(dir.path, O_EVTONLY)
            guard dfd >= 0 else { return }
            let s = DispatchSource.makeFileSystemObjectSource(fileDescriptor: dfd, eventMask: [.write], queue: .main)
            s.setEventHandler { [weak self] in
                MainActor.assumeIsolated {
                    guard let self, FileManager.default.fileExists(atPath: Self.fileURL.path) else { return }
                    self.offset = 0
                    self.watch()
                }
            }
            s.setCancelHandler { close(dfd) }
            s.resume()
            dirSource = s
        }
    }

    private func read() {
        guard let h = try? FileHandle(forReadingFrom: Self.fileURL) else { return }
        defer { try? h.close() }
        let size = (try? h.seekToEnd()) ?? 0
        if size < offset { offset = 0 }   // cut in place: start over
        guard size > offset, (try? h.seek(toOffset: offset)) != nil, let data = try? h.readToEnd() else { return }
        let (actions, used) = BuddyFeed.parse(data, after: lastTime)
        offset += UInt64(used)
        // Several lines at once (a batch of steps): each Bot goes to its newest one.
        var newest: [String: BuddyAction] = [:]
        for a in actions { newest[a.botId] = a; lastTime = max(lastTime, a.time) }
        for a in newest.values.sorted(by: { $0.time < $1.time }) { show(a) }
    }

    // ── showing an action ───────────────────────────────────────────────────

    func show(_ a: BuddyAction) {
        let main = NSScreen.screens.first?.frame.height ?? 0
        let target = BuddyFeed.appKit(a.point, mainHeight: main)
        let spot = CGPoint(x: target.x + Self.beside.width, y: target.y + Self.beside.height)
        let seed = model?.bots[a.botId]?.avatarSeed ?? a.botId
        if windows.isEmpty { openWindows() }
        teardown?.cancel()
        var b = buddies[a.botId] ?? BuddyState(id: a.botId, seed: seed, position: spot, target: target)
        // A Bot coming back after hiding starts next to the spot, not where it was last time.
        if !b.visible { b.position = CGPoint(x: spot.x - 40, y: spot.y + 30) }
        b.seed = seed; b.target = target; b.visible = true; b.approx = a.approx; b.label = a.label
        b.labelVisible = !a.label.isEmpty
        buddies[a.botId] = b
        fly(a.botId, to: spot) { [weak self] in
            guard let self, !a.approx else { return }
            self.buddies[a.botId]?.pulse += 1
        }
        type(a.botId, a.label)
        hides[a.botId]?.cancel()
        let hide = DispatchWorkItem { [weak self] in self?.hide(a.botId) }
        hides[a.botId] = hide
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.hideAfter, execute: hide)
    }

    /// A curved flight (quadratic bezier, smoothstep), a little bigger mid-air, leaning into the turn.
    /// Reduce Motion: it's simply there.
    private func fly(_ id: String, to end: CGPoint, landed: @escaping () -> Void) {
        flights[id]?.invalidate()
        guard let start = buddies[id]?.position, !reduceMotion else {
            buddies[id]?.position = end; landed(); return
        }
        let dx = end.x - start.x, dy = end.y - start.y, dist = hypot(dx, dy)
        guard dist > 2 else { buddies[id]?.position = end; landed(); return }
        let duration = min(max(dist / 800, 0.6), 1.4)
        let mid = CGPoint(x: (start.x + end.x) / 2, y: (start.y + end.y) / 2)
        let control = CGPoint(x: mid.x, y: mid.y + min(dist * 0.2, 80))   // AppKit y up: the arc rises
        let began = CACurrentMediaTime()
        let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] t in
            MainActor.assumeIsolated {
                guard let self else { t.invalidate(); return }
                let p = min((CACurrentMediaTime() - began) / duration, 1)
                let e = p * p * (3 - 2 * p), u = 1 - e
                let x = u * u * start.x + 2 * u * e * control.x + e * e * end.x
                let y = u * u * start.y + 2 * u * e * control.y + e * e * end.y
                let tx = 2 * u * (control.x - start.x) + 2 * e * (end.x - control.x)
                let ty = 2 * u * (control.y - start.y) + 2 * e * (end.y - control.y)
                self.buddies[id]?.position = CGPoint(x: x, y: y)
                self.buddies[id]?.scale = 1 + 0.3 * sin(p * .pi)
                // A small lean along the way (the mascot isn't an arrow, so not a full turn).
                self.buddies[id]?.tilt = p < 1 ? max(-14, min(14, Double(tx) / max(Double(hypot(tx, ty)), 1) * 14)) : 0
                if p >= 1 { t.invalidate(); self.flights[id] = nil; self.buddies[id]?.scale = 1; landed() }
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        flights[id] = timer
    }

    /// The label letter by letter (30–60 ms each), held 3 s, then it fades. Reduce Motion: all at once.
    private func type(_ id: String, _ text: String) {
        typing[id]?.cancel()
        let instant = reduceMotion
        typing[id] = Task { [weak self] in
            if instant { self?.buddies[id]?.shown = text }
            else {
                self?.buddies[id]?.shown = ""
                for ch in text {
                    try? await Task.sleep(for: .milliseconds(Int.random(in: 30...60)))
                    if Task.isCancelled { return }
                    self?.buddies[id]?.shown.append(ch)
                }
            }
            try? await Task.sleep(for: .seconds(3))
            if Task.isCancelled { return }
            withAnimation(.easeOut(duration: 0.5)) { self?.buddies[id]?.labelVisible = false }
        }
    }

    private func hide(_ id: String) {
        withAnimation(.easeOut(duration: 0.5)) { buddies[id]?.visible = false; buddies[id]?.labelVisible = false }
        guard buddies.values.allSatisfy({ !$0.visible }) else { return }
        // Nobody left on screen: the overlay windows go too (nothing drawn, nothing kept).
        let t = DispatchWorkItem { [weak self] in
            guard let self, self.buddies.values.allSatisfy({ !$0.visible }) else { return }
            self.closeWindows(); self.buddies = [:]; self.demo = false
        }
        teardown = t
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7, execute: t)
    }

    // ── the overlay windows ─────────────────────────────────────────────────

    /// One clear, click-through window per screen, above everything, on every Space and over full screen apps.
    private func openWindows() {
        for screen in NSScreen.screens {
            let w = BuddyWindow(contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false)
            w.isOpaque = false
            w.backgroundColor = .clear
            w.level = .screenSaver
            w.ignoresMouseEvents = true
            w.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
            w.hasShadow = false
            w.hidesOnDeactivate = false
            w.isReleasedWhenClosed = false
            // Out of other apps' screen captures and recordings (the Bot's own window shots never include
            // it: cua-driver captures one window at a time). The DEBUG demo stays capturable for screenshots.
            w.sharingType = demo ? .readOnly : .none
            w.contentView = NSHostingView(rootView: CursorBuddyLayer(screen: screen.frame).environment(self))
            w.setFrame(screen.frame, display: false)
            w.orderFrontRegardless()
            windows.append(w)
        }
    }

    private func closeWindows() {
        windows.forEach { $0.orderOut(nil); $0.close() }
        windows = []
    }

    #if DEBUG
    /// `-cursorBuddyDemo 1`: two Bots acting around the main screen, to see the overlay without a real
    /// run; `-cursorBuddyDemo /path/sample.jsonl` replays a file's lines at their own pace.
    func runDemo(_ arg: String) {
        demo = true
        let f = NSScreen.screens.first?.frame ?? .zero
        var lines: [BuddyAction]
        if arg != "1", let data = FileManager.default.contents(atPath: arg) {
            lines = BuddyFeed.parse(data, after: 0).actions
        } else {
            let seeds = model?.myBots.sorted { $0.name < $1.name }.prefix(2).map(\.id) ?? []
            let a = seeds.first ?? "demo-a", b = seeds.dropFirst().first ?? "demo-b"
            func at(_ t: Double, _ bot: String, _ tool: String, _ fx: CGFloat, _ fy: CGFloat, _ label: String) -> BuddyAction {
                BuddyAction(time: t, botId: bot, tool: tool, point: CGPoint(x: f.width * fx, y: f.height * fy), label: label, approx: false)
            }
            lines = [at(0, a, "launch_app", 0.3, 0.3, "Abrindo o Numbers"), at(1.6, a, "click", 0.42, 0.38, "Clicando em Nova planilha"),
                     at(2.2, b, "click", 0.7, 0.62, "Clicando em Assunto"), at(3.4, a, "type_text", 0.42, 0.38, "Digitando em Total"),
                     at(4.0, b, "scroll", 0.66, 0.7, "Rolando no Mail"), at(5.6, b, "click", 0.78, 0.55, "Clicando em Enviar")]
        }
        guard let first = lines.first?.time else { return }
        for l in lines {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8 + (l.time - first)) { [weak self] in self?.show(l) }
        }
    }
    #endif
}

/// Never key or main: the overlay can't take the focus from the app you're in.
private final class BuddyWindow: NSWindow {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

/// One screen's layer: every visible Bot, its pulse at the target and its label.
struct CursorBuddyLayer: View {
    let screen: CGRect
    @Environment(CursorBuddy.self) private var buddy

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            ForEach(buddy.buddies.values.sorted { $0.id < $1.id }) { b in
                let p = BuddyFeed.local(b.position, in: screen)
                let t = BuddyFeed.local(b.target, in: screen)
                let colors = AccentColors.bot(b.seed)
                if b.visible {
                    // A fresh ring for each action (its own identity), so every one plays from the start.
                    if !b.approx && b.pulse > 0 { BuddyPulse(color: BotHue.color(for: b.seed)).id("\(b.id)-\(b.pulse)").offset(x: t.x - 15, y: t.y - 15) }
                    // Placed by its top-left corner, so the label starts right beside the mascot.
                    HStack(spacing: 5) {
                        Mascot(seed: b.seed, size: 34, blinks: true)
                            .looking(look(from: p, to: t))
                            .scaleEffect(b.scale)
                            .rotationEffect(.degrees(b.tilt))
                            .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
                        if b.labelVisible && !b.shown.isEmpty {
                            Text(b.shown)
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                                .padding(.horizontal, 8).padding(.vertical, 4)
                                .background(colors.bubble, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                                .shadow(color: .black.opacity(0.2), radius: 3, y: 1)
                                .modifier(Pop())
                                .transition(.opacity)
                        }
                    }
                    .fixedSize()
                    .offset(x: p.x - 17, y: p.y - 17)
                    .transition(.opacity)
                }
            }
        }
        .frame(width: screen.width, height: screen.height)
        .allowsHitTesting(false)
    }

    /// The eyes toward the target (-1…1 each way; SwiftUI y down).
    private func look(from p: CGPoint, to t: CGPoint) -> CGSize {
        let dx = t.x - p.x, dy = t.y - p.y, d = max(hypot(dx, dy), 1)
        return CGSize(width: dx / d, height: dy / d)
    }
}

/// The label pops in (0.5 → 1, spring).
private struct Pop: ViewModifier {
    @State private var on = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func body(content: Content) -> some View {
        content.scaleEffect(on || reduceMotion ? 1 : 0.5, anchor: .leading)
            .onAppear { withAnimation(.spring(response: 0.4, dampingFraction: 0.6)) { on = true } }
    }
}

/// A ring at the spot on each action: 0.4× → 1.4×, fading out in 0.5 s.
private struct BuddyPulse: View {
    let color: Color
    @State private var grow = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Circle()
            .stroke(color, lineWidth: 2.5)
            .frame(width: 30, height: 30)
            .scaleEffect(grow ? 1.4 : 0.4)
            .opacity(grow ? 0 : 0.9)
            .onAppear { withAnimation(.easeOut(duration: reduceMotion ? 0.3 : 0.5)) { grow = true } }
    }
}
