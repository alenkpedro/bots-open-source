// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { worldOf, folderNote } from "../src/team.ts";
import { memoryPrompt } from "../src/memory.ts";

test("a folder is a world: its Bots see each other and the main Bot, not other folders; no main-Bot memory", () => {
  const store = new Store(null, { timezone: "America/Sao_Paulo" });
  const mk = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: name, model: null, pinned: false, hidden: false } as never) as Bot;
  const main = mk("Principal"), cut = mk("Montador"), sound = mk("Sonoplasta"), dev = mk("Dev");
  store.insert("conversations", { kind: "group", title: "Edição de Vídeo", bot_ids: [cut.id, sound.id], leader_bot_id: null, team: { folder: true }, last_message_at: null, last_read_at: null, draft: "" } as never);
  store.insert("conversations", { kind: "group", title: "DEV", bot_ids: [dev.id, main.id], leader_bot_id: null, team: { folder: true }, last_message_at: null, last_read_at: null, draft: "" } as never);
  const names = (b: Bot) => worldOf(store, b.id).map((x) => x.name).sort();
  assert.deepEqual(names(cut), ["Montador", "Principal", "Sonoplasta"]);
  assert.match(folderNote(store, cut), /Edição de Vídeo\//);
  store.insert("memories", { bot_id: main.id, kind: "fact", text: "O usuário se chama Alex", source_run_id: null } as never);
  assert.doesNotMatch(memoryPrompt(store, cut.id), /Alex/);
  assert.match(memoryPrompt(store, dev.id), /Alex/);   // DEV has the main Bot in it
});
