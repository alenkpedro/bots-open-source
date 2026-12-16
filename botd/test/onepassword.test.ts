// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Signing in with 1Password (Alex, 22/10): "Usar o 1Password" on the card has botd take the site's login from
// op on this Mac (a fake one here) straight into the page fill; the app, the chat and the Bot never see it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.BOTD_DATA_DIR = mkdtempSync(join(tmpdir(), "botd-1p-"));
process.env.BOTD_OP_BIN = join(import.meta.dirname, "fixtures", "fake-op.mjs");
const { requestLogin, deliverLogin } = await import("../src/site-login.ts");
const { onePasswordLogin, setOnePassword, onePasswordFor, onePasswordStatus } = await import("../src/onepassword.ts");
const { Store } = await import("../src/store.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the site's login, its subdomains too; a site it doesn't have says so", async () => {
  assert.deepEqual(await onePasswordLogin("discord.com"), { id: "pedro@exemplo.com", password: "s3nh@-do-discord" });
  assert.deepEqual(await onePasswordLogin("google.com"), { id: "demo@example.invalid", password: "outra" });
  assert.match(String(await onePasswordLogin("reddit.com")), /não tem um login para reddit\.com/);
  assert.equal(await onePasswordStatus(), "ready");
});

test("off by default, then only for the Bots picked", () => {
  assert.equal(onePasswordFor("b1"), false);
  setOnePassword({ enabled: true, bots: ["b2"] });
  assert.equal(onePasswordFor("b1"), false);
  assert.equal(onePasswordFor("b2"), true);
  setOnePassword({ bots: [] });
  assert.equal(onePasswordFor("b1"), true);
});

test("the card offers it, and the login goes from 1Password to the page, nowhere else", async () => {
  setOnePassword({ enabled: true, bots: [] });
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  let filled: Record<string, string> | null = null;
  const pending = requestLogin(store, run as never, bot as never, "Discord", "https://discord.com/login", undefined, 5000, async (_s, _h, v) => { filled = v; return true; });
  await sleep(50);
  const card = store.all("messages").at(-1)!;
  assert.equal(card.payload.onepassword, true, "the card offers 1Password");
  assert.ok(deliverLogin(card.id, { onepassword: "1" }));
  const said = await pending;
  assert.deepEqual(filled, { id: "pedro@exemplo.com", password: "s3nh@-do-discord" });
  assert.equal(store.get("messages", card.id)!.payload.login, "sent");
  assert.ok(!said.includes("s3nh@") && !JSON.stringify(store.all("messages")).includes("s3nh@"), "never in the chat or the Bot's words");
});
