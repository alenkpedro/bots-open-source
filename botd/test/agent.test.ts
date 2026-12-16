// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store, type Message } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { createApi } from "../src/server.ts";
import { blockedReason } from "../src/tools.ts";

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const finish = (unified: "stop" | "tool-calls") => ({ type: "finish", usage, finishReason: { unified, raw: unified } });
const say = (text: string) => [{ type: "text-start", id: "t" }, ...text.split(/(?<= )/).map((d) => ({ type: "text-delta", id: "t", delta: d })), { type: "text-end", id: "t" }];
const call = (toolName: string, input: unknown, id = Math.random().toString(36).slice(2)) => ({ type: "tool-call", toolCallId: id, toolName, input: JSON.stringify(input) });

/** A mock model that plays back one scripted response per step. */
function scriptedModel(steps: unknown[][]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const parts = steps[i++] ?? [...say("(no more steps)"), finish("stop")];
      return { stream: simulateReadableStream({ chunks: parts as never[], chunkDelayInMs: 0 }) };
    },
  });
}

function setup(model: ReturnType<typeof scriptedModel> | null) {
  const dir = mkdtempSync(join(tmpdir(), "botd-test-"));
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: dir, modelOverride: model });
  const server = createApi(store, agent, "secret");
  return { dir, store, agent, server };
}

async function listen(server: ReturnType<typeof createApi>) {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api = async (method: string, path: string, body?: unknown, token = "secret") => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() as any };
  };
  return { api, close: () => server.close() };
}

const convoText = (store: Store, convId: string) =>
  store.all("messages").filter((m) => m.conversation_id === convId).map((m) => `${m.author_kind}:${m.kind}:${m.body}`);

test("scripted mode (no API key): a new Bot asks its focus, then its name, then offers first tasks", async () => {
  const { store, agent, server } = setup(null);
  const { api, close } = await listen(server);
  try {
    const created = await api("POST", "/v1/bots", {});
    assert.equal(created.status, 200);
    await agent.idle();
    const conv = created.json.conversation.id;
    const focus = store.all("questions")[0];
    assert.match(focus.prompt, /com o que você mais quer ajuda/);
    assert.deepEqual(focus.options, ["E-mail e mensagens", "Pesquisa na web", "Lembretes e rotinas", "Código e GitHub"]);
    assert.equal((await api("POST", `/v1/questions/${focus.id}/answer`, { answer: "Pesquisa na web" })).status, 200);
    await agent.idle();
    const bot = store.all("bots")[0];
    assert.equal(bot.label, "Pesquisa");
    assert.match(bot.description, /link de cada coisa/);
    const name = store.all("questions").find((q) => q.id !== focus.id)!;
    assert.match(name.prompt, /como você quer me chamar/);
    assert.equal(name.options.length, 3);
    assert.equal((await api("POST", `/v1/questions/${name.id}/answer`, { answer: "Atlas" })).status, 200);
    await agent.idle();
    assert.equal(store.all("bots")[0].name, "Atlas");
    assert.equal((await api("POST", `/v1/questions/${name.id}/answer`, { answer: "Pixel" })).status, 409, "a question can only be answered once");
    const start = store.all("questions").find((q) => q.id !== focus.id && q.id !== name.id)!;
    assert.match(start.prompt, /começar por uma destas/);
    assert.equal(start.options.length, 3);
    assert.ok(convoText(store, conv).some((t) => /pode me chamar de Atlas/.test(t)));
    // Picking a first task is a real request: without an engine, the Bot explains how to get one.
    await api("POST", `/v1/questions/${start.id}/answer`, { answer: start.options[0] });
    await agent.idle();
    assert.match(convoText(store, conv).at(-1)!, /motor/i);
  } finally { close(); }
});

test("onboarding: your own words become the Bot's job; an existing job and label are kept", async () => {
  const { store, agent, server } = setup(null);
  const { api, close } = await listen(server);
  try {
    const created = await api("POST", "/v1/bots", {});
    await agent.idle();
    const focus = store.all("questions")[0];
    await api("POST", `/v1/questions/${focus.id}/answer`, { answer: "Cuidar das finanças da casa" });
    await agent.idle();
    const bot = store.all("bots")[0];
    assert.equal(bot.description, "Cuidar das finanças da casa");
    assert.equal(bot.label, null);
    const name = store.all("questions").find((q) => q.id !== focus.id)!;
    await api("POST", `/v1/questions/${name.id}/answer`, { answer: "Cofre" });
    await agent.idle();
    assert.match(convoText(store, created.json.conversation.id).at(-1)!, /Cofre. Me diga a primeira tarefa/);
    assert.equal(store.all("questions").length, 2, "no task suggestions for a focus of your own");
  } finally { close(); }
});

test("model mode: ack → approval → shell → file card → summary, in that order", async () => {
  const model = scriptedModel([
    [call("send_update", { text: "Criando agora." }), finish("tool-calls")],
    [call("run_shell", { command: "printf oi > teste.txt", reason: "Criar o teste.txt" }), finish("tool-calls")],
    [call("share_file", { path: "teste.txt" }), finish("tool-calls")],
    [...say("Pronto: criei o `teste.txt`. Quer que eu faça mais algo?"), finish("stop")],
  ]);
  const { dir, store, agent, server } = setup(model);
  // auto-approve like a user clicking Allow
  store.subscribe((c) => { if (c.table === "approvals" && c.row.status === "pending") setTimeout(() => agent.decideApproval(c.row.id, "approved"), 5); });
  const { api, close } = await listen(server);
  try {
    const bot = store.insert("bots", { name: "Editor", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
    const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
    const sent = await api("POST", `/v1/conversations/${conv.id}/messages`, { body: "crie teste.txt com oi", client_id: "c1" });
    const dup = await api("POST", `/v1/conversations/${conv.id}/messages`, { body: "crie teste.txt com oi", client_id: "c1" });
    assert.equal(dup.json.id, sent.json.id, "client_id makes sends idempotent");
    await agent.idle();
    const kinds = store.all("messages").filter((m) => m.conversation_id === conv.id).map((m: Message) => `${m.author_kind}:${m.kind}`);
    assert.deepEqual(kinds, ["user:text", "bot:text", "bot:approval", "bot:file", "bot:text"]);
    assert.equal(readFileSync(join(dir, "workspace", "teste.txt"), "utf8"), "oi");
    assert.equal(store.all("files")[0].size_bytes, 2);
    assert.equal(store.all("runs").at(-1)!.status, "done");
    assert.equal(store.all("messages").at(-1)!.status, "done");
    assert.equal(store.all("messages").at(-1)!.body, "Pronto: criei o `teste.txt`. Quer que eu faça mais algo?");
    assert.equal(store.all("messages")[1].body, "Criando agora.");
  } finally { close(); }
});

test("rejected approval: the command does not run", async () => {
  const model = scriptedModel([
    [call("run_shell", { command: "touch nope.txt", reason: "Criar arquivo" }), finish("tool-calls")],
    [...say("Ok, não criei."), finish("stop")],
  ]);
  const { dir, store, agent } = setup(model);
  store.subscribe((c) => { if (c.table === "approvals" && c.row.status === "pending") setTimeout(() => agent.decideApproval(c.row.id, "rejected"), 5); });
  const bot = store.insert("bots", { name: "B", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const msg = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "faça", payload: {}, status: "done", client_id: null } as never);
  agent.enqueue(bot.id, conv.id, msg as Message);
  await agent.idle();
  assert.equal(existsSync(join(dir, "workspace", "nope.txt")), false);
  assert.equal(store.all("approvals")[0].status, "rejected");
});

test("dangerous commands are refused before asking", () => {
  for (const c of ["sudo rm -rf /", "rm -rf ~", "security dump-keychain", "defaults write com.apple.x y", ":(){ :|:& };:"]) assert.ok(blockedReason(c), c);
  for (const c of ["ls -la", "printf oi > teste.txt", "rm -rf ./build"]) assert.equal(blockedReason(c), null, c);
});

test("API requires the token", async () => {
  const { server } = setup(null);
  const { api, close } = await listen(server);
  try { assert.equal((await api("GET", "/v1/snapshot", undefined, "wrong")).status, 401); }
  finally { close(); }
});

test("deleting a Bot cascades like the SQL schema", async () => {
  const { store, agent, server } = setup(null);
  const { api, close } = await listen(server);
  try {
    const { json } = await api("POST", "/v1/bots", { name: "Temp" });
    await agent.idle();
    assert.equal((await api("DELETE", `/v1/bots/${json.bot.id}`)).status, 200);
    assert.equal(store.all("bots").length, 0);
    assert.equal(store.all("conversations").length, 0);
    assert.equal(store.all("messages").length, 0);
  } finally { close(); }
});

test("connector cards: once per app per chat, none when it's already connected", async () => {
  const { Store } = await import("../src/store.ts");
  const { suggestConnector } = await import("../src/onboarding.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Carta", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = { id: "r", conversation_id: conv.id, bot_id: bot.id } as any;
  assert.match(suggestConnector(store, run, bot, "google", "Pra ler seus e-mails."), /Showed a card/);
  assert.match(suggestConnector(store, run, bot, "google", "de novo"), /already a card/);
  assert.match(suggestConnector(store, run, bot, "gmail", "x"), /Unknown app/);
  const card = store.all("messages").find((m) => m.kind === "connector_card")!;
  assert.deepEqual(card.payload, { catalog_id: "google", name: "Google" });
  store.insert("connectors", { kind: "mcp", provider: "github", display_name: "GitHub", url: null, config: {}, approval: "ask", catalog_id: "github", enabled: true, status: "ok" } as never);
  assert.match(suggestConnector(store, run, bot, "github", "x"), /already connected/);
  // Connected but refusing (Pixel's Google, 31/10): the Reconectar card, once an hour.
  assert.match(suggestConnector(store, run, bot, "github", "O login venceu.", true), /Showed a card to reconnect/);
  assert.match(suggestConnector(store, run, bot, "github", "de novo", true), /already a card to reconnect/);
  const again = store.all("messages").find((m) => m.kind === "connector_card" && m.payload.reconnect === true)!;
  assert.deepEqual(again.payload, { catalog_id: "github", name: "GitHub", reconnect: true });
});

test("a turn cut off by botd restarting goes on once when it's back (Zoe, 23/10)", async () => {
  const { store, agent } = setup(null);
  const bot = store.insert("bots", { name: "Zoe", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const msg = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "coloca no announcement", payload: {}, status: "done", client_id: null } as never) as any;
  const cut = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: msg.id, status: "error", error: "botd restarted",
    started_at: new Date().toISOString(), finished_at: new Date().toISOString() } as never) as any;
  agent.start();
  const again = store.all("runs").filter((r) => r.bot_id === bot.id && r.id !== cut.id);
  assert.equal(again.length, 1, "carried on once");
  assert.equal(again[0].trigger_message_id, msg.id);
  assert.equal(store.get("runs", cut.id)!.error, "botd restarted (carried on)");
});

test("modo direto on the API brains too: no send_update, nothing written between steps, only the result (Alex, 26/10)", async () => {
  const model = scriptedModel([
    [call("send_update", { text: "Vou procurar agora." }), finish("tool-calls")],
    [...say("Achei a lista, vou conferir."), call("send_update", { text: "Conferindo." }), finish("tool-calls")],
    [...say("São 3 itens, o mais barato custa R$ 40."), finish("stop")],
  ]);
  const { store, agent, server } = setup(model);
  store.updateSettings({ direct_mode: true } as never);
  const { api, close } = await listen(server);
  try {
    const bot = store.insert("bots", { name: "Editor", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
    const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
    await api("POST", `/v1/conversations/${conv.id}/messages`, { body: "procura os preços", client_id: "c1" });
    await agent.idle();
    assert.deepEqual(convoText(store, conv.id).filter((l) => l.startsWith("bot:text")), ["bot:text:São 3 itens, o mais barato custa R$ 40."]);
  } finally { close(); }
});
