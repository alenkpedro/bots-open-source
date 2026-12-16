// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, threadRoutes, type Bot, type Message } from "../src/store.ts";
import { withReply } from "../src/team.ts";

test("in a thread: the Bot reads the thread and its replies go into it", () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const msg = (row: Partial<Message>) => store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text",
    body: "", payload: {}, status: "done", client_id: null, ...row } as never) as Message;
  const parent = msg({ author_kind: "bot", author_bot_id: bot.id, body: "O mais barato é a KaBuM, R$ 1.996,99." });
  msg({ body: "e com frete?", thread_parent_id: parent.id });
  const ask = msg({ body: "e na Amazon?", thread_parent_id: parent.id });
  const text = withReply(store, ask);
  assert.match(text, /In a thread about Lupa's message: "O mais barato é a KaBuM/);
  assert.match(text, /\[Usuário\]: e com frete\?/);
  assert.match(text, /e na Amazon\?$/);

  threadRoutes.set(`${conv.id}:${bot.id}`, parent.id);
  const reply = msg({ author_kind: "bot", author_bot_id: bot.id, body: "Na Amazon é R$ 1.997." });
  assert.equal(reply.thread_parent_id, parent.id, "the Bot's answer goes into the thread");
  threadRoutes.clear();
  const later = msg({ author_kind: "bot", author_bot_id: bot.id, body: "outra coisa" });
  assert.equal(later.thread_parent_id, undefined, "after the run, back to the main chat");
});
