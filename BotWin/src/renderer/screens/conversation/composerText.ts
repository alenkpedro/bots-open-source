// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Pure helpers for the composer and the conversation (Team.swift mentionQuery/slashQuery/completing,
// AppModel.shortcuts, ConversationView recall and findHits). No React, so they're tested in test/.

/** The partial "@name" being typed at the end of `text`, if any. */
export function mentionQuery(text: string): string | null {
  const at = text.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(text[at - 1])) return null;
  const typed = text.slice(at + 1);
  return /[\n\r]/.test(typed) || typed.length > 30 ? null : typed;
}

/** "/pla" being typed anywhere (at the start or after a space): "pla". Lets you say "faz isso com /planilha". */
export function slashQuery(text: string): string | null {
  const slash = text.lastIndexOf("/");
  if (slash < 0) return null;
  if (slash > 0 && !/\s/.test(text[slash - 1])) return null;
  const typed = text.slice(slash + 1);
  return /\s/.test(typed) || typed.length > 40 ? null : typed;
}

/** The word being typed (after its "@" or "/") replaced by a finished one, with a space after. */
export function completing(text: string, marker: "@" | "/", word: string): string {
  const at = text.lastIndexOf(marker);
  return at < 0 ? `${text}${word} ` : `${text.slice(0, at + 1)}${word} `;
}

/** The app's own "/" shortcuts: always offered when a message starts with "/", before the skills; they act here. */
export const SHORTCUTS = [
  { slug: "ensinar", name: "Ensinar algo mostrando na tela", icon: "graduationcap" },
  { slug: "rotina", name: "Criar uma rotina", icon: "clock.arrow.circlepath" },
  { slug: "parar", name: "Parar o que está rodando", icon: "stop.circle" },
  { slug: "login", name: "Entrar numa conta no computador dos Bots", icon: "person.badge.key" },
  // These two go to the Bot as a message: botd resumes the chat (compactar) or starts it over (limpar), so the next
  // turns don't re-read the whole long conversation (AppModel.shortcuts, Alex 14/11).
  { slug: "compactar", name: "Compactar a conversa: um resumo, e o Bot segue mais leve", icon: "arrow.down.right.and.arrow.up.left" },
  { slug: "limpar", name: "Começar do zero (o histórico continua aqui)", icon: "eraser" },
] as const;
export type Shortcut = (typeof SHORTCUTS)[number];
/** The shortcuts botd acts on: sent as the message itself, not run in the app (AppModel.sentToBot). */
export const SENT_TO_BOT: ReadonlySet<string> = new Set(["compactar", "limpar"]);

export function shortcutMatches(draft: string): Shortcut[] {
  const t = draft.trim();
  const typed = t.startsWith("/") ? slashQuery(t) : null;
  if (typed == null || t.length !== typed.length + 1) return [];
  const q = typed.toLowerCase();
  return SHORTCUTS.filter((s) => !q || s.slug.startsWith(q));
}
/** A message that is exactly a shortcut ("/parar"): its slug, so Enter runs it instead of sending. */
export function shortcutIn(draft: string): Shortcut["slug"] | null {
  const t = draft.trim().toLowerCase();
  return SHORTCUTS.find((s) => `/${s.slug}` === t && !SENT_TO_BOT.has(s.slug))?.slug ?? null;
}

/** Any case, any accent. */
export const folded = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The messages that have the words, newest first (Ctrl+F). */
export function findHits<T extends { body: string }>(msgs: T[], query: string): T[] {
  const q = folded(query.trim());
  if (q.length < 2) return [];
  return msgs.filter((m) => folded(m.body).includes(q)).reverse();
}

/**
 * ↑ (-1) / ↓ (+1) through what you sent here, newest first, like a terminal or Claude Code; ↓ past the
 * newest gives back what you were typing. `state.recalled` is which one is in the composer (null: yours).
 * Returns the new draft, or null when the arrow should just move the caret.
 */
export function recall(mine: string[], draft: string, step: -1 | 1, state: { recalled: number | null; typed: string }): string | null {
  if (!mine.length) return null;
  if (state.recalled == null || mine[state.recalled] !== draft) state.recalled = null;   // typed since: start over
  const next = (state.recalled ?? mine.length) + step;
  if (next >= mine.length) {
    if (state.recalled == null) return null;
    state.recalled = null;
    return state.typed;
  }
  if (next < 0) return draft;   // already the oldest: stay
  if (state.recalled == null) state.typed = draft;
  state.recalled = next;
  return mine[next];
}
