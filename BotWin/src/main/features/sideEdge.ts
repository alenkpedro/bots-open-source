// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mascotes na lateral: where the window goes on the screen's edge (NotchIsland.sideTop, IslandPanel.resize for .side).
// Pure, so test/port-14-side.test.ts can check it without Electron; sideNotch.ts moves the window with it.
// Screen coordinates here grow downward (the Mac's grow upward: its "top above the middle" is "above" here too).

export type Rect = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

/** With nothing saved, the column's top a little above the middle of the screen. */
export const ABOVE_MIDDLE = 140;
/** Dragged, the top stays this far from the screen's top, and the pill's height (and a bit) above its bottom. */
export const TOP_MARGIN = 4, BOTTOM_KEEP = 80;

export const clampTop = (area: Rect, top: number) => Math.min(area.y + area.height - BOTTOM_KEEP, Math.max(area.y + TOP_MARGIN, top));

/** Where the column's top is: where you left it on that edge (a fraction of the screen's height), or above the middle. */
export function sideTop(area: Rect, saved: number | null): number {
  const top = saved != null && saved > 0 && saved < 1 ? area.y + saved * area.height : area.y + area.height / 2 - ABOVE_MIDDLE;
  return clampTop(area, top);
}

/** What to remember for a top: its place as a fraction of the screen's height (survives a resolution change). */
export const topFraction = (area: Rect, top: number) => (clampTop(area, top) - area.y) / area.height;

/** Pinned to the edge, its top at `top`; the window grows down and inward with what it shows. */
export function sideBounds(area: Rect, left: boolean, top: number, size: { width: number; height: number }): Rect {
  const width = Math.max(1, Math.ceil(size.width)), height = Math.max(1, Math.ceil(size.height));
  return { x: Math.round(left ? area.x : area.x + area.width - width), y: Math.round(clampTop(area, top)), width, height };
}

/** An Alt-drag: the top follows the mouse's travel since the press, kept on the screen. */
export const dragTop = (area: Rect, from: { mouse: number; top: number }, mouse: number) => clampTop(area, from.top + mouse - from.mouse);

/** The mouse within `margin` of the window: watched closely (and told to the page) only then. */
export const nearBounds = (b: Rect, p: Point, margin = 200) =>
  p.x >= b.x - margin && p.x <= b.x + b.width + margin && p.y >= b.y - margin && p.y <= b.y + b.height + margin;
