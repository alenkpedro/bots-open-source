// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Organizing a lot of e-mail (Matt's idea 3, Alex 22/10): a card first, then 50, then the rest, and Desfazer
// puts back exactly what changed. A Gmail made of memory here; no network, the undo file in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot, type Message } from "../src/store.ts";
import { proposeOrganize, watchGmailPlans } from "../src/gmail-organize.ts";

/** 120 promotions in the inbox, 1 e-mail from a person; search "in:inbox category:promotions" finds the promotions still in the inbox. */
function fakeGmail() {
  const mail = new Map<string, Set<string>>();
  for (let i = 0; i < 120; i++) mail.set(`p${i}`, new Set(["INBOX", "UNREAD", "CATEGORY_PROMOTIONS"]));
  mail.set("pessoa", new Set(["INBOX"]));
  const labels = [{ id: "INBOX", name: "INBOX" }];
  let batches = 0;
  const f = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
    if (u.host === "oauth2.googleapis.com") return json({ access_token: "t", expires_in: 3600 });
    const path = u.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/messages") {
      const q = u.searchParams.get("q") ?? "";
      const all = [...mail].filter(([, l]) => (!q.includes("in:inbox") || l.has("INBOX")) && (!q.includes("promotions") || l.has("CATEGORY_PROMOTIONS"))).map(([id]) => id);
      const start = Number(u.searchParams.get("pageToken") ?? 0), n = Number(u.searchParams.get("maxResults"));
      const page = all.slice(start, start + n);
      return json({ messages: page.map((id) => ({ id })), ...(start + n < all.length ? { nextPageToken: String(start + n) } : {}) });
    }
    if (path.startsWith("/messages/") && path !== "/messages/batchModify") return json({ payload: { headers: [{ name: "From", value: "Loja <oi@loja.com>" }, { name: "Subject", value: `Oferta ${path}` }] } });
    if (path === "/labels" && init.method === "POST") { const l = { id: `L${labels.length}`, name: JSON.parse(String(init.body)).name }; labels.push(l); return json(l); }
    if (path === "/labels") return json({ labels });
    if (path === "/messages/batchModify") {
      batches++;
      const b = JSON.parse(String(init.body));
      for (const id of b.ids) { const l = mail.get(id)!; b.addLabelIds.forEach((x: string) => l.add(x)); b.removeLabelIds.forEach((x: string) => l.delete(x)); }
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  return { mail, f, labels, batches: () => batches };
}

function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Iris", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  return { store, bot, run, undo: join(mkdtempSync(join(tmpdir(), "gundo-")), "gmail-undo.json") };
}
const creds = { client_id: "c", client_secret: "s", refresh_token: `r-${Math.random()}` };
const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(cond()); };

test("the card first: count and examples, nothing changed; then 50, the rest, and Desfazer puts it all back", async () => {
  const g = fakeGmail(), t = setup();
  const said = await proposeOrganize(t.store, t.run, t.bot, { query: "in:inbox category:promotions", action: "archive", why: "promoções" }, creds, null, g.f);
  assert.match(said, /120 e-mails match\. Nothing was changed/);
  const card = t.store.all("messages").find((m) => (m.payload as any)?.gmail_plan)! as Message;
  const plan = () => (t.store.get("messages", card.id)!.payload as any).gmail_plan;
  assert.equal(plan().total, 120); assert.equal(plan().sample.length, 5);
  assert.equal([...g.mail.values()].filter((l) => l.has("INBOX")).length, 121, "nothing archived yet");

  watchGmailPlans(t.store, () => creds, t.undo, g.f);
  const ask = (status: string) => t.store.update("messages", card.id, { payload: { ...t.store.get("messages", card.id)!.payload, gmail_plan: { ...plan(), status } } } as never);
  ask("test_requested");
  await until(() => plan().status === "tested");
  assert.equal(plan().done, 50);
  assert.equal([...g.mail.values()].filter((l) => l.has("INBOX")).length, 71);
  ask("apply_requested");
  await until(() => plan().status === "applied");
  assert.equal(plan().done, 120);
  assert.ok(g.mail.get("pessoa")!.has("INBOX"), "the person's e-mail stays");
  assert.equal([...g.mail.values()].filter((l) => l.has("INBOX")).length, 1);
  ask("undo_requested");
  await until(() => plan().status === "undone");
  assert.equal([...g.mail.values()].filter((l) => l.has("INBOX")).length, 121, "all back in the inbox");
});

test("move creates the label once; no delete; bad requests don't make a card", async () => {
  const g = fakeGmail(), t = setup();
  assert.match(await proposeOrganize(t.store, t.run, t.bot, { query: "x", action: "delete" }, creds, null, g.f), /Deleting isn't possible/);
  assert.match(await proposeOrganize(t.store, t.run, t.bot, { query: "x", action: "move" }, creds, null, g.f), /label's name/);
  await proposeOrganize(t.store, t.run, t.bot, { query: "in:inbox category:promotions", action: "move", label: "Promoções" }, creds, null, g.f);
  const card = t.store.all("messages").find((m) => (m.payload as any)?.gmail_plan)!;
  watchGmailPlans(t.store, () => creds, t.undo, g.f);
  const plan = () => (t.store.get("messages", card.id)!.payload as any).gmail_plan;
  t.store.update("messages", card.id, { payload: { ...card.payload, gmail_plan: { ...plan(), status: "apply_requested" } } } as never);
  await until(() => plan().status === "applied");
  assert.deepEqual(g.labels.map((l) => l.name), ["INBOX", "Promoções"]);
  assert.ok([...g.mail.get("p0")!].includes("L1") && !g.mail.get("p0")!.has("INBOX"));
});
