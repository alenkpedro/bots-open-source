// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { announcesWork, whatWentWrong } from "../src/agent.ts";

test("a reply that only announces work is caught", () => {
  for (const t of ["Vou buscar os arquivos agora.", "Já vou ler o roteiro…", "Certo. Agora vou abrir o projeto no After Effects.", "Let me check the folder.", "Deixa eu procurar isso:"]) {
    assert.equal(announcesWork(t), true, t);
  }
});

test("a reply with a result, or a question, is not", () => {
  for (const t of ["Achei 3 arquivos: a.mp4, b.mp4 e c.mp4.", "Posso mandar a lista para o Kirk agora?", "Pronto, o render terminou.", ""]) {
    assert.equal(announcesWork(t), false, t);
  }
});

test("a killed engine (exit 137) says so", () => {
  assert.match(whatWentWrong("Command failed with exit code 137", "cli:antigravity"), /encerrado pelo sistema/);
});

import { parseTextCommand } from "../src/agent.ts";

test("text commands: reminders and handoffs", () => {
  const now = new Date("2026-10-16T14:00:00Z"); // 11:00 in São Paulo
  const rel = parseTextCommand("/lembrar em 10 min: conferir o download", now, "America/Sao_Paulo");
  assert.deepEqual(rel && rel.kind === "remind" && [rel.minutes, rel.what], [10, "conferir o download"]);
  const abs = parseTextCommand("/lembrar às 15:00: ver o render", now, "America/Sao_Paulo");
  assert.equal(abs && abs.kind === "remind" && abs.at, "2026-10-16T18:00:00.000Z");
  const past = parseTextCommand("/lembrar às 9h: bom dia", now, "America/Sao_Paulo");
  assert.equal(past && past.kind === "remind" && past.at, "2026-10-17T12:00:00.000Z");
  const send = parseTextCommand("/mandar para @Montador: corta a intro", now, "America/Sao_Paulo");
  assert.deepEqual(send, { kind: "send", to: "Montador", what: "corta a intro" });
  assert.equal(parseTextCommand("Vou lembrar disso", now, "America/Sao_Paulo"), null);
});

test("/computador: runs a command on the Bots' computer", () => {
  assert.deepEqual(parseTextCommand("/computador: wget -q https://exemplo.com/a.zip", new Date(), "UTC"), { kind: "shell", command: "wget -q https://exemplo.com/a.zip" });
});

import { agyToolsAllowed } from "../src/cli-agent.ts";
import { writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("Antigravity uses the Bots' tools only once the user allowed them", () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-"));
  const f = join(dir, "settings.json");
  writeFileSync(f, JSON.stringify({ permissions: { allow: ["command(ls)"] } }));
  assert.equal(agyToolsAllowed(f), false);
  writeFileSync(f, JSON.stringify({ permissions: { allow: ["command(ls)", "mcp(bots/*)", "mcp(bots_browser/*)"] } }));
  assert.equal(agyToolsAllowed(f), true);
  assert.equal(agyToolsAllowed(join(dir, "missing.json")), false);
});

test("a script it started and left running is checked back later, not carried on at once (Theo, 19/10; Pessoa1, 22/10)", async () => {
  const { leftRunning } = await import("../src/agent.ts");
  const theo = "Começou! O script está rodando por 30 segundos, scrollando a página e clicando em todos os Follow. Vai ser bem mais que 49 dessa vez.";
  assert.equal(announcesWork(theo), false);
  assert.equal(leftRunning(theo), true);
  assert.equal(leftRunning("O render está rodando em segundo plano; te aviso quando terminar."), true);
  assert.equal(leftRunning("Pronto! Atualizei a bio e o banner."), false);
});

test("carrying on by itself doesn't stop and redo the turn that just ended (the same message, not a new one)", async () => {
  const { MockLanguageModelV4, simulateReadableStream } = await import("ai/test");
  const { Agent } = await import("../src/agent.ts");
  const { Store } = await import("../src/store.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Chefe", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false, onboarding_step: "done" } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const replies = ["Vou buscar os arquivos agora.", "Achei 3 arquivos: a.mp4, b.mp4 e c.mp4."];
  let call = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const text = replies[Math.min(call++, replies.length - 1)];
      await new Promise((r) => setTimeout(r, 20));
      return { stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" },
        { type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: "stop", raw: "stop" } }] as never[], chunkDelayInMs: 0 }) };
    },
  });
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-keep-")), modelOverride: model });
  agent.start();
  const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "quais arquivos tem na pasta?", payload: {}, status: "done", client_id: null } as never) as any;
  agent.enqueue(bot.id, conv.id, m);
  for (let i = 0; i < 150 && (store.all("runs").length < 2 || store.all("runs").some((r) => ["queued", "running"].includes(r.status))); i++) await new Promise((r) => setTimeout(r, 20));
  const runs = store.all("runs").filter((r) => r.trigger_message_id === m.id);
  assert.deepEqual(runs.map((r) => r.status), ["done", "done"], "the first turn ends as done, not cancelled by its own continuation");
  const said = store.all("messages").filter((x) => x.author_kind === "bot" && x.kind === "text").map((x) => x.body);
  assert.deepEqual(said, replies, "each said once");
});

test("a session isn't resumed forever: a chat quiet for an hour, a session past 150 thousand tokens or a routine starts fresh", async () => {
  const { sessionWornOut } = await import("../src/cli-agent.ts");
  const { Store } = await import("../src/store.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Edu", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const now = Date.parse("2026-10-20T15:00:00Z");
  const past = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "done", engine: "cli:claude",
    engine_session: "sess-1", finished_at: new Date(now - 30 * 60_000).toISOString() } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", engine: "cli:claude" } as never) as any;
  assert.equal(sessionWornOut(store, run, "sess-1", now, new Map([[past.id, 90_000]])), false, "half an hour ago, small: resume");
  assert.equal(sessionWornOut(store, run, "sess-1", now, new Map([[past.id, 730_000]])), true, "Edu's 730 thousand tokens: fresh");
  assert.equal(sessionWornOut(store, run, "sess-1", now + 4 * 3600_000, new Map()), true, "4 h later: fresh");
  assert.equal(sessionWornOut(store, run, "sess-1", now + 45 * 60_000, new Map()), true, "past the hour (30 min before plus 45): fresh");
  assert.equal(sessionWornOut(store, run, "sess-1", now, new Map([[past.id, 160_000]])), true, "160 thousand: fresh");
  const routine = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", engine: "cli:claude", routine_id: "r1" } as never) as any;
  assert.equal(sessionWornOut(store, routine, "sess-1", now, new Map([[past.id, 1_000]])), true, "a routine: fresh, even right after");
});

test("a long report that ends announcing what's next still counts (Kirk, 22/10)", () => {
  const kirk = "Ainda não, Alex. Das notas de edição fiz 13 até agora: as 7 primeiras, os jump cuts com troca de take em 00:29, 13:22 e 16:21, o punch-in em 05:17, o drone de 15:42, a #31 e a #8. Ainda falta isto: as notas de cena do Joel (#56 a #98), as do Harry, marcar no Frame.io as notas novas e avisar a Lívia, a Maya e o Caio quando eu fechar. A intro continua parada esperando você falar com o Max. Vou seguir agora pelas cenas do Joel, começando pela do Phil em 06:21.";
  assert.ok(kirk.length > 400);
  assert.equal(announcesWork(kirk), true);
  assert.equal(announcesWork("Fiz as 13 notas de edição, conferi uma por uma no Frame.io, mandei o resumo para a Lívia e marquei tudo como pronto no quadro da equipe; o arquivo final está em notas-50myths/v2/timeline.tsv com as marcações de tempo e os comentários de cada cena, prontos para você revisar quando quiser, sem pressa nenhuma."), false);
});

test("an ending in English with a curly apostrophe, or after Next/Now, is work it said it'd do (Owen, 22/10)", () => {
  assert.equal(announcesWork("The TV’s rule is short and easy to bring to Kotlin. I’ll check what the iOS knows about each addon subtitle and about the file that’s playing."), true);
  assert.equal(announcesWork("The fonts are in. Next, I’ll look at how the player’s panel builds that list."), true);
  assert.equal(announcesWork("Pronto. Em seguida vou ajustar o cartão de perfil."), true);
  assert.equal(announcesWork("All done: the seven fonts are in and the list is grouped by language."), false);
});

test("a reply that asks the user first and then says what it'll do waits for the answer (tester on Windows, 26/10)", () => {
  for (const t of ["Me conta a situação e a decisão que você está considerando. Vou te dar minha opinião pelo lado comercial.",
    "Claro, me conta a situação e qual decisão você está considerando. Vou te dar minha opinião com franqueza.",
    "Qual é a situação? Vou te dar minha opinião.", "Me manda o link da planilha. Vou conferir os números.", "Tell me which file it is. I'll open it."]) {
    assert.equal(announcesWork(t), false, t);
  }
  assert.equal(announcesWork("Achei a planilha que você me mandou. Vou conferir os números agora."), true, "what you sent before isn't a question");
});

test("in a team, one message to both Bots gets one answer from each, not a second one asking again (tester on Windows, 26/10)", async () => {
  const { MockLanguageModelV4, simulateReadableStream } = await import("ai/test");
  const { Agent } = await import("../src/agent.ts");
  const { Store } = await import("../src/store.ts");
  const store = new Store(null);
  const mk = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false, onboarding_step: "done" } as never) as any;
  const jao = mk("Jão"), atlas = mk("Atlas");
  const conv = store.insert("conversations", { kind: "group", title: "Time", bot_ids: [jao.id, atlas.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const reply = "Me conta a situação e a decisão que você está considerando. Vou te dar minha opinião pelo lado comercial.";
  const model = new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: reply }, { type: "text-end", id: "t" },
      { type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: "stop", raw: "stop" } }] as never[], chunkDelayInMs: 0 }) }),
  });
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-keep-team-")), modelOverride: model, triage: null });
  agent.start();
  const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "Preciso de uma opinião de vocês", payload: {}, status: "done", client_id: null } as never) as any;
  for (const b of [jao, atlas]) agent.enqueue(b.id, conv.id, m);
  const busy = () => store.all("runs").some((r) => ["queued", "running"].includes(r.status));
  for (let i = 0; i < 150 && busy(); i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 100));   // a continuation would be queued by now
  assert.equal(busy(), false);
  const said = (b: any) => store.all("messages").filter((x) => x.author_bot_id === b.id && x.kind === "text").length;
  assert.deepEqual([said(jao), said(atlas)], [1, 1], "each Bot answers once");
  assert.equal(store.all("runs").filter((r) => r.trigger_message_id === m.id).length, 2, "one run per Bot");
});
