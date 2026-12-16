// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots on agent CLIs: streaming, session resume, file cards, approvals through the real MCP bridge,
// Grok's blocked commands, and a clean environment for the child process.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Message } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { dropCallTurns, stepDurations, callTurnWaiting, SNAPSHOT_LIMITS } from "../src/cli-agent.ts";
import { expressiveReaction } from "../src/memory.ts";

const FIX = join(import.meta.dirname, "fixtures");
const LOG = join(mkdtempSync(join(tmpdir(), "botd-cli-")), "calls.jsonl");
const CODEX_HOME = mkdtempSync(join(tmpdir(), "botd-codex-"));
before(() => {
  process.env.BOTD_CLAUDE_BIN = join(FIX, "fake-claude.mjs");
  process.env.BOTD_GROK_BIN = join(FIX, "fake-grok.mjs");
  process.env.BOTD_CURSOR_BIN = join(FIX, "fake-cursor.mjs");
  process.env.BOTD_CODEX_BIN = join(FIX, "fake-codex.mjs");
  process.env.BOTD_OPENCODE_BIN = join(FIX, "fake-opencode.mjs");
  process.env.BOTD_ANTIGRAVITY_BIN = join(FIX, "fake-agy.mjs");
  process.env.BOTD_CODEX_HOME = CODEX_HOME;
  writeFileSync(join(CODEX_HOME, "auth.json"), "{}");
  process.env.BOTD_LMSTUDIO_URL = "http://127.0.0.1:9/v1";
  process.env.BOTD_OLLAMA_URL = "http://127.0.0.1:9/v1";
  process.env.FAKE_LOG = LOG;
  process.env.BOTD_PASS_ENV = "FAKE_LOG";
  process.env.CLAUDE_CODE_CHILD_SESSION = "1"; // must NOT reach the CLI
});
// Claude Code gets its words on stdin now (live turns: the input stays open for what you send meanwhile):
// they're put back after -p here, so the tests read the prompt the same way for every engine.
const rawCalls = () => readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const calls = () => rawCalls()
  .map((c) => { if (!c.argv) return c; const p = c.argv.indexOf("-p"); return p >= 0 && (c.argv[p + 1] ?? "--").startsWith("--") && c.prompt !== undefined ? { ...c, argv: [...c.argv.slice(0, p + 1), c.prompt, ...c.argv.slice(p + 1)] } : c; });
// Other Claude calls (a quick check after a turn, the command judge) can land in the log after the
// turn itself, so each test looks only at its engine's turns, by an argument only that CLI gets.
const TURN_ARG = { claude: "--append-system-prompt", grok: "streaming-json", codex: "--skip-git-repo-check", opencode: "--pure", antigravity: "--mode" };
const turns = (engine?: keyof typeof TURN_ARG) =>
  calls().filter((c) => c.argv && (engine ? [TURN_ARG[engine]] : Object.values(TURN_ARG)).some((a) => c.argv.includes(a)));

function setup(engine: string) {
  const root = mkdtempSync(join(tmpdir(), "botd-cli-root-"));
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: root, ackDelayMs: 150 });
  const bot = store.insert("bots", { name: "Atlas", label: null, description: "Organiza arquivos.", avatar_seed: "x", model: engine, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const send = async (body: string) => {
    const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
    agent.enqueue(bot.id, conv.id, m);
    await agent.idle();
  };
  // The step-by-step line ("Passo a passo") is left out: these tests read what the Bot says.
  const thread = () => store.all("messages").filter((m) => m.conversation_id === conv.id && m.author_kind !== "user" && !m.payload?.steps);
  return { root, store, agent, send, thread };
}

test("a topic has its own Claude Code session, and the chat's goes on apart; nobody answers the topic's title (topics.ts)", async () => {
  const t = setup("cli:claude");
  const conv = t.store.all("conversations")[0];
  const bot = t.store.all("bots")[0];
  const resumed = () => { const c = turns("claude").at(-1)!; const i = c.argv.indexOf("--resume"); return i >= 0 ? c.argv[i + 1] : null; };
  const sessionOf = (n: number) => t.store.all("runs").filter((r) => r.engine_session).at(n)?.engine_session ?? null;
  await t.send("oi");
  const main = sessionOf(-1);
  const before = turns("claude").length;
  const root = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "Episódio 4",
    payload: { topic: { title: "Episódio 4", state: "open" } }, status: "done", client_id: null } as never) as Message;
  t.agent.enqueue(bot.id, conv.id, root);
  await t.agent.idle();
  assert.equal(turns("claude").length, before, "the title isn't answered");
  const inTopic = async (body: string) => {
    const m = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload: {},
      status: "done", client_id: null, thread_parent_id: root.id } as never) as Message;
    t.agent.enqueue(bot.id, conv.id, m);
    await t.agent.idle();
  };
  await inTopic("corta o episódio");
  assert.equal(resumed(), null, "the topic doesn't pick up the chat's session");
  assert.match(String(turns("claude").at(-1)!.prompt ?? ""), /topic "Episódio 4"/);
  const topicSession = sessionOf(-1);
  assert.notEqual(topicSession, main);
  await inTopic("e o som?");
  assert.equal(resumed(), topicSession, "the topic picks up its own");
  await t.send("e no grupo?");
  assert.equal(resumed(), main, "the chat picks up its own");
});

test("files go to the chat of the Bot that wrote them, even when two Bots work at once", async () => {
  const t = setup("cli:claude");
  const atlas = t.store.all("bots").find((b) => b.name === "Atlas")!;
  const orion = t.store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "z", model: "cli:claude", pinned: false, hidden: false } as never);
  const orionChat = t.store.insert("conversations", { kind: "direct", title: null, bot_ids: [orion.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const atlasChat = t.store.all("conversations").find((c) => c.bot_ids.includes(atlas.id))!;
  const ask = (botId: string, conv: string, body: string) => {
    const m = t.store.insert("messages", { conversation_id: conv, author_kind: "user", author_bot_id: null, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
    t.agent.enqueue(botId, conv, m);
  };
  ask(atlas.id, atlasChat.id, "SLOW");
  await new Promise((r) => setTimeout(r, 30));
  ask(orion.id, orionChat.id, "SLOWWRITE:reddit-respostas.md");
  await t.agent.idle();
  const cards = (conv: string) => t.store.all("messages").filter((m) => m.conversation_id === conv && m.kind === "file").map((m) => m.body);
  assert.deepEqual(cards(orionChat.id), ["reddit-respostas.md"], "Orion's file is in Orion's chat");
  assert.deepEqual(cards(atlasChat.id), [], "and not in Atlas's");
});

test("a file the Bot rewrites is a new version: a new card, and the first card still opens the first version", async () => {
  const t = setup("cli:claude");
  await t.send("WRITE:plano.md=primeira");
  await t.send("WRITE:plano.md=segunda versão");
  const cards = t.store.all("messages").filter((m) => m.kind === "file");
  assert.deepEqual(cards.map((m) => [m.body, m.payload.version]), [["plano.md", 1], ["plano.md", 2]]);
  const files = cards.map((m) => t.store.get("files", m.payload.file_id as string)!);
  assert.notEqual(files[0].local_path, files[1].local_path, "each version has its own copy");
  assert.equal(readFileSync(files[0].local_path, "utf8"), "primeira");
  assert.equal(readFileSync(files[1].local_path, "utf8"), "segunda versão");
  assert.equal(readFileSync(join(t.root, "workspace", "plano.md"), "utf8"), "segunda versão", "the Bot's own file is untouched");
});

test("a workspace past the file map's limit says so once in the chat, and the Bot's own file still arrives", async () => {
  const t = setup("cli:claude");
  mkdirSync(join(t.root, "workspace"), { recursive: true });
  for (const n of [1, 2, 3]) writeFileSync(join(t.root, "workspace", `velho-${n}.png`), "x");
  const files = SNAPSHOT_LIMITS.files;
  SNAPSHOT_LIMITS.files = 2;
  try {
    await t.send("WRITE:plano.md=primeira");
    await t.send("WRITE:plano.md=segunda");
  } finally { SNAPSHOT_LIMITS.files = files; }
  const notices = t.store.all("messages").filter((m) => m.kind === "status" && /passou de/.test(m.body ?? ""));
  assert.equal(notices.length, 1, "once per conversation");
  assert.equal(t.store.all("messages").filter((m) => m.kind === "file").length, 2, "what its tools wrote still becomes a card");
});

test("in a group, Bots named together speak one after the other, and the second reads the first", async () => {
  const t = setup("cli:claude");
  const vega = t.store.insert("bots", { name: "Vega", label: null, description: "", avatar_seed: "y", model: "cli:claude", pinned: false, hidden: false } as never);
  const atlas = t.store.all("bots").find((b) => b.name === "Atlas")!;
  const group = t.store.insert("conversations", { kind: "group", title: "Time", bot_ids: [atlas.id, vega.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const m = t.store.insert("messages", { conversation_id: group.id, author_kind: "user", author_bot_id: null, kind: "text", body: "@Atlas @Vega SLOW", payload: {}, status: "done", client_id: null } as never) as Message;
  t.agent.enqueue(atlas.id, group.id, m);
  t.agent.enqueue(vega.id, group.id, m);
  await t.agent.idle();
  const said = t.store.all("messages").filter((x) => x.conversation_id === group.id && x.author_kind === "bot" && x.kind === "text");
  assert.deepEqual(said.slice(0, 2).map((x) => x.author_bot_id), [atlas.id, vega.id], "one after the other");
  assert.ok(said.every((x, i) => i === 0 || x.created_at >= said[i - 1].created_at));
  const vegaFirst = calls().find((c) => c.argv.join(" ").includes("You are Vega, and only Vega")).argv;
  assert.match(vegaFirst[vegaFirst.indexOf("-p") + 1], /\[Atlas\]: Eco:/, "Vega's first turn already reads what Atlas said");
});

test("when the main brain hits its usage limit, the Bot says so and carries on with its reserve", async () => {
  const t = setup("cli:claude|cli:grok");
  await t.send("LIMIT");
  const thread = t.thread();
  assert.ok(thread.some((m) => m.kind === "status" && /chegou no limite de uso; continuei com Grok CLI/.test(m.body)), "says it switched");
  assert.equal(t.store.all("runs").at(-1)!.engine, "cli:grok");
  assert.equal(t.store.all("runs").at(-1)!.status, "done");
});

test("Claude Code in a group: each Bot resumes its own session, never another member's", async () => {
  const t = setup("cli:claude");
  const vega = t.store.insert("bots", { name: "Vega", label: "Growth", description: "", avatar_seed: "y", model: "cli:claude", pinned: false, hidden: false } as never);
  const atlas = t.store.all("bots").find((b) => b.name === "Atlas")!;
  const group = t.store.insert("conversations", { kind: "group", title: "Time", bot_ids: [atlas.id, vega.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const say = async (botId: string, body: string) => {
    const m = t.store.insert("messages", { conversation_id: group.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
    t.agent.enqueue(botId, group.id, m);
    await t.agent.idle();
  };
  await say(atlas.id, "oi Atlas");
  const atlasSession = t.store.all("runs").at(-1)!.engine_session;
  await say(vega.id, "oi Vega");
  const vegaCall = turns("claude").at(-1);
  assert.ok(!vegaCall.argv.includes(atlasSession), "Vega doesn't pick up Atlas's session");
  assert.match(vegaCall.argv[vegaCall.argv.indexOf("--append-system-prompt") + 1], /You are Vega \(Growth\), and only Vega/);
  // A session both Bots ran in (before the fix) is no one's: Vega starts fresh instead of resuming it.
  const lastVega = t.store.all("runs").filter((r) => r.bot_id === vega.id).at(-1)!;
  t.store.update("runs", lastVega.id, { engine_session: atlasSession });
  await say(vega.id, "e agora?");
  assert.ok(!turns("claude").at(-1).argv.includes("--resume"), "a shared session isn't resumed");
});

test("Claude Code: streams the answer, records engine and session, continues the session next time", async () => {
  const t = setup("cli:claude");
  await t.send("oi");
  assert.equal(t.thread().at(-1)!.body, "Eco: oi");
  const first = t.store.all("runs").at(-1)!;
  assert.equal(first.engine, "cli:claude");
  assert.ok(first.engine_session?.startsWith("sess-"));
  await t.send("de novo");
  const last = turns("claude").at(-1);
  assert.equal(last.argv[last.argv.indexOf("--resume") + 1], first.engine_session, "second turn resumes the first session");
  assert.ok(last.argv.includes("--strict-mcp-config") && last.argv.includes("--permission-prompt-tool"));
  assert.match(last.argv[last.argv.indexOf("--append-system-prompt") + 1], /"Atlas"/);
  // Only the one botd sets on purpose (the 200k summary window); nothing from the session that runs it.
  assert.ok(!last.envKeys.some((k: string) => k.startsWith("CLAUDE_CODE") && k !== "CLAUDE_CODE_AUTO_COMPACT_WINDOW"), "no agent-session variables leak into the CLI");
  assert.ok(last.envKeys.includes("CLAUDE_CODE_AUTO_COMPACT_WINDOW"), "Claude Code summarizes at 200k");
});

test("Claude Code: a command asks through an approval card; allowed → runs, file card shown", async () => {
  const t = setup("cli:claude");
  const off = t.store.subscribe((c) => { if (c.table === "approvals" && c.row.status === "pending") setTimeout(() => t.agent.decideApproval(c.row.id, "approved"), 10); });
  await t.send("RUN:printf oi > feito.csv");
  off();
  const kinds = t.thread().map((m) => m.kind);
  assert.deepEqual(kinds, ["text", "approval", "text", "file"]);
  assert.equal(t.thread()[0].body, "Vou cuidar disso no meu computador.", "a short line before the work starts");
  assert.equal(t.store.all("approvals")[0].payload.command, "printf oi > feito.csv");
  assert.equal(readFileSync(join(t.root, "workspace", "feito.csv"), "utf8"), "oi");
  assert.equal(t.store.all("files")[0].name, "feito.csv");
  assert.equal(t.store.all("runs").at(-1)!.status, "done");
});

test("a message while the Bot waits on a permission card: it reads you now, the card stays open, approving later still does it (Alex 01/11)", async () => {
  const t = setup("cli:claude");
  const atlas = t.store.all("bots")[0]!;
  const conv = t.store.all("conversations")[0]!;
  const ask = (body: string) => {
    const m = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
    t.agent.enqueue(atlas.id, conv.id, m);
    return m;
  };
  ask("RUN:printf oi > depois.csv");
  for (let i = 0; i < 200 && !t.store.all("runs").some((r) => r.status === "waiting_user"); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(t.store.all("runs").some((r) => r.status === "waiting_user"), "it waits on the card");
  const extra = ask("pesquisa outras hashtags antes");
  await t.agent.idle();
  assert.ok(!t.store.get("messages", extra.id)!.payload?.joined_run, "not handed to a turn that can't read it");
  assert.match(String(turns("claude").at(-1)!.prompt ?? ""), /pesquisa outras hashtags antes/, "a turn read the message");
  const card = t.store.all("approvals")[0]!;
  assert.equal(card.status, "pending", "the card stays open");
  t.agent.decideApproval(card.id, "approved");
  await new Promise((r) => setTimeout(r, 50));
  await t.agent.idle();
  assert.ok(t.store.get("approvals", card.id)!.payload?.resumed_run, "approving it later wakes the Bot to do it");
});

test("Claude Code: refused → the command doesn't run and the Bot says so", async () => {
  const t = setup("cli:claude");
  const off = t.store.subscribe((c) => { if (c.table === "approvals" && c.row.status === "pending") setTimeout(() => t.agent.decideApproval(c.row.id, "rejected"), 10); });
  await t.send("RUN:touch nao.txt");
  off();
  assert.equal(existsSync(join(t.root, "workspace", "nao.txt")), false);
  assert.match(t.thread().at(-1)!.body, /Não rodei: The user refused that. Stop this task now/);
});

test("Claude Code: a dangerous command is refused without asking", async () => {
  const t = setup("cli:claude");
  await t.send("RUN:sudo rm -rf /tmp/x");
  assert.equal(t.store.all("approvals").length, 0);
  assert.match(t.thread().at(-1)!.body, /Refused without asking/);
});

test("Claude Code: a note the Bot keeps for itself (.md) stays in its folder; said as sent, it's a card", async () => {
  const t = setup("cli:claude");
  await t.send("NOTE:radar/lista.md");
  assert.deepEqual(t.thread().map((m) => m.kind), ["text"], "no \"Versão 5\" card for its working list");
  assert.equal(t.store.all("files").length, 0);
});

test("Claude Code: edits inside the workspace need no card and become file cards", async () => {
  const t = setup("cli:claude");
  await t.send("WRITE:notas.md");
  assert.equal(t.store.all("approvals").length, 0);
  assert.deepEqual(t.thread().map((m) => `${m.kind}:${m.body}`), ["text:Criei notas.md.", "file:notas.md"]);
});

test("Claude Code failing: run marked error, user told", async () => {
  const t = setup("cli:claude");
  await t.send("FAIL");
  assert.equal(t.store.all("runs").at(-1)!.status, "error");
  assert.equal(t.thread().at(-1)!.kind, "status");
});

test("Grok CLI: streams text; a blocked command is explained", async () => {
  const t = setup("cli:grok");
  await t.send("oi");
  assert.equal(t.thread().at(-1)!.body, "Oi, aqui é o Grok.");
  assert.ok(t.store.all("runs").at(-1)!.engine_session?.startsWith("grok-"));
  await t.send("RUN: liste os arquivos");
  assert.match(t.thread().at(-1)!.body, /Grok CLI.*rodar comandos/);
});

test("Cursor: streams only the new text, splits at the tool call, resumes its chat, fenced in", async () => {
  const t = setup("cli:cursor");
  await t.send("oi");
  const bodies = t.thread().filter((m) => m.kind === "text").map((m) => m.body);
  assert.deepEqual(bodies.slice(-2), ["Vou ler o arquivo.", "Pronto, aqui é o Cursor."]);
  const run = t.store.all("runs").at(-1)!;
  assert.equal(run.engine, "cli:cursor");
  assert.ok(run.engine_session?.startsWith("cursor-"));
  // Cursor's own calls: the quick reaction check can land after them in the log.
  const cursorCalls = () => calls().filter((c) => c.argv?.includes("--approve-mcps"));
  const first = cursorCalls().at(-1).argv;
  for (const flag of ["--force", "--trust", "--approve-mcps"]) assert.ok(first.includes(flag), flag);
  assert.equal(first[first.indexOf("--sandbox") + 1], "enabled");
  assert.ok(existsSync(join(first[first.indexOf("--workspace") + 1], ".cursor", "mcp.json")));
  await t.send("e agora?");
  const second = cursorCalls().at(-1).argv;
  assert.equal(second[second.indexOf("--resume") + 1], run.engine_session);
});

test("Cursor failing: the run ends in error and the user is told", async () => {
  const t = setup("cli:cursor");
  await t.send("FAIL");
  assert.equal(t.store.all("runs").at(-1)!.status, "error");
  assert.match(t.thread().at(-1)!.body, /Cursor/);
});

test("auto picks Claude Code first, as chosen", async () => {
  const t = setup("auto");
  await t.send("oi");
  assert.equal(t.store.all("runs").at(-1)!.engine, "cli:claude");
});

test("attachments reach the CLI as workspace paths", async () => {
  const t = setup("cli:claude");
  const conv = t.store.all("conversations")[0];
  const m = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "o que tem nesta imagem?", payload: { attachments: [{ name: "foto.png", path: "anexos/foto.png" }] }, status: "done", client_id: null } as never) as Message;
  t.agent.enqueue(t.store.all("bots")[0].id, conv.id, m);
  await t.agent.idle();
  const last = turns("claude").at(-1);
  const prompt = last.argv[last.argv.indexOf("-p") + 1];
  assert.match(prompt, /o que tem nesta imagem\?\n\nAnexos \(caminhos relativos ficam na sua pasta de trabalho[^)]*\):\n- anexos\/foto\.png/);
});

test("memory: Claude Code remembers through the MCP tool, the next turn starts knowing it, forget by short id", async () => {
  const t = setup("cli:claude");
  await t.send("REMEMBER:preference:Prefere respostas curtas em português");
  const mem = t.store.all("memories");
  assert.equal(mem.length, 1);
  assert.equal(mem[0].kind, "preference");
  assert.match(t.thread().at(-1)!.body, /Remembered \[[0-9a-f]{8}\]/);
  assert.equal(t.store.all("approvals").length, 0, "memory tools need no approval");
  await t.send("oi");
  const last = turns("claude").at(-1);
  // In the system prompt of a new session, or with the message in a resumed one (memoryForTurn: the cache holds).
  assert.match(JSON.stringify(last), /\(preference\) Prefere respostas curtas em português/);
  assert.ok(last.argv.includes("mcp__botd__remember"));
  await t.send(`FORGET:${mem[0].id.slice(0, 8)}`);
  assert.equal(t.store.all("memories").length, 0);
});

test("the Bot reacts rarely: only to enthusiasm, with a fitting emoji, never twice in a row", async () => {
  const t = setup("cli:claude");
  await t.send("SLOW: monte um relatório");
  assert.equal(t.store.all("reactions").length, 0, "a request, even a slow one: no reaction");
  await t.send("Caramba, perfeito");
  const r = t.store.all("reactions");
  assert.equal(r.length, 1);
  assert.equal(r[0].emoji, "🎉");
  await t.send("valeu!");
  assert.equal(t.store.all("reactions").length, 1, "not twice in a row");
});

test("expressiveReaction: enthusiasm yes, requests and questions no", () => {
  assert.equal(expressiveReaction("Ah, que daora!"), "😄");
  assert.equal(expressiveReaction("Caramba, perfeito"), "🎉");
  assert.equal(expressiveReaction("valeu"), "❤️");
  assert.equal(expressiveReaction("que horas são?"), null);
  assert.equal(expressiveReaction("perfeito, agora faz o resumo"), null);
  assert.equal(expressiveReaction("monte um relatório das vendas"), null);
});

test("Grok: every turn carries the current memory, even in a resumed session", async () => {
  const t = setup("cli:grok");
  await t.send("oi");
  const bot = t.store.all("bots")[0];
  t.store.insert("memories", { bot_id: bot.id, kind: "preference", text: "Gosta de listas curtas", source_run_id: null } as never);
  await t.send("e agora?");
  const last = turns("grok").at(-1);
  assert.ok(last.argv.includes("--resume"), "second turn resumes");
  assert.match(last.argv[last.argv.indexOf("-p") + 1], /\(preference\) Gosta de listas curtas/);
});

test("ackFor: a short line by the kind of work; none for the Bot's own bookkeeping", async () => {
  const { ackFor } = await import("../src/cli-agent.ts");
  assert.equal(ackFor("WebSearch"), "Vou pesquisar isso agora.");
  assert.equal(ackFor("WebFetch"), "Vou abrir a página e já te conto.");
  assert.equal(ackFor("WebSearch", { query: "preço Xbox Series X Amazon" }), "Vou pesquisar “preço Xbox Series X Amazon” agora.");
  assert.equal(ackFor("WebFetch", { url: "https://www.amazon.com.br/dp/123" }), "Vou ver agora na Amazon.");
  assert.equal(ackFor("mcp__browser__browser_navigate", { url: "https://www.kabum.com.br/produto/9" }), "Vou ver agora na KaBuM!");
  assert.equal(ackFor("mcp__browser__browser_navigate"), "Vou abrir a página e já te conto.");
  assert.equal(ackFor("mcp__botd__computer_shell"), "Vou cuidar disso no meu computador.");
  assert.equal(ackFor("WebFetch", { url: "https://www.mercadolivre.com.br/x" }), "Vou ver agora no Mercado Livre.");
  assert.equal(ackFor("Read", { file_path: "/w/anexos/abc-Imagem_1.jpeg" }), "Deixa eu ver a imagem.");
  assert.equal(ackFor("ToolSearch", { query: "select:WebSearch,WebFetch" }), null, "loading tools isn't work to announce");
  assert.equal(ackFor("mcp__botd__remember"), null);
  assert.equal(ackFor("TodoWrite"), null);
});

test("Codex: the browser tools that only look are approved ahead by name (clicks ask the bridge from browser-hold, Pessoa4 28 and 29/10)", async () => {
  const { codexBrowserApprovals } = await import("../src/cli-agent.ts");
  const args = codexBrowserApprovals();
  assert.ok(args.includes('mcp_servers.browser.tools.browser_navigate.approval_mode="approve"'));
  assert.ok(args.includes('mcp_servers.browser.tools.browser_snapshot.approval_mode="approve"'));
  assert.ok(!args.some((a) => /browser_(click|type|fill_form|evaluate)\./.test(a)));
  assert.equal(args.filter((a) => a === "-c").length, args.length / 2);
});

test("Codex: its own home (not your ~/.codex), sandboxed to the folder, botd tools limited, resumes the thread", async () => {
  const t = setup("cli:codex");
  await t.send("oi");
  assert.equal(t.thread().at(-1)!.body, "Eco: oi");
  const first = t.store.all("runs").at(-1)!;
  assert.equal(first.engine, "cli:codex");
  assert.ok(first.engine_session?.startsWith("thr-"));
  let last = turns("codex").at(-1);
  assert.equal(last.env.CODEX_HOME, CODEX_HOME);
  assert.equal(last.argv[last.argv.indexOf("--sandbox") + 1], "workspace-write");
  assert.ok(last.argv.some((a: string) => a.startsWith("mcp_servers.botd.env=") && a.includes('"BOTD_LIMITED" = "1"')), "botd tools without the ones that should ask first");
  assert.match(last.argv.at(-1), /^<bots_instructions>[\s\S]*"Atlas"/, "persona on the first turn");
  await t.send("FILE:faz");
  last = turns("codex").at(-1);
  assert.equal(last.argv[last.argv.indexOf("resume") + 1], first.engine_session, "second turn resumes the thread");
  assert.deepEqual(t.thread().slice(1).map((m) => m.kind), ["text", "text", "file"]);
  assert.equal(t.thread()[1].body, "Vou cuidar disso no meu computador.");
});

test("Codex: a failed sign-in becomes a plain message; not signed in → says how, doesn't switch engines", async () => {
  const t = setup("cli:codex");
  await t.send("FAIL");
  assert.equal(t.store.all("runs").at(-1)!.status, "error");
  assert.match(t.store.all("runs").at(-1)!.error ?? "", /Entrar no Codex/);
  rmSync(join(CODEX_HOME, "auth.json"));
  const { detectEngines } = await import("../src/engines.ts");
  await detectEngines(true);
  try {
    const u = setup("cli:codex");
    const before = turns().length;
    await u.send("oi");
    assert.equal(turns().length, before, "no other CLI ran instead");
    assert.match(u.thread().at(-1)!.body, /Codex, que ainda não está pronto.*Entrar no Codex/);
  } finally {
    writeFileSync(join(CODEX_HOME, "auth.json"), "{}");
    await detectEngines(true);
  }
});

test("OpenCode 2 runs standalone in the workspace (no --pure / --dir); older ones keep them", async () => {
  const { opencodeRunFlags } = await import("../src/cli-agent.ts");
  assert.deepEqual(opencodeRunFlags("opencode v2.1.2", "/w"), ["--standalone"]);
  assert.deepEqual(opencodeRunFlags("1.18.0", "/w"), ["--pure", "--dir", "/w"]);
  assert.deepEqual(opencodeRunFlags("", "/w"), ["--pure", "--dir", "/w"], "unknown: the flags it always had");
});

test("OpenCode: its own config (your MCP servers off, terminal denied), skips synthetic text, says when a command was blocked", async () => {
  const t = setup("cli:opencode");
  await t.send("oi");
  assert.deepEqual(t.thread().map((m) => m.body), ["Eco: oi"]);
  const first = t.store.all("runs").at(-1)!;
  assert.ok(first.engine_session?.startsWith("ses_"));
  let last = turns("opencode").at(-1);
  assert.equal(last.config.permission.bash, "deny");
  assert.equal(last.config.mcp.botd.environment.BOTD_LIMITED, "1");
  assert.ok(last.argv.includes("--pure"));
  await t.send("RUN:ls");
  last = turns("opencode").at(-1);
  assert.equal(last.argv[last.argv.indexOf("--session") + 1], first.engine_session);
  assert.match(t.thread().at(-1)!.body, /usa o OpenCode, que não pode rodar comandos no terminal/);
});

test("Antigravity: streams, sandboxed, continues the conversation, memory in the prompt", async () => {
  const t = setup("cli:antigravity");
  await t.send("oi");
  assert.equal(t.thread().at(-1)!.body, "Eco: oi");
  const first = t.store.all("runs").at(-1)!;
  assert.ok(first.engine_session?.startsWith("conv-"));
  const bot = t.store.all("bots")[0];
  t.store.insert("memories", { bot_id: bot.id, kind: "preference", text: "Gosta de listas curtas", source_run_id: null } as never);
  await t.send("RUN:ls");
  const last = turns("antigravity").at(-1);
  assert.ok(last.argv.includes("--sandbox"));
  assert.equal(last.argv[last.argv.indexOf("--conversation") + 1], first.engine_session);
  assert.match(last.argv[last.argv.indexOf("-p") + 1], /Gosta de listas curtas/);
  assert.deepEqual(t.thread().slice(1).map((m) => m.body), ["Vou cuidar disso no meu computador.", "Eco: RUN:ls"]);
});

test("toml: values codex -c can read", async () => {
  const { toml } = await import("../src/cli-agent.ts");
  assert.equal(toml({ A: "b\"c", n: ["x", "y"] }), '{ "A" = "b\\"c", "n" = ["x", "y"] }');
});

test("a call stays in the call: both sides tagged, out of the chat; hanging up leaves one line in the chat", async () => {
  const t = setup("cli:claude");
  const conv = t.store.all("conversations").at(-1)!;
  const bot = t.store.all("bots").at(-1)!;
  const say = async (body: string, payload: Record<string, unknown>) => {
    const m = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload, status: "done", client_id: null } as never) as Message;
    t.agent.enqueue(bot.id, conv.id, m);
    await t.agent.idle();
  };
  const call = "4f1c2b7a-0000-4000-8000-0000000000aa";
  await say("tudo bem?", { voice_call: call, voice: "pf_dora", speed: 1.2 });
  const onCall = t.thread().at(-1)!;
  assert.equal(onCall.payload.voice_call, call, "the Bot's spoken answer belongs to the call");
  assert.match(turns("claude").at(-1).argv[turns("claude").at(-1).argv.indexOf("-p") + 1], /^\[Ligação de voz/);
  await say("A ligação terminou.", { voice_call: call, call_end: true });
  const after = t.thread().at(-1)!;
  assert.equal(after.payload.voice_call, undefined, "the line after the call is in the chat");
  assert.match(turns("claude").at(-1).argv[turns("claude").at(-1).argv.indexOf("-p") + 1], /voice call just ended/);
});

test("on a call, the Bot's next turn is already running when you speak: your words go straight in", async () => {
  const t = setup("cli:claude");
  const conv = t.store.all("conversations").at(-1)!;
  const bot = t.store.all("bots").at(-1)!;
  const call = "4f1c2b7a-0000-4000-8000-0000000000bb";
  const say = async (body: string, extra: Record<string, unknown> = {}) => {
    const m = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body,
      payload: { voice_call: call, ...extra }, status: "done", client_id: null } as never) as Message;
    t.agent.enqueue(bot.id, conv.id, m);
    await t.agent.idle();
  };
  // The next turn starts right after the last one ends: wait until it's waiting (a fixed 400 ms failed on a busy Mac).
  const ready = async () => {
    for (const end = Date.now() + 10_000; !callTurnWaiting(conv.id) && Date.now() < end;) await new Promise((r) => setTimeout(r, 25));
    assert.ok(callTurnWaiting(conv.id), "the next turn of the call is waiting");
    await new Promise((r) => setTimeout(r, 600));   // and has been for a while: the fake counts it as waiting after 300 ms
  };

  await say("tudo bem?");
  assert.notEqual(calls().at(-2)?.ready, true, "the first turn of a call starts as usual (it wasn't waiting ahead)");
  assert.equal(calls().at(-1).argv[calls().at(-1).argv.indexOf("--model") + 1], "haiku", "a call talks with the fast model");
  const session = t.store.all("runs").at(-1)!.engine_session;
  await ready();

  await say("e amanhã?");
  const [wait, turn] = calls().slice(-2);
  assert.equal(wait.ready, true);
  assert.ok(wait.waitedMs >= 200, "it was already running, waiting for the words");
  assert.ok(turn.argv.includes("--input-format"));
  assert.equal(turn.argv[turn.argv.indexOf("--resume") + 1], session, "the chat's session, as usual");
  assert.match(turn.prompt, /^\[Ligação de voz[\s\S]*e amanhã\?/);
  assert.match(turn.system, /This is a voice call/);
  assert.equal(t.store.all("runs").at(-1)!.status, "done");
  assert.equal(t.thread().at(-1)!.payload.voice_call, call, "the answer is spoken on the call");
  await ready();

  // An approval asked from a turn started ahead belongs to the real turn.
  const off = t.store.subscribe((c) => { if (c.table === "approvals" && c.row.status === "pending") setTimeout(() => t.agent.decideApproval(c.row.id, "approved"), 10); });
  await say("RUN:printf oi > ligacao.txt");
  off();
  const last = t.store.all("runs").at(-1)!;
  assert.equal(t.store.all("approvals").at(-1)!.run_id, last.id);
  assert.equal(readFileSync(join(t.root, "workspace", "ligacao.txt"), "utf8"), "oi");
  assert.equal(last.status, "done");
  await ready();

  // Hanging up: the turn waiting is dropped and the last line is written the usual way.
  await say("A ligação terminou.", { call_end: true });
  assert.notEqual(calls().at(-2)?.ready, true, "a fresh turn, not the one waiting ahead");
  assert.match(calls().at(-1).prompt, /voice call just ended/);
  assert.ok(!calls().at(-1).argv.includes("haiku"), "back in the chat: the Bot's own model");
});

test("on a call the reply's tone mark goes to the voice, never to the chat", async () => {
  const t = setup("cli:claude");
  const conv = t.store.all("conversations").at(-1)!;
  const bot = t.store.all("bots").at(-1)!;
  const m = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "SAY:[tom: alegre] Oba, deu tudo certo!",
    payload: { voice_call: "4f1c2b7a-0000-4000-8000-0000000000dd" }, status: "done", client_id: null } as never) as Message;
  const bodies: string[] = [];
  const off = t.store.subscribe((c) => { if (c.table === "messages" && c.row.author_kind === "bot") bodies.push(String(c.row.body ?? "")); });
  t.agent.enqueue(bot.id, conv.id, m);
  await t.agent.idle();
  off();
  const reply = t.thread().at(-1)!;
  assert.equal(reply.body, "Oba, deu tudo certo!");
  assert.equal(reply.payload.tone, "alegre");
  assert.equal(reply.payload.voice_call, "4f1c2b7a-0000-4000-8000-0000000000dd", "still the call's");
  assert.ok(!bodies.some((b) => b.includes("[")), "not even for a moment while it streamed");
  await new Promise((r) => setTimeout(r, 400));   // the next turn starts ahead right after this one…
  dropCallTurns(conv.id);                          // …and hanging up ends it
});

test("the connection drops after the Bot made the file: one more try, and the file still becomes a card", async () => {
  const t = setup("cli:claude");
  await t.send("NETONCE:pacientes.xlsx");
  const thread = t.thread();
  assert.equal(thread.filter((m) => m.kind === "file").length, 1, "the spreadsheet made before the error is a card");
  assert.equal(thread.find((m) => m.kind === "file")!.body, "pacientes.xlsx");
  assert.equal(thread.at(-1)!.body, "Pronto, terminei.", "the second try went through");
  assert.ok(!thread.some((m) => m.kind === "status" && m.status === "error"), "no error shown");
  assert.equal(t.store.all("runs").at(-1)!.status, "done");
});

test("the connection keeps dropping: a plain explanation, not the raw error", async () => {
  const t = setup("cli:claude");
  await t.send("NETFAIL");
  const err = t.store.all("messages").filter((m) => m.kind === "status").at(-1)!;
  assert.match(err.body, /perdeu a conexão com os servidores da Anthropic/);
  assert.ok(!err.body.includes("tcp"));
});

test("a file the Bot saved outside its folder is found and shared; one that's nowhere gets a line saying so", async () => {
  const t = setup("cli:claude");
  await t.send("STRAY:relatorio-final.csv");
  const card = t.thread().find((m) => m.kind === "file");
  assert.equal(card?.body, "relatorio-final.csv");
  assert.ok(existsSync(join(t.root, "workspace", "relatorio-final.csv")), "copied into the Bot's folder");
  await t.send("LIE:nao-existe.xlsx");
  const note = t.thread().at(-1)!;
  assert.equal(note.kind, "status");
  assert.match(note.body, /disse que mandou nao-existe\.xlsx, mas o arquivo não chegou/);
});

test("a briefing too long for the command line (Windows) reaches Claude Code and Codex through stdin and a file", async () => {
  process.env.BOTD_MAX_COMMAND_LINE = "1500";
  try {
    const c = setup("cli:claude");
    await c.send("oi longo");
    assert.equal(c.thread().at(-1)!.body, "Eco: oi longo");
    const call = rawCalls().filter((c) => c.argv && !c.argv.includes("--max-turns")).at(-1);   // not the quick reaction check
    assert.ok(call.argv.includes("--append-system-prompt-file") && !call.argv.includes("--append-system-prompt"), "system prompt in a file");
    assert.match(call.system, /"Atlas"/);
    assert.ok(!call.argv.some((a: string) => a.includes("oi longo")), "the prompt isn't on the command line");
    const x = setup("cli:codex");
    await x.send("oi codex");
    // Codex's turn, not Claude Code's quick reaction check from the turn before (it can land later in the log).
    assert.equal(calls().filter((c) => c.argv && !c.argv.includes("--max-turns")).at(-1).argv.at(-1), "-");
    assert.match(x.thread().map((m) => m.body).join("\n"), /oi codex/);
  } finally { delete process.env.BOTD_MAX_COMMAND_LINE; }
});

test("a PDF's source (the .html or .md it was made from) stays in the folder: only the PDF goes to the chat", async () => {
  const { sourceOfPdf } = await import("../src/cli-agent.ts");
  const folder = new Map<string, number>([["/w/relatorios/x.pdf", 1], ["/w/relatorios/x.html", 1], ["/w/notas.md", 1]]);
  assert.equal(sourceOfPdf("/w/relatorios/x.html", folder), true);
  assert.equal(sourceOfPdf("/w/relatorios/x.pdf", folder), false, "the PDF itself goes");
  assert.equal(sourceOfPdf("/w/notas.md", folder), false, "no PDF beside it");
  assert.equal(sourceOfPdf("/w/relatorios/x.csv", folder), false, "data isn't a source");
});

test("a picture of a page shared with it (previa.png beside previa.html) stays out: the page's card shows it", async () => {
  const { pictureOfPage } = await import("../src/cli-agent.ts");
  const shared = new Set(["/w/previa.html", "/w/previa.png", "/w/capa.png", "/w/doc.pdf", "/w/doc.jpg"]);
  assert.equal(pictureOfPage("/w/previa.png", shared), true);
  assert.equal(pictureOfPage("/w/doc.jpg", shared), true, "a PDF's picture too");
  assert.equal(pictureOfPage("/w/capa.png", shared), false, "a picture with no page of its name goes");
  assert.equal(pictureOfPage("/w/previa.html", shared), false, "the page itself goes");
  assert.equal(pictureOfPage("/w/outra.png", new Set(["/w/outra.png"])), false, "the page wasn't shared this turn");
});

test("10: um arquivo feito 6 pastas para dentro também vira card (o mapa parava em 4 níveis, sem aviso)", async () => {
  const t = setup("cli:claude");
  mkdirSync(join(t.root, "workspace", "a/b/c/d/e/f"), { recursive: true });
  await t.send("WRITE:a/b/c/d/e/f/corte-final.pdf=pdf");
  assert.deepEqual(t.thread().filter((m) => m.kind === "file").map((m) => m.body), ["a/b/c/d/e/f/corte-final.pdf"]);
});

test("a message while Claude Code works goes into the same work, not stopping it (Alex, 22/10)", async () => {
  const t = setup("cli:claude");
  const atlas = t.store.all("bots")[0]!;
  const conv = t.store.all("conversations")[0]!;
  const ask = (body: string) => {
    const m = t.store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
    t.agent.enqueue(atlas.id, conv.id, m);
    return m;
  };
  ask("WORK:900");
  // Mid-task: the turn is running its step.
  for (let i = 0; i < 100 && !t.store.all("runs").some((r) => r.status === "running"); i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 300));
  const extra = ask("e manda em PDF também");
  await t.agent.idle();
  const runs = t.store.all("runs");
  assert.equal(runs.filter((r) => r.status === "error" || r.status === "cancelled").length, 0, "nothing was stopped");
  assert.equal(runs.length, 2);
  const said = t.thread().filter((m) => m.kind === "text" && !m.payload?.ack).map((m) => m.body);
  assert.deepEqual(said, ["Fiz, e também: e manda em PDF também"], "one answer, with both");
  assert.ok(t.store.get("messages", extra.id)!.payload?.joined_run, "the message says it joined the work");
});

test("brain rotation: Haiku for small talk, Opus when asked to explain, the chat says so; Codex by effort (Alex, 22/10)", async () => {
  const { resetRotation } = await import("../src/rotation.ts");
  resetRotation();
  const t = setup("cli:claude#rotate");
  await t.send("oi");
  assert.equal(turns("claude").at(-1).argv[turns("claude").at(-1).argv.indexOf("--model") + 1], "haiku");
  await t.send("me explica como funciona o imposto de renda");
  assert.equal(turns("claude").at(-1).argv[turns("claude").at(-1).argv.indexOf("--model") + 1], "opus");
  assert.ok(t.store.all("messages").some((m) => m.body === "Subi para o Opus para isto."));
  await t.send("upgrade cerebral");
  assert.match(turns("claude").at(-1).system, /brain upgrade/);
  const x = setup("cli:codex#rotate");
  await x.send("oi");
  assert.ok(turns("codex").at(-1).argv.includes('model_reasoning_effort="low"'));
});

test("installing skills: their files stay in the folder, not as cards (Alex, 22/10)", async () => {
  const { toolingPath, WORKING_FILE } = await import("../src/cli-agent.ts");
  assert.ok(toolingPath("/w", "/w/habilidades/app-designer-pro/assets/preview.html"));
  assert.ok(toolingPath("/w", "/w/.claude/skills/x/SKILL.md"));
  assert.ok(toolingPath("/w", "/w/projeto/node_modules/a/index.js"));
  assert.ok(!toolingPath("/w", "/w/relatorio.html"));
  assert.ok(!toolingPath("/w", "/w/entregas/habilidades.pdf"), "a file named like it is still a delivery");
  assert.ok(WORKING_FILE.test("estilo.css") && WORKING_FILE.test("app.mjs") && !WORKING_FILE.test("site.html"));
});

test("each step of the step by step says how long it took (until the next began, the last until the end)", () => {
  assert.deepEqual(stepDurations([1000, 1200, 73_200], 81_200), [200, 72_000, 8_000]);
  assert.deepEqual(stepDurations([], 5), []);
});

test("modo direto: what the Bot writes between steps stays out of the chat; the result shows, also when it ends on a step (Pessoa2 and Pessoa1, 23/10)", async () => {
  const t = setup("cli:claude");
  await t.send("NARRATE");
  assert.match(t.thread().map((m) => m.body).join(" | "), /Vou abrir a planilha agora\..*A planilha tem 3 meses/);   // off: as before
  t.store.updateSettings({ direct_mode: true } as never);
  const before = t.thread().length;
  await t.send("NARRATE");
  const said = t.thread().slice(before).filter((m) => m.kind === "text").map((m) => m.body);
  assert.deepEqual(said, ["A planilha tem 3 meses e o gasto maior foi aluguel."]);
  assert.match(turns("claude").at(-1)!.system, /Modo direto is on/);
  const mid = t.thread().length;
  await t.send("NARRATE_END");
  assert.deepEqual(t.thread().slice(mid).filter((m) => m.kind === "text").map((m) => m.body), ["Pronto, o resumo está no card."]);
});

test("modo direto on Codex: each thought comes as a whole message, and only the ones after the last step reach the chat (Theo, Alex 26/10)", async () => {
  const t = setup("cli:codex");
  t.store.updateSettings({ direct_mode: true } as never);
  const before = t.thread().length;
  await t.send("NARRATE");
  assert.deepEqual(t.thread().slice(before).filter((m) => m.kind === "text" && m.author_kind === "bot").map((m) => m.body), ["Mandei as duas DMs.\n\nChegaram certinhas."]);
});

test("no computer on this Mac: the Bot is told it has no browser and where it's turned on, not to open sites from its terminal (Pessoa4, 27/10)", async () => {
  const { noComputerNote } = await import("../src/cli-agent.ts");
  assert.match(noComputerNote("missing"), /isn't installed on this Mac.*Ajustes › Preparar este Mac.*terminal has no internet/);
  assert.match(noComputerNote("group"), /group chat hasn't freed/);
  const t = setup("cli:claude");
  await t.send("abra o google");
  assert.match(JSON.stringify(turns("claude").at(-1)), /No browser this turn: the Bots' computer isn't installed/);
});

test("the settings' language \"system\" is this computer's, never the word \"system\" in the Bot's instructions (Alex, 26/10)", async () => {
  const { languageName } = await import("../src/cli-agent.ts");
  const was = process.env.BOTD_LANGUAGE;
  try {
    process.env.BOTD_LANGUAGE = "en_US.UTF-8";
    assert.equal(languageName("system"), "English");
    process.env.BOTD_LANGUAGE = "pt_BR.UTF-8";
    assert.equal(languageName("system"), "Brazilian Portuguese");
    assert.equal(languageName(null), "Brazilian Portuguese");
    assert.equal(languageName("es"), "Spanish");
    assert.equal(languageName("fr-CA"), "French");
  } finally { if (was === undefined) delete process.env.BOTD_LANGUAGE; else process.env.BOTD_LANGUAGE = was; }
});
