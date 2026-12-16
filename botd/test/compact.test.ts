// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "/compactar": the chat becomes a summary and the next turn starts a fresh session from it (Alex, 14/11).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot, type Run } from "../src/store.ts";
import { compactChat, compactSource, lastCompact, COMPACT_COMMAND } from "../src/compact.ts";
import { recentChat, sessionWornOut } from "../src/cli-agent.ts";

function chat() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Luna", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const say = (who: "user" | "bot", body: string, payload: Record<string, unknown> = {}, kind = "text") => store.insert("messages", {
    conversation_id: conv.id, author_kind: who, author_bot_id: who === "bot" ? bot.id : null, kind, body, payload, status: "done", client_id: null } as never);
  return { store, bot, conv, say };
}

test("the command, and the summary made from what was said (the small model's answer kept on the line)", async () => {
  assert.ok(COMPACT_COMMAND.test("/compactar") && COMPACT_COMMAND.test(" /compact ") && !COMPACT_COMMAND.test("/compactar isso"));
  const { store, conv, say } = chat();
  say("user", "Faz a pauta do vídeo 04");
  say("bot", "Pronto: pauta em pauta-04.md");
  const asked: string[] = [];
  const summary = await compactChat(store, conv.id, async (prompt) => { asked.push(prompt); return "- Objetivo: vídeo 04\n- Feito: pauta-04.md"; });
  assert.match(asked[0], /pauta-04\.md/);
  assert.equal(summary, "- Objetivo: vídeo 04\n- Feito: pauta-04.md");
  assert.equal(await compactChat(store, conv.id, null), null, "no model: nothing");
});

test("after it, a fresh session reads the summary and only what came after", async () => {
  const { store, bot, conv, say } = chat();
  say("user", "mensagem antiga que já está no resumo");
  const ask = say("user", "/compactar") as any;
  await new Promise((r) => setTimeout(r, 5));
  say("bot", "Compactei a conversa", { compact: "- Objetivo: vídeo 04" }, "status");
  await new Promise((r) => setTimeout(r, 5));
  say("user", "agora faz a thumb");
  assert.equal(lastCompact(store, conv.id)?.text, "- Objetivo: vídeo 04");
  const run = { id: "r", conversation_id: conv.id, bot_id: bot.id, trigger_message_id: null } as unknown as Run;
  const told = recentChat(store, run);
  assert.match(told, /Objetivo: vídeo 04/);
  assert.match(told, /agora faz a thumb/);
  assert.ok(!told.includes("mensagem antiga"), "what the summary holds isn't repeated");
  assert.ok(!compactSource(store, conv.id).includes("mensagem antiga"), "the next summary starts from the last one");
  // The session from before the command isn't resumed.
  const past = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "done", engine: "cli:claude",
    engine_session: "s1", started_at: new Date(Date.parse(ask.created_at) - 60_000).toISOString(), finished_at: new Date(Date.parse(ask.created_at) - 30_000).toISOString() } as never) as any;
  const next = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", engine: "cli:claude" } as never) as any;
  assert.ok(past);
  assert.equal(sessionWornOut(store, next, "s1", Date.now(), new Map()), true);
});
