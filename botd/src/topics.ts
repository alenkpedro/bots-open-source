// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Tópicos: a project inside a team's group (Pessoa1, 22/10; Alex said go, 26/10). A topic is a message of the group
// with payload.topic = { title, state, allow, decide }; what's said in it is that message's thread. Each Bot keeps a
// session per topic (the reviewer remembered the points she had marked, instead of judging the same files twice),
// your message in it is read by the team's quick read like the group's, Bots asking each other stay in it, and it
// carries its own approvals: commands you freed there ("Sempre neste tópico") and "Decidir por mim" for every Bot
// in it. Passwords, money, sharing and deleting still ask (reviewer.ts safetyFloor, checked before this).
import type { DataLayer, Message, Run } from "./store.ts";

export type Topic = { id: string; title: string; state: "open" | "closed"; allow: string[]; decide: boolean };

function read(m: Message | undefined): Topic | null {
  const t = m?.payload?.topic as { title?: unknown; state?: unknown; allow?: unknown; decide?: unknown } | undefined;
  if (!m || !t || typeof t !== "object" || m.thread_parent_id) return null;
  return {
    id: m.id,
    title: typeof t.title === "string" && t.title.trim() ? t.title.trim().slice(0, 80) : "Tópico",
    state: t.state === "closed" ? "closed" : "open",
    allow: Array.isArray(t.allow) ? t.allow.filter((r): r is string => typeof r === "string" && r.trim().length > 2).slice(0, 50) : [],
    decide: t.decide === true,
  };
}

/** The topic a message is in (its thread's root), or the topic it opens. */
export function topicOf(store: DataLayer, m: Message | undefined | null): Topic | null {
  if (!m) return null;
  return m.thread_parent_id ? read(store.get("messages", m.thread_parent_id)) : read(m);
}

/** The topic a run works in: the one its message was said in. */
export function topicOfRun(store: DataLayer, run: Run): Topic | null {
  return run.trigger_message_id ? topicOf(store, store.get("messages", run.trigger_message_id)) : null;
}

/** The message that opens a topic: nobody answers it, it's a title (the app sends it with no one named). */
export function opensTopic(m: Message | undefined): boolean {
  return !!read(m);
}

/**
 * A command freed in this topic: it starts with one of its rules ("python3 /…/scripts/", "ffmpeg"), alone (no
 * chaining, no going up a folder), so a rule for a folder's scripts never lets another program or folder through.
 */
export function topicAllows(t: Topic, command: string): boolean {
  const c = command.trim();
  if (!c || /[;&|<>`\n]|\$\(|(^|[\s/])\.\.(\/|$)/.test(c)) return false;
  return t.allow.some((rule) => {
    const r = rule.trim();
    if (!c.startsWith(r)) return false;
    // A word rule ("ffmpeg") covers that word, not "ffmpegx"; a folder rule ends in "/".
    return r.endsWith("/") || c.length === r.length || /\s/.test(c[r.length]);
  });
}

/** What the Bot reads about the topic it's in, before your words. */
export function topicNote(t: Topic): string {
  return `[You're in the topic "${t.title}" of this team: a project of its own. What's said here stays here, and your session here ` +
    `is this topic's (what you did in other topics or in the group isn't here). Ask a teammate with @Name and they answer in this topic.` +
    `${t.state === "closed" ? " The user closed this topic: answer what they ask, but don't start new work in it." : ""}]`;
}
