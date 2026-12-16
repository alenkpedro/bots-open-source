// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Who answers a group message that names nobody with "@".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store, type Bot, type Conversation, type Message } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { whoAnswers, namedPlainly, toEveryone } from "../src/group-triage.ts";

function group(names: string[]) {
  const store = new Store(null);
  const bots = names.map((name, i) => store.insert("bots", { name, label: null, description: ["edita vídeos", "pesquisa na web", "cuida das finanças"][i] ?? "" } as never) as Bot);
  const conv = store.insert("conversations", { kind: "group", title: "Time", bot_ids: bots.map((b) => b.id), last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const say = (body: string, payload = {}) => store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload, status: "done", client_id: null } as never) as Message;
  return { store, bots, conv, say };
}

test("names written without @, greetings to everyone", () => {
  const { bots } = group(["Davi", "Júlia", "Ana Luz"]);
  assert.deepEqual(namedPlainly(bots, "julia, pode ver isso?").map((b) => b.name), ["Júlia"]);
  assert.deepEqual(namedPlainly(bots, "Ana Luz e Davi, bora").map((b) => b.name).sort(), ["Ana Luz", "Davi"]);
  assert.deepEqual(namedPlainly(bots, "o Davidson ligou"), []);
  assert.ok(toEveryone("bom dia!"));
  assert.ok(toEveryone("pessoal, reunião às 3"));
  assert.ok(!toEveryone("bom dia, preciso cortar o vídeo"));
});

test("the quick read picks who answers; it isn't asked when the message says it", async () => {
  const { store, bots, conv, say } = group(["Davi", "Júlia", "Nara"]);
  let asked = 0;
  const judge = async (prompt: string) => { asked++; assert.match(prompt, /Davi: edita vídeos/); return "Davi, Júlia"; };
  assert.deepEqual([...(await whoAnswers(store, conv, say("corta o vídeo e acha fontes"), judge))!].sort(), [bots[0].id, bots[1].id].sort());
  assert.equal(asked, 1);
  assert.deepEqual([...(await whoAnswers(store, conv, say("Nara, quanto gastei?"), judge))!], [bots[2].id]);
  const theirs = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bots[1].id, kind: "text", body: "achei 3", payload: {}, status: "done", client_id: null } as never) as Message;
  assert.deepEqual([...(await whoAnswers(store, conv, say("e a terceira?", { reply_to: theirs.id }), judge))!], [bots[1].id]);
  assert.equal((await whoAnswers(store, conv, say("bom dia"), judge))!.size, 3);
  assert.equal(asked, 1);
  assert.equal(await whoAnswers(store, conv, say("algo"), null), null);                     // no quick model: everyone, as before
  assert.equal(await whoAnswers(store, conv, say("algo"), async () => "ninguém"), null);    // an answer naming nobody: same
  assert.equal(await whoAnswers(store, conv, say("algo"), async () => { throw new Error("x"); }), null);
});

test("in the agent, only the picked members work, and at the same time", async () => {
  const { store, bots, conv, say } = group(["Davi", "Júlia", "Nara"]);
  let streaming = 0, most = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      streaming++; most = Math.max(most, streaming);
      await new Promise((r) => setTimeout(r, 30));
      streaming--;
      return { stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "feito" }, { type: "text-end", id: "t" },
        { type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: "stop", raw: "stop" } }] as never[], chunkDelayInMs: 0 }) };
    },
  });
  for (const b of bots) store.update("bots", b.id, { onboarding_step: "done" } as never);
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-triage-")), modelOverride: model, triage: async () => "Davi, Júlia" });
  const m = say("corta o vídeo e acha fontes");
  for (const b of bots) agent.enqueue(b.id, conv.id, m);
  for (let i = 0; i < 100 && store.all("runs").some((r) => r.status !== "done"); i++) await new Promise((r) => setTimeout(r, 20));
  const authors = store.all("messages").filter((x) => x.author_kind === "bot" && x.kind === "text").map((x) => store.get("bots", x.author_bot_id!)!.name).sort();
  assert.deepEqual(authors, ["Davi", "Júlia"]);
  assert.equal(most, 2);
});

test("a message the app addressed (payload.to: a reply, a name without @) skips the quick read: who it's for answers", async () => {
  const { store, bots, conv } = group(["Davi", "Júlia", "Rui"]);
  const model = new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "posso" }, { type: "text-end", id: "t" },
      { type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: "stop", raw: "stop" } }] as never[], chunkDelayInMs: 0 }) }),
  });
  for (const b of bots) store.update("bots", b.id, { onboarding_step: "done" } as never);
  let asked = 0;
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-triage-")), modelOverride: model, triage: async () => { asked++; return "Davi"; } });
  const rui = bots[2];
  const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "pode cuidar disso Rui?", payload: { to: [rui.id] }, status: "done", client_id: null } as never) as Message;
  agent.enqueue(rui.id, conv.id, m);
  for (let i = 0; i < 100 && store.all("runs").some((r) => r.status !== "done"); i++) await new Promise((r) => setTimeout(r, 20));
  const authors = store.all("messages").filter((x) => x.author_kind === "bot" && x.kind === "text").map((x) => store.get("bots", x.author_bot_id!)!.name);
  assert.deepEqual(authors, ["Rui"], "the quick read (it would pick Davi) was skipped");
});

import { teammateReactions } from "../src/group-triage.ts";
import { askQuestion } from "../src/tools.ts";

test("said to several people: 'sejam educados e deem boas vindas' is for everyone; plain requests aren't", () => {
  assert.ok(toEveryone("Sejam educados e deem boas vindas"));
  assert.ok(toEveryone("deem boas-vindas ao Theo"));
  assert.ok(toEveryone("digam oi pro Theo"));
  assert.ok(!toEveryone("o arquivo contém erros, arruma"));
  assert.ok(!toEveryone("faz o relatório de vendas"));
});

test("teammates react to a newcomer's hello, with the emoji the quick read picked", async () => {
  const { store, bots, conv } = group(["Theo", "Bento", "Nico"]);
  const hello = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bots[0].id, kind: "text", body: "Oi, eu sou o Theo!", payload: {}, status: "done", client_id: null } as never) as Message;
  const got = await teammateReactions(store, conv, hello, async () => "Bento: 👋\nNico: 🎉\nTheo: 👍");
  assert.deepEqual(got, [[bots[1].id, "👋"], [bots[2].id, "🎉"]]);
  assert.deepEqual(await teammateReactions(store, conv, hello, async () => "none"), []);
});

test("a sign-in isn't asked as a question, and the same open question isn't shown twice", () => {
  const { store, bots, conv } = group(["Bia", "Bento"]);
  const run = store.insert("runs", { bot_id: bots[0].id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never);
  assert.match(askQuestion(store, run as never, bots[0], "O Discord saiu da conta. Entre de novo e me avise.", ["Entrei", "Depois"]), /request_login/);
  assert.match(askQuestion(store, run as never, bots[0], "Publico hoje ou amanhã?", ["Hoje", "Amanhã"]), /Question shown/);
  assert.match(askQuestion(store, run as never, bots[0], "Publico hoje ou amanhã?", ["Hoje", "Amanhã"]), /already asked/);
  assert.equal(store.all("questions").length, 1);
});

test("a message to the whole team stops only who the quick read picks: the others finish what they were doing (Bento, 22/10)", async () => {
  const { store, bots, conv } = group(["Davi", "Júlia"]);
  const [davi, julia] = bots;
  const finish = { type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: "stop", raw: "stop" } };
  const model = new MockLanguageModelV4({
    // Every turn takes a moment and stops when it's interrupted, like a real one.
    doStream: async ({ abortSignal }: { abortSignal?: AbortSignal }) => {
      await new Promise<void>((done, fail) => {
        const t = setTimeout(done, 300);
        abortSignal?.addEventListener("abort", () => { clearTimeout(t); fail(new Error("aborted")); });
      });
      return { stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "feito" }, { type: "text-end", id: "t" }, finish] as never[], chunkDelayInMs: 0 }) };
    },
  });
  for (const b of bots) store.update("bots", b.id, { onboarding_step: "done" } as never);
  let asked = 0;
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-triage-")), modelOverride: model, triage: async () => { asked++; return "Davi"; } });
  const task = (bot: Bot, body: string) => {
    const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body, payload: { to: [bot.id] }, status: "done", client_id: null } as never) as Message;
    return agent.enqueue(bot.id, conv.id, m);
  };
  const daviWork = task(davi, "Davi, corta o episódio 4");
  const juliaWork = task(julia, "Júlia, levanta as fontes");
  for (let i = 0; i < 50 && store.all("runs").filter((r) => r.status === "running").length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  // Both busy; then "opa" to everyone, and the quick read picks only Davi.
  const opa = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "opa, mudou o prazo", payload: {}, status: "done", client_id: null } as never) as Message;
  for (const b of bots) agent.enqueue(b.id, conv.id, opa);
  for (let i = 0; i < 200 && store.all("runs").some((r) => r.status === "queued" || r.status === "running"); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(asked >= 1, "the quick read decided");
  assert.equal(store.get("runs", daviWork.id)!.status, "cancelled", "Davi was picked: he stopped to read you");
  assert.equal(store.get("runs", juliaWork.id)!.status, "done", "Júlia wasn't: her work went on to the end");
  const said = (b: Bot) => store.all("messages").filter((x) => x.author_kind === "bot" && x.author_bot_id === b.id && x.kind === "text").length;
  assert.ok(said(davi) >= 1, "Davi answered");
  assert.equal(said(julia), 1, "Júlia said only her task's result, nothing about the 'opa'");
});
