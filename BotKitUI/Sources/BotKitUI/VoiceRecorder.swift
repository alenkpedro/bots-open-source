// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import Speech
import AVFoundation

/// A finished recording, ready to send: the file (AAC in .m4a, mono), how long it is, and its wave.
public struct VoiceRecording: Sendable, Hashable {
    public let url: URL
    public let duration: Double
    public let peaks: [Int]
    public init(url: URL, duration: Double, peaks: [Int]) { self.url = url; self.duration = duration; self.peaks = peaks }
}

/// The composer's microphone: records a voice message (instead of dictating into the field). Uses the same
/// microphone as dictation and calls (AudioCapture: the one chosen in Ajustes › Microfone).
@MainActor @Observable
public final class VoiceRecorder {
    public enum State: Equatable { case idle, starting, recording, denied(String), failed(String) }
    public private(set) var state: State = .idle
    /// The voice's loudness lately (0…1), for the wave while it records.
    public private(set) var levels: [Double] = []
    public private(set) var startedAt = Date()
    /// 5 minutes: a message, not a podcast (and about 1 MB at this quality).
    public static let maxDuration: TimeInterval = 300
    /// Shorter than this is a slip of the finger, not a message.
    public static let minDuration: TimeInterval = 1

    public var isActive: Bool { state == .starting || state == .recording }

    private let capture = AudioCapture()
    private var writer: VoiceFileWriter?
    private var limit: Task<Void, Never>?
    /// The 5 minutes ran out: the recording so far, to be sent.
    private var onLimit: ((VoiceRecording) -> Void)?

    public init() {}

    public func start(onLimit: @escaping (VoiceRecording) -> Void) {
        guard !isActive else { return }
        self.onLimit = onLimit
        state = .starting
        levels = []
        Task {
            guard await Self.microphoneAllowed() else {
                if state == .starting { state = .denied("Para gravar áudios, permita o microfone nos ajustes do sistema.") }
                return
            }
            guard state == .starting else { return }   // cancelled while the permission was asked
            guard AudioCapture.hasInput else { state = .failed("Nenhum microfone disponível neste aparelho."); return }
            // The words are written down on the device after the recording: ask now, so both questions come together.
            if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
                _ = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
                guard state == .starting else { return }
            }
            let writer = VoiceFileWriter(url: Self.newFile())
            self.writer = writer
            let started = await capture.start(
                onBuffer: { buffer in writer.write(buffer) },
                onLevel: { [weak self] level in Task { @MainActor in self?.heard(level) } })
            guard state == .starting, self.writer === writer else {
                if started { capture.stop() }
                writer.discard()
                return
            }
            guard started else { self.writer = nil; writer.discard(); state = .failed("Não deu para usar o microfone."); return }
            startedAt = .now
            state = .recording
            Haptics.medium()
            limit = Task { [weak self] in
                try? await Task.sleep(for: .seconds(Self.maxDuration))
                guard !Task.isCancelled, let self, self.state == .recording else { return }
                let send = self.onLimit
                if let rec = self.finish() { send?(rec) }
            }
        }
    }

    /// Stops and keeps it. nil when it was too short (the reason shows over the field) or nothing was heard.
    public func finish() -> VoiceRecording? {
        guard isActive else { return nil }
        let wasRecording = state == .recording
        let writer = self.writer
        end()
        guard wasRecording, let writer else { return nil }
        let (duration, envelope) = writer.finish()
        guard duration >= Self.minDuration else {
            writer.discard()
            state = .failed("Curto demais para enviar. Grave pelo menos 1 segundo.")
            return nil
        }
        guard !writer.failed else { writer.discard(); state = .failed("Não deu para salvar o áudio."); return nil }
        return VoiceRecording(url: writer.url, duration: duration, peaks: VoiceWaveform.peaks(envelope))
    }

    /// Stops and throws it away.
    public func cancel() {
        guard isActive else { return }
        let writer = self.writer
        end()
        _ = writer?.finish()
        writer?.discard()
    }

    /// Clears a message about a failure.
    public func dismiss() { if !isActive { state = .idle } }

    private func end() {
        limit?.cancel(); limit = nil
        capture.stop()
        writer = nil
        levels = []
        state = .idle
    }

    private func heard(_ level: Double) {
        guard state == .recording else { return }
        levels.append(level)
        if levels.count > 160 { levels.removeFirst(40) }
    }

    /// Each recording in a folder of its own, under a name that says what it is (the Bot sees the name).
    private static func newFile() -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "Voz/\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let f = DateFormatter()
        f.locale = Locale(identifier: "pt_BR"); f.dateFormat = "yyyy-MM-dd HH.mm.ss"
        return dir.appending(path: "Mensagem de voz \(f.string(from: .now)).m4a")
    }

    private static func microphoneAllowed() async -> Bool {
        #if os(iOS)
        await AVAudioApplication.requestRecordPermission()
        #else
        await AVCaptureDevice.requestAccess(for: .audio)
        #endif
    }
}

/// Writes the microphone's buffers as AAC: mono, 24 kHz, about 32 kbit/s (a minute is about 240 KB), and keeps
/// the loudness of every 20 ms for the wave. The microphone's thread writes; `finish` closes it from any thread.
final class VoiceFileWriter: @unchecked Sendable {
    static let sampleRate: Double = 24_000
    static let bitRate = 32_000
    /// 20 ms of audio per point of the loudness kept for the wave.
    static let slice = 480

    let url: URL
    private let lock = NSLock()
    private let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!
    private var file: AVAudioFile?
    private var converter: AVAudioConverter?
    private var closed = false
    private var frames: AVAudioFramePosition = 0
    private var envelope: [Float] = []
    private var slicePeak: Float = 0
    private var sliceCount = 0
    private(set) var failed = false

    init(url: URL) { self.url = url }

    func write(_ buffer: AVAudioPCMBuffer) {
        lock.lock(); defer { lock.unlock() }
        guard !closed, !failed, buffer.frameLength > 0 else { return }
        do {
            if file == nil { file = try Self.open(url) }
            guard let mono = convert(buffer) else { return }
            try file?.write(from: mono)
            frames += AVAudioFramePosition(mono.frameLength)
            measure(mono)
        } catch {
            failed = true
        }
    }

    /// Closes the file (AVAudioFile writes the end of the .m4a when it goes); the length in seconds and the loudness.
    func finish() -> (duration: Double, envelope: [Float]) {
        lock.lock(); defer { lock.unlock() }
        closed = true
        file = nil
        if sliceCount > 0 { envelope.append(slicePeak); sliceCount = 0 }
        return (Double(frames) / Self.sampleRate, envelope)
    }

    func discard() { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }

    private static func open(_ url: URL) throws -> AVAudioFile {
        var settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: sampleRate,
                                       AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: bitRate]
        do { return try AVAudioFile(forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false) }
        catch {
            // An encoder that doesn't take this rate: its own default rather than no message.
            settings.removeValue(forKey: AVEncoderBitRateKey)
            return try AVAudioFile(forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        }
    }

    /// The microphone's format (48 kHz, sometimes several channels on a Mac) into mono 24 kHz.
    private func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if buffer.format == format { return buffer }
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
            converter?.downmix = true
        }
        guard let converter else { return nil }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var given = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, outStatus in
            if given { outStatus.pointee = .noDataNow; return nil }
            given = true; outStatus.pointee = .haveData; return buffer
        }
        return status != .error && out.frameLength > 0 ? out : nil
    }

    private func measure(_ mono: AVAudioPCMBuffer) {
        guard let data = mono.floatChannelData?[0] else { return }
        for i in 0..<Int(mono.frameLength) {
            slicePeak = max(slicePeak, abs(data[i]))
            sliceCount += 1
            if sliceCount == Self.slice { envelope.append(slicePeak); slicePeak = 0; sliceCount = 0 }
        }
    }
}

/// A recording's words, written down on the device in Portuguese: SpeechAnalyzer from iOS / macOS 26 (it
/// punctuates by itself), the older recognizer before that or where it can't run. nil when nothing came out.
public enum VoiceTranscriber {
    static let locale = Locale(identifier: "pt-BR")

    public static func transcribe(_ url: URL) async -> String? {
        if #available(macOS 26, iOS 26, *), let text = await analyzer(url) { return text }
        return await recognizer(url)
    }

    @available(macOS 26, iOS 26, *)
    private static func analyzer(_ url: URL) async -> String? {
        guard SpeechTranscriber.isAvailable,
              let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Self.locale) else { return nil }
        let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
        let modules: [any SpeechModule] = [transcriber]
        do {
            switch await AssetInventory.status(forModules: modules) {
            case .unsupported: return nil
            case .installed: break
            default:
                // Once per device: the Portuguese model (the same one dictation uses), kept on the device.
                _ = try? await AssetInventory.reserve(locale: locale)
                if let install = try await AssetInventory.assetInstallationRequest(supporting: modules) { try await install.downloadAndInstall() }
            }
            let file = try AVAudioFile(forReading: url)
            async let said = transcriber.results.reduce(into: [String]()) { $0.append(String($1.text.characters)) }
            let analyzer = SpeechAnalyzer(modules: modules)
            if let end = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: end) }
            else { await analyzer.cancelAndFinishNow() }
            return clean(try await said.joined(separator: " "))
        } catch {
            return nil
        }
    }

    private static func recognizer(_ url: URL) async -> String? {
        var status = SFSpeechRecognizer.authorizationStatus()
        if status == .notDetermined { status = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } } }
        guard status == .authorized, let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else { return nil }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        // On the device when it can: the audio doesn't leave it.
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        let seconds = (try? AVAudioFile(forReading: url)).map { Double($0.length) / $0.fileFormat.sampleRate } ?? 60
        return await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            let once = VoiceOnce()
            let task = recognizer.recognitionTask(with: request) { result, error in
                if let result, result.isFinal { once.run { done.resume(returning: clean(result.bestTranscription.formattedString)) } }
                else if error != nil { once.run { done.resume(returning: nil) } }
            }
            // A recognizer that never answers doesn't hold the message forever.
            DispatchQueue.global().asyncAfter(deadline: .now() + 30 + seconds) {
                once.run { task.cancel(); done.resume(returning: nil) }
            }
        }
    }

    static func clean(_ s: String) -> String? {
        let t = s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return t.isEmpty ? nil : t
    }
}

private final class VoiceOnce: @unchecked Sendable {
    private var done = false
    private let lock = NSLock()
    func run(_ block: () -> Void) {
        lock.lock(); defer { lock.unlock() }
        guard !done else { return }
        done = true; block()
    }
}
