// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Several messages you haven't read, said in one line in the list, like the iPhone's notification
// summaries (Alex, 22/10). Made by the small model when a run ends, kept on the newest of them
// (payload.digest); the apps show it while those messages are unread.
import type { DataLayer, Message } from "./store.ts";
import type { Judge } from "./reviewer.ts";

/** Fewer than this is read at a glance: the last message is enough. */
export const DIGEST_MIN = 3;

/** The Bots' messages here you haven't read yet, oldest first (not the little "Vou ver…" lines). */
export function unreadFromBots(store: DataLayer, conversationId: string): Message[] {
  const conv = store.get("conversations", conversationId);
  const since = conv?.last_read_at ? Date.parse(conv.last_read_at) : 0;
  return store.all("messages")
    .filter((m) => m.conversation_id === conversationId && m.author_kind === "bot" && m.kind === "text" && m.status === "done"
      && !(m.payload as { ack?: boolean; hidden?: boolean })?.ack && !(m.payload as { hidden?: boolean })?.hidden
      && m.body.trim() && Date.parse(m.created_at) > since)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** One line for them, on the newest. Nothing when there are too few, or it's already done for this many. */
export async function digestUnread(store: DataLayer, conversationId: string, judge: Judge | null): Promise<string | null> {
  const unread = unreadFromBots(store, conversationId);
  if (!judge || unread.length < DIGEST_MIN) return null;
  const last = unread.at(-1)!;
  if ((last.payload as { digest?: { count?: number } })?.digest?.count === unread.length) return null;
  const text = unread.map((m) => m.body.trim().slice(0, 800)).join("\n---\n");
  const prompt = "Resuma em UMA linha curta (no máximo 90 caracteres), em português, o que estas mensagens dizem a quem vai ler, " +
    "juntando os assuntos com ponto e vírgula, sem aspas e sem começar com \"Resumo\". Só a linha.\n\n" + text;
  const line = (await judge(prompt, AbortSignal.timeout(25_000))).trim().split("\n")[0].replace(/^["“]|["”]$/g, "").slice(0, 140);
  if (!line) return null;
  const current = store.get("messages", last.id);
  if (!current) return null;
  store.update("messages", last.id, { payload: { ...(current.payload ?? {}), digest: { text: line, count: unread.length } } } as never);
  return line;
}
