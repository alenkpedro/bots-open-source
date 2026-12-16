// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The picker with a search (Iago's redesign, approved by Alex 26/10): Adicionar Bot, the team's leader and a
// Bot's brain list their choices in groups, with the Bot's face and what it does, instead of a menu of loose
// names that ran past the window. What's here is the part without the screen, so it can be tested.
import type { BotRow, Conversation } from "./models.ts";

export type PickItem = { id: string; title: string; detail?: string | null; section?: string | null };
export type PickSection<T extends PickItem> = { title: string | null; items: T[] };

/** Without accents and case: "edicao" finds "Edição". */
export const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** The items that match what you typed (name, then what it does), in their sections, in the order given. */
export function pickSections<T extends PickItem>(items: T[], query: string, order: Array<string | null> = []): { sections: PickSection<T>[]; count: number } {
  const q = plain(query.trim());
  const hits = q ? items.filter((i) => plain(i.title).includes(q) || plain(i.detail ?? "").includes(q) || plain(i.section ?? "").includes(q)) : items;
  const titles: Array<string | null> = [...order];
  for (const i of hits) if (!titles.includes(i.section ?? null)) titles.push(i.section ?? null);
  const sections = titles.map((t) => ({ title: t, items: hits.filter((i) => (i.section ?? null) === t) })).filter((s) => s.items.length > 0);
  return { sections, count: hits.length };
}

/** "4 de 21" while you search; nothing before. */
export const pickCount = (shown: number, total: number, query: string) => (query.trim() ? `${shown} de ${total}` : "");

/** What a Bot does, in one line: its label, or the start of its job. */
export function botLine(b: BotRow): string {
  const label = b.label?.trim();
  if (label) return label;
  return (b.description ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

export const NO_TEAM = "Sem equipe";

/**
 * Your Bots for "Adicionar um Bot seu", grouped by the team each is already in (the first one it's in), "Sem equipe"
 * first, then the teams by name: finding who fits is quicker by team (Iago, 26/10).
 */
export function botItems(bots: BotRow[], teams: Array<{ conversation: Conversation; title: string }>, except: string | null = null): Array<PickItem & { bot: BotRow }> {
  const named = [...teams].filter((t) => t.conversation.id !== except).sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  return bots.map((b) => ({
    id: b.id, title: b.name, detail: botLine(b), bot: b,
    section: named.find((t) => t.conversation.bot_ids.includes(b.id))?.title ?? NO_TEAM,
  }));
}

/** The sections' order for botItems: "Sem equipe" first, then the teams by name. */
export const botSectionOrder = (items: PickItem[]): Array<string | null> =>
  [NO_TEAM, ...[...new Set(items.map((i) => i.section ?? "").filter((t) => t && t !== NO_TEAM))].sort((a, b) => a.localeCompare(b, "pt-BR"))];

/** The next row with ↑ ↓, wrapping around. */
export const moveHighlight = (at: number, by: number, count: number) => (count ? (at + by + count) % count : 0);
