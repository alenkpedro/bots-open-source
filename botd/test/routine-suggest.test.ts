// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Routines suggested by use: the same task asked by hand three days near the same hour becomes a
// card; Sim makes the routine, Não never asks again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store, type Message } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { findPattern, intentKey, parseClock, cronOf, type Ask } from "../src/routine-suggest.ts";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const done = () => new MockLanguageModelV4({
  doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Feito." }, { type: "text-end", id: "t" }, { type: "finish", usage, finishReason: { unified: "stop", raw: "stop" } }] as never[], chunkDelayInMs: 0 }) }),
});

test("the pattern: three days near the same hour; the words of a task, however it's said", () => {
  const ask = (day: string, minutes: number): Ask => ({ msg: day, key: "k", label: "l", text: "t", at: "", day, weekday: new Date(day).getUTCDay(), minutes });
  const p = findPattern([ask("2026-10-13", 9 * 60 + 5), ask("2026-10-14", 8 * 60 + 50), ask("2026-10-15", 9 * 60 + 20)], "2026-10-15");
  assert.ok(p);
  assert.equal(`${p!.hour}:${p!.minute}`, "9:0");
  assert.equal(findPattern([ask("2026-10-13", 9 * 60), ask("2026-10-14", 15 * 60)], "2026-10-14"), null, "two aren't a pattern");
  assert.equal(intentKey("Resumo do mercado"), intentKey("o resumo do mercado"));
  assert.deepEqual(parseClock("às 18:30"), { hour: 18, minute: 30 });
  assert.deepEqual(parseClock("7 da noite"), { hour: 19, minute: 0 });
  assert.match(cronOf({ hour: 9, minute: 0, days: "weekdays" }), /^0 9 \* \* 1-5$/);
});

test("asked by hand three days at 9h: the Bot offers once; Sim makes the routine", async () => {
  const store = new Store(null, { timezone: "America/Sao_Paulo" } as never);
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "sugg-")), modelOverride: done(), intent: async () => "resumo do mercado" });
  const bot = store.insert("bots", { name: "Mercado", label: null, description: "Você resume o mercado.", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const ask = async (body: string, at: Date, payload: Record<string, unknown> = {}) => {
    const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload, status: "done", client_id: null } as never) as Message;
    store.update("messages", m.id, { created_at: at.toISOString() } as never);
    agent.enqueue(bot.id, conv.id, store.get("messages", m.id)!);
    await agent.idle();
    await new Promise((r) => setTimeout(r, 30));   // the suggestion comes right after the answer
  };
  const nineAm = (daysAgo: number) => { const d = new Date(Date.now() - daysAgo * 86400_000); d.setUTCHours(12, 5, 0, 0); return d; };   // 9h05 in São Paulo
  await ask("me faz o resumo do mercado de hoje", nineAm(2));
  await ask("resumo do mercado, por favor", nineAm(1));
  assert.equal(store.all("questions").length, 0, "twice is not a pattern yet");
  await ask("manda o resumo do mercado", nineAm(0));
  const card = store.all("messages").find((m) => m.payload?.routine_suggestion)!;
  assert.match(card.body, /Você me pediu isso \(“resumo do mercado”\) 3 vezes perto das 9h\. Quer que eu faça sozinho/);
  const q = store.all("questions").find((x) => x.message_id === card.id)!;
  await ask("Sim", new Date(), { answers_question_id: q.id });
  const r = store.all("routines")[0];
  assert.ok(r, "the routine was made");
  assert.match(r.cron, /^0 9 /);
  assert.match(r.instructions, /manda o resumo do mercado/);
  assert.match(store.all("messages").at(-1)!.body, /Pronto: faço isso sozinho/);
  // Asked a fourth time: offered already, no second card.
  await ask("resumo do mercado", nineAm(0));
  assert.equal(store.all("messages").filter((m) => m.payload?.routine_suggestion).length, 1);
});
