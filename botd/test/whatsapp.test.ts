// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Run } from "../src/store.ts";
import { WhatsAppLink, qrPng, isWhatsAppId, requestWhatsAppLink, linkWhatsAppInBackground } from "../src/whatsapp.ts";
import { RelayWatch } from "../src/relay-watch.ts";
import { RoutineScheduler, routinePrompt } from "../src/routines.ts";
import type { Incoming } from "../src/relay-watch.ts";

/** A WhatsApp socket that only does what the test tells it. */
function fakeSocket() {
  const handlers = new Map<string, Array<(x: any) => void>>();
  const sent: Array<[string, unknown]> = [];
  const sock: any = {
    ev: { on: (name: string, cb: (x: any) => void) => handlers.set(name, [...handlers.get(name) ?? [], cb]) },
    emit: (name: string, x: unknown) => { for (const cb of handlers.get(name) ?? []) cb(x); },
    requestPairingCode: async (phone: string) => { sock.paired = phone; return "K7Q2M9XA"; },
    sendMessage: async (jid: string, content: unknown) => { sent.push([jid, content]); },
    end: () => {}, logout: async () => {}, sent,
  };
  return sock;
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "whatsapp-"));
  const sock = fakeSocket();
  const link = new WhatsAppLink({ dir, socket: async () => sock });
  // What a linked session leaves on disk: who this device is.
  const linkNow = () => { mkdirSync(join(dir, "session"), { recursive: true }); writeFileSync(join(dir, "session", "creds.json"), JSON.stringify({ me: { id: "5511999999999:7@s.whatsapp.net" } })); };
  return { dir, sock, link, linkNow };
}
const ANA = "10000007777@s.whatsapp.net", GROUP = "10000000000@g.us";
const wa = (id: string, jid: string, message: object, o: { fromMe?: boolean; participant?: string; pushName?: string; ts?: number } = {}) =>
  ({ key: { id, remoteJid: jid, fromMe: !!o.fromMe, ...(o.participant ? { participant: o.participant } : {}) }, message, pushName: o.pushName, messageTimestamp: Math.floor((o.ts ?? Date.now()) / 1000) });

test("the QR goes to the card as a PNG; WhatsApp's ids aren't Relay's", () => {
  const png = Buffer.from(qrPng("2@abc,def,ghi").split(",")[1], "base64");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(png.readUInt32BE(16) > 100);   // width: modules × 8 px, with the border
  assert.equal(isWhatsAppId(ANA), true);
  assert.equal(isWhatsAppId(GROUP), true);
  assert.equal(isWhatsAppId("!Pessoa1:relay.local"), false);
});

test("a message arrives the moment WhatsApp delivers it; yours, reactions and old history don't wake anything", async () => {
  const { sock, link } = setup();
  const got: Incoming[] = [];
  link.onMessage((m) => got.push(m));
  await link.start();
  sock.emit("messaging-history.set", { chats: [{ id: ANA, conversationTimestamp: 1 }], contacts: [{ id: ANA, name: "Ana Souza" }], messages: [wa("h1", ANA, { conversation: "mensagem antiga" }, { pushName: "Ana", ts: Date.now() - 86_400_000 })] });
  sock.emit("messages.upsert", { type: "notify", messages: [
    wa("m1", ANA, { conversation: "Oi, quanto custa?" }, { pushName: "Ana" }),
    wa("m2", ANA, { conversation: "eu respondendo" }, { fromMe: true }),
    wa("m3", ANA, { reactionMessage: { text: "👍" } }, { pushName: "Ana" }),
    wa("m4", GROUP, { extendedTextMessage: { text: "no grupo" } }, { participant: "10000000000@s.whatsapp.net", pushName: "Beto" }),
    wa("m5", ANA, { documentMessage: { fileName: "proposta.pdf", mimetype: "application/pdf", fileLength: 120_000, caption: "segue" } }, { pushName: "Ana" }),
  ] });
  assert.deepEqual(got.map((m) => [m.id, m.who, m.group]), [["m1", "Ana", false], ["m4", "Beto", true], ["m5", "Ana", false]]);
  assert.equal(got[0].chat?.name, "Ana Souza");   // the saved contact's name
  assert.equal(got[0].chat?.network, "WhatsApp");
  assert.match(got[2].line, /\[document · proposta\.pdf · 117 KB · id m5\] "segue"/);
  const read = link.read(ANA, {});
  assert.match(read, /mensagem antiga[\s\S]*Oi, quanto custa\?[\s\S]*Você: eu respondendo[\s\S]*proposta\.pdf/);
  assert.doesNotMatch(read, /👍/);
  assert.match(read, /relay_download/);
  assert.deepEqual(link.list().map((c) => c.name), ["Ana Souza", GROUP.replace(/@.*/, "")]);
});

test("sending goes only through what botd is told, as text, documents or pictures", async () => {
  const { sock, link } = setup();
  await link.start();
  await assert.rejects(link.send(ANA, "oi"), /não está conectado/);
  sock.emit("connection.update", { connection: "open" });
  const f = join(mkdtempSync(join(tmpdir(), "wa-file-")), "Bots-Beta.dmg"); writeFileSync(f, "x");
  await link.send(ANA, "segue o app", [{ name: "Bots-Beta.dmg", path: f, size: 1, mime: "application/x-apple-diskimage" }]);
  assert.deepEqual(sock.sent.map(([jid, c]: [string, any]) => [jid, c.text ?? c.fileName]), [[ANA, "segue o app"], [ANA, "Bots-Beta.dmg"]]);
});

test("a WhatsApp message wakes a message routine with the chat and what was said", async () => {
  const { sock, link } = setup();
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const launched: string[] = [];
  new RoutineScheduler(store, (_b, _c, trigger: any) => { launched.push(trigger.id); return store.insert("runs", { bot_id: bot.id, conversation_id: "c", trigger_message_id: trigger.id, model: "auto", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as any; });
  store.insert("routines", { bot_id: bot.id, name: "Leads", cron: "", timezone: "UTC", instructions: "Aperte o botão certo do funil.", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "message", trigger_config: { since: new Date(Date.now() - 1000).toISOString(), keywords: ["preço"] } } as never);
  const watch = new RelayWatch(store);
  link.onMessage((m) => watch.deliver(m));
  await link.start();
  sock.emit("messages.upsert", { type: "notify", messages: [wa("a", ANA, { conversation: "bom dia" }, { pushName: "Ana" }), wa("b", ANA, { conversation: "qual o preço?" }, { pushName: "Ana" })] });
  await watch.flush();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(launched.length, 1);
  const trigger = store.get("messages", launched[0])!;
  assert.match(routinePrompt(trigger.payload, trigger.body)!, /chegou mensagem no WhatsApp agora[\s\S]*chat_id: 10000007777@s\.whatsapp\.net[\s\S]*qual o preço\?[\s\S]*Aperte o botão certo/);
});

test("linking: the card shows the QR, then a code for a number, and closes once the phone links this Mac", async () => {
  const { sock, link, linkNow } = setup();
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  // The person's answers on the card, one after another.
  const answers: Array<Record<string, string>> = [];
  let release: (() => void) | null = null;
  const ask = () => new Promise<Record<string, string> | null | "timeout">((resolve) => {
    const next = answers.shift();
    if (next) setTimeout(() => resolve(next), 20);
    else release = () => { const v = answers.shift(); resolve(v ?? "timeout"); };
  });
  const card = () => store.all("messages").find((m) => m.body === "Conectar o WhatsApp")!;
  const done = requestWhatsAppLink(store, run, bot, undefined, { link, answers: ask, timeoutMs: 5_000 });
  for (let i = 0; i < 200 && !link.sock; i++) await new Promise((r) => setTimeout(r, 10));   // the card opens the connection
  sock.emit("connection.update", { qr: "2@qr-one" });
  await new Promise((r) => setTimeout(r, 5));
  assert.match(String(card().payload.qr), /^data:image\/png;base64,/);
  assert.equal(card().payload.qr_login, "whatsapp-direct");
  answers.push({ phone: "+55 (11) 98765-4321" });
  (release as (() => void) | null)?.();
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(sock.paired, "5511987654321");
  assert.equal(card().payload.code, "K7Q2-M9XA");
  assert.equal(card().payload.stage, "code");
  // WhatsApp drops the connection and botd opens a new one: the old code is dead, so a new one is shown.
  const again = fakeSocket();
  again.requestPairingCode = async (phone: string) => { again.paired = phone; return "B4NW8T2R"; };
  (link as any).sock = again;
  sock.emit("connection.update", { qr: "2@qr-two" });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(again.paired, "5511987654321");
  assert.equal(card().payload.code, "B4NW-8T2R");
  linkNow();
  sock.emit("connection.update", { connection: "open" });
  const said = await done;
  void release;
  assert.match(said, /WhatsApp is connected/);
  assert.equal(card().payload.login, "done");
  assert.equal(JSON.stringify(card().payload).includes("98765"), false);   // the number isn't kept on the card
});

test("linking: no QR in time (WhatsApp not answering) ends the card with why, instead of holding the turn", async () => {
  const { link } = setup();
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const said = await requestWhatsAppLink(store, run, bot, undefined, { link, noQrMs: 1_200, timeoutMs: 60_000, answers: () => new Promise(() => {}) });
  assert.match(said, /didn't answer this Mac/);
  const card = store.all("messages").find((m) => m.body === "Conectar o WhatsApp")!;
  assert.equal(card.payload.login, "failed");
  assert.match(String(card.payload.why), /não respondeu/);
  assert.equal(store.get("runs", run.id)!.status, "running");
});

test("whatsapp_connect doesn't hold the Bot: the card waits by itself, a second ask points to it, and linking wakes the Bot (Alex, 25/10)", async () => {
  const { sock, link, linkNow } = setup();
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const woke: string[] = [];
  const said = linkWhatsAppInBackground(store, run, bot, (_b, _c, cue) => { woke.push(cue.body); }, { link, timeoutMs: 5_000, answers: () => new Promise(() => {}) });
  assert.match(said, /Don't wait for it/);
  assert.equal(store.get("runs", run.id)!.status, "running", "the Bot isn't held waiting");
  assert.match(linkWhatsAppInBackground(store, run, bot, () => {}, { link }), /already open/);
  for (let i = 0; i < 200 && !link.sock; i++) await new Promise((r) => setTimeout(r, 10));
  sock.emit("connection.update", { qr: "2@qr-one" });
  await new Promise((r) => setTimeout(r, 5));
  linkNow();
  sock.emit("connection.update", { connection: "open" });
  for (let i = 0; i < 300 && !woke.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.match(woke[0], /WhatsApp is connected/);
});
