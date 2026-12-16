// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The four screens Iago drew and Alex approved (25/10): the logic behind them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Run } from "../src/store.ts";
import { markRefused, stillRefused, STOP_AFTER_NO } from "../src/approval-bridge.ts";

test("Recusou, o Bot para: after a no, nothing that acts goes through until the person writes again", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Helena", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never) as Run;
  assert.equal(stillRefused(store, run), false);
  markRefused(run.id, Date.now() - 10);
  assert.equal(stillRefused(store, run), true);
  assert.match(STOP_AFTER_NO, /don't try it another way/);
  await new Promise((r) => setTimeout(r, 5));
  store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "eu mesmo respondo", payload: {}, status: "done", client_id: null } as never);
  assert.equal(stillRefused(store, run), false, "a reason (or any new message) lifts it");
});

import { requestLogin, deliverLogin, siteApp, appCovers } from "../src/site-login.ts";
test("Entrar no site ou conectar o app: a site with an app offers it on top; connecting it goes on without the browser", async () => {
  assert.deepEqual(siteApp("accounts.google.com"), { id: "google", name: "Google" });
  assert.equal(siteApp("www.notion.so")?.id, "notion");
  assert.equal(siteApp("kabum.com.br"), null);
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Helena", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never) as Run;
  const pending = requestLogin(store, run, bot, "Notion", "https://www.notion.so/login", undefined, 8000, async () => true);
  await new Promise((r) => setTimeout(r, 20));
  const card = store.all("messages").find((m) => m.payload?.login)!;
  assert.deepEqual(card.payload.connector, { id: "notion", name: "Notion" });
  deliverLogin(card.id, { connect: "1" });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(store.get("messages", card.id)!.payload.login, "connecting");
  store.insert("connectors", { kind: "mcp", provider: "notion", catalog_id: "notion", display_name: "Notion", url: null, status: "connected", approval: "ask", config: {} } as never);
  const said = await pending;
  assert.match(said, /connected Notion.*Use its tools/);
  assert.equal(store.get("messages", card.id)!.payload.login, "connected");
  // Already connected: no card, the tools.
  assert.match(await requestLogin(store, run, bot, "Notion", "https://notion.so", undefined, 1000, async () => true), /already connected/);
});

test("Google connected: its own services keep the refusal; a sign-in for another Google product (Flow) gets the card", () => {
  assert.equal(appCovers("google", "mail.google.com"), true);
  assert.equal(appCovers("google", "accounts.google.com", "https://accounts.google.com/signin?continue=https://drive.google.com/"), true);
  assert.equal(appCovers("google", "accounts.google.com", "https://accounts.google.com/signin?continue=https%3A%2F%2Flabs.google%2Ffx%2Ftools%2Fflow"), false, "Flow");
  assert.equal(appCovers("google", "accounts.google.com"), false, "a sign-in that says nothing: the card");
  assert.equal(appCovers("google", "studio.youtube.com"), false);
  assert.equal(appCovers("notion", "notion.so"), true, "other apps as before");
});
