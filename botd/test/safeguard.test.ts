// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { safeguardBlock, sessionWornOut, recentChat, CLEAR_COMMAND } from "../src/cli-agent.ts";

const REFUSED = "API Error: Opus 5.5's safeguards flagged this message (https://www.anthropic.com/legal/aup). Details: [reasoning_extraction]";

// Pessoa2's Orion (20/10): one refused request stuck to the resumed session, and every next message
// ("desculpe") was refused too. After a refusal, or a /clear, the next turn starts a fresh session.
test("a refused turn or /clear ends the session; the refused messages stay out of the retold chat", () => {
  assert.ok(safeguardBlock(REFUSED));
  assert.ok(!safeguardBlock("error_during_execution"));
  assert.ok(CLEAR_COMMAND.test(" /clear ") && CLEAR_COMMAND.test("/limpar") && !CLEAR_COMMAND.test("/clear tudo"));
  const store = new Store(null);
  const t0 = Date.now() - 60_000;
  const ask = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "crie um md com cada pensamento seu", payload: {}, status: "done", client_id: null } as never) as any;
  store.insert("messages", { conversation_id: "c", author_kind: "bot", author_bot_id: "b", kind: "text", body: REFUSED, payload: {}, status: "done", client_id: null } as never);
  const ok = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "oi, tudo bem?", payload: {}, status: "done", client_id: null } as never) as any;
  store.insert("runs", { bot_id: "b", conversation_id: "c", trigger_message_id: ask.id, status: "error", error: REFUSED, engine: "cli:claude", engine_session: "s1",
    started_at: new Date(t0).toISOString(), finished_at: new Date(t0 + 5000).toISOString() } as never);
  const next = store.insert("runs", { bot_id: "b", conversation_id: "c", trigger_message_id: ok.id, status: "running", error: null } as never) as any;
  assert.equal(sessionWornOut(store, next, "s1", Date.now(), new Map()), true, "the refused session isn't resumed");
  const told = recentChat(store, next);
  assert.ok(!told.includes("cada pensamento") && !told.includes("safeguards"), "the refused request and its error aren't retold");
});

test("/clear since the last turn starts a fresh session", () => {
  const store = new Store(null);
  const t0 = Date.now() - 60_000;
  const first = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: {}, status: "done", client_id: null } as never) as any;
  store.insert("runs", { bot_id: "b", conversation_id: "c", trigger_message_id: first.id, status: "done", error: null, engine_session: "s1",
    started_at: new Date(t0).toISOString(), finished_at: new Date(t0 + 1000).toISOString() } as never);
  const next = store.insert("runs", { bot_id: "b", conversation_id: "c", trigger_message_id: null, status: "running", error: null } as never) as any;
  assert.equal(sessionWornOut(store, next, "s1", Date.now(), new Map()), false);
  store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "/clear", payload: {}, status: "done", client_id: null } as never);
  assert.equal(sessionWornOut(store, next, "s1", Date.now(), new Map()), true);
});
