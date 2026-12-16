// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The main Bot can make new Bots for you: a name, a short role, and its job (the same "Função" you
// would write in the app). The new Bot gets its own chat and introduces itself there, like one
// imported from a template. Only the main Bot has this, and only when you asked or agreed.
import { primaryBot, now, type DataLayer, type Bot, type Conversation, type Run } from "./store.ts";

/** At most this many new Bots per request (one turn of the main Bot), so a slip can't make dozens.
 *  No ceiling on the total: it used to stop at 24 Bots in all, and Alex's 25th team member couldn't
 *  be made (20/10). */
export const MAX_NEW_PER_TURN = 8;
/** How many Bots each request (run) made so far. */
const madeIn = new Map<string, number>();

export const CREATE_BOT_RULE =
  "You are the user's main Bot: you can create new Bots for them with create_bot (a name, a short role, and the full job in the second person, like \"Você cuida de…\"). " +
  "Only when they asked for it or said yes to your suggestion; create each one once, then tell them in one line where to find it (it introduces itself in its own chat).";

export function isMain(store: DataLayer, bot: Bot) { return primaryBot(store)?.id === bot.id; }

/** The teams this Bot leads: it creates its own team's Bots too (Pessoa3, 30/10: "um CEO cria um CTO"). */
export const ledTeams = (store: DataLayer, bot: Bot) =>
  store.all("conversations").filter((c) => c.kind === "group" && !c.team?.folder && c.leader_bot_id === bot.id);
export const canCreateBots = (store: DataLayer, bot: Bot) => isMain(store, bot) || ledTeams(store, bot).length > 0;

/** What a team's leader is told; and every other Bot, so asked for "um agente" it doesn't make a sub-agent of its own
 *  engine that's gone when the task ends (Codex did, for a tester). */
export function createRule(store: DataLayer, bot: Bot): string {
  if (isMain(store, bot)) return "";
  const teams = ledTeams(store, bot);
  if (teams.length) return `You lead ${teams.map((t) => t.title ?? "a team").join(", ")}: when the user asks for someone new on your team, or agrees to your suggestion, ` +
    "create that Bot with create_bot (a name, a short role, the full job in the second person). It joins your team as a member who reports to you; " +
    "give it work with message_bot or team_task and report back to the user yourself: the user talks to you, not to each member.";
  return "You can't create Bots. Asked to create an agent, a helper or a Bot, don't make an internal or temporary sub-agent: tell the user that real Bots, " +
    "which stay in their list, are created by their main Bot or by a team's leader, and offer to ask the main Bot for it (message_bot).";
}

export function createBot(store: DataLayer, creator: Bot, input: { name?: unknown; role?: unknown; job?: unknown }, run?: Run): string {
  if (!canCreateBots(store, creator)) return "Only the user's main Bot or a team's leader can create Bots. Tell the user they can create one with + in the app.";
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  const role = String(input.role ?? "").trim().slice(0, 40);
  const job = String(input.job ?? "").trim().slice(0, 20_000);
  if (!name || !job) return "A new Bot needs a name and its job.";
  const bots = store.all("bots");
  if (bots.some((b) => b.name.toLowerCase() === name.toLowerCase())) return `There's already a Bot called ${name}. Pick another name, or tell the user.`;
  if (run && (madeIn.get(run.id) ?? 0) >= MAX_NEW_PER_TURN)
    return `You already created ${MAX_NEW_PER_TURN} Bots in this request. Tell the user who's ready and ask before making more.`;
  if (run) {
    madeIn.set(run.id, (madeIn.get(run.id) ?? 0) + 1);
    if (madeIn.size > 500) madeIn.delete(madeIn.keys().next().value!);   // old requests go
  }
  const seed = `m:${Math.floor(Math.random() * 12)}:${Math.floor(Math.random() * 12)}`;
  const bot = store.insert("bots", {
    name, label: role || null, description: job, avatar_seed: seed, avatar_url: null, model: null, pinned: false, hidden: false,
  } as never) as Bot;
  const chat = store.insert("conversations", {
    kind: "direct", title: null, bot_ids: [bot.id], last_message_at: now(), last_read_at: null, draft: "",
  } as never) as Conversation;
  // Made by a team's leader: a member of that team (the one this chat is, or its first), reporting to it.
  const team = isMain(store, creator) ? undefined
    : ledTeams(store, creator).find((t) => t.id === run?.conversation_id) ?? ledTeams(store, creator)[0];
  if (team) {
    if (store.addMember) void store.addMember(team.id, bot.id).catch(() => {});
    store.update("conversations", team.id, { team: { ...team.team, roles: { ...team.team?.roles, ...(role ? { [bot.id]: role } : {}) } },
      ...(store.addMember ? {} : { bot_ids: [...team.bot_ids, bot.id] }) } as never);
    // In the leader's folder too, so the team stays together there.
    const folder = store.all("conversations").find((c) => c.kind === "group" && c.team?.folder && c.bot_ids.includes(creator.id));
    if (folder) { if (store.addMember) void store.addMember(folder.id, bot.id).catch(() => {}); else store.update("conversations", folder.id, { bot_ids: [...folder.bot_ids, bot.id] } as never); }
  }
  // It speaks first in its own chat, from its job (TEMPLATE_INTRO).
  store.insert("runs", {
    bot_id: bot.id, conversation_id: chat.id, trigger_message_id: null, model: "auto", status: "queued", intro: true,
    error: null, started_at: null, finished_at: null,
  } as never);
  return `Created ${name}${role ? ` (${role})` : ""}${team ? `, a member of ${team.title ?? "your team"} who reports to you` : ""}. It's in the user's list and is introducing itself in its own chat now.`;
}
