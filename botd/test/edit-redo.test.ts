// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Editar a última mensagem (Alex, 20/10): an edited message is answered again by its Bot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot, type Message } from "../src/store.ts";
import { Agent } from "../src/agent.ts";

test("editing a sent message runs its Bot again, once", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const agent = new Agent({ store, modelOverride: null } as never);
  const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: {}, status: "done", client_id: null } as never) as Message;
  const before = store.all("runs").filter((r) => r.trigger_message_id === m.id).length;
  store.update("messages", m.id, { body: "oi, tudo bem?", payload: { edited_at: "2026-10-20T01:00:00Z" } } as never);
  await new Promise((r) => setTimeout(r, 20));
  const after = store.all("runs").filter((r) => r.trigger_message_id === m.id).length;
  assert.equal(after, before + 1, "one new run for the edited message");
  assert.equal(store.get("messages", m.id)?.payload.redone_at, "2026-10-20T01:00:00Z");
  store.update("messages", m.id, { status: "done" } as never);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(store.all("runs").filter((r) => r.trigger_message_id === m.id).length, after, "not again for the same edit");
  void agent;
});
