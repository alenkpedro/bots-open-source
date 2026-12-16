// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// O Bot principal oferece tarefas (Alex 27/10): once a day from 9h, only when turned on, never on top of an unanswered offer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot, type Message, type Run } from "../src/store.ts";
import { offerDue, offerTasks, isOfferRun, OFFER_PROMPT } from "../src/proactive.ts";

function setup(on = true) {
  const store = new Store(null);
  Object.assign(store.settings() as any, { timezone: "America/Sao_Paulo", auto_review_rules: { proactive: on } });
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const runs: Message[] = [];
  const enqueue = (botId: string, conversationId: string, trigger: Message) => {
    runs.push(trigger);
    return store.insert("runs", { bot_id: botId, conversation_id: conversationId, trigger_message_id: trigger.id, model: "auto", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  };
  const say = (author_kind: "user" | "bot", kind = "text") => store.insert("messages", { conversation_id: conv.id, author_kind, author_bot_id: author_kind === "bot" ? bot.id : null, kind, body: "x", payload: {}, status: "done", client_id: null } as never);
  return { store, bot, conv, runs, enqueue, say };
}
// 10h and 8h in São Paulo (UTC-3).
const at = (day: string, h: number) => new Date(`${day}T${String(h + 3).padStart(2, "0")}:00:00Z`);

test("off by default, and not before 9h", () => {
  assert.equal(offerDue(setup(false).store, at("2026-10-27", 10)), null);
  assert.equal(offerDue(setup().store, at("2026-10-27", 8)), null);
  assert.ok(offerDue(setup().store, at("2026-10-27", 10)));
});

test("once a day, in the main Bot's chat, hidden, and quiet", () => {
  const { store, conv, runs, enqueue } = setup();
  const run = offerTasks(store, enqueue, at("2026-10-27", 9))!;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].conversation_id, conv.id);
  assert.equal(runs[0].body, OFFER_PROMPT);
  assert.deepEqual(runs[0].payload, { hidden: true, proactive: { day: "2026-10-27" } });
  assert.ok(isOfferRun(store, run));
  assert.equal(offerTasks(store, enqueue, at("2026-10-27", 15)), null, "not twice the same day");
});

test("an offer left unanswered isn't followed by another until you speak", () => {
  const { store, runs, enqueue, say } = setup();
  offerTasks(store, enqueue, at("2026-10-27", 9));
  say("bot", "question");
  assert.equal(offerTasks(store, enqueue, at("2026-10-28", 9)), null);
  say("user");
  assert.ok(offerTasks(store, enqueue, at("2026-10-28", 9)));
  assert.equal(runs.length, 2);
});

test("a day with nothing to offer (it stayed quiet) doesn't stop the next", () => {
  const { store, enqueue } = setup();
  offerTasks(store, enqueue, at("2026-10-27", 9));
  assert.ok(offerTasks(store, enqueue, at("2026-10-28", 9)));
});

test("paused Bots don't offer", () => {
  const { store, enqueue } = setup();
  (store.settings() as any).bots_paused = true;
  assert.equal(offerTasks(store, enqueue, at("2026-10-27", 10)), null);
});
