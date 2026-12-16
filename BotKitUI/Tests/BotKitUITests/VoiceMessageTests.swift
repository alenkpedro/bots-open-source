// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
import Foundation
import AVFoundation
@testable import BotKitUI

// Voice messages: the wave kept in payload.voice, reading that payload back, and the recording's file.

@Test func waveformHasOneBarPerSlotAndFollowsTheLoudness() {
    // Quiet, then loud, then quiet again.
    let envelope = (0..<300).map { i -> Float in (100..<200).contains(i) ? 0.8 : 0.02 }
    let peaks = VoiceWaveform.peaks(envelope)
    #expect(peaks.count == VoiceWaveform.count)
    #expect(peaks.allSatisfy { (4...100).contains($0) })
    let middle = peaks[VoiceWaveform.count / 2], first = peaks[0]
    #expect(middle == 100)
    #expect(first < 30)
}

@Test func waveformOfSilenceStaysLow() {
    // Background noise only: it isn't blown up to full bars.
    let peaks = VoiceWaveform.peaks(Array(repeating: 0.001, count: 500))
    #expect(peaks.allSatisfy { $0 <= 30 })
    #expect(VoiceWaveform.peaks([]) == Array(repeating: 6, count: VoiceWaveform.count))
}

@Test func waveformOfAShortRecordingStillFillsEveryBar() {
    let peaks = VoiceWaveform.peaks([0.1, 0.9, 0.3], count: 12)
    #expect(peaks.count == 12)
    #expect(peaks.contains(100))
}

@Test func waveformSpreadsOverTheBarsDrawn() {
    let wide = VoiceWaveform.resample([10, 100, 10], to: 9)
    #expect(wide.count == 9)
    #expect(wide.allSatisfy { (0.08...1).contains($0) })
    #expect(wide[4] == 1)
    #expect(VoiceWaveform.resample([], to: 5).count == 5)
}

@Test func voicePayloadRoundTrips() throws {
    let note = VoiceNote(duration: 12.437, peaks: [5, 40, 100], transcribed: true)
    let data = try JSONEncoder().encode(note)
    let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    #expect(json["duration"] as? Double == 12.4)
    #expect(json["peaks"] as? [Int] == [5, 40, 100])
    let back = try JSONDecoder().decode(VoiceNote.self, from: data)
    #expect(back.peaks == note.peaks)
    #expect(back.transcribed)
}

@Test func voicePayloadIsReadForgivingly() throws {
    // Another version's payload: the length as text, bars out of range or too many, no "transcribed".
    let raw = #"{"duration": "7.5", "peaks": [-3, 50.4, 250] }"#
    let note = try JSONDecoder().decode(VoiceNote.self, from: Data(raw.utf8))
    #expect(note.duration == 7.5)
    #expect(note.peaks == [0, 50, 100])
    #expect(note.transcribed)
    let many = #"{"duration": 3, "peaks": [\#((0..<200).map(String.init).joined(separator: ","))], "transcribed": false}"#
    let capped = try JSONDecoder().decode(VoiceNote.self, from: Data(many.utf8))
    #expect(capped.peaks.count == VoiceNote.maxPeaks)
    #expect(!capped.transcribed)
    let empty = try JSONDecoder().decode(VoiceNote.self, from: Data("{}".utf8))
    #expect(empty.duration == 0 && empty.peaks.isEmpty)
}

@Test func voiceTimesReadLikeAClock() {
    #expect(VoiceNote.clock(0) == "0:00")
    #expect(VoiceNote.clock(12.9) == "0:12")
    #expect(VoiceNote.clock(245) == "4:05")
    #expect(VoiceNote.clock(.nan) == "0:00")
    #expect(VoiceNote.spoken(12) == "12 segundos")
    #expect(VoiceNote.spoken(65) == "1 minuto e 5 segundos")
    #expect(VoiceNote.spoken(120) == "2 minutos")
}

@Test func speedChipCycles() {
    #expect(VoiceSpeed.label(1) == "1×")
    #expect(VoiceSpeed.label(1.5) == "1,5×")
    #expect(VoiceSpeed.next(after: 1) == 1.5)
    #expect(VoiceSpeed.next(after: 1.5) == 2)
    #expect(VoiceSpeed.next(after: 2) == 1)
}

@Test func transcriptIsTidied() {
    #expect(VoiceTranscriber.clean("  oi,\n tudo   bem? ") == "oi, tudo bem?")
    #expect(VoiceTranscriber.clean(" \n ") == nil)
}

@Test func recordingIsWrittenAsSmallMonoAAC() throws {
    // Two seconds of a stereo 48 kHz tone, as a Mac's microphone gives it, in buffers of 1024.
    let dir = FileManager.default.temporaryDirectory.appending(path: "voice-test-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let writer = VoiceFileWriter(url: dir.appending(path: "Mensagem de voz.m4a"))
    let input = try #require(AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48_000, channels: 2, interleaved: false))
    var t = 0
    for _ in 0..<(96_000 / 1024) {
        let b = try #require(AVAudioPCMBuffer(pcmFormat: input, frameCapacity: 1024))
        b.frameLength = 1024
        for i in 0..<1024 {
            // Loud in the second half: the wave should say so.
            let amp: Float = t > 48_000 ? 0.8 : 0.1
            let v = amp * sinf(Float(t) * 2 * .pi * 220 / 48_000)
            b.floatChannelData![0][i] = v; b.floatChannelData![1][i] = v
            t += 1
        }
        writer.write(b)
    }
    let (duration, envelope) = writer.finish()
    #expect(!writer.failed)
    #expect(abs(duration - Double(t) / 48_000) < 0.15)
    let peaks = VoiceWaveform.peaks(envelope)
    #expect(peaks.prefix(20).max()! < peaks.suffix(20).min()!)

    let file = try AVAudioFile(forReading: writer.url)
    #expect(file.fileFormat.channelCount == 1)
    #expect(file.fileFormat.streamDescription.pointee.mFormatID == kAudioFormatMPEG4AAC)
    #expect(abs(Double(file.length) / file.fileFormat.sampleRate - duration) < 0.15)
    let bytes = try #require(try FileManager.default.attributesOfItem(atPath: writer.url.path)[.size] as? Int)
    // About 32 kbit/s (8 KB for two seconds) plus the container's own ~32 KB; at the microphone's default it was 3 times that.
    #expect(bytes < 50_000)
    // Writing after the end is ignored, not a crash.
    let late = try #require(AVAudioPCMBuffer(pcmFormat: input, frameCapacity: 16)); late.frameLength = 16
    writer.write(late)
}
