// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 0.9.7 data layer's pure parts, against the Mac's rules (RoutineImport.swift, Usage.swift,
// BrainChoice in Models.swift, AppModel.alwaysRule / forEveryone / searchKey, Extras.activityPhrase).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRoutines, ROUTINE_TEMPLATE, RoutineImportError } from "../src/renderer/lib/routineImport.ts";
import { formatMoney, formatTokens, sumUsage, usageByBot, usageLabel, emptyUsage } from "../src/renderer/lib/usage.ts";
import { parseBrain, brainRaw, draftOpens, type ApprovalRow, type MessageRow } from "../src/renderer/lib/models.ts";
import { alwaysRule, forEveryone, searchKey, activityPhrase, ACTIVITY } from "../src/renderer/lib/rules.ts";

test("the routine template parses: a weekday cron and a one-off", () => {
  const items = parseRoutines(ROUTINE_TEMPLATE, "Europe/Lisbon");
  assert.equal(items.length, 2);
  assert.deepEqual({ ...items[0], at: null }, { name: "Resumo da manhã", instructions: items[0].instructions, cron: "0 8 * * 1-5", timezone: "America/Sao_Paulo", at: null });
  assert.equal(items[1].cron, "");
  assert.equal(items[1].at?.toISOString(), "2026-11-03T17:30:00.000Z");
  assert.equal(items[1].timezone, "Europe/Lisbon");
});

test("routine import says what's wrong, like the Mac", () => {
  assert.throws(() => parseRoutines("{"), (e: Error) => e instanceof RoutineImportError && e.message.startsWith("O arquivo não é um JSON válido"));
  assert.throws(() => parseRoutines("[]"), /Nenhuma rotina no arquivo/);
  assert.throws(() => parseRoutines(JSON.stringify({ nome: "x" })), /A rotina 1 está sem instruções/);
  assert.throws(() => parseRoutines(JSON.stringify([{ nome: "x", instrucoes: "y" }])), /A rotina 1 está sem cron ou em/);
  assert.throws(() => parseRoutines(JSON.stringify({ routines: [{ name: "Diário", instructions: "y", cron: "0 8 * *" }] })), /“Diário”: o horário “0 8 \* \*” não é um cron de 5 campos/);
  assert.equal(parseRoutines(JSON.stringify({ nome: "Um", instrucoes: "faz", quando: "0 9 * * *", fuso: "Nowhere/City" }), "UTC")[0].timezone, "UTC");
});

test("usage sums and labels like Usage.swift", () => {
  assert.equal(formatTokens(1_234_567), "1,2 mi");
  assert.equal(formatTokens(12_345), "12 mil");
  assert.equal(formatMoney(420_000), "US$ 0,42");
  assert.equal(formatMoney(12_400_000), "US$ 12");
  assert.equal(usageLabel(emptyUsage()), "Nada");
  const now = new Date(2026, 9, 18, 15);
  const rows = [
    { bot_id: "a", created_at: new Date(2026, 9, 18, 9).toISOString(), input_tokens: 1000, output_tokens: 500, cost_microusd: 100 },
    { bot_id: "a", created_at: new Date(2026, 9, 14, 9).toISOString(), input_tokens: 1000, output_tokens: 0, cost_microusd: 0 },
    { bot_id: "b", created_at: new Date(2026, 9, 17, 9).toISOString(), input_tokens: null, output_tokens: null, cost_microusd: 900 },
  ];
  const today = sumUsage(rows, "a", new Date(2026, 9, 18));
  assert.deepEqual(today, { input: 1000, output: 500, costMicro: 100, runs: 1 });
  assert.equal(usageLabel({ ...emptyUsage(), runs: 2 }), "Sem medição");
  assert.deepEqual(usageByBot(rows, now).map((x) => x.botId), ["b", "a"]);
});

test("brain choice round-trips engine#model~account|reserve", () => {
  const raw = "cli:claude#opus~work|cli:codex";
  assert.deepEqual(parseBrain(raw), { engine: "cli:claude", model: "opus", account: "work", reserve: "cli:codex" });
  assert.equal(brainRaw(parseBrain(raw)), raw);
  assert.deepEqual(parseBrain(null), { engine: null, model: null, account: null, reserve: null });
  assert.deepEqual(parseBrain("|cli:codex"), { engine: null, model: null, account: null, reserve: "cli:codex" });
  assert.equal(brainRaw(parseBrain("|cli:codex")), null);
});

const approval = (payload: Record<string, unknown>, kind = "local_exec"): ApprovalRow =>
  ({ id: "x", message_id: "m", bot_id: "b", kind, summary: "", payload: payload as never, status: "pending" });

test("Sempre permitir covers what the Mac does", () => {
  assert.equal(alwaysRule(approval({ tool: "Bash", command: "ffmpeg -i a.mp4 b.mp4" }), "Kirk", "C:\\Users\\p")?.rule, "ffmpeg");
  // 1.2: a chained command is "commands like this one" (like:), not only the exact one (port-12.test.ts has the rest).
  assert.equal(alwaysRule(approval({ tool: "Bash", command: "ls && pwd" }), "Kirk", "/Users/p")?.rule, "like:ls && pwd");
  assert.equal(alwaysRule(approval({ tool: "Bash", command: "sudo ls" }), "Kirk", "/Users/p"), null);
  assert.equal(alwaysRule(approval({ command: "rm -rf x" }, "shell"), "Kirk", "/Users/p"), null);
  assert.equal(alwaysRule(approval({ tool: "Read", path: "/Users/p/Projetos/a.txt" }), "Kirk", "/Users/p")?.rule, "folder:/Users/p/Projetos");
  assert.equal(alwaysRule(approval({ tool: "Read", path: "C:\\Users\\p\\Projetos\\a.txt" }), "Kirk", "C:\\Users\\p")?.label, "Liberar a pasta Projetos");
  assert.equal(alwaysRule(approval({ tool: "Read", path: "C:\\Users\\p\\a.txt" }), "Kirk", "C:\\Users\\p"), null);
  assert.equal(alwaysRule(approval({ tool: "Read", path: "C:\\a.txt" }), "Kirk", "C:\\Users\\p"), null);
  assert.equal(alwaysRule(approval({ tool: "mcp__notion__search" }), undefined, "/Users/p")?.label, "Sempre permitir para este Bot");
  assert.equal(alwaysRule(approval({ tool: "WebFetch" }), "Kirk", "/Users/p"), null);
});

test("team helpers: everyone words, search key, activity", () => {
  assert.ok(forEveryone("Parabéns pessoal!"));
  // 1.2: only the group called at the start or the end, and "vocês" alone no longer counts (Pessoa1, 19/10).
  assert.ok(forEveryone("bom dia, TIME"));
  assert.ok(!forEveryone("o timer acabou"));
  assert.equal(searchKey("Vice-Chefe Ágil 2"), "vicechefeagil2");
  assert.equal(activityPhrase("Leu o arquivo notas.md"), ACTIVITY.readingFile);
  assert.equal(activityPhrase("Editou app.ts"), ACTIVITY.coding);
  assert.equal(activityPhrase("Rodou: mv a b"), ACTIVITY.organizingFiles);
  assert.equal(activityPhrase("notion: search pages"), ACTIVITY.connectingApp);
  assert.equal(activityPhrase("algo sem nome"), null);
});

test("a draft's link names its app", () => {
  const m = (open: string) => ({ payload: { open } }) as unknown as MessageRow;
  assert.equal(draftOpens(m("https://discord.com/channels/1/2")), "Discord");
  assert.equal(draftOpens(m("https://wa.me/5511")), "WhatsApp");
  assert.equal(draftOpens(m("https://example.com")), "navegador");
});
