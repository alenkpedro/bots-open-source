// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AVFoundation

// A voice message you send a Bot (Alex, 13/11): the audio goes as an attachment, its words (written down on
// the device, VoiceRecorder.swift) are the message's text, and payload.voice says how long it is and the shape of
// its wave, so the player draws before the audio is downloaded. A normal text message: no new kind, no migration.

/// What payload.voice carries.
public struct VoiceNote: Codable, Equatable, Sendable {
    /// Seconds.
    public var duration: Double
    /// The wave's bars, 0…100 each (VoiceWaveform.count of them).
    public var peaks: [Int]
    /// False when the device couldn't write the words down: the text is then a note saying so.
    public var transcribed: Bool

    public static let maxPeaks = 64

    public init(duration: Double, peaks: [Int], transcribed: Bool) {
        self.duration = max(0, duration); self.peaks = Self.clean(peaks); self.transcribed = transcribed
    }

    private enum Keys: String, CodingKey { case duration, peaks, transcribed }
    /// Forgiving: a payload from another app version (numbers as strings, too many bars) still draws.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let d = (try? c.decode(Double.self, forKey: .duration)) ?? (try? c.decode(String.self, forKey: .duration)).flatMap(Double.init) ?? 0
        let raw = (try? c.decode([Double].self, forKey: .peaks)) ?? []
        self.init(duration: d.isFinite ? d : 0, peaks: raw.map { $0.isFinite ? Int($0.rounded()) : 0 },
                  transcribed: (try? c.decode(Bool.self, forKey: .transcribed)) ?? true)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode((duration * 10).rounded() / 10, forKey: .duration)
        try c.encode(peaks, forKey: .peaks)
        try c.encode(transcribed, forKey: .transcribed)
    }

    static func clean(_ peaks: [Int]) -> [Int] { peaks.prefix(maxPeaks).map { min(100, max(0, $0)) } }

    /// "0:12", "4:05".
    public static func clock(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.isFinite ? seconds.rounded(.down) : 0))
        return String(format: "%d:%02d", s / 60, s % 60)
    }
    /// What VoiceOver says for a length: "12 segundos", "1 minuto e 5 segundos".
    public static func spoken(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded())), m = s / 60, r = s % 60
        let secs = r == 1 ? "1 segundo" : "\(r) segundos"
        guard m > 0 else { return secs }
        let mins = m == 1 ? "1 minuto" : "\(m) minutos"
        return r == 0 ? mins : "\(mins) e \(secs)"
    }
}

/// The wave's shape from the loudness of the recording.
public enum VoiceWaveform {
    /// Bars kept in the payload: enough to look like speech, small enough to go in every message.
    public static let count = 48

    /// `envelope`: the loudest sample of each short slice of the recording (0…1). Each bar is the loudest
    /// slice in its stretch, against the loudest of all, lifted a little so a quiet voice still shows.
    public static func peaks(_ envelope: [Float], count: Int = count) -> [Int] {
        guard count > 0 else { return [] }
        guard !envelope.isEmpty else { return Array(repeating: 6, count: count) }
        let top = max(envelope.max() ?? 0, 0.02)   // silence stays low instead of blowing noise up to full bars
        let n = envelope.count
        return (0..<count).map { i in
            let lo = i * n / count, hi = max(lo + 1, (i + 1) * n / count)
            let v = Double(envelope[lo..<min(hi, n)].max() ?? 0) / Double(top)
            let shaped = 0.06 + 0.94 * min(1, max(0, v)).squareRoot()
            return min(100, max(4, Int((shaped * 100).rounded())))
        }
    }

    /// The payload's bars spread over `bars` drawn ones (0…1), when the room has more or fewer.
    static func resample(_ peaks: [Int], to bars: Int) -> [Double] {
        guard bars > 0 else { return [] }
        guard !peaks.isEmpty else { return Array(repeating: 0.12, count: bars) }
        return (0..<bars).map { i in
            let at = (Double(i) + 0.5) / Double(bars) * Double(peaks.count) - 0.5
            let a = peaks[min(peaks.count - 1, max(0, Int(at.rounded(.down))))]
            let b = peaks[min(peaks.count - 1, max(0, Int(at.rounded(.down)) + 1))]
            let t = at - at.rounded(.down)
            return max(0.08, min(1, (Double(a) * (1 - t) + Double(b) * t) / 100))
        }
    }
}

/// The playback speeds the chip cycles through.
enum VoiceSpeed {
    static let all: [Float] = [1, 1.5, 2]
    static func next(after r: Float) -> Float { all[((all.firstIndex(of: r) ?? 0) + 1) % all.count] }
    /// "1×", "1,5×", "2×" (the decimal comma, as the app speaks Portuguese).
    static func label(_ r: Float) -> String {
        r == r.rounded() ? "\(Int(r))×" : String(format: "%.1f×", r).replacingOccurrences(of: ".", with: ",")
    }
}

/// Only one voice message plays at a time: one starting tells the others (and the Bots' voice memos) to pause.
public enum VoiceNowPlaying {
    public static let started = Notification.Name("bots.voice.started")
    public static func announce(_ id: UUID) { NotificationCenter.default.post(name: started, object: id) }
}

/// The player behind one voice message: loaded on the first play, then kept while the row is on screen.
@MainActor @Observable
final class VoicePlayback {
    let id = UUID()
    private(set) var player: AVAudioPlayer?
    private(set) var playing = false
    private(set) var loading = false
    private(set) var failed = false
    private(set) var rate: Float = 1
    /// Where it plays from before the audio is loaded (a tap on the wave first).
    private var startAt: Double = 0
    private var delegate: VoiceFinished?
    @ObservationIgnored nonisolated(unsafe) private var observer: NSObjectProtocol?

    init() {
        observer = NotificationCenter.default.addObserver(forName: VoiceNowPlaying.started, object: nil, queue: .main) { [weak self] note in
            let other = note.object as? UUID
            MainActor.assumeIsolated { if let self, other != self.id, self.playing { self.pause() } }
        }
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    func time(_ duration: Double) -> Double { player.map { $0.currentTime } ?? min(startAt, duration) }

    func toggle(load: @escaping () async -> URL?) {
        if playing { pause() } else { play(load: load) }
    }

    func play(load: @escaping () async -> URL?) {
        if let player { start(player); return }
        guard !loading else { return }   // taps while it loads made one player each
        loading = true; failed = false
        Task {
            defer { loading = false }
            guard let url = await load(), let p = try? AVAudioPlayer(contentsOf: url) else { failed = true; return }
            p.enableRate = true
            let d = VoiceFinished { [weak self] in self?.finished() }
            p.delegate = d
            delegate = d; player = p
            p.currentTime = min(startAt, max(0, p.duration - 0.05))
            start(p)
        }
    }

    private func start(_ p: AVAudioPlayer) {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        VoiceNowPlaying.announce(id)
        p.rate = rate
        if p.currentTime >= p.duration - 0.05 { p.currentTime = 0 }
        p.play(); playing = true
    }

    func pause() {
        player?.pause()
        guard playing else { return }
        playing = false
        releaseSession()
    }

    /// Seconds into the audio; starts playing when it wasn't (a tap on the wave means "from here").
    func seek(to seconds: Double, load: @escaping () async -> URL?) {
        if let player {
            player.currentTime = max(0, min(seconds, player.duration))
            if !playing { start(player) }
        } else {
            startAt = max(0, seconds)
            play(load: load)
        }
    }

    func cycleRate() {
        rate = VoiceSpeed.next(after: rate)
        player?.rate = rate
    }

    func stop() {
        let was = playing
        player?.stop(); playing = false
        if was { releaseSession() }
    }

    private func finished() {
        playing = false
        player?.currentTime = 0
        startAt = 0
        releaseSession()
    }

    private func releaseSession() {
        #if os(iOS)
        // Music paused for the message comes back.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }
}

private final class VoiceFinished: NSObject, AVAudioPlayerDelegate {
    let done: @MainActor () -> Void
    init(_ done: @escaping @MainActor () -> Void) { self.done = done }
    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) { Task { @MainActor in done() } }
}

/// A voice message in the chat: play / pause, the wave filling as it plays (tap or drag it to go to a moment),
/// the time, the speed (1× → 1,5× → 2×), and its words in one line under it, whole with a tap.
/// `load` gives the audio file (on this Mac's disk, or downloaded once).
public struct VoiceMessage: View {
    /// `mine`: in your bubble's colour. `plain`: on the quiet surface (a colleague's, or the conversation in lines).
    public enum Tone { case mine, plain }
    let note: VoiceNote
    let transcript: String
    let tone: Tone
    let time: Date?
    let load: () async -> URL?
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var playback = VoicePlayback()
    @State private var scrub: Double?
    @State private var expanded = false

    #if os(iOS)
    static let width: CGFloat = 272
    #else
    static let width: CGFloat = 320
    #endif

    public init(note: VoiceNote, transcript: String, tone: Tone = .mine, time: Date? = nil, load: @escaping () async -> URL?) {
        self.note = note; self.transcript = transcript; self.tone = tone; self.time = time; self.load = load
    }

    private var ink: Color { tone == .mine ? accent.onBubble : Color.text }
    private var quiet: Color { tone == .mine ? accent.onBubble.opacity(0.85) : Color.textMuted }
    private var ground: Color { tone == .mine ? accent.bubble : Color.surface }
    private var duration: Double { playback.player?.duration ?? note.duration }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs + 2) {
            player
            words
        }
        .padding(.horizontal, Space.md).padding(.top, Space.sm + 2).padding(.bottom, Space.sm)
        .frame(width: Self.width, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: MessageBubble.radius, style: .continuous).fill(ground))
        .onDisappear { playback.stop() }
    }

    // MARK: the player row

    private var player: some View {
        HStack(spacing: Space.sm + 2) {
            Button { playback.toggle(load: load) } label: {
                ZStack {
                    Circle().fill(tone == .mine ? accent.onBubble : accent.fill)
                    if playback.loading {
                        ProgressView().controlSize(.small).tint(tone == .mine ? accent.bubble : accent.onFill)
                    } else {
                        Image(systemName: playback.playing ? "pause.fill" : "play.fill")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(tone == .mine ? accent.bubble : accent.onFill)
                            .offset(x: playback.playing ? 0 : 1)   // the triangle's weight sits left of its box
                    }
                }
                .frame(width: 36, height: 36)
                .contentShape(Circle())
                .touchReach(4)
            }
            .buttonStyle(PressableStyle())
            .accessibilityHidden(true)

            // The wave and the time follow the audio on every frame while it plays, and stand still otherwise.
            TimelineView(.animation(minimumInterval: 1 / 30, paused: !playback.playing)) { _ in
                let now = scrub ?? playback.time(duration)
                let progress = duration > 0 ? min(1, now / duration) : 0
                VStack(alignment: .leading, spacing: 3) {
                    wave(progress)
                    HStack(spacing: Space.xs) {
                        Text(playback.failed ? "Não deu para tocar" : playback.playing || now > 0.05 ? "\(VoiceNote.clock(now)) / \(VoiceNote.clock(duration))" : VoiceNote.clock(duration))
                            .font(.system(size: 11)).monospacedDigit().foregroundStyle(quiet)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                        if let time {
                            Text(time, format: .dateTime.hour().minute()).font(.system(size: 11)).monospacedDigit().foregroundStyle(quiet)
                        }
                    }
                }
            }
            .accessibilityHidden(true)

            Button { playback.cycleRate() } label: {
                Text(VoiceSpeed.label(playback.rate))
                    .font(.system(size: 12, weight: .semibold)).monospacedDigit()
                    .foregroundStyle(ink)
                    .frame(minWidth: 34, minHeight: 22)
                    .background(Capsule().fill(tone == .mine ? accent.onBubble.opacity(0.18) : Color.surface2))
                    .contentShape(Capsule())
                    .touchReach(y: 11)
            }
            .buttonStyle(PressableStyle())
            .accessibilityHidden(true)
        }
        // One element for VoiceOver: what it is and how long; actions to play, go back or forward, and the speed.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Mensagem de voz, \(VoiceNote.spoken(duration))")
        .accessibilityValue(accessibilityState)
        .accessibilityAddTraits(.startsMediaSession)
        .accessibilityAction { playback.toggle(load: load) }
        .accessibilityAction(named: playback.playing ? "Pausar" : "Tocar") { playback.toggle(load: load) }
        .accessibilityAction(named: "Velocidade: \(VoiceSpeed.label(VoiceSpeed.next(after: playback.rate)))") { playback.cycleRate() }
        .accessibilityAdjustableAction { direction in
            let now = playback.time(duration)
            playback.seek(to: direction == .increment ? min(duration, now + 5) : max(0, now - 5), load: load)
        }
    }

    private var accessibilityState: String {
        let now = playback.time(duration)
        let speed = playback.rate == 1 ? "" : ", velocidade \(VoiceSpeed.label(playback.rate))"
        if playback.failed { return "Não deu para tocar" }
        if playback.playing { return "Tocando, \(VoiceNote.spoken(now)) de \(VoiceNote.spoken(duration))\(speed)" }
        return now > 0.05 ? "Pausada em \(VoiceNote.spoken(now))\(speed)" : String(speed.dropFirst(2))
    }

    /// The bars, the part already heard in full ink, and the dot where it is. Tap or drag to go there.
    private func wave(_ progress: Double) -> some View {
        Canvas { g, size in
            let step: CGFloat = 4, barWidth: CGFloat = 2.5
            let bars = max(8, Int((size.width + step - barWidth) / step))
            let heights = VoiceWaveform.resample(note.peaks, to: bars)
            let used = CGFloat(bars - 1) * step + barWidth
            let x0 = (size.width - used) / 2
            let done = tone == .mine ? accent.onBubble : accent.ink
            let ahead = tone == .mine ? accent.onBubble.opacity(0.4) : Color.textSubtle.opacity(0.55)
            for (i, h) in heights.enumerated() {
                let x = x0 + CGFloat(i) * step
                let bh = max(3, CGFloat(h) * (size.height - 4))
                let rect = CGRect(x: x, y: (size.height - bh) / 2, width: barWidth, height: bh)
                let heard = (x + barWidth / 2) / size.width <= progress
                g.fill(Path(roundedRect: rect, cornerRadius: barWidth / 2), with: .color(heard ? done : ahead))
            }
            // The playhead: only once it's been played or touched, like the reference.
            if progress > 0 || playback.playing || scrub != nil {
                let r: CGFloat = 5
                let cx = min(size.width - r, max(r, CGFloat(progress) * size.width))
                g.fill(Path(ellipseIn: CGRect(x: cx - r, y: size.height / 2 - r, width: r * 2, height: r * 2)), with: .color(done))
            }
        }
        .frame(height: 26)
        .contentShape(Rectangle())
        .modifier(Scrubbing(scrub: $scrub, duration: duration, width: waveWidth) { playback.seek(to: $0, load: load) })
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { waveWidth = $0 }
    }
    @State private var waveWidth: CGFloat = 1

    // MARK: the words

    @ViewBuilder private var words: some View {
        if !note.transcribed {
            Text("Sem texto: não deu para transcrever este áudio.")
                .textStyle(.small).foregroundStyle(quiet).lineLimit(2)
        } else if !transcript.isEmpty {
            Button {
                withAnimation(reduceMotion ? nil : .easeOut(duration: Motion.base)) { expanded.toggle() }
            } label: {
                Text(transcript)
                    .textStyle(.small).foregroundStyle(quiet)
                    .lineLimit(expanded ? nil : 1)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: expanded)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .modifier(SelectableWhenOpen(open: expanded))
            .accessibilityLabel("Transcrição: \(transcript)")
            .accessibilityHint(expanded ? "" : "Mostra o texto todo")
        }
    }
}

/// Going to a moment of the audio: a tap on the wave, or dragging along it (the time follows the finger).
private struct Scrubbing: ViewModifier {
    @Binding var scrub: Double?
    let duration: Double
    let width: CGFloat
    let seek: (Double) -> Void
    private func at(_ x: CGFloat) -> Double { Double(min(1, max(0, x / max(1, width)))) * duration }

    func body(content: Content) -> some View {
        #if os(iOS)
        // Beside the scroll, not over it: a drag that goes mostly up or down scrolls the chat and moves nothing here.
        content
            .onTapGesture(coordinateSpace: .local) { seek(at($0.x)) }
            .simultaneousGesture(
                DragGesture(minimumDistance: 8)
                    .onChanged { v in
                        guard scrub != nil || v.translation.width.magnitude > v.translation.height.magnitude * 1.5 else { return }
                        scrub = at(v.location.x)
                    }
                    .onEnded { v in
                        if scrub != nil { seek(at(v.location.x)) }
                        scrub = nil
                    }
            )
        #else
        content.gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { v in if v.translation.width.magnitude > 2 || scrub != nil { scrub = at(v.location.x) } }
                .onEnded { v in seek(at(v.location.x)); scrub = nil }
        )
        #endif
    }
}

/// The whole text can be selected on the Mac once it's open (a click on a closed line opens it).
private struct SelectableWhenOpen: ViewModifier {
    let open: Bool
    func body(content: Content) -> some View {
        #if os(macOS)
        if open { content.textSelection(.enabled) } else { content }
        #else
        content
        #endif
    }
}
