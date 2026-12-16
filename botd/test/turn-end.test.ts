// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How a turn ends (turn-end.ts): the rules, the thresholds, and the case that started it, a Bot that said it hadn't
// read the rest while it had the browser right there (Alex, 12/11/2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store } from "../src/store.ts";
import { Agent, turnMeans } from "../src/agent.ts";
import { createApi } from "../src/server.ts";
import { decideTurnEnd, skippedLooking, endsAsking, turnNote, comesBack, verdictByRules, type TurnFacts } from "../src/turn-end.ts";
import { noteCall, trailOf, callLine } from "../src/turn-trail.ts";

const facts = (reply: string, extra: Partial<TurnFacts> = {}): TurnFacts =>
  ({ request: "quanto tempo tem esses vídeos aí?", reply, tried: [], means: turnMeans("cli:claude"), ...extra });
const judgeSays = (p: Record<string, number>) => async () => JSON.stringify({ p });

const PARTIAL = "Os de maior view ficam entre 10 e 16 minutos. Ainda não li a duração dos outros três: GTA Recap, Complete e Plan.";

test("skippedLooking catches \"ainda não li\" and its kin, not an honest answer", () => {
  assert.ok(skippedLooking(PARTIAL));
  assert.ok(skippedLooking("Não verifiquei se o deploy passou."));
  assert.ok(skippedLooking("Não consegui ver os outros vídeos."));
  assert.ok(skippedLooking("I haven't checked the other three yet."));
  assert.ok(!skippedLooking("Os três têm 12, 14 e 9 minutos."));
  assert.ok(!skippedLooking("Li tudo: nenhum passa de 16 minutos."));
});

test("the hard rule: with means, \"ainda não li\" goes back to work even with no judge; without means it ends", async () => {
  assert.equal(await decideTurnEnd(null, facts(PARTIAL)), "untried");
  assert.equal(await decideTurnEnd(judgeSays({ done: 1, continue: 0, untried: 0, ask: 0, unbacked: 0 }), facts(PARTIAL)), "untried", "the judge can't overrule it");
  assert.equal(await decideTurnEnd(null, facts(PARTIAL, { means: turnMeans("cli:antigravity") })), "done");
});

test("the judge's thresholds: a verdict needs 0.45 and to beat done; any doubt is done", async () => {
  const f = facts("Vou ver a duração no navegador.");
  assert.equal(await decideTurnEnd(null, f), "done", "no judge, no rule: done");
  assert.equal(await decideTurnEnd(judgeSays({ done: 0.2, continue: 0.6, untried: 0.1, ask: 0.05, unbacked: 0.05 }), f), "continue");
  assert.equal(await decideTurnEnd(judgeSays({ done: 0.5, continue: 0.45, untried: 0, ask: 0, unbacked: 0.05 }), f), "done");
  assert.equal(await decideTurnEnd(judgeSays({ done: 0.3, continue: 0.1, untried: 0.1, ask: 0, unbacked: 0.5 }), facts("Pronto, mandei o e-mail.")), "unbacked");
  assert.equal(await decideTurnEnd(judgeSays({ done: 0.2, continue: 0.1, untried: 0.6, ask: 0.1, unbacked: 0 }), facts("Não dá para saber.", { means: [] })), "done", "untried needs means");
  assert.equal(await decideTurnEnd(async () => "sei lá", f), "done");
});

test("most replies end without asking the model", async () => {
  let asked = 0;
  const judge = async () => { asked++; return '{"p":{"done":0,"continue":1,"untried":0,"ask":0,"unbacked":0}}'; };
  assert.equal(await decideTurnEnd(judge, facts("Os três têm 12, 14 e 9 minutos.", { tried: ["browser_open(youtube)"] })), "done");
  assert.equal(await decideTurnEnd(judge, facts("Bom dia! Tudo certo por aqui.")), "done");
  assert.equal(asked, 0);
  await decideTurnEnd(judge, facts("Pronto, mandei o relatório."));
  assert.equal(asked, 1, "\"pronto\" with no call behind it is worth a look");
});

test("asking is waiting: a reply that ends in a question is never pushed on", async () => {
  assert.ok(endsAsking("Quer que eu instale?"));
  assert.equal(await decideTurnEnd(judgeSays({ done: 0.1, continue: 0.8, untried: 0, ask: 0.1, unbacked: 0 }), facts("Achei dois caminhos. Quer que eu instale o pacote?")), "done");
});

test("the note names the means and asks for the complete answer", () => {
  const n = turnNote("untried", facts(PARTIAL));
  assert.match(n, /the browser on your own computer/);
  assert.match(n, /complete answer/);
});

test("the trail keeps each run's calls as short lines", () => {
  noteCall("r-trail", "browser_open", { url: "https://www.youtube.com/watch?v=abc" });
  noteCall("r-trail", "run_shell", { command: "ls -la" });
  assert.deepEqual(trailOf("r-trail").map(callLine), ["browser_open(https://www.youtube.com/watch?v=abc)", "run_shell(ls -la)"]);
  assert.deepEqual(trailOf("nada"), []);
});

// The case itself, end to end on the API engine with a scripted model.
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const say = (t: string) => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: t }, { type: "text-end", id: "t" }, { type: "finish", usage, finishReason: { unified: "stop", raw: "stop" } }];

async function run(steps: string[]) {
  let i = 0;
  const m = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: say(steps[i++] ?? "ok") as never[], chunkDelayInMs: 0 }) }) });
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-turnend-")), modelOverride: m });
  const server = createApi(store, agent, "t");
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api = async (method: string, path: string, body?: unknown) =>
    (await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
  const made = await api("POST", "/v1/bots", { name: "Leo" });
  await agent.idle();
  store.update("bots", made.bot.id, { description: "Estratégia do canal." });
  const conv = made.conversation.id as string;
  const before = m.doStreamCalls.length;
  await api("POST", `/v1/conversations/${conv}/messages`, { body: "quanto tempo tem esses vídeos aí?" });
  await agent.idle();
  server.close();
  const said = store.all("messages").filter((x) => x.conversation_id === conv && x.author_kind === "bot" && x.kind === "text").map((x) => x.body);
  return { calls: m.doStreamCalls.slice(before), said };
}

test("Alex's case: \"ainda não li\" with the browser at hand sends the Bot back to look, once, and it answers", async () => {
  const { calls, said } = await run([PARTIAL, "Fui ver: os três têm 12, 14 e 9 minutos."]);
  assert.equal(calls.length, 2, "one more turn, not a loop");
  assert.match(JSON.stringify(calls[0].prompt), /Look before you answer/, "the look-first rules are in the prompt from the start");
  assert.match(JSON.stringify(calls[1].prompt), /Go and look now/);
  assert.equal(said.at(-1), "Fui ver: os três têm 12, 14 e 9 minutos.");
});

test("a complete answer ends at once, and a second skip without progress isn't pushed again", async () => {
  assert.equal((await run(["Os três têm 12, 14 e 9 minutos."])).calls.length, 1);
  const twice = await run([PARTIAL, PARTIAL, PARTIAL]);
  assert.equal(twice.calls.length, 2, "the second time back needs calls made since the first");
});

test("a Bot that scheduled its own return isn't pushed: comesBack reads the one-time routine or the watch", () => {
  assert.ok(comesBack([{ tool: "mcp__botd__create_routine", input: { name: "ver o CI", in_minutes: 20, instructions: "x" } }]));
  assert.ok(comesBack([{ tool: "create_routine", input: { name: "x", at: "2026-11-12T18:30:00-03:00", instructions: "x" } }]));
  assert.ok(comesBack([{ tool: "mcp__botd__wake_when_done", input: { pid: 123 } }]));
  assert.ok(!comesBack([{ tool: "create_routine", input: { name: "toda segunda", cron: "0 9 * * 1", instructions: "x" } }]), "a schedule isn't a return");
  assert.ok(!comesBack([]));
});

test("a sign-in left to the person in words, with no card that waits for them, goes back to work (Theo and Flow, 14/11)", () => {
  const theo = "Alex, ainda não consegui trocar o Flow para a conta-exemplo. No navegador do meu computador essa conta aparece como desconectada e o Google pede a senha.\n\nDeixei a tela de senha da conta-exemplo aberta no navegador. Se você assumir a tela do meu computador e digitar a senha (e o código, se ele pedir), eu já gero as thumbs no Flow com essa conta.";
  const facts = { request: "sim, mas pode trocar pra conta conta-exemplo", reply: theo, tried: ["browser_navigate(labs.google)"], means: ["browser", "terminal"] };
  assert.equal(verdictByRules(facts), "handoff");
  assert.equal(verdictByRules({ ...facts, tried: [...facts.tried, "request_login(Google)"] }), null, "with the card, it waits");
  assert.equal(verdictByRules({ ...facts, reply: "Pronto, gerei as três thumbs." }), null);
  assert.match(turnNote("handoff", facts), /request_login/);
});

test("a teammate left waiting in words ('o Leo não está neste grupo, então ainda não recebeu') goes back to send it (14/11)", () => {
  const reply = "O Leo não está neste grupo, então ainda não recebeu o pedido. Os briefings já estão na pasta para ele começar pelo 05 assim que eu passar no #roteiro.";
  const facts = { request: "faz os briefings e passa pro Leo", reply, tried: ["Write(briefing-05.md)"], means: ["terminal"] };
  assert.equal(verdictByRules(facts), "relay");
  assert.equal(verdictByRules({ ...facts, tried: [...facts.tried, "message_bot(Leo)"] }), null, "sent: done");
  assert.match(turnNote("relay", facts), /message_bot/);
});
