// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mascotes na lateral's settings, on this PC (the Mac keeps islandMode, islandEdge and islandSideTop.* in UserDefaults).
// A change tells the window with a "bots:side" event on the page.
import { parseSideSettings, type SideEdge, type SideMode, type SideSettings } from "./logic.ts";

const KEY = "bots.side.";
export const SIDE_EVENT = "bots:side";

const read = (k: string): unknown => { try { const v = localStorage.getItem(KEY + k); return v == null ? null : JSON.parse(v); } catch { return null; } };
const write = (k: string, v: unknown) => { try { if (v == null) localStorage.removeItem(KEY + k); else localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* full or blocked */ } };
const changed = () => window.dispatchEvent(new Event(SIDE_EVENT));

export const sideSettings = (): SideSettings => parseSideSettings(read);
export function setSideMode(mode: SideMode) { write("mode", mode); changed(); }
export function setSideEdge(edge: SideEdge) { write("edge", edge); changed(); }
/** Where the column was left on each edge (after an Alt-drag); no event: the window is already there. */
export function setSideTops(tops: SideSettings["top"]) { write("top.left", tops.left); write("top.right", tops.right); }
/** "Voltar ao meio": both edges forget where the column was. */
export function recenterSide() { write("top.left", null); write("top.right", null); changed(); }
