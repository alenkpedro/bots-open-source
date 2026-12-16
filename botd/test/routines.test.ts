// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Run, type Bot } from "../src/store.ts";
import { cronProblem, nextRun, createRoutine, updateRoutine, deleteRoutine, listRoutines, RoutineScheduler, routinePrompt, routineBrief, hookURL } from "../src/routines.ts";

function setup() {
  const store = new Store(null, { timezone: "America/Sao_Paulo" });
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const runs: Run[] = [];
  const scheduler = new RoutineScheduler(store, (botId, conversationId, trigger, routineId) => {
    const r = store.insert("runs", { bot_id: botId, conversation_id: conversationId, trigger_message_id: trigger?.id ?? null, routine_id: routineId,
      model: "x", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
    runs.push(r); return r;
  });
  return { store, bot, conv, runs, scheduler };
}

test("schedules: 5 fields, at least 5 minutes apart", () => {
  assert.equal(cronProblem("0 9 * * *", "America/Sao_Paulo"), null);
  assert.equal(cronProblem("*/5 * * * *", "UTC"), null);
  assert.match(cronProblem("* * * * *", "UTC")!, /every 5 minutes/);
  assert.match(cronProblem("*/2 * * * *", "UTC")!, /every 5 minutes/);
  assert.match(cronProblem("0 9 * *", "UTC")!, /5-field/);
  assert.match(cronProblem("banana 9 * * *", "UTC")!, /invalid/);
});

test("9am in São Paulo is 12:00 UTC", () => {
  const next = nextRun("0 9 * * *", "America/Sao_Paulo", new Date("2026-10-14T13:00:00Z"));
  assert.equal(next, "2026-10-15T12:00:00.000Z");
});

test("the Bot creates, lists, pauses and deletes its routines", () => {
  const { store, bot } = setup();
  const made = createRoutine(store, bot, { name: "Resumo", cron: "0 9 * * 1-5", instructions: "Resuma meus e-mails." });
  assert.match(made, /Routine created/);
  const r = store.all("routines")[0];
  assert.equal(r.timezone, "America/Sao_Paulo");
  assert.ok(r.next_run_at);
  assert.match(createRoutine(store, bot, { name: "x", cron: "* * * * *", instructions: "y" }), /Refused/);
  assert.match(listRoutines(store, bot), /Resumo/);
  assert.match(updateRoutine(store, bot, { id: r.id.slice(0, 8), enabled: false }), /paused/);
  assert.equal(store.get("routines", r.id)!.enabled, false);
  assert.match(deleteRoutine(store, bot, r.id), /deleted/);
  assert.equal(store.all("routines").length, 0);
});

test("a due routine runs once per slot, in the Bot's chat, and its history follows the run", () => {
  const { store, bot, conv, runs, scheduler } = setup();
  createRoutine(store, bot, { name: "Bom dia", cron: "0 9 * * *", instructions: "Diga bom dia." });
  const r = store.all("routines")[0];
  const slot = r.next_run_at!;
  const after = new Date(new Date(slot).getTime() + 1000);
  scheduler.tick(after);
  scheduler.tick(after);
  assert.equal(runs.length, 1, "not twice for the same slot");
  const trigger = store.get("messages", runs[0].trigger_message_id!)!;
  assert.equal(trigger.conversation_id, conv.id);
  assert.equal(trigger.author_kind, "system");
  assert.match(routinePrompt(trigger.payload, trigger.body)!, /Rotina "Bom dia"/);
  assert.equal(runs[0].routine_id, r.id);
  const updated = store.get("routines", r.id)!;
  assert.equal(updated.last_run_at, slot);
  assert.ok(new Date(updated.next_run_at!) > after);
  // The Bot answers and the run ends: the history row says so.
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Bom dia!", payload: {}, status: "done", client_id: null } as never);
  store.update("runs", runs[0].id, { status: "done" });
  const history = store.all("routine_runs").find((x) => x.routine_id === r.id)!;
  assert.equal(history.status, "done");
  assert.equal(history.summary, "Bom dia!");
});

test("a paused routine doesn't run; 'Testar agora' runs right away", async () => {
  const { store, bot, runs, scheduler } = setup();
  createRoutine(store, bot, { name: "Teste", cron: "0 9 * * *", instructions: "Faça algo." });
  const r = store.all("routines")[0];
  store.update("routines", r.id, { enabled: false });
  scheduler.tick(new Date(Date.now() + 3 * 86400_000));
  assert.equal(runs.length, 0);
  store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: new Date().toISOString(), is_test: true, status: "queued", summary: null } as never);
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(runs.length, 1);
  assert.equal(store.get("messages", runs[0].trigger_message_id!)!.payload.routine_test, true);
});

test("turned back on, a routine waits for its next slot instead of catching up", () => {
  const { store, bot, runs, scheduler } = setup();
  createRoutine(store, bot, { name: "Pausa", cron: "0 9 * * *", instructions: "x" });
  const r = store.all("routines")[0];
  store.update("routines", r.id, { enabled: true, next_run_at: null });
  const now = new Date();
  scheduler.tick(now);
  assert.equal(runs.length, 0);
  assert.ok(new Date(store.get("routines", r.id)!.next_run_at!) > now);
});

test("a GitHub routine doesn't follow the clock; each delivery wakes the Bot with the event", async () => {
  const { store, bot, runs, scheduler } = setup();
  const msg = createRoutine(store, bot, { name: "Revisar PRs", instructions: "Revise o PR e me diga se dá para aprovar.", github: { repo: "pedro/bots", events: ["pull_request.opened"] } });
  assert.match(msg, /runs when GitHub sends pull_request.opened from pedro\/bots/);
  assert.doesNotMatch(msg, /[0-9a-f]{48}/, "the secret isn't in what the Bot sees");
  const r = store.all("routines")[0];
  assert.equal(r.trigger, "github"); assert.equal(r.cron, ""); assert.equal(r.next_run_at, null);
  scheduler.start();
  scheduler.tick(new Date("2030-01-01T00:00:00Z"));
  assert.equal(runs.length, 0, "the clock never fires it");
  store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: new Date().toISOString(), is_test: false, status: "queued", summary: null,
    event: { event: "pull_request", action: "opened", repo: "pedro/bots", by: "ana", number: 7, title: "Arruma o login", url: "https://github.com/pedro/bots/pull/7" } } as never);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(runs.length, 1);
  const trigger = store.get("messages", runs[0].trigger_message_id!)!;
  const prompt = routinePrompt(trigger.payload, trigger.body)!;
  assert.match(prompt, /o GitHub avisou um evento/);
  assert.match(prompt, /title: Arruma o login/);
  assert.match(prompt, /url: https:\/\/github.com\/pedro\/bots\/pull\/7/);
  assert.match(listRoutines(store, bot), /on GitHub pull_request.opened from pedro\/bots/);
  assert.match(createRoutine(store, bot, { name: "x", instructions: "y", github: { repo: "not a repo" } }), /owner\/name/);
  scheduler.stop();
});

test("Slack routines: no clock, filters kept, the card walks the user through it; the event reaches the Bot", () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Vega", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const made = createRoutine(store, bot as never, { name: "Urgências", instructions: "Avise-me no chat.", slack: { channel: "#suporte", events: ["message", "nope"], keywords: ["Urgente"] } });
  assert.match(made, /runs on Slack message in #suporte containing urgente/);
  assert.match(made, /Signing Secret/);
  const r = store.all("routines")[0];
  assert.equal(r.trigger, "slack");
  assert.equal(r.next_run_at, null, "woken by Slack, not by the clock");
  assert.deepEqual(r.trigger_config, { channel: "suporte", events: ["message"], keywords: ["urgente"] });
  assert.match(listRoutines(store, bot as never), /on Slack message in #suporte/);
  assert.match(createRoutine(store, bot as never, { name: "x", instructions: "y", slack: { events: ["nope"] } }), /Refused/);
  const prompt = routinePrompt({ routine_id: r.id, routine_name: "Urgências", routine_event: { source: "slack", event: "message", text: "urgente: caiu o site", channel: "C1" } }, "Avise-me no chat.");
  assert.match(prompt!, /o Slack avisou um evento/);
  assert.match(prompt!, /text: urgente: caiu o site/);
});

test("webhook routines (Stripe, HubSpot…): no clock; each delivery wakes the Bot with the event's type and fields", async () => {
  const { store, bot, runs, scheduler } = setup();
  const msg = createRoutine(store, bot, { name: "Pagamentos", instructions: "Agradeça o cliente e anote na planilha.", webhook: { service: "Stripe", events: ["invoice.paid", " "] } });
  assert.match(msg, /runs when Stripe sends invoice.paid/);
  assert.match(msg, /never paste it in the chat/);
  const r = store.all("routines")[0];
  assert.equal(r.trigger, "webhook"); assert.equal(r.next_run_at, null);
  assert.deepEqual(r.trigger_config, { service: "Stripe", events: ["invoice.paid"] });
  assert.match(listRoutines(store, bot), /on Stripe events \(invoice.paid\)/);
  scheduler.start();
  scheduler.tick(new Date("2030-01-01T00:00:00Z"));
  assert.equal(runs.length, 0, "the clock never fires it");
  store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: new Date().toISOString(), is_test: false, status: "queued", summary: null,
    event: { source: "webhook", service: "Stripe", type: "invoice.paid", data: '{"customer_email":"ana@exemplo.com","amount_paid":4900}' } } as never);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(runs.length, 1);
  const trigger = store.get("messages", runs[0].trigger_message_id!)!;
  const prompt = routinePrompt(trigger.payload, trigger.body)!;
  assert.match(prompt, /Stripe avisou um evento/);
  assert.match(prompt, /type: invoice.paid/);
  assert.match(prompt, /ana@exemplo.com/);
  scheduler.stop();
});

test("a reminder runs once, then turns itself off", () => {
  const { store, bot, runs, scheduler } = setup();
  const said = createRoutine(store, bot, { name: "Cobrar o Alex", instructions: "Pergunte se o download terminou.", in_minutes: 10 });
  assert.match(said, /once/);
  const r = store.all("routines")[0];
  assert.equal(r.trigger_config?.once, true);
  scheduler.tick(new Date(Date.now() + 5 * 60_000));
  assert.equal(runs.length, 0);
  scheduler.tick(new Date(Date.now() + 11 * 60_000));
  scheduler.tick(new Date(Date.now() + 30 * 60_000));
  assert.equal(runs.length, 1);
  const after = store.get("routines", r.id)!;
  assert.equal(after.enabled, false);
  assert.equal(after.next_run_at, null);
  assert.match(createRoutine(store, bot, { name: "x", instructions: "y", at: "2001-01-01T00:00:00Z" }), /passed/);
});

test("a routine reads its whole plan once a day; later runs read the short version", () => {
  assert.equal(routineBrief("Relatório de Vendas!"), ".rotinas/relatorio-de-vendas-hoje.md");
  const first = routinePrompt({ routine_id: "r", routine_name: "Vendas", routine_day: { first: true, brief: ".rotinas/vendas-hoje.md" } }, "Leia o plano.md e poste.");
  assert.match(first!, /Primeira vez hoje[\s\S]*salve em \.rotinas\/vendas-hoje\.md um resumo curto/);
  const later = routinePrompt({ routine_id: "r", routine_name: "Vendas", routine_day: { first: false, last: "09:00", brief: ".rotinas/vendas-hoje.md" } }, "Leia o plano.md e poste.");
  assert.match(later!, /já rodou hoje \(última às 09:00\)\. Leia \.rotinas\/vendas-hoje\.md em vez do plano/);
});

test("a routine's check (no model) wakes the Bot only when there's something new", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Radar", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  assert.match(createRoutine(store, bot, { name: "Preço", instructions: "Avise o preço.", cron: "0 * * * *", check: { url: "ftp://x" } }), /must start with http/);
  assert.match(createRoutine(store, bot, { name: "Preço", instructions: "Avise o preço.", cron: "0 * * * *", check: { url: "https://loja.com/item" } }), /you wake only when it changed/);
  const r = store.all("routines")[0];
  let page = "R$ 100 · atualizado 10:00";
  const launched: string[] = [];
  const sched = new RoutineScheduler(store, (_b, _c, trigger: any) => { launched.push(trigger.id); return store.insert("runs", { bot_id: bot.id, conversation_id: "c", trigger_message_id: trigger.id, model: "auto", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as any; });
  sched.checkRunner = { fetch: async () => ({ ok: true, text: page }), shell: async () => ({ exit_code: 0, output: "" }) };
  const due = async () => { store.update("routines", r.id, { next_run_at: new Date(Date.now() - 1000).toISOString() } as never); sched.tick(); await new Promise((res) => setTimeout(res, 20)); };
  await due();
  assert.equal(launched.length, 1, "first look: something to read");
  page = "R$ 100 · atualizado 11:00";   // only the clock moved
  await due();
  assert.equal(launched.length, 1, "nothing new: the Bot stays asleep");
  assert.match(store.all("routine_runs").at(-1)!.summary!, /Nada novo na checagem/);
  page = "R$ 89 · atualizado 12:00";
  await due();
  assert.equal(launched.length, 2);
  const msg = store.all("messages").filter((m) => m.payload?.routine_id === r.id).at(-1)!;
  assert.match(routinePrompt(msg.payload, msg.body)!, /A checagem da rotina viu algo novo[\s\S]*R\$ 89/);
});

test("a routine woken by e-mail: each new Gmail match runs it once, with the e-mail in its message", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Cash", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  assert.match(createRoutine(store, bot, { name: "Boletos", instructions: "Anote o valor.", email: { query: "from:banco" } }), /Gmail isn't connected/);
  const r = store.insert("routines", { bot_id: bot.id, name: "Boletos", cron: "", timezone: "UTC", instructions: "Anote o valor.", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "email", trigger_config: { query: "from:banco", since: new Date().toISOString(), seen: [] } } as never) as any;
  const launched: string[] = [];
  const sched = new RoutineScheduler(store, (_b, _c, trigger: any) => { launched.push(trigger.body); return store.insert("runs", { bot_id: bot.id, conversation_id: "c", trigger_message_id: trigger.id, model: "auto", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as any; });
  const mail = [{ id: "m1", from: "Banco <b@banco.com>", subject: "Seu boleto", snippet: "Vence dia 20", date: "" }];
  const connect = () => ({ services: ["gmail"], creds: {} } as any);
  await sched.checkEmail(async () => mail, connect);
  await new Promise((res) => setTimeout(res, 10));
  await sched.checkEmail(async () => mail, connect);   // the same e-mail again: not twice
  await new Promise((res) => setTimeout(res, 10));
  assert.equal(launched.length, 1);
  const msg = store.all("messages").find((m) => m.payload?.routine_id === r.id)!;
  assert.match(routinePrompt(msg.payload, msg.body)!, /chegou um e-mail no Gmail[\s\S]*subject: Seu boleto[\s\S]*Anote o valor\./);
});

test("a routine on the Mac's apps records the steps when it goes well; the next run replays them first", async () => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { store, bot, runs, scheduler } = setup();
  void scheduler;
  store.insert("connectors", { kind: "mcp", provider: "mac-apps", display_name: "Apps do Mac", url: null, status: "connected", approval: "auto", catalog_id: "mac-apps",
    config: { transport: "stdio", command: "/Users/x/.local/bin/cua-driver", args: ["mcp"] } } as never);
  createRoutine(store, bot, { name: "Exportar", cron: "0 9 * * *", instructions: "Exporte o projeto no Premiere." });
  const r = store.all("routines")[0];
  const test1 = () => store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: new Date().toISOString(), is_test: true, status: "queued", summary: null } as never);
  test1();
  await new Promise((ok) => setTimeout(ok, 5));
  const first = store.get("messages", runs[0].trigger_message_id!)!;
  const dir = first.payload.routine_record as string;
  assert.match(routinePrompt(first.payload, first.body)!, /start_recording com output_dir=/);
  assert.doesNotMatch(routinePrompt(first.payload, first.body)!, /replay_trajectory/);
  // It worked and left a step recorded.
  mkdirSync(`${dir}/turn-00001`, { recursive: true }); writeFileSync(`${dir}/turn-00001/action.json`, "{}");
  store.update("runs", runs[0].id, { status: "done" });
  assert.equal(store.get("routines", r.id)!.trigger_config?.replay, dir);
  test1();
  await new Promise((ok) => setTimeout(ok, 5));
  const second = store.get("messages", runs[1].trigger_message_id!)!;
  assert.equal(second.payload.routine_replay, dir);
  assert.match(routinePrompt(second.payload, second.body)!, /replay_trajectory com dir=/);
});

test("without the Mac's apps, a routine says nothing about recording", async () => {
  const { store, bot, runs } = setup();
  createRoutine(store, bot, { name: "Resumo", cron: "0 9 * * *", instructions: "Resuma." });
  const r = store.all("routines")[0];
  store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: new Date().toISOString(), is_test: true, status: "queued", summary: null } as never);
  await new Promise((ok) => setTimeout(ok, 5));
  const m = store.get("messages", runs[0].trigger_message_id!)!;
  assert.equal(m.payload.routine_record, undefined);
  assert.doesNotMatch(routinePrompt(m.payload, m.body)!, /start_recording/);
});

test("a routine the Bot creates shows as a line in the chat: 'Rotina criada · name · when'", async () => {
  const { cronWords, createRoutineInChat } = await import("../src/routines.ts");
  assert.equal(cronWords("0 8 * * 1"), "toda segunda às 8h");
  assert.equal(cronWords("30 9 * * 1-5"), "todo dia útil às 9h30");
  assert.equal(cronWords("0 7 * * *"), "todo dia às 7h");
  assert.equal(cronWords("*/15 * * * *"), null);
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Rafa", label: null, description: "" } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  createRoutineInChat(store, bot, conv.id, { name: "Q4 forecast", cron: "0 8 * * 1", timezone: "America/Sao_Paulo", instructions: "atualiza a página" });
  const line = store.all("messages").find((m) => m.kind === "status" && m.payload?.routine_created);
  assert.equal(line?.body, "Rotina criada · Q4 forecast · toda segunda às 8h");
  assert.equal(line?.conversation_id, conv.id);
});

test("a routine's webhook address is the site's, never the Supabase project's (Pessoa3, 26/10)", () => {
  assert.equal(hookURL("r1"), "https://updates.example.invalid/hook/github-hook?r=r1");
  assert.equal(hookURL("r2", "slack"), "https://updates.example.invalid/hook/slack-hook?r=r2");
});
