// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The theme and the font you picked (BotKitUI Foundation.swift BotTheme / BotFont; Ajustes › Aparência), applied to
// the page's tokens: a theme tints the neutral colours (backgrounds, surfaces, borders, text) with lib/theme.ts's
// rule, the accent and the Bots' colours stay; the font swaps --font-sans. The system's (Segoe UI) is the default, as
// on the Mac (11/2026); Inter (OFL, assets/fonts/OFL.txt) stays a choice, with its slightly tight tracking. Call applyAppearance() after changing
// either pref; App.tsx calls it at launch and whenever light/dark changes.
import { pref, setPref } from "../lib/prefs.ts";
import { movedFont, DEFAULT_FONT, type FontId } from "../lib/theme.ts";
import { themeTokens } from "../lib/shellExtra.ts";
import "./fonts.css";

const FONT_STACKS: Record<FontId, string> = {
  inter: `"Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`,
  standard: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`,
  // Windows has no rounded system face: Segoe's, as the Mac's .rounded falls back elsewhere.
  rounded: `ui-rounded, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`,
  serif: `ui-serif, "Cambria", "Georgia", serif`,
};

/** The one-time move off Inter (lib/theme.ts movedFont), remembered on this PC. */
const MOVED = "bots.fontMovedToSystem";
function moveFontOnce() {
  try {
    const next = movedFont(pref("font"), localStorage.getItem(MOVED) != null);
    localStorage.setItem(MOVED, "1");
    if (next) setPref("font", next);
  } catch { /* storage blocked: the saved font stays */ }
}

let applied: string[] = [];
export function applyAppearance(dark = document.documentElement.dataset.theme === "dark") {
  const root = document.documentElement.style;
  for (const k of applied) root.removeProperty(k);
  const tokens = themeTokens(pref("theme"), dark);
  for (const [k, v] of Object.entries(tokens)) root.setProperty(k, v);
  applied = Object.keys(tokens);
  moveFontOnce();
  const font = pref("font");
  root.setProperty("--font-sans", FONT_STACKS[font] ?? FONT_STACKS[DEFAULT_FONT]);
  // Inter's tracking, a touch tight like the Grok app's (-0.008 em); none for the others.
  document.body.style.letterSpacing = font === "inter" ? "-0.008em" : "";
}
if (typeof window !== "undefined") window.addEventListener("bots:appearance", () => applyAppearance());
