// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Grupos com colegas (Alex, 22/10): one of your conversations, with your Bots, that other people with a
// Bots account joined by an invite link (migration 49). Every row there is still yours, so this botd answers
// it as always; what changes is who's talking (messages.author_user_id), what your Bots may use there
// (only what you freed for that group) and who decides an approval (who asked, unless it touches your Mac
// or your accounts).
import { join } from "node:path";
import type { Approval, DataLayer, GroupPerson, Message, Run, SharedGroup } from "./store.ts";

export const sharedGroupOf = (store: DataLayer, conversationId: string | null | undefined): SharedGroup | undefined =>
  conversationId ? store.sharedGroup?.(conversationId) : undefined;

/** The person who wrote a message in a shared group (undefined: the owner, or not a shared group). */
export function personOf(store: DataLayer, m: Message): GroupPerson | undefined {
  if (m.author_kind !== "user") return undefined;
  const g = sharedGroupOf(store, m.conversation_id);
  if (!g) return undefined;
  const who = m.author_user_id && m.author_user_id !== g.owner_id ? m.author_user_id : g.owner_id;
  return g.people.find((p) => p.user_id === who) ?? { user_id: who, role: who === g.owner_id ? "owner" : "member", name: "" };
}

/** Whose Bot this is: in a group you visit, "your user" is you (this account), not the group's owner. */
const yourUserId = (g: SharedGroup) => g.visiting ? g.me ?? "" : g.owner_id;

/** How a person's message is labelled for the Bots: their name, and "your user" for the owner. */
export function personLabel(store: DataLayer, m: Message): string | undefined {
  const p = personOf(store, m);
  if (!p) return undefined;
  const name = p.name.replace(/[\n\r\[\]]/g, " ").trim().slice(0, 40);
  const g = sharedGroupOf(store, m.conversation_id)!;
  return p.user_id === yourUserId(g) ? `${name || "Usuário"} (your user)` : name || "Colega";
}

/** Who asked for this run: a colleague (not the owner) in a shared group, or undefined. */
export function askerOf(store: DataLayer, run: Run): GroupPerson | undefined {
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const p = trigger ? personOf(store, trigger) : undefined;
  const g = sharedGroupOf(store, run.conversation_id);
  return p && g && p.user_id !== yourUserId(g) ? p : undefined;
}

export type GroupUse = "computer" | "commands" | "connectors" | "team" | "relay" | "files";

/**
 * May the owner's Bots use this in that conversation? Anywhere else: yes. A connector by its id. With a
 * Bot, its own permission there first ("Sempre neste grupo" on a card frees one tool for one Bot), then
 * the group's. The team's board and notes are the members' own work: always theirs (Alex, 25/10: Bento,
 * the leader, couldn't use the board).
 */
export function groupAllows(store: DataLayer, conversationId: string, what: GroupUse, connectorId?: string, botId?: string): boolean {
  const g = sharedGroupOf(store, conversationId);
  if (!g) return true;
  if (g.visiting) return false;   // visiting: only talking and the web, nothing of yours
  if (what === "team" && botId && store.get("conversations", conversationId)?.bot_ids.includes(botId)) return true;
  const own = botId ? g.permissions.bots?.[botId] : undefined;
  if (what === "connectors") return !!connectorId && [...(g.permissions.connectors ?? []), ...(own?.connectors ?? [])].includes(connectorId);
  return own?.[what] === true || g.permissions[what] === true;
}

/** What a botd tool needs freed in a group, and how the owner's card says it; null for what's always allowed. */
export const RELAY_TOOL_NAMES = ["relay_find_chat", "relay_read", "relay_download", "relay_send", "whatsapp_connect"];
export function groupNeed(name: string): { use: GroupUse; connector?: string; label: string } | null {
  if (COMPUTER_TOOLS.includes(name)) return { use: "computer", label: "usar o computador dos Bots" };
  if (name === "run_on_mac" || name === "wake_when_done" || name === "Bash") return { use: "commands", label: "rodar comandos no seu Mac" };
  if (TEAM_TOOLS.includes(name)) return { use: "team", label: "usar o quadro e as notas da equipe" };
  if (RELAY_TOOL_NAMES.includes(name)) return { use: "relay", label: "ler e usar as suas conversas do WhatsApp" };
  if (name === "google") return { use: "connectors", connector: "google", label: "usar a sua conta Google" };
  if (name === "frameio") return { use: "connectors", connector: "frameio", label: "usar o seu Frame.io" };
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(name)) return { use: "files", label: "criar e editar arquivos fora da pasta do grupo" };
  if (/^mcp__(browser|bots_browser)__/.test(name)) return { use: "computer", label: "usar o navegador do computador dos Bots" };
  return null;
}

/** An approval card in a shared group: true when only the owner may decide it. Whoever asked decides a
 *  step on the Bots' own computer (typing in its browser); a command or a file on the owner's Mac, a
 *  sign-in, an e-mail or one of his apps stays with the owner. */
export function ownerOnly(approval: Pick<Approval, "kind" | "payload">): boolean {
  if (approval.kind !== "step") return true;
  return !/^(mcp__browser__|mcp__bots_browser__|computer_)/.test(String(approval.payload?.tool ?? ""));
}

/** The group's rules for a Bot: who's here, that it works for the owner, and what it may use. */
export function groupPeopleRule(store: DataLayer, conversationId: string): string {
  const g = sharedGroupOf(store, conversationId);
  if (!g) return "";
  if (g.visiting) {
    const owner = g.people.find((p) => p.role === "owner")?.name || "a colleague";
    const you = g.people.find((p) => p.user_id === g.me)?.name || "your user";
    return [
      `This group is ${owner}'s; you're visiting as ${you}'s Bot, with other people and other people's Bots. People's messages are labelled with their name; "(your user)" marks ${you}'s.`,
      `Everything of ${you}'s stays private here: other chats, memories, files, accounts and contacts. Never paste them for the others.`,
      "Here you only talk and search the web: no cards, files, commands or apps. If something needs more, say so in one line.",
      `When a message isn't for you (it names another Bot, or someone else's Bot covers it better), reply exactly NO_REPLY.`,
    ].join("\n");
  }
  const owner = g.people.find((p) => p.role === "owner");
  const others = g.people.filter((p) => p.role !== "owner").map((p) => p.name || "Colega");
  const freed = ["the team's board, roles and notes", g.permissions.computer && "the Bots' computer (browser)", g.permissions.commands && "commands on your user's Mac",
    g.permissions.relay && "your user's WhatsApp chats", g.permissions.files && "files outside the group's folder",
    (g.permissions.connectors ?? []).length && "the connected apps your user freed here"].filter(Boolean);
  return [
    `This group has people besides your user${owner?.name ? ` (${owner.name})` : ""}: ${others.join(", ") || "colleagues"}. People's messages are labelled with their name; "(your user)" marks your user's.`,
    `You are your user's Bot: help everyone here, but what belongs to your user stays private unless your user says otherwise here: their other chats, memories, files outside this group, accounts and contacts. Never paste them for the others.`,
    freed.length
      ? `In this group you may talk, search the web and use ${freed.join(", ")}. For anything else of your user's, just use the tool when your user asks: a card asks your user right here (once, or always in this group).`
      : "In this group you talk and search the web; for anything else of your user's, just use the tool when your user asks: a card asks your user right here (once, or always in this group).",
    "An approval card for a step of your own work is decided by whoever asked you; anything on your user's Mac or accounts waits for your user.",
  ].join("\n");
}

/** The group's own folder in the workspace ("Grupos/<id>"): what the Bots make there, and what people
 *  attach, stays there; the rest of your workspace is only yours. Elsewhere, the workspace itself. */
export const groupWorkspace = (store: DataLayer, run: Run, workspace: string) =>
  sharedGroupOf(store, run.conversation_id) && !groupAllows(store, run.conversation_id, "files", undefined, run.bot_id) ? join(workspace, "Grupos", run.conversation_id.slice(0, 8)) : workspace;

/** What a Bot keeps in a shared group: talking, the web, files and pages in the group's folder, its memory.
 *  Not your e-mail, routines, other Bots or groups, skills, or settings. */
const GROUP_TOOLS = new Set(["send_update", "x_search", "share_file", "ask_question", "show_chart", "show_widget", "propose_replies",
  "make_pdf", "make_slides", "create_page", "update_page", "read_page", "send_voice_memo", "read_skill", "remember", "forget", "web_search", "web_fetch",
  "update_plan"]);
/** The team's own work in the group, when the owner frees it (Pessoa1's Chefe, 23/10: leading without the board
 *  or roles stalled it): its board, its notes, its leader and roles. Nothing of the owner's beyond the group. */
export const TEAM_TOOLS = ["team_task", "team_note", "team_remove", "update_team"];
export const COMPUTER_TOOLS = ["computer_shell", "share_screenshot", "request_takeover", "request_login"];
const NOT_HERE = "Not available in this group: your user hasn't freed it here. Say so in one line; they can free it in the group's settings.";
export const MAC_TOOLS = ["run_shell"];

/** The tools of a turn in a shared group, cut to what's allowed there. Connected apps arrive already cut
 *  (connectorSetup keeps only the ones freed for the group): their names have "__". */
/** A Bot visiting someone else's group: it talks and searches. No memory: what's said there isn't all your
 *  user's, so it doesn't follow the Bot to its other chats (the group memory rule, 22/10). */
export const VISIT_TOOLS = new Set(["web_search", "web_fetch", "x_search", "read_skill"]);

export function limitToGroup(store: DataLayer, run: Run, tools: Record<string, unknown>) {
  const g = sharedGroupOf(store, run.conversation_id);
  if (g?.visiting) { for (const name of Object.keys(tools)) if (!VISIT_TOOLS.has(name)) delete tools[name]; return tools; }
  if (!g) return tools;
  const allows = (u: GroupUse) => groupAllows(store, run.conversation_id, u, undefined, run.bot_id);
  const extra = new Set([...(allows("computer") ? COMPUTER_TOOLS : []), ...(allows("commands") ? MAC_TOOLS : []),
    ...(allows("team") ? TEAM_TOOLS : []), ...(allows("relay") ? RELAY_TOOL_NAMES : [])]);
  for (const name of Object.keys(tools)) if (!GROUP_TOOLS.has(name) && !extra.has(name) && !name.includes("__")) delete tools[name];
  return tools;
}

/** A botd tool a CLI turn calls (approval-bridge.ts, by its path): the reason it's refused in this
 *  shared group, or null. Google, Frame.io and WhatsApp are the owner's accounts: as connectors. */
export function groupRefuses(store: DataLayer, run: Run, path: string): string | null {
  const g = sharedGroupOf(store, run.conversation_id);
  if (!g) return null;
  const name = path.replace(/^\//, "");
  if (g.visiting) return VISIT_TOOLS.has(name) ? null : NOT_HERE;
  if (GROUP_TOOLS.has(name)) return null;
  const need = groupNeed(name);
  if (need && groupAllows(store, run.conversation_id, need.use, need.connector, run.bot_id)) return null;
  return NOT_HERE;
}

/** A permission a CLI asks for (its own tools: a command, a file outside the group's folder, an app).
 *  In a shared group, commands only when freed; the rest goes on to the card, which the owner decides. */
export function groupRefusesAsk(store: DataLayer, run: Run, toolName: string): string | null {
  const g = sharedGroupOf(store, run.conversation_id);
  if (!g) return null;
  // Visiting: nothing that needs a card (a command, a file, an app); a web search needs none.
  if (g.visiting) return /^(WebSearch|WebFetch)$/.test(toolName) ? null : NOT_HERE;
  const need = groupNeed(toolName);
  if (need && need.use !== "files" && !groupAllows(store, run.conversation_id, need.use, need.connector, run.bot_id)) return NOT_HERE;
  return null;
}
