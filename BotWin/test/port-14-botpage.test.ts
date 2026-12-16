// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's page (BotKitUI BotPage.swift, BotMac BotPage.swift and BotOverviewData.swift, Alex 12/11): the tabs and
// "Mais", each task's chip, the one bar that saves name, role and instructions, what Visão geral shows and Memória's
// groups. No network, no .env.local, nothing of this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AppState } from "../src/renderer/lib/store.ts";
import type { BotRow, Conversation, MessageRow, RunRow, RoutineRow, EngineInfo, ConnectorRow } from "../src/renderer/lib/models.ts";

const g = globalThis as Record<string, unknown>;
g.window ??= { bots: { platform: "win32", invoke: async () => null, on: () => () => {} }, addEventListener: () => {}, removeEventListener: () => {} };
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
const P = await import("../src/renderer/lib/botPage.ts");

const NOW = new Date("2026-11-14T15:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

const bot = (o: Partial<BotRow> = {}): BotRow => ({
  id: "b1", name: "Bento", label: "Pesquisa", description: "Cuida da caixa de entrada.", avatar_seed: "s", avatar_url: null, model: null,
  pinned: false, hidden: false, created_at: ago(1000), ...o,
});
const conv = (o: Partial<Conversation>): Conversation => ({
  id: "c", kind: "direct", title: null, last_message_at: null, last_read_at: null, draft: "", created_at: ago(500), bot_ids: ["b1"], ...o,
});
const msg = (o: Partial<MessageRow>): MessageRow => ({
  id: "m", conversation_id: "d1", author_kind: "bot", author_bot_id: "b1", kind: "text", body: "", payload: {}, status: "done",
  thread_parent_id: null, client_id: null, created_at: ago(5), ...o,
});
const run = (o: Partial<RunRow>): RunRow => ({
  id: "r", bot_id: "b1", conversation_id: "d1", model: "x", intro: false, status: "done", started_at: null, created_at: ago(10), ...o,
});
const state = (o: Partial<AppState> = {}): AppState => ({
  bots: { b1: bot() }, conversations: { d1: conv({ id: "d1" }) }, messages: {}, questions: {}, approvals: {}, runs: {}, routines: {},
  connectors: {}, health: null, localExecution: "always_ask", ...o,
} as unknown as AppState);

// ── tabs ────────────────────────────────────────────────────────────────────

test("four fixed tabs and Mais with Biblioteca, Computador and Acesso; old tabs still open", () => {
  assert.deepEqual(P.PAGE_TABS.map((t) => t.title), ["Visão geral", "Instruções", "Memória", "Atividade"]);
  assert.deepEqual(P.PAGE_MORE.map((t) => t.title), ["Biblioteca", "Computador", "Acesso"]);
  assert.equal(P.pageTab("files"), "files", "the store's old Biblioteca");
  assert.equal(P.pageTab("computer"), "computer");
  assert.equal(P.pageTab("activity"), "activity");
  assert.equal(P.pageTab("whatever"), "info");
  assert.equal(P.pageTab(null), "info");
});

test("narrower: at ease, then sharing, then Atividade folds into Mais first, then sliding (BotPageTabs)", () => {
  const l = P.tabLayouts();
  assert.equal(l.length, 3);
  assert.deepEqual([l[0].shared, l[1].shared, l[2].shared], [false, true, true]);
  assert.deepEqual(l[2].shown.map((t) => t.id), ["info", "instructions", "memory"]);
  assert.deepEqual(l[2].more.map((t) => t.id), ["activity", "files", "computer", "access"]);
  assert.equal(l[2].more[0].icon, "list.bullet.rectangle");
  assert.equal(P.pickLayout([420, 360, 300], 500), 0);
  assert.equal(P.pickLayout([420, 360, 300], 380), 1);
  assert.equal(P.pickLayout([420, 360, 300], 320), 2);
  assert.equal(P.pickLayout([420, 360, 300], 250), 3, "none fits: the first slides sideways");
  assert.equal(P.pickLayout([420, 360, 300], 0), 0, "not measured yet");
});

test("Mais says the name of the page of Mais that's open", () => {
  assert.equal(P.moreTitle(P.PAGE_MORE, "computer"), "Computador");
  assert.equal(P.moreTitle(P.PAGE_MORE, "info"), "Mais");
});

// ── chips ───────────────────────────────────────────────────────────────────

test("each task's state as a word and an icon (WorkState.chip)", () => {
  const chip = (s: string) => P.workChip(P.workState(s));
  assert.deepEqual(chip("running"), { text: "Trabalhando", symbol: "circle.dashed", tone: "working" });
  assert.equal(chip("waiting_user").text, "Esperando você");
  assert.equal(chip("queued").text, "Na fila");
  assert.equal(chip("done").text, "Feito");
  assert.equal(chip("error").text, "Falhou");
  assert.equal(chip("cancelled").text, "Parado");
  assert.equal(P.workChip({ kind: "scheduled", next: "amanhã 9:00" }).text, "amanhã 9:00");
  assert.equal(P.workChip({ kind: "scheduled", next: null }).text, "Ligada");
  assert.equal(P.workChip({ kind: "off" }).text, "Pausada");
  assert.equal(P.chipInk("failed"), "var(--danger)");
  assert.equal(P.chipInk("quiet"), "var(--text-muted)");
});

// ── the save bar ────────────────────────────────────────────────────────────

test("the bar counts what changed and says it: short text from and to, long text in words (SaveBar.describe)", () => {
  assert.equal(P.changesLabel(1), "1 alteração");
  assert.equal(P.changesLabel(3), "3 alterações");
  assert.equal(P.changesUnsaved(2), "2 alterações sem salvar");
  assert.equal(P.describeChange("Bento", "Bento Silva"), "de “Bento” para “Bento Silva”");
  assert.equal(P.describeChange("", "Pesquisa"), "de vazio para “Pesquisa”");
  assert.equal(P.describeChange("curto", "uma linha\noutra linha"), "Editadas, agora com 4 palavras");
  assert.equal(P.describeChange("x".repeat(50), "palavra"), "Editadas, agora com 1 palavra");
  assert.equal(P.describeChange("x".repeat(50), ""), "Apagadas");
});

test("untouched or typed back as it was is no change; an emptied name isn't one either", () => {
  const b = bot();
  assert.deepEqual(P.draftChanges(b, {}), []);
  assert.deepEqual(P.draftChanges(b, { name: "  Bento ", role: "Pesquisa", description: b.description }), []);
  assert.deepEqual(P.draftChanges(b, { name: "   " }), []);
  const c = P.draftChanges(b, { name: "Bento Silva", role: "", description: "Nova" });
  assert.deepEqual(c.map((x) => x.title), ["Nome", "Cargo", "Instruções"]);
  assert.equal(c[1].detail, "de “Pesquisa” para vazio");
  assert.deepEqual(P.draftChanges(bot({ label: null }), { role: "" }), [], "no role and an empty one are the same");
});

test("Salvar writes only what changed, the name up to 60 and the role up to 40; past the limit it waits", () => {
  const b = bot();
  assert.deepEqual(P.savePlan(b, { name: "Bento" }), { name: null, label: null, description: null });
  const long = P.savePlan(b, { name: "N".repeat(80), role: "  R ".repeat(30) });
  assert.equal(long.name?.length, 60);
  assert.equal([...(long.label ?? "")].length, 40);
  assert.deepEqual(P.savePlan(b, { description: "Outra coisa" }).description, "Outra coisa");
  assert.equal(P.draftProblem({ description: "x".repeat(P.JOB_LIMIT) }), null);
  assert.equal(P.draftProblem({ description: "x".repeat(P.JOB_LIMIT + 1) }), "As instruções passaram de 20.000 caracteres");
  assert.equal(P.jobCount(1234), "1.234 de 20.000");
});

// ── Visão geral ─────────────────────────────────────────────────────────────

test("Esperando você: this Bot's questions and approvals, newest first, with where and when", () => {
  const s = state({
    conversations: { d1: conv({ id: "d1" }), t1: conv({ id: "t1", kind: "group", title: "Lançamento", bot_ids: ["b1", "b2"] }) },
    messages: {
      q1: msg({ id: "q1", kind: "question", body: "Mando o relatório\nhoje?", created_at: ago(30) }),
      a1: msg({ id: "a1", kind: "approval", body: "", conversation_id: "t1", created_at: ago(2) }),
      q2: msg({ id: "q2", kind: "question", body: "De outro Bot", author_bot_id: "b2" }),
    },
    questions: { x: { id: "x", message_id: "q1", bot_id: "b1", prompt: "", options: [], allow_custom: true, answer: null, status: "open" },
      y: { id: "y", message_id: "q2", bot_id: "b2", prompt: "", options: [], allow_custom: true, answer: null, status: "open" } },
    approvals: { z: { id: "z", message_id: "a1", bot_id: "b1", kind: "shell", summary: "", payload: {}, status: "pending" } },
  } as never);
  const w = P.overviewWaiting(s, "b1", NOW.getTime());
  assert.deepEqual(w.map((x) => x.id), ["a1", "q1"]);
  assert.equal(w[0].title, "Pede sua aprovação", "no text: the kind");
  assert.match(w[0].detail ?? "", /^Pede sua aprovação em Lançamento · /);
  assert.equal(w[0].symbol, "checkmark.shield");
  assert.equal(w[1].title, "Mando o relatório hoje?");
  assert.match(w[1].detail ?? "", /^Pergunta · /);
});

test("the brain in a line: engine without its parenthesis, model and effort; nothing picked is Automático", () => {
  const engine: EngineInfo = { id: "cli:codex", kind: "cli", label: "Codex (ChatGPT)", models: [{ id: "gpt-6", label: "GPT-6" }], accounts: [{ id: "w", label: "Trabalho" }] };
  const s = state({ health: { ok: true, version: "1", model: "cli:codex", providers: [], engines: [engine] } } as never);
  assert.equal(P.overviewBrain(s, bot()), "Automático");
  assert.equal(P.overviewBrain(s, bot({ model: "cli:codex#gpt-6:high" })), "Codex · GPT-6 · Alto");
  assert.equal(P.overviewBrain(s, bot({ model: "cli:codex" })), "Codex");
  assert.equal(P.overviewBrain(s, bot({ model: "cli:gone#m1" })), "cli:gone · m1", "an engine this PC doesn't have");
  const how = P.overviewHow(s, bot({ model: "cli:codex#gpt-6~w" }), { host: "PC" });
  assert.deepEqual(how.map((f) => f.title), ["Computador", "Cérebro", "Conta", "Comandos no PC", "Apps conectados", "Onde trabalha"]);
  assert.equal(how.find((f) => f.id === "account")?.value, "Trabalho");
  assert.equal(how.find((f) => f.id === "files")?.opens, false);
});

test("Como trabalha: the computer from its work, commands' mode, the apps it uses, logins only when known", () => {
  const apps = {
    a: { id: "a", status: "connected", config: {} }, b: { id: "b", status: "connected", config: { off_for: ["b1"] } }, c: { id: "c", status: "error", config: {} },
  } as unknown as Record<string, ConnectorRow>;
  const s = state({ connectors: apps, localExecution: "auto_review", runs: { r1: run({ id: "r1", status: "running" }) } } as never);
  const how = P.overviewHow(s, bot(), { logins: 2, host: "PC" });
  assert.equal(how.find((f) => f.id === "computer")?.value, "Trabalhando");
  assert.equal(how.find((f) => f.id === "brain"), undefined, "no engines and no brain picked");
  assert.equal(how.find((f) => f.id === "browser")?.value, "2 logins salvos");
  assert.equal(how.find((f) => f.id === "commands")?.value, "Decidir por mim");
  assert.equal(how.find((f) => f.id === "apps")?.value, "1 de 2");
  assert.equal(P.overviewHow(state(), bot(), { computer: "Dormindo" })[0].value, "Dormindo");
  assert.equal(P.overviewHow(state(), bot()).find((f) => f.id === "apps")?.value, "Nenhum");
  assert.equal(P.overviewComputer(state({ health: { model: "offline" } } as never), "b1"), "Desligado");
  assert.equal(P.overviewComputer(state({ runs: { r: run({ status: "waiting_user" }) } } as never), "b1"), "Esperando você");
  assert.equal(P.overviewComputer(state(), "b1"), "Livre");
});

test("Com quem: its teams and folders, latest first, with its part there", () => {
  const s = state({ conversations: {
    d1: conv({ id: "d1" }),
    t1: conv({ id: "t1", kind: "group", title: "Lançamento", bot_ids: ["b1", "b2"], leader_bot_id: "b1", last_message_at: ago(60) }),
    t2: conv({ id: "t2", kind: "group", title: null, bot_ids: ["b2", "b1"], team: { roles: { b1: " Revisor " } }, last_message_at: ago(1) }),
    f1: conv({ id: "f1", kind: "group", title: "Casa", bot_ids: ["b1"], team: { folder: true } }),
    t3: conv({ id: "t3", kind: "group", title: "Outra", bot_ids: ["b2"] }),
  } } as never);
  const teams = P.overviewTeams(s, "b1");
  assert.deepEqual(teams.map((t) => t.id), ["t2", "t1", "f1"]);
  assert.deepEqual(teams.map((t) => t.title), ["Equipe", "Lançamento", "Casa"]);
  assert.deepEqual(teams.map((t) => t.value), ["Revisor", "Coordena", null]);
  assert.deepEqual(teams.map((t) => t.symbol), ["person.3", "person.3", "folder"]);
});

test("Trabalho recente: its latest tasks with their state, then routines that are on, filling up to one more", () => {
  const routine = (o: Partial<RoutineRow>): RoutineRow => ({ id: "x", bot_id: "b1", name: "Resumo", cron: "0 9 * * *", timezone: "America/Sao_Paulo", instructions: "",
    enabled: true, next_run_at: new Date(NOW.getTime() + 3600_000).toISOString(), last_run_at: null, created_at: ago(900), ...o });
  const s = state({
    messages: { u1: msg({ id: "u1", author_kind: "user", author_bot_id: null, body: "Faz o\nrelatório" }) },
    runs: {
      r1: run({ id: "r1", status: "error", trigger_message_id: "u1", created_at: ago(20), finished_at: ago(19) }),
      r2: run({ id: "r2", status: "running", created_at: ago(3) }),
      intro: run({ id: "intro", intro: true, created_at: ago(1) }),
      other: run({ id: "other", bot_id: "b2", created_at: ago(1) }),
    },
    routines: { o1: routine({ id: "o1" }), o2: routine({ id: "o2", name: "Desligada", enabled: false }), o3: routine({ id: "o3", name: "Sem data", next_run_at: null }) },
  } as never);
  const w = P.overviewWork(s, "b1", 5, NOW);
  assert.deepEqual(w.map((x) => x.id), ["r2", "r1", "routine:o1"]);
  assert.equal(w[1].title, "Faz o relatório");
  assert.match(w[1].detail ?? "", /^Sua mensagem · /);
  assert.equal(P.workChip(w[1].state).text, "Falhou");
  assert.equal(w[2].state.kind, "scheduled");
  assert.equal(w[2].detail, "Rotina");
  assert.deepEqual(P.overviewWork(s, "b1", 1, NOW).map((x) => x.id), ["r2", "routine:o1"], "room for one routine past the tasks");
  const all = P.botOverview(s, s.bots.b1, {}, NOW);
  assert.equal(all.name, "Bento");
  assert.equal(all.does, "Cuida da caixa de entrada.");
});

test("a row of Como trabalha takes you to its tab, to Apps, or to the team's chat", () => {
  assert.deepEqual(P.factTarget("computer"), { tab: "computer" });
  assert.deepEqual(P.factTarget("brain"), { tab: "instructions" });
  assert.deepEqual(P.factTarget("account"), { tab: "instructions" });
  assert.deepEqual(P.factTarget("commands"), { tab: "access" });
  assert.deepEqual(P.factTarget("apps"), { apps: true });
  assert.equal(P.factTarget("files"), null);
  assert.deepEqual(P.factTarget("t1"), { chat: "t1" });
  assert.equal(P.noTeamsLine("Bento"), "Bento ainda não está em nenhuma equipe. Equipes juntam Bots numa conversa só.");
  assert.equal(P.ago(ago(0.5), NOW.getTime()), "agora");
});

// ── Memória ─────────────────────────────────────────────────────────────────

test("memory grouped as lessons, preferences and facts, summaries; an edited lesson stays one", () => {
  const list = [
    { kind: "fact" as const, text: "Mora em Curitiba" },
    { kind: "summary" as const, text: "Fez o relatório" },
    { kind: "preference" as const, text: "Lição: não mandar sem perguntar" },
    { kind: "preference" as const, text: "Prefere respostas curtas" },
  ];
  const groups = P.memoryGroups(list);
  assert.deepEqual(groups.map((x) => x.title), ["Lições", "Preferências e fatos", "Resumos de trabalho"]);
  assert.deepEqual(groups[1].items.map((m) => m.text), ["Mora em Curitiba", "Prefere respostas curtas"]);
  assert.deepEqual(P.memoryGroups([list[0]]).map((x) => x.title), ["Preferências e fatos"], "empty groups don't show");
  assert.equal(P.editedMemory(list[2], "  perguntar antes \n de mandar "), "Lição: perguntar antes de mandar");
  assert.equal(P.editedMemory(list[0], "Mora em Olinda"), "Mora em Olinda");
  assert.equal(P.editedMemory(list[0], "   "), null);
});
