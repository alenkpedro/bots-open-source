// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// You in control: the browser relay holds the Bot's commands, and a Bot can ask you to take over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, connect } from "node:net";

const dir = mkdtempSync(join(tmpdir(), "botd-takeover-"));
process.env.BOTD_DATA_DIR = dir;
const { startCdpRelay, requestTakeover, TAKEOVER_FILE, inControl } = await import("../src/takeover.ts");
const { Store } = await import("../src/store.ts");

const take = () => writeFileSync(TAKEOVER_FILE, "1");
const handBack = () => rmSync(TAKEOVER_FILE, { force: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the browser relay holds traffic while you're in control and lets it through when you hand back", async () => {
  const echo = createServer((s) => s.pipe(s));
  await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
  const port = await startCdpRelay({ host: "127.0.0.1", port: (echo.address() as { port: number }).port });
  const client = connect(port, "127.0.0.1");
  let got = "";
  client.on("data", (d) => { got += d.toString(); });
  await new Promise((r) => client.once("connect", r));
  client.write("a"); await sleep(150);
  assert.equal(got, "a");

  take(); await sleep(450);
  client.write("b"); await sleep(400);
  assert.equal(got, "a", "held while the user has the screen");

  handBack(); await sleep(600);
  assert.equal(got, "ab", "delivered once handed back");
  client.destroy(); echo.close();
});

test("a Bot asks you to take over: a card waits, you take over and hand back, it continues", async () => {
  handBack();
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  const pending = requestTakeover(store, run as never, bot as never, "Entre na sua conta do banco e me devolva.", undefined, 5000, async () => null, { thumb: async () => null });
  await sleep(100);
  const card = store.all("messages").at(-1)!;
  assert.equal(card.payload.takeover, "waiting");
  assert.equal(store.get("runs", run.id)!.status, "waiting_user");
  take(); await sleep(700); assert.ok(inControl());
  handBack();
  assert.match(await pending, /handed the computer back/);
  assert.equal(store.get("messages", card.id)!.payload.takeover, "done");
  assert.equal(store.get("runs", run.id)!.status, "running");

  // Nobody takes over: it gives up and says so.
  const late = await requestTakeover(store, run as never, bot as never, "Resolva o CAPTCHA.", undefined, 300, async () => null, { thumb: async () => null });
  assert.match(late, /Nobody took over/);
  assert.equal(store.all("messages").at(-1)!.payload.takeover, "timeout");
});

test("asking to take over on a sign-in page shows the safe sign-in card instead", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Bia", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  const ac = new AbortController();
  const pending = requestTakeover(store, run as never, bot as never, "Entre no Discord de novo.", ac.signal, 5000,
    async () => ({ site: "Discord", host: "discord.com", url: "https://discord.com/login" }));
  await sleep(50);
  const card = store.all("messages").at(-1)!;
  assert.equal(card.payload.login, "waiting");
  assert.equal(card.payload.host, "discord.com");
  assert.equal(card.payload.takeover, undefined);
  ac.abort();
  assert.match(await pending, /safe sign-in card/);
});

const { deliverLogin, requestLogin } = await import("../src/site-login.ts");

function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Bia", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  return { store, bot, run };
}

test("the takeover card: a live picture, Pular goes on without it, Terminei finishes from any device, sign-ins get the note", async () => {
  handBack();
  const { store, bot, run } = setup();
  const skip = requestTakeover(store, run as never, bot as never, "Resolva o CAPTCHA.", undefined, 5000, async () => null, { thumb: async () => "data:image/jpeg;base64,AAAA" });
  await sleep(50);
  let card = store.all("messages").at(-1)!;
  assert.equal(card.payload.thumb, "data:image/jpeg;base64,AAAA");
  assert.equal(card.payload.auth, undefined);
  deliverLogin(card.id, { takeover: "skip" });
  assert.match(await skip, /skipped/);
  assert.equal(store.get("messages", card.id)!.payload.takeover, "skipped");

  const done = requestTakeover(store, run as never, bot as never, "Entre no Discord e me devolva.", undefined, 5000, async () => null, { thumb: async () => null });
  await sleep(50);
  card = store.all("messages").at(-1)!;
  assert.equal(card.payload.auth, true);
  deliverLogin(card.id, { takeover: "done" });
  assert.match(await done, /say so in one line/);   // in words, not a picture of the screen
  assert.equal(store.get("messages", card.id)!.payload.takeover, "done");
});

test("a code card, and 'na tela' turning a sign-in into a takeover", async () => {
  handBack();
  const { store, bot, run } = setup();
  let typed: Record<string, string> = {};
  const code = requestLogin(store, run as never, bot as never, "Discord", "https://discord.com/login", undefined, 5000, async (_s, _h, v) => { typed = v; return true; }, { code: true });
  await sleep(20);
  const card = store.all("messages").at(-1)!;
  assert.equal(card.body, "Código do Discord");
  assert.deepEqual((card.payload.fields as any[]).map((f) => f.key), ["code"]);
  deliverLogin(card.id, { code: "123456" });
  assert.match(await code, /code was typed/);
  assert.equal(typed.code, "123456");

  const ac = new AbortController();
  const login = requestLogin(store, run as never, bot as never, "Discord", undefined, ac.signal, 5000, async () => true);
  await sleep(20);
  deliverLogin(store.all("messages").at(-1)!.id, { on_screen: "1" });
  await sleep(50);
  const takeover = store.all("messages").at(-1)!;
  assert.equal(takeover.payload.takeover, "waiting");
  assert.equal(takeover.payload.auth, true);
  deliverLogin(takeover.id, { takeover: "done" });
  assert.match(await login, /handed the computer back/);
});

test("the relay ends a connection whose browser couldn't be woken, instead of piping it to nothing", async () => {
  handBack();
  const echo = createServer((s) => s.pipe(s));
  await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
  const port = await startCdpRelay({ host: "127.0.0.1", port: (echo.address() as { port: number }).port }, 0, 1, { wake: async () => false });
  const client = connect(port, "127.0.0.1");
  client.on("error", () => {});
  const closed = await new Promise<boolean>((r) => { client.once("close", () => r(true)); setTimeout(() => r(false), 2000); });
  assert.equal(closed, true);
  echo.close();
});
