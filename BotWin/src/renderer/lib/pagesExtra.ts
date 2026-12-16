// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the page and comparison screens need beyond pages.ts (screens/pages/). Pure: no store, no DOM.

import type { ApprovalRow, JSONObject, JSONValue, MessageRow } from "./models.ts";

// ── Hoje/Ajuste (CompareClips.swift, BotKitUI CompareVideo.swift; Iago, tela 4, 25/10) ──────────────────

/** One of record_compare's two MP4s (botd record-compare.ts): its file and its size. */
export interface CompareClip { fileId: string; width: number; height: number }
export type CompareArrangement = "side" | "stacked";
/** The card's video: side by side and one above the other, and the layout it opens on. */
export interface CompareVideo { side: CompareClip; stacked: CompareClip; arrangement: CompareArrangement }

const obj = (v: JSONValue | undefined): JSONObject | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as JSONObject) : null);
function clip(o: JSONObject | null): CompareClip | null {
  const id = o?.file_id ?? o?.fileId;
  if (!o || typeof id !== "string") return null;
  const n = (k: string) => (typeof o[k] === "number" ? (o[k] as number) : 0);
  return { fileId: id, width: n("width"), height: n("height") };
}
/** The approval card's video (payload.compare on the message or the approval), or null when it isn't a recording. */
export function compareVideo(a: Pick<ApprovalRow, "payload"> | null | undefined, m: Pick<MessageRow, "payload">): CompareVideo | null {
  const c = obj(m.payload?.compare) ?? obj(a?.payload?.compare);
  const side = clip(obj(c?.side)), stacked = clip(obj(c?.stacked));
  if (!c || !side || !stacked) return null;
  return { side, stacked, arrangement: c.layout === "stacked" ? "stacked" : "side" };
}
/** The clip's shape (16:9 until its size is known). */
export const compareAspect = (c: CompareClip) => (c.width > 0 && c.height > 0 ? c.width / c.height : 16 / 9);
export const arrangementLabel = (a: CompareArrangement) => (a === "side" ? "Lado a lado" : "Um em cima do outro");
/** Mudar was answered: the card's foot says "Você pediu para mudar" instead of "Você recusou". */
export const changeAsked = (a: Pick<ApprovalRow, "payload"> | null | undefined) => a?.payload?.changed === true;
/** The words Mudar sends to the Bot (botd reads "Mudar: …" and keeps going). */
export const changeMessage = (text: string) => `Mudar: ${text.trim()}`;
/** The player's box: the card's width and the clip's height, up to a cap (VideoBox). */
export const compareBoxHeight = (width: number, aspect: number, maxHeight = 460) => Math.min(maxHeight, width / Math.max(aspect, 0.05));

// ── the bar under a selected passage (BotKitUI SelectionBar.swift, Pages.swift; Alex, 14/11) ──────────────

export type SelectionTone = "formal" | "casual" | "direct";
export const SELECTION_TONES: Array<{ id: SelectionTone; title: string }> = [
  { id: "formal", title: "Mais formal" }, { id: "casual", title: "Mais leve" }, { id: "direct", title: "Mais direto" },
];
/** What the bar asks for: the page's Bot changes the passage in place, or explains it. `custom` is "Descreva a
 *  mudança" in your own words; `ask` (a message) sends the passage to the composer as a quote. */
export type SelectionAction =
  | { kind: "explain" } | { kind: "improve" } | { kind: "shorten" } | { kind: "fix" } | { kind: "ask" }
  | { kind: "tone"; tone: SelectionTone } | { kind: "custom"; text: string };

/** botd's name for it (page-assist.ts) and the instruction that goes with it. */
export function selectionWire(a: SelectionAction): { action: string; instruction: string } {
  switch (a.kind) {
    case "tone": return { action: "tone", instruction: a.tone };
    case "custom": return { action: "custom", instruction: a.text };
    default: return { action: a.kind, instruction: "" };
  }
}
/** While it works: "Melhorando…". */
export function selectionGerund(a: SelectionAction): string {
  switch (a.kind) {
    case "explain": return "Explicando…";
    case "improve": return "Melhorando…";
    case "shorten": return "Encurtando…";
    case "tone": return "Mudando o tom…";
    case "fix": return "Corrigindo…";
    default: return "Reescrevendo…";
  }
}
/** Changes the passage (Manter / Descartar), rather than explaining it (Fechar). */
export const selectionRewrites = (a: SelectionAction) => a.kind !== "explain" && a.kind !== "ask";

export type SelectionPhase =
  | { kind: "idle" } | { kind: "running"; action: SelectionAction } | { kind: "result"; action: SelectionAction } | { kind: "failed"; why: string };

/** Where the passage is in the page (its frame's pixels): its box and its last line's bottom (PageSpot). */
export type PageSpot = { x: number; y: number; w: number; h: number; bottom: number };
/** A passage selected while reading (PageSelection): its words and the block it's in. */
export type PageSelection = { text: string; paragraph: string; spot: PageSpot | null };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** The page's {spot}, read forgivingly: null without a place. */
export function readSpot(v: unknown): PageSpot | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  const x = num(o?.x), y = num(o?.y);
  if (x == null || y == null) return null;
  const w = num(o?.w) ?? 0, h = num(o?.h) ?? 0;
  return { x, y, w, h, bottom: num(o?.bottom) ?? y + h };
}
/** The page's {selection}: null when it's gone (false) or empty. */
export function readSelection(v: unknown): PageSelection | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.text !== "string" || !o.text) return null;
  return { text: o.text, paragraph: typeof o.paragraph === "string" ? o.paragraph : "", spot: readSpot(o.spot) };
}

/**
 * Where the bar goes (PageView.floatingBar): under the passage's last line, centred on it, kept inside the page; above
 * it when there's no room below (`bottomRoom`: the ask field's band). Hidden while the passage is off screen.
 */
export function barPlacement(spot: PageSpot, bar: { w: number; h: number }, area: { w: number; h: number }, bottomRoom = 104) {
  const gap = 8, edge = 12;
  const below = spot.bottom + gap;
  const fits = below + bar.h <= area.h - bottomRoom;
  const y = Math.max(edge, fits ? below : spot.y - gap - bar.h);
  const x = Math.min(Math.max(spot.x + spot.w / 2 - bar.w / 2, edge), Math.max(edge, area.w - bar.w - edge));
  return { x, y, fits, shown: spot.bottom > 0 && spot.y < area.h };
}
