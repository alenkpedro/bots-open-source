// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Bot no cursor" on the Bots' computer (ScreenBuddy.swift; Alex, 31/10): where the mascot goes over a live
// screen drawn by noVNC, which scales the picture to fit and centres it.

export type Box = { w: number; h: number };

/** The screen's picture (w × h pixels) fitted into the box, centred: its left, top and scale. */
export function fitted(screen: Box, box: Box): { left: number; top: number; scale: number } {
  if (screen.w <= 0 || screen.h <= 0 || box.w <= 0 || box.h <= 0) return { left: 0, top: 0, scale: 0 };
  const scale = Math.min(box.w / screen.w, box.h / screen.h);
  return { left: (box.w - screen.w * scale) / 2, top: (box.h - screen.h * scale) / 2, scale };
}

/** The spot of a point on the screen, in the box, and where the mascot sits: beside it (right and below), inside the picture. */
export function placeBuddy(p: { x: number; y: number; w: number; h: number }, box: Box, size: number): { target: { x: number; y: number }; spot: { x: number; y: number } } {
  const f = fitted({ w: p.w, h: p.h }, box);
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  const target = { x: f.left + clamp(p.x, 0, p.w) * f.scale, y: f.top + clamp(p.y, 0, p.h) * f.scale };
  const right = f.left + p.w * f.scale, bottom = f.top + p.h * f.scale;
  return { target, spot: { x: Math.min(target.x + size * 0.7, right - size / 2), y: Math.min(target.y + size * 0.6, bottom - size / 2) } };
}
