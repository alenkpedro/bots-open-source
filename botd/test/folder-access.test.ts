// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Mac's question about Documentos (25/10): a Bot's grep there waited 12 minutes in silence while the Mac
// was locked. A tool held on a protected folder now gets a line in the chat, and the watchdog leaves it be.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { FolderWatch, protectedFolder, waitingOnFolder, checkFolders, folderNotice } from "../src/folder-access.ts";

function world() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Iago", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  return { store, bot, run };
}
const lines = (store: Store) => store.all("messages").filter((m) => m.payload?.folder_access);
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("which inputs reach a protected folder", () => {
  assert.equal(protectedFolder({ command: 'cd "/Users/p/Documents/Vibe code/Bots" && git log' }, "/Users/p")?.label, "Documentos");
  assert.equal(protectedFolder({ path: "~/Downloads/x.pdf" }, "/Users/p")?.label, "Transferências");
  assert.equal(protectedFolder({ path: "/Users/p/BotComputer/workspace" }, "/Users/p"), null);
});

test("a tool held on Documentos: one line saying what the Mac wants, the run waits on you, and it reads liberada after", async () => {
  const { store, bot, run } = world();
  const w = new FolderWatch(store, run, bot.id, async () => "pending", 5);
  const home = process.env.HOME!;
  w.started("t1", { path: `${home}/Documents/Vibe code/Bots` });
  w.started("t2", { path: `${home}/Documents/outra` });
  await tick(30);
  assert.equal(lines(store).length, 1, "once per folder");
  assert.match(lines(store)[0].body, /pedindo permissão para eu abrir a pasta Documentos/);
  assert.equal(waitingOnFolder(store, run.id), true);
  w.ended("t1");
  assert.match(lines(store)[0].body, /Pasta Documentos liberada/);
  assert.equal(waitingOnFolder(store, run.id), false);
  w.close();
});

test("a quick tool, an open folder, or the workspace: nothing in the chat", async () => {
  const { store, bot, run } = world();
  const home = process.env.HOME!;
  const quick = new FolderWatch(store, run, bot.id, async () => "pending", 20);
  quick.started("a", { path: `${home}/Desktop/x` }); quick.ended("a");
  const open = new FolderWatch(store, run, bot.id, async () => "ok", 5);
  open.started("b", { path: `${home}/Documents/x` });
  open.started("c", { path: `${home}/BotComputer/workspace` });
  await tick(40);
  assert.equal(lines(store).length, 0);
  quick.close(); open.close();
});

test("refused by the Mac: where to turn it on; and the check Preparar este Mac asks for", async () => {
  assert.match(folderNotice("Mesa", "denied"), /Arquivos e Pastas/);
  const states = await checkFolders(async (p) => p.endsWith("Documents") ? "denied" : "ok", "/Users/p");
  assert.deepEqual(states, { Documents: "denied", Desktop: "ok", Downloads: "ok" });
});
