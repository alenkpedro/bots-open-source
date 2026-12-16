// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots that learn (Alex, 31/10): a lesson from each correction, read first on every turn, and the day's
// conversations for the morning review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { remember, memoryPrompt, dayDigest, elsewhereNote, MEMORY_RULES, REVIEW_INSTRUCTIONS } from "../src/memory.ts";

const setup = () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Pixel", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  return { store, bot };
};

test("a lesson is kept as a preference that starts Lição and comes first, apart", () => {
  const { store, bot } = setup();
  remember(store, bot, null, "preference", "Gosta de respostas curtas");
  const m = remember(store, bot, null, "lesson", "Antes de mandar um e-mail, mostrar o rascunho: Alex quer revisar");
  assert.equal(m.kind, "preference");
  assert.equal(m.text, "Lição: Antes de mandar um e-mail, mostrar o rascunho: Alex quer revisar");
  // Saved again with the prefix already there: not doubled.
  assert.equal(remember(store, bot, null, "lesson", m.text).id, m.id);
  const prompt = memoryPrompt(store, bot.id);
  assert.ok(prompt.startsWith("Lessons from the user's corrections"));
  assert.match(prompt, /\] Antes de mandar um e-mail/);
  assert.match(prompt, /\(preference\) Gosta de respostas curtas/);
  assert.doesNotMatch(prompt, /\(preference\) Lição/);
});

test("the rules ask for a lesson on each correction and offer the morning review once", () => {
  assert.match(MEMORY_RULES, /kind lesson/);
  assert.match(MEMORY_RULES, /Revisão da manhã/);
  assert.match(REVIEW_INSTRUCTIONS, /review_day/);
});

test("review_day reads the last day of the Bot's chats, not others' or routine reports", () => {
  const { store, bot } = setup();
  const other = store.insert("bots", { name: "Outro", label: null, description: "", avatar_seed: "y", model: null, pinned: false, hidden: false } as never) as any;
  const mine = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const theirs = store.insert("conversations", { kind: "direct", title: null, bot_ids: [other.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const say = (conversation_id: string, author_kind: string, body: string, payload = {}) =>
    store.insert("messages", { conversation_id, author_kind, author_bot_id: author_kind === "bot" ? bot.id : null, kind: "text", body, payload, status: "done", client_id: null } as never);
  say(mine.id, "user", "Não, manda o rascunho antes");
  say(mine.id, "bot", "Certo, vou mostrar antes.");
  say(mine.id, "bot", "Resumo da rotina", { routine_id: "r" });
  say(theirs.id, "user", "Coisa de outro Bot");
  const digest = dayDigest(store, bot);
  assert.match(digest, /Usuário: Não, manda o rascunho antes/);
  assert.match(digest, /Pixel: Certo, vou mostrar antes\./);
  assert.doesNotMatch(digest, /Resumo da rotina|outro Bot/);
  assert.match(dayDigest(store, bot, Date.now() + 48 * 3600_000), /Nothing in the last 24 hours/);
});

test("in a channel the Bot gets what was said with it in the DM since it last spoke there, and the reverse", async () => {
  const { store, bot } = setup();
  const dm = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const canal = store.insert("conversations", { kind: "group", title: "pauta", bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const server = store.insert("conversations", { kind: "group", title: "YouTube", bot_ids: [bot.id], team: { folder: true }, last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const say = (conversation_id: string, author_kind: string, body: string, payload = {}) =>
    store.insert("messages", { conversation_id, author_kind, author_bot_id: author_kind === "bot" ? bot.id : null, kind: "text", body, payload, status: "done", client_id: null } as never);
  say(canal.id, "bot", "Oi, estou no canal.");
  await new Promise((r) => setTimeout(r, 5));
  say(dm.id, "user", "Combinado: o vídeo sai sexta, não quinta");
  say(dm.id, "bot", "Anotado, sexta.");
  say(dm.id, "bot", "Resumo da rotina", { routine_id: "r" });
  say(server.id, "user", "nada");
  const inChannel = elsewhereNote(store, bot, canal.id);
  assert.match(inChannel, /\[DM\] .* Usuário: Combinado: o vídeo sai sexta/);
  assert.match(inChannel, /\[DM\] .* Pixel: Anotado, sexta\./);
  assert.doesNotMatch(inChannel, /Resumo da rotina|nada/);
  // In the DM, the channel's line since the Bot last spoke in the DM: none (it spoke in the DM after).
  assert.equal(elsewhereNote(store, bot, dm.id), "");
  // Nothing elsewhere since it last spoke here: no note at all.
  say(canal.id, "bot", "Vou fazer.");
  assert.equal(elsewhereNote(store, bot, canal.id), "");
  // Older than the window: left out.
  assert.equal(elsewhereNote(store, bot, "outra", Date.now() + 7 * 3600_000), "");
});

test("what was said in private never reaches a group shared with colleagues, nor the reverse", async () => {
  const { store, bot } = setup();
  const dm = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const grupo = store.insert("conversations", { kind: "group", title: "Com a Ana", bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  (store as any).shared.set(grupo.id, { permissions: { connectors: [] }, visiting: false });
  const say = (conversation_id: string, author_kind: string, body: string) =>
    store.insert("messages", { conversation_id, author_kind, author_bot_id: author_kind === "bot" ? bot.id : null, kind: "text", body, payload: {}, status: "done", client_id: null } as never);
  say(dm.id, "user", "Meu salário é 30 mil");
  say(grupo.id, "user", "Coisa do grupo");
  assert.equal(elsewhereNote(store, bot, grupo.id), "");
  assert.doesNotMatch(elsewhereNote(store, bot, dm.id), /Coisa do grupo/);
});
