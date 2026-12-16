// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The main Bot can create Bots; the others can't. The new one gets its own chat and introduces itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { createBot, createRule } from "../src/bot-factory.ts";

test("only the main Bot creates Bots, each with its chat and an introduction", () => {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const chefe = bot("Chefe"), outro = bot("Outro");
  store.updateSettings({ primary_bot_id: chefe.id } as never);

  assert.match(createBot(store, outro, { name: "Ana", job: "Você cuida das finanças." }), /Only the user's main Bot or a team's leader/);
  const r = createBot(store, chefe, { name: "Ana", role: "Financeiro", job: "Você cuida das finanças." });
  assert.match(r, /Created Ana \(Financeiro\)/);
  const ana = store.all("bots").find((b) => b.name === "Ana")!;
  assert.equal(ana.description, "Você cuida das finanças.");
  const chat = store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.includes(ana.id));
  assert.ok(chat, "its own chat");
  assert.ok(store.all("runs").some((x) => x.bot_id === ana.id && x.intro && x.conversation_id === chat!.id), "it introduces itself");
  assert.match(createBot(store, chefe, { name: "ana", job: "x" }), /already a Bot called/);
  assert.match(createBot(store, chefe, { name: "Bia", job: "" }), /needs a name and its job/);
});

test("no ceiling on the total: at most 8 new Bots in one request", () => {
  const store = new Store(null);
  const chefe = store.insert("bots", { name: "Chefe", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  store.updateSettings({ primary_bot_id: chefe.id } as never);
  for (let i = 0; i < 30; i++) store.insert("bots", { name: `Antigo ${i}`, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const home = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chefe.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: chefe.id, conversation_id: home.id, trigger_message_id: null, model: "x", status: "running" } as never) as any;
  for (let i = 0; i < 8; i++) assert.match(createBot(store, chefe, { name: `Novo ${i}`, job: "Você ajuda." }, run), /^Created/);
  assert.match(createBot(store, chefe, { name: "Novo 9", job: "Você ajuda." }, run), /already created 8 Bots in this request/);
  const next = store.insert("runs", { bot_id: chefe.id, conversation_id: home.id, trigger_message_id: null, model: "x", status: "running" } as never) as any;
  assert.match(createBot(store, chefe, { name: "Novo 9", job: "Você ajuda." }, next), /^Created/, "a new request, more Bots (40 in all)");
});

test("a team's leader creates Bots too, and they join its team and its folder (Pessoa3, 30/10: \"um CEO cria um CTO\")", () => {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const main = bot("Principal"), ceo = bot("CEO"), dev = bot("Dev"), outro = bot("Outro");
  store.updateSettings({ primary_bot_id: main.id } as never);
  const team = store.insert("conversations", { kind: "group", title: "Empresa", bot_ids: [ceo.id, dev.id], leader_bot_id: ceo.id, team: {}, last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const folder = store.insert("conversations", { kind: "group", title: "Trabalho", bot_ids: [ceo.id, dev.id], team: { folder: true }, last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  assert.match(createBot(store, ceo, { name: "CTO", role: "Tecnologia", job: "Você cuida da tecnologia." }), /a member of Empresa who reports to you/);
  const cto = store.all("bots").find((b) => b.name === "CTO")!;
  assert.ok(store.get("conversations", team.id)!.bot_ids.includes(cto.id));
  assert.equal(store.get("conversations", team.id)!.team?.roles?.[cto.id], "Tecnologia");
  assert.ok(store.get("conversations", folder.id)!.bot_ids.includes(cto.id), "in the leader's folder too");
  assert.match(createBot(store, outro, { name: "Ana", job: "Você ajuda." }), /Only the user's main Bot or a team's leader/);
  assert.match(createRule(store, outro), /don't make an internal or temporary sub-agent/);
  assert.match(createRule(store, ceo), /You lead Empresa/);
  assert.equal(createRule(store, main), "");
});
