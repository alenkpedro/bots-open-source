// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The page's colours from the app's own tokens, and the Bot's accent (WidgetPage.accent: the Bot's deep colour when
// white reads on it, else the app's blue). Reads the DOM: screens only.
import { accentVars } from "../../lib/accent.ts";
import { pageVars } from "./pageDocument.ts";

export function pageAccent(seed: string, dark: boolean): string {
  const bubble = (accentVars(seed, dark) as Record<string, string>)["--accent-bubble"];
  return bubble?.startsWith("#") ? bubble : token("--bubble-user");
}
const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** The page's CSS variables in the app's current theme. `light`: Exportar PDF is always light. */
export function currentPageVars(seed: string, dark: boolean): string {
  return pageVars({
    text: token("--text"), muted: token("--text-muted"), subtle: token("--text-subtle"), surface: token("--surface"),
    surface2: token("--surface-2"), border: token("--border"), success: token("--success"), accent: pageAccent(seed, dark),
  }, dark);
}
/** Exportar PDF's colours: the light theme's, whatever the app shows. */
export function lightPageVars(seed: string): string {
  return pageVars({ text: "#171717", muted: "#555555", subtle: "#666666", surface: "#F2F2F2", surface2: "#EBEBEB", border: "#E2E2E2", success: "#18794E", accent: pageAccent(seed, false) }, false);
}
