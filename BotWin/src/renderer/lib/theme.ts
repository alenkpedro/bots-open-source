// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The app's themes (BotKitUI Foundation.swift BotTheme, Ajustes › Aparência): a tint over the neutral colours
// (backgrounds, surfaces, borders, text), in light and dark; the accent and the Bots' colours stay. Pure: a
// screen applies it to its neutral tokens.

export type ThemeId = "standard" | "midnight" | "paper" | "forest";
export const THEMES: Array<{ id: ThemeId; label: string }> = [
  { id: "standard", label: "Padrão" }, { id: "midnight", label: "Meia-noite" }, { id: "paper", label: "Papel" }, { id: "forest", label: "Floresta" },
];
type RGB = [number, number, number];
const TINTS: Record<ThemeId, { light: RGB; dark: RGB; amount: number } | null> = {
  standard: null,
  midnight: { light: [228, 234, 248], dark: [16, 24, 48], amount: 0.55 },
  paper: { light: [250, 242, 226], dark: [44, 36, 28], amount: 0.6 },
  forest: { light: [230, 240, 232], dark: [16, 32, 24], amount: 0.55 },
};
/**
 * A neutral (a grey) leans toward the theme; anything with colour is left as it is. Darker greys lean more in
 * dark mode and lighter ones in light, so text keeps its contrast. Returns 0–255 values (not rounded).
 */
export function themeColor(theme: ThemeId, c: RGB, dark: boolean): RGB {
  const t = TINTS[theme];
  if (!t || Math.max(...c) - Math.min(...c) > 12) return [c[0], c[1], c[2]];
  const target = dark ? t.dark : t.light;
  const lum = (c[0] + c[1] + c[2]) / 765;
  const w = t.amount * (dark ? Math.max(0, 1 - lum * 1.6) : Math.max(0, (lum - 0.55) / 0.45));
  if (w <= 0) return [c[0], c[1], c[2]];
  // Keep the grey's own lightness, take the tint's hue.
  const tl = (target[0] + target[1] + target[2]) / 3, gl = (c[0] + c[1] + c[2]) / 3;
  return [0, 1, 2].map((i) => c[i] + (target[i] - tl + gl - c[i]) * w) as RGB;
}
/**
 * The font (BotFont): the system's (Segoe UI here, SF Pro on the Mac) is the default on every platform (Alex, 11/2026);
 * Inter, measured the closest free face to the Grok app's, stays in Ajustes for whoever prefers it.
 */
export type FontId = "inter" | "standard" | "rounded" | "serif";
export const FONTS: Array<{ id: FontId; label: string }> = [
  { id: "standard", label: "Sistema" }, { id: "inter", label: "Inter" }, { id: "rounded", label: "Arredondada" }, { id: "serif", label: "Serifada" },
];
export const DEFAULT_FONT: FontId = "standard";
/**
 * Inter was the default until the system's font took its place: a saved "inter" moves to it once, and whoever picks
 * Inter again in Ajustes afterwards keeps it (BotFont.current's one-time move). Null: nothing to change.
 */
export const movedFont = (saved: FontId, alreadyMoved: boolean): FontId | null => (!alreadyMoved && saved === "inter" ? DEFAULT_FONT : null);
