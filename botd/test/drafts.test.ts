// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A draft can carry where it goes (a Discord channel link): the card copies the text and opens it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { proposeDraft } from "../src/drafts.ts";

test("a draft keeps an https link to where it's pasted, and drops anything else", () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Léo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", error: null, started_at: null, finished_at: null } as never) as any;
  assert.match(proposeDraft(store, run, bot, { channel: "message", to: "#entregas", body: "Versão 3: https://f.io/x", open: "https://discord.com/channels/1/2" }), /Draft shown/);
  proposeDraft(store, run, bot, { channel: "message", body: "oi", open: "javascript:alert(1)" });
  const drafts = store.all("messages").filter((m) => m.kind === "draft");
  assert.equal(drafts[0].payload.open, "https://discord.com/channels/1/2");
  assert.equal(drafts[1].payload.open, undefined);
});

// Mandar o que você pediu (Grok Bot 0.75.5, Alex 26/10): your own "manda pra Ana" goes after Desfazer; anything else waits on the card.
import { proposeDraftOrSend } from "../src/drafts.ts";

function sendSetup(asked: string, rules: Record<string, unknown> = {}) {
  const store = new Store(null);
  (store.settings() as any).auto_review_rules = rules;
  const bot = store.insert("bots", { name: "Léo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const msg = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: asked, payload: {}, status: "done", client_id: null } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: msg.id, model: "auto", status: "running", error: null, started_at: null, finished_at: null } as never) as any;
  const draft = () => store.all("messages").find((m) => m.kind === "draft")!;
  const line = () => store.all("messages").find((m) => m.kind === "status");
  return { store, bot, run, draft, line };
}
const gmail = { send_via: "gmail", send_label: "Gmail" };
const email = { channel: "email" as const, to: "Ana Lima <ana@exemplo.com>", subject: "Roteiro do episódio 4", body: "Oi Ana, segue o roteiro." };

test("an e-mail you told the Bot to send goes after Desfazer, and the card turns to sending", async () => {
  const s = sendSetup("manda o roteiro pra Ana por e-mail");
  const out = await proposeDraftOrSend(s.store, s.run, s.bot, email, undefined, { route: gmail, undoMs: 5, wait: async () => "timeout" });
  assert.match(out, /Sending it to Ana Lima/);
  assert.equal(s.draft().payload.draft_status, "send_requested");
  assert.match(s.line()!.body, /Enviado para Ana Lima \(Gmail\)/);
  assert.equal(s.line()!.payload.sent_undo, null);
});

test("Desfazer leaves the draft on its card", async () => {
  const s = sendSetup("envia pra ana@exemplo.com o roteiro");
  const out = await proposeDraftOrSend(s.store, s.run, s.bot, email, undefined, { route: gmail, undoMs: 5, wait: async () => ({ undo: "1" }) });
  assert.match(out, /undid it/);
  assert.equal(s.draft().payload.draft_status, "pending");
  assert.equal(s.line()!.payload.undone, true);
});

test("asked to write it, someone not named, money, a routine or the switch off: the card waits", async () => {
  const cases: Array<[string, Record<string, unknown>, typeof email]> = [
    ["escreve um e-mail pra Ana com o roteiro", {}, email],
    ["manda o roteiro pro pessoal", {}, email],
    ["manda pra Ana", {}, { ...email, body: "O PIX é R$ 300" }],
    ["manda pra Ana", { direct_orders: false }, email],
  ];
  for (const [asked, rules, d] of cases) {
    const s = sendSetup(asked, rules);
    assert.match(await proposeDraftOrSend(s.store, s.run, s.bot, d, undefined, { route: gmail, wait: async () => "timeout" }), /Draft shown/, asked);
    assert.equal(s.draft().payload.draft_status, "pending");
    assert.equal(s.line(), undefined);
  }
  const s = sendSetup("manda pra Ana");
  s.store.update("messages", s.run.trigger_message_id, { author_kind: "system", payload: { routine_id: "r" } } as never);
  assert.match(await proposeDraftOrSend(s.store, s.run, s.bot, email, undefined, { route: gmail }), /Draft shown/, "a routine's e-mail stays a draft");
  const n = sendSetup("manda pra Ana");
  assert.match(await proposeDraftOrSend(n.store, n.run, n.bot, email, undefined, { route: null }), /Draft shown/, "no way to send it: the card");
});
