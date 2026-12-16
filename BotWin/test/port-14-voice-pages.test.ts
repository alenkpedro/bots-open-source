// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Recording voice messages (VoiceRecorder.swift, AppModel.sendVoice) and the bar under a selected passage in a page
// (SelectionBar.swift, Pages.swift): the pure parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Envelope, PEAK_COUNT, SLICE, UNHEARD_VOICE, VOICE_MAX, cleanTranscript, encodeWav, levelOf, nearLimit, pushLevel, spokenLength,
  voiceClock, voiceFileName, voiceNote, voiceNoteJSON, voicePayload, voicePeaks,
} from "../src/renderer/lib/voice.ts";
import {
  SELECTION_TONES, barPlacement, readSelection, readSpot, selectionGerund, selectionRewrites, selectionWire,
} from "../src/renderer/lib/pagesExtra.ts";

test("the wave's bars: the loudest of each stretch against the loudest of all, lifted, 4…100", () => {
  const peaks = voicePeaks([0, 0.5, 1, 0.25], 4);
  assert.deepEqual(peaks, [6, 72, 100, 53]);
  assert.equal(voicePeaks([]).length, PEAK_COUNT);
  assert.ok(voicePeaks([]).every((p) => p === 6));
  // Silence stays low instead of noise blown up to full bars.
  assert.ok(voicePeaks(Array(100).fill(0.001)).every((p) => p < 30));
  assert.equal(voicePeaks(Array.from({ length: 1000 }, (_, i) => i / 1000)).length, 48);
  assert.deepEqual(voicePeaks([1], 0), []);
});

test("the envelope keeps the loudest sample of every 20 ms", () => {
  const e = new Envelope(4);
  e.push([0.1, -0.9, 0.2, 0.3, 0.5]);
  e.push([0, 0.1]);
  assert.deepEqual(e.finish(), [0.9, 0.5]);
  assert.equal(SLICE, 320);
  assert.equal(levelOf(0), 0);
  assert.equal(levelOf(1), 1);
  const many = Array.from({ length: 161 }, () => 0.5).reduce<number[]>((l, x) => pushLevel(l, x), []);
  assert.equal(many.length, 121);
});

test("time, the limit and what a screen reader says", () => {
  assert.deepEqual([voiceClock(0), voiceClock(7.9), voiceClock(65), voiceClock(VOICE_MAX)], ["0:00", "0:07", "1:05", "5:00"]);
  assert.equal(voiceClock(NaN), "0:00");
  assert.deepEqual([nearLimit(284), nearLimit(285), nearLimit(300)], [false, true, true]);
  assert.equal(spokenLength(1), "1 segundo");
  assert.equal(spokenLength(12), "12 segundos");
  assert.equal(spokenLength(60), "1 minuto");
  assert.equal(spokenLength(65), "1 minuto e 5 segundos");
  assert.equal(spokenLength(181), "3 minutos e 1 segundo");
});

test("the file's name says what it is", () => {
  assert.equal(voiceFileName(new Date(2026, 10, 4, 9, 5, 3)), "Mensagem de voz 2026-11-04 09.05.03.wav");
});

test("the words as one line, or nothing", () => {
  assert.equal(cleanTranscript("  Oi,\n  tudo   bem? "), "Oi, tudo bem?");
  assert.equal(cleanTranscript("   "), null);
  assert.equal(cleanTranscript(null), null);
});

test("a WAV every device plays: 16-bit PCM, mono, 16 kHz", () => {
  const w = encodeWav(new Float32Array([0, 1, -1, 2]), 16000);
  const v = new DataView(w.buffer);
  const text = (at: number, n: number) => String.fromCharCode(...w.slice(at, at + n));
  assert.equal(w.length, 44 + 8);
  assert.equal(text(0, 4), "RIFF");
  assert.equal(text(8, 4), "WAVE");
  assert.equal(v.getUint32(4, true), 36 + 8);
  assert.equal(v.getUint16(20, true), 1);   // PCM
  assert.equal(v.getUint16(22, true), 1);   // mono
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 8);
  assert.deepEqual([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)], [0, 32767, -32768, 32767]);
});

test("the message carries payload.voice like the Mac's, so other apps play it", () => {
  const att = { file_id: "f1", name: "Mensagem de voz.wav", path: "anexos/x.wav", mime: "audio/wav", storage_path: "u/x.wav" };
  const p = voicePayload(att, { duration: 12.345, peaks: [10, 250, -4] }, "Oi, tudo bem?", "m9");
  assert.deepEqual(p, {
    attachments: [att], voice: { duration: 12.3, peaks: [10, 100, 0], transcribed: true },
    transcripts: { f1: "Oi, tudo bem?" }, reply_to: "m9",
  });
  // Read back the way every app reads it.
  assert.deepEqual(voiceNote({ kind: "text", payload: p }), { duration: 12.3, peaks: [10, 100, 0], transcribed: true });
  const unheard = voicePayload(att, { duration: 3, peaks: [] }, null);
  assert.equal((unheard.voice as { transcribed: boolean }).transcribed, false);
  assert.equal(unheard.transcripts, undefined);
  assert.equal(unheard.reply_to, undefined);
  assert.equal(voiceNoteJSON(2, Array(80).fill(50), true).peaks.length, 64);
  assert.match(UNHEARD_VOICE, /^\[Mensagem de voz:/);
});

test("the bar's actions: botd's names, what shows while it works, which ones change the passage", () => {
  assert.deepEqual(selectionWire({ kind: "improve" }), { action: "improve", instruction: "" });
  assert.deepEqual(selectionWire({ kind: "tone", tone: "casual" }), { action: "tone", instruction: "casual" });
  assert.deepEqual(selectionWire({ kind: "custom", text: "mais curto" }), { action: "custom", instruction: "mais curto" });
  assert.equal(selectionGerund({ kind: "improve" }), "Melhorando…");
  assert.equal(selectionGerund({ kind: "tone", tone: "formal" }), "Mudando o tom…");
  assert.equal(selectionGerund({ kind: "custom", text: "x" }), "Reescrevendo…");
  assert.equal(selectionRewrites({ kind: "explain" }), false);
  assert.equal(selectionRewrites({ kind: "ask" }), false);
  assert.equal(selectionRewrites({ kind: "fix" }), true);
  assert.deepEqual(SELECTION_TONES.map((t) => t.title), ["Mais formal", "Mais leve", "Mais direto"]);
});

test("the page's word about its selection, read forgivingly", () => {
  assert.equal(readSelection(false), null);
  assert.equal(readSelection({ text: "" }), null);
  assert.deepEqual(readSelection({ text: "três no prazo", paragraph: "Dos quatro, três no prazo.", spot: { x: 10, y: 20, w: 100, h: 18 } }),
    { text: "três no prazo", paragraph: "Dos quatro, três no prazo.", spot: { x: 10, y: 20, w: 100, h: 18, bottom: 38 } });
  assert.equal(readSpot({ x: "1", y: 2 }), null);
  assert.deepEqual(readSpot({ x: 1, y: 2, bottom: 40 }), { x: 1, y: 2, w: 0, h: 0, bottom: 40 });
});

test("the bar sits under the passage, centred, inside the page; above it when there's no room below", () => {
  const area = { w: 800, h: 600 }, bar = { w: 300, h: 36 };
  const below = barPlacement({ x: 300, y: 100, w: 200, h: 40, bottom: 140 }, bar, area);
  assert.deepEqual(below, { x: 250, y: 148, fits: true, shown: true });
  // Near the bottom (the ask field's band): above.
  const above = barPlacement({ x: 300, y: 450, w: 200, h: 20, bottom: 470 }, bar, area);
  assert.equal(above.fits, false);
  assert.equal(above.y, 450 - 8 - 36);
  // Kept off the edges.
  assert.equal(barPlacement({ x: 0, y: 100, w: 20, h: 20, bottom: 120 }, bar, area).x, 12);
  assert.equal(barPlacement({ x: 780, y: 100, w: 20, h: 20, bottom: 120 }, bar, area).x, 800 - 300 - 12);
  // Scrolled out of sight: hidden.
  assert.equal(barPlacement({ x: 0, y: -80, w: 20, h: 20, bottom: -60 }, bar, area).shown, false);
});
