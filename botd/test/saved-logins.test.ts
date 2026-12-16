// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Meus dados › Logins: "Salvar para a próxima" keeps a typed sign-in (in a Keychain in memory here, never
// the real one), the next request for that site is filled with no card, codes are never kept, and only the
// Bots allowed may use it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.BOTD_DATA_DIR = mkdtempSync(join(tmpdir(), "botd-saved-logins-"));
const { requestLogin, deliverLogin, fillLate, CODE_FIELDS } = await import("../src/site-login.ts");
const { memoryVault, encodeMeta, decodeMeta, mayUse, defaultVault } = await import("../src/saved-logins.ts");
const { Store } = await import("../src/store.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(name = "Orion") {
  const store = new Store(null);
  const bot = store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const newRun = (b = bot, c = conv) => store.insert("runs", { bot_id: b.id, conversation_id: c.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  return { store, bot, conv, newRun };
}

/** Answers the card that shows up next, as the app would. */
async function answer(store: InstanceType<typeof Store>, values: Record<string, string>) {
  await sleep(20);
  const card = store.all("messages").filter((m) => m.payload.login === "waiting").at(-1)!;
  assert.ok(card, "a card is waiting");
  deliverLogin(card.id, values);
  return card;
}

test("tests never touch the real Keychain", () => {
  assert.equal(defaultVault(), null);
});

test("saved only with Salvar para a próxima on; the fill never gets the flag", async () => {
  const { store, bot, newRun } = setup();
  const vault = memoryVault();
  let filled: Record<string, string> | null = null;
  const fill = async (_s: number, _h: string, v: Record<string, string>) => { filled = v; return true as const; };

  const off = requestLogin(store, newRun() as never, bot as never, "KaBuM!", "https://www.kabum.com.br/login", undefined, 5000, fill, { vault });
  await answer(store, { id: "eu@x.com", password: "s3gredo" });
  await off;
  assert.equal(vault.items.size, 0, "save off: nothing kept");

  const on = requestLogin(store, newRun() as never, bot as never, "KaBuM!", "https://www.kabum.com.br/login", undefined, 5000, fill, { vault });
  await answer(store, { id: "eu@x.com", password: "s3gredo", save: "1" });
  const told = await on;
  assert.deepEqual(filled, { id: "eu@x.com", password: "s3gredo" });
  const kept = vault.items.get("kabum.com.br")!;
  assert.equal(kept.password, "s3gredo");
  assert.equal(kept.meta.user, "eu@x.com");
  assert.equal(kept.meta.bot_id, bot.id);
  assert.equal(kept.meta.allowed, "all");
  assert.doesNotMatch(told, /s3gredo/);
  assert.doesNotMatch(JSON.stringify(store.all("messages")), /s3gredo/, "never in the chat");
});

test("a page that couldn't be filled isn't saved", async () => {
  const { store, bot, newRun } = setup();
  const vault = memoryVault();
  const stop = new AbortController();
  const pending = requestLogin(store, newRun() as never, bot as never, "Site", "https://site.com", stop.signal, 5000, async () => "no fields", { vault });
  await answer(store, { id: "eu@x.com", password: "s3gredo", save: "1" });
  await sleep(50);
  stop.abort();   // the takeover it turned into: the turn stopped
  await pending.catch(() => {});
  assert.equal(vault.items.size, 0);
});

test("codes and QR sign-ins are never saved", async () => {
  const { store, bot, conv, newRun } = setup();
  const vault = memoryVault();
  const code = requestLogin(store, newRun() as never, bot as never, "X", "https://x.com", undefined, 5000, async () => true, { code: true, vault });
  await answer(store, { code: "482913", save: "1", id: "eu", password: "p" });
  await code;
  assert.equal(vault.items.size, 0);
  // A late code too.
  const card = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "status", body: "Código do X",
    payload: { login: "dismissed", site: "X", host: "x.com", screen: 2, fields: CODE_FIELDS }, status: "done", client_id: null } as never);
  await fillLate(store, card.id, { code: "1", save: "1" }, () => {}, async () => true, Date.now(), vault);
  assert.equal(vault.items.size, 0);
});

test("the second time: filled with no card, a quiet line in the chat, last use updated", async () => {
  const { store, bot, conv, newRun } = setup();
  const other = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "y", model: null, pinned: false, hidden: false } as never);
  const vault = memoryVault();
  const first = requestLogin(store, newRun() as never, bot as never, "KaBuM!", "https://www.kabum.com.br/login", undefined, 5000, async () => true, { vault });
  await answer(store, { id: "eu@x.com", password: "s3gredo", save: "1" });
  await first;
  const cards = store.all("messages").filter((m) => m.payload.login !== undefined).length;

  let filled: Record<string, string> | null = null, where = "";
  const conv2 = store.insert("conversations", { kind: "direct", title: null, bot_ids: [other.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const told = await requestLogin(store, newRun(other, conv2) as never, other as never, "KaBuM", "https://kabum.com.br", undefined, 5000,
    async (_s, h, v) => { filled = v; where = h; return true; }, { vault });
  assert.deepEqual(filled, { id: "eu@x.com", password: "s3gredo" });
  assert.equal(where, "kabum.com.br");
  assert.equal(store.all("messages").filter((m) => m.payload.login !== undefined).length, cards, "no new card");
  assert.match(told, /saved .*sign-in.*you never see it/s);
  assert.doesNotMatch(told, /s3gredo|eu@x\.com/);
  const line = store.all("messages").at(-1)!;
  assert.equal(line.conversation_id, conv2.id);
  assert.equal(line.body, "Usei seu login do KaBuM!");
  assert.deepEqual((line.payload as { used_login: { site: string } }).used_login.site, "KaBuM!");
  assert.equal(line.kind, "status");
  assert.doesNotMatch(JSON.stringify(store.all("messages")), /s3gredo/);
  const kept = vault.items.get("kabum.com.br")!.meta;
  assert.equal(kept.used_by, "Lia");
  assert.equal(kept.used_by_id, other.id);
  assert.equal(kept.bot_name, "Orion", "who saved it stays");
  void conv;
});

test("asked again soon after an automatic fill (the saved one didn't work): the card shows", async () => {
  const { store, bot, newRun } = setup();
  const vault = memoryVault();
  await vault.save({ site: "Site", host: "site.com", user: "eu", bot_id: null, bot_name: null, saved_at: "", used_at: null, used_by: null, used_by_id: null, allowed: "all" }, "velha");
  const run = newRun();
  assert.match(await requestLogin(store, run as never, bot as never, "Site", "https://site.com", undefined, 5000, async () => true, { vault }), /saved/);
  const again = requestLogin(store, run as never, bot as never, "Site", "https://site.com", undefined, 5000, async () => true, { vault });
  await answer(store, { id: "eu", password: "nova", save: "1" });
  await again;
  assert.equal(vault.items.get("site.com")!.password, "nova", "the new password replaces the old");
});

test("only the Bots allowed use a saved login; saving it again from an allowed Bot keeps the list", async () => {
  const { store, bot, newRun } = setup();
  const other = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "y", model: null, pinned: false, hidden: false } as never);
  const vault = memoryVault();
  await vault.save({ site: "Banco", host: "banco.com", user: "eu", bot_id: bot.id, bot_name: "Orion", saved_at: "", used_at: null, used_by: null, used_by_id: null, allowed: [bot.id] }, "pw");
  let fills = 0;
  const fill = async () => { fills++; return true as const; };
  // Lia isn't on the list: the card, as before.
  const lia = requestLogin(store, newRun(other) as never, other as never, "Banco", "https://banco.com", undefined, 5000, fill, { vault });
  await answer(store, { id: "eu", password: "pw" });
  await lia;
  assert.equal(fills, 1, "filled from the card, not by itself");
  // Orion is: no card.
  const before = store.all("messages").length;
  assert.match(await requestLogin(store, newRun() as never, bot as never, "Banco", "https://banco.com", undefined, 5000, fill, { vault }), /saved/);
  assert.equal(store.all("messages").length, before + 1, "only the quiet line");
  assert.deepEqual(vault.items.get("banco.com")!.meta.allowed, [bot.id]);
  assert.equal(mayUse(vault.items.get("banco.com")!.meta, other.id), false);
});

test("deleted in Meus dados: the next request shows the card again", async () => {
  const { store, bot, newRun } = setup();
  const vault = memoryVault();
  await vault.save({ site: "Site", host: "site.com", user: "eu", bot_id: null, bot_name: null, saved_at: "", used_at: null, used_by: null, used_by_id: null, allowed: "all" }, "pw");
  assert.equal(await vault.remove("www.site.com"), true);
  let fills = 0;
  const pending = requestLogin(store, newRun() as never, bot as never, "Site", "https://site.com", undefined, 5000, async () => { fills++; return true; }, { vault });
  await answer(store, { id: "eu", password: "pw" });   // a card was waiting
  await pending;
  assert.equal(fills, 1);
});

test("the Keychain comment round-trips accents, quotes and the allowed list", () => {
  const meta = { site: "Ação \"Já\"", host: "acao.com.br", user: "joão@x.com", bot_id: "b", bot_name: "Lia", saved_at: "t", used_at: null, used_by: null, used_by_id: null, allowed: ["a", "b"] as string[] };
  assert.deepEqual(decodeMeta(encodeMeta(meta)), meta);
  assert.equal(decodeMeta("not base64 json"), null);
});

test("Logins on the iPhone: listed through the Mac without passwords; who may use, a new password and Apagar", async () => {
  const { startSecretRelay } = await import("../src/secret-relay.ts");
  const { memoryVault } = await import("../src/saved-logins.ts");
  const vault = memoryVault();
  await vault.save({ site: "KaBuM!", host: "kabum.com.br", user: "eu@x.com", bot_id: "b1", bot_name: "Pixel", saved_at: "2026-10-25T10:00:00Z", used_at: null, used_by: null, used_by_id: null, allowed: "all" }, "s3nha-velha");
  const sent: [string, any][] = [];
  let fn: (e: string, p: Record<string, unknown>) => void = () => {};
  startSecretRelay((f) => { fn = f; return { send: async (e: string, p: any) => { sent.push([e, p]); } } as any }, (v) => v,
    undefined, undefined, undefined, undefined, undefined, undefined, () => null, () => vault);
  const tick = () => new Promise((r) => setTimeout(r, 20));
  fn("logins_list", { nonce: "1" }); await tick();
  assert.equal(sent.at(-1)![1].logins[0].host, "kabum.com.br");
  assert.ok(!JSON.stringify(sent).includes("s3nha"), "never a password");
  fn("logins_allow", { nonce: "2", host: "kabum.com.br", allowed: ["b2"] }); await tick();
  assert.deepEqual(vault.items.get("kabum.com.br")?.meta.allowed, ["b2"]);
  assert.equal(vault.items.get("kabum.com.br")?.password, "s3nha-velha", "the password stays");
  fn("logins_password", { nonce: "3", host: "kabum.com.br", value: "nova" }); await tick();
  assert.equal(vault.items.get("kabum.com.br")?.password, "nova");
  fn("logins_delete", { nonce: "4", host: "kabum.com.br" }); await tick();
  assert.deepEqual(sent.at(-1), ["saved", { nonce: "4", logins: [] }]);
  fn("logins_delete", { nonce: "5", host: "nada.com" }); await tick();
  assert.equal(sent.at(-1)![0], "failed");
});
