// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The API engine's prompt keeps a steady start so the provider's cache hits turn after turn: the system prompt
// carries only the day, the minute rides on the latest message, and the steady block is marked for Anthropic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { ModelMessage } from "ai";
import { Store } from "../src/store.ts";
import { Agent, cachedSystem, withClock } from "../src/agent.ts";
import { createApi } from "../src/server.ts";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const say = (t: string) => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: t }, { type: "text-end", id: "t" }, { type: "finish", usage, finishReason: { unified: "stop", raw: "stop" } }];
const model = () => new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: say("ok") as never[], chunkDelayInMs: 0 }) }) });

const clock = /\[Agora: \d{2}:\d{2}\]/;

test("withClock puts the time on the latest user message only", () => {
  const store = new Store(null);
  const msgs: ModelMessage[] = [{ role: "user", content: "oi" }, { role: "assistant", content: "olá" }, { role: "user", content: "que horas são?" }];
  const out = withClock(msgs, store);
  assert.doesNotMatch(out[0].content as string, clock);
  assert.match(out[2].content as string, clock);
  assert.equal(msgs[2].content, "que horas são?", "the history it was given is left as it was");
  assert.deepEqual(withClock([{ role: "assistant", content: "só eu" }], store), [{ role: "assistant", content: "só eu" }]);
});

test("cachedSystem marks the steady block and leaves out an empty changing one", () => {
  const two = cachedSystem("regras", "memória");
  assert.equal(two.length, 2);
  assert.deepEqual(two[0].providerOptions, { anthropic: { cacheControl: { type: "ephemeral" } } });
  assert.equal(two[1].providerOptions, undefined);
  assert.equal(cachedSystem("regras", "  ").length, 1);
});

test("a turn on the API engine: the system has no minute and is the same on the next turn", async () => {
  const m = model();
  const dir = mkdtempSync(join(tmpdir(), "botd-cache-"));
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: dir, modelOverride: m });
  const server = createApi(store, agent, "t");
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api = async (method: string, path: string, body?: unknown) =>
    (await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
  try {
    const made = await api("POST", "/v1/bots", { name: "Bento" });
    await agent.idle();
    store.update("bots", made.bot.id, { description: "Pesquisa preços." });
    const conv = made.conversation.id as string;
    await api("POST", `/v1/conversations/${conv}/messages`, { body: "acha um monitor" });
    await agent.idle();
    await api("POST", `/v1/conversations/${conv}/messages`, { body: "e um teclado" });
    await agent.idle();
    const [first, second] = m.doStreamCalls.slice(-2).map((c) => c.prompt);
    const systems = (p: typeof first) => p.filter((x) => x.role === "system").map((x) => x.content as string);
    assert.ok(systems(first).length >= 1);
    for (const s of systems(first)) assert.doesNotMatch(s, /\d{2}:\d{2}/, "no clock in the system prompt");
    assert.equal(systems(first)[0], systems(second)[0], "the steady block is the same on the next turn");
    assert.deepEqual(first.find((x) => x.role === "system")!.providerOptions, { anthropic: { cacheControl: { type: "ephemeral" } } });
    const lastUser = JSON.stringify(second.filter((x) => x.role === "user").at(-1));
    assert.match(lastUser, /e um teclado/);
    assert.match(lastUser, clock);
  } finally { server.close(); }
});
