// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Living pages (migration 47; PagesModel.swift, BotKitUI Pages.swift and PageMerge.swift): the Bot writes a
// page, it arrives in the chat as a widget with payload.page (or payload.page_update), and the page itself is
// read from `pages`, kept live by Realtime. Your edits go straight to the table, only on top of the version you
// edited. Pure: what the screens and the store need to read and merge pages.

import type { JSONObject, MessageRow, PageRow } from "./models.ts";

/** What a chat message says about a page: the one it made, or the update. */
export type PageRef = { id: string; title: string; version: number; update: boolean };
export function pageRef(m: MessageRow): PageRef | null {
  for (const [key, update] of [["page", false], ["page_update", true]] as const) {
    const p = m.payload?.[key];
    if (p && typeof p === "object" && !Array.isArray(p) && typeof (p as JSONObject).id === "string") {
      const o = p as JSONObject;
      return { id: o.id as string, title: typeof o.title === "string" ? o.title : m.body, version: typeof o.version === "number" ? Math.trunc(o.version) : 1, update };
    }
  }
  return null;
}
/** The page's link (Copiar link): bots-app://pagina?id=… opens it. */
export const pageLink = (id: string) => `bots-app://pagina?id=${id}`;
/** The id in a page's link, or null. */
export function pageIdFromLink(url: string): string | null {
  try { const u = new URL(url); return u.protocol === "bots-app:" && u.hostname === "pagina" ? u.searchParams.get("id") : null; } catch { return null; }
}
/** The green marks only show the Bot's update: your own edit clears them (the database does too). */
export const changedForYou = (p: PageRow) => (p.updated_by_kind === "user" ? [] : p.changed ?? []);

// ── a page as the chat and its screen know it (BotKitUI PageInfo) ─────────

export type PageState = { kind: "writing" } | { kind: "ready" } | { kind: "updating" } | { kind: "deleted"; note: string | null };
export interface PageInfo {
  id: string; title: string;
  /** The Bot's name and avatar seed (its colour). */
  bot: string; botSeed: string;
  version: number; updatedAt: string;
  /** The routine that keeps it up to date, in words ("Toda segunda, 9h"); null when none. */
  routine: string | null;
  /** With data-changed on the blocks the Bot's last update touched. */
  html: string; state: PageState;
  /** This version is your own edit. */
  byYou: boolean;
}
/** One saved version, for the Versões menu ("Versão 3 · Você · dom 18:40 · editou o texto"). */
export interface PageVersionItem { number: number; author: string; date: string; note: string }

// ── words and dates (PageText) ─────────────────────────────────────────────

const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** "seg 9:00", "hoje 9:00", "ontem 18:40", "27 out" (older than a week). */
export function pageWhen(date: Date, now = new Date()): string {
  if (sameDay(date, now)) return `hoje ${hm(date)}`;
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (sameDay(date, y)) return `ontem ${hm(date)}`;
  if (now.getTime() - date.getTime() < 6 * 86_400_000 && date < now) return `${WEEKDAYS[date.getDay()]} ${hm(date)}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}
/** The card's line: "agora há pouco" for the first ten minutes, then pageWhen. */
export const pageAgo = (date: Date, now = new Date()) => (now.getTime() - date.getTime() < 600_000 ? "agora há pouco" : pageWhen(date, now));
/** A narrow bar has room for little: "Canal Exemplo: semana 43" → "Semana 43". */
export function pageShortTitle(title: string): string {
  const i = title.indexOf(": ");
  if (i < 0 || [...title.slice(i + 2)].length < 3) return title;
  const rest = title.slice(i + 2);
  return rest.slice(0, 1).toUpperCase() + rest.slice(1);
}
/** "Atualiza toda segunda, 9h" from the routine's words ("Toda segunda, 9h"). */
export const pageKeeps = (routine: string) => "Atualiza " + routine.slice(0, 1).toLowerCase() + routine.slice(1);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The green marks: `data-changed` on the blocks (data-b) the Bot's last update touched. */
export function markChanged(html: string, changed: string[]): string {
  let s = html;
  for (const id of new Set(changed)) {
    if (!id) continue;
    const re = new RegExp(`(<[A-Za-z][A-Za-z0-9]*\\b[^>]*?\\sdata-b\\s*=\\s*(["'])${escapeRe(id)}\\2)(?![^>]*\\sdata-changed)`, "g");
    s = s.replace(re, "$1 data-changed");
  }
  return s;
}

// ── editing together (PageMerge.swift) ─────────────────────────────────────

type Block = { id: string | null; html: string };
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
/** The block's own id (data-b on its opening tag). */
export function blockId(block: string): string | null {
  if (!block.startsWith("<")) return null;
  const end = block.indexOf(">");
  if (end < 0) return null;
  const m = /\sdata-b\s*=\s*(["'])([^"']*)\1/.exec(block.slice(0, end));
  return m ? m[2] : null;
}
/** The top-level elements, in order (loose text between them as its own block), as botd's topBlocks. */
export function pageBlocks(html: string): Block[] {
  const tag = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*?(\/?)>/g;
  const out: Block[] = [];
  let depth = 0, start = 0, open: string | null = null;
  const push = (s: string) => { const t = s.trim(); if (t) out.push({ id: blockId(t), html: t }); };
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    if (m[2] === undefined) continue; // a comment
    const closing = m[1] === "/", name = m[2].toLowerCase(), selfClosing = m[3] === "/" || VOID.has(name);
    const at = m.index, endAt = m.index + m[0].length;
    if (depth === 0) {
      if (closing) continue;
      push(html.slice(start, at));
      start = at;
      if (selfClosing) { push(m[0]); start = endAt; continue; }
      open = name; depth = 1;
    } else if (!selfClosing && name === open) {
      // Only the opener's own name counts: a </b> inside a <p> doesn't end the <p>.
      depth += closing ? -1 : 1;
      if (depth === 0) { push(html.slice(start, endAt)); start = endAt; open = null; }
    }
  }
  push(html.slice(start));
  return out;
}
/**
 * Yours and the Bot's newer version put together block by block against the one you both started from: what
 * only one of you changed is kept, a block only the Bot added goes in where he put it, and a block you both
 * changed differently is a conflict (yours stays; his is in Versões).
 */
export function mergePage(base: string, mine: string, theirs: string): { html: string; conflicts: string[] } {
  const b = pageBlocks(base), m = pageBlocks(mine), t = pageBlocks(theirs);
  const byId = (list: Block[]) => { const d = new Map<string, Block>(); for (const x of list) if (x.id && !d.has(x.id)) d.set(x.id, x); return d; };
  const bById = byId(b), mById = byId(m), tById = byId(t);
  const conflicts: string[] = [];
  const out: Block[] = [];
  const placed = new Set<string>();
  for (const block of m) {
    if (!block.id) { out.push(block); continue; }
    const id = block.id;
    placed.add(id);
    const bh = bById.get(id)?.html, th = tById.get(id)?.html;
    if (th === undefined) { if (bh !== block.html) out.push(block); continue; }       // he removed it: gone unless you changed it
    if (bh !== undefined && block.html === bh) { out.push({ id, html: th }); continue; } // only he changed it
    if (bh !== undefined && (th === bh || th === block.html)) { out.push(block); continue; }
    if (bh === undefined && th === block.html) { out.push(block); continue; }
    out.push(block); conflicts.push(id);                                                // both changed it
  }
  // Blocks only the Bot has: new ones go in after the block he put them after; ones you deleted stay deleted unless he changed them.
  t.forEach((block, i) => {
    const id = block.id;
    if (!id || placed.has(id)) return;
    const bh = bById.get(id)?.html;
    if (bh !== undefined && !mById.has(id) && bh === block.html) return;
    placed.add(id);
    const after = t.slice(0, i).reverse().map((x) => x.id).find((a) => a && out.some((o) => o.id === a));
    const at = after ? out.findIndex((o) => o.id === after) + 1 : 0;
    out.splice(at, 0, block);
  });
  return { html: out.map((x) => x.html).join(""), conflicts };
}
