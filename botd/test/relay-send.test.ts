// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// relay_send (Pessoa1, 22/10): with Permitir tudo, a text the user asked for goes straight to a chat they
// named, with a line in the chat; anything else goes back to the card. No Relay or network here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { relaySendNow } from "../src/relay.ts";

function setup(mode: string | null, said: string) {
  const store = new Store(null);
  (store.settings() as any).local_execution = mode;
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const msg = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: said, payload: {}, status: "done", client_id: null } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: msg.id, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  const sent: [string, string][] = [];
  const sentFiles: string[] = [];
  const io = { find: async (id: string) => id === "!gab" ? { id, name: "Pessoa2 Exemplo", network: "WhatsApp", last: Date.now() } as any : id === "!tk" ? { id, name: "TkTk Posts", network: "WhatsApp", last: Date.now() } as any : null,
    send: async (id: string, t: string, files: { name: string }[]) => { sent.push([id, t]); sentFiles.push(...files.map((f) => f.name)); } };
  return { store, bot, run, conv, sent, sentFiles, io };
}

const io = (t: ReturnType<typeof setup>, undo = false) => ({ ...t.io, undoMs: 30, wait: async () => undo ? { undo: "1" } : "timeout" as const });

test("Menos pedidos de ok (Iago, tela 3): what you ordered, to a chat you named, goes after Desfazer's window, with a line saying where", async () => {
  const t = setup("ask", "manda pro Pessoa2 que amanhã eu chego às 10");
  const r = await relaySendNow(t.store, t.run, t.bot, "!gab", "Amanhã chego às 10!", io(t));
  assert.match(r, /^Sent to Pessoa2 Exemplo/);
  assert.deepEqual(t.sent, [["!gab", "Amanhã chego às 10!"]]);
  const line = t.store.all("messages").at(-1)!;
  assert.match(line.body, /Enviado no Pessoa2 Exemplo \(WhatsApp\) · “Amanhã chego às 10!”/);
  assert.equal(line.payload.sent_undo, null, "the window closed");
});

test("Desfazer within the 10 s: nothing goes", async () => {
  const t = setup("ask", "manda pro Pessoa2 que amanhã eu chego às 10");
  assert.match(await relaySendNow(t.store, t.run, t.bot, "!gab", "Amanhã chego às 10!", io(t, true)), /undid it/);
  assert.equal(t.sent.length, 0);
  assert.match(t.store.all("messages").at(-1)!.body, /Envio desfeito/);
});

test("the first switch off (Ajustes › Aprovações), a chat the user didn't name, or money and codes: back to the card", async () => {
  const off = setup("ask", "manda pro Pessoa2 que amanhã eu chego às 10");
  (off.store.settings() as any).auto_review_rules = { direct_orders: false };
  assert.match(await relaySendNow(off.store, off.run, off.bot, "!gab", "Oi!", io(off)), /propose_draft/);
  const t = setup("ask", "responde quem me chamou hoje");
  assert.match(await relaySendNow(t.store, t.run, t.bot, "!gab", "Oi!", io(t)), /didn't tell you/);
  const u = setup("allow_all", "manda pro Pessoa2 o pix");
  assert.match(await relaySendNow(u.store, u.run, u.bot, "!gab", "Segue o pix: 123", io(u)), /money, passwords and codes/);
  assert.equal(off.sent.length + t.sent.length + u.sent.length, 0);
});

const photo = { name: "carrossel-2.png", path: "/tmp/carrossel-2.png", size: 1000, mime: "image/png" };

test("a photo goes straight too, with or without a caption (Pessoa2, 27/10)", async () => {
  const t = setup("ask", "manda pro Pessoa2 a foto do carrossel");
  assert.match(await relaySendNow(t.store, t.run, t.bot, "!gab", "", io(t), [photo]), /^Sent to Pessoa2 Exemplo/);
  assert.deepEqual(t.sentFiles, ["carrossel-2.png"]);
  assert.match(t.store.all("messages").at(-1)!.body, /Enviado no Pessoa2 Exemplo \(WhatsApp\) · carrossel-2\.png/);
  assert.match(await relaySendNow(t.store, t.run, t.bot, "!gab", "", io(t), []), /Nothing to send/);
});

test("a routine that says to post in a group: its instructions name the group, so it goes without the card", async () => {
  const t = setup("ask", "");
  const r = t.store.insert("routines", { bot_id: t.bot.id, name: "Post da hora", cron: "0 * * * *", timezone: "America/Sao_Paulo", instructions: "Toda hora, poste o próximo carrossel no grupo TkTk Posts.", enabled: true } as never) as any;
  const run = t.store.insert("runs", { bot_id: t.bot.id, conversation_id: t.conv.id, trigger_message_id: null, routine_id: r.id, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  assert.match(await relaySendNow(t.store, run, t.bot, "!tk", "Carrossel 2: terror com toque cômico", io(t), [photo]), /^Sent to TkTk Posts/);
  assert.match(await relaySendNow(t.store, run, t.bot, "!gab", "Oi", io(t)), /didn't tell you/, "a chat the routine doesn't name still asks");
});
