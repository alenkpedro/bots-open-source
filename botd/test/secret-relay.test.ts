// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Apps connected on the iPhone: the token reaches the Mac's file, sealed or not, and the phone hears back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startSecretRelay } from "../src/secret-relay.ts";
import { newKey, seal, open } from "../src/e2e.ts";

test("a token from the phone lands in the token file, and the phone is told", () => {
  const path = join(mkdtempSync(join(tmpdir(), "relay-")), "connector-secrets.json");
  writeFileSync(path, JSON.stringify({ "11111111-1111-1111-1111-111111111111": "antigo" }));
  const key = newKey();
  const sent: Array<[string, Record<string, unknown>]> = [];
  let deliver: (e: string, p: Record<string, unknown>) => void = () => {};
  startSecretRelay((fn) => { deliver = fn; return { send: async (e, p) => { sent.push([e, p]); } }; }, (v) => open(key, v), path);

  const id = "22222222-2222-2222-2222-222222222222";
  deliver("put", { id, secret: seal(key, '{"access_token":"tok"}'), nonce: "n1" });
  const file = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(file[id], '{"access_token":"tok"}');
  assert.equal(file["11111111-1111-1111-1111-111111111111"], "antigo", "other tokens stay");
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600); // Windows has no POSIX modes
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "n1", id }]);

  deliver("put", { id, secret: seal(newKey(), "x"), nonce: "n2" });
  assert.equal(sent.at(-1)![0], "failed", "a token sealed with another key is refused");
  deliver("put", { id: "../etc", secret: "x", nonce: "n3" });
  assert.equal(sent.at(-1)![0], "failed");
});

test("a call asks for its direct line here: the key stays on the Mac, the phone hears where to connect", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "relay-")), "connector-secrets.json");
  const sent: Array<[string, Record<string, unknown>]> = [];
  const asked: string[] = [];
  let deliver: (e: string, p: Record<string, unknown>) => void = () => {};
  const calls = {
    open: async (id: string, key: string) => { asked.push(`${id} ${key}`); return key === "bad" ? null : { port: 4519, hosts: ["127.0.0.1", "192.168.0.9"] }; },
    close: (id: string) => { asked.push(`close ${id}`); },
  };
  startSecretRelay((fn) => { deliver = fn; return { send: async (e, p) => { sent.push([e, p]); } }; }, (v) => v, path, calls);
  deliver("call_line", { call_id: "c1", key: "k", nonce: "n1" });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "n1", port: 4519, hosts: ["127.0.0.1", "192.168.0.9"] }]);
  assert.ok(!JSON.stringify(sent).includes('"k"'), "the key never goes back");
  deliver("call_line", { call_id: "c2", key: "bad", nonce: "n2" });
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.at(-1)![0], "failed");
  deliver("call_unlink", { call_id: "c1", nonce: "n3" });
  assert.deepEqual(asked, ["c1 k", "c2 bad", "close c1"]);
  // A botd with no line for calls says so, and the call goes as before.
  startSecretRelay((fn) => { deliver = fn; return { send: async (e, p) => { sent.push([e, p]); } }; }, (v) => v, path);
  deliver("call_line", { call_id: "c3", key: "k", nonce: "n4" });
  assert.equal(sent.at(-1)![0], "failed");
});

test("Ouvir a voz: one sentence in that voice and speed comes back as MP3, a bad request or a silent voice says so", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "relay-")), "connector-secrets.json");
  const sent: Array<[string, Record<string, unknown>]> = [];
  const spoken: Array<[string, string, number | undefined]> = [];
  let deliver: (e: string, p: Record<string, unknown>) => void = () => {};
  const speak = async (text: string, voice: string, speed?: number) => {
    if (voice === "pf_mudo") throw new Error("voice server 500");
    spoken.push([text, voice, speed]); return new Uint8Array([1, 2, 3]);
  };
  startSecretRelay((fn) => { deliver = fn; return { send: async (e, p) => { sent.push([e, p]); } }; }, (v) => v, path, undefined, undefined, speak);
  deliver("voice_preview", { nonce: "v1", voice: "ph_otavio", speed: 1.2, text: "Oi, Alex, eu sou o Kirk." });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(spoken[0], ["Oi, Alex, eu sou o Kirk.", "ph_otavio", 1.2]);
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "v1", mp3: Buffer.from([1, 2, 3]).toString("base64") }]);
  deliver("voice_preview", { nonce: "v2", voice: "../x", text: "oi" });
  assert.equal(sent.at(-1)![0], "failed");
  deliver("voice_preview", { nonce: "v3", voice: "pf_mudo", text: "oi" });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(sent.at(-1)![0], "failed");
});
