// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Network
import CryptoKit
import AVFoundation

/// A call's direct line to botd on the same Wi-Fi (botd/src/call-link.ts): the Bot's voice arrives as
/// raw sound the moment it's made, your microphone goes to the Mac (Parakeet hears it there) and
/// "stop" reaches it at once. A key made for this call seals every frame (AES-256-GCM, the call id as
/// associated data, a counter per direction); it goes to botd only over your private channel.
/// Away from home there's no line, and the call goes through Supabase as before.
final class CallLine: @unchecked Sendable {
    enum Event: Sendable {
        case welcome(ear: Bool)
        case heard(gen: Int, text: String)
        case say(seq: Int, text: String, turn: String?)
        case audio(seq: Int, pcm: Data)
        case done(seq: Int, error: String?, turn: String?)
        case closed
    }
    enum Kind: UInt8 { case hello = 1, mic = 2, stop = 3, welcome = 9, heard = 10, audio = 11, say = 12, done = 13 }
    static let fromApp: UInt32 = 1, fromMac: UInt32 = 2

    let callId: String
    let key = SymmetricKey(size: .bits256)
    var keyBase64: String { key.withUnsafeBytes { Data($0).base64EncodedString() } }
    private let queue = DispatchQueue(label: "bots.call.line")
    private var connection: NWConnection?
    private var out: UInt64 = 0
    private var after: UInt64? = nil
    private var buffer = Data()
    private var events: (@Sendable (Event) -> Void)?
    private var ended = false

    init(callId: String) { self.callId = callId }

    // MARK: frames

    static func nonce(_ direction: UInt32, _ counter: UInt64) -> Data {
        var d = Data()
        withUnsafeBytes(of: direction.bigEndian) { d.append(contentsOf: $0) }
        withUnsafeBytes(of: counter.bigEndian) { d.append(contentsOf: $0) }
        return d
    }

    /// A frame sealed for the wire: u32 length, then nonce + ciphertext + tag.
    static func seal(key: SymmetricKey, callId: String, direction: UInt32, counter: UInt64, kind: UInt8, body: Data) throws -> Data {
        let n = nonce(direction, counter)
        let box = try AES.GCM.seal(Data([kind]) + body, using: key, nonce: AES.GCM.Nonce(data: n), authenticating: Data(callId.utf8))
        let frame = n + box.ciphertext + box.tag
        var len = UInt32(frame.count).bigEndian
        return Data(bytes: &len, count: 4) + frame
    }

    /// A frame opened, or nil when it isn't ours (wrong key, tampered, other direction, replayed).
    static func open(key: SymmetricKey, callId: String, direction: UInt32, after: UInt64?, frame: Data) -> (counter: UInt64, kind: UInt8, body: Data)? {
        let f = Data(frame)
        guard f.count >= 12 + 1 + 16, f.prefix(4).withUnsafeBytes({ UInt32(bigEndian: $0.loadUnaligned(as: UInt32.self)) }) == direction else { return nil }
        let counter = f.subdata(in: 4..<12).withUnsafeBytes { UInt64(bigEndian: $0.loadUnaligned(as: UInt64.self)) }
        if let after, counter <= after { return nil }
        guard let nonce = try? AES.GCM.Nonce(data: f.prefix(12)),
              let box = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: f.subdata(in: 12..<(f.count - 16)), tag: f.suffix(16)),
              let plain = try? AES.GCM.open(box, using: key, authenticating: Data(callId.utf8)), let kind = plain.first else { return nil }
        return (counter, kind, Data(plain.dropFirst()))
    }

    // MARK: connecting

    /// Why the last connect() gave up, for the app's diary: each address and how far it got.
    private(set) var whyNot = ""

    /// Tries every address botd gave at once (the loopback first: the Mac app on the same Mac); the
    /// first that answers with this call's key is the line. False after `timeout` with no answer.
    /// 6 s (was 2.5): the call goes by the cloud meanwhile, and the iPhone's first local network
    /// connection waits for its permission.
    func connect(hosts: [String], port: UInt16, timeout: Double = 6, onEvent: @escaping @Sendable (Event) -> Void) async -> Bool {
        guard let nwPort = NWEndpoint.Port(rawValue: port), !hosts.isEmpty else { return false }
        return await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
            queue.async {
                var attempts: [NWConnection] = []
                var states: [String] = Array(repeating: "não começou", count: min(hosts.count, 6))
                var settled = false
                let settle: (NWConnection?) -> Void = { winner in
                    guard !settled else { return }
                    settled = true
                    for c in attempts where c !== winner { c.cancel() }
                    if let winner, !self.ended {
                        self.connection = winner
                        self.events = onEvent
                        done.resume(returning: true)
                    } else {
                        winner?.cancel()
                        self.whyNot = zip(hosts, states).map { "\($0) \($1)" }.joined(separator: "; ")
                        done.resume(returning: false)
                    }
                }
                for (i, host) in hosts.prefix(6).enumerated() {
                    let params = NWParameters.tcp
                    (params.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options)?.noDelay = true
                    let c = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: params)
                    attempts.append(c)
                    // Each attempt waits for botd's Welcome with its own counters; only the winner's carry on.
                    var reader = Data(), after: UInt64? = nil
                    c.stateUpdateHandler = { state in
                        switch state {
                        case .waiting(let error): states[i] = "esperando (\(error))"
                        case .failed(let error): states[i] = "falhou (\(error))"
                        default: break
                        }
                        switch state {
                        case .ready:
                            states[i] = "conectou, sem resposta do botd"
                            if let hello = try? Self.seal(key: self.key, callId: self.callId, direction: Self.fromApp, counter: 0, kind: Kind.hello.rawValue,
                                                          body: Data(#"{"call_id":"\#(self.callId)"}"#.utf8)) {
                                c.send(content: hello, completion: .contentProcessed { _ in })
                            }
                            func wait() {
                                c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, complete, error in
                                    if let data { reader.append(data) }
                                    while let frame = Self.take(&reader) {
                                        guard let f = Self.open(key: self.key, callId: self.callId, direction: Self.fromMac, after: after, frame: frame) else { c.cancel(); return }
                                        after = f.counter
                                        if f.kind == Kind.welcome.rawValue, !settled {
                                            self.out = 1; self.after = after; self.buffer = reader
                                            settle(c)
                                            self.handle(f.kind, f.body)
                                            self.receive(on: c)
                                            return
                                        }
                                    }
                                    if complete || error != nil { c.cancel(); return }
                                    wait()
                                }
                            }
                            wait()
                        case .failed, .cancelled:
                            if !settled, attempts.allSatisfy({ if case .failed = $0.state { return true }; if case .cancelled = $0.state { return true }; return false }) { settle(nil) }
                        default: break
                        }
                    }
                    c.start(queue: self.queue)
                }
                self.queue.asyncAfter(deadline: .now() + timeout) { settle(nil) }
            }
        }
    }

    /// One length-prefixed frame off the front of the stream, if it's all there.
    private static func take(_ data: inout Data) -> Data? {
        guard data.count >= 4 else { return nil }
        let n = Int(data.prefix(4).withUnsafeBytes { UInt32(bigEndian: $0.loadUnaligned(as: UInt32.self)) })
        guard n <= 512 * 1024 else { data.removeAll(); return nil }
        guard data.count >= 4 + n else { return nil }
        let frame = data.subdata(in: (data.startIndex + 4)..<(data.startIndex + 4 + n))
        data = Data(data.dropFirst(4 + n))
        return frame
    }

    private func receive(on c: NWConnection) {
        while let frame = Self.take(&buffer) {
            guard let f = Self.open(key: key, callId: callId, direction: Self.fromMac, after: after, frame: frame) else { drop(); return }
            after = f.counter
            handle(f.kind, f.body)
        }
        c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, complete, error in
            guard let self, self.connection === c else { return }
            if let data { self.buffer.append(data) }
            if complete || error != nil { self.drop(); return }
            self.receive(on: c)
        }
    }

    private func handle(_ kind: UInt8, _ body: Data) {
        let json = { (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:] }
        switch Kind(rawValue: kind) {
        case .welcome: events?(.welcome(ear: json()["ear"] as? Bool ?? false))
        case .heard: let j = json(); events?(.heard(gen: j["gen"] as? Int ?? -1, text: j["text"] as? String ?? ""))
        case .say: let j = json(); events?(.say(seq: j["seq"] as? Int ?? 0, text: j["text"] as? String ?? "", turn: j["turn"] as? String))
        case .done: let j = json(); events?(.done(seq: j["seq"] as? Int ?? 0, error: j["error"] as? String, turn: j["turn"] as? String))
        case .audio:
            guard body.count >= 4 else { return }
            let seq = body.prefix(4).withUnsafeBytes { UInt32(bigEndian: $0.loadUnaligned(as: UInt32.self)) }
            events?(.audio(seq: Int(seq), pcm: Data(body.dropFirst(4))))
        default: break
        }
    }

    private func drop() {
        connection?.cancel(); connection = nil
        let e = events; events = nil
        e?(.closed)
    }

    // MARK: sending

    private func send(_ kind: Kind, _ body: Data) {
        queue.async {
            guard let c = self.connection,
                  let frame = try? Self.seal(key: self.key, callId: self.callId, direction: Self.fromApp, counter: self.out, kind: kind.rawValue, body: body) else { return }
            self.out += 1
            c.send(content: frame, completion: .contentProcessed { _ in })
        }
    }

    /// A piece of your microphone (16 kHz 16-bit mono) for the current listening generation.
    func mic(gen: Int, pcm: Data) {
        var g = UInt32(truncatingIfNeeded: gen).bigEndian
        send(.mic, Data(bytes: &g, count: 4) + pcm)
    }
    /// You talked over the Bot: it stops speaking.
    func stop() { send(.stop, Data()) }

    func close() {
        queue.async { self.ended = true; self.events = nil; self.connection?.cancel(); self.connection = nil }
    }
}

/// The microphone as the Mac's ear wants it: 16 kHz 16-bit mono.
final class MicResampler: @unchecked Sendable {
    private var converter: AVAudioConverter?
    private var from: AVAudioFormat?
    private let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!

    func convert(_ buffer: AVAudioPCMBuffer) -> Data? {
        if from != buffer.format { from = buffer.format; converter = AVAudioConverter(from: buffer.format, to: to) }
        guard let converter else { return nil }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate) + 32
        guard let outBuf = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: capacity) else { return nil }
        var given = false
        var error: NSError?
        let status = converter.convert(to: outBuf, error: &error) { _, outStatus in
            if given { outStatus.pointee = .noDataNow; return nil }
            given = true; outStatus.pointee = .haveData; return buffer
        }
        guard status != .error, outBuf.frameLength > 0, let p = outBuf.int16ChannelData?[0] else { return nil }
        return Data(bytes: p, count: Int(outBuf.frameLength) * 2)
    }
}

/// The cloud's pieces of a reply put back in order (seq), so one that arrives a moment after the next
/// doesn't play after it, and a missing one (the channel refused it) holds the rest for at most `hold`
/// (150 ms) before it's given up on: a short wait, never a stuck call. The direct line doesn't need it
/// (TCP keeps the order). A seq with nothing to play (a caption, an error, the end) counts too.
struct JitterBuffer<Item> {
    let hold: TimeInterval
    /// The seq that plays next.
    private(set) var next = 0
    private var held: [Int: Item] = [:]
    private var gapSince: Date?
    init(hold: TimeInterval = 0.15) { self.hold = hold }

    var isWaiting: Bool { !held.isEmpty }

    /// A new reply: its pieces count from 0 again.
    mutating func reset() { next = 0; held = [:]; gapSince = nil }

    /// A piece arrived: what plays now, in order (nothing while an earlier one is missing).
    mutating func push(_ seq: Int, _ item: Item, now: Date = .now) -> [Item] {
        guard seq >= next, held[seq] == nil else { return [] }   // late (given up on) or twice
        held[seq] = item
        return release(now)
    }

    /// Time passed: a gap waited on for `hold` is given up, and what's after it plays.
    mutating func tick(now: Date = .now) -> [Item] {
        guard let since = gapSince, now.timeIntervalSince(since) >= hold, let first = held.keys.min() else { return [] }
        next = first
        return release(now)
    }

    /// The reply is over: everything held plays, in order.
    mutating func drain() -> [Item] {
        let out = held.keys.sorted().compactMap { held[$0] }
        if let last = held.keys.max() { next = last + 1 }
        held = [:]; gapSince = nil
        return out
    }

    private mutating func release(_ now: Date) -> [Item] {
        var out: [Item] = []
        while let item = held.removeValue(forKey: next) { out.append(item); next += 1 }
        gapSince = held.isEmpty ? nil : (out.isEmpty ? gapSince ?? now : now)
        return out
    }
}

/// The Bot's voice on a call, from either way: raw 24 kHz pieces off the direct line, or the cloud's
/// Opus (or MP3) pieces decoded here, all on one player back to back. One AVAudioPlayer per piece left a gap at
/// every seam (the voice "travava"), and a piece that came a moment late stopped it mid-word: now it
/// starts once `preroll` seconds are waiting (or the reply is over, or a piece has waited long enough),
/// and after running dry it waits for that much again. On a Mac call it plays on the microphone's own
/// engine (`shared`, AudioCapture.voice), so echo cancellation takes the Bot's voice out of what it hears.
@MainActor
final class StreamPlayer {
    nonisolated(unsafe) static let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24000, channels: 1, interleaved: false)!
    private let shared: AVAudioPlayerNode?
    private var own: (engine: AVAudioEngine, node: AVAudioPlayerNode)?
    /// The node this stretch of voice plays on (chosen when it starts from quiet).
    private var node: AVAudioPlayerNode?
    /// Seconds to have waiting before the voice starts, and the most a piece waits for company:
    /// shorter on the direct line (steady), longer from the cloud (pieces come in bursts).
    var preroll: Double
    var maxWait: Double
    /// Pieces scheduled and not yet heard: the frames and level of each, in order.
    private var pending: [(frames: Int, level: Double)] = []
    private var rolling = false
    private var ending = false
    private var waitTimer: Task<Void, Never>?
    /// Bumped by stop(): pieces of before don't count anymore.
    private var epoch = 0
    var onLevel: ((Double) -> Void)?
    /// Everything it was given has been heard.
    var onDrained: (() -> Void)?
    var busy: Bool { !pending.isEmpty }

    /// The least sound kept waiting before the voice (re)starts: a hiccup of the network shorter than
    /// this doesn't cut it. The cloud's preroll is longer (its pieces come in bursts).
    nonisolated static let jitter = 0.15

    /// `preroll`: seconds to have waiting before the voice starts; `maxWait`: the most a piece waits for company.
    init(preroll: Double, maxWait: Double, shared: AVAudioPlayerNode? = nil) {
        self.preroll = max(preroll, Self.jitter); self.maxWait = maxWait; self.shared = shared
    }

    /// Raw 24 kHz 16-bit mono (the direct line).
    func play(_ pcm: Data) {
        let frames = pcm.count / 2
        guard frames > 0, let buf = AVAudioPCMBuffer(pcmFormat: Self.format, frameCapacity: AVAudioFrameCount(frames)), let out = buf.floatChannelData?[0] else { return }
        buf.frameLength = AVAudioFrameCount(frames)
        pcm.withUnsafeBytes { raw in
            let s = raw.bindMemory(to: Int16.self)
            for i in 0..<frames { out[i] = Float(Int16(littleEndian: s[i])) / 32768 }
        }
        play(buf)
    }

    /// A piece of sound from the cloud (Opus, MP3, or WAV when the voice couldn't encode). False if it didn't decode.
    @discardableResult func play(encoded data: Data) -> Bool {
        guard let buf = Self.decode(data) else { return false }
        play(buf)
        return true
    }

    func play(_ buf: AVAudioPCMBuffer) {
        // In tenths of a second: the level (the mascot breathing with the voice) follows each one.
        let step = Int(Self.format.sampleRate / 10), total = Int(buf.frameLength)
        guard total > step * 2, let src = buf.floatChannelData?[0] else { schedule(buf); return }
        var at = 0
        while at < total {
            let n = min(step, total - at)
            guard let part = AVAudioPCMBuffer(pcmFormat: buf.format, frameCapacity: AVAudioFrameCount(n)), let dst = part.floatChannelData?[0] else { return }
            part.frameLength = AVAudioFrameCount(n)
            dst.update(from: src + at, count: n)
            schedule(part)
            at += n
        }
    }

    private func schedule(_ buf: AVAudioPCMBuffer) {
        guard buf.frameLength > 0, let out = buf.floatChannelData?[0] else { return }
        let frames = Int(buf.frameLength)
        var sum: Float = 0
        for i in 0..<frames { sum += out[i] * out[i] }
        let rms = sqrt(sum / Float(frames))
        if pending.isEmpty && !rolling { node = pick() }
        guard let node else { onDrained?(); return }
        pending.append((frames, Double(max(0, min(1, (20 * log10(max(rms, 1e-6)) + 45) / 45)))))
        let epoch = epoch
        node.scheduleBuffer(buf, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            Task { @MainActor in self?.played(epoch: epoch) }
        }
        if !rolling { startIfReady() }
    }

    /// The reply is over: whatever is waiting plays now, however short.
    func flush() {
        ending = true
        if !rolling { startIfReady() }
    }

    private func played(epoch: Int) {
        guard self.epoch == epoch, !pending.isEmpty else { return }
        pending.removeFirst()
        if let next = pending.first { onLevel?(next.level); return }
        // Ran dry: the next piece waits for the preroll again (one short wait, not a stutter on every piece).
        rolling = false
        node?.stop()
        onLevel?(0)
        onDrained?()
    }

    private var waiting: Double { Double(pending.reduce(0) { $0 + $1.frames }) / Self.format.sampleRate }

    private func startIfReady(force: Bool = false) {
        guard !pending.isEmpty, let node else { return }
        if force || ending || waiting >= max(preroll, Self.jitter) {
            waitTimer?.cancel(); waitTimer = nil
            guard node.engine?.isRunning == true else {
                // The engine stopped under it (the output device changed, say): what's waiting is dropped.
                stop(); onDrained?(); return
            }
            rolling = true
            node.play()
            onLevel?(pending.first?.level ?? 0)
        } else if waitTimer == nil {
            let epoch = epoch
            waitTimer = Task { [weak self, maxWait] in
                try? await Task.sleep(for: .seconds(maxWait))
                guard let self, !Task.isCancelled, self.epoch == epoch else { return }
                self.waitTimer = nil
                if !self.rolling { self.startIfReady(force: true) }
            }
        }
    }

    /// The microphone's engine on a Mac call when it's running; else one of its own.
    private func pick() -> AVAudioPlayerNode? {
        if let shared, shared.engine?.isRunning == true { return shared }
        if own == nil {
            let engine = AVAudioEngine(), node = AVAudioPlayerNode()
            engine.attach(node)
            engine.connect(node, to: engine.mainMixerNode, format: Self.format)
            own = (engine, node)
        }
        guard let own else { return nil }
        if !own.engine.isRunning {
            own.engine.prepare()
            guard (try? own.engine.start()) != nil else { return nil }
        }
        return own.node
    }

    /// A new reply: nothing of the last one is waiting (its end doesn't carry over).
    func reset() { ending = false }

    /// Cut short (you talked over the Bot): what was scheduled is dropped.
    func stop() {
        epoch += 1
        waitTimer?.cancel(); waitTimer = nil
        pending.removeAll()
        rolling = false; ending = false
        node?.stop()
        onLevel?(0)
    }

    func shutDown() { stop(); own?.engine.stop(); own = nil }

    // MARK: decoding

    /// An Opus (Ogg), MP3 or WAV piece as 24 kHz mono float, without the near-silence the encoder pads
    /// each piece with at both ends (a click of quiet at every seam otherwise). Opus decodes at 48 kHz.
    nonisolated static func decode(_ data: Data) -> AVAudioPCMBuffer? {
        let kind = data.prefix(4) == Data("RIFF".utf8) ? "wav" : data.prefix(4) == Data("OggS".utf8) ? "ogg" : "mp3"
        let url = FileManager.default.temporaryDirectory.appending(path: "bots-call-\(UUID().uuidString).\(kind)")
        guard (try? data.write(to: url)) != nil else { return nil }
        defer { try? FileManager.default.removeItem(at: url) }
        guard let file = try? AVAudioFile(forReading: url), file.length > 0,
              let read = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
              (try? file.read(into: read)) != nil, read.frameLength > 0 else { return nil }
        guard let mono = convert(read) else { return nil }
        return trimmed(mono)
    }

    /// Whether this device plays the cloud's Opus pieces (Core Audio reads Ogg Opus; checked once on a
    /// tenth of a second made by the voice server, before saying so to botd with each turn).
    nonisolated static let playsOpus: Bool = Data(base64Encoded: opusProbe).flatMap(decode) != nil
    /// 0.1 s of a 440 Hz tone, Ogg Opus at 24 kHz, as the voice server's /v1/audio/encode?format=opus makes it.
    nonisolated static let opusProbe = "T2dnUwACAAAAAAAAAAAkTCdFAAAAANcb2+UBE09wdXNIZWFkAQE4AcBdAAAAAABPZ2dTAAAAAAAAAAAAACRMJ0UBAAAAwjN6rwT///8aT3B1c1RhZ3MLAAAAbGlib3B1cyAxLjQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABPZ2dTAAT4EwAAAAAAACRMJ0UCAAAA0rZ/AwZxSEhFSCxoglsDbJ6ZrAAACjSsgaoetRSk881+E8GZa//9FxoxpcQM+P/LYUTVEOq1gjprH65ZSyQ6MVLm41jRwrnJH3sCO1KjcHCt6QVArFs++tk0+ASv981QvO2tRN86kjL0izMaw1cL36Wd9j7RifmMRRE5mGijQCHn/JVNTqoJOJjmI/LPzVgCuMBxVEDSPetDST4jlwiWaRU3z29qqoKkOGZHgAoIhf1/vw71wTf23XnnFyezoDCdko8ipGibo19zLdIzOjikqeHKiC9ylx5edy5tcTHbp2c1hJRdMjuk3ymOmxzSuYB/nq8rbUDZl8tKHe0Q3VIhlq5eV2ulslwB1mSpl2ibo19zLdIt7ddBYNdOnPfjJXvUD0MI6+47LnRqTuivT0RWyUPAiUZmtOZvE175O81Z5Dsjch/44I4ywWeLxYfjpEyp12ibo19zLdIxMqtyGX95OvlLWsCA6CQxpibIm8GBDH45CFPP+zWw7BxzOcwZ30QlfAHJerpVYQLLN/80VRi82MzDPo5M/BVC2GC0bJtVGQKvqqIhnFVj0n0HQhTsXyNQ0mWIz1odzcAFVo6KQ9Giwlg7GjKY"

    nonisolated private static func convert(_ buf: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if buf.format.sampleRate == format.sampleRate, buf.format.channelCount == 1, buf.format.commonFormat == .pcmFormatFloat32, !buf.format.isInterleaved { return buf }
        guard let converter = AVAudioConverter(from: buf.format, to: format) else { return nil }
        let capacity = AVAudioFrameCount(Double(buf.frameLength) * format.sampleRate / buf.format.sampleRate) + 1024
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var given = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, outStatus in
            if given { outStatus.pointee = .endOfStream; return nil }
            given = true; outStatus.pointee = .haveData; return buf
        }
        return status == .error || out.frameLength == 0 ? nil : out
    }

    /// Up to 0.1 s of near-silence (under -80 dB) off each end.
    nonisolated static func trimmed(_ buf: AVAudioPCMBuffer) -> AVAudioPCMBuffer {
        guard let p = buf.floatChannelData?[0] else { return buf }
        let n = Int(buf.frameLength), cap = Int(format.sampleRate / 10), quiet: Float = 1e-4
        var start = 0, end = n
        while start < min(cap, n) && abs(p[start]) < quiet { start += 1 }
        while end > max(start, n - cap) && abs(p[end - 1]) < quiet { end -= 1 }
        guard start > 0 || end < n, end > start, let out = AVAudioPCMBuffer(pcmFormat: buf.format, frameCapacity: AVAudioFrameCount(end - start)),
              let q = out.floatChannelData?[0] else { return buf }
        out.frameLength = AVAudioFrameCount(end - start)
        q.update(from: p + start, count: end - start)
        return out
    }
}
