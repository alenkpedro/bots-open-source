// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { stuckSignal, confirmStuck, fingerprint, stuckNote, stuckStop } from "../src/stuck.ts";
import type { TrailCall } from "../src/turn-trail.ts";

const c = (tool: string, input: unknown, result?: string, failed?: boolean): TrailCall => ({ tool, input, at: 0, result, failed });

test("the same call three times in a row is a signal; numbers in the answer don't make it new", () => {
  const t = [c("browser_click", { n: 4 }, "clicked in 31 ms"), c("browser_click", { n: 4 }, "clicked in 28 ms"), c("browser_click", { n: 4 }, "clicked in 40 ms")];
  assert.equal(stuckSignal(t.slice(0, 2)), null);
  assert.equal(stuckSignal(t), "sameCall");
  assert.equal(fingerprint(c("x", { a: 1, b: 2 })), fingerprint(c("x", { b: 2, a: 1 })), "key order doesn't matter");
});

test("the same error three times, or four failures in a row, are signals", () => {
  const err = (i: number) => c("run_shell", { command: `try ${i}` }, "Error: permission denied");
  assert.equal(stuckSignal([err(1), c("ok", {}, "fine"), err(2), err(3)]), "sameError");
  const fails = [1, 2, 3, 4].map((i) => c("browser_open", { url: `https://x/${i}` }, ["timeout", "not found", "refused", "reset"][i - 1], true));
  assert.equal(stuckSignal(fails), "failing");
});

test("an A,B,A,B cycle is caught; a long varied run never is", () => {
  const a = c("read", { p: "a" }, "A"), b = c("read", { p: "b" }, "B");
  assert.equal(stuckSignal([a, b, a, b, a, b, a]), "nothingNew");
  const varied = Array.from({ length: 120 }, (_, i) => c("read", { p: `file${i}` }, `content ${i % 7} of ${i}x`));
  for (let i = 1; i <= varied.length; i++) assert.equal(stuckSignal(varied.slice(0, i)), null, `call ${i}`);
});

test("calls already judged don't count again: after a verdict, only new ones do", () => {
  const t = [c("x", {}, "same"), c("x", {}, "same"), c("x", {}, "same")];
  assert.equal(stuckSignal(t, 3), null);
  assert.equal(stuckSignal([...t, c("x", {}, "same")], 3), null, "one new call isn't three");
});

test("confirming: polling the model reads as progress keeps going; without a model only failures stop it", async () => {
  const poll = [c("check_render", {}, "still rendering"), c("check_render", {}, "still rendering"), c("check_render", {}, "still rendering")];
  assert.equal(await confirmStuck(async () => '{"p":{"yes":0.2,"no":0.8}}', "sameCall", "renderiza o vídeo", poll), false);
  assert.equal(await confirmStuck(async () => '{"p":{"yes":0.9,"no":0.1}}', "sameCall", "renderiza o vídeo", poll), true);
  assert.equal(await confirmStuck(null, "sameCall", "x", poll), false);
  assert.equal(await confirmStuck(null, "failing", "x", poll), true);
});

test("the words: a note to try another way, then a stop in Portuguese", () => {
  assert.match(stuckNote("sameError", [c("run_shell", { command: "npm i" }, "Error")]), /different approach/);
  assert.match(stuckStop("Bento", "sameError"), /^Bento parou porque estava batendo no mesmo erro/);
});

// End to end on the API engine: a Bot calling the same tool with the same answer is sent back once with "try another way".
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { createApi } from "../src/server.ts";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const fin = (u: "stop" | "tool-calls") => ({ type: "finish", usage, finishReason: { unified: u, raw: u } });
const callStep = (n: number) => [{ type: "tool-call", toolCallId: `c${n}`, toolName: "read_page", input: JSON.stringify({ id: "nao-existe" }) }, fin("tool-calls")];
const sayStep = (t: string) => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: t }, { type: "text-end", id: "t" }, fin("stop")];

test("a Bot repeating the same call is stopped once the model confirms it, and sent back once with a note to try another way", async () => {
  const steps = [callStep(1), callStep(2), callStep(3), callStep(4), callStep(5), callStep(6), sayStep("Tentei de outro jeito e deu certo.")];
  let i = 0;
  const m = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: (steps[i++] ?? sayStep("ok")) as never[], chunkDelayInMs: 5 }) }) });
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-stuck-")), modelOverride: m, turnEnd: async () => '{"p":{"yes":0.9,"no":0.1}}' });
  const server = createApi(store, agent, "t");
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api = async (method: string, path: string, body?: unknown) =>
    (await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
  try {
    const made = await api("POST", "/v1/bots", { name: "Bento" });
    await agent.idle();
    store.update("bots", made.bot.id, { description: "Lê páginas." });
    const before = m.doStreamCalls.length;
    await api("POST", `/v1/conversations/${made.conversation.id}/messages`, { body: "lê a página nao-existe" });
    await agent.idle();
    const calls = m.doStreamCalls.slice(before);
    const noted = calls.findIndex((c) => JSON.stringify(c.prompt).includes("going in circles"));
    assert.ok(noted > 0, "a later turn started with the note");
    assert.ok(noted <= 5, `stopped after the failures, not at the 200-step backstop (turn ${noted})`);
  } finally { server.close(); }
});
