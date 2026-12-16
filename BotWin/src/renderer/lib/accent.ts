// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Per-conversation accent (BotKitUI Accent.swift, spec/design.md §1.1): in a direct chat with
// "Destaque: Cor do Bot" on, buttons and your bubbles take the Bot's hue.
// --accent-button / --accent-on-button are a primary button with a label (Accent.swift `button`/`onButton`, 14/11):
// the Bot's bright colour with a label 4.5:1 or more; the app's blue keeps the bubbles' blue with white.
import type { CSSProperties } from "react";
import { hueIndex } from "./mascot.ts";
import { HUES, HUE_INK_DARK, HUE_INK_LIGHT } from "../ui/Mascot.tsx";

// Your bubbles: each hue at OKLCH lightness 0.50, white text 5.6:1 or more (they were 4.3–4.5; Accent.swift, 28/10).
export const DEEP = ["#AC3036", "#9C4800", "#007833", "#036C93", "#6A4BB4", "#A13170", "#7D5E01", "#000000", "#017367", "#5054BC", "#477201", "#8C5426"];
const WHITE_ON = new Set([0, 4, 5, 9, 11]);

/**
 * A Bot's primary button (AccentColors.buttonColors): the bright colour, not the deep one (Alex, 14/11: yellow's deep
 * shade is a muddy olive that reads as the amber "esperando você"). WCAG 4.5:1 for the label decides: white on the
 * bright red, violet, pink and brown is 2.7–3.1:1, so they take the near-black like the rest. Indigo passes with
 * neither: a step deeper, white 5.1:1. Yellow in dark mode is the amber itself, so there it's the text colour with
 * the ground's ink, like the grey Bot. The grey Bot (7) is the text colour with the background.
 */
export function buttonColors(i: number, dark: boolean): [string, string] {
  if (i === 7) return ["var(--text)", "var(--bg)"];
  if (i === 9) return ["#585BEB", "#FFFFFF"];
  if (i === 6) return dark ? ["#ECECEC", "#161616"] : ["#EAB308", "#0F0F0F"];
  return [HUES[i], "#0F0F0F"];
}

/** CSS variables for an accent scope; empty = the standard blue. */
export function accentVars(seed: string | null, dark: boolean): CSSProperties {
  if (!seed) return {};
  const i = hueIndex(seed);
  const [button, onButton] = buttonColors(i, dark);
  if (i === 7) return { "--accent-fill": "var(--text)", "--accent-on-fill": "var(--bg)", "--accent-ink": (dark ? HUE_INK_DARK : HUE_INK_LIGHT)[7], "--accent-bubble": "var(--text)", "--accent-on-bubble": "var(--bg)", "--accent-button": button, "--accent-on-button": onButton } as CSSProperties;
  return {
    "--accent-button": button, "--accent-on-button": onButton,
    "--accent-fill": HUES[i], "--accent-on-fill": WHITE_ON.has(i) ? "#FFFFFF" : "#0F0F0F",
    "--accent-ink": (dark ? HUE_INK_DARK : HUE_INK_LIGHT)[i], "--accent-bubble": DEEP[i], "--accent-on-bubble": "#FFFFFF",
  } as CSSProperties;
}
