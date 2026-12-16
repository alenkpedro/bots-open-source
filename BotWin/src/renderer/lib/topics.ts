// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Tópicos: a project inside a team's group (Topics.swift; Pessoa1 22/10, Alex 26/10). A topic is a message of the
// group with payload.topic = { title, state, allow, decide } (botd topics.ts); what's said in it is that message's
// thread. Each Bot keeps a session per topic, and the topic carries its own approvals: commands freed in it
// ("Sempre neste tópico") and "Decidir por mim" for every Bot in it. Passwords, money and deleting still ask.
import type { ApprovalRow, MessageRow } from "./models.ts";
import { replies } from "./derive.ts";
import { RUNS_ANYTHING } from "./rules.ts";

export type TopicInfo = { id: string; title: string; open: boolean; allow: string[]; decide: boolean };
type S = { messages: Record<string, MessageRow> };

/** The topic a message opens. */
export function topic(m: MessageRow | undefined | null): TopicInfo | null {
  const t = m?.payload?.topic as { title?: unknown; state?: unknown; allow?: unknown; decide?: unknown } | undefined;
  if (!m || m.thread_parent_id || !t || typeof t !== "object" || Array.isArray(t)) return null;
  return {
    id: m.id,
    title: typeof t.title === "string" && t.title.trim() ? t.title : "Tópico",
    open: t.state !== "closed",
    allow: Array.isArray(t.allow) ? t.allow.filter((r): r is string => typeof r === "string") : [],
    decide: t.decide === true,
  };
}
/** The topic a message is in (its thread's root), or the one it opens. */
export function topicOf(s: S, m: MessageRow): TopicInfo | null {
  return m.thread_parent_id ? topic(s.messages[m.thread_parent_id]) : topic(m);
}
/** A group's topics: open ones first, then by the latest thing said in them. */
export function topicsIn(s: S, conversationId: string): MessageRow[] {
  const last = (m: MessageRow) => replies(s as never, m.id).at(-1)?.created_at ?? m.created_at;
  return Object.values(s.messages).filter((m) => m.conversation_id === conversationId && topic(m))
    .sort((a, b) => {
      const oa = topic(a)!.open, ob = topic(b)!.open;
      if (oa !== ob) return oa ? -1 : 1;
      return last(a) < last(b) ? 1 : last(a) > last(b) ? -1 : 0;
    });
}

const leaf = (p: string) => p.split(/[\\/]/).pop() ?? p;
/**
 * What "Sempre neste tópico" frees for a command: a script's folder for python3/node ("python3 /…/scripts/"), or
 * the program ("ffmpeg"). null when that can't be said safely: chained, sudo, rm, a program that runs anything else.
 */
export function topicRule(command: string): string | null {
  const cmd = command.trim();
  if (!cmd || /[;&|<>`\n]|\$\(|\bsudo\b|\brm\b/.test(cmd)) return null;
  const words = cmd.split(/\s+/);
  const first = words[0];
  if (!first || first.includes("=")) return null;
  const program = leaf(first);
  if (["python", "python3", "node", "ruby", "php", "bash", "sh", "zsh"].includes(program)) {
    // The script's own folder, an absolute one, never a home or the root.
    const script = words.slice(1).find((w) => !w.startsWith("-"));
    if (!script || !script.startsWith("/") || script.includes("..")) return null;
    const folder = script.slice(0, script.lastIndexOf("/"));
    if (folder.split("/").filter(Boolean).length < 3) return null;
    return `${first} ${folder}/`;
  }
  if (RUNS_ANYTHING.has(program.toLowerCase())) return null;
  return first;
}

/** "Sempre neste tópico" on a card in a topic: this kind of command, freed for every Bot in the topic. */
export function topicOffer(s: S, a: ApprovalRow): { label: string; explains: string; rule: string; topicId: string } | null {
  const id = (a.payload?.topic_id ?? a.payload?.topicId) as string | undefined;
  const t = id ? topic(s.messages[id]) : null;
  if (!id || !t || ((a.payload?.tool as string | undefined) ?? "Bash") !== "Bash") return null;
  const rule = topicRule(String(a.payload?.command ?? ""));
  if (!rule) return null;
  return { label: "Sempre neste tópico", explains: `“Sempre neste tópico” libera “${rule}” para todos os Bots de “${t.title}”, só neste tópico. Senha, dinheiro e apagar continuam pedindo.`, rule, topicId: id };
}
