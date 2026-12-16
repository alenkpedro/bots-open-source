// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Several unread messages said in one line for the list (digest.ts), by a stand-in for the small model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { digestUnread, unreadFromBots } from "../src/digest.ts";

function setup(n: number) {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lena", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: new Date(Date.now() - 60_000).toISOString(), draft: "" } as never) as any;
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Vou ver", payload: { ack: true }, status: "done", client_id: null } as never);
  for (let i = 0; i < n; i++) store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: `Mensagem ${i + 1}`, payload: {}, status: "done", client_id: null } as never);
  return { store, conv };
}
const judge = (line: string) => async () => line;

test("two unread: nothing to sum up", async () => {
  const t = setup(2);
  assert.equal(await digestUnread(t.store, t.conv.id, judge("x")), null);
});

test("three or more unread: one line, on the newest, the little 'Vou ver' not counted", async () => {
  const t = setup(3);
  assert.equal(unreadFromBots(t.store, t.conv.id).length, 3);
  assert.equal(await digestUnread(t.store, t.conv.id, judge("\"Legendas prontas; cortes para revisar\"\nmais nada")), "Legendas prontas; cortes para revisar");
  const last = t.store.all("messages").at(-1)!;
  assert.deepEqual((last.payload as any).digest, { text: "Legendas prontas; cortes para revisar", count: 3 });
  assert.equal(await digestUnread(t.store, t.conv.id, judge("outra")), null, "the same three aren't summed up twice");
});

test("no small model on this computer: no summary", async () => {
  const t = setup(4);
  assert.equal(await digestUnread(t.store, t.conv.id, null), null);
});
