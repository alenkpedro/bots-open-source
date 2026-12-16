// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import CryptoKit
import BotKitUI

// Updates without the App Store: the app reads a small feed (BotsUpdateFeed, on the project's
// GitHub Pages), downloads the new version in the background, checks it was signed with the
// project's key (BotsUpdatePublicKey, Ed25519; scripts/update-sign.mjs signs each release), and
// asks once it's ready. Restarting swaps the app in place and opens it again; the new version
// then installs its newer agent by itself (MacSetup.refreshAgentIfNeeded).

struct UpdateFeed: Decodable {
    let version: String
    let build: Int
    /// The universal app (both kinds of Mac): what older versions download.
    let url: URL
    let signature: String
    var notes: String?
    /// The same app with only this Mac's half (Apple or Intel): about half the download.
    var url_arm64: URL?
    var signature_arm64: String?
    var url_x86_64: URL?
    var signature_x86_64: String?

    /// The smallest download that runs on this Mac.
    var forThisMac: (url: URL, signature: String) {
        #if arch(arm64)
        if let u = url_arm64, let s = signature_arm64 { return (u, s) }
        #else
        if let u = url_x86_64, let s = signature_x86_64 { return (u, s) }
        #endif
        return (url, signature)
    }
}

@MainActor @Observable
final class Updater {
    enum State: Equatable { case idle, checking, downloading, ready(version: String), upToDate, failed(String) }
    private(set) var state: State = .idle
    /// 0…1 while downloading (the new version is ~100 MB: without a number it looked stuck).
    private(set) var progress: Double = 0
    /// "Depois" hides the card until the next launch.
    var dismissed = false
    private var staged: URL?
    private var timer: Task<Void, Never>?
    private var activation: NSObjectProtocol?
    private var lastQuietCheck = Date.distantPast

    static let shared = Updater()
    /// A short-lived link to a file in the private repository (Edge Function download), asked with this
    /// account's session; RootView sets it. Without it (signed out), a private update isn't downloaded.
    var link: ((String) async throws -> URL)?

    var currentVersion: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?" }
    private var currentBuild: Int {
        #if DEBUG
        // `-pretendBuild 1`: act as an older build, to watch a real update download (tests only).
        if UserDefaults.standard.object(forKey: "pretendBuild") != nil { return UserDefaults.standard.integer(forKey: "pretendBuild") }
        #endif
        return Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
    }
    private var feedURL: URL? { (Bundle.main.object(forInfoDictionaryKey: "BotsUpdateFeed") as? String).flatMap(URL.init(string:)) }
    private var publicKey: Curve25519.Signing.PublicKey? {
        (Bundle.main.object(forInfoDictionaryKey: "BotsUpdatePublicKey") as? String)
            .flatMap { Data(base64Encoded: $0) }.flatMap { try? Curve25519.Signing.PublicKey(rawRepresentation: $0) }
    }

    /// A quiet check a little after launch, then every six hours.
    func start() {
        #if DEBUG
        // `-previewUpdate 0.2.0`: shows the card as if that version were downloaded (screenshots only).
        if let v = UserDefaults.standard.string(forKey: "previewUpdate") { state = .ready(version: v); return }
        #endif
        timer?.cancel()
        // Back to the app: a quiet check too (at most every 10 minutes), so a new version shows up soon
        // after it's out, not up to an hour later (testers, 21/10).
        activation = NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self, Date().timeIntervalSince(self.lastQuietCheck) > 600 else { return }
                await self.check(quiet: true)
            }
        }
        timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(20))
            while !Task.isCancelled {
                await self?.check(quiet: true)
                try? await Task.sleep(for: .seconds(3600))   // hourly: a new version shows up the same day
            }
        }
    }

    func check(quiet: Bool = false) async {
        if quiet && (DirectServer.current != nil || !LocalServer.requested) { return }
        if quiet { lastQuietCheck = Date() }
        if case .ready = state { return }
        if state == .downloading || state == .checking { return }
        guard let feedURL, let publicKey else { if !quiet { state = .failed("Este app não tem atualizações configuradas.") }; return }
        // Bots Beta built on this Mac (no feed of its own) sits next to Bots: it never "updates" into it.
        if DevChannel.isOn && DevChannel.feed == nil { if !quiet { state = .failed("A beta deste Mac é instalada à mão (scripts/beta-mac.sh).") }; return }
        state = .checking
        do {
            // A dev build also reads its own feed and takes the newer build: the next normal version
            // (always a higher build) brings it back to the normal channel.
            var feeds: [UpdateFeed] = []
            for url in [feedURL, DevChannel.feed].compactMap({ $0 }) {
                var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
                req.timeoutInterval = 20
                if let (data, _) = try? await URLSession.shared.data(for: req), let f = try? JSONDecoder().decode(UpdateFeed.self, from: data) { feeds.append(f) }
            }
            guard let feed = feeds.max(by: { $0.build < $1.build }) else { throw URLError(.badServerResponse) }
            guard feed.build > currentBuild else { state = .upToDate; return }
            state = .downloading
            progress = 0
            let pick = feed.forThisMac
            let file = try await download(try await resolve(pick.url))
            defer { try? FileManager.default.removeItem(at: file) }
            // Read, checked and unzipped off the main thread (the window froze for seconds each time).
            let signature = pick.signature
            let unpacked: URL? = try await Task.detached {
                let zip = try Data(contentsOf: file)
                guard let sig = Data(base64Encoded: signature), publicKey.isValidSignature(sig, for: zip) else { return nil }
                return try Self.unpack(zip)
            }.value
            guard let unpacked else { state = .failed("A versão baixada não tem a assinatura do Bots; foi descartada."); return }
            staged = unpacked
            state = .ready(version: feed.version)
        } catch {
            state = quiet ? .idle : .failed("Não deu para procurar atualizações agora.")
        }
    }

    /// A feed's url for a private file (…/functions/v1/download?file=v1.0.9/Bots-mac.zip) becomes the
    /// link the download function gives this account; any other url is downloaded as it is.
    private func resolve(_ url: URL) async throws -> URL {
        guard url.path.hasSuffix("/functions/v1/download"),
              let file = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "file" })?.value else { return url }
        guard let link else { throw URLError(.userAuthenticationRequired) }
        return try await link(file)
    }

    /// Downloads to a temporary file, reporting how far it got.
    private func download(_ url: URL) async throws -> URL {
        var watch: NSKeyValueObservation?
        defer { watch?.invalidate() }
        return try await withCheckedThrowingContinuation { (done: CheckedContinuation<URL, Error>) in
            let task = URLSession.shared.downloadTask(with: url) { file, response, error in
                if let error { return done.resume(throwing: error) }
                guard let file, (response as? HTTPURLResponse)?.statusCode == 200 else { return done.resume(throwing: URLError(.badServerResponse)) }
                // The file is gone once this returns: keep it.
                let kept = FileManager.default.temporaryDirectory.appending(path: "bots-update-\(UUID().uuidString).zip")
                do { try FileManager.default.moveItem(at: file, to: kept); done.resume(returning: kept) } catch { done.resume(throwing: error) }
            }
            watch = task.progress.observe(\.fractionCompleted) { p, _ in
                let value = p.fractionCompleted
                Task { @MainActor [weak self] in self?.progress = value }
            }
            task.resume()
        }
    }

    /// Unzips next to the caches and checks it's really Bots.
    nonisolated private static func unpack(_ zip: Data) throws -> URL {
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appending(path: "bots-update-\(UUID().uuidString)")
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let archive = dir.appending(path: "Bots.zip")
        try zip.write(to: archive)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        p.arguments = ["-x", "-k", archive.path, dir.path]
        try p.run(); p.waitUntilExit()
        let app = dir.appending(path: "Bots.app")
        guard p.terminationStatus == 0, Bundle(url: app)?.bundleIdentifier == Bundle.main.bundleIdentifier else {
            throw SetupError("O pacote baixado não é o Bots.")
        }
        return app
    }

    /// Quits, swaps the app in place and opens the new one (a tiny script does the swap once we're gone).
    func installAndRelaunch() {
        guard let staged else { return }
        let target = Bundle.main.bundlePath
        // The paths go in as arguments, not inside the script: a folder with an apostrophe in its
        // name (O'Brien) broke it, and the app quit without coming back.
        let script = """
        #!/bin/zsh
        while kill -0 "$1" 2>/dev/null; do sleep 0.3; done
        T="$2"; N="$3"
        rm -rf "$T.old" && mv "$T" "$T.old" && mv "$N" "$T" && rm -rf "$T.old" || { [[ -d "$T" ]] || mv "$T.old" "$T"; }
        xattr -dr com.apple.quarantine "$T" 2>/dev/null
        open "$T"
        """
        let url = FileManager.default.temporaryDirectory.appending(path: "bots-swap.sh")
        do {
            try script.write(to: url, atomically: true, encoding: .utf8)
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/bin/zsh")
            p.arguments = [url.path, String(ProcessInfo.processInfo.processIdentifier), target, staged.path]
            try p.run()
            NSApp.terminate(nil)
        } catch { state = .failed("Não deu para instalar a atualização.") }
    }
}

/// When a version is ready: a round blue button beside "Conectar aplicativos" (it slides in and
/// opens into "Atualizar" under the pointer, like the original); clicking it opens UpdateDialog.
struct UpdateButton: View {
    @Bindable var updater: Updater
    let open: () -> Void
    /// Where it opens toward: over its left neighbour in the sidebar's bottom row (it sits at the right end).
    var opensLeft = true
    @State private var hover = false
    @State private var shown = false
    @State private var leaving: Task<Void, Never>?
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        if case .ready = updater.state {
            // Its place in the row stays a 32-pt circle; "Atualizar" opens over the neighbour instead of
            // pushing it. Growing used to move the row under the pointer, macOS took that as the pointer
            // leaving, and it shut and opened over and over (Alex's video, 20/10).
            Color.clear.frame(width: 32, height: 32)
                .overlay(alignment: opensLeft ? .trailing : .center) { pill }
                .zIndex(1)
        }
    }

    /// Open, it's this wide; the words are always inside and only show as it grows. The words used to come in
    /// first, drawn to the right of the circle, so the pill slid out from under a still pointer and shut and
    /// opened over and over (Alex's video, 28/10). Now only the width changes, and its right end stays put.
    private static let openWidth: CGFloat = 106

    private var pill: some View {
        Button(action: open) {
            HStack(spacing: Space.xs) {
                Image(systemName: "icloud.and.arrow.down").font(.system(size: 14, weight: .semibold))
                Text("Atualizar").textStyle(.callout).fontWeight(.semibold).lineLimit(1).fixedSize()
                    .opacity(hover ? 1 : 0)
            }
            .fixedSize()
            .padding(.leading, 9)   // closed, the icon sits in the middle of the 32-pt circle
            .frame(width: hover ? Self.openWidth : 32, height: 32, alignment: .leading)
            .foregroundStyle(accent.onFill)
            .background(Capsule().fill(accent.fill))
            .clipShape(Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .scaleEffect(shown || reduce ? 1 : 0.4)   // Reduzir movimento: it only fades in
        .opacity(shown ? 1 : 0)
        .onHover { h in
            leaving?.cancel()
            if h { withAnimation(Motion.spring) { hover = true }; return }
            // A beat before closing: a tracking area redrawn under a still pointer says "left" for an instant.
            leaving = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(150))
                guard !Task.isCancelled else { return }
                withAnimation(Motion.spring) { hover = false }
            }
        }
        .onAppear { withAnimation(.spring(response: 0.45, dampingFraction: 0.6).delay(0.2)) { shown = true } }
        .help("Nova versão pronta")
        .accessibilityLabel("Atualizar o Bots")
    }
}

/// Signed out, a new version downloaded: a bar on top of the sign-in with Atualizar (the dialog, then restart).
struct SignedOutUpdate: View {
    @Bindable var updater: Updater
    let open: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        if case .ready(let version) = updater.state {
            HStack(spacing: Space.sm) {
                Image(systemName: "icloud.and.arrow.down").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.accent)
                Text("O Bots \(version) está pronto. Atualize antes de entrar.").textStyle(.body).foregroundStyle(Color.text)
                Button("Atualizar", action: open).buttonStyle(BotButtonStyle(.primary, size: .sm))
            }
            .padding(.leading, Space.md).padding(.trailing, Space.xs).padding(.vertical, Space.xs)
            .background(Capsule().fill(Color.surface))
            .overlay(Capsule().stroke(Color.border, lineWidth: 1))
            .compositingGroup().elevation(Elevation.pop)
            .padding(.top, Space.xl)
            .transition(.slide(from: .top, reduce: reduce))
        }
    }
}

/// The update dialog: opened by the blue button or by "Procurar atualizações", it always says
/// what's happening (looking, downloading, up to date, what went wrong) instead of staying silent.
struct UpdateDialog: View {
    @Bindable var updater: Updater
    let close: () -> Void
    /// When the milestone's confetti started (once, when the dialog opens).
    @State private var party = Date()
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        ZStack {
            Color.overlay.opacity(0.5).ignoresSafeArea().onTapGesture(perform: close).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Space.sm) {
                switch updater.state {
                case .ready(let version) where WhatsNew.isMilestone(version):
                    VStack(spacing: Space.xs) {
                        Text(WhatsNew.short(version))
                            .font(.system(size: 64, weight: .black, design: .rounded)).tracking(-2)
                            .foregroundStyle(LinearGradient(colors: [BotHue.all[0], BotHue.all[1], BotHue.all[6], BotHue.all[3], BotHue.all[4]], startPoint: .topLeading, endPoint: .bottomTrailing))
                        Text("O Bots \(WhatsNew.short(version)) chegou").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text("Reinicie para comemorar com a gente. Suas conversas, seus Bots e as tarefas em andamento continuam onde estão.")
                            .textStyle(.body).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity)
                    // No confetti with Reduzir movimento, as in Novidades (CelebrationHeader).
                    .overlay(alignment: .top) { if !reduce { Confetti(start: party, count: 90).frame(height: 360).offset(y: -60).allowsHitTesting(false) } }
                    buttons(cancel: "Agora não", main: "Atualizar") { updater.installAndRelaunch() }
                case .ready(let version):
                    Text("Nova versão pronta").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text("Reinicie para terminar de instalar o Bots \(version). Suas conversas, seus Bots e as tarefas em andamento continuam onde estão.")
                        .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    buttons(cancel: "Agora não", main: "Atualizar") { updater.installAndRelaunch() }
                case .checking, .idle:
                    progress("Procurando atualizações…")
                case .downloading:
                    progress(updater.progress > 0 ? "Baixando a versão nova… \(Int(updater.progress * 100))%" : "Baixando a versão nova…")
                    ProgressView(value: updater.progress).progressViewStyle(.linear)
                case .upToDate:
                    Text("Você está na versão mais nova").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text("O Bots \(updater.currentVersion) é a versão mais recente. Ele procura sozinho de tempos em tempos e avisa quando sair outra.")
                        .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    buttons(cancel: nil, main: "Ok", action: close)
                case .failed(let why):
                    Text("Não deu para procurar").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(why).textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    buttons(cancel: "Fechar", main: "Tentar de novo") { Task { await updater.check() } }
                }
            }
            .padding(Space.lg)
            .frame(width: 420, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
            .compositingGroup().elevation(Elevation.modal)
            .animation(.easeOut(duration: Motion.fast), value: updater.state)
            .transition(.pop(scale: 0.96, reduce: reduce))
        }
        .dialogModal()
    }

    private func progress(_ text: String) -> some View {
        HStack(spacing: Space.sm) {
            ProgressView().controlSize(.small)
            Text(text).textStyle(.body).foregroundStyle(Color.text)
            Spacer()
            Button("Fechar", action: close).buttonStyle(BotButtonStyle(.ghost, size: .sm)).keyboardShortcut(.cancelAction)
        }
    }

    private func buttons(cancel: String?, main: String, action: @escaping () -> Void) -> some View {
        HStack(spacing: Space.sm) {
            if let cancel {
                Button(action: close) { Text(cancel).frame(maxWidth: .infinity) }
                    .buttonStyle(BotButtonStyle(.secondary, size: .md)).keyboardShortcut(.cancelAction)
            }
            Button(action: action) { Text(main).frame(maxWidth: .infinity) }
                .buttonStyle(BotButtonStyle(.primary, size: .md)).keyboardShortcut(.defaultAction)
        }
        .padding(.top, Space.sm)
    }
}
