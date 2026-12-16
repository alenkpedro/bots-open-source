// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Voice messages sent from the Mac and the iPhone (BotKitUI VoiceMessage.swift): reading payload.voice and drawing its wave.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextSpeed, resample, speedLabel, voiceNote } from "../src/renderer/lib/voice.ts";

test("payload.voice is read forgivingly, only on text messages", () => {
  assert.deepEqual(voiceNote({ kind: "text", payload: { voice: { duration: 12.4, peaks: [5, 40, 100], transcribed: true } } }),
    { duration: 12.4, peaks: [5, 40, 100], transcribed: true });
  assert.deepEqual(voiceNote({ kind: "text", payload: { voice: { duration: "7.5", peaks: [-3, 50.4, 250] } } }),
    { duration: 7.5, peaks: [0, 50, 100], transcribed: true });
  assert.equal(voiceNote({ kind: "text", payload: { voice: { duration: 3, peaks: [], transcribed: false } } })?.transcribed, false);
  assert.equal(voiceNote({ kind: "text", payload: {} }), null);
  assert.equal(voiceNote({ kind: "voice", payload: { voice: { duration: 3 } } }), null);
  assert.equal(voiceNote({ kind: "text", payload: { voice: { peaks: Array(200).fill(1) } } })?.peaks.length, 64);
});

test("the wave spreads over the bars drawn, and the speed chip cycles", () => {
  const wide = resample([10, 100, 10], 9);
  assert.equal(wide.length, 9);
  assert.equal(wide[4], 1);
  assert.ok(wide.every((v) => v >= 0.08 && v <= 1));
  assert.equal(resample([], 5).length, 5);
  assert.deepEqual([nextSpeed(1), nextSpeed(1.5), nextSpeed(2)], [1.5, 2, 1]);
  assert.deepEqual([speedLabel(1), speedLabel(1.5), speedLabel(2)], ["1×", "1,5×", "2×"]);
});
