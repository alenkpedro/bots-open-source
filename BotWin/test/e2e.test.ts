// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Windows app reads and writes what the Mac, the iPhone and botd do: same vectors as
// BotMac/Tests/BotMacTests.swift and botd/test/e2e.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { importKey, open, seal, recoveryCode, keyFromRecoveryCode, sealBytes, openBytes, sealJSON, openJSON, keyMatches, CHECK_TEXT, unb64 } from "../src/renderer/lib/e2e.ts";

const RAW = unb64("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=");

test("opens what CryptoKit sealed", async () => {
  const k = await importKey(RAW);
  assert.equal(await open(k, "e1:2k2nkNxRrwnVnHPlduGa6TgoXtdNNKGFSCTerUP8M09u3rm3RMeomrCqEo4="), "Olá, Bots! 🔒");
});

test("recovery code matches the Mac's and rejects a wrong checksum", async () => {
  const code = await recoveryCode(RAW);
  assert.equal(code, "000G-40R4-0M30-E209-185G-R38E-1W81-24GK-2GAH-C5RR-34D1-P70X-3RFP-63ED");
  assert.deepEqual(await keyFromRecoveryCode(code.toLowerCase().replace(/-/g, " ")), RAW);
  assert.equal(await keyFromRecoveryCode("1" + code.slice(1)), null);
});

test("round trips: text, JSON (attachments and thread stay readable), bytes", async () => {
  const k = await importKey(RAW);
  const s = await seal(k, "oi");
  assert.ok(s.startsWith("e1:"));
  assert.equal(await open(k, s), "oi");
  assert.equal(await open(null, s), null);
  const j: any = await sealJSON(k, { attachments: [{ file_id: "f1", name: "x" }], thread_parent_id: "t", a: 1 });
  assert.deepEqual(j.attachments, [{ file_id: "f1" }]);
  assert.equal(j.thread_parent_id, "t");
  assert.deepEqual(await openJSON(k, j), { attachments: [{ file_id: "f1", name: "x" }], thread_parent_id: "t", a: 1 });
  const big = new Uint8Array(300_000).map((_, i) => i % 251);
  assert.deepEqual(await openBytes(k, await sealBytes(k, big)), big);
  assert.ok(await keyMatches(k, await seal(k, CHECK_TEXT)));
});
