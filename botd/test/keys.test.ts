// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Keys a Bot needs (Grok idea 3, Alex 22/10): asked on a safe card, kept in a token file (a temp one
// here), filled into commands as {{NAME}} and taken out of what they print. No network, no real file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot } from "../src/store.ts";
import { withKeys, redact, requestKey, answerKey, savedKeys, keysRule } from "../src/keys.ts";

function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  const path = join(mkdtempSync(join(tmpdir(), "keys-")), "connector-secrets.json");
  return { store, bot, run, path };
}

test("{{NAME}} is filled in only when it runs, and missing ones are named", () => {
  const r = withKeys("curl -H 'xi-api-key: {{ELEVEN_KEY}}' {{OTHER}}", { ELEVEN_KEY: "sk_abcdef123" });
  assert.equal(r.command, "curl -H 'xi-api-key: sk_abcdef123' {{OTHER}}");
  assert.deepEqual(r.used, ["ELEVEN_KEY"]);
  assert.deepEqual(r.missing, ["OTHER"]);
});

test("what a command prints never shows a saved key", () => {
  assert.equal(redact("token=sk_abcdef123 ok", { ELEVEN_KEY: "sk_abcdef123", TINY: "abc" }), "token=«ELEVEN_KEY» ok");
});

test("the card asks; Guardar keeps it in the file, shows only the last 4 and wakes the Bot", () => {
  const t = setup();
  assert.match(requestKey(t.store, t.run, t.bot, { name: "eleven_key", hint: "elevenlabs.io › API keys" }, {}), /safe card/);
  const card = t.store.all("messages").find((m) => (m.payload as any)?.key_request)!;
  assert.equal((card.payload as any).key_request.name, "ELEVEN_KEY");
  const woke: string[] = [];
  assert.equal(answerKey(t.store, card.id, " sk_abcdef123 ", (_b, _c, cue) => woke.push(cue.body), t.path), null);
  assert.deepEqual(savedKeys(() => JSON.parse(readFileSync(t.path, "utf8"))), { ELEVEN_KEY: "sk_abcdef123" });
  const after = (t.store.get("messages", card.id)!.payload as any).key_request;
  assert.equal(after.status, "saved"); assert.equal(after.last4, "f123");
  assert.ok(!JSON.stringify(t.store.all("messages")).includes("sk_abcdef123"), "the value never goes in a message");
  assert.match(woke[0], /\{\{ELEVEN_KEY\}\}/);
  // A second answer to the same card does nothing.
  assert.equal(answerKey(t.store, card.id, "outra", undefined, t.path), null);
});

test("Agora não: nothing saved, the Bot goes on without it", () => {
  const t = setup();
  requestKey(t.store, t.run, t.bot, { name: "NOTION_TOKEN" }, {});
  const card = t.store.all("messages").find((m) => (m.payload as any)?.key_request)!;
  const woke: string[] = [];
  answerKey(t.store, card.id, null, (_b, _c, cue) => woke.push(cue.body), t.path);
  assert.equal((t.store.get("messages", card.id)!.payload as any).key_request.status, "dismissed");
  assert.match(woke[0], /não passar/);
});

test("bad names and saved keys: no card", () => {
  const t = setup();
  assert.match(requestKey(t.store, t.run, t.bot, { name: "minha chave" }, {}), /capitals/);
  assert.match(requestKey(t.store, t.run, t.bot, { name: "ELEVEN_KEY" }, { ELEVEN_KEY: "x" }), /already saved/);
  assert.equal(t.store.all("messages").length, 0);
  assert.match(keysRule({ ELEVEN_KEY: "x" }), /Saved keys: ELEVEN_KEY/);
  assert.ok(!keysRule({ ELEVEN_KEY: "secretvalue" }).includes("secretvalue"));
});

test("Ajustes › Chaves: list, change and delete over the private channel, never a whole value", async () => {
  const { startSecretRelay } = await import("../src/secret-relay.ts");
  const t = setup();
  const sent: [string, any][] = [];
  let fn: (e: string, p: Record<string, unknown>) => void = () => {};
  startSecretRelay((f) => { fn = f; return { send: async (e: string, p: any) => { sent.push([e, p]); } } as any }, (v) => v, t.path);
  fn("key_put", { nonce: "1", name: "notion_token", value: "ntn_secret123" });
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "1", keys: [{ name: "NOTION_TOKEN", last4: "t123" }] }]);
  fn("keys_list", { nonce: "2" });
  assert.ok(!JSON.stringify(sent.at(-1)).includes("ntn_secret123"));
  fn("key_put", { nonce: "3", name: "bad name", value: "xxxxxx" });
  assert.equal(sent.at(-1)![0], "failed");
  fn("key_delete", { nonce: "4", name: "NOTION_TOKEN" });
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "4", keys: [] }]);
});
