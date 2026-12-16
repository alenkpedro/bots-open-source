// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// "Ensinar uma tarefa": over the app, the Bot's own computer (the VM) opens large with you in
/// control. You get ready, start the recording, do the task, stop. The VM records its own screen
/// into the Bot's workspace (ensinos/), and the video is attached to a message so the Bot can
/// learn the steps. Nothing on your Mac is recorded.
@MainActor @Observable
final class TaskRecorder {
    enum Phase: Equatable { case idle, preparing, ready, recording(since: Date), saving, failed(String) }
    private(set) var phase: Phase = .idle
    /// Teaching a task (with recording), or helping the Bot when it asked you to take over.
    enum Mode: Equatable { case teach, help(String) }
    private(set) var mode: Mode = .teach
    /// The teaching overlay is open.
    var showStage: Bool { phase != .idle }
    /// The finished recording, waiting for its conversation to pick it up.
    var finished: (conversationId: String, url: URL)?

    static let maxMinutes = 10
    private var conversationId: String?
    private var fileName: String?
    /// The screen the overlay shows and hands you (a Bot's own, for a help request).
    private(set) weak var computer: ComputerModel?

    var isRecording: Bool { if case .recording = phase { true } else { false } }
    /// Which opening this is: closing (or opening again) moves it on, so work still finishing from
    /// before (waking the computer, starting ffmpeg) does nothing once you closed it.
    private var session = 0

    /// Opens the overlay: wakes the Bot's computer and hands you the controls. Recording starts later.
    /// The Bot asked you to take over (sign in, CAPTCHA…): same screen, no recording; it waits for you.
    /// Helping the Bot (Assumir), not teaching it.
    var isHelping: Bool { if case .help = mode { true } else { false } }

    func openHelp(reason: String, computer: ComputerModel) {
        guard phase == .idle else { return }
        mode = .help(reason)
        self.computer = computer
        fileName = nil
        phase = .preparing
        session += 1
        let mine = session
        Task {
            let awake = await computer.awake()
            guard mine == session else { return }   // closed meanwhile: the Bot isn't left waiting on you
            guard awake else { phase = .failed("O computador do Bot não ligou."); return }
            computer.takenOver = true
            if phase == .preparing { phase = .ready }
        }
    }

    func open(for conversationId: String, computer: ComputerModel) {
        guard phase == .idle else { return }
        mode = .teach
        self.conversationId = conversationId
        self.computer = computer
        phase = .preparing
        session += 1
        let mine = session
        Task {
            let awake = await computer.awake()
            guard mine == session else { return }
            guard awake else {
                phase = .failed("O computador do Bot não ligou. Veja a aba Computador nos detalhes.")
                return
            }
            computer.takenOver = true
            if phase == .preparing { phase = .ready }
        }
    }

    func startRecording() {
        guard phase == .ready else { return }
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd HH'h'mm"
        let name = "Ensino \(f.string(from: .now)).mp4"
        fileName = name
        phase = .preparing
        let mine = session
        Task {
            // ffmpeg grabs the VM's own screen (:1) into the shared workspace, as a transient systemd
            // service (a background job would die with the shell session); -t caps the length.
            let script = """
            mkdir -p /workspace/ensinos && sudo systemctl reset-failed bots-lesson 2>/dev/null
            sudo systemd-run --quiet --unit=bots-lesson --uid=$(id -u) --gid=$(id -g) --setenv=DISPLAY=:1 \
              --working-directory=/workspace/ensinos ffmpeg -loglevel error -y -f x11grab -framerate 10 -video_size 1280x800 -i :1 \
              -t \(Self.maxMinutes * 60) -c:v libx264 -preset ultrafast -crf 28 -pix_fmt yuv420p "\(name)"
            """
            let started = await ComputerModel.shell(script) != nil
            guard mine == session else {
                // Closed while it was starting: the recording stops and goes away (it kept going with the overlay closed).
                if started { _ = await ComputerModel.shell("sudo systemctl kill -s INT bots-lesson 2>/dev/null; rm -f \"/workspace/ensinos/\(name)\"") }
                return
            }
            if started { phase = .recording(since: .now) }
            else { phase = .failed("Não deu para começar a gravação no computador do Bot.") }
        }
    }

    /// Stops the recording (if any) and closes. send = false throws the recording away.
    func close(send: Bool = true) {
        guard phase != .idle else { return }
        let wasRecording = isRecording
        session += 1
        let preparing = phase == .preparing
        phase = wasRecording ? .saving : preparing ? .idle : phase
        Task {
            if wasRecording {
                // SIGINT lets ffmpeg finish the file properly; wait until it has exited.
                _ = await ComputerModel.shell("sudo systemctl kill -s INT bots-lesson 2>/dev/null; for i in $(seq 50); do systemctl is-active --quiet bots-lesson || break; sleep 0.2; done")
            }
            computer?.takenOver = false
            guard wasRecording, let fileName else { phase = .idle; return }
            let url = AppModel.workspace.appending(path: "ensinos/\(fileName)")
            if !send { try? FileManager.default.removeItem(at: url); phase = .idle; return }
            if let conversationId, FileManager.default.fileExists(atPath: url.path) {
                finished = (conversationId, url)
                phase = .idle
            } else {
                phase = .failed("A gravação não foi salva. Tente de novo.")
            }
        }
    }
}

/// The teaching overlay, over the whole app window (S04 + computer).
struct TeachStage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // Always dark, the way the island around the notch is: in the light theme its text was the near-black ink on
        // black (review, 09/11: the reason it failed and the instruction were unreadable).
        Group {
            if case .help = model.recorder.mode { helpStage } else { teachStage }
        }
        .environment(\.colorScheme, .dark)
    }

    /// Assumir, like Grok Bot's: the Bot's screen takes the whole window, edge to edge, with only
    /// "Você está no controle · Terminei" at the bottom; it grows out of the chat's card (Alex, 20/10).
    private var helpStage: some View {
        let recorder = model.recorder
        let c = recorder.computer ?? model.computer
        return ZStack(alignment: .bottom) {
            Color.black.ignoresSafeArea()
            Group {
                if case .awake = c.phase, let password = c.password, recorder.phase == .ready {
                    LiveScreen(password: password, interactive: true, port: c.viewerPort)
                        .aspectRatio(16 / 10, contentMode: .fit)
                } else if case .failed(let why) = recorder.phase {
                    VStack(spacing: Space.sm) {
                        Image(systemName: "exclamationmark.triangle").font(.system(size: 22)).foregroundStyle(Color.textMuted)
                        Text(why).textStyle(.body).foregroundStyle(Color.text)
                        Button("Fechar") { recorder.close() }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    }
                } else {
                    VStack(spacing: Space.sm) {
                        ProgressView().controlSize(.small)
                        Text("Conectando…").textStyle(.small).foregroundStyle(Color.textSubtle)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.top, 28)        // below the window's buttons
            .padding(.bottom, 56)     // room for the pill
            if recorder.phase == .ready {
                HStack(spacing: Space.sm) {
                    Image(systemName: "hand.point.up.left").font(.system(size: 12)).foregroundStyle(Color.textMuted)
                    Text("Você está no controle").textStyle(.small).foregroundStyle(Color.text)
                    Button("Terminei") { recorder.close() }
                        .buttonStyle(BotButtonStyle(.primary, size: .sm))
                        .keyboardShortcut(.return, modifiers: .command)
                        .help("Devolve o computador ao Bot, que continua daqui")
                }
                .padding(.leading, Space.md).padding(.trailing, Space.xs).frame(height: 36)
                .background(Capsule().fill(Color.surface2))
                .overlay(Capsule().stroke(Color.border, lineWidth: 1))
                .padding(.bottom, Space.md)
                .transition(.slide(from: .bottom, reduce: reduceMotion))
            }
        }
        // It only shows and hides: no bounce, and only a fade with Reduzir movimento.
        .motion(Motion.snappy, value: recorder.phase == .ready)
        .onAppear { c.startPolling() }
    }

    private var teachStage: some View {
        let recorder = model.recorder
        return ZStack {
            Color.black.opacity(0.72).ignoresSafeArea()
                .accessibilityHidden(true)
            VStack(spacing: Space.md) {
                topBar(recorder)
                Group {
                    let c = recorder.computer ?? model.computer
                    if case .awake = c.phase, let password = c.password {
                        LiveScreen(password: password, interactive: true, port: c.viewerPort)
                    } else if case .failed = recorder.phase {
                        ScreenViewer(state: .error)
                    } else {
                        ScreenViewer(state: .connecting)
                    }
                }
                .aspectRatio(16 / 10, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: Radius.md))
                .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(recorder.isRecording ? Color.danger : Color.border, lineWidth: recorder.isRecording ? 2 : 1))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                controlPill(recorder)
            }
            .padding(.horizontal, Space.sm).padding(.top, Space.xl).padding(.bottom, Space.md)
        }
        .dialogModal()
        .onAppear { model.computer.startPolling() }
    }

    @ViewBuilder private func topBar(_ recorder: TaskRecorder) -> some View {
        HStack(spacing: Space.md) {
            switch recorder.phase {
            case .failed(let why):
                Label(why, systemImage: "exclamationmark.triangle").textStyle(.body).foregroundStyle(Color.text)
            case .saving:
                Text("Salvando a gravação…").textStyle(.body).foregroundStyle(Color.textMuted)
            case .recording(let since):
                TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
                    Text("Gravando \(Self.clock(ctx.date.timeIntervalSince(since))). Faça a tarefa do seu jeito e pare quando terminar.")
                        .monospacedDigit().textStyle(.body).foregroundStyle(Color.text)
                }
            default:
                if case .help(let reason) = recorder.mode {
                    Text("O Bot pediu: \(reason) Quando terminar, toque em Terminei.").textStyle(.body).foregroundStyle(Color.text).lineLimit(2)
                } else {
                    Text("Faça a tarefa você mesmo enquanto grava. O Bot aprende os passos e consegue repeti-los sozinho depois.")
                        .textStyle(.body).foregroundStyle(Color.text)
                }
            }
            Spacer()
            if case .help = recorder.mode {
                Button("Terminei") { recorder.close() }.buttonStyle(CardButtonStyle(.primary)).frame(width: 120)
                    .help("Devolve o computador ao Bot, que continua daqui")
                    .disabled(recorder.phase != .ready)
            } else if recorder.isRecording {
                Button { recorder.close() } label: { Label("Parar gravação", systemImage: "stop.circle.fill") }
                    .buttonStyle(RecordButtonStyle())
                    .keyboardShortcut(.return, modifiers: .command)
            } else if case .failed = recorder.phase {
                EmptyView()
            } else {
                Button { recorder.startRecording() } label: { Label("Iniciar gravação", systemImage: "record.circle") }
                    .buttonStyle(RecordButtonStyle())
                    .disabled(recorder.phase != .ready)
            }
            IconButton("xmark", label: recorder.isRecording ? "Parar e fechar" : "Fechar") { recorder.close() }
                .disabled(recorder.phase == .saving)
        }
        .padding(.horizontal, Space.md)
    }

    @ViewBuilder private func controlPill(_ recorder: TaskRecorder) -> some View {
        if recorder.phase == .ready || recorder.isRecording {
            HStack(spacing: Space.sm) {
                Image(systemName: "hand.point.up.left").foregroundStyle(Color.textMuted)
                Text("Você está no controle").textStyle(.callout).foregroundStyle(Color.text)
                // Helping the Bot: Terminei is up top already, so just who has the screen.
                if recorder.mode == .teach {
                    Button(recorder.isRecording ? "Parar" : "Fechar") { recorder.close() }
                        .buttonStyle(CardButtonStyle(.outline)).frame(width: 100)
                }
            }
            .padding(.leading, Space.md).padding(.trailing, recorder.mode == .teach ? Space.xs : Space.md).frame(height: 44)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
        }
    }

    static func clock(_ t: TimeInterval) -> String { String(format: "%d:%02d", Int(t) / 60, Int(t) % 60) }
}

/// The red record / stop button.
struct RecordButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .textStyle(.callout).fontWeight(.medium).foregroundStyle(Color.onDanger)   // white was 2.8:1 on the dark theme's red
            .padding(.horizontal, Space.md).frame(height: 34)
            .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.danger.opacity(configuration.isPressed ? 0.8 : 1)))
            .opacity(enabled ? 1 : 0.5)
    }
}
