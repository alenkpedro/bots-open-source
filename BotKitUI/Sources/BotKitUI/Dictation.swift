// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import Speech
import AVFoundation
#if os(macOS)
import CoreAudio
import AudioToolbox
#endif

/// Dictation in the composer: speak, and the words appear in the field as you say them.
/// Apple's speech recognition, in Portuguese, on the device (no audio leaves it). From iOS/macOS 26
/// the new SpeechAnalyzer, which punctuates and capitalizes; before that (or where it can't run) the
/// old recognizer. Tap again, send, or stay quiet for a few seconds to stop.
@MainActor @Observable
public final class Dictation {
    public enum State: Equatable { case idle, starting, downloading, listening, denied(String), failed(String) }
    public private(set) var state: State = .idle
    /// 0…1, how loud the voice is right now (for the mic's pulse).
    public private(set) var level: Double = 0

    /// `downloading` counts: the mic shows stop, so it can be called off while the model comes.
    public var isListening: Bool { state == .listening || state == .starting || state == .downloading }

    static let locale = Locale(identifier: "pt-BR")
    private let recognizer = SFSpeechRecognizer(locale: Dictation.locale)
    private let capture = AudioCapture()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    /// The SpeechAnalyzer's dictation (`AnalyzerSession`, iOS/macOS 26+). `AnyObject`: a stored
    /// property can't have a type newer than the app's minimum system.
    private var session: AnyObject?
    /// Which dictation is current: one finishing in the background can still deliver its last words.
    private var generation = 0
    private var silence: Task<Void, Never>?
    /// What was in the field before you started.
    private var prefix = ""
    /// What was already dictated and won't change any more.
    private var said = ""
    /// The recognizer's text for the current stretch of speech (still changing).
    private var lastText = ""
    private var onText: ((String) -> Void)?

    public init() {}

    public func toggle(current: String, onText: @escaping (String) -> Void) {
        if isListening { stop() } else { start(current: current, onText: onText) }
    }

    public func start(current: String, onText: @escaping (String) -> Void) {
        guard !isListening else { return }
        self.onText = onText
        prefix = current.trimmingCharacters(in: .whitespaces)
        said = ""; lastText = ""
        generation += 1
        state = .starting
        Task {
            let allowed = await Self.authorized()
            guard state == .starting else { return }   // stopped while the permission was asked
            guard allowed else {
                state = .denied("Para ditar, permita o reconhecimento de fala e o microfone nos ajustes do sistema.")
                return
            }
            guard AudioCapture.hasInput else {
                state = .failed("Nenhum microfone disponível neste aparelho.")
                return
            }
            if #available(macOS 26, iOS 26, *), await beginAnalyzer() { return }
            guard state == .starting else { return }
            guard let recognizer, recognizer.isAvailable else {
                state = .failed("O reconhecimento de fala não está disponível agora.")
                return
            }
            await begin(recognizer)
        }
    }

    /// `cancel`: what was being dictated is dropped ("deslize para cancelar"): the last words that
    /// arrive after stopping no longer land in the field, over the text you went back to.
    public func stop(cancel: Bool = false) {
        silence?.cancel(); silence = nil
        if cancel { onText = nil }
        capture.stop()
        request?.endAudio(); request = nil
        if cancel { task?.cancel() } else { task?.finish() }
        task = nil
        if #available(macOS 26, iOS 26, *), let session = session as? AnalyzerSession { session.end(cancel: cancel) }
        session = nil
        level = 0
        if isListening { state = .idle }
    }

    /// The message went: words still on their way no longer land in the field (they used to bring the
    /// text you'd just sent back into it; Pessoa8, 23/10).
    public func detach() { onText = nil }

    /// Clears an error message.
    public func dismiss() { if case .idle = state {} else if !isListening { state = .idle } }

    /// The field: what was there, then what you said, the stretch still being heard last.
    private func show() {
        onText?(DictationText.join(prefix, DictationText.join(said, lastText, sentences: true)))
    }

    // MARK: SpeechAnalyzer (iOS/macOS 26+)

    /// False when it can't run here (no Portuguese model for this device, say): the old recognizer then.
    @available(macOS 26, iOS 26, *)
    private func beginAnalyzer() async -> Bool {
        guard SpeechTranscriber.isAvailable,
              let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Self.locale) else { return false }
        // No options: this model punctuates and capitalizes by itself. Volatile results: the words as
        // you say them (they firm up into final ones); fast: they come with less delay.
        let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [],
                                            reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
        let modules: [any SpeechModule] = [transcriber]
        switch await AssetInventory.status(forModules: modules) {
        case .unsupported: return false
        case .installed: break
        case .supported, .downloading:
            // Once per device: the Portuguese model (it stays installed, on the device).
            state = .downloading
            do {
                _ = try? await AssetInventory.reserve(locale: locale)
                if let install = try await AssetInventory.assetInstallationRequest(supporting: modules) { try await install.downloadAndInstall() }
            } catch {
                guard state == .downloading else { return true }
                state = .starting
                return false
            }
            guard state == .downloading else { return true }   // stopped while it downloaded
            state = .starting
        @unknown default: return false
        }
        guard state == .starting, let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: modules) else { return state != .starting }

        let session = AnalyzerSession(modules: modules, format: format)
        self.session = session
        let gen = generation
        Task { [weak self] in
            do {
                for try await result in transcriber.results {
                    guard let self, gen == self.generation else { return }   // an old dictation's last word
                    let text = String(result.text.characters)
                    if result.isFinal {
                        self.said = DictationText.join(self.said, text, sentences: true)
                        self.lastText = ""
                    } else {
                        self.lastText = text
                    }
                    self.show()
                    if self.state == .listening { self.waitForSilence() }
                }
            } catch {
                guard let self, gen == self.generation, self.isListening else { return }
                self.stop()
            }
        }
        do {
            try await session.analyzer.prepareToAnalyze(in: format)
            try await session.analyzer.start(inputSequence: session.input)
        } catch {
            guard self.session === session else { return true }
            session.end(cancel: true); self.session = nil
            return false
        }
        guard self.session === session, state == .starting else { return true }

        // The audio hardware is opened off the main thread: if it hangs, the screen doesn't.
        let started = await capture.start(
            onBuffer: { buffer in session.push(buffer) },
            onLevel: { [weak self] level in Task { @MainActor in self?.level = level } })
        guard started, self.session === session, state == .starting else {
            if self.session === session { stop() }
            if !started { state = .failed("Não deu para usar o microfone.") }
            return true
        }
        state = .listening
        waitForSilence()
        return true
    }

    // MARK: SFSpeechRecognizer (before iOS/macOS 26)

    private func begin(_ recognizer: SFSpeechRecognizer) async {
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        self.request = request

        // The audio hardware is opened off the main thread: if it hangs, the screen doesn't.
        let started = await capture.start(
            onBuffer: { buffer in request.append(buffer) },
            onLevel: { [weak self] level in Task { @MainActor in self?.level = level } })
        guard started, state == .starting else {
            stop()
            if !started { state = .failed("Não deu para usar o microfone.") }
            return
        }
        state = .listening
        waitForSilence()

        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            Task { @MainActor in
                guard let self else { return }
                if let result {
                    let text = result.bestTranscription.formattedString
                    // After a pause the recognizer can start over with only the new words: keep what
                    // came before instead of losing it (a long message became its last lines).
                    if Self.startedOver(from: self.lastText, to: text) { self.said = DictationText.join(self.said, self.lastText, sentences: true) }
                    self.lastText = text
                    self.show()
                    self.waitForSilence()
                    if result.isFinal {
                        // It ends by itself after about a minute: keep everything and go on listening.
                        self.said = DictationText.join(self.said, text, sentences: true)
                        self.lastText = ""
                        if self.state == .listening { self.continueListening(recognizer) } else { self.stop() }
                    }
                } else if error != nil, self.isListening {
                    if !self.lastText.isEmpty { self.said = DictationText.join(self.said, self.lastText, sentences: true); self.lastText = "" }
                    self.stop()
                }
            }
        }
    }

    /// The recognizer's new text doesn't continue the old one: a fresh stretch of speech.
    static func startedOver(from old: String, to new: String) -> Bool {
        guard old.count > 20 else { return false }
        let a = old.lowercased(), b = new.lowercased()
        return b.count < a.count / 2 && !a.hasPrefix(String(b.prefix(12)))
    }

    /// A new recognition for the same dictation (the old one ended by itself).
    private func continueListening(_ recognizer: SFSpeechRecognizer) {
        capture.stop()
        request?.endAudio(); request = nil
        task = nil
        state = .starting
        Task { await begin(recognizer) }
    }

    /// Stops after a few quiet seconds, so it never listens forever.
    private func waitForSilence() {
        silence?.cancel()
        silence = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self?.stop()
        }
    }

    private static func authorized() async -> Bool {
        let speech = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
        guard speech == .authorized else { return false }
        #if os(iOS)
        return await AVAudioApplication.requestRecordPermission()
        #else
        return await AVCaptureDevice.requestAccess(for: .audio)
        #endif
    }
}

/// One SpeechAnalyzer dictation: the microphone's buffers, converted to the format the model wants,
/// go in; `end` finishes it (the last words still come) or drops it.
@available(macOS 26, iOS 26, *)
private final class AnalyzerSession: @unchecked Sendable {
    let analyzer: SpeechAnalyzer
    let input: AsyncStream<AnalyzerInput>
    private let continuation: AsyncStream<AnalyzerInput>.Continuation
    private let format: AVAudioFormat
    /// Only touched from the microphone's tap (one thread at a time).
    private var converter: AVAudioConverter?

    init(modules: [any SpeechModule], format: AVAudioFormat) {
        analyzer = SpeechAnalyzer(modules: modules)
        self.format = format
        (input, continuation) = AsyncStream.makeStream(of: AnalyzerInput.self)
    }

    func push(_ buffer: AVAudioPCMBuffer) {
        if buffer.format == format { continuation.yield(AnalyzerInput(buffer: buffer)); return }
        if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: format) }
        guard let converter else { return }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return }
        var given = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, outStatus in
            if given { outStatus.pointee = .noDataNow; return nil }
            given = true; outStatus.pointee = .haveData; return buffer
        }
        if status != .error, out.frameLength > 0 { continuation.yield(AnalyzerInput(buffer: out)) }
    }

    func end(cancel: Bool) {
        continuation.finish()
        let analyzer = analyzer
        Task {
            if cancel { await analyzer.cancelAndFinishNow() } else { try? await analyzer.finalizeAndFinishThroughEndOfInput() }
        }
    }
}

/// Joining dictated stretches of text.
enum DictationText {
    /// `a` then `b`, one space between. `sentences` (both from the recognizer): a long stretch that
    /// ended without punctuation gets a period when the next one starts a sentence, and a stretch
    /// after a period starts with a capital. Off for what you'd typed, which can be half a sentence.
    static func join(_ a: String, _ b: String, sentences: Bool = false) -> String {
        let a = a.trimmingCharacters(in: .whitespacesAndNewlines)
        var b = b.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !a.isEmpty else { return b }
        guard !b.isEmpty else { return a }
        var left = a
        if sentences, let last = a.last, let first = b.first {
            if ".!?…".contains(last) {
                b = first.uppercased() + b.dropFirst()
            } else if (last.isLetter || last.isNumber), first.isUppercase, a.split(separator: " ").count >= 3 {
                left += "."
            }
        }
        return left + " " + b
    }
}

/// The microphone, on its own queue. Gives up after 3 seconds instead of hanging.
/// `forCall`: on the iPhone, voice-chat mode (echo cancellation) and the loudspeaker, so the
/// Bot's voice can play in between. On the Mac, voice processing (echo cancellation too): it only
/// takes out what its own engine plays, so the Bot's voice plays on `voice`, a player on this engine.
public final class AudioCapture: @unchecked Sendable {
    private let queue = DispatchQueue(label: "bots.dictation.audio")
    private var engine: AVAudioEngine?
    private let forCall: Bool
    /// The Mac call's echo cancellation; off for a retry when the microphone didn't start with it.
    public var echoCancellation = true
    /// Where the microphone is heard from: the input itself, or (with voice processing) a mono mixer after it.
    private var tapped: AVAudioNode?
    #if os(iOS)
    /// This call already put its sound where viva-voz says (applySpeaker).
    private var routed = false
    #endif
    #if os(macOS)
    /// The Bot's voice on a Mac call (24 kHz mono, `voiceFormat`), on the microphone's engine; nil elsewhere.
    public let voice: AVAudioPlayerNode?
    #endif
    #if os(iOS)
    /// Viva-voz on an iPhone call: the speaker, or the earpiece held to your ear (Alex, 21/10).
    /// Remembered between calls, on by default (calls always played on the speaker before).
    public static var speakerOn: Bool {
        get { UserDefaults.standard.object(forKey: "callSpeaker") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "callSpeaker"); applySpeaker() }
    }
    /// Headphones, AirPods or the car have the sound: a call starts there, not on the speaker.
    public static var headsetConnected: Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains {
            [.headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .carAudio, .airPlay, .usbAudio].contains($0.portType)
        }
    }
    /// Puts the call's sound where viva-voz says. At the start of a call, a headset keeps it.
    static func applySpeaker(atStart: Bool = false) {
        let session = AVAudioSession.sharedInstance()
        guard session.category == .playAndRecord else { return }
        try? session.overrideOutputAudioPort(speakerOn && !(atStart && headsetConnected) ? .speaker : .none)
    }
    #endif
    public static let voiceFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24000, channels: 1, interleaved: false)!

    public init(forCall: Bool = false) {
        self.forCall = forCall
        #if os(macOS)
        voice = forCall ? AVAudioPlayerNode() : nil
        #endif
    }

    /// The engine `voice` plays on is running (the call's microphone is on, or kept on for the voice).
    public var voiceReady: Bool {
        #if os(macOS)
        voice?.engine?.isRunning == true
        #else
        false
        #endif
    }

    public static var hasInput: Bool {
        #if os(iOS)
        AVAudioSession.sharedInstance().isInputAvailable
        #else
        AVCaptureDevice.default(for: .audio) != nil
        #endif
    }

    public func start(onBuffer: @escaping @Sendable (AVAudioPCMBuffer) -> Void, onLevel: @escaping @Sendable (Double) -> Void) async -> Bool {
        await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
            let once = Once()
            queue.async {
                do {
                    #if os(macOS)
                    // A Mac call keeps its engine while you're muted (the Bot's voice plays on it): listening
                    // again only puts the tap back.
                    if self.forCall, let engine = self.engine, engine.isRunning, let node = self.tapped {
                        node.removeTap(onBus: 0)
                        self.listen(on: node, onBuffer: onBuffer, onLevel: onLevel)
                        once.run { done.resume(returning: true) }
                        return
                    }
                    #endif
                    // A start that came before (one that timed out, say) is let go first: two engines
                    // left the microphone on with nothing holding the first one.
                    if let old = self.engine { old.stop(); self.tapped?.removeTap(onBus: 0); self.tapped = nil; self.letGoOfVoice(old); self.engine = nil }
                    #if os(iOS)
                    let session = AVAudioSession.sharedInstance()
                    if self.forCall {
                        // The earpiece by default; viva-voz (below) puts it on the speaker.
                        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP])
                    } else {
                        try session.setCategory(.record, mode: .measurement, options: .duckOthers)
                    }
                    try session.setActive(true, options: .notifyOthersOnDeactivation)
                    // The microphone comes back many times in a call: only its first start lets a headset keep the sound.
                    if self.forCall { Self.applySpeaker(atStart: !self.routed); self.routed = true }
                    #endif
                    #if os(iOS)
                    if let uid = Microphone.chosenUID, let port = session.availableInputs?.first(where: { $0.uid == uid }) {
                        try? session.setPreferredInput(port)
                    }
                    #endif
                    let engine = AVAudioEngine()
                    let input = engine.inputNode
                    var node: AVAudioNode = input
                    #if os(macOS)
                    // Echo cancellation on a Mac call: without it the microphone heard the Bot from the
                    // speakers and the call took that for you talking. Before choosing the microphone
                    // (it changes the input's unit). If it can't, the call goes on as before.
                    if self.forCall, self.echoCancellation, (try? input.setVoiceProcessingEnabled(true)) != nil, input.isVoiceProcessingEnabled {
                        // Other apps' sound (music, a video) stays as loud as it was.
                        input.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)
                    }
                    Microphone.use(Microphone.chosenUID, on: input)
                    #endif
                    let format = input.outputFormat(forBus: 0)
                    guard format.sampleRate > 0, format.channelCount > 0 else { once.run { done.resume(returning: false) }; return }
                    #if os(macOS)
                    if input.isVoiceProcessingEnabled {
                        // Voice processing can give several channels on a Mac; recognition wants one. A
                        // mixer makes it mono (connected to the output so it's pulled, silent there: the volume
                        // is on its way into the main mixer, not on what the tap hears).
                        let mono = AVAudioMixerNode()
                        engine.attach(mono)
                        engine.connect(input, to: mono, format: format)
                        engine.connect(mono, to: engine.mainMixerNode, format: AVAudioFormat(standardFormatWithSampleRate: format.sampleRate, channels: 1))
                        mono.volume = 0
                        node = mono
                    }
                    if let voice = self.voice {
                        engine.attach(voice)
                        engine.connect(voice, to: engine.mainMixerNode, format: Self.voiceFormat)
                    }
                    #endif
                    self.listen(on: node, onBuffer: onBuffer, onLevel: onLevel)
                    self.tapped = node
                    engine.prepare()
                    try engine.start()
                    self.engine = engine
                    // Too late (the 3 s ran out and the caller was told it failed): the microphone goes off again.
                    if !once.run({ done.resume(returning: true) }) {
                        engine.stop(); node.removeTap(onBus: 0); self.tapped = nil; self.letGoOfVoice(engine); self.engine = nil
                        #if os(iOS)
                        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                        #endif
                    }
                } catch {
                    once.run { done.resume(returning: false) }
                }
            }
            // A call's microphone takes longer: echo cancellation starting on a Mac (a Bluetooth headset above
            // all) went past 3 s and the call ended with "Não deu para usar o microfone" (Pessoa2, 24/10).
            DispatchQueue.global().asyncAfter(deadline: .now() + (self.forCall ? 10 : 3)) { once.run { done.resume(returning: false) } }
        }
    }

    /// The voice's player leaves an engine that's going away (a node can only be on one engine).
    private func letGoOfVoice(_ engine: AVAudioEngine) {
        #if os(macOS)
        if let voice, voice.engine === engine { voice.stop(); engine.detach(voice) }
        #endif
    }

    private func listen(on node: AVAudioNode, onBuffer: @escaping @Sendable (AVAudioPCMBuffer) -> Void, onLevel: @escaping @Sendable (Double) -> Void) {
        node.installTap(onBus: 0, bufferSize: 1024, format: node.outputFormat(forBus: 0)) { buffer, _ in
            onBuffer(buffer)
            onLevel(Self.loudness(buffer))
        }
    }

    /// `keepSession`: a call keeps the audio session for the Bot's voice (on a Mac, the engine itself,
    /// which the voice plays on: only the listening stops).
    public func stop(keepSession: Bool = false) {
        queue.async {
            guard let engine = self.engine else { return }
            #if os(macOS)
            if keepSession && self.forCall { self.tapped?.removeTap(onBus: 0); return }
            #endif
            engine.stop()
            self.tapped?.removeTap(onBus: 0)
            self.tapped = nil
            self.letGoOfVoice(engine)
            self.engine = nil
            #if os(iOS)
            if !keepSession { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
            #endif
        }
    }

    private static func loudness(_ buffer: AVAudioPCMBuffer) -> Double {
        guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0..<Int(buffer.frameLength) { sum += data[i] * data[i] }
        let rms = sqrt(sum / Float(buffer.frameLength))
        return Double(min(1, max(0, (20 * log10(max(rms, 1e-6)) + 50) / 40)))
    }
}

/// Runs a block once, whichever caller gets there first.
private final class Once: @unchecked Sendable {
    private var done = false
    private let lock = NSLock()
    /// False when someone else got there first (the block didn't run).
    @discardableResult func run(_ block: () -> Void) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard !done else { return false }
        done = true; block()
        return true
    }
}

/// The mic in the composer: red and pulsing with your voice while it listens.
public struct DictationButton: View {
    let dictation: Dictation
    /// Held down to talk (iPhone): bigger and red, like a walkie-talkie.
    var holding = false
    let action: () -> Void
    public init(_ dictation: Dictation, holding: Bool = false, action: @escaping () -> Void) { self.dictation = dictation; self.holding = holding; self.action = action }

    public var body: some View {
        let on = dictation.isListening
        Button(action: action) {
            Image(systemName: on ? "stop.fill" : "mic")
                .font(.system(size: on ? 11 : 16, weight: on ? .semibold : .regular))
                .frame(width: 28, height: 28)
                .foregroundStyle(on ? Color.onDanger : Color.textMuted)
                .background(Circle().fill(on ? Color.danger : Color.clear))
                .background(Circle().fill(Color.danger.opacity(on ? 0.25 : 0)).scaleEffect(on ? 1 + dictation.level * 0.6 : 1))
                .animation(.easeOut(duration: Motion.fast), value: dictation.level)
                .scaleEffect(holding ? 1.35 : 1)
                .motion(Motion.bouncy, value: holding)
                .touchReach(8)   // 44 pt for the finger; the glyph's 28 pt box stays
        }
        .buttonStyle(.plain)
        .help(on ? "Parar de ditar" : "Ditar")
        .accessibilityLabel(on ? "Parar de ditar" : "Ditar")
        .accessibilityHint(on ? "" : "Toque para ditar no campo. Segure para falar e solte para enviar.")
    }
}

/// Which microphone dictation and calls use ("Microfone" in the settings). nil: the system's.
public enum Microphone {
    public struct Input: Hashable, Sendable { public let uid: String; public let name: String }
    static let key = "microphoneUID"

    public static var chosenUID: String? {
        get { UserDefaults.standard.string(forKey: key).flatMap { $0.isEmpty ? nil : $0 } }
        set { UserDefaults.standard.set(newValue ?? "", forKey: key) }
    }

    /// The microphones connected now.
    public static func inputs() -> [Input] {
        #if os(macOS)
        AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified)
            .devices.map { Input(uid: $0.uniqueID, name: $0.localizedName) }
        #else
        let session = AVAudioSession.sharedInstance()
        if session.availableInputs == nil || session.category != .record && session.category != .playAndRecord {
            try? session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP])
        }
        return (session.availableInputs ?? []).map { Input(uid: $0.uid, name: $0.portName) }
        #endif
    }

    #if os(macOS)
    /// Points the engine's input at that device (before its format is read). Unknown: the default stays.
    static func use(_ uid: String?, on input: AVAudioInputNode) {
        guard let uid, var device = deviceID(uid), let unit = input.audioUnit else { return }
        AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &device, UInt32(MemoryLayout<AudioDeviceID>.size))
    }

    static func deviceID(_ uid: String) -> AudioDeviceID? {
        var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyTranslateUIDToDevice,
                                                 mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var cf = uid as CFString
        var id = AudioDeviceID(0)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        let status = withUnsafePointer(to: &cf) {
            AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<CFString>.size), $0, &size, &id)
        }
        return status == noErr && id != 0 ? id : nil
    }
    #endif
}
