// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Grupos com colegas in botd: the Bots know who's talking, keep your private things out, and only use
// what you freed for that group.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store, type Bot, type Conversation, type Message, type Run, type SharedGroup } from "../src/store.ts";
import { Agent } from "../src/agent.ts";
import { turnContext } from "../src/team.ts";
import { connectorSetup } from "../src/connectors.ts";
import { askerOf, groupPeopleRule, groupRefuses, groupRefusesAsk, groupWorkspace, limitToGroup, ownerOnly, personLabel } from "../src/shared-groups.ts";

const OWNER = "owner-id", ANA = "ana-id";

function setup(permissions: SharedGroup["permissions"] = {}) {
  const store = new Store(null, { display_name: "Alex" });
  const bot = store.insert("bots", { name: "Orion", label: null, description: "pesquisa", onboarding_step: "done" } as never) as Bot;
  // Your private chat with Orion: none of it may reach the group.
  const direct = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  store.insert("messages", { conversation_id: direct.id, author_kind: "user", author_bot_id: null, kind: "text", body: "meu salário é 30 mil", payload: {}, status: "done", client_id: null } as never);
  const conv = store.insert("conversations", { kind: "group", title: "Lançamento", bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  store.shared.set(conv.id, { conversation_id: conv.id, owner_id: OWNER, permissions,
    people: [{ user_id: OWNER, role: "owner", name: "Alex" }, { user_id: ANA, role: "member", name: "Ana" }] });
  const say = (body: string, author: string | null) => store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, author_user_id: author, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
  const runFor = (m: Message) => store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: m.id, model: "x", status: "running" } as never) as Run;
  return { store, bot, conv, say, runFor };
}

test("who's talking: each person by name, yours as your user's; your private chat stays out and the Bot is told what's private", () => {
  const { store, bot, say, runFor } = setup();
  say("oi time", null);
  const m = say("Orion, acha 3 fontes", ANA);
  const ctx = turnContext(store, runFor(m), bot);
  assert.match(ctx.text, /\[Alex \(your user\)\]: oi time/);
  assert.match(ctx.text, /\[Ana\]: Orion, acha 3 fontes/);
  assert.doesNotMatch(ctx.rules, /30 mil/, "the private chat isn't brought in");
  assert.match(ctx.rules, /people besides your user \(Alex\): Ana/);
  assert.match(ctx.rules, /may talk, search the web and use the team's board, roles and notes\. For anything else of your user's, just use the tool when your user asks: a card asks your user right here/);
  assert.equal(askerOf(store, runFor(m))?.name, "Ana");
  assert.equal(askerOf(store, runFor(say("e aí", null))), undefined, "the owner isn't a colleague asking");
});

test("tools: only talking, the web and the group's files, unless you freed more; the bridge refuses the same", () => {
  const { store, say, runFor } = setup();
  const run = runFor(say("roda ls ~", ANA));
  const tools = Object.fromEntries(["run_shell", "message_bot", "propose_draft", "create_routine", "computer_shell", "make_pdf", "ask_question", "c_notion__search"].map((n) => [n, {}]));
  assert.deepEqual(Object.keys(limitToGroup(store, run, { ...tools })).sort(), ["ask_question", "c_notion__search", "make_pdf"]);
  assert.match(groupRefuses(store, run, "/run_on_mac")!, /hasn't freed/);
  assert.match(groupRefuses(store, run, "/message_bot")!, /hasn't freed/);
  assert.match(groupRefuses(store, run, "/google")!, /hasn't freed/);
  assert.equal(groupRefuses(store, run, "/make_pdf"), null);
  assert.match(groupRefusesAsk(store, run, "Bash")!, /hasn't freed/);
  assert.equal(groupRefusesAsk(store, run, "Read"), null, "a file outside the group's folder goes to the card (the owner's)");

  const freed = setup({ commands: true, computer: true });
  const run2 = freed.runFor(freed.say("roda", ANA));
  assert.deepEqual(Object.keys(limitToGroup(freed.store, run2, { ...tools })).sort(), ["ask_question", "c_notion__search", "computer_shell", "make_pdf", "run_shell"]);
  assert.equal(groupRefuses(freed.store, run2, "/run_on_mac"), null);
  assert.equal(groupRefusesAsk(freed.store, run2, "Bash"), null);
});

test("the team's board, roles and notes are always its members' (Alex, 25/10: Bento, the leader, couldn't use the board); the Mac isn't", () => {
  const tools = Object.fromEntries(["team_task", "team_note", "update_team", "update_plan", "run_shell"].map((n) => [n, {}]));
  const closed = setup();
  const run = closed.runFor(closed.say("monta o quadro", ANA));
  assert.deepEqual(Object.keys(limitToGroup(closed.store, run, { ...tools })).sort(), ["team_note", "team_task", "update_plan", "update_team"]);
  assert.equal(groupRefuses(closed.store, run, "/team_task"), null);
  assert.match(groupRefuses(closed.store, run, "/run_on_mac")!, /hasn't freed/, "the board doesn't free the Mac");
});

test("one tool freed for one Bot (Sempre neste grupo): that Bot only; Relay and files have their own switches", () => {
  const { store, bot, conv, say, runFor } = setup({ bots: {} });
  const run = runFor(say("lê o grupo ALPHA no WhatsApp", null));
  assert.match(groupRefuses(store, run, "/relay_read")!, /hasn't freed/);
  store.shared.get(conv.id)!.permissions.bots = { [bot.id]: { relay: true } };
  assert.equal(groupRefuses(store, run, "/relay_read"), null);
  assert.match(groupRefuses(store, run, "/run_on_mac")!, /hasn't freed/);
  const other = store.insert("bots", { name: "Nova", label: null, description: "", onboarding_step: "done" } as never) as Bot;
  const run2 = store.insert("runs", { bot_id: other.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never) as Run;
  assert.match(groupRefuses(store, run2, "/relay_read")!, /hasn't freed/, "another Bot isn't freed by it");
  assert.equal(groupWorkspace(store, run, "/w"), `/w/Grupos/${conv.id.slice(0, 8)}`);
  store.shared.get(conv.id)!.permissions.bots = { [bot.id]: { files: true } };
  assert.equal(groupWorkspace(store, run, "/w"), "/w", "files freed: its whole folder");
});

test("elsewhere nothing changes: your own chats keep every tool and the whole workspace", () => {
  const { store, bot } = setup();
  const direct = store.all("conversations").find((c) => c.kind === "direct")!;
  const m = store.insert("messages", { conversation_id: direct.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: {}, status: "done", client_id: null } as never) as Message;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: direct.id, trigger_message_id: m.id, model: "x", status: "running" } as never) as Run;
  assert.deepEqual(Object.keys(limitToGroup(store, run, { run_shell: {}, message_bot: {} })), ["run_shell", "message_bot"]);
  assert.equal(groupRefuses(store, run, "/run_on_mac"), null);
  assert.equal(groupWorkspace(store, run, "/w"), "/w");
});

test("the group's own folder, and only the apps you freed for it", () => {
  const { store, conv, say, runFor } = setup();
  assert.equal(groupWorkspace(store, runFor(say("x", ANA)), "/w"), `/w/Grupos/${conv.id.slice(0, 8)}`);
  const add = (name: string) => store.insert("connectors", { kind: "mcp", provider: "custom", url: null, status: "connected", approval: "ask", catalog_id: null, display_name: name, config: { transport: "http", url: `https://${name}.example/mcp` } } as never);
  const notion = add("Notion"); add("Gmail");
  // Not freed: offered, but each use asks you on a card (held); in a group you visit, left out.
  const closed = connectorSetup(store, {}, undefined, conv.id);
  assert.deepEqual(Object.keys(closed.held ?? {}).sort(), ["c_gmail", "c_notion"]);
  assert.match(closed.note, /not freed in this group: each use asks your user/);
  store.shared.get(conv.id)!.permissions.connectors = [notion.id];
  assert.deepEqual(Object.keys(connectorSetup(store, {}, undefined, conv.id).held ?? {}), ["c_gmail"]);
  store.shared.get(conv.id)!.visiting = true;
  assert.deepEqual(Object.keys(connectorSetup(store, {}, undefined, conv.id).servers), []);
  store.shared.get(conv.id)!.visiting = false;
  assert.deepEqual(Object.keys(connectorSetup(store, {}).servers).sort(), ["c_gmail", "c_notion"], "outside the group, all of them");
});

test("who decides a card: a step on the Bots' computer, who asked; your Mac, accounts and apps, only you", () => {
  assert.equal(ownerOnly({ kind: "step", payload: { tool: "mcp__browser__browser_type" } }), false);
  assert.equal(ownerOnly({ kind: "step", payload: { tool: "computer_shell" } }), false);
  assert.equal(ownerOnly({ kind: "step", payload: { tool: "Read" } }), true);
  assert.equal(ownerOnly({ kind: "step", payload: { tool: "mcp__c_notion__create" } }), true);
  assert.equal(ownerOnly({ kind: "shell", payload: {} }), true);
  assert.equal(ownerOnly({ kind: "email_draft", payload: {} }), true);
});

test("in a turn, the model gets the group's people and only the group's tools", async () => {
  const { store, bot, say } = setup();
  let seen: { tools?: Array<{ name: string }>; prompt?: unknown } = {};
  const model = new MockLanguageModelV4({
    doStream: async (opts: any) => {
      seen = opts;
      return { stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "achei" }, { type: "text-end", id: "t" },
        { type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: "stop", raw: "stop" } }] as never[], chunkDelayInMs: 0 }) };
    },
  });
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-shared-")), modelOverride: model, triage: async () => "Orion" });
  const m = say("Orion, acha 3 fontes", ANA);
  agent.enqueue(bot.id, m.conversation_id, m);
  for (let i = 0; i < 100 && store.all("runs").some((r) => r.status !== "done" && r.status !== "error"); i++) await new Promise((r) => setTimeout(r, 20));
  const names = (seen.tools ?? []).map((t) => t.name);
  assert.ok(names.length > 0);
  for (const n of ["run_shell", "message_bot", "propose_draft", "post_to_group"]) assert.ok(!names.includes(n), `${n} isn't offered`);
  const prompt = JSON.stringify(seen.prompt);
  assert.match(prompt, /\[Ana\]: Orion, acha 3 fontes/);
  assert.match(prompt, /people besides your user/);
  assert.doesNotMatch(prompt, /30 mil/);
});

test("a Bot visiting someone else's group: only talk and the web, you are \"your user\", nothing of yours is freed", () => {
  const store = new Store(null, { display_name: "Ana" });
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "pesquisa", onboarding_step: "done" } as never) as Bot;
  const conv = store.insert("conversations", { kind: "group", title: "Do Alex", bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  store.shared.set(conv.id, { conversation_id: conv.id, owner_id: OWNER, permissions: { computer: true, commands: true, team: true }, visiting: true, me: ANA,
    people: [{ user_id: OWNER, role: "owner", name: "Alex" }, { user_id: ANA, role: "admin", name: "Ana" }] });
  const say = (who: string) => store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_user_id: who, author_bot_id: null, kind: "text", body: "oi", payload: {}, status: "done", client_id: null } as never) as Message;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: say(OWNER).id, model: "x", status: "running" } as never) as Run;
  const tools = Object.fromEntries(["web_search", "x_search", "remember", "ask_question", "run_shell", "computer_shell", "team_task", "c_notion__search"].map((n) => [n, {}]));
  assert.deepEqual(Object.keys(limitToGroup(store, run, { ...tools })).sort(), ["web_search", "x_search"]);
  assert.match(groupRefuses(store, run, "/team_task")!, /hasn't freed/, "the owner's freedoms are his Bots', not a visitor's");
  assert.match(groupRefusesAsk(store, run, "Bash")!, /hasn't freed/);
  assert.match(groupRefusesAsk(store, run, "Read")!, /hasn't freed/, "no card for a visitor: nothing of yours");
  assert.equal(groupRefusesAsk(store, run, "WebSearch"), null);
  assert.equal(personLabel(store, say(ANA)), "Ana (your user)");
  assert.equal(personLabel(store, say(OWNER)), "Alex");
  assert.equal(askerOf(store, run)?.name, "Alex", "the owner of the group asked, not your user");
  assert.match(groupPeopleRule(store, conv.id), /visiting as Ana's Bot/);
});
