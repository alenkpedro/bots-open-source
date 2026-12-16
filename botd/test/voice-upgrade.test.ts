// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The local voice server travels with botd: botd knows which copy is newer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serverVersion, BUNDLED_SERVER } from "../src/voice-upgrade.ts";

test("the voice server's version: the first one had none", () => {
  assert.equal(serverVersion("import os\nSAMPLE_RATE = 24000\n"), 1);
  assert.equal(serverVersion("SAMPLE_RATE = 24000\nVERSION = 2\n"), 2);
  assert.ok(serverVersion(readFileSync(BUNDLED_SERVER, "utf8")) >= 2, "the copy botd carries is the new one");
});

test("the old voices' models (Qwen3-TTS, Kokoro, Voxtral) are removed; the rest of the cache stays", async () => {
  const { mkdtempSync, mkdirSync, readdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { dropOldVoices } = await import("../src/voice-upgrade.ts");
  const hub = mkdtempSync(join(tmpdir(), "hub-"));
  for (const n of ["models--mlx-community--Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit", "models--hexgrad--Kokoro-82M", "models--mlx-community--Voxtral-4B-TTS-2603-mlx-4bit",
                   "models--gradium--phonon-40m-pt", "models--mlx-community--parakeet-tdt-0.6b-v3", "models--someone--Qwen3-8B"]) mkdirSync(join(hub, n, "blobs"), { recursive: true });
  assert.equal(dropOldVoices(hub).length, 3);
  assert.deepEqual(readdirSync(hub).sort(), ["models--gradium--phonon-40m-pt", "models--mlx-community--parakeet-tdt-0.6b-v3", "models--someone--Qwen3-8B"]);
  assert.deepEqual(dropOldVoices(join(hub, "nao-existe")), []);
});
