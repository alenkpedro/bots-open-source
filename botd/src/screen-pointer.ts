// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Bot no cursor" on the Bots' computer (Alex, 31/10): when a Bot clicks or types in the browser on its
// screen, the apps watching that screen live fly its mascot there with a short label ("Clicando em
// Enviar"), as the Mac does for Apps do Mac (cursor-buddy.ts). Drawn by the apps over the picture, never
// on the computer's own screen: there it would be in the Bot's own screenshots.
// One JSON line per action in screen-activity.jsonl (folder 0700, file 0600), for the Mac app:
// {time, bot_id, screen, tool, x, y, w, h, label}, x/y in the screen's pixels (w × h). The phone gets the
// same thing on the screen's channel (screen-relay.ts). A file of its own, so the Mac's overlay
// (agent-activity.jsonl, the Mac's own screen) never takes these points for its own.

import { actionLabel, shortName, writeActivity, type Activity } from "./cursor-buddy.ts";
import { dataPath } from "./platform.ts";

export type ScreenPointer = Activity & { screen: number; w: number; h: number };

export const screenActivityFile = () => dataPath("screen-activity.jsonl");
const listeners = new Set<(p: ScreenPointer) => void>();

/** Called with each pointer as it's noted (the phone's relay). Returns how to stop. */
export function onScreenPointer(fn: (p: ScreenPointer) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** A few Portuguese words for a browser action on the element Playwright names. Never what's typed. */
export function browserLabel(tool: string, element?: string): string {
  const name = element ? shortName(element) : "";
  switch (tool) {
    case "browser_click": return name ? actionLabel("click", {}, name) : "Clicando na página";
    case "browser_type": return name ? actionLabel("type_text", {}, name) : "Digitando na página";
    case "browser_hover": return name ? `Apontando para ${name}` : "Apontando na página";
    case "browser_select_option": return name ? `Escolhendo em ${name}` : "Escolhendo uma opção";
    case "browser_drag": return actionLabel("drag", {}, name || undefined);
    default: return "Usando o navegador";
  }
}

/** One action on a Bot's screen: to the phone at once, and to the file for the Mac. Never in the Bot's way. */
export function noteScreenPointer(p: Omit<ScreenPointer, "time" | "label"> & { element?: string }, file = screenActivityFile()): ScreenPointer {
  const { element, ...at } = p;
  const pointer: ScreenPointer = { time: Date.now() / 1000, ...at, label: browserLabel(p.tool, element) };
  for (const fn of listeners) { try { fn(pointer); } catch { /* one listener never stops the others */ } }
  void writeActivity(pointer, file).catch(() => {});
  return pointer;
}
