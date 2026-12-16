// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Pedidos dos testadores (17/10): rotina aprovada, a linha que repete a pergunta, citar um trecho.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Message } from "../src/store.ts";
import { routineAllows, routineCardInfo } from "../src/routines.ts";
import { dropQuestionEcho } from "../src/agent.ts";
import { withReply } from "../src/team.ts";

function setup(trusted: boolean) {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Social", label: null, description: "" } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const routine = store.insert("routines", { bot_id: bot.id, name: "Post diário", cron: "0 9 * * *", timezone: "America/Sao_Paulo", instructions: "Poste no LinkedIn da empresa o resumo da novidade do dia.", enabled: true, trigger_config: trusted ? { trusted: true } : {} } as never);
  const trigger = store.insert("messages", { conversation_id: conv.id, author_kind: "system", author_bot_id: null, kind: "text", body: "hora", payload: { routine_id: routine.id, routine_name: "Post diário" }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: trigger.id, model: "x", status: "running" } as never);
  return { store, bot, conv, run, routine };
}

test("a trusted routine: what's part of its job goes on, anything else still asks", async () => {
  const { store, run, routine } = setup(true);
  let asked = "";
  const ok = await routineAllows(store, run as never, "mcp__c_linkedin__create_post", "Postar no LinkedIn", async (prompt) => { asked = prompt; return "ALLOW\npostar faz parte"; });
  assert.equal(ok?.decision, "approve");
  assert.match(asked, /Poste no LinkedIn da empresa/);
  assert.equal(await routineAllows(store, run as never, "rm -rf ~/Fotos", "Apagar", async () => "ASK"), null);
  assert.deepEqual(routineCardInfo(store, run as never), { routine_id: routine.id, routine_name: "Post diário" });
});

test("an untrusted routine always asks", async () => {
  const { store, run } = setup(false);
  assert.equal(await routineAllows(store, run as never, "mcp__c_linkedin__create_post", "Postar", async () => "ALLOW"), null);
});

test("the line repeating the question card is dropped; other lines stay", () => {
  const { store, bot, conv, run } = setup(false);
  const since = new Date(Date.now() - 1000).toISOString();
  const q = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "question", body: "Qual é o principal problema?", payload: {}, status: "done", client_id: null } as never) as Message;
  const echo = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Perguntei qual é o principal problema e espero sua resposta.", payload: {}, status: "done", client_id: null } as never) as Message;
  const real = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Enquanto isso, já separei os arquivos.", payload: {}, status: "done", client_id: null } as never) as Message;
  dropQuestionEcho(store, run as never, bot as never, since);
  assert.ok(store.get("messages", q.id));
  assert.equal(store.get("messages", echo.id), undefined);
  assert.ok(store.get("messages", real.id));
});

test("Citar: the Bot reads only the passage quoted", () => {
  const { store, bot, conv } = setup(false);
  const answer = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Longa resposta. O prazo é sexta. Outras coisas.", payload: {}, status: "done", client_id: null } as never) as Message;
  const mine = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "Dá pra antecipar?", payload: { reply_to: answer.id, reply_excerpt: "O prazo é sexta." }, status: "done", client_id: null } as never) as Message;
  assert.match(withReply(store, mine), /Quoting this passage of Social's message: "O prazo é sexta\."/);
});

import { brokenSession, recentChat } from "../src/cli-agent.ts";
import { whatWentWrong } from "../src/agent.ts";

test("a chat whose Claude session broke starts a fresh one, retold; the error says what happened", () => {
  assert.ok(brokenSession("error_during_execution"));
  assert.ok(!brokenSession("You've hit your session limit · resets 8:40pm"));
  const { store, bot, conv, run } = setup(false);
  store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "posta no reddit com as imagens", payload: {}, status: "done", client_id: null } as never);
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Postei sem as imagens.", payload: {}, status: "done", client_id: null } as never);
  assert.match(recentChat(store, run as never), /\[Usuário\]: posta no reddit[\s\S]*\[Social\]: Postei sem as imagens\./);
  assert.match(whatWentWrong("You've hit your session limit · resets 8:40pm", "cli:claude"), /limite de uso/);
  assert.match(whatWentWrong("error_during_execution", "cli:claude"), /parou no meio/);
});

import { settleStaleCards } from "../src/agent.ts";

test("at start: cards nobody waits on anymore end, and a question asked twice shows once", () => {
  const { store, bot, conv } = setup(false);
  const card = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "status", body: "Entre no Discord", payload: { takeover: "waiting", screen: 2 }, status: "done", client_id: null } as never) as Message;
  const q1 = store.insert("questions", { message_id: "a", bot_id: bot.id, prompt: "O Discord saiu da conta.", options: [], status: "open", created_at: "2026-10-17T19:00:00Z" } as never);
  const q2 = store.insert("questions", { message_id: "b", bot_id: bot.id, prompt: "O Discord saiu da conta.", options: [], status: "open", created_at: "2026-10-17T19:05:00Z" } as never);
  settleStaleCards(store);
  assert.equal(store.get("messages", card.id)!.payload.takeover, "timeout");
  assert.equal(store.get("questions", q1.id)!.status, "dismissed");
  assert.equal(store.get("questions", q2.id)!.status, "open");
});
