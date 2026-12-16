// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { fishRequest, FISH_VOICES, FISH_MODEL, MAX_TEXT } from "../../supabase/functions/fish-tts/check.ts";
import { FISH_VOICES as APP_VOICES } from "../src/voice.ts";

test("fish-tts: only the Bots' voices, the free model, and a sentence at a time", () => {
  const ok = fishRequest({ text: " Achei a chave. ", voice: "fs_isabela" });
  assert.equal(ok.status, 200);
  if (ok.status !== 200) return;
  assert.equal(ok.fish.model, FISH_MODEL);
  assert.equal(FISH_MODEL, "s2.1-pro-free");
  assert.deepEqual(ok.fish.body, { text: "Achei a chave.", reference_id: FISH_VOICES.fs_isabela, format: "pcm", latency: "low", normalize: true, language: "pt-BR", sample_rate: 24000 });
  assert.equal(ok.contentType, "audio/pcm");

  const memo = fishRequest({ text: "Oi.", voice: "fs_mateus", format: "mp3", speed: 3 });
  assert.equal(memo.status === 200 && memo.contentType, "audio/mpeg");
  assert.deepEqual(memo.status === 200 && memo.fish.body.prosody, { speed: 1.5 }, "speed kept in range");

  for (const bad of [{ voice: "fs_isabela" }, { text: "oi", voice: "ph_davi" }, { text: "oi", voice: "5661bf8cb97740fcb10d2f756abf7779" }, { text: "x".repeat(MAX_TEXT + 1), voice: "fs_lucas" }, null, "oi"]) {
    assert.equal(fishRequest(bad).status, 400, JSON.stringify(bad)?.slice(0, 60));
  }
});

test("fish-tts knows every cloud voice the app and botd offer", () => {
  assert.deepEqual(Object.keys(FISH_VOICES).sort(), [...APP_VOICES].sort());
});
