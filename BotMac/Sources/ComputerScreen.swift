// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import WebKit
import BotKitUI

/// The Bots' Linux computer (Lima VM "bots-computer", see vm/bots-computer.yaml): whether it's
/// awake, waking it up, putting it to sleep. botd also wakes it when a Bot starts working.
@MainActor @Observable
final class ComputerModel {
    enum Phase: Equatable { case unknown, missing, asleep, waking, awake, failed(String) }
    private(set) var phase: Phase = .unknown
    /// You have the mouse and keyboard. botd sees the mark file and makes the Bot wait.
    var takenOver = false { didSet { markControl(takenOver); if takenOver { together = false } } }
    /// "Mexer junto": your mouse and keyboard go to the screen and the Bot keeps working (like Cua's
    /// multiplayer). botd doesn't make it wait for this mark.
    var together = false { didSet { markTogether(together); if together { takenOver = false } } }
    var togetherMark: URL { Self.dataDir.appending(path: screen == 1 ? "together" : "together-\(screen)") }
    func markTogether(_ on: Bool) {
        if on { try? Data("1".utf8).write(to: togetherMark) } else { try? FileManager.default.removeItem(at: togetherMark) }
    }

    /// Which screen of the computer this shows (botd/src/screens.ts): 1 is the original one; each Bot
    /// that uses the computer has its own for good (2, 3…), reached through a tunnel on 47079+N.
    let screen: Int
    nonisolated static let dataDir = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone")
    var controlMark: URL { Self.dataDir.appending(path: screen == 1 ? "takeover" : "takeover-\(screen)") }
    func markControl(_ on: Bool) {
        if on { try? Data("1".utf8).write(to: controlMark) } else { try? FileManager.default.removeItem(at: controlMark) }
    }
    /// Quitting: no screen stays marked as yours.
    static func releaseAllControl() {
        for n in 1...maxScreenNumber {
            try? FileManager.default.removeItem(at: dataDir.appending(path: n == 1 ? "takeover" : "takeover-\(n)"))
            try? FileManager.default.removeItem(at: dataDir.appending(path: n == 1 ? "together" : "together-\(n)"))
        }
    }
    init(screen: Int = 1) { self.screen = screen; markControl(false); markTogether(false) } // never start with a stale mark

    static let name = "bots-computer"
    var viewerPort: Int { screen == 1 ? 47080 : 47079 + screen }
    var screenURL: URL { URL(string: "http://127.0.0.1:\(viewerPort)/")! }
    /// The highest screen number a Bot can own (botd/src/screens.ts MAX_SCREEN).
    nonisolated static let maxScreenNumber = 40
    /// A Bot's own screen, on or off (botd writes screens.json); 1 for a Bot that never had one.
    nonisolated static func screen(of botId: String) -> Int {
        held(in: rawSlots()).first { $0.value == botId }?.key ?? 1
    }
    nonisolated private static func rawSlots() -> [String: [String: Any]] {
        (try? Data(contentsOf: dataDir.appending(path: "screens.json")))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: [String: Any]] } ?? [:]
    }
    /// Each Bot's screen (2 and up), whether it's on (running in the computer now) and whether a turn is
    /// on it. Every Bot keeps its number for good (Alex, 20/10: "cada bot tem que ter sua tela").
    struct Slot: Identifiable, Equatable { let screen: Int; let bot: String; let at: Date?; let busy: Bool; let on: Bool; var id: Int { screen } }
    nonisolated static func slots(in raw: [String: [String: Any]], now: Date = Date()) -> [Slot] {
        raw.compactMap { key, s -> Slot? in
            guard let n = Int(key), n >= 2, n <= maxScreenNumber, let bot = s["bot"] as? String else { return nil }
            let at = (s["at"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
            let busy = (s["busy"] as? Bool) == true
            // A file botd hasn't moved over yet (no "on"): on if a turn is on it or it was used in the last half hour.
            let on = (s["on"] as? Bool) ?? (busy || at.map { now.timeIntervalSince($0) <= 900 } == true)
            return Slot(screen: n, bot: bot, at: at, busy: busy, on: on)
        }.sorted { $0.screen < $1.screen }
    }
    /// Screen → its Bot, on or off.
    nonisolated static func held(in raw: [String: [String: Any]], now: Date = Date()) -> [Int: String] {
        Dictionary(slots(in: raw, now: now).map { ($0.screen, $0.bot) }, uniquingKeysWith: { a, _ in a })
    }
    nonisolated static func slots() -> [Slot] { slots(in: rawSlots()) }
    /// Whether a Bot's own screen is on now (else it's resting: its tab shows it asleep).
    nonisolated static func hasScreen(_ botId: String) -> Bool {
        guard multiScreen else { return true }   // one screen for all (no Lima SSH, or a size of one screen): it's everyone's
        return slots().contains { $0.bot == botId && $0.on }
    }
    /// Each Bot on a screen of its own (screens 2 and up), as botd does when Lima's SSH is there and
    /// the size chosen has more than one screen.
    nonisolated static var multiScreen: Bool {
        FileManager.default.fileExists(atPath: vmDir.appending(path: "ssh.config").path) && currentSize.screens > 1
    }
    /// Which boot of the VM this is (Lima rewrites ha.pid on each start); nil while it's off.
    nonisolated static var bootKey: String? {
        let pid = vmDir.appending(path: "ha.pid")
        guard let date = (try? FileManager.default.attributesOfItem(atPath: pid.path))?[.modificationDate] as? Date else { return nil }
        return "\(date.timeIntervalSince1970):\((try? String(contentsOf: pid, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")"
    }
    /// The app is changing the VM itself (resize, restore point): botd neither starts it nor puts it to
    /// sleep while this mark is there (botd/src/vm.ts MAINTENANCE_FILE).
    nonisolated static let maintenanceMark = dataDir.appending(path: "vm-maintenance")
    /// Lima from "Preparar este Mac" (the app's own folder) or Homebrew.
    private static var limactl: String? {
        [MacSetup.support.appending(path: "lima/bin/limactl").path, "/opt/homebrew/bin/limactl", "/usr/local/bin/limactl"].first { FileManager.default.fileExists(atPath: $0) }
    }
    static let passwordFile = FileManager.default.homeDirectoryForCurrentUser.appending(path: "BotComputer/vm-shared/vnc-password")

    private var polling: Task<Void, Never>?
    /// Views showing this screen now (the tab, the big viewer): polling runs while there's one.
    private var watchers = 0

    /// Polls every few seconds while a view shows this screen.
    func startPolling() {
        watchers += 1
        guard polling == nil else { return }
        polling = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(for: .seconds(4))
            }
        }
    }
    func stopPolling() {
        watchers = max(0, watchers - 1)
        guard watchers == 0 else { return }
        polling?.cancel(); polling = nil
    }

    /// Whose screen this is, for what it says when it doesn't answer.
    var ownerName: String?
    /// When it started waiting for the screen to answer; botd or the VM starting doesn't count.
    private var wakingSince: Date?
    private var bootingVM = false
    private var noAnswer: String { ownerName.map { "A tela de \($0) não respondeu." } ?? "A tela não respondeu." }
    private func waiting() { if phase != .waking { wakingSince = .now }; phase = .waking }

    func refresh() async {
        refreshMarks()
        // On and answering: one local request, no limactl.
        if phase == .awake, await screenAnswers() { return }
        if phase == .waking {
            if await screenAnswers() { phase = .awake; return }
            // The screen never came (a Bot screen that didn't start, a tunnel that didn't open): it
            // used to spin here forever. After 45 s it says so, with "Tentar de novo".
            if !bootingVM, let since = wakingSince, Date().timeIntervalSince(since) > 45 { phase = .failed(noAnswer) }
            return
        }
        guard let status = await Self.status() else { phase = .missing; return }
        if status != "Running" { phase = .asleep; takenOver = false; return }
        await ensurePassword()
        if await screenAnswers() { phase = .awake; return }
        if case .failed = phase { return }   // stays said until it answers or you try again
        waiting()
    }

    /// "Tentar de novo": the screen is asked for again from the start (its services, its tunnel).
    func retry() {
        tunnelTriedAt = .distantPast; startedBoot = nil
        Task {
            if await Self.status() == "Running" { wakingSince = .now; phase = .waking; await refresh() } else { wake() }
        }
    }

    /// While you have the screen (or share it), its mark stays fresh: botd counts a mark older than 30
    /// minutes as left behind, and gave the Bot the screen back under your hands.
    private var markedAt = Date.distantPast
    private func refreshMarks() {
        guard takenOver || together, Date().timeIntervalSince(markedAt) > 60 else { return }
        markedAt = .now
        let url = takenOver ? controlMark : togetherMark
        try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
    }

    func wake() {
        waiting()
        bootingVM = true
        Task {
            let ok = await Self.run(["start", Self.name]) != nil
            bootingVM = false; wakingSince = .now
            if !ok { phase = .failed("Não deu para ligar o computador.") } else { await refresh() }
        }
    }

    /// "Reiniciar": off and on again, for a frozen screen or keyboard. What a Bot was doing there stops.
    func restart() {
        takenOver = false
        waiting()
        bootingVM = true
        Task {
            if await Self.run(["stop", Self.name]) == nil { _ = await Self.run(["stop", "-f", Self.name]) }
            let ok = await Self.run(["start", Self.name]) != nil
            bootingVM = false; wakingSince = .now; startedBoot = nil
            if !ok { phase = .failed("Não deu para religar o computador.") } else { await refresh() }
        }
    }

    func sleep() {
        takenOver = false
        phase = .asleep
        Task {
            if await Self.run(["stop", Self.name]) == nil { _ = await Self.run(["stop", "-f", Self.name]) }
            await refresh()
        }
    }

    /// Wakes the computer if needed and waits until its screen answers (up to 3 minutes).
    func awake() async -> Bool {
        await refresh()
        if phase == .missing { return false }
        if phase != .awake && phase != .waking { wake() }
        for _ in 0..<90 {
            if phase == .awake { return true }
            if case .failed = phase { return false }
            try? await Task.sleep(for: .seconds(2))
            await refresh()
        }
        return phase == .awake
    }

    // MARK: size (Alex, 20/10: "dar a escolha de aumentar ou diminuir", with a recommendation)

    /// How much of the Mac the computer uses: memory (GB), processors, and how many screens Bots can
    /// work on at once (each browser takes about 1 GB; WhatsApp Web more).
    struct Size: Equatable {
        var memory: Int, cpus: Int, screens: Int
        /// Bots' screens on at the same time: screen 1 is the main one, theirs are 2 and up (with one, they share it).
        /// All of them are the Bots' (the main screen doesn't take a place).
        var botScreens: Int { max(1, screens) }
        var text: String { "\(memory) GB, \(cpus) \(cpus == 1 ? "processador" : "processadores"), \(botScreens) \(botScreens == 1 ? "tela ligada" : "telas ligadas") ao mesmo tempo" }
    }
    nonisolated static var macMemoryGB: Int { Int((Double(ProcessInfo.processInfo.physicalMemory) / 1_073_741_824).rounded()) }
    nonisolated static var macCores: Int { ProcessInfo.processInfo.activeProcessorCount }
    /// For this Mac: about a quarter of its memory (the Mac keeps the rest), a third of its cores, and
    /// the screens that memory carries.
    nonisolated static var recommended: Size {
        let gb = macMemoryGB
        let memory = gb <= 8 ? 3 : gb <= 16 ? 5 : gb <= 24 ? 7 : gb <= 36 ? 9 : 12
        let cpus = min(6, max(2, macCores / 3))
        return Size(memory: memory, cpus: cpus, screens: max(1, min(6, Int((Double(memory - 1) * 2 / 3).rounded()))))
    }
    /// The most it may take: the Mac keeps at least 4 GB and one core for itself.
    nonisolated static var limits: Size { Size(memory: max(2, macMemoryGB - 4), cpus: max(1, macCores - 1), screens: 8) }
    /// What it has now: Lima's settings, and the screens chosen (5 if never).
    nonisolated static var currentSize: Size {
        let yaml = (try? String(contentsOf: vmDir.appending(path: "lima.yaml"), encoding: .utf8)) ?? ""
        func value(_ key: String) -> Int? {
            yaml.split(separator: "\n").first { $0.hasPrefix("\(key):") }
                .flatMap { Double($0.dropFirst(key.count + 1).replacingOccurrences(of: "GiB", with: "").replacingOccurrences(of: "\"", with: "").trimmingCharacters(in: .whitespaces)) }
                .map { Int($0.rounded()) }
        }
        let saved = (try? Data(contentsOf: dataDir.appending(path: "computer.json")))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["screens"] as? Int
        return Size(memory: value("memory") ?? 4, cpus: value("cpus") ?? 2, screens: saved ?? 5)
    }

    /// Applies a size. Screens on at once count at once (botd switches extra idle ones off); memory and processors need the
    /// computer off for a moment (it comes back on if it was).
    func resize(_ s: Size) async -> Bool {
        let now = Self.currentSize
        if let data = try? JSONSerialization.data(withJSONObject: ["screens": s.screens]) { try? data.write(to: Self.dataDir.appending(path: "computer.json")) }
        guard s.memory != now.memory || s.cpus != now.cpus else { return true }
        guard restoreWork == nil, phase != .missing else { return false }
        restoreWork = "Ajustando o tamanho do computador…"
        Self.markMaintenance(true)
        defer { restoreWork = nil; Self.markMaintenance(false) }
        let wasOn = await Self.status() == "Running"
        takenOver = false
        if wasOn, await Self.run(["stop", Self.name]) == nil { _ = await Self.run(["stop", "-f", Self.name]) }
        if wasOn, await Self.status() == "Running" { await refresh(); return false }
        let ok = await Self.run(["edit", Self.name, "--tty=false", "--memory", "\(s.memory)", "--cpus", "\(s.cpus)"]) != nil
        if wasOn { phase = .waking; _ = await Self.run(["start", Self.name]) }
        await refresh()
        return ok
    }

    // MARK: restore point
    // Lima can't snapshot this kind of VM, so we keep our own: an APFS clone of its disk (instant,
    // and it takes no space until the disk changes). Your files live in the shared workspace, on
    // the Mac, so neither saving nor restoring touches them.

    nonisolated static let vmDir = FileManager.default.homeDirectoryForCurrentUser.appending(path: ".lima/bots-computer")
    /// The VM's disk: "disk" in current Lima, "diffdisk" in older ones.
    nonisolated private static var disk: URL {
        let current = vmDir.appending(path: "disk")
        return FileManager.default.fileExists(atPath: current.path) ? current : vmDir.appending(path: "diffdisk")
    }
    nonisolated private static var savedDisk: URL { vmDir.appending(path: "disk.restore") }

    /// When the restore point was saved, if there is one.
    private(set) var restorePoint: Date? = ComputerModel.savedDate()
    /// "Salvando…" / "Restaurando…" while it works.
    private(set) var restoreWork: String?

    nonisolated private static func savedDate() -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: savedDisk.path))?[.modificationDate] as? Date
    }

    /// Saves the computer as it is now. It stops for a moment and starts again if it was on.
    func saveRestorePoint() async -> Bool {
        await withStopped("Salvando o estado do computador…") {
            // The new copy first, then it takes the old one's place: a copy that fails (a full disk)
            // used to leave no restore point at all.
            let fresh = Self.vmDir.appending(path: "saved.incoming")
            try? FileManager.default.removeItem(at: fresh)
            try FileManager.default.copyItem(at: Self.disk, to: fresh)   // APFS clone
            try FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: fresh.path)
            if FileManager.default.fileExists(atPath: Self.savedDisk.path) { _ = try FileManager.default.replaceItemAt(Self.savedDisk, withItemAt: fresh) }
            else { try FileManager.default.moveItem(at: fresh, to: Self.savedDisk) }
        }
    }

    /// Puts the computer back to the saved state: whatever was installed, logged in or changed since is gone.
    func restore() async -> Bool {
        guard restorePoint != nil else { return false }
        return await withStopped("Restaurando o computador…") {
            let fresh = Self.vmDir.appending(path: "disk.incoming")
            try? FileManager.default.removeItem(at: fresh)
            try FileManager.default.copyItem(at: Self.savedDisk, to: fresh)
            _ = try FileManager.default.replaceItemAt(Self.disk, withItemAt: fresh)
        }
    }

    /// "Ligar sozinho quando um Bot precisar" (Ajustes): off, botd doesn't start the computer by itself,
    /// only Ligar does (botd/src/vm.ts MANUAL_FILE). Pessoa2 had it off and the next Bot turned it on (28/10).
    nonisolated static let manualMark = dataDir.appending(path: "vm-manual")
    var startsByItself = !FileManager.default.fileExists(atPath: ComputerModel.manualMark.path) {
        didSet {
            if startsByItself { try? FileManager.default.removeItem(at: Self.manualMark) }
            else { try? Data().write(to: Self.manualMark) }
        }
    }

    /// While the app has the VM off to change it, botd must not start it (it did, mid disk copy).
    nonisolated static func markMaintenance(_ on: Bool) {
        if on { try? Data("1".utf8).write(to: maintenanceMark) } else { try? FileManager.default.removeItem(at: maintenanceMark) }
    }

    private func withStopped(_ label: String, _ work: @escaping @Sendable () throws -> Void) async -> Bool {
        guard restoreWork == nil, phase != .missing else { return false }
        restoreWork = label
        Self.markMaintenance(true)
        defer { restoreWork = nil; restorePoint = Self.savedDate(); Self.markMaintenance(false) }
        let wasOn = await Self.status() == "Running"
        takenOver = false
        if wasOn, await Self.run(["stop", Self.name]) == nil { _ = await Self.run(["stop", "-f", Self.name]) }
        // Its disk is copied or replaced only once it has really stopped (a stop that failed went on
        // to swap the disk under a computer still running).
        if wasOn, await Self.status() == "Running" {
            await refresh()
            return false
        }
        let ok = (try? await Task.detached { try work() }.value) != nil
        if wasOn { phase = .waking; _ = await Self.run(["start", Self.name]) }
        await refresh()
        return ok
    }

    /// Runs a bash script inside the computer; nil when it fails.
    static func shell(_ script: String) async -> String? {
        await run(["shell", name, "--", "bash", "-c", script])
    }

    /// A computer made before the app wrote the screen's password has no screen at all (its VNC
    /// can't start without it): write one and restart the screen inside, once.
    private var fixingPassword = false
    private func ensurePassword() async {
        guard password?.isEmpty ?? true, !fixingPassword else { return }
        fixingPassword = true
        defer { fixingPassword = false }
        let chars = Array("ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789")
        let secret = String((0..<16).map { _ in chars.randomElement()! })
        try? FileManager.default.createDirectory(at: Self.passwordFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard (try? Data(secret.utf8).write(to: Self.passwordFile)) != nil else { return }
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: Self.passwordFile.path)
        _ = await Self.shell("sudo systemctl restart bots-vnc")
    }

    var password: String? {
        (try? String(contentsOf: Self.passwordFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func viewerAnswers() async -> Bool {
        var req = URLRequest(url: screenURL); req.timeoutInterval = 2
        return ((try? await URLSession.shared.data(for: req))?.1 as? HTTPURLResponse)?.statusCode == 200
    }
    private func screenAnswers() async -> Bool {
        if await viewerAnswers() { return true }
        guard screen > 1, await ensureTunnel() else { return false }
        return await viewerAnswers()
    }

    /// Screens 2+: botd opens their tunnel while a Bot works there; if the screen doesn't answer
    /// (botd restarting, the VM restarted), the app starts the screen and opens the tunnel itself.
    /// It used to do that every 4 s per open screen (563 "systemctl start" in a day): Lima's
    /// ssh.config shares one connection, so `ssh -N -L` handed its forward over and exited at once,
    /// and "is my tunnel running?" was always no. Now: the screen started once per VM boot, the
    /// forward asked of that shared connection, and at most one try every 30 s. True when it tried.
    private var tunnel: Process?
    private var tunnelTriedAt = Date.distantPast
    private var startedBoot: String?
    private func ensureTunnel() async -> Bool {
        guard Date().timeIntervalSince(tunnelTriedAt) >= 30 else { return false }
        tunnelTriedAt = .now
        let config = Self.vmDir.appending(path: "ssh.config").path
        guard FileManager.default.fileExists(atPath: config), let boot = Self.bootKey else { return false }
        if startedBoot != boot {
            if await Self.shell("sudo systemctl start bots-xvfb@\(screen) bots-desktop@\(screen) bots-vnc@\(screen) bots-novnc@\(screen)") != nil { startedBoot = boot }
        }
        let forward = ["-L", "\(viewerPort):127.0.0.1:\(6079 + screen)"]
        if await Self.ssh(["-F", config, "-O", "check", "lima-\(Self.name)"]) {
            _ = await Self.ssh(["-F", config, "-O", "forward"] + forward + ["lima-\(Self.name)"])
        } else if !(tunnel?.isRunning ?? false) {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/ssh")
            p.arguments = ["-F", config, "-N", "-o", "ExitOnForwardFailure=yes"] + forward + ["lima-\(Self.name)"]
            p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
            try? p.run()
            tunnel = p
        }
        try? await Task.sleep(for: .milliseconds(400))
        return true
    }

    /// ssh, off the main thread, with a short limit; true when it exits 0.
    nonisolated private static func ssh(_ args: [String]) async -> Bool {
        await Task.detached {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/ssh")
            p.arguments = args
            p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
            do { try p.run() } catch { return false }
            let watchdog = DispatchWorkItem { if p.isRunning { p.terminate() } }
            DispatchQueue.global().asyncAfter(deadline: .now() + 10, execute: watchdog)
            p.waitUntilExit()
            watchdog.cancel()
            return p.terminationStatus == 0 && p.terminationReason == .exit
        }.value
    }

    /// A still picture of this screen (JPEG), for when the live view has no frames: one command in the
    /// VM, no VNC. Nil when the screen isn't there.
    func still() async -> NSImage? {
        guard let out = await Self.shell("DISPLAY=:\(screen) import -window root -resize 960x -quality 50 jpeg:- 2>/dev/null | base64 -w0"),
              let data = Data(base64Encoded: out.trimmingCharacters(in: .whitespacesAndNewlines)), data.count > 100 else { return nil }
        return NSImage(data: data)
    }

    private static func status() async -> String? {
        guard let out = await run(["list", "--json", name]),
              let line = out.split(separator: "\n").first,
              let obj = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { return nil }
        return obj["status"] as? String
    }

    /// Runs limactl off the main thread; nil when it fails or takes longer than `timeout` (it's ended then).
    private static func run(_ args: [String], timeout: TimeInterval = 600) async -> String? {
        guard let limactl else { return nil }
        return await Task.detached {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: limactl)
            p.arguments = args
            // stderr unread filled its pipe (a long "start" log) and limactl hung there for good.
            let pipe = Pipe(); p.standardOutput = pipe; p.standardError = FileHandle.nullDevice
            do { try p.run() } catch { return nil }
            let watchdog = DispatchWorkItem { if p.isRunning { p.terminate() } }
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: watchdog)
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            watchdog.cancel()
            return p.terminationStatus == 0 && p.terminationReason == .exit ? String(decoding: data, as: UTF8.self) : nil
        }.value
    }
}

/// The Computer tab: the live screen, wake/sleep, and take over / hand back.
/// A Bot's screen, as Grok Bot shows it (Alex, 20/10: "quero essa tela mais simples"): just the live
/// picture, and "Abrir" on it. Opening shows it big, where you take control; the rest is in its "…" menu.
struct ComputerPanel: View {
    @Bindable var computer: ComputerModel
    /// Whose tab this is.
    var botName: String? = nil
    /// Its own screen is on (screens.json): only then is there something of its to show.
    var ownScreen = true
    /// The Bot of this tab: while it isn't working, it sleeps here instead of an empty screen (Alex,
    /// 20/10: "como no Grok Bot"). A click on it wakes it and shows its screen.
    var bot: Bot? = nil
    @Environment(AppModel.self) private var model
    @State private var open = false
    @State private var hovering = false
    @State private var peek = false
    @State private var waking = false
    @State private var live = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// When it was woken here (a click, or arriving with the tab open): its screen is on its way.
    @State private var askedAt: Date?

    /// Wakes it: the eyes open, a hop, then its screen. botd switches its own screen on (each Bot has
    /// one for good, like Grok Bot's), and turns the computer on if it slept.
    private func wakeNow() {
        guard let bot else { return }
        switch computer.phase { case .asleep, .failed: computer.wake(); default: break }
        model.openScreen(of: bot.id)
        askedAt = .now
        waking = true
        Task { try? await Task.sleep(for: .milliseconds(reduceMotion ? 0 : 650)); withAnimation(.easeInOut(duration: 0.25)) { peek = true }; waking = false }
    }

    /// "Tentar de novo": the screen asked for again, here and from botd (which starts it).
    private func retry() {
        computer.retry()
        if let bot { model.openScreen(of: bot.id) }
    }

    private var working: Bool {
        guard let bot else { return true }
        return model.runs.values.contains { $0.botId == bot.id && ($0.status == "running" || $0.status == "waiting_user") }
    }

    var body: some View {
        VStack(spacing: Space.xs) {
            if let bot, let botName, !peek, !ownScreen {
                // Asleep only while its screen is off (working, it waits for a place). A turn ending
                // doesn't put it to sleep: its screen stays until botd switches it off (Alex, 20/10).
                // A click wakes it: the computer turns on if it was asleep and the Bot's screen
                // takes the card's place (Alex, 20/10: no "Ver a tela" button on a sleeping Bot).
                Button { wakeNow() } label: {
                    VStack(spacing: Space.sm) {
                        SleepingMascot(seed: bot.avatarSeed, size: 64, awake: waking)
                        VStack(spacing: 2) {
                            Text(waking ? "Acordando…" : working ? "A tela de \(botName) está desligada" : "\(botName) está descansando").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                            Text(working ? "Ela liga quando houver lugar. Clique para tentar agora." : "Clique para acordar e ver a tela.")
                                .textStyle(.caption).foregroundStyle(Color.textSubtle).multilineTextAlignment(.center)
                        }
                    }
                    .padding(.horizontal, Space.md)
                    // The same 16:10 as the screen that takes its place, so nothing jumps when it wakes
                    // (Alex, 20/10); the mascot (64) and two lines fit it even in the narrow panel.
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .aspectRatio(16 / 10, contentMode: .fit)
                    .background(RoundedRectangle(cornerRadius: Radius.md).fill(hovering ? Color.surfaceHover : Color.surface))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.border.opacity(0.6), lineWidth: 1))
                    .contentShape(RoundedRectangle(cornerRadius: Radius.md))
                }
                .buttonStyle(.plain)
                .disabled(computer.phase == .missing)
                .onHover { hovering = $0 }
                .accessibilityLabel("Acordar \(botName) e ver a tela")
            } else if let botName, peek, !ownScreen {
                // Woken, its screen not on yet (botd switches it on in a few seconds). If it isn't in
                // 20 s, every screen on has a Bot working now.
                TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
                    let late = ctx.date.timeIntervalSince(askedAt ?? ctx.date) > 20
                    Group {
                        if late {
                            VStack(spacing: Space.xs) {
                                Image(systemName: "display.2").font(.system(size: 22)).foregroundStyle(Color.textMuted)
                                Text("Nenhuma tela livre agora").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                                Text("Todas as telas ligadas estão com Bots trabalhando. Tente de novo daqui a pouco.").textStyle(.caption).foregroundStyle(Color.textSubtle).multilineTextAlignment(.center)
                                Button("Tentar de novo") { wakeNow() }.buttonStyle(BotButtonStyle(.secondary, size: .sm)).padding(.top, Space.xxs)
                            }
                            .padding(.horizontal, Space.md)
                        } else if let bot {
                            // Edge to edge: inside the padding its glow stopped short of the block's sides (Alex, 29/10).
                            ScreenWaking(seed: bot.avatarSeed, label: "Abrindo a tela de \(botName)…")
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity).aspectRatio(16 / 10, contentMode: .fit)
                    .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
                    .clipShape(RoundedRectangle(cornerRadius: Radius.md))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.border.opacity(0.6), lineWidth: 1))
                }
            } else if computer.phase == .awake, let password = computer.password {
                Button { open = true } label: {
                    LiveOrStill(computer: computer, password: password, live: $live)
                        .aspectRatio(16 / 10, contentMode: .fit)
                        .allowsHitTesting(false)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.md))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.border, lineWidth: 1))
                        .overlay {
                            if hovering {
                                Label("Abrir", systemImage: "arrow.up.left.and.arrow.down.right")
                                    .textStyle(.small).foregroundStyle(Color.text)
                                    .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
                                    .background(Capsule().fill(Color.bg.opacity(0.8)))
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain).onHover { hovering = $0 }
                .accessibilityLabel(botName.map { "Abrir a tela de \($0)" } ?? "Abrir a tela")
            } else {
                ComputerScreenState(computer: computer, onRetry: retry)
            }
            if let botName {
                Text("Tela de \(botName)").textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
        }
        // Per screen model: the Bot getting a screen swaps the model (AppModel reads screens.json), and
        // polling has to follow it; with onAppear the new one never polled and spun forever.
        .task(id: ObjectIdentifier(computer)) {
            computer.ownerName = botName
            computer.startPolling()
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
            computer.stopPolling()
        }
        // Its screen switched off while shown (it rested, or another Bot needed the place): asleep again.
        .onChange(of: ownScreen) { _, on in if !on { peek = false; askedAt = nil } }
        // You came to this Bot with the profile on Computador: it wakes by itself (Grok Bot).
        // Not when you keep the computer off (Ajustes): then only Ligar turns it on.
        .task(id: bot?.id) {
            guard let bot, model.autoWakeBot == bot.id else { return }
            model.autoWakeBot = nil
            if !working, computer.startsByItself || computer.phase == .awake { wakeNow() }
        }
        .sheet(isPresented: $open) { ComputerViewer(computer: computer, botName: botName, bot: bot) }
    }
}

/// The screen when it isn't showing: waking, asleep (with Ligar), missing or broken.
struct ComputerScreenState: View {
    @Bindable var computer: ComputerModel
    /// "Tentar de novo" on a screen that didn't answer.
    var onRetry: (() -> Void)? = nil
    /// Just created: its state is being read (a moment), so the box doesn't offer to create it again.
    @State private var settling = false
    var body: some View {
        // "Criar computador"'s installer (started here or in Preparar este Mac), while it is at work.
        let job = SetupInstaller.shared.job(.computer)
        let creating = job?.state == .running || job?.state == .waiting
        switch computer.phase {
        case .awake: ScreenViewer(state: .error)
        case .waking, .unknown: StillWhileConnecting(computer: computer)
        // Created but not switched on yet, its installer still going: its step, not a "Ligar" that would start it twice.
        case .asleep where creating: missing(job)
        case .asleep: ScreenViewer(state: .asleep, onWake: computer.wake)
        case .missing: missing(job)
        case .failed(let why):
            VStack(spacing: Space.xs) {
                ScreenViewer(state: .error)
                Text(why).textStyle(.caption).foregroundStyle(Color.textSubtle)
                Button("Tentar de novo") { if let onRetry { onRetry() } else { computer.retry() } }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
            }
        }
    }

    /// Not created yet: "Criar computador" runs the installer Preparar este Mac has, with its steps shown here.
    /// It only gave a Terminal command, to people who may never have opened one (reviews, 31/10 and 09/11); the
    /// command stays underneath for who prefers it.
    private func missing(_ job: SetupInstaller.Job?) -> some View {
        let state = job?.state
        let working = state == .running || state == .waiting
        let failed = { if case .failed? = state { true } else { false } }()
        return VStack(spacing: Space.xs) {
            Image(systemName: "desktopcomputer.trianglebadge.exclamationmark").font(.system(size: 20)).foregroundStyle(Color.textMuted)
            Text(working ? "Criando o computador dos Bots…" : settling ? "Computador criado." : "O computador dos Bots ainda não foi criado neste Mac.")
                .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
            if let job, working || failed { JobStatus(job: job) }
            if !working && !settling {
                Button(failed ? "Tentar de novo" : "Criar computador") { SetupInstaller.shared.start(.computer) }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                Text("limactl create --name bots-computer vm/bots-computer.yaml").font(.system(size: TypeToken.caption.size, design: .monospaced)).foregroundStyle(Color.textSubtle).textSelection(.enabled)
            }
        }
        .padding(Space.md).frame(maxWidth: .infinity).aspectRatio(16 / 10, contentMode: .fit)
        .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
        // Created: its state is read now, not at the next poll, so the screen takes this box's place at once.
        .onChange(of: state) { _, now in
            guard now == .done else { return }
            settling = true
            Task { await computer.refresh(); settling = false }
        }
    }
}

/// While the screen connects: the spinner, and if it takes a while, a still picture of the screen
/// (dimmed, "Conectando…"), so a slow tunnel doesn't leave the tab empty.
struct StillWhileConnecting: View {
    @Bindable var computer: ComputerModel
    @State private var still: NSImage?
    var body: some View {
        Group {
            if let still {
                StillFrame(image: still, label: "Conectando…")
            } else {
                ScreenViewer(state: .connecting)
            }
        }
        .task(id: ObjectIdentifier(computer)) {
            try? await Task.sleep(for: .seconds(6))
            while !Task.isCancelled {
                if let img = await computer.still() { still = img }
                try? await Task.sleep(for: .seconds(10))
            }
        }
    }
}

/// A picture of the screen that isn't live: dimmed, with what's going on in a corner.
struct StillFrame: View {
    let image: NSImage
    let label: String
    var body: some View {
        Image(nsImage: image).resizable().aspectRatio(16 / 10, contentMode: .fit)
            .opacity(0.55)
            .background(Color.black)
            .clipShape(RoundedRectangle(cornerRadius: Radius.md))
            .overlay(alignment: .topLeading) {
                Label(label, systemImage: "wifi.slash").textStyle(.caption).foregroundStyle(Color.text)
                    .padding(.horizontal, Space.sm).padding(.vertical, 2)
                    .background(Capsule().fill(Color.bg.opacity(0.8)))
                    .padding(Space.xs)
            }
            .accessibilityLabel("Imagem parada da tela: \(label)")
    }
}

/// The live screen; when it has no frames for a few seconds (the viewer reconnecting, a tunnel
/// down), a still picture of the screen every 10 s takes its place, dimmed, "Sem conexão", until the
/// live one is back. One command in the VM per picture, only while it's down.
struct LiveOrStill: View {
    @Bindable var computer: ComputerModel
    let password: String
    var interactive = false
    @Binding var live: Bool
    @Environment(AppModel.self) private var model
    @State private var still: NSImage?
    /// The Bot's last click or typing on this screen: its mascot flies there (ScreenBuddy.swift).
    @State private var buddy: ScreenPointer?
    var body: some View {
        LiveScreen(password: password, interactive: interactive, port: computer.viewerPort, onLive: { live = $0 })
            .overlay {
                if !live, let still { StillFrame(image: still, label: "Sem conexão").allowsHitTesting(false) }
            }
            .overlay {
                // While you only watch: with your hands on it, the pointer is yours.
                if live, !interactive, let id = buddy?.botId { GeometryReader { geo in
                    ScreenBuddyLayer(pointer: buddy, seed: model.bots[id]?.avatarSeed ?? id, mascotSize: geo.size.width > 700 ? 34 : 24)
                } }
            }
            .task(id: computer.screen) {
                for await p in ScreenActivity.pointers(screen: computer.screen) { buddy = p }
            }
            .task(id: live) {
                guard !live else { still = nil; return }
                try? await Task.sleep(for: .seconds(6))
                while !Task.isCancelled, !live {
                    if let img = await computer.still() { still = img }
                    try? await Task.sleep(for: .seconds(10))
                }
            }
    }
}

/// The Bots' clicks and typing on their screens, from botd's screen-activity.jsonl (botd/src/screen-pointer.ts).
/// Read only while a live screen shows, a few times a second, from where the file ended when it opened.
enum ScreenActivity {
    static let fileURL = MacSetup.support.appending(path: "screen-activity.jsonl")

    static func pointers(screen: Int) -> AsyncStream<ScreenPointer> {
        AsyncStream { continuation in
            let task = Task.detached(priority: .utility) {
                var offset = (try? FileManager.default.attributesOfItem(atPath: fileURL.path)[.size] as? UInt64) ?? 0
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(250))
                    guard let h = try? FileHandle(forReadingFrom: fileURL) else { continue }
                    let size = (try? h.seekToEnd()) ?? 0
                    if size < offset { offset = 0 }   // botd trimmed it: from the start
                    if size > offset, (try? h.seek(toOffset: offset)) != nil, let data = try? h.readToEnd(),
                       let end = data.lastIndex(of: UInt8(ascii: "\n")) {
                        offset += UInt64(end - data.startIndex + 1)
                        // A batch at once: only the newest for this screen.
                        let newest = data[data.startIndex...end].split(separator: UInt8(ascii: "\n")).compactMap { line -> ScreenPointer? in
                            guard let o = try? JSONSerialization.jsonObject(with: Data(line)) as? [String: Any],
                                  (o["screen"] as? NSNumber)?.intValue == screen else { return nil }
                            return ScreenPointer.from(o)
                        }.last
                        if let newest { continuation.yield(newest) }
                    }
                    try? h.close()
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

/// A Bot's screen, big. You watch; "Assumir controle" sends your mouse and keyboard to it (the Bot waits),
/// and the pill turns into "Você está no controle · Parar". Everything else is in "…".
struct ComputerViewer: View {
    @Bindable var computer: ComputerModel
    var botName: String? = nil
    var bot: Bot? = nil
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var stats: ComputerStats?
    @State private var confirmRestart = false
    @State private var live = false

    var body: some View {
        VStack(spacing: Space.sm) {
            HStack {
                Text(botName.map { "Tela de \($0)" } ?? "Computador dos Bots").textStyle(.title).foregroundStyle(Color.text)
                Spacer()
                menu
                Button { dismiss() } label: { Image(systemName: "xmark") }
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm)).keyboardShortcut(.cancelAction).accessibilityLabel("Fechar")
            }
            Group {
                if computer.phase == .awake, let password = computer.password {
                    LiveOrStill(computer: computer, password: password, interactive: computer.takenOver || computer.together, live: $live)
                        .aspectRatio(16 / 10, contentMode: .fit)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.md))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(computer.takenOver || computer.together ? Color.accent : Color.border, lineWidth: computer.takenOver || computer.together ? 2 : 1))
                } else {
                    ComputerScreenState(computer: computer, onRetry: { computer.retry(); if let bot { model.openScreen(of: bot.id) } })
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if computer.phase == .awake { pill }
        }
        .padding(Space.md)
        .frame(minWidth: 1000, idealWidth: 1280, minHeight: 700, idealHeight: 860)
        .background(Color.bg)
        .task(id: ObjectIdentifier(computer)) {
            computer.ownerName = botName
            computer.startPolling()
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
            computer.stopPolling()
        }
        // Closing hands the screen back: the Bot never waits on a window you closed.
        .onDisappear { computer.takenOver = false; computer.together = false }
        .task(id: computer.phase == .awake) {
            while computer.phase == .awake, !Task.isCancelled {
                if let out = await ComputerModel.shell(ComputerStats.command) { stats = ComputerStats.parse(out) ?? stats }
                try? await Task.sleep(for: .seconds(10))
            }
        }
        .confirmSheet("Reiniciar o computador dos Bots?", isPresented: $confirmRestart, symbol: "arrow.clockwise", tint: .warning,
                      message: "O que um Bot estiver fazendo nele para. Os arquivos continuam onde estão.", action: "Reiniciar", destructive: false) { computer.restart() }
    }

    @ViewBuilder private var pill: some View {
        HStack(spacing: Space.sm) {
            if computer.takenOver || computer.together {
                Label(computer.takenOver ? "Você está no controle" : "Você e o Bot, juntos",
                      systemImage: computer.takenOver ? "hand.point.up.left" : "person.2")
                    .textStyle(.small).foregroundStyle(Color.text)
                Button("Parar") { computer.takenOver = false; computer.together = false }
                    .buttonStyle(BotButtonStyle(.primary, size: .sm))
            } else {
                Label(live ? "Ao vivo" : "Sem conexão", systemImage: live ? "dot.radiowaves.left.and.right" : "wifi.slash").textStyle(.small).foregroundStyle(Color.textMuted)
                Button("Assumir controle") { computer.takenOver = true }
                    .buttonStyle(BotButtonStyle(.primary, size: .sm))
                    .help("Use mouse e teclado na tela, por exemplo para entrar numa conta. O Bot espera até você parar.")
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
        .background(Capsule().fill(Color.surface))
        .overlay(Capsule().stroke(Color.border, lineWidth: 1))
    }

    private var menu: some View {
        Menu {
            if computer.phase == .awake {
                Button { computer.together.toggle() } label: {
                    Label(computer.together ? "Parar de mexer junto" : "Mexer junto (o Bot continua)", systemImage: "person.2")
                }
                if let password = computer.password {
                    Button { FloatingScreen.show(title: botName.map { "Tela de \($0)" } ?? "Computador dos Bots", password: password, port: computer.viewerPort) } label: {
                        Label("Janela flutuante", systemImage: "pip.enter")
                    }
                }
                Divider()
                Button { computer.sleep() } label: { Label("Pôr para dormir", systemImage: "moon") }
            }
            Button { confirmRestart = true } label: { Label("Reiniciar o computador", systemImage: "arrow.clockwise") }
            if let stats, computer.phase == .awake {
                Divider()
                Text(stats.line)
            }
        } label: { Image(systemName: "ellipsis") }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .accessibilityLabel("Mais opções da tela")
    }
}

/// The Mac's clipboard on the computer's screen (Pessoa1 asked for ⌘C/⌘V both ways).
enum ScreenClipboard {
    /// Which screen a viewer port shows (47080 is screen 1, 47079+N is screen N).
    static func screen(port: Int) -> Int { max(1, port - 47079) }
    /// The VNC server here (x11vnc) only takes Latin-1 text: accents yes, emoji and other scripts no.
    static func fitsVNC(_ text: String) -> Bool { text.unicodeScalars.allSatisfy { $0.value <= 0xFF } }
    /// The other text goes in with xclip (installed on first use, like the iPhone's copy), then ctrl+V.
    static func pasteScript(_ text: String, screen: Int) -> String {
        let b64 = Data(String(text.prefix(100_000)).utf8).base64EncodedString()
        return "export DISPLAY=:\(screen); command -v xclip >/dev/null || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xclip >/dev/null 2>&1; "
            + "echo \(b64) | base64 -d | xclip -selection clipboard -i >/dev/null 2>&1 && xdotool key --clearmodifiers ctrl+v"
    }
}

/// The VM's screen over VNC, drawn by noVNC's RFB module (served by the VM itself at
/// 127.0.0.1:47080). Our own small page; the password goes in through JavaScript, never a URL.
struct LiveScreen: NSViewRepresentable {
    let password: String
    let interactive: Bool
    /// The screen's viewer on this Mac (47080 for screen 1, 47079+N for screen N).
    var port: Int = 47080
    /// Frames coming (connected) or not (disconnected, reconnecting).
    var onLive: ((Bool) -> Void)? = nil

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(context.coordinator, name: "log")
        config.userContentController.add(context.coordinator, name: "paste")
        config.userContentController.add(context.coordinator, name: "clipboard")
        let web = WKWebView(frame: .zero, configuration: config)
        web.isInspectable = true
        web.navigationDelegate = context.coordinator
        let page = Self.page
            .replacingOccurrences(of: "__PASSWORD__", with: Self.jsString(password))
            .replacingOccurrences(of: "__VIEW_ONLY__", with: interactive ? "false" : "true")
            .replacingOccurrences(of: "__PORT__", with: String(port))
        web.loadHTMLString(page, baseURL: URL(string: "http://127.0.0.1:\(port)/")!)
        context.coordinator.interactive = interactive
        context.coordinator.onLive = onLive
        context.coordinator.screen = ScreenClipboard.screen(port: port)
        if interactive { DispatchQueue.main.async { web.window?.makeFirstResponder(web) } }
        return web
    }

    func updateNSView(_ web: WKWebView, context: Context) {
        context.coordinator.onLive = onLive
        guard context.coordinator.interactive != interactive else { return }
        context.coordinator.interactive = interactive
        web.evaluateJavaScript("window.setViewOnly && window.setViewOnly(\(interactive ? "false" : "true"))")
        if interactive { web.window?.makeFirstResponder(web) }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        var interactive = false
        var onLive: ((Bool) -> Void)?
        var screen = 1
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            // ⌘V on the screen (Pessoa1): the Mac's clipboard goes into the computer and is pasted there.
            if message.name == "paste" {
                guard interactive, let web = message.webView else { return }
                let text = NSPasteboard.general.string(forType: .string) ?? ""
                if ScreenClipboard.fitsVNC(text) {
                    web.evaluateJavaScript("window.pasteText(\(LiveScreen.jsString(text)))")
                } else {
                    // Emoji and other letters the VNC clipboard (Latin-1) can't carry: set there with xclip.
                    let script = ScreenClipboard.pasteScript(text, screen: screen)
                    Task { _ = await ComputerModel.shell(script) }
                }
                return
            }
            // What you copied on the screen (⌘C, or Copiar in its menu) comes to the Mac's clipboard.
            if message.name == "clipboard" {
                guard interactive, let text = message.body as? String, !text.isEmpty else { return }
                if NSPasteboard.general.string(forType: .string) != text {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                }
                return
            }
            let text = "\(message.body)"
            NSLog("LiveScreen: %@", text)
            if text == "connected" { onLive?(true) } else if text.hasPrefix("disconnect") { onLive?(false) }
        }
        func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { NSLog("LiveScreen fail: %@", e.localizedDescription) }
        func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { NSLog("LiveScreen fail: %@", e.localizedDescription) }
    }

    static func jsString(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
        return String(decoding: data, as: UTF8.self) + "[0]"
    }

    private static let page = """
    <!doctype html><html><head><meta charset="utf-8">
    <style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#s{width:100%;height:100%}
    #m{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#aaa;font:13px -apple-system}</style>
    </head><body><div id="s"></div><div id="m">Conectando…</div>
    <script>const log = (m) => window.webkit?.messageHandlers?.log?.postMessage(String(m));
    window.addEventListener("error", (e) => log("error " + e.message + " " + (e.filename || "")));
    window.addEventListener("unhandledrejection", (e) => log("rejection " + e.reason));</script>
    <script type="module">
    import RFB from "./core/rfb.js";
    const msg = document.getElementById("m");
    let rfb, viewOnly = __VIEW_ONLY__;
    function connect() {
      rfb = new RFB(document.getElementById("s"), "ws://127.0.0.1:__PORT__/websockify", { credentials: { password: __PASSWORD__ } });
      rfb.scaleViewport = true; rfb.resizeSession = false; rfb.viewOnly = viewOnly; rfb.focusOnClick = true;
      rfb.addEventListener("connect", () => { msg.style.display = "none"; log("connected"); });
      rfb.addEventListener("securityfailure", (e) => log("security " + e.detail.reason));
      rfb.addEventListener("disconnect", (e) => { log("disconnect clean=" + e.detail.clean); msg.textContent = "Reconectando…"; msg.style.display = "flex"; setTimeout(connect, 1500); });
      rfb.addEventListener("credentialsrequired", () => rfb.sendCredentials({ password: __PASSWORD__ }));
      // The computer's clipboard only after you copied (⌘C/⌘X, or a right click's menu): selecting
      // text there changes it too, and that shouldn't replace what's on the Mac.
      rfb.addEventListener("clipboard", (e) => { if (!viewOnly && Date.now() < copyUntil) window.webkit?.messageHandlers?.clipboard?.postMessage(e.detail.text); });
    }
    window.setViewOnly = (v) => { viewOnly = v; if (rfb) { rfb.viewOnly = v; if (!v) rfb.focus(); } };
    // Mac shortcuts on Linux (Pessoa1): ⌘ never reaches the computer; ⌘+key is ctrl+key there
    // (⌘C copies, ⌘T opens a tab…), ⌘←/→ go to the line's start/end. ⌘Q/⌘H/⌘M stay with the Mac.
    const XK = { ctrl: 0xffe3, Home: 0xff50, End: 0xff57, BackSpace: 0xff08, Tab: 0xff09, Return: 0xff0d, Delete: 0xffff };
    const NAMED = { Tab: XK.Tab, Enter: XK.Return, Backspace: XK.BackSpace, Delete: XK.Delete };
    let copyUntil = 0;
    const held = new Set();
    function chord(keysyms) {
      keysyms.forEach((k) => rfb.sendKey(k, null, true));
      [...keysyms].reverse().forEach((k) => rfb.sendKey(k, null, false));
    }
    function keysymFor(e) {
      if (/^Key[A-Z]$/.test(e.code)) return e.code.charCodeAt(3) + 32;
      if (/^Digit[0-9]$/.test(e.code)) return e.code.charCodeAt(5);
      if (NAMED[e.key]) return NAMED[e.key];
      if (e.key.length === 1 && e.key.charCodeAt(0) < 0x100) return e.key.toLowerCase().charCodeAt(0);
      return null;
    }
    window.addEventListener("keydown", (e) => {
      if (viewOnly || !rfb) return;
      if ((e.ctrlKey && !e.metaKey) && (e.code === "KeyC" || e.code === "KeyX")) copyUntil = Date.now() + 3000;
      if (e.key === "Meta") { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (!e.metaKey) return;
      if (["KeyQ", "KeyH", "KeyM", "Backquote"].includes(e.code)) { e.stopImmediatePropagation(); return; } // the Mac's
      e.preventDefault(); e.stopImmediatePropagation();
      held.add(e.code);
      if (e.code === "ArrowLeft") return chord([XK.Home]);
      if (e.code === "ArrowRight") return chord([XK.End]);
      if (e.code === "ArrowUp") return chord([XK.ctrl, XK.Home]);
      if (e.code === "ArrowDown") return chord([XK.ctrl, XK.End]);
      if (e.code === "KeyV") { if (!e.repeat) window.webkit?.messageHandlers?.paste?.postMessage(""); return; }
      if (e.code === "KeyC" || e.code === "KeyX") copyUntil = Date.now() + 3000;
      const k = keysymFor(e);
      if (k !== null) chord([XK.ctrl, k]);
    }, true);
    window.addEventListener("keyup", (e) => {
      if (viewOnly) return;
      if (e.key === "Meta") { held.clear(); e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (held.delete(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    window.addEventListener("mousedown", (e) => { if (e.button === 2) copyUntil = Date.now() + 10000; }, true);
    // From the Mac's ⌘V: into the computer's clipboard, then ctrl+V where the cursor is.
    window.pasteText = (text) => {
      if (!rfb || viewOnly) return;
      if (text) rfb.clipboardPasteFrom(text);
      chord([XK.ctrl, 0x76]);
    };
    connect();
    </script></body></html>
    """
}
