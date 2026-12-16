// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mascotes na lateral (NotchIsland.swift, mode .side, like Codenotch): the pure parts. Which Bots the column shows,
// where the mouse is on it, where the bubble hangs, the shapes' paths and the saved settings. No DOM, no store: the
// window (SideNotch.tsx) and the tests (test/port-14-side.test.ts) both read these.

/** Folded, Codenotch's pill: a tab on the edge, 10 × 79. */
export const PILL = { width: 10, height: 79 } as const;
/** The mouse this close to the pill opens the column (a 10 px sliver is a fiddly target). */
export const NEAR_BAND = 34;
/** The column: a Bot every `SIDE_STEP` (ring, name, gap), below a flare of `SIDE_FLARE` and some room. */
export const COLUMN_WIDTH = 64, SIDE_STEP = 70, SIDE_FLARE = 26, SIDE_INSET = 26 + 14;
/** The bubble beside a Bot, wider when it's the conversation; its tail toward the column. */
export const BUBBLE_WIDTH = 320, CHAT_WIDTH = 360, TAIL = { width: 12, height: 22 } as const;
/** It folds this long after the mouse leaves the column and the bubble (a slip past the edge is forgiven). */
export const FOLD_AFTER = 300;
/** Up to five Bots in the column. */
export const MAX_SHOWN = 5;
/** The island's colours (IslandView.workingTint is the iPhone island's green, not a blue; Alex, 22/10), the rest grey. */
export const WORKING_TINT = "#33D17A", REST_TINT = "#8C8C8C";

export type BotsNow = {
  /** Who asks you something, newest request first (waitingForYou's authors). */
  waiting: string[];
  /** Who works now, longest first. */
  working: string[];
  /** The Bots of the list (direct chats, not hidden), in the list's order. */
  list: string[];
  primary: string | null;
  /** The Bots that exist (a request from a Bot that's gone shows nobody). */
  exists: (id: string) => boolean;
};

/** Who waits on you first, then who works, each once (IslandState.activeBots). */
export function activeBots(n: BotsNow): string[] {
  const seen = new Set<string>();
  return [...n.waiting, ...n.working].filter((id) => n.exists(id) && !seen.has(id) && !!seen.add(id));
}

/**
 * The column always shows some, like Codenotch's (they vanished with nobody working; Alex, 22/10): who waits or
 * works first, then your main Bot and the list's latest, up to five (IslandState.shownBots).
 */
export function shownBots(n: BotsNow): string[] {
  const rest = n.list.map((id, i) => ({ id, i })).sort((a, b) => (a.id === n.primary ? 0 : 1) - (b.id === n.primary ? 0 : 1) || a.i - b.i).map((x) => x.id);
  const seen = new Set<string>();
  return [...activeBots(n), ...rest].filter((id) => n.exists(id) && !seen.has(id) && !!seen.add(id)).slice(0, MAX_SHOWN);
}

export type RingState = "waiting" | "working" | "idle";
/** A ring: amber breathing while it waits on you, the arc turning while it works, quiet otherwise. */
export const ringState = (id: string, n: Pick<BotsNow, "waiting" | "working">): RingState =>
  n.waiting.includes(id) ? "waiting" : n.working.includes(id) ? "working" : "idle";

/** The folded pill's line: amber when someone waits on you, the working green, grey at rest. */
export const pillState = (waiting: number, working: number): "waiting" | "working" | "resting" =>
  waiting > 0 ? "waiting" : working > 0 ? "working" : "resting";
export const PILL_LABEL = { waiting: "Bots esperando você", working: "Bots trabalhando", resting: "Bots. Passe o mouse para ver" } as const;

export type Pt = { x: number; y: number };
export type Size = { width: number; height: number };

/** Folded (the window is the pill): the mouse within the band around it. */
export const nearPill = (p: Pt | null, pill: Size = PILL): boolean =>
  !!p && p.x >= -NEAR_BAND && p.x <= pill.width + NEAR_BAND && p.y >= -NEAR_BAND && p.y <= pill.height + NEAR_BAND;

/** Where the column starts in the window: against the screen's edge. */
export const columnX = (windowWidth: number, left: boolean) => (left ? 0 : windowWidth - COLUMN_WIDTH);

/** Open: the mouse over the column, the window's whole height (2 px forgiven either side). */
export function onColumn(p: Pt | null, win: Size, left: boolean): boolean {
  if (!p) return false;
  const x = columnX(win.width, left);
  return p.x >= x - 2 && p.x <= x + COLUMN_WIDTH + 2 && p.y >= 0 && p.y <= win.height;
}

/** Inside the window, give or take `slack`: the mouse still counts as on it. */
export const insideWindow = (p: Pt | null, win: Size, slack = 8) =>
  !!p && p.x >= -slack && p.y >= -slack && p.x <= win.width + slack && p.y <= win.height + slack;

/** Which Bot of the column the mouse is on (by its height from the window's top), or null between them. */
export function hoverIndex(y: number, count: number): number | null {
  const rel = y - SIDE_INSET;
  if (count <= 0 || rel < 0 || rel > count * SIDE_STEP) return null;
  return Math.min(count - 1, Math.floor(rel / SIDE_STEP));
}

/**
 * The bubble lines up with the hovered Bot, its tail at that Bot's ring. A conversation is taller: it hangs from the
 * column's top (so it never runs off the bottom of the screen) and its tail moves down to the Bot instead.
 */
export function bubblePlacement(index: number, chatting: boolean): { top: number; tail: number } {
  const i = Math.max(0, index);
  return { top: SIDE_INSET - 14 + (chatting ? 0 : i * SIDE_STEP), tail: 34 + (chatting ? i * SIDE_STEP : 0) };
}

/** The column's height for `count` Bots: the top flare and room, a step each, the bottom flare. */
export const columnHeight = (count: number) => SIDE_INSET + count * SIDE_STEP + SIDE_FLARE + 10;

const r = (v: number) => Math.round(v * 100) / 100;
/**
 * The column's outline for the right edge (mirrored for the left): its outer side is the screen's edge, flaring
 * into it above and below with concave curves; round corners on the inner side (SideColumn).
 */
export function sideColumnPath(w: number, h: number, flare = SIDE_FLARE, corner = 24): string {
  return [
    `M${r(w)} 0`,
    `Q${r(w)} ${r(flare)} ${r(corner)} ${r(flare)}`,
    `Q0 ${r(flare)} 0 ${r(flare + corner)}`,
    `L0 ${r(h - flare - corner)}`,
    `Q0 ${r(h - flare)} ${r(corner)} ${r(h - flare)}`,
    `Q${r(w)} ${r(h - flare)} ${r(w)} ${r(h)}`,
    "Z",
  ].join(" ");
}

/** The bubble's tail, pointing right (mirrored to point left). */
export function bubbleTailPath(w = TAIL.width, h = TAIL.height): string {
  return `M0 0 Q${r(w * 0.45)} ${r((h / 2) * 0.9)} ${r(w)} ${r(h / 2)} Q${r(w * 0.45)} ${r((h / 2) * 1.1)} 0 ${r(h)} Z`;
}

/** "trabalhando há 3 min", "há 1 h 5 min"; under a minute just "trabalhando agora" (the Mac's ran to "há " with nothing). */
export function workingFor(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "trabalhando agora";
  return min < 60 ? `trabalhando há ${min} min` : `trabalhando há ${Math.floor(min / 60)} h ${min % 60} min`;
}

/** The working line in the conversation: what it's doing, capitalised, "…" ("Pensando…" when nothing's said). */
export function doingLine(activity: string | null | undefined): string {
  const a = (activity ?? "").trim() || "pensando";
  return a.slice(0, 1).toUpperCase() + a.slice(1) + "…";
}

type LineLike = { kind: string; body: string; payload?: Record<string, unknown> | null };
/** The conversation's last text messages (no hidden ones, no call lines, none empty), four at most (IslandChat). */
export function chatLines<T extends LineLike>(thread: T[], n = 4): T[] {
  return thread.filter((m) => m.kind === "text" && m.payload?.hidden == null && m.payload?.voice_call == null && m.body.trim() !== "").slice(-n);
}

/** A question's options as buttons here only when there are four or fewer and one answer: else "Escolher na conversa". */
export const optionsHere = (count: number, multiple: boolean) => !multiple && count <= 4;

// ── settings (Ajustes › Avisos; the Mac's islandMode, islandEdge, islandSideTop.left/right) ──

export type SideMode = "off" | "side";
export type SideEdge = "left" | "right";
export type SideSettings = { mode: SideMode; edge: SideEdge; top: { left: number | null; right: number | null } };
export const SIDE_DEFAULTS: SideSettings = { mode: "off", edge: "right", top: { left: null, right: null } };

const fraction = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1 ? v : null);
/** What was saved, or the defaults where it doesn't make sense. */
export function parseSideSettings(get: (key: "mode" | "edge" | "top.left" | "top.right") => unknown): SideSettings {
  const mode = get("mode"), edge = get("edge");
  return {
    mode: mode === "side" || mode === "off" ? mode : SIDE_DEFAULTS.mode,
    edge: edge === "left" || edge === "right" ? edge : SIDE_DEFAULTS.edge,
    top: { left: fraction(get("top.left")), right: fraction(get("top.right")) },
  };
}
