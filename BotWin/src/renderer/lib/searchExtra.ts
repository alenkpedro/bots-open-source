// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ctrl+K before you type (SearchPalette.swift `suggestions`, 14/11, as the iPhone's Buscar): ask your main Bot, the last
// searches, the newest files, then the conversations you opened last. The pure parts; tested in test/port-14-small.test.ts.
import type { Conversation, FileRow } from "./models.ts";
import { isContainer, isFolder } from "./models.ts";
import { isVoiceMessage } from "./panelExtra.ts";

/** The last ~10 searches, newest first, kept when one is used: shorter than 2 letters isn't one; the same in other case moves up. */
export function rememberSearch(list: string[], query: string, max = 10): string[] {
  const q = query.trim();
  if (q.length < 2) return list;
  return [q, ...list.filter((x) => x.toLocaleLowerCase("pt-BR") !== q.toLocaleLowerCase("pt-BR"))].slice(0, max);
}

const KEY = "bots.recentSearches";
/** Kept on this PC, one per line (the Mac's @AppStorage("recentSearches")). */
export function loadRecentSearches(): string[] {
  try { return (localStorage.getItem(KEY) ?? "").split("\n").filter(Boolean); } catch { return []; }
}
export function saveRecentSearch(query: string) {
  const next = rememberSearch(loadRecentSearches(), query);
  try { localStorage.setItem(KEY, next.join("\n")); } catch { /* storage blocked: it just isn't remembered */ }
}

/** The newest files, a voice message's recording aside (it lives in its chat). */
export function recentFiles(files: FileRow[], n = 3): FileRow[] {
  return files.filter((f) => !isVoiceMessage(f)).sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)).slice(0, n);
}

/**
 * The chats you read last (reading one is opening it), then the latest to move; folders and teams' containers aside.
 */
export function recentChats<T extends { conversation: Conversation }>(items: T[], n = 5): T[] {
  const at = (s: string | null | undefined) => s ?? "";
  return items.filter((i) => !isFolder(i.conversation) && !isContainer(i.conversation)).sort((a, b) => {
    const ra = at(a.conversation.last_read_at), rb = at(b.conversation.last_read_at);
    if (ra !== rb) return ra < rb ? 1 : -1;
    const ma = at(a.conversation.last_message_at), mb = at(b.conversation.last_message_at);
    return ma < mb ? 1 : ma > mb ? -1 : 0;
  }).slice(0, n);
}
