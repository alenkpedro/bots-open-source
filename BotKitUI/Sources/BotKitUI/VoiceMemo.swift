// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AVFoundation

/// A voice message in the chat: play/pause in the accent, a bar of little peaks that fills as it
/// plays, the time, and "Ver texto" to read what it says. `load` fetches the audio file (from
/// this Mac's disk, or downloaded on the iPhone) the first time you play.
public struct VoiceMemoBubble: View {
    let transcript: String
    let load: () async -> URL?
    @Environment(\.accentColors) private var accent
    @State private var player: AVAudioPlayer?
    @State private var delegate: Finished?
    @State private var playing = false
    @State private var progress: Double = 0
    @State private var duration: Double?
    @State private var loading = false
    @State private var failed = false
    @State private var showText = false
    /// Who this memo is among the voice messages: one starting pauses the others (VoiceNowPlaying).
    @State private var id = UUID()

    public init(transcript: String, load: @escaping () async -> URL?) { self.transcript = transcript; self.load = load }

    /// Peaks that look like speech but are the same every time for the same words.
    private var peaks: [Double] {
        var h = UInt64(5381)
        return (0..<28).map { i in
            h = h &* 33 &+ UInt64(transcript.unicodeScalars.dropFirst(i % max(1, transcript.count)).first?.value ?? 7)
            return 0.25 + Double(h % 75) / 100
        }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.sm) {
                Button(action: toggle) {
                    ZStack {
                        Circle().fill(accent.fill)
                        if loading { ProgressView().controlSize(.small).tint(accent.onFill) }
                        else { Image(systemName: playing ? "pause.fill" : "play.fill").font(.system(size: 14, weight: .bold)).foregroundStyle(accent.onFill) }
                    }
                    .frame(width: 36, height: 36)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(playing ? "Pausar o áudio" : "Ouvir o áudio")
                HStack(alignment: .center, spacing: 2) {
                    ForEach(Array(peaks.enumerated()), id: \.offset) { i, p in
                        Capsule().fill(Double(i) / Double(peaks.count) < progress ? accent.ink : Color.textSubtle)
                            .frame(width: 3, height: 26 * p)
                    }
                }
                .frame(height: 28)
                .accessibilityHidden(true)
                Text(timeLabel).textStyle(.small).monospacedDigit().foregroundStyle(Color.textMuted)
            }
            if failed { Text("Não deu para tocar este áudio.").textStyle(.small).foregroundStyle(Color.textMuted) }
            Button { withAnimation(.easeOut(duration: Motion.fast)) { showText.toggle() } } label: {
                Text(showText ? "Esconder texto" : "Ver texto").textStyle(.small).foregroundStyle(accent.ink)
            }
            .buttonStyle(.plain)
            if showText {
                if player == nil && progress == 0 {
                    Text(transcript).textStyle(.body).foregroundStyle(Color.text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                } else {
                    // While it plays (Grok Bot 0.57.0): the word being said stands out, and a tap on a word plays from there.
                    let now = Self.wordAt(progress, in: words)
                    FlowRow(spacing: 4) {
                        ForEach(Array(words.enumerated()), id: \.offset) { i, w in
                            Text(w.text).textStyle(.body)
                                .fontWeight(i == now ? .semibold : .regular)
                                .foregroundStyle(i == now ? accent.ink : i < now ? Color.text : Color.textMuted)
                                .contentShape(Rectangle())
                                .onTapGesture { seek(to: w.start) }
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(transcript)
                }
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .frame(maxWidth: 360, alignment: .leading)
        .task(id: playing) {
            while playing, !Task.isCancelled, let p = player {
                progress = p.duration > 0 ? p.currentTime / p.duration : 0
                try? await Task.sleep(for: .milliseconds(80))
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: VoiceNowPlaying.started)) { n in
            if (n.object as? UUID) != id, playing { player?.pause(); playing = false }
        }
        .onDisappear {
            // Only the memo that was playing gives the audio session back (music paused for it comes
            // back); one scrolled past without playing leaves alone whatever else is using it.
            let wasPlaying = playing
            player?.stop(); playing = false
            #if os(iOS)
            if wasPlaying { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
            #endif
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Áudio: \(transcript)")
    }

    /// Each word and where it starts, as a share of the audio: by its letters (no timings come with the audio).
    private var words: [(text: String, start: Double, end: Double)] {
        let list = transcript.split(whereSeparator: \.isWhitespace).map(String.init)
        let weights = list.map { Double($0.count + 2) }
        let total = max(1, weights.reduce(0, +))
        var at = 0.0
        return zip(list, weights).map { w, k in defer { at += k / total }; return (w, at, at + k / total) }
    }
    static func wordAt(_ progress: Double, in words: [(text: String, start: Double, end: Double)]) -> Int {
        guard progress > 0 else { return -1 }
        return words.firstIndex { progress < $0.end } ?? words.count - 1
    }
    private func seek(to share: Double) {
        if let player {
            player.currentTime = share * player.duration; progress = share
            if !playing { VoiceNowPlaying.announce(id); player.play(); playing = true }
        } else {
            toggle()
            Task { while player == nil && loading { try? await Task.sleep(for: .milliseconds(50)) }; if let player { player.currentTime = share * player.duration; progress = share } }
        }
    }

    private var timeLabel: String {
        let total = duration ?? Double(max(1, transcript.split(separator: " ").count)) / 2.6   // ~ words per second until it loads
        let shown = playing || progress > 0 ? total * progress : total
        return String(format: "%d:%02d", Int(shown) / 60, Int(shown) % 60)
    }

    private func toggle() {
        if let player {
            if playing { player.pause(); playing = false } else { VoiceNowPlaying.announce(id); player.play(); playing = true }
            return
        }
        guard !loading else { return }   // taps while it loads made one player each, all playing
        loading = true
        Task {
            defer { loading = false }
            guard let url = await load(), let p = try? AVAudioPlayer(contentsOf: url) else { failed = true; return }
            #if os(iOS)
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
            try? AVAudioSession.sharedInstance().setActive(true)
            #endif
            let d = Finished {
                playing = false; progress = 1
                #if os(iOS)
                try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                #endif
            }
            p.delegate = d
            delegate = d; player = p; duration = p.duration
            VoiceNowPlaying.announce(id)
            p.play(); playing = true
        }
    }
}

private final class Finished: NSObject, AVAudioPlayerDelegate {
    let done: @MainActor () -> Void
    init(_ done: @escaping @MainActor () -> Void) { self.done = done }
    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) { Task { @MainActor in done() } }
}
