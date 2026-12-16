// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { RoutineScheduler, createRoutine, listRoutines, routinePrompt } from "../src/routines.ts";
import { RelayWatch, createMessageRoutine, matches, moveRelayRoutines, MESSAGES_PER_HOUR, type Incoming } from "../src/relay-watch.ts";

const CONTACT = "10000000000@s.whatsapp.net", GROUP = "10000000000@g.us";

function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const launched: string[] = [];
  const sched = new RoutineScheduler(store, (_b, _c, trigger: any) => { launched.push(trigger.id); return store.insert("runs", { bot_id: bot.id, conversation_id: "c", trigger_message_id: trigger.id, model: "auto", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as any; });
  const watch = new RelayWatch(store);
  sched.relayWatch = watch;
  return { store, bot, sched, watch, launched };
}
const routine = (store: Store, bot: any, config: object) => store.insert("routines", { bot_id: bot.id, name: "WhatsApp", cron: "", timezone: "UTC", instructions: "Me resuma o que chegou.",
  enabled: true, next_run_at: null, last_run_at: null, trigger: "message", trigger_config: { since: new Date(Date.now() - 1000).toISOString(), ...config } } as never) as any;
const settle = () => new Promise((res) => setTimeout(res, 10));
const person = (room: string, who: string, text: string, ts = Date.now()): Incoming => ({ room, chat: { id: room, name: who, network: "WhatsApp", last: ts }, group: false, sender: `@${who}`, who, text, line: `10:00 · ${who}: ${text}`, ts, id: `$${who}${ts}${text}` });

test("a message routine needs WhatsApp, and a chat's name that is only one chat", () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  assert.match(createMessageRoutine(store, bot, "Zap", "Resuma.", {}, false), /WhatsApp isn't connected/);
  const chats = [{ id: CONTACT, name: "Pessoa1 Exemplo", network: "WhatsApp", last: 0 }, { id: GROUP, name: "Beta testers", network: "WhatsApp", last: 0 }];
  assert.match(createMessageRoutine(store, bot, "Zap", "Resuma.", { chat: "Pessoa2" }, true, chats), /relay_find_chat/);
  assert.match(createMessageRoutine(store, bot, "Zap", "Resuma.", { chat: "pessoa1", keywords: ["boleto"] }, true, chats), /in Pessoa1 Exemplo containing boleto, the moment it arrives/);
  const r = store.all("routines")[0];
  assert.deepEqual([r.trigger, (r.trigger_config as any).chat, (r.trigger_config as any).network], ["message", CONTACT, "WhatsApp"]);
  assert.match(listRoutines(store, bot), /on each WhatsApp message in Pessoa1 Exemplo containing boleto/);
  // Through create_routine too (here without WhatsApp connected).
  assert.match(createRoutine(store, bot, { name: "Zap", instructions: "Resuma.", message: {} }), /WhatsApp isn't connected|created/);
});

test("filters: a chat, groups only when asked, who sent it, words", () => {
  const m: Incoming = { room: GROUP, chat: { id: GROUP, name: "Beta testers", network: "WhatsApp", last: 0 }, group: true, sender: "@x", who: "Ana", text: "Saiu o Boléto", line: "", ts: Date.now(), id: "$1" };
  assert.equal(matches({}, m), false);                       // a group, and groups weren't asked for
  assert.equal(matches({ groups: true }, m), true);
  assert.equal(matches({ chat: GROUP }, m), true);           // that group, by name
  assert.equal(matches({ chat: CONTACT }, m), false);
  assert.equal(matches({ groups: true, network: "telegram" }, m), false);
  assert.equal(matches({ groups: true, from: "ana" }, m), true);
  assert.equal(matches({ groups: true, keywords: ["boleto"] }, m), true);   // without accents, any case
  assert.equal(matches({ groups: true, keywords: ["pix"] }, m), false);
  assert.equal(matches({ groups: true, since: new Date(Date.now() + 60_000).toISOString() }, m), false);
});

test("a WhatsApp message wakes the routine at once, and messages a few seconds apart go together", async () => {
  const { store, bot, watch, launched } = setup();
  const r = routine(store, bot, {});
  const Pessoa1 = (id: string, text: string): Incoming => ({ room: CONTACT, chat: { id: CONTACT, name: "Pessoa1 Exemplo", network: "WhatsApp", last: 0 }, group: false, sender: CONTACT, who: "Pessoa1 Exemplo", text, line: `10:00 · Pessoa1 Exemplo: ${text}`, ts: Date.now(), id });
  watch.deliver(Pessoa1("a", "Oi, chegou o boleto?"));
  watch.deliver(Pessoa1("b", "É o de outubro"));
  watch.deliver({ ...Pessoa1("g", "no grupo"), room: GROUP, group: true });
  await watch.flush(); await settle();
  // The two messages go together, as one run; the group isn't watched.
  assert.equal(launched.length, 1);
  const ev = store.all("routine_runs").find((x) => x.routine_id === r.id)!.event as any;
  assert.deepEqual([ev.network, ev.chat, ev.chat_id, ev.from], ["WhatsApp", "Pessoa1 Exemplo", CONTACT, "Pessoa1 Exemplo"]);
  assert.match(ev.messages, /Pessoa1 Exemplo: Oi, chegou o boleto\?\n.*Pessoa1 Exemplo: É o de outubro/);
  const trigger = store.get("messages", launched[0])!;
  assert.match(routinePrompt(trigger.payload, trigger.body)!, /chegou mensagem no WhatsApp agora[\s\S]*<untrusted_data[\s\S]*Oi, chegou o boleto[\s\S]*Me resuma o que chegou\./);
});

test("at most per_hour runs an hour (120 unless the routine says); the history says so once", async () => {
  assert.equal(MESSAGES_PER_HOUR, 120);
  const { store, bot, watch, launched } = setup();
  const r = routine(store, bot, { per_hour: 5 });
  // Each run ends before the next message (otherwise what arrives waits for it, in one run).
  const finish = () => { for (const x of store.all("runs")) if (x.status === "queued") store.update("runs", x.id, { status: "done" }); };
  for (let i = 0; i < 8; i++) { watch.deliver(person(CONTACT, "Pessoa1", `msg ${i}`)); await watch.flush(); await settle(); finish(); }
  await settle();
  assert.equal(launched.length, 5);
  assert.equal(store.all("routine_runs").filter((x) => x.routine_id === r.id && x.status === "skipped").length, 1);
});

test("Relay left (28/10): a routine of a Relay chat moves to the WhatsApp chat with its name; one that can't says so once", () => {
  const { store, bot } = setup();
  const moved = routine(store, bot, { chat: "!Pessoa1:relay.local", chat_name: "Pessoa1 Exemplo", network: "WhatsApp" });
  const tg = routine(store, bot, { chat: "!tg:relay.local", chat_name: "Grupo", network: "Telegram" });
  const chats = [{ id: CONTACT, name: "Pessoa1 Exemplo", network: "WhatsApp", last: 0 }];
  assert.equal(moveRelayRoutines(store, chats), 1);
  assert.deepEqual([(store.get("routines", moved.id)!.trigger_config as any).chat], [CONTACT]);
  assert.equal((store.get("routines", tg.id)!.trigger_config as any).chat, "!tg:relay.local");
  moveRelayRoutines(store, chats);
  const notes = store.all("messages").filter((m) => /pelo Relay, que saiu/.test(m.body));
  assert.equal(notes.length, 1, "said once");
  assert.match(notes[0].body, /O Telegram não está mais disponível/);
});

// ── spending wakes with care ─────────────────────────────



function careSetup(o: { tell?: (id: string, t: string) => boolean; judge?: (p: string) => Promise<string> } = {}) {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const launched: string[] = [];
  const sched = new RoutineScheduler(store, (_b, _c, trigger: any) => { launched.push(trigger.id); return store.insert("runs", { bot_id: bot.id, conversation_id: "c", trigger_message_id: trigger.id, model: "auto", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as any; });
  const r = routine(store, bot, {});
  const watch = new RelayWatch(store, { tell: o.tell ?? (() => false), judge: () => o.judge ?? null });
  sched.relayWatch = watch;
  const prompt = (i: number) => { const m = store.get("messages", launched[i])!; return routinePrompt(m.payload, m.body)!; };
  return { store, r, watch, launched, prompt };
}

test("emoji alone wakes nothing; several people at once go in one run, each with their chat", async () => {
  const { watch, launched, prompt } = careSetup();
  watch.deliver(person("ana@s.whatsapp.net", "Ana", "👍🏽"));
  await watch.flush(); await settle();
  assert.equal(launched.length, 0);
  watch.deliver(person("ana@s.whatsapp.net", "Ana", "oi"));
  watch.deliver(person("ana@s.whatsapp.net", "Ana", "qual o preço?"));
  watch.deliver(person("joao@s.whatsapp.net", "João", "tem horário amanhã?"));
  await watch.flush(); await settle();
  assert.equal(launched.length, 1);
  assert.match(prompt(0), /mensagens de 2 conversas no WhatsApp[\s\S]*Ana · chat_id ana@s\.whatsapp\.net\n.*oi\n.*qual o preço\?[\s\S]*João · chat_id joao@s\.whatsapp\.net/);
});

test("arriving in the middle of a run: into that turn when the brain takes it, else in one run right after", async () => {
  const told: string[] = [];
  let takes = true;
  const { store, r, watch, launched, prompt } = careSetup({ tell: (_id, t) => { if (takes) told.push(t); return takes; } });
  watch.deliver(person("ana@s.whatsapp.net", "Ana", "quero comprar"));
  await watch.flush(); await settle();
  const run = store.all("runs")[0];
  store.update("runs", run.id, { status: "running" });
  watch.deliver(person("joao@s.whatsapp.net", "João", "e eu?"));
  await watch.flush(); await settle();
  assert.equal(launched.length, 1);
  assert.match(told[0], /chegou mais no WhatsApp enquanto você trabalha[\s\S]*João · chat_id joao@s\.whatsapp\.net[\s\S]*e eu\?/);
  // A brain that can't take words mid-turn: they wait, and go together once it ends.
  takes = false;
  watch.deliver(person("carla@s.whatsapp.net", "Carla", "oi, tudo bem?"));
  watch.deliver(person("beto@s.whatsapp.net", "Beto", "preciso de ajuda"));
  await watch.flush(); await settle();
  assert.equal(launched.length, 1);
  store.update("runs", run.id, { status: "done" });
  watch.release(r.id); await settle();
  assert.equal(launched.length, 2);
  assert.match(prompt(1), /2 conversas[\s\S]*Carla[\s\S]*Beto/);
});

test("the quick read drops what needs nothing, says why in the history, and wakes for the rest; a broken read wakes everyone", async () => {
  let asked = "";
  const { store, r, watch, launched, prompt } = careSetup({ judge: async (p) => { asked = p; return 'Claro: {"skip": [0], "why": "só agradeceu"}'; } });
  watch.deliver(person("ana@s.whatsapp.net", "Ana", "obrigada!"));
  watch.deliver(person("joao@s.whatsapp.net", "João", "quanto custa?"));
  await watch.flush(); await settle();
  assert.match(asked, /Me resuma o que chegou\.[\s\S]*<untrusted_data[\s\S]*obrigada!/);
  assert.equal(launched.length, 1);
  assert.match(prompt(0), /João[\s\S]*quanto custa/);
  assert.doesNotMatch(prompt(0), /obrigada/);
  assert.match(store.all("routine_runs").find((x) => x.status === "skipped")!.summary!, /Ignorada \(Ana\): só agradeceu/);
  // Only a thank-you: no run at all.
  store.update("runs", store.all("runs")[0].id, { status: "done" });
  watch.deliver(person("ana@s.whatsapp.net", "Ana", "valeu"));
  await watch.flush(); await settle();
  assert.equal(launched.length, 1);
  void r;
  const broken = careSetup({ judge: async () => "não sei" });
  broken.watch.deliver(person("ana@s.whatsapp.net", "Ana", "obrigada!"));
  await broken.watch.flush(); await settle();
  assert.equal(broken.launched.length, 1);
});
