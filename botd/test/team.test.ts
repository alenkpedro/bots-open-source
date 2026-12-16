// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Groups and Bot-to-Bot handoffs, with a mock model that answers per Bot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store, type Bot, type Conversation } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { createApi } from "../src/server.ts";
import { mentionedBots, MAX_HOPS } from "../src/team.ts";

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const finish = (unified: "stop" | "tool-calls") => ({ type: "finish", usage, finishReason: { unified, raw: unified } });
const say = (text: string) => [{ type: "text-start", id: "t" }, ...text.split(/(?<= )/).map((d) => ({ type: "text-delta", id: "t", delta: d })), { type: "text-end", id: "t" }, finish("stop")];
const call = (toolName: string, input: unknown) => [{ type: "tool-call", toolCallId: Math.random().toString(36).slice(2), toolName, input: JSON.stringify(input) }, finish("tool-calls")];

/** Each Bot (found by name in the system prompt) plays back its own steps; `seen` records what it was shown. */
function teamModel(script: Record<string, unknown[][]>) {
  const next: Record<string, number> = {};
  const seen: Record<string, string[]> = {};
  const model = new MockLanguageModelV4({
    doStream: async (opts: any) => {
      const system = String(opts.prompt.find((p: any) => p.role === "system")?.content ?? "");
      const name = /You are "([^"]+)"/.exec(system)?.[1] ?? "?";
      const last = opts.prompt.filter((p: any) => p.role === "user").at(-1);
      (seen[name] ??= []).push(JSON.stringify(last?.content ?? ""));
      const steps = script[name] ?? [];
      const parts = steps[next[name] = (next[name] ?? -1) + 1] ?? say("(fim)");
      return { stream: simulateReadableStream({ chunks: parts as never[], chunkDelayInMs: 0 }) };
    },
  });
  return { model, seen };
}

function team(script: Record<string, unknown[][]>, names = ["Orion", "Vega"]) {
  const { model, seen } = teamModel(script);
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-team-")), modelOverride: model, ackDelayMs: 60_000 });
  const bots: Record<string, Bot> = {}, direct: Record<string, Conversation> = {};
  for (const name of names) {
    bots[name] = store.insert("bots", { name, label: null, description: "", avatar_seed: name, model: null, pinned: false, hidden: false } as never) as Bot;
    direct[name] = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bots[name].id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  }
  return { store, agent, bots, direct, seen, server: createApi(store, agent, "secret") };
}

async function serve(server: ReturnType<typeof createApi>) {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: "Bearer secret", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() as any };
  };
  return { api, close: () => server.close() };
}

const lines = (t: ReturnType<typeof team>, convId: string) => t.store.all("messages").filter((m) => m.conversation_id === convId)
  .map((m) => `${m.author_kind === "bot" ? t.store.get("bots", m.author_bot_id!)!.name : m.author_kind}:${m.kind}:${m.body}`);
const runsOf = (t: ReturnType<typeof team>, name: string) => t.store.all("runs").filter((r) => r.bot_id === t.bots[name].id).length;

test("mentions: case-insensitive, longest name wins, '@Anabel' isn't '@Ana', never yourself", () => {
  const t = team({}, ["Ana", "Ana Luz", "Theo"]);
  const conv = { kind: "group", bot_ids: Object.values(t.bots).map((b) => b.id) } as Conversation;
  const names = (s: string, except?: string) => mentionedBots(t.store, conv, s, except).map((b) => b.name).sort();
  assert.deepEqual(names("oi @ana luz e @THEO"), ["Ana Luz", "Theo"]);
  assert.deepEqual(names("@Anabel chegou"), []);
  assert.deepEqual(names("@Ana, pode ver?"), ["Ana"]);
  assert.deepEqual(names("@Theo e @Ana", t.bots.Theo.id), ["Ana"]);
});

test("groups: 2–6 Bots; @mention wakes only that Bot; no mention wakes all, and NO_REPLY stays silent", async () => {
  const t = team({ Orion: [say("NO_REPLY")], Vega: [say("Oi! Tudo certo."), say("Pesquisando agora.")] });
  const { api, close } = await serve(t.server);
  try {
    assert.equal((await api("POST", "/v1/groups", { title: "Pesquisa", bot_ids: [t.bots.Orion.id] })).status, 400);
    const g = (await api("POST", "/v1/groups", { title: "Pesquisa", bot_ids: [t.bots.Orion.id, t.bots.Vega.id] })).json;
    assert.equal(g.kind, "group");

    await api("POST", `/v1/conversations/${g.id}/messages`, { body: "oi pessoal" });
    await t.agent.idle();
    assert.equal(runsOf(t, "Orion"), 1); assert.equal(runsOf(t, "Vega"), 1);
    assert.deepEqual(lines(t, g.id), ["user:text:oi pessoal", "Vega:text:Oi! Tudo certo."], "Orion stayed quiet, no empty bubble");

    await api("POST", `/v1/conversations/${g.id}/messages`, { body: "@vega pesquisa preço de SSD" });
    await t.agent.idle();
    assert.equal(runsOf(t, "Orion"), 1, "Orion wasn't mentioned");
    assert.equal(runsOf(t, "Vega"), 2);
    assert.match(t.seen.Vega.at(-1)!, /@vega pesquisa/);
  } finally { close(); }
});

test("groups: a Bot's @mention wakes the other Bot, which sees what was said", async () => {
  const t = team({ Orion: [say("@Vega pode conferir o orçamento?")], Vega: [say("Conferi: está certo.")] });
  const { api, close } = await serve(t.server);
  try {
    const g = (await api("POST", "/v1/groups", { bot_ids: [t.bots.Orion.id, t.bots.Vega.id] })).json;
    await api("POST", `/v1/conversations/${g.id}/messages`, { body: "@Orion monta o orçamento" });
    await t.agent.idle();
    assert.deepEqual(lines(t, g.id), ["user:text:@Orion monta o orçamento", "Orion:text:@Vega pode conferir o orçamento?", "Vega:text:Conferi: está certo."]);
    assert.match(t.seen.Vega[0], /\[Orion\]: @Vega pode conferir/);
  } finally { close(); }
});

test(`groups: Bots mentioning each other stop after ${MAX_HOPS} hops`, async () => {
  const ping = Array.from({ length: 10 }, () => say("@Vega sua vez"));
  const pong = Array.from({ length: 10 }, () => say("@Orion sua vez"));
  const t = team({ Orion: ping, Vega: pong });
  const { api, close } = await serve(t.server);
  try {
    const g = (await api("POST", "/v1/groups", { bot_ids: [t.bots.Orion.id, t.bots.Vega.id] })).json;
    await api("POST", `/v1/conversations/${g.id}/messages`, { body: "@Orion começa" });
    await t.agent.idle();
    assert.equal(runsOf(t, "Orion") + runsOf(t, "Vega"), MAX_HOPS + 1);
  } finally { close(); }
});

test("message_bot: the two Bots talk in their own thread; each chat gets a line that opens it", async () => {
  const t = team({
    Orion: [call("message_bot", { bot: "vega", text: "Oi Vega, tudo bem?" }), say("Mandei um oi pra Vega."), say("A Vega mandou um oi de volta.")],
    Vega: [say("Oi Orion! Tudo ótimo por aqui.")],
  });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "fala com a Vega" });
    await t.agent.idle();
    const pair = t.store.all("conversations").find((c) => c.kind === "pair")!;
    assert.deepEqual([...pair.bot_ids].sort(), [t.bots.Orion.id, t.bots.Vega.id].sort());
    assert.deepEqual(lines(t, pair.id), ["Orion:text:Oi Vega, tudo bem?", "Vega:text:Oi Orion! Tudo ótimo por aqui."]);
    assert.deepEqual(lines(t, t.direct.Orion.id), [
      "user:text:fala com a Vega",
      "Orion:handoff:Oi Vega, tudo bem?",
      "Orion:text:Mandei um oi pra Vega.",
      "Orion:text:A Vega mandou um oi de volta.",
    ]);
    // Vega's chat: one line, "2 mensagens com Orion", that opens the thread.
    const vega = t.store.all("messages").filter((m) => m.conversation_id === t.direct.Vega.id);
    assert.equal(vega.length, 1);
    assert.equal(vega[0].kind, "handoff");
    assert.equal(vega[0].payload.pair_conversation_id, pair.id);
    assert.equal(vega[0].payload.count, 2);
    assert.match(t.seen.Vega[0], /Orion/);
    assert.match(t.seen.Orion.at(-1)!, /answered in your thread/);
    assert.ok(t.store.all("runs").some((r) => r.bot_id === t.bots.Vega.id && r.conversation_id === pair.id), "Vega works in the thread");
  } finally { close(); }
});

test("a Bot with nothing more to say in the thread stays quiet, and nobody is woken", async () => {
  const t = team({ Orion: [call("message_bot", { bot: "Vega", text: "Valeu, até mais!" }), say("Me despedi da Vega.")], Vega: [say("NO_REPLY")] });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "se despede da Vega" });
    await t.agent.idle();
    const pair = t.store.all("conversations").find((c) => c.kind === "pair")!;
    assert.deepEqual(lines(t, pair.id), ["Orion:text:Valeu, até mais!"]);
    assert.equal(runsOf(t, "Orion"), 1, "Orion wasn't woken again");
  } finally { close(); }
});

test("you can read the Bots' thread but not write in it", async () => {
  const t = team({ Orion: [call("message_bot", { bot: "Vega", text: "oi" }), say("ok")], Vega: [say("oi!")] });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "fala com a Vega" });
    await t.agent.idle();
    const pair = t.store.all("conversations").find((c) => c.kind === "pair")!;
    const res = await api("POST", `/v1/conversations/${pair.id}/messages`, { body: "posso entrar?" });
    assert.equal(res.status, 403);
  } finally { close(); }
});

test("message_bot: unknown name lists the teammates; you can't message yourself", async () => {
  const t = team({ Orion: [call("message_bot", { bot: "Orion", text: "oi" }), say("ok")] });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "teste" });
    await t.agent.idle();
    assert.equal(lines(t, t.direct.Vega.id).length, 0);
    const toolResult = t.seen.Orion.length; // the model was called again after the tool
    assert.equal(toolResult, 2);
  } finally { close(); }
});

test("message_bot inside a group asks the member right there, as an @mention", async () => {
  const t = team({ Orion: [call("message_bot", { bot: "Vega", text: "revisa o texto?" }), say("NO_REPLY")], Vega: [say("Revisado, ficou ótimo.")] });
  const { api, close } = await serve(t.server);
  try {
    const g = (await api("POST", "/v1/groups", { bot_ids: [t.bots.Orion.id, t.bots.Vega.id] })).json;
    await api("POST", `/v1/conversations/${g.id}/messages`, { body: "@Orion pede revisão" });
    await t.agent.idle();
    assert.deepEqual(lines(t, g.id), ["user:text:@Orion pede revisão", "Orion:text:@Vega revisa o texto?", "Vega:text:Revisado, ficou ótimo."]);
    assert.equal(lines(t, t.direct.Vega.id).length, 0, "nothing went to Vega's own chat");
  } finally { close(); }
});

test("safety net stays out of the way when the helper asks the user something first", async () => {
  const t = team({
    Orion: [call("message_bot", { bot: "Vega", text: "organiza a pasta?" }), say("Pedi para a Vega.")],
    Vega: [call("ask_question", { prompt: "Posso mover os arquivos?", options: ["Sim", "Não"] }), say("Te perguntei antes de mexer.")],
  });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "pede pra Vega organizar" });
    await t.agent.idle();
    assert.equal(lines(t, t.direct.Orion.id).filter((l) => l.startsWith("Vega:")).length, 0, "nothing sent back yet");
  } finally { close(); }
});

test("a Bot outside the channel gets the message in the two Bots' thread, not 'he isn't in this group' (Alex, 14/11)", async () => {
  const t = team({ Orion: [call("message_bot", { bot: "Theo", text: "começa o roteiro do 05 pelos briefings" }), say("Passei para o Theo.")], Theo: [say("Combinado.")] }, ["Orion", "Vega", "Theo"]);
  const { api, close } = await serve(t.server);
  try {
    const g = (await api("POST", "/v1/groups", { bot_ids: [t.bots.Orion.id, t.bots.Vega.id] })).json;
    await api("POST", `/v1/conversations/${g.id}/messages`, { body: "@Orion chama o Theo" });
    await t.agent.idle();
    assert.ok(runsOf(t, "Theo") >= 1, "Theo was woken");
    const pair = t.store.all("conversations").find((c) => c.kind === "pair" && c.bot_ids.includes(t.bots.Orion.id) && c.bot_ids.includes(t.bots.Theo.id));
    assert.ok(pair, "in the two Bots' thread: " + JSON.stringify(t.store.all("conversations").map((c) => [c.kind, c.bot_ids.length])) + " " + JSON.stringify(lines(t, g.id)));
    assert.ok(t.store.all("messages").some((m) => m.conversation_id === pair!.id && /roteiro do 05/.test(m.body)));
  } finally { close(); }
});

test("Ensinar uma tarefa: a lesson recording comes with instructions to turn it into a skill guide", async () => {
  const t = team({ Orion: [say("Aprendi: 3 passos.")] });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, {
      body: "Gravei como faço esta tarefa: exportar o vídeo",
      attachments: [{ file_id: "f1", name: "Ensino 2026-10-14 16h20.mov", path: "anexos/ab12-Ensino 2026-10-14 16h20.mov", mime: "video/quicktime", teach: "1" }],
    });
    await t.agent.idle();
    const seen = t.seen.Orion[0];
    assert.match(seen, /Lesson: the user did a task themselves on YOUR computer/);
    assert.match(seen, /ffmpeg/);
    assert.match(seen, /habilidades\//);
    // A normal video attachment is just an attachment.
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, {
      body: "olha esse vídeo", attachments: [{ file_id: "f2", name: "clip.mov", path: "anexos/cd34-clip.mov", mime: "video/quicktime" }],
    });
    await t.agent.idle();
    assert.doesNotMatch(t.seen.Orion.at(-1)!, /Lesson:/);
  } finally { close(); }
});

test("Auto-review: a read-only Mac command runs without a card (shown as auto-approved); a risky one still asks", async () => {
  const t = team({ Orion: [call("run_shell", { command: "ls", reason: "Listar a pasta" }), say("Listei."), call("run_shell", { command: "rm -rf lixo", reason: "Apagar a pasta lixo" }), say("Esperando você.")] });
  (t.store as any).updateSettings({ local_execution: "auto_review" });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "lista a pasta" });
    await t.agent.idle();
    const auto = t.store.all("approvals")[0];
    assert.equal(auto.status, "approved");
    assert.equal(auto.payload.reviewed, "auto");

    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "apaga a pasta lixo" });
    for (let i = 0; i < 100 && !t.store.all("approvals").some((a) => a.status === "pending"); i++) await new Promise((r) => setTimeout(r, 10));
    const pending = t.store.all("approvals").find((a) => a.status === "pending");
    assert.ok(pending, "rm still needs the user");
    await api("POST", `/v1/approvals/${pending!.id}`, { decision: "rejected" });
    await t.agent.idle();
  } finally { close(); }
});

test("drafts: a Bot proposes an e-mail as a card; you edit and send it; the Bot sees the outcome", async () => {
  const t = team({ Orion: [call("propose_draft", { channel: "email", to: "cliente@exemplo.com", subject: "Versão final", body: "Oi! Segue o link." }), say("Deixei o rascunho pra você."), say("Vi que você enviou.")] });
  const { api, close } = await serve(t.server);
  try {
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "escreve o e-mail pro cliente" });
    await t.agent.idle();
    const draft = t.store.all("messages").find((m) => m.kind === "draft")!;
    assert.equal(draft.payload.draft_status, "pending");
    assert.equal(draft.payload.to, "cliente@exemplo.com");
    const edited = await api("PATCH", `/v1/messages/${draft.id}/draft`, { draft_status: "sent", body: "Oi! Segue o link da versão final." });
    assert.equal(edited.status, 200);
    assert.equal((await api("PATCH", `/v1/messages/${draft.id}/draft`, { draft_status: "enviado" })).status, 400);
    await api("POST", `/v1/conversations/${t.direct.Orion.id}/messages`, { body: "mandei" });
    await t.agent.idle();
    const { draftNote } = await import("../src/drafts.ts");
    const note = draftNote(t.store.get("messages", draft.id)!);
    assert.match(note, /e-mail to cliente@exemplo.com \("Versão final"\) — the user sent it/);
    assert.match(note, /versão final\.$/, "the Bot sees your edited text");
  } finally { close(); }
});

test("the main Bot: it knows it coordinates; the others know whom to ask", async () => {
  const { Store } = await import("../src/store.ts");
  const { turnContext } = await import("../src/team.ts");
  const store = new Store(null);
  const vega = store.insert("bots", { name: "Vega", label: null, description: "", avatar_seed: "a", model: null, pinned: false, hidden: false } as never);
  const orion = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "b", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [orion.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = { id: "r", conversation_id: conv.id, trigger_message_id: null } as never;
  // Nothing chosen: the oldest (Vega) is the main one.
  assert.match(turnContext(store, run, orion as never).rules, /Vega is the user's main Bot/);
  assert.match(turnContext(store, run, vega as never).rules, /You are the user's main Bot/);
  store.updateSettings?.({ primary_bot_id: orion.id } as never);
  (store.settings() as { primary_bot_id?: string }).primary_bot_id = orion.id;
  assert.match(turnContext(store, run, vega as never).rules, /Orion is the user's main Bot/);
});

test("dropSilent: the quiet marker after real text is left out; alone it stays", async () => {
  const { dropSilent, SILENT } = await import("../src/team.ts");
  assert.equal(dropSilent("libera os cargos também.\nNO_REPLY"), "libera os cargos também.");
  assert.equal(dropSilent("NO_REPLY\nOi, Alex"), "Oi, Alex");
  assert.equal(dropSilent("  NO_REPLY "), SILENT);
  assert.equal(dropSilent("o NO_REPLY no meio fica"), "o NO_REPLY no meio fica");
});

test("message_bot with a missing name or text sends nothing and says why", async () => {
  const { findBot, handOff } = await import("../src/team.ts");
  const store = new Store(null, { display_name: "Alex" });
  const a = store.insert("bots", { name: "Chefe", label: null, description: "", onboarding_step: "done" } as never) as Bot;
  store.insert("bots", { name: "Faísca", label: null, description: "", onboarding_step: "done" } as never);
  assert.equal(findBot(store, "", a.id), undefined);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [a.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const run = store.insert("runs", { bot_id: a.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never) as never;
  let sent = 0;
  assert.match(handOff(store, () => { sent++; }, run, a, "", "oi"), /needs "bot"/);
  assert.match(handOff(store, () => { sent++; }, run, a, "Faísca", "  "), /Nothing was sent/);
  assert.equal(sent, 0);
});

import { SCREEN_RULE, turnContext } from "../src/team.ts";
import type { Message as ScreenMsg, Run as ScreenRun } from "../src/store.ts";
test("a question about the screen (Atalhos) gets the short-answer rule; a normal message doesn't (Alex, 30/10)", () => {
  const store = new Store(null, { display_name: "Alex" });
  const bot = store.insert("bots", { name: "Atlas", label: null, description: "", onboarding_step: "done" } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const ask = (payload: object) => {
    const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "o que é isso?", payload, status: "done", client_id: null } as never) as ScreenMsg;
    return turnContext(store, store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: m.id, model: "x", status: "running" } as never) as ScreenRun, bot);
  };
  assert.ok(ask({ screen: true }).rules.includes(SCREEN_RULE));
  assert.ok(!ask({}).rules.includes(SCREEN_RULE));
});

import { askBriefing } from "../src/tools.ts";
test("a video edit's briefing: up to 5 questions in one card, readable as text by an older app (Alex, 30/10)", () => {
  const store = new Store(null, { display_name: "Alex" });
  const bot = store.insert("bots", { name: "Tom", label: null, description: "", onboarding_step: "done" } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never) as never;
  assert.match(askBriefing(store, run, bot, "", [{ prompt: "Só uma?" }]), /2 to 5 questions/);
  assert.match(askBriefing(store, run, bot, "Antes de editar", [
    { prompt: "Que cara de efeito sonoro?", options: ["Vox clássico", "Mais pancada"] },
    { prompt: "Alguma referência?" },
  ]), /Briefing shown/);
  const m = store.all("messages").find((x) => x.kind === "question")!;
  assert.equal((m.payload as any).briefing.length, 2);
  assert.ok((m.payload as any).question_id);
  assert.match(m.body, /^Antes de editar\n1\. Que cara de efeito sonoro\? \(Vox clássico \/ Mais pancada\)\n2\. Alguma referência\?$/);
  assert.match(askBriefing(store, run, bot, "Antes de editar", [{ prompt: "a" }, { prompt: "b" }]), /still open/);
});
