// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import CryptoKit
import AVFoundation

/// The call's direct line speaks botd's format (botd/src/call-link.ts): frames made there open here,
/// and frames made here come out byte for byte as botd makes them (same key, same counter).
final class CallLineTests: XCTestCase {
    let key = SymmetricKey(data: Data(repeating: 7, count: 32))
    let call = "4f1c2b7a-0000-4000-8000-0000000000aa"
    // From botd: seal(key, call, 2, 3n, Heard, {"gen":1,"text":"oi"}) and seal(key, call, 1, 0n, Hello, {"call_id":…}).
    let fromMac = "AAAAAgAAAAAAAAADiv1A7iQejolos2j9P2HFqj5B3R02F6Ok9V7q2sb8W4z5eeJj65o="
    let helloFromBotd = "AAAAAQAAAAAAAAAA29N/KGT6oKyYqXqvQm6LY2oWJgQvIdjdiYxSTz1d1GUv7LpckF4t+kI46ULpu1giIpC+cuS1zoQmgM+d2fE30OWlhg=="

    func testAFrameFromBotdOpensHere() throws {
        let frame = try XCTUnwrap(Data(base64Encoded: fromMac))
        let f = try XCTUnwrap(CallLine.open(key: key, callId: call, direction: CallLine.fromMac, after: nil, frame: frame))
        XCTAssertEqual(f.counter, 3)
        XCTAssertEqual(f.kind, CallLine.Kind.heard.rawValue)
        XCTAssertEqual(String(data: f.body, encoding: .utf8), #"{"gen":1,"text":"oi"}"#)
    }

    func testOnlyItsKeyCallDirectionAndANewerCounterOpenIt() throws {
        let frame = try XCTUnwrap(Data(base64Encoded: fromMac))
        XCTAssertNil(CallLine.open(key: SymmetricKey(size: .bits256), callId: call, direction: CallLine.fromMac, after: nil, frame: frame), "another key")
        XCTAssertNil(CallLine.open(key: key, callId: "4f1c2b7a-0000-4000-8000-0000000000bb", direction: CallLine.fromMac, after: nil, frame: frame), "another call")
        XCTAssertNil(CallLine.open(key: key, callId: call, direction: CallLine.fromApp, after: nil, frame: frame), "the other direction")
        XCTAssertNil(CallLine.open(key: key, callId: call, direction: CallLine.fromMac, after: 3, frame: frame), "replayed")
        var bent = frame; bent[14] ^= 1
        XCTAssertNil(CallLine.open(key: key, callId: call, direction: CallLine.fromMac, after: nil, frame: bent), "tampered")
    }

    func testTheHelloSealedHereIsWhatBotdExpects() throws {
        let wire = try CallLine.seal(key: key, callId: call, direction: CallLine.fromApp, counter: 0, kind: CallLine.Kind.hello.rawValue,
                                     body: Data(#"{"call_id":"\#(call)"}"#.utf8))
        XCTAssertEqual(wire.prefix(4), Data([0, 0, 0, UInt8(wire.count - 4)]), "the length goes first")
        XCTAssertEqual(wire.dropFirst(4).base64EncodedString(), helloFromBotd)
    }

    func testTheMicrophoneGoesAt16kHzInt16() throws {
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1))
        let buf = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 4800))
        buf.frameLength = 4800   // 0.1 s
        for i in 0..<4800 { buf.floatChannelData![0][i] = sin(Float(i) / 10) * 0.5 }
        // A stream: the filter holds back a few milliseconds at the start, then keeps pace.
        let resampler = MicResampler()
        let total = (0..<10).compactMap { _ in resampler.convert(buf) }.reduce(0) { $0 + $1.count / 2 }
        XCTAssertEqual(Double(total), 16000, accuracy: 400, "1 s at 16 kHz")
    }

    /// A WAV around 16-bit mono PCM, as botd makes it when the voice can't encode (voice.ts wav()).
    private func wav(_ samples: [Int16], rate: Int) -> Data {
        var d = Data("RIFF".utf8)
        func u32(_ v: Int) { withUnsafeBytes(of: UInt32(v).littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: Int) { withUnsafeBytes(of: UInt16(v).littleEndian) { d.append(contentsOf: $0) } }
        u32(36 + samples.count * 2); d.append(contentsOf: Data("WAVEfmt ".utf8)); u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16)
        d.append(contentsOf: Data("data".utf8)); u32(samples.count * 2)
        for s in samples { withUnsafeBytes(of: s.littleEndian) { d.append(contentsOf: $0) } }
        return d
    }

    func testACloudPieceDecodesTo24kHzMonoWithoutThePaddingAtItsEnds() throws {
        // 0.05 s of silence, 0.5 s of tone, 0.05 s of silence.
        let tone = (0..<12000).map { Int16(sin(Double($0) / 8) * 8000) }
        let samples = [Int16](repeating: 0, count: 1200) + tone + [Int16](repeating: 0, count: 1200)
        let buf = try XCTUnwrap(StreamPlayer.decode(wav(samples, rate: 24000)))
        XCTAssertEqual(buf.format.sampleRate, 24000)
        XCTAssertEqual(buf.format.channelCount, 1)
        XCTAssertEqual(Int(buf.frameLength), 12000, accuracy: 2, "the quiet at both ends is gone, the voice is all there")
        // Another rate comes out at 24 kHz.
        let other = try XCTUnwrap(StreamPlayer.decode(wav((0..<48000).map { Int16(sin(Double($0) / 16) * 8000) }, rate: 48000)))
        XCTAssertEqual(other.format.sampleRate, 24000)
        XCTAssertEqual(Double(other.frameLength), 24000, accuracy: 300, "1 s")
        XCTAssertNil(StreamPlayer.decode(Data("not sound".utf8)))
    }

    /// 0.5 s of tone (sin(i/8) at 24 kHz), Ogg Opus as kokoro-server.py's /v1/audio/encode?format=opus makes it.
    let opusPiece = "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"

    func testACloudOpusPieceDecodesHereTo24kHzMono() throws {
        XCTAssertTrue(StreamPlayer.playsOpus, "Core Audio reads Ogg Opus on this OS: the app tells botd to send Opus")
        let buf = try XCTUnwrap(StreamPlayer.decode(try XCTUnwrap(Data(base64Encoded: opusPiece))))
        XCTAssertEqual(buf.format.sampleRate, 24000)
        XCTAssertEqual(buf.format.channelCount, 1)
        XCTAssertEqual(Double(buf.frameLength), 12000, accuracy: 240, "0.5 s, the encoder's start skipped")
        // The tone is there (not silence): its level is about what was sent (8000 / 32768, as RMS).
        let p = try XCTUnwrap(buf.floatChannelData?[0])
        let rms = sqrt((0..<Int(buf.frameLength)).reduce(Float(0)) { $0 + p[$1] * p[$1] } / Float(buf.frameLength))
        XCTAssertEqual(Double(rms), 0.2441 / 2.squareRoot(), accuracy: 0.05)
    }

    func testTheCloudsPiecesPlayInOrderAndAMissingOneHoldsTheRestBriefly() {
        var j = JitterBuffer<String>(hold: 0.15)
        let t0 = Date()
        XCTAssertEqual(j.push(0, "a", now: t0), ["a"])
        XCTAssertEqual(j.push(2, "c", now: t0), [], "1 hasn't come: 2 waits")
        XCTAssertEqual(j.push(1, "b", now: t0.addingTimeInterval(0.05)), ["b", "c"], "1 came: both, in order")
        XCTAssertEqual(j.push(1, "b", now: t0), [], "twice: once")
        XCTAssertEqual(j.push(4, "e", now: t0.addingTimeInterval(0.1)), [])
        XCTAssertEqual(j.tick(now: t0.addingTimeInterval(0.2)), [], "not 150 ms yet")
        XCTAssertEqual(j.tick(now: t0.addingTimeInterval(0.26)), ["e"], "3 never came: given up after 150 ms")
        XCTAssertEqual(j.push(3, "d", now: t0.addingTimeInterval(0.3)), [], "too late: it would play after what followed it")
        XCTAssertEqual(j.push(7, "h", now: t0), [])
        XCTAssertEqual(j.push(6, "g", now: t0), [])
        XCTAssertEqual(j.drain(), ["g", "h"], "the reply is over: what's held plays, in order")
        XCTAssertFalse(j.isWaiting)
        j.reset()
        XCTAssertEqual(j.push(0, "next reply", now: t0), ["next reply"], "a new reply counts from 0")
    }
}
