// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Servers and the sidebar (the Mac at 1.4): ServerLook and ChannelName (BotKitUI ServersTests' vectors), the DMs, the
// servers' entries and lists (BotMacTests.testAServerNarrowsTheListToItsChannelsAndBots, testAChannelRowSaysWhoSpokeLast),
// the plans' gauge, Conversa anterior / seguinte, the list's width and a deleted server leaving the list at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AppState } from "../src/renderer/lib/store.ts";
import type { BotRow, Conversation, EngineInfo, MessageRow } from "../src/renderer/lib/models.ts";
import {
  cleanIcon, serverGlyph, serverPhoto, serverHue, serverCount, serverA11y, hueOfPixels, SERVER_EMOJIS, PHOTO_LIMIT, channelName, channelCount,
  stepTarget, shownListWidth, draggedListWidth, SERVER_RAIL, shortEngineLabel, planMissing, railBar, dmsEntry, entryId, dmEmptyLine, initials,
} from "../src/renderer/lib/sidebarExtra.ts";
import { hueIndex } from "../src/renderer/lib/mascot.ts";

const g = globalThis as Record<string, unknown>;
g.window ??= { bots: { platform: "win32", invoke: async () => null, on: () => () => {} }, addEventListener: () => {}, removeEventListener: () => {} };
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
const D = await import("../src/renderer/lib/derive.ts");
const store = await import("../src/renderer/lib/store.ts");

// ── ServerLook ──────────────────────────────────────────────────────────────

test("a tile's mark is the icon, else the name's first letter or emoji, else # (ServersTests)", () => {
  assert.equal(serverGlyph("y", "Canal"), "Y");
  assert.equal(serverGlyph("🎬", "Canal"), "🎬");
  assert.equal(serverGlyph(null, "édição"), "É");
  assert.equal(serverGlyph("  ", "  #loja"), "L", "spaces and a # before it are skipped");
  assert.equal(serverGlyph(null, null), "#");
  assert.equal(serverGlyph("", "2026"), "2", "a digit is fine");
  assert.equal(cleanIcon("abc"), "A");
  assert.equal(cleanIcon("👩‍💻 dev"), "👩‍💻", "a joined emoji stays one");
  assert.equal(cleanIcon(""), "");
  assert.equal(cleanIcon("!?"), "");
  assert.equal(SERVER_EMOJIS.length, 40);
  assert.equal(new Set(SERVER_EMOJIS).size, 40);
  for (const e of SERVER_EMOJIS) assert.equal(cleanIcon(e), e, `${e} stays as it is`);
});

test("colour, count, photo and what a screen reader says", () => {
  assert.equal(serverHue(3, "x"), 3);
  assert.equal(serverHue(99, "abc"), hueIndex("abc"), "out of range: from the id");
  assert.equal(serverHue(null, "abc"), serverHue(undefined, "abc"));
  assert.equal(serverCount(3), "3");
  assert.equal(serverCount(12), "9+");
  assert.equal(serverA11y("YouTube", true, true, 2), "YouTube, aberto, 2 esperando você");
  assert.equal(serverA11y("Loja", false, true, 0), "Loja, mensagens novas");
  assert.equal(entryId(dmsEntry()), "all");
  assert.equal(dmsEntry().name, "Mensagens diretas");
  assert.equal(serverPhoto("data:image/jpeg;base64,AAAA"), "data:image/jpeg;base64,AAAA");
  assert.equal(serverPhoto(null), null);
  assert.equal(serverPhoto("https://exemplo.com/foto.png"), null, "only what the form made");
  assert.equal(serverPhoto("data:image/png;base64," + "A".repeat(PHOTO_LIMIT)), null, "too big for a row");
  assert.deepEqual([railBar(true, false, { unread: false, waiting: 0 }), railBar(false, true, { unread: false, waiting: 0 }),
    railBar(false, false, { unread: true, waiting: 0 }), railBar(false, false, { unread: false, waiting: 0 })], [24, 16, 8, 0]);
});

test("a photo gives the colour it shows most; a grey one gets the grey", () => {
  const solid = (r: number, gr: number, b: number) => { const px = new Uint8ClampedArray(8 * 8 * 4); for (let i = 0; i < px.length; i += 4) { px[i] = r; px[i + 1] = gr; px[i + 2] = b; px[i + 3] = 255; } return px; };
  assert.equal(hueOfPixels(solid(230, 40, 50), 8, 8), 0, "red");
  assert.equal(hueOfPixels(solid(40, 170, 240), 8, 8), 3, "sky blue");
  assert.equal(hueOfPixels(solid(128, 128, 128), 8, 8), 7, "grey");
});

test("channels read as slugs, counts stop at 99+", () => {
  assert.equal(channelName("Canal do YouTube"), "canal-do-youtube");
  assert.equal(channelName("Pauta & Roteiro!"), "pauta-roteiro");
  assert.equal(channelName("Edição 2"), "edição-2");
  assert.equal(channelCount(5), "5");
  assert.equal(channelCount(120), "99+");
});

test("the DMs' empty lines, initials, plans' words", () => {
  assert.equal(dmEmptyLine("Não lidas"), "Tudo lido.");
  assert.equal(dmEmptyLine("Pessoas"), "Nenhuma conversa com pessoas ainda.");
  assert.equal(initials("Ana Bia Costa"), "AB");
  assert.equal(shortEngineLabel("OpenCode · DeepSeek grátis (computador dos Bots)"), "OpenCode · DeepSeek grátis");
  assert.equal(shortEngineLabel("Claude Code"), "Claude Code");
  assert.equal(planMissing("cli:claude"), "Aparece na próxima vez que um Bot usar o Claude.");
  assert.equal(planMissing("cli:gemini"), "O Bots ainda não lê o uso deste cérebro.");
});

test("Conversa anterior / seguinte: up and down the list, from none the first or the last", () => {
  const ids = ["a", "b", "c"];
  assert.equal(stepTarget(ids, "b", 1), "c");
  assert.equal(stepTarget(ids, "b", -1), "a");
  assert.equal(stepTarget(ids, "c", 1), null, "nothing past the end");
  assert.equal(stepTarget(ids, null, 1), "a");
  assert.equal(stepTarget(ids, "zz", -1), "c");
  assert.equal(stepTarget([], null, 1), null);
});

test("the list stays within 220–340 (SideResize.sidebarRange) and gives way in a small window", () => {
  assert.equal(shownListWidth(420, 1600), 340, "a width saved before the maximum comes down to it");
  assert.equal(shownListWidth(300, 1600), 300);
  assert.equal(shownListWidth(320, 700), 241, "the conversation keeps its 360");
  assert.equal(shownListWidth(320, 400), 220, "never below the range");
  assert.equal(draggedListWidth(150, 1600), SERVER_RAIL, "under 170 it folds to the rail");
  assert.equal(draggedListWidth(200, 1600), 220);
  assert.equal(draggedListWidth(500, 1600), 340);
});

// ── the list ────────────────────────────────────────────────────────────────

const t0 = "2026-11-01T10:00:00.000Z", t1 = "2026-11-02T10:00:00.000Z", t2 = "2026-11-03T10:00:00.000Z";
const bot = (id: string, name: string, extra: Partial<BotRow> = {}): BotRow =>
  ({ id, user_id: "u", name, label: null, description: "", avatar_seed: id, pinned: false, hidden: false, sort_order: 0, created_at: t0, ...extra }) as BotRow;
const conv = (id: string, bots: string[], o: Partial<Conversation> = {}): Conversation =>
  ({ id, user_id: "u", kind: "direct", title: null, bot_ids: bots, created_at: t0, last_message_at: null, last_read_at: null, draft: "", pinned: false, ...o }) as Conversation;
const msg = (id: string, c: string, author: "bot" | "user", body: string, at: string, o: Partial<MessageRow> = {}): MessageRow =>
  ({ id, conversation_id: c, author_kind: author, author_bot_id: author === "bot" ? "b2" : null, kind: "text", body, payload: {}, status: "done", created_at: at, ...o }) as unknown as MessageRow;
let v = 100;
const state = (o: { bots: BotRow[]; convs: Conversation[]; msgs?: MessageRow[]; focus?: string | null; engines?: EngineInfo[]; me?: string }) => ({
  bots: Object.fromEntries(o.bots.map((b) => [b.id, b])), conversations: Object.fromEntries(o.convs.map((c) => [c.id, c])),
  messages: Object.fromEntries((o.msgs ?? []).map((m) => [m.id, m])), runs: {}, questions: {}, approvals: {}, files: {}, groups: {}, me: o.me ?? "u",
  listOrder: "recent", primaryBotId: "b1", selectedConversationId: null, focusFolder: o.focus ?? null, sectionOrder: [], historyComplete: {},
  health: o.engines ? { ok: true, version: "1", model: "cli:claude", providers: [], engines: o.engines } : null, version: ++v,
} as unknown as AppState);

const world = (focus: string | null = null) => state({
  bots: [bot("b1", "Chefe"), bot("b2", "Leon"), bot("b3", "Bia")],
  convs: [conv("c1", ["b1"]), conv("c2", ["b2"], { last_message_at: t1 }), conv("c3", ["b3"], { last_message_at: t2 }),
    conv("f1", ["b2"], { kind: "group", title: "YouTube", team: { folder: true, icon: "y", hue: 3, about: "Canal sobre GTA 6.", photo: "data:image/png;base64,AAAA" } }),
    conv("g1", ["b2"], { kind: "group", title: "pauta", last_message_at: t1 })],
  focus,
});

test("every folder is a server; the DMs show what's in no server, a server only its channels and Bots (BotMacTests)", () => {
  const s = world();
  const entries = D.serverEntries(s);
  assert.deepEqual(entries.map((e) => e.name), ["Mensagens diretas", "YouTube"]);
  assert.equal(entries[1].glyph, "Y");
  assert.equal(entries[1].hue, 3);
  assert.equal(entries[1].about, "Canal sobre GTA 6.");
  assert.equal(entries[1].photo, "data:image/png;base64,AAAA");
  assert.ok(!D.channelItems(s).some((x) => x.id === "g1"), "in the DMs, a server's channel stays in its server");
  assert.ok(D.flatList(s).some((x) => x.id === "c3"));
  assert.deepEqual(D.dmItems(s, "Todos").map((x) => x.id), ["c3", "c1"], "newest first, nothing of a server");
  assert.deepEqual(D.dmItems(s, "Bots").map((x) => x.id), ["c3", "c1"]);
  assert.deepEqual(D.dmItems(s, "Pessoas").map((x) => x.id), []);

  const open = world("f1");
  assert.equal(D.openServer(open)?.id, "f1");
  assert.deepEqual(D.channelItems(open).map((x) => x.id), ["g1"], "its channels on top");
  assert.deepEqual(D.listRows(open, "Todos").flatMap((x) => x.items).map((x) => x.id), ["c2"], "only its Bots");
  assert.equal(D.listRows(open, "Todos")[0].title, "Bots");
  assert.ok(!D.flatList(open).some((x) => x.id === "c3"), "a Bot in no server isn't there");
  assert.equal(D.sidebar(open).find((x) => x.id === "f1")?.preview, "Servidor · 1 Bots");
});

test("Conversa anterior / seguinte follows what the list shows: the DMs, a server, or the folded rail", () => {
  assert.deepEqual(D.chatOrder(world(), { rail: false, folded: [], dmFilter: "Todos" }), ["c3", "c1"]);
  assert.deepEqual(D.chatOrder(world("f1"), { rail: false, folded: [], dmFilter: "Todos" }), ["g1", "c2"]);
  assert.deepEqual(D.chatOrder(world("f1"), { rail: false, folded: ["channels"], dmFilter: "Todos" }), ["c2"]);
  assert.ok(D.chatOrder(world(), { rail: true, folded: [], dmFilter: "Todos" }).length === 4, "every chat but the folder");
});

test("a channel says who spoke last, Slack's way; empty it says so; a voice note reads as one (BotMacTests)", () => {
  const s = state({
    bots: [bot("b2", "Nick Fury", { label: "Maestro" })],
    convs: [conv("g1", ["b2"], { kind: "group", title: "general", last_message_at: t1 }), conv("g2", ["b2"], { kind: "group", title: "vazio" }),
      conv("c2", ["b2"], { last_message_at: t2 })],
    msgs: [msg("m1", "g1", "bot", "Os dois containers estão de pé.", t1), msg("m2", "g1", "bot", "Mais um.", t2),
      msg("m3", "c2", "user", "transcrição", t2, { payload: { voice: { path: "x.m4a" } } } as Partial<MessageRow>)],
  });
  const row = D.sidebar(s).find((x) => x.id === "g1")!;
  assert.equal(row.author, "Nick Fury");
  assert.equal(row.preview, "Mais um.");
  assert.equal(D.previewLine(row), "Nick Fury: Mais um.");
  assert.equal(row.unreadCount, 2, "both Bot messages are new");
  assert.equal(D.sidebar(s).find((x) => x.id === "g2")!.preview, "Nenhuma mensagem ainda");
  assert.equal(D.sidebar(s).find((x) => x.id === "c2")!.preview, "Você: 🎤 Áudio: transcrição");
});

test("the plans: every ready CLI brain, readings first; the gauge is the fullest window", () => {
  const engines: EngineInfo[] = [
    { id: "cli:codex", kind: "cli", label: "Codex", limits: null },
    { id: "cli:claude", kind: "cli", label: "Claude Code", accounts: [{ id: "w", label: "Trabalho" }],
      limits: [{ windows: [{ kind: "5h", used: 40, resets_at: null }] }, { account: "w", windows: [{ kind: "week", used: 91, resets_at: null }] }] },
    { id: "vm:claude", kind: "cli", label: "Na nuvem", limits: [{ windows: [{ kind: "5h", used: 10, resets_at: null }] }] },
    { id: "local:ollama", kind: "local", label: "Ollama" },
    { id: "cli:gemini", kind: "cli", label: "Gemini", ready: false },
  ];
  const s = state({ bots: [], convs: [], engines });
  const rows = D.planRows(s);
  assert.deepEqual(rows.map((r) => D.planName(r.engine, r.limits)), ["Claude Code", "Claude Code · Trabalho", "Codex"]);
  assert.equal(rows[2].limits, null, "no reading yet: the reason shows");
  assert.equal(D.fullestPlanWindow(s)?.used, 91);
  assert.equal(D.fullestPlanWindow(state({ bots: [], convs: [] })), null, "no engine says its use: no gauge");
});

test("a deleted server leaves the list at once and comes back if the server says no", async () => {
  const f = conv("f1", [], { kind: "group", title: "Loja", team: { folder: true } });
  let fail = true;
  store.useApp.setState({ conversations: { f1: f }, focusFolder: "f1", groups: {}, me: "u", db: { deleteGroup: async () => { if (fail) throw new Error("não"); } } } as never);
  const going = store.deleteGroup("f1");
  assert.equal(store.useApp.getState().conversations.f1, undefined, "gone before the answer");
  assert.equal(store.useApp.getState().focusFolder, null, "the DMs again");
  await going;
  assert.equal(store.useApp.getState().conversations.f1?.id, "f1", "back after the refusal");
  fail = false;
  await store.deleteGroup("f1");
  assert.equal(store.useApp.getState().conversations.f1, undefined);
});
