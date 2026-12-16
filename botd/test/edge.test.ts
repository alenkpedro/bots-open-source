// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Edge and negative cases from replica/test-plan.md (F01, F02, F03, F06), against the local API + agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { createApi } from "../src/server.ts";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const done = (u: "stop" | "tool-calls") => ({ type: "finish", usage, finishReason: { unified: u, raw: u } });
const say = (t: string) => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: t }, { type: "text-end", id: "t" }, done("stop")];
const call = (toolName: string, input: unknown) => [{ type: "tool-call", toolCallId: Math.random().toString(36).slice(2), toolName, input: JSON.stringify(input) }, done("tool-calls")];
/** Scripted model, one response per step (the Bot's introduction is scripted by botd and doesn't call it). */
const model = (steps: unknown[][]) => { const all = steps; let i = 0; return new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: (all[i++] ?? say("ok")) as never[], chunkDelayInMs: 0 }) }) }); };

async function setup(m: ReturnType<typeof model> | null, opts: { approvalTimeoutMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "botd-edge-"));
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: dir, modelOverride: m, ...opts });
  const server = createApi(store, agent, "t");
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: "Bearer t", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any };
  };
  const bot = async (name = "B") => {
    const r = await api("POST", "/v1/bots", { name });
    await agent.idle();
    return { botId: r.json.bot.id as string, conv: r.json.conversation.id as string };
  };
  return { dir, store, agent, api, bot, close: () => server.close() };
}

test("F02-E1 empty and whitespace-only messages are rejected, nothing queued", async () => {
  const t = await setup(null);
  try {
    const { conv } = await t.bot();
    const runsBefore = t.store.all("runs").length;
    assert.equal((await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "" })).status, 400);
    assert.equal((await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "   \n " })).status, 400);
    assert.equal((await t.api("POST", `/v1/conversations/${conv}/messages`, {})).status, 400);
    assert.equal(t.store.all("runs").length, runsBefore);
  } finally { t.close(); }
});

test("F02-E2 a very long message is kept up to 20 000 characters", async () => {
  const t = await setup(null);
  try {
    const { conv } = await t.bot();
    const r = await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "a".repeat(25_000) });
    assert.equal(r.status, 200);
    assert.equal(r.json.body.length, 20_000);
  } finally { t.close(); }
});

test("F02-E3 emoji and accents survive the round trip", async () => {
  const t = await setup(model([say("Olá, João! 👋🏽 Ação concluída ✅")]));
  try {
    const { conv } = await t.bot();
    const text = "Crie café.txt com 'ção' e 👨‍👩‍👧";
    const r = await t.api("POST", `/v1/conversations/${conv}/messages`, { body: text });
    await t.agent.idle();
    assert.equal(r.json.body, text);
    assert.equal(t.store.all("messages").at(-1)!.body, "Olá, João! 👋🏽 Ação concluída ✅");
  } finally { t.close(); }
});

test("F02-N1 messages to a conversation that doesn't exist get 404", async () => {
  const t = await setup(null);
  try { assert.equal((await t.api("POST", "/v1/conversations/00000000-0000-4000-8000-000000000000/messages", { body: "oi" })).status, 404); }
  finally { t.close(); }
});

test("F00-E1 a dismissed question can't be answered later", async () => {
  const t = await setup(null);
  try {
    await t.bot();
    const q = t.store.all("questions")[0];
    assert.equal((await t.api("POST", `/v1/questions/${q.id}/dismiss`)).status, 200);
    assert.equal((await t.api("POST", `/v1/questions/${q.id}/answer`, { answer: "Kai" })).status, 409);
    assert.equal((await t.api("POST", `/v1/questions/${q.id}/answer`, { answer: "" })).status, 409);
  } finally { t.close(); }
});

test("F01-N1 renaming a Bot to an empty name is refused", async () => {
  const t = await setup(null);
  try {
    const { botId } = await t.bot("Atlas");
    assert.equal((await t.api("PATCH", `/v1/bots/${botId}`, { name: "   " })).status, 400);
    assert.equal(t.store.get("bots", botId)!.name, "Atlas");
    const long = await t.api("PATCH", `/v1/bots/${botId}`, { name: "x".repeat(80) });
    assert.equal(long.json.name.length, 60);
  } finally { t.close(); }
});

test("F03-E1 an approval nobody answers stays open, waiting, and the run still finishes", async () => {
  const t = await setup(model([call("run_shell", { command: "touch late.txt", reason: "Criar arquivo" }), say("Fiquei sem resposta, não rodei.")]), { approvalTimeoutMs: 50 });
  try {
    const { conv } = await t.bot();
    await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "crie late.txt" });
    await t.agent.idle();
    assert.equal(t.store.all("approvals")[0].status, "pending");
    assert.equal(t.store.all("approvals")[0].payload.waiting, true);
    assert.equal(t.store.all("runs").at(-1)!.status, "done");
    assert.equal(t.store.all("messages").at(-1)!.body, "Fiquei sem resposta, não rodei.");
  } finally { t.close(); }
});

test("F03-E2 deciding an approval twice: the second decision is refused", async () => {
  const t = await setup(model([call("run_shell", { command: "true", reason: "Teste" }), say("ok")]));
  try {
    const { conv } = await t.bot();
    await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "rode true" });
    while (!t.store.all("approvals").length) await new Promise((r) => setTimeout(r, 5));
    const a = t.store.all("approvals")[0];
    assert.equal((await t.api("POST", `/v1/approvals/${a.id}`, { decision: "approved" })).status, 200);
    assert.equal((await t.api("POST", `/v1/approvals/${a.id}`, { decision: "rejected" })).status, 409);
    assert.equal((await t.api("POST", `/v1/approvals/${a.id}`, { decision: "maybe" })).status, 400);
    await t.agent.idle();
    assert.equal(t.store.get("approvals", a.id)!.status, "approved");
  } finally { t.close(); }
});

test("F01-E2 deleting a Bot while it waits for approval: run stops, nothing is left behind", async () => {
  const t = await setup(model([call("run_shell", { command: "touch x", reason: "Teste" }), say("isto não deve aparecer")]));
  try {
    const { botId, conv } = await t.bot();
    await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "faça" });
    while (!t.store.all("approvals").length) await new Promise((r) => setTimeout(r, 5));
    assert.equal((await t.api("DELETE", `/v1/bots/${botId}`)).status, 200);
    await t.agent.idle();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(t.store.all("messages").filter((m) => m.conversation_id === conv).length, 0, "no messages written into the deleted conversation");
    assert.equal(t.store.all("runs").length, 0);
  } finally { t.close(); }
});

test("F02-E4 the model failing mid-answer: partial text kept, run marked error, user told", async () => {
  const broken = new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Começando…" }, { type: "error", error: new Error("provider down") }] as never[], chunkDelayInMs: 0 }) }),
  });
  const t = await setup(broken as never);
  try {
    const { conv } = await t.bot();
    await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "oi" });
    await t.agent.idle();
    const msgs = t.store.all("messages").filter((m) => m.conversation_id === conv);
    assert.ok(msgs.every((m) => m.status !== "streaming"), "no message stuck streaming");
    assert.equal(t.store.all("runs").at(-1)!.status, "error");
    assert.equal(msgs.at(-1)!.kind, "status");
  } finally { t.close(); }
});

test("F06-N1 share_file can't reach outside the workspace (path or symlink)", async () => {
  const t = await setup(model([call("share_file", { path: "../../etc/hosts" }), call("share_file", { path: "escape" }), say("feito")]));
  try {
    mkdirSync(join(t.dir, "workspace"), { recursive: true });
    writeFileSync(join(t.dir, "secret.txt"), "x");
    symlinkSync(join(t.dir, "secret.txt"), join(t.dir, "workspace", "escape"));
    const { conv } = await t.bot();
    await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "mostre" });
    await t.agent.idle();
    assert.equal(t.store.all("files").length, 0, "nothing outside the workspace becomes a file card");
  } finally { t.close(); }
});

test("F02-E5 two Bots work at the same time; a new message stops the Bot's task in that chat and is read now", async () => {
  const slow = () => new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: say("pronto") as never[], initialDelayInMs: 80, chunkDelayInMs: 0 }) }) });
  const t = await setup(slow() as never);
  try {
    const a = await t.bot("A"), b = await t.bot("B");
    let maxActive = 0, maxPerBot = 0;
    const off = t.store.subscribe(() => {
      const running = t.store.all("runs").filter((r) => r.status === "running");
      maxActive = Math.max(maxActive, running.length);
      maxPerBot = Math.max(maxPerBot, running.filter((r) => r.bot_id === a.botId).length);
    });
    await t.api("POST", `/v1/conversations/${a.conv}/messages`, { body: "1" });
    await t.api("POST", `/v1/conversations/${a.conv}/messages`, { body: "2" });
    await t.api("POST", `/v1/conversations/${b.conv}/messages`, { body: "3" });
    await t.agent.idle();
    off();
    assert.equal(maxActive, 2, "A and B ran in parallel");
    assert.equal(maxPerBot, 1, "A never had two runs at once");
    const runsA = t.store.all("runs").filter((r) => r.bot_id === a.botId && !r.intro);
    assert.deepEqual(runsA.slice(-2).map((r) => r.status), ["cancelled", "done"], "message 2 stopped the task for message 1, then ran");
    assert.ok(t.store.all("runs").filter((r) => r.bot_id === b.botId).every((r) => r.status === "done"));
  } finally { t.close(); }
});

test("F02-E5b your message never waits: a Bot busy talking to another Bot sets it aside, answers you, then picks it up again", async () => {
  const slow = () => new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: say("ok") as never[], initialDelayInMs: 80, chunkDelayInMs: 0 }) }) });
  const t = await setup(slow() as never);
  try {
    const a = await t.bot("A");
    // A is busy in a conversation between Bots (started by another Bot's message, not by you).
    const pair = t.store.insert("conversations", { kind: "pair", title: null, bot_ids: [a.botId], last_message_at: null, last_read_at: null, draft: "" } as never) as { id: string };
    const fromBot = t.store.insert("messages", { conversation_id: pair.id, author_kind: "bot", author_bot_id: null, kind: "text", body: "me ajuda nisso", payload: {}, status: "done", client_id: null } as never) as { id: string };
    t.agent.enqueue(a.botId, pair.id, fromBot as never);
    await new Promise((r) => setTimeout(r, 20));
    await t.api("POST", `/v1/conversations/${a.conv}/messages`, { body: "para tudo, me responde" });
    await t.agent.idle();
    const runs = t.store.all("runs").filter((r) => r.bot_id === a.botId && !r.intro);
    const inPair = runs.filter((r) => r.conversation_id === pair.id).map((r) => r.status);
    const mine = runs.filter((r) => r.conversation_id === a.conv).map((r) => r.status);
    assert.deepEqual(mine, ["done"], "you were answered");
    assert.deepEqual(inPair, ["cancelled", "done"], "the Bots' conversation was set aside, then picked up again");
    const yours = runs.find((r) => r.conversation_id === a.conv)!, resumed = runs.filter((r) => r.conversation_id === pair.id)[1];
    assert.ok(Date.parse(yours.finished_at!) <= Date.parse(resumed.started_at!), "you first, then the rest");
  } finally { t.close(); }
});

test("F02-E6 a restart closes interrupted work honestly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "botd-restart-"));
  const path = join(dir, "store.json");
  const s1 = new Store(path);
  const b = s1.insert("bots", { name: "B", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const c = s1.insert("conversations", { kind: "direct", title: null, bot_ids: [b.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  s1.insert("runs", { bot_id: b.id, conversation_id: c.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  s1.insert("messages", { conversation_id: c.id, author_kind: "bot", author_bot_id: b.id, kind: "text", body: "meio", payload: {}, status: "streaming", client_id: null } as never);
  s1.flush();
  const s2 = new Store(path);
  assert.equal(s2.all("runs")[0].status, "error");
  assert.equal(s2.all("messages")[0].status, "done");
});

test("F02-E7 a message with only attachments is accepted and links its files", async () => {
  const t = await setup(null);
  try {
    const { botId, conv } = await t.bot();
    const f = await t.api("POST", "/v1/files", { name: "foto.png", local_path: "/w/anexos/foto.png", size_bytes: 10, mime: "image/png", bot_id: botId, conversation_id: conv });
    assert.equal(f.status, 200);
    const r = await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "", attachments: [{ file_id: f.json.id, name: "foto.png", path: "anexos/foto.png" }] });
    assert.equal(r.status, 200);
    assert.equal(t.store.get("files", f.json.id)!.message_id, r.json.id);
    assert.equal((await t.api("POST", "/v1/files", { name: "x", local_path: "/x", size_bytes: 200_000_000 })).status, 413);
  } finally { t.close(); }
});

test("reactions and memory through the local API; your reaction reaches the model as context", async () => {
  const m = model([say("Que bom!")]);
  const t = await setup(m);
  try {
    const { botId, conv } = await t.bot("Atlas");
    const botMsg = t.store.all("messages").find((x) => x.conversation_id === conv && x.author_kind === "bot")!;
    assert.equal((await t.api("POST", `/v1/messages/${botMsg.id}/reactions`, { emoji: "❤️" })).status, 200);
    assert.equal(t.store.all("reactions").length, 1);
    await t.api("POST", `/v1/messages/${botMsg.id}/reactions`, { emoji: "❤️" });
    assert.equal(t.store.all("reactions").length, 0, "same emoji again removes it");
    await t.api("POST", `/v1/messages/${botMsg.id}/reactions`, { emoji: "👍" });

    const mem = await t.api("POST", `/v1/bots/${botId}/memories`, { kind: "fact", text: "Trabalha com vídeos do Law by Mike" });
    assert.equal(mem.status, 200);
    await t.api("POST", `/v1/bots/${botId}/memories`, { kind: "fact", text: "  trabalha com vídeos do Law by Mike " });
    assert.equal(t.store.all("memories").length, 1, "the same line isn't stored twice");

    await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "obrigado" });
    await t.agent.idle();
    const sent = JSON.stringify((m as any).doStreamCalls.at(-1).prompt);
    assert.match(sent, /the user reacted 👍/);
    assert.match(sent, /\(fact\) Trabalha com vídeos do Law by Mike/);
    assert.equal((await t.api("DELETE", `/v1/memories/${mem.json.id}`)).status, 200);
    assert.equal(t.store.all("memories").length, 0);
  } finally { t.close(); }
});

test("a reply to a message tells the Bot what you're replying to", async () => {
  const { Store } = await import("../src/store.ts");
  const { withReply } = await import("../src/team.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const said = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "O voo sai às 9h.", payload: {}, status: "done", client_id: null } as never) as any;
  const reply = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "muda pra tarde", payload: { reply_to: said.id }, status: "done", client_id: null } as never) as any;
  assert.equal(withReply(store, reply), `[Replying to Orion's message: "O voo sai às 9h."]\nmuda pra tarde`);
  const plain = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: {}, status: "done", client_id: null } as never) as any;
  assert.equal(withReply(store, plain), "oi");
});

test("a reply to a file, photo or video tells the Bot which file it is", async () => {
  const { Store } = await import("../src/store.ts");
  const { withReply } = await import("../src/team.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const sent = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: "capa.png", payload: {}, status: "done", client_id: null } as never) as any;
  store.insert("files", { bot_id: bot.id, conversation_id: conv.id, message_id: sent.id, origin: "bot_output", name: "capa.png", mime: "image/png", size_bytes: 10, local_path: "/ws/capa.png" } as never);
  const reply = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "deixa mais escura", payload: { reply_to: sent.id }, status: "done", client_id: null } as never) as any;
  assert.equal(withReply(store, reply), `[Replying to Orion's message, the file "capa.png" (/ws/capa.png)]\ndeixa mais escura`);
  const mine = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "", payload: { attachments: [{ name: "nota.pdf", path: "anexos/nota.pdf" }] }, status: "done", client_id: null } as never) as any;
  const again = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "lança essa", payload: { reply_to: mine.id }, status: "done", client_id: null } as never) as any;
  assert.equal(withReply(store, again), `[Replying to their own message, with the file "nota.pdf" (anexos/nota.pdf)]\nlança essa`);
});

test("F00-H2 an imported Bot (job already set) introduces itself through the engine, not the scripted questions", async () => {
  const m = model([say("Oi! Eu edito seus vídeos.")]);
  const t = await setup(m);
  try {
    const { botId, conv } = await t.bot("Video Editor");
    t.store.update("bots", botId, { description: "Corta vídeos brutos em vídeos prontos." });
    const before = t.store.all("messages").filter((x) => x.conversation_id === conv).length;
    t.agent.enqueue(botId, conv, null, true);
    await t.agent.idle();
    const after = t.store.all("messages").filter((x) => x.conversation_id === conv);
    assert.equal(after.length, before + 1);
    assert.equal(after.at(-1)!.body, "Oi! Eu edito seus vídeos.");
    const prompt = JSON.stringify(m.doStreamCalls.at(-1)!.prompt);
    assert.match(prompt, /just added to the user's account/);
    assert.doesNotMatch(prompt, /ask what they want to call you/);
  } finally { t.close(); }
});

test("F02-E5c on a call, talking to a Bot that waits on you ends the wait; the old run stays ended", async () => {
  const t = await setup(model([call("run_shell", { command: "touch x", reason: "Teste" }), say("respondendo a ligação")]));
  try {
    const { botId, conv } = await t.bot();
    await t.api("POST", `/v1/conversations/${conv}/messages`, { body: "faça" });
    while (!t.store.all("approvals").length) await new Promise((r) => setTimeout(r, 5));
    const waiting = t.store.all("runs").find((r) => r.status === "waiting_user")!;
    const spoken = t.store.insert("messages", { conversation_id: conv, author_kind: "user", author_bot_id: null, kind: "text",
      body: "Órion, você tá aí?", payload: { call_id: "c1", voice_call: true }, status: "done", client_id: null } as never);
    t.agent.enqueue(botId, conv, spoken as never);
    await t.agent.idle();
    await new Promise((r) => setTimeout(r, 50));
    assert.notEqual(t.store.get("runs", waiting.id)?.status, "running", "the stopped run must not come back as running");
    assert.notEqual(t.store.get("runs", waiting.id)?.status, "waiting_user");
    assert.ok(t.store.all("runs").every((r) => r.status !== "queued" && r.status !== "running"), "the call's message got its answer");
  } finally { t.close(); }
});
