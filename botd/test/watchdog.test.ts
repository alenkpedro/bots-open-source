// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { Store, type Bot } from "../src/store.ts";
import { Agent, STUCK_MS } from "../src/agent.ts";

// A model that never answers until it's aborted.
const hanging = () => new MockLanguageModelV4({
  doStream: async (opts: any) => new Promise((_, reject) => opts.abortSignal?.addEventListener("abort", () => reject(new Error("aborted")))),
});

function setup() {
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "wd-")), modelOverride: hanging(), ackDelayMs: 60_000 });
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const msg = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "pesquisa algo", payload: {}, status: "done", client_id: null } as never) as any;
  return { store, agent, bot, conv, msg };
}
const tick = () => new Promise((r) => setTimeout(r, 30));

test("a run with no sign of life is stopped and says so", async () => {
  const t = setup();
  const run = t.agent.enqueue(t.bot.id, t.conv.id, t.msg);
  await tick();
  assert.equal(t.store.get("runs", run.id)!.status, "running");
  t.agent.checkStuck(Date.now() + STUCK_MS - 60_000);
  await tick();
  assert.equal(t.store.get("runs", run.id)!.status, "running", "not yet");
  t.agent.checkStuck(Date.now() + STUCK_MS + 1000);
  await t.agent.idle();
  assert.equal(t.store.get("runs", run.id)!.status, "cancelled");
  assert.match(t.store.all("messages").at(-1)!.body, /Parei: fiquei \d+ minutos sem avançar/);
});

test("Parar in the app (run marked cancelled) stops the running run", async () => {
  const t = setup();
  const run = t.agent.enqueue(t.bot.id, t.conv.id, t.msg);
  await tick();
  t.store.update("runs", run.id, { status: "cancelled" });
  await t.agent.idle();
  assert.equal(t.store.get("runs", run.id)!.status, "cancelled");
});

test("Pausar todos os Bots: nothing starts while paused", async () => {
  const t = setup();
  (t.store.settings() as any).bots_paused = true;
  const run = t.agent.enqueue(t.bot.id, t.conv.id, t.msg);
  await tick();
  assert.equal(t.store.get("runs", run.id)!.status, "queued");
  t.agent.cancel(run.id);
});

test("Pausar um Bot: its queue waits, and moves again when it's resumed", async () => {
  const t = setup();
  t.store.update("bots", t.bot.id, { paused: true } as never);
  const run = t.agent.enqueue(t.bot.id, t.conv.id, t.msg);
  await tick();
  assert.equal(t.store.get("runs", run.id)!.status, "queued");
  t.store.update("bots", t.bot.id, { paused: false } as never);
  await tick();
  assert.notEqual(t.store.get("runs", run.id)!.status, "queued");
  t.agent.cancel(run.id);
  await t.agent.idle();
});

test("a run no turn is behind ends, and its Digitando… goes (trabalhando · 2 h 51 min)", () => {
  const t = setup();
  const old = new Date(Date.now() - 3 * 3600_000).toISOString();
  const run = t.store.insert("runs", { bot_id: t.bot.id, conversation_id: t.conv.id, trigger_message_id: t.msg.id, model: "auto", status: "running", intro: false, error: null, started_at: old, finished_at: null } as never);
  const typing = t.store.insert("messages", { conversation_id: t.conv.id, author_kind: "bot", author_bot_id: t.bot.id, kind: "text", body: "Vou ver", payload: {}, status: "streaming", client_id: null } as never) as any;
  const empty = t.store.insert("messages", { conversation_id: t.conv.id, author_kind: "bot", author_bot_id: t.bot.id, kind: "text", body: "", payload: {}, status: "streaming", client_id: null } as never) as any;
  t.agent.checkStuck(Date.now() + 3 * 60_000);
  assert.equal(t.store.get("runs", run.id)!.status, "error");
  assert.equal(t.store.get("messages", typing.id)!.status, "done");
  assert.equal(t.store.get("messages", empty.id), undefined);
});

test("a run waiting on a card answered long ago ends, even claimed by another computer (Pessoa1's Chefe stuck behind it)", () => {
  const t = setup();
  (t.store as any).computerId = "este-mac";
  const started = new Date(Date.now() - 30 * 60_000).toISOString();
  const decided = new Date(Date.now() - 20 * 60_000).toISOString();
  const stuck = t.store.insert("runs", { bot_id: t.bot.id, conversation_id: t.conv.id, trigger_message_id: t.msg.id, model: "auto", status: "waiting_user", intro: false, error: null, started_at: started, finished_at: null, claimed_by: "outro-computador" } as never);
  t.store.insert("approvals", { message_id: t.msg.id, bot_id: t.bot.id, run_id: stuck.id, kind: "step", summary: "edit_bots", payload: {}, status: "approved", decided_at: decided } as never);
  // Still waiting on you: an open card, or one answered a minute ago, isn't touched.
  const open = t.store.insert("runs", { bot_id: t.bot.id, conversation_id: t.conv.id, trigger_message_id: t.msg.id, model: "auto", status: "waiting_user", intro: false, error: null, started_at: started, finished_at: null, claimed_by: "outro-computador" } as never);
  t.store.insert("approvals", { message_id: t.msg.id, bot_id: t.bot.id, run_id: open.id, kind: "step", summary: "x", payload: {}, status: "pending", decided_at: null } as never);
  const fresh = t.store.insert("runs", { bot_id: t.bot.id, conversation_id: t.conv.id, trigger_message_id: t.msg.id, model: "auto", status: "waiting_user", intro: false, error: null, started_at: started, finished_at: null, claimed_by: "outro-computador" } as never);
  t.store.insert("approvals", { message_id: t.msg.id, bot_id: t.bot.id, run_id: fresh.id, kind: "step", summary: "y", payload: {}, status: "approved", decided_at: new Date().toISOString() } as never);
  t.agent.checkStuck(Date.now());
  assert.equal(t.store.get("runs", stuck.id)!.status, "error");
  assert.equal(t.store.get("runs", open.id)!.status, "waiting_user");
  assert.equal(t.store.get("runs", fresh.id)!.status, "waiting_user");
});
