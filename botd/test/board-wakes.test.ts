// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot, type Conversation, type Run } from "../src/store.ts";
import { watchBoard, teamTask } from "../src/teams.ts";

function setup() {
  const store = new Store(null, { timezone: "America/Sao_Paulo" });
  const mk = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: name, model: null, pinned: false, hidden: false } as never) as Bot;
  const lead = mk("Chefe"), cut = mk("Montador");
  const team = store.insert("conversations", { kind: "group", title: "Edição", bot_ids: [lead.id, cut.id], leader_bot_id: lead.id, team: {}, last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const woken: [string, string][] = [];
  watchBoard(store, (botId, _c, m) => woken.push([store.get("bots", botId)!.name, m.body]));
  return { store, lead, cut, team, woken };
}

test("a task the user gives a Bot wakes it; done wakes the leader", () => {
  const { store, cut, team, woken } = setup();
  const t = store.insert("team_items", { conversation_id: team.id, kind: "task", title: "Cortar a intro", body: "", status: "todo", assignee_bot_id: null, author_bot_id: null, position: 1 } as never);
  store.update("team_items", t.id, { assignee_bot_id: cut.id });
  assert.equal(woken.length, 1);
  assert.equal(woken[0][0], "Montador");
  const run = { id: "r", conversation_id: team.id } as Run;
  teamTask(store, cut, run, { team: "Edição", id: t.id.slice(0, 6), status: "done" });
  assert.deepEqual(woken.map((w) => w[0]), ["Montador", "Chefe"]);
  assert.match(woken[1][1], /Montador concluiu/);
});

test("a Bot's own change doesn't wake itself", () => {
  const { store, lead, cut, team, woken } = setup();
  teamTask(store, lead, { id: "r", conversation_id: team.id } as Run, { team: "Edição", title: "Legendas", assignee: "Montador" });
  assert.deepEqual(woken.map((w) => w[0]), ["Montador"]);
  teamTask(store, lead, { id: "r", conversation_id: team.id } as Run, { team: "Edição", title: "Cor", assignee: "Chefe" });
  assert.deepEqual(woken.map((w) => w[0]), ["Montador"]);
  void cut;
});

test("3: o quadro conta saltos: a tarefa que um Bot passa adiante leva +1, e passando do limite ninguém é acordado (Pessoa1, 22/10)", () => {
  const { store, lead, team, woken } = setup();
  const at = (hops: number) => {
    const m = store.insert("messages", { conversation_id: team.id, author_kind: "system", author_bot_id: null, kind: "text", body: "@Chefe Quadro", payload: { hops }, status: "done", client_id: null } as never);
    return { id: `r${hops}`, conversation_id: team.id, trigger_message_id: m.id } as Run;
  };
  teamTask(store, lead, at(1), { team: "Edição", title: "Legendas", assignee: "Montador" });
  assert.equal(woken.length, 1);
  assert.equal(store.all("messages").filter((m) => m.payload?.board).at(-1)!.payload.hops, 2);
  teamTask(store, lead, at(4), { team: "Edição", title: "Capa", assignee: "Montador" });
  assert.equal(woken.length, 1, "o quinto salto não acorda");
});
