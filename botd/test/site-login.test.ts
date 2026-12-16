// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Signing in to a site without the Bot seeing the password: a card waits, the values come over the
// private channel, go to the page fill, and only "sent" reaches the chat and the Bot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.BOTD_DATA_DIR = mkdtempSync(join(tmpdir(), "botd-login-"));
const { requestLogin, siteHost } = await import("../src/site-login.ts");
const { startSecretRelay } = await import("../src/secret-relay.ts");
const { Store } = await import("../src/store.ts");
const { newKey, seal, open } = await import("../src/e2e.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the site's host comes from its address, else from its name", () => {
  assert.equal(siteHost("Discord", "https://discord.com/login"), "discord.com");
  assert.equal(siteHost("Reddit"), "reddit.com");
  assert.equal(siteHost("www.frame.io/login"), "frame.io");
});

test("a sign-in card: the values reach the page fill, never the chat or the Bot", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  const key = newKey();
  const sent: Array<[string, Record<string, unknown>]> = [];
  let deliver: (e: string, p: Record<string, unknown>) => void = () => {};
  startSecretRelay((fn) => { deliver = fn; return { send: async (e, p) => { sent.push([e, p]); } }; }, (v) => open(key, v), join(process.env.BOTD_DATA_DIR!, "s.json"));

  let filled: Record<string, string> | null = null, where = "";
  const pending = requestLogin(store, run as never, bot as never, "Discord", "https://discord.com/login", undefined, 5000,
    async (_screen, host, values) => { filled = values; where = host; return true; });
  await sleep(50);
  const card = store.all("messages").at(-1)!;
  assert.equal(card.payload.login, "waiting");
  assert.equal(card.body, "Entrar no Discord");
  assert.equal(store.get("runs", run.id)!.status, "waiting_user");

  deliver("login", { message_id: card.id, values: seal(key, JSON.stringify({ id: "eu@x.com", password: "s3gredo" })), nonce: "n1" });
  const told = await pending;
  assert.deepEqual(filled, { id: "eu@x.com", password: "s3gredo" });
  assert.equal(where, "discord.com");
  assert.doesNotMatch(told, /s3gredo|eu@x\.com/, "the Bot never hears the values");
  assert.equal(store.get("messages", card.id)!.payload.login, "sent");
  assert.doesNotMatch(JSON.stringify(store.all("messages")), /s3gredo/, "nor does the chat");
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "n1", id: card.id }]);
  assert.equal(store.get("runs", run.id)!.status, "running");

  // Dismissed: it says so and doesn't fill.
  const again = requestLogin(store, run as never, bot as never, "Reddit", undefined, undefined, 5000, async () => { throw new Error("no fill"); });
  await sleep(50);
  deliver("login", { message_id: store.all("messages").at(-1)!.id, dismiss: true, nonce: "n2" });
  assert.match(await again, /dismissed/);
  assert.equal(store.all("messages").at(-1)!.payload.login, "dismissed");
});

test("the sign-in card comes filled with the account the Bot knows (never a password), and drops it once answered", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  const pending = requestLogin(store, run as never, bot as never, "Reddit", undefined, undefined, 80, async () => true, { account: " pedro@x.com " });
  await sleep(20);
  const card = store.all("messages").at(-1)!;
  assert.deepEqual(card.payload.prefill, { id: "pedro@x.com" });
  await pending;   // nobody answered in time
  assert.equal(store.get("messages", card.id)!.payload.prefill, undefined);
  const code = requestLogin(store, run as never, bot as never, "Reddit", undefined, undefined, 40, async () => true, { code: true, account: "pedro@x.com" });
  await sleep(10);
  assert.equal(store.all("messages").at(-1)!.payload.prefill, undefined, "a code card has nothing to fill");
  await code;
});

test("'Usar meu login do Chrome': nothing typed, the Bot opens the page again", async () => {
  const { deliverLogin } = await import("../src/site-login.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  let typed = false;
  const pending = requestLogin(store, run as never, bot as never, "Reddit", "https://www.reddit.com/login", undefined, 5000, async () => { typed = true; return true; });
  await sleep(20);
  const card = store.all("messages").at(-1)!;
  deliverLogin(card.id, { browser_login: "1" });
  assert.match(await pending, /from their own browser.*reddit\.com\/login/s);
  assert.equal(typed, false, "no form filled");
  assert.equal(store.get("messages", card.id)!.payload.via, "browser");
});

test("a code typed after the card stopped waiting still reaches the page, and the Bot is woken to carry on", async () => {
  const { fillLate, lateLogin, CODE_FIELDS } = await import("../src/site-login.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const card = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "status", body: "Código do X",
    payload: { login: "dismissed", site: "X", host: "x.com", screen: 2, fields: CODE_FIELDS }, status: "done", client_id: null } as never);
  const key = newKey();
  const sent: Array<[string, Record<string, unknown>]> = [];
  let deliver: (e: string, p: Record<string, unknown>) => void = () => {};
  startSecretRelay((fn) => { deliver = fn; return { send: async (e, p) => { sent.push([e, p]); } }; }, (v) => open(key, v), join(process.env.BOTD_DATA_DIR!, "s2.json"));
  let filled: Record<string, string> | null = null; const woke: string[] = [];
  lateLogin.handle = (id, values) => fillLate(store, id, values, (b, _c, text) => { woke.push(`${b}:${text}`); }, async (_s, _h, v) => { filled = v; return true; });
  deliver("login", { message_id: card.id, values: seal(key, JSON.stringify({ code: "482913" })), nonce: "late" });
  for (let i = 0; i < 100 && sent.at(-1)?.[1].nonce !== "late"; i++) await sleep(50);
  assert.deepEqual(filled, { code: "482913" });
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "late", id: card.id }]);
  assert.equal(store.get("messages", card.id)!.payload.login, "sent");
  assert.equal(woke.length, 1);
  assert.match(woke[0], new RegExp(`^${bot.id}:.*X code.*you never see it`));
  assert.doesNotMatch(woke[0], /482913/, "the Bot never hears the code");
  // Already used: no second fill, a plain answer.
  filled = null;
  deliver("login", { message_id: card.id, values: seal(key, JSON.stringify({ code: "111111" })), nonce: "again" });
  for (let i = 0; i < 100 && sent.at(-1)?.[1].nonce !== "again"; i++) await sleep(50);
  assert.equal(filled, null);
  assert.match(String(sent.at(-1)![1].why), /já foi encerrado/);
  lateLogin.handle = null;
});
