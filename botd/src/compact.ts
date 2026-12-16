// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "/compactar" in a chat (Alex, 14/11: "falta uma função de compact pro contexto"): the conversation so far becomes a
// short summary, made by the small model, and the Bot's next message starts a fresh session from it, instead of
// re-reading the whole long session on every step. "/limpar" starts over with the last messages only.
import type { DataLayer, Message } from "./store.ts";
import type { Judge } from "./reviewer.ts";

export const COMPACT_COMMAND = /^\s*\/(compact|compactar|resumir)\s*$/i;
/** What goes to the summary at most: the newest messages, each cut, the whole capped. */
const MAX_MESSAGES = 150, MAX_EACH = 1500, MAX_TOTAL = 60_000;

/** The summary this chat was last compacted to, and when; null when it never was. */
export function lastCompact(store: DataLayer, conversationId: string): { text: string; at: string } | null {
  const m = store.all("messages").filter((x) => x.conversation_id === conversationId && typeof (x.payload as { compact?: unknown })?.compact === "string").at(-1);
  return m ? { text: String((m.payload as { compact: string }).compact), at: m.created_at } : null;
}

/** The chat as lines for the summary: what was said since the last summary (which goes first). */
export function compactSource(store: DataLayer, conversationId: string, skip: (m: Message) => boolean = () => false): string {
  const before = lastCompact(store, conversationId);
  const lines = store.all("messages")
    .filter((m) => m.conversation_id === conversationId && m.kind === "text" && m.status === "done" && m.body.trim()
      && !(m.payload as { hidden?: boolean; ack?: boolean })?.hidden && !(m.payload as { ack?: boolean })?.ack
      && !COMPACT_COMMAND.test(m.body) && !skip(m) && (!before || m.created_at > before.at))
    .slice(-MAX_MESSAGES)
    .map((m) => `[${m.author_kind === "user" ? "Usuário" : store.get("bots", m.author_bot_id ?? "")?.name ?? "Bot"}]: ${m.body.replace(/\s+/g, " ").slice(0, MAX_EACH)}`);
  let text = lines.join("\n");
  if (text.length > MAX_TOTAL) text = text.slice(-MAX_TOTAL);
  return (before ? `[Resumo anterior]\n${before.text}\n\n[Depois dele]\n` : "") + text;
}

/** The summary, from the small model; null when there's nothing to sum up or no model to do it. */
export async function compactChat(store: DataLayer, conversationId: string, judge: Judge | null, skip?: (m: Message) => boolean): Promise<string | null> {
  const source = compactSource(store, conversationId, skip);
  if (!judge || !source.trim()) return null;
  const prompt = "Resuma esta conversa entre o usuário e um assistente para o assistente continuar numa sessão nova sem perder o que importa. " +
    "Em português, em tópicos curtos, no máximo 250 palavras, nesta ordem: o objetivo; decisões e preferências do usuário; o que já foi feito " +
    "(com nomes de arquivos e onde estão); o que está em andamento; os próximos passos e o que espera alguém. Só o resumo, sem introdução.\n\n" + source;
  const out = (await judge(prompt, AbortSignal.timeout(90_000))).trim();
  return out ? out.slice(0, 4000) : null;
}
