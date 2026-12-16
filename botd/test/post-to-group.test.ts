// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot posts in one of its groups by name: @mentions wake those members; a plain note wakes nobody.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { postToGroup, readGroup, groupsNote } from "../src/team.ts";

test("post_to_group: by the group's name, mentions wake, notes don't", () => {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const orion = bot("Orion"), vega = bot("Vega"), lupa = bot("Lupa"), fora = bot("Fora");
  store.insert("conversations", { kind: "group", title: "Head Quarters", bot_ids: [orion.id, vega.id, lupa.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = { id: "r1", trigger_message_id: null } as any;
  const woken: string[] = [];
  const enqueue = (botId: string) => { woken.push(store.get("bots", botId)!.name); return {} as any; };

  assert.match(postToGroup(store, enqueue, run, orion, "head quarters", "Recado: reunião amanhã às 10h."), /Posted in "Head Quarters"/);
  assert.deepEqual(woken, [], "a note to everyone wakes nobody");
  assert.match(postToGroup(store, enqueue, run, orion, "Quarters", "@Vega revisa o roteiro?"), /Vega will answer there/);
  assert.deepEqual(woken, ["Vega"]);
  assert.match(postToGroup(store, enqueue, run, orion, "Marketing", "oi"), /Your groups: Head Quarters/);
  assert.match(postToGroup(store, enqueue, run, fora, "Head Quarters", "oi"), /aren't in any group/);
  const said = store.all("messages").filter((m) => m.author_bot_id === orion.id).map((m) => m.body);
  assert.deepEqual(said, ["Recado: reunião amanhã às 10h.", "@Vega revisa o roteiro?"]);
});

test("read_group: a Bot reads what was said in its group from its own chat (Owen, 22/10)", () => {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const owen = bot("Owen"), iago = bot("Iago"), fora = bot("Fora");
  const g = store.insert("conversations", { kind: "group", title: "App Novo", bot_ids: [owen.id, iago.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const say = (body: string, extra: Record<string, unknown>) => store.insert("messages", { conversation_id: g.id, kind: "text", body, payload: {}, status: "done", client_id: null, author_bot_id: null, ...extra } as never);
  say("Aprovo as legendas por idioma e as 7 fontes", { author_kind: "user" });
  say("Vou juntar à especificação", { author_kind: "bot", author_bot_id: iago.id });
  say("escrevendo…", { author_kind: "bot", author_bot_id: iago.id, status: "streaming" });
  const read = readGroup(store, owen, "novo");
  assert.match(read, /Latest in "App Novo"/);
  assert.match(read, /Aprovo as legendas por idioma/);
  assert.match(read, /Iago: Vou juntar/);
  assert.ok(!read.includes("escrevendo"), "not what's still being written");
  assert.match(readGroup(store, owen, ""), /Your groups: App Novo/);
  assert.match(readGroup(store, fora, "novo"), /aren't in any group/);
});

test("in its own chat, a Bot knows what was said in its groups since it last answered there", () => {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const owen = bot("Owen"), iago = bot("Iago");
  const g = store.insert("conversations", { kind: "group", title: "App Novo", bot_ids: [owen.id, iago.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const dm = store.insert("conversations", { kind: "direct", title: null, bot_ids: [owen.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  store.insert("messages", { conversation_id: g.id, author_kind: "user", author_bot_id: null, kind: "text", body: "Aprovo as telas de Ajustes", payload: {}, status: "done", client_id: null } as never);
  const note = groupsNote(store, owen, dm.id);
  assert.match(note, /Meanwhile in your groups/);
  assert.match(note, /\(App Novo\) .*Aprovo as telas de Ajustes/);
  assert.equal(groupsNote(store, iago, "nada"), groupsNote(store, iago, "nada"));
});
