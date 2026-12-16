// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The list's order and a conversation's members (AppModel.members, sidebarOrder).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AppState } from "../src/renderer/lib/store.ts";
import type { BotRow, Conversation } from "../src/renderer/lib/models.ts";

// derive.ts reads the preload's window.bots when it loads (and localStorage through the store).
const g = globalThis as Record<string, unknown>;
g.window ??= { bots: { platform: "win32" }, addEventListener: () => {}, removeEventListener: () => {} };
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
const { members, sidebar, listSections, folderOfTeam, teamNow } = await import("../src/renderer/lib/derive.ts");

const bot = (id: string, created: string, sort_order = 0): BotRow =>
  ({ id, user_id: "u", name: id.toUpperCase(), label: null, description: "", avatar_seed: id, pinned: false, hidden: false, sort_order, created_at: created }) as BotRow;
const chat = (id: string, bots: string[], created: string, last: string | null = null, kind: Conversation["kind"] = "direct"): Conversation =>
  ({ id, user_id: "u", kind, title: null, bot_ids: bots, created_at: created, last_message_at: last, pinned: false }) as unknown as Conversation;
let v = 0;
const state = (bots: BotRow[], convs: Conversation[], listOrder: AppState["listOrder"]) =>
  ({ bots: Object.fromEntries(bots.map((b) => [b.id, b])), conversations: Object.fromEntries(convs.map((c) => [c.id, c])),
    messages: {}, runs: {}, questions: {}, approvals: {}, listOrder, primaryBotId: null, selectedConversationId: null, version: ++v } as unknown as AppState);

test("members come oldest first, whatever order bot_ids has", () => {
  const s = state([bot("b", "2026-02-01"), bot("a", "2026-01-01"), bot("c", "2026-03-01")], [], "recent");
  assert.deepEqual(members(s, chat("g", ["c", "b", "a"], "2026-01-01", null, "group")).map((b) => b.id), ["a", "b", "c"]);
});

test("the list keeps a Bot's sort_order on ties, then the older chat", () => {
  const bots = [bot("a", "2026-01-01", 2), bot("b", "2026-01-02", 1), bot("c", "2026-01-03", 1)];
  const convs = [chat("ca", ["a"], "2026-01-01"), chat("cb", ["b"], "2026-01-02"), chat("cc", ["c"], "2026-01-01")];
  // No messages anywhere and the same day: sort_order, then creation.
  const same = convs.map((c) => ({ ...c, created_at: "2026-01-05" }));
  assert.deepEqual(sidebar(state(bots, same, "recent")).map((i) => i.id), ["cb", "cc", "ca"]);
  // Hierarchy: sort_order before the name.
  assert.deepEqual(sidebar(state(bots, convs, "hierarchy")).map((i) => i.id), ["cb", "cc", "ca"]);
  // Recent still goes by time first.
  const timed = [chat("ca", ["a"], "2026-01-01", "2026-05-01"), ...convs.slice(1)];
  assert.equal(sidebar(state(bots, timed, "recent"))[0].id, "ca");
});

test("a team whose Bots are all in a folder lives in that folder, not under Equipes (Alex, 28/10)", () => {
  const bots = [bot("a", "2026-01-01"), bot("b", "2026-01-02"), bot("c", "2026-01-03")];
  const team = { ...chat("t", ["a", "b"], "2026-01-01", null, "group"), title: "Edição", leader_bot_id: "a", team: {} } as unknown as Conversation;
  const folder = { ...chat("f", ["a", "b", "c"], "2026-01-01", null, "group"), title: "Freela", team: { folder: true } } as unknown as Conversation;
  const convs = [chat("ca", ["a"], "2026-01-01"), chat("cb", ["b"], "2026-01-01"), chat("cc", ["c"], "2026-01-01"), team, folder];
  const s = state(bots, convs, "recent");
  assert.equal(folderOfTeam(s, team)?.id, "f");
  const { sections } = listSections(s);
  assert.equal(sections.find((x) => x.id === "groups"), undefined, "no Equipes section left");
  // Like WhatsApp, the team's Bots are chats of their own beside it (Alex, 30/10).
  assert.deepEqual(sections.find((x) => x.id === "folder-f")!.items.map((i) => i.id).sort(), ["ca", "cb", "cc", "t"], "the team, and every Bot in the folder");
  // One of its Bots out of the folder: the team goes back to Equipes.
  const out = state(bots, [...convs.slice(0, 4), { ...folder, bot_ids: ["a", "c"] } as Conversation], "recent");
  assert.equal(folderOfTeam(out, team), null);
  assert.ok(listSections(out).sections.find((x) => x.id === "groups")!.items.some((i) => i.id === "t"));
});

test("Agora: who's waiting for whom, and each one's task on the board (Alex, 28/10)", () => {
  const bots = [bot("otto", "2026-01-01"), bot("clara", "2026-01-02")];
  const team = { ...chat("t", ["otto", "clara"], "2026-01-01", null, "group"), leader_bot_id: "otto", team: {} } as unknown as Conversation;
  const s = { ...state(bots, [team], "recent"),
    messages: { m1: { id: "m1", conversation_id: "t", author_kind: "bot", author_bot_id: "otto", kind: "text", body: "Espero a Clara.", payload: { waiting_for: ["clara"] }, created_at: "2026-10-28T17:11:00Z" } },
    teamItems: { i1: { id: "i1", conversation_id: "t", kind: "task", title: "Revisar falas do 02", body: "", status: "doing", assignee_bot_id: "clara", author_bot_id: "otto", position: 1 } } } as unknown as AppState;
  const now = teamNow(s, team);
  assert.deepEqual(now.map((m) => [m.bot.id, m.kind, m.state, m.task]), [
    ["otto", "waitingBot", "Esperando CLARA", null],
    ["clara", "free", "Livre", "Revisar falas do 02"],
  ]);
});

