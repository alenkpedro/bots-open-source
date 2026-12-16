// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 14/11 port's pure parts: "Esperando você" as the iPhone's Atividade (lib/waitingCenter.ts, against
// WaitingCenter.swift / RequestQueue.swift), Ctrl+K before you type (lib/searchExtra.ts, SearchPalette.swift), voice
// recordings out of file lists (FileRow.isVoiceMessage), the database's English in Portuguese (lib/dbWords.ts,
// AppModel.friendly), every ready brain in "Plano dos cérebros" (BrainMenu.swift PlansList) and the system font as the
// default (BotFont). No network, no .env.local, nothing of this computer.
import { test } from "node:test";
import assert from "node:assert/strict";

const g = globalThis as Record<string, any>;
const store = new Map<string, string>();
g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };

const W = await import("../src/renderer/lib/waitingCenter.ts");
const Search = await import("../src/renderer/lib/searchExtra.ts");
const { isVoiceMessage } = await import("../src/renderer/lib/panelExtra.ts");
const DB = await import("../src/renderer/lib/dbWords.ts");
const Plans = await import("../src/renderer/screens/settings/plans.ts");
const Theme = await import("../src/renderer/lib/theme.ts");
import type { RunRow, EngineInfo, Conversation } from "../src/renderer/lib/models.ts";

const run = (o: Partial<RunRow> & { id: string; at: string }): RunRow => ({
  bot_id: "kirk", conversation_id: "c1", model: "", intro: false, status: "done", started_at: null, finished_at: o.at, created_at: o.at, ...o,
} as RunRow);

test("a request's age: agora, minutes, hours, then the date (AppModel.ago)", () => {
  const now = Date.parse("2026-11-14T15:00:00Z");
  assert.equal(W.requestAgo("2026-11-14T14:59:30Z", now), "agora");
  assert.equal(W.requestAgo("2026-11-14T14:54:00Z", now), "há 6 min");
  assert.equal(W.requestAgo("2026-11-14T12:30:00Z", now), "há 2 h");
  assert.match(W.requestAgo("2026-11-10T12:00:00Z", now), /^10 de nov/);
});

test("the kind as a tag: a password and money are their own (AppModel.requestTag)", () => {
  assert.deepEqual(W.requestTag("question", {}), { text: "Pergunta", symbol: "bubble.left.fill", tone: "accent" });
  assert.equal(W.requestTag("takeover", {}).text, "Computador");
  assert.equal(W.requestTag("approval", { floor: "credentials" }).text, "Senha");
  assert.equal(W.requestTag("approval", { floor: "money" }).symbol, "creditcard.fill");
  assert.equal(W.requestTag("approval", { floor: "account_deletion" }).text, "Apagar conta");
  assert.deepEqual(W.requestTag("approval", {}), { text: "Permissão", symbol: "checkmark.shield.fill", tone: "warning" });
});

test("why the Bot asks, else what the card can't hold (WaitingCard.context)", () => {
  assert.equal(W.requestContext({ brief: "  Para o relatório  ", kind: "approval" }), "Para o relatório");
  assert.equal(W.requestContext({ kind: "question", options: 9 }), "São 9 opções: escolha na conversa.");
  assert.equal(W.requestContext({ kind: "question", options: 3, multiple: true }), "Marque quantas quiser.");
  assert.equal(W.requestContext({ kind: "question", options: 3 }), null);
  assert.equal(W.requestContext({ kind: "takeover" }), "Precisa das suas mãos no computador para seguir.");
  assert.equal(W.INLINE_OPTIONS, 6);
});

test("options: one answer or several, and what Responder sends joined by \"; \"", () => {
  assert.deepEqual(W.pickOption([], "A", false), ["A"]);
  assert.deepEqual(W.pickOption(["A"], "B", false), ["B"]);
  assert.deepEqual(W.pickOption(["A"], "A", false), []);
  assert.deepEqual(W.pickOption(["A"], "B", true), ["A", "B"]);
  assert.deepEqual(W.pickOption(["A", "B"], "A", true), ["B"]);
  assert.equal(W.answerText(["A", "B"], "  e mais isso "), "A; B; e mais isso");
  assert.equal(W.answerText([], "   "), "");
});

test("a channel's name as the list writes it (ChannelName.display)", () => {
  assert.equal(W.channelDisplay("Projeto Novo!"), "projeto-novo");
  assert.equal(W.channelDisplay("Lançamento  da  Página"), "lançamento-da-página");
});

test("Trabalho recente: the week by day, newest first, one line for the same Bot, chat and state in a row", () => {
  const now = new Date(2026, 10, 14, 18, 0);
  const iso = (d: number, h: number) => new Date(2026, 10, d, h, 0).toISOString();
  const runs = [
    run({ id: "a", at: iso(14, 10), status: "queued", finished_at: null, started_at: null }),
    run({ id: "b", at: iso(14, 9), status: "queued", finished_at: null, started_at: null }),
    run({ id: "c", at: iso(14, 8), status: "done" }),
    run({ id: "d", at: iso(13, 20), status: "error" }),
    run({ id: "e", at: iso(11, 12), status: "done", bot_id: "lupa" }),
    run({ id: "hello", at: iso(14, 11), intro: true }),
    run({ id: "gone", at: iso(14, 12), bot_id: "deleted" }),
    run({ id: "old", at: iso(1, 12) }),
  ];
  const days = W.workDays(runs, (id) => id !== "deleted", now);
  assert.deepEqual(days.map((d) => d.title.split(",")[0]), ["Hoje", "Ontem", "Quarta-feira"]);
  assert.deepEqual(days[0].items.map((i) => [i.run.id, i.count]), [["a", 2], ["c", 1]]);
  assert.deepEqual(W.workDays(runs, (id) => id !== "deleted", now, 2).flatMap((d) => d.items).map((i) => i.count), [2]);
});

test("a piece of work in words: doing, said, or how it ended (WorkRow)", () => {
  assert.deepEqual(W.workLine({ status: "running", count: 1, said: null, activity: "lendo o roteiro" }), { text: "Lendo o roteiro", tone: "success" });
  assert.equal(W.workLine({ status: "running", count: 1, said: null, activity: null }).text, "Trabalhando");
  assert.equal(W.workLine({ status: "queued", count: 3, said: null, activity: null }).text, "3 tarefas na fila");
  assert.equal(W.workLine({ status: "queued", count: 1, said: null, activity: null }).text, "Na fila");
  assert.equal(W.workLine({ status: "done", count: 1, said: "Pronto, mandei.", activity: null }).text, "Pronto, mandei.");
  assert.equal(W.workLine({ status: "done", count: 1, said: null, activity: null }).text, "Terminou");
  assert.deepEqual(W.workLine({ status: "error", count: 1, said: null, activity: null }), { text: "Não conseguiu terminar", tone: "danger" });
  assert.equal(W.workLine({ status: "cancelled", count: 1, said: null, activity: null }).text, "Parou antes de terminar");
});

test("recent searches: newest first, ten at most, the same in other case moves up, one letter isn't one", () => {
  let list: string[] = [];
  for (const q of ["roteiro", "x", "Contrato", "ROTEIRO "]) list = Search.rememberSearch(list, q);
  assert.deepEqual(list, ["ROTEIRO", "Contrato"]);
  for (let i = 0; i < 12; i++) list = Search.rememberSearch(list, `busca ${i}`);
  assert.equal(list.length, 10);
  assert.equal(list[0], "busca 11");
  Search.saveRecentSearch("planilha");
  Search.saveRecentSearch("relatório");
  assert.deepEqual(Search.loadRecentSearches(), ["relatório", "planilha"]);
});

test("voice recordings stay in their chat, not in file lists (FileRow.isVoiceMessage)", () => {
  assert.equal(isVoiceMessage({ name: "Mensagem de voz 2026-11-14 09.05.33.wav", mime: "audio/wav" }), true);
  assert.equal(isVoiceMessage({ name: "Mensagem de voz 2026-11-14 09.05.33.m4a", mime: "application/octet-stream" }), true);
  assert.equal(isVoiceMessage({ name: "Mensagem de voz.pdf", mime: "application/pdf" }), false);
  assert.equal(isVoiceMessage({ name: "podcast.mp3", mime: "audio/mpeg" }), false);
  const files = [
    { id: "1", name: "Mensagem de voz 1.wav", mime: "audio/wav", created_at: "2026-11-14T10:00:00Z" },
    { id: "2", name: "roteiro.pdf", mime: "application/pdf", created_at: "2026-11-14T09:00:00Z" },
    { id: "3", name: "capa.png", mime: "image/png", created_at: "2026-11-13T09:00:00Z" },
  ] as never[];
  assert.deepEqual(Search.recentFiles(files).map((f: { id: string }) => f.id), ["2", "3"]);
});

test("recent chats: read last first, then the latest to move; folders and team containers aside", () => {
  const c = (id: string, read: string | null, moved: string | null, team?: object) =>
    ({ conversation: { id, kind: "group", last_read_at: read, last_message_at: moved, team } as unknown as Conversation });
  const items = [c("a", "2026-11-14T08:00:00Z", null), c("b", "2026-11-14T09:00:00Z", null), c("c", null, "2026-11-14T10:00:00Z"),
    c("d", null, "2026-11-14T11:00:00Z"), c("folder", "2026-11-14T12:00:00Z", null, { folder: true })];
  assert.deepEqual(Search.recentChats(items).map((i) => i.conversation.id), ["b", "a", "d", "c"]);
  assert.equal(Search.recentChats(items, 2).length, 2);
});

test("the database's English said in Portuguese, the more specific first (AppModel.friendly)", () => {
  assert.equal(DB.friendlyError(new Error("question not found or already closed")), "Essa pergunta já tinha sido respondida ou fechada.");
  assert.equal(DB.friendlyError({ message: "only the owner decides this one" }), "Só o dono decide este pedido.");
  assert.equal(DB.friendlyError({ message: "only the owner" }), "Só o dono pode fazer isso.");
  assert.equal(DB.friendlyError({ message: "x", details: "not your Bot" }), "Esse Bot não é seu.");
  assert.equal(DB.friendlyError(new Error("Sem conexão")), "Sem conexão");
  assert.equal(DB.closedQuestion({ message: "question not found or already closed" }), true);
  assert.equal(DB.closedQuestion(new Error("approval not found or already decided")), false);
});

test("Plano dos cérebros: every ready agent CLI, read ones first, the others with why (PlansList.rows)", () => {
  const e = (o: Partial<EngineInfo>): EngineInfo => ({ id: "cli:x", kind: "cli", label: "X", ...o });
  const engines = [
    e({ id: "cli:claude", label: "Claude Code (Anthropic)" }),
    e({ id: "cli:codex", label: "Codex", accounts: [{ id: "w", label: "Trabalho" }],
      limits: [{ account: "w", windows: [{ kind: "5h", used: 40, resets_at: null }] }, { account: "p", windows: [] }] }),
    e({ id: "cli:gemini", label: "Gemini", ready: false }),
    e({ id: "vm:deepseek", label: "DeepSeek" }),
    e({ id: "api:openai", kind: "api", label: "OpenAI" }),
  ];
  const rows = Plans.planRows(engines);
  assert.deepEqual(rows.map((r) => [r.engine.id, !!r.limits]), [["cli:codex", true], ["cli:claude", false]]);
  assert.equal(Plans.planName(rows[0].engine, rows[0].limits), "Codex · Trabalho");
  assert.equal(Plans.planName(rows[1].engine, null), "Claude Code");
  assert.equal(Plans.planMissing(rows[1].engine), "Aparece na próxima vez que um Bot usar o Claude.");
  assert.equal(Plans.planMissing(e({ id: "cli:other" })), "O Bots ainda não lê o uso deste cérebro.");
});

test("the system's font is the default; a saved Inter moves to it once (BotFont)", () => {
  assert.equal(Theme.DEFAULT_FONT, "standard");
  assert.equal(Theme.FONTS[0].id, "standard");
  assert.equal(Theme.movedFont("inter", false), "standard");
  assert.equal(Theme.movedFont("inter", true), null);
  assert.equal(Theme.movedFont("serif", false), null);
});
