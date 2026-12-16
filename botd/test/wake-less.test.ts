// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Pessoa1, 19/10: a team woke up for ordinary words ("todos", "vcs"), a Bot's "@Edu combinado" woke
// Edu, and the board plus an "@Edu" in the same answer rang Edu twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toEveryone, justThanks } from "../src/group-triage.ts";
import { afterTurn, waitingOn, waitNudge } from "../src/team.ts";
import { Store, type Bot, type Conversation, type Message, type Run } from "../src/store.ts";

test("for everyone only when the group is called, not for ordinary words", () => {
  for (const yes of ["Pessoal, revisem o roteiro", "bom dia, time!", "Galera vamos fechar hoje", "obrigado, pessoal!", "oi", "Bom dia", "todo mundo pronto?", "vocês todos, atenção", "sejam bem-vindos", "deem boas-vindas ao Edu"]) {
    assert.equal(toEveryone(yes), true, yes);
  }
  for (const no of ["revise todos os arquivos", "vcs viram o vídeo?", "mandem o relatório amanhã", "quanto tempo falta?", "o time de vendas pediu isso", "vejam se o render acabou", "pode fazer para todas as cenas"]) {
    assert.equal(toEveryone(no), false, no);
  }
});

test("a thank-you between Bots isn't a request", () => {
  for (const ack of ["@Edu combinado", "Valeu @Ana!", "perfeito, obrigado @Edu", "@Edu ok, fechado", "show, valeu"]) assert.equal(justThanks(ack), true, ack);
  for (const ask of ["@Edu combinado, agora corta a intro", "@Edu pode revisar?", "@Edu manda o arquivo", "obrigado @Edu, e o áudio?"]) assert.equal(justThanks(ask), false, ask);
});

function team() {
  const store = new Store(null);
  const mk = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: name, model: null, pinned: false, hidden: false } as never) as Bot;
  const lead = mk("Chefe"), edu = mk("Edu");
  const conv = store.insert("conversations", { kind: "group", title: "Edição", bot_ids: [lead.id, edu.id], leader_bot_id: lead.id, team: {}, last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const say = (bot: Bot | null, body: string) => store.insert("messages", { conversation_id: conv.id, author_kind: bot ? "bot" : "system", author_bot_id: bot?.id ?? null, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
  return { store, lead, edu, conv, say };
}

test("the board already called Edu this turn: the leader's @Edu doesn't ring again", async () => {
  const { store, lead, edu, conv, say } = team();
  const since = new Date(Date.now() - 1000).toISOString();
  const board = say(null, "@Edu Quadro: a tarefa “Cortar a intro” agora é sua.");
  store.insert("runs", { bot_id: edu.id, conversation_id: conv.id, trigger_message_id: board.id, model: "x", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never);
  say(lead, "@Edu, pega a intro, por favor.");
  const woken: string[] = [];
  afterTurn(store, (b) => { woken.push(b); return {} as Run; }, { id: "r", conversation_id: conv.id, bot_id: lead.id } as Run, lead, since);
  assert.deepEqual(woken, []);
});

test("an @Edu that's only thanks wakes nobody; a request still does", () => {
  const { store, lead, edu, conv, say } = team();
  const since = new Date(Date.now() - 1000).toISOString();
  say(lead, "@Edu combinado!");
  const woken: string[] = [];
  const enqueue = (b: string) => { woken.push(b); return {} as Run; };
  afterTurn(store, enqueue, { id: "r", conversation_id: conv.id, bot_id: lead.id } as Run, lead, since);
  assert.deepEqual(woken, []);
  say(lead, "@Edu agora corta a intro");
  afterTurn(store, enqueue, { id: "r2", conversation_id: conv.id, bot_id: lead.id } as Run, lead, since);
  assert.deepEqual(woken, [edu.id]);
});

test("a Bot that ends waiting for a teammate is woken by that teammate's next turn, named or not (Otto, 28/10)", async () => {
  const { store, lead, edu, conv, say } = team();
  assert.deepEqual(waitingOn(store, conv, "Fico esperando o Edu me passar o arquivo.", lead.id).map((b) => b.name), ["Edu"]);
  assert.deepEqual(waitingOn(store, conv, "Combinado, @Chefe: espero você me passar o caminho.", edu.id).map((b) => b.name), ["Chefe"]);
  assert.deepEqual(waitingOn(store, conv, "Mandei para o Edu, espero que goste.", lead.id), [], "hope isn't waiting");
  assert.deepEqual(waitingOn(store, conv, "Revisei o Edu e o resto.", lead.id), [], "no waiting words");
  // The leader ends its turn waiting for Edu: noted on its message.
  let since = new Date(Date.now() - 1000).toISOString();
  const waits = say(lead, "Combinado. Aguardo o Edu terminar a revisão para montar.");
  afterTurn(store, () => ({}) as Run, { id: "r1", conversation_id: conv.id, bot_id: lead.id } as Run, lead, since);
  assert.deepEqual(store.get("messages", waits.id)!.payload.waiting_for, [edu.id]);
  // Edu finishes without naming the leader: the leader is woken anyway, once.
  await new Promise((r) => setTimeout(r, 5));
  since = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 5));
  say(edu, "Revisão pronta, está em revisao.json.");
  const woken: string[] = [];
  afterTurn(store, (b) => { woken.push(b); return {} as Run; }, { id: "r2", conversation_id: conv.id, bot_id: edu.id } as Run, edu, since);
  assert.deepEqual(woken, [lead.id]);
  assert.match(waitNudge(["Clara"]), /esperar Clara, mas não está trabalhando[\s\S]*@Clara/);
});

