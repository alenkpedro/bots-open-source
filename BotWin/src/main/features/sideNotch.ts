// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mascotes na lateral (NotchIsland.swift, mode .side): a window on the edge of the main screen. Folded it's a pill;
// with the mouse near, the column of Bots, each with its bubble, and a conversation answered right there.
//
// Like the tray's, the window is a child of the main page (window.open "about:blank" named SIDE_FRAME, filled by
// screens/sideNotch/SideNotch.tsx with a portal), so it shares the app's state, connection and actions. Here: its
// shape (frameless, clear, on top, off the taskbar, never taking the focus unless you type in it), its place on the
// edge (sideEdge.ts), and the mouse, watched a few times a second (hover over a window that isn't focused isn't
// reliable, the same reason the Mac polls), told to the page only while it's near.

import { screen, type BrowserWindow, type BrowserWindowConstructorOptions } from "electron";
import { emit, handle } from "../ipc.ts";
import { dragTop, nearBounds, sideBounds, sideTop, topFraction, type Rect } from "./sideEdge.ts";

export const SIDE_FRAME = "bots-side";

/** For main/index.ts's window-open handler: the side window's shape. */
export const sideWindowOptions = (): BrowserWindowConstructorOptions => ({
  width: 10, height: 79, show: false, frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, thickFrame: false,
  resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
  // Never steals the focus from what you're doing; only the conversation's field asks for it (side:focus).
  focusable: false, title: "Bots",
});

let win: BrowserWindow | null = null;
let left = false;
let tops: { left: number | null; right: number | null } = { left: null, right: null };
let size = { width: 10, height: 79 };
let ignoring = true;
let drag: { mouse: number; top: number } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let slow = false;
let lastSent = "";
let watchingScreens = false;

const alive = () => !!win && !win.isDestroyed();
/** The main screen's work area (beside the taskbar, not under it). */
const area = (): Rect => screen.getPrimaryDisplay().workArea;
const savedTop = () => (left ? tops.left : tops.right);

function place() {
  if (!alive()) return;
  const a = area();
  const b = sideBounds(a, left, sideTop(a, savedTop()), size);
  const now = win!.getBounds();
  if (now.x !== b.x || now.y !== b.y || now.width !== b.width || now.height !== b.height) win!.setBounds(b);
}

/** 12.5 times a second near the window, 4 far from it (the window is up all day; the Mac's audit, 13/11). */
function schedule(far: boolean) {
  if (timer) clearInterval(timer);
  slow = far;
  timer = setInterval(tick, far ? 250 : 80);
}
function stop() { if (timer) clearInterval(timer); timer = null; }

/** The mouse relative to the window, while it's near; null once when it goes away. Only when it changed. */
function tick() {
  if (!alive() || !win!.isVisible()) return;
  const p = screen.getCursorScreenPoint(), b = win!.getBounds();
  const near = nearBounds(b, p);
  if (near === slow) schedule(!near);
  const msg = near ? { x: p.x - b.x, y: p.y - b.y, width: b.width, height: b.height } : null;
  const key = JSON.stringify(msg);
  if (key === lastSent) return;
  lastSent = key;
  emit("side:pointer", msg);
}

/** main/index.ts hands over the child window the page opened with SIDE_FRAME. */
export function adoptSideWindow(child: BrowserWindow) {
  if (alive() && win !== child) win!.close();
  win = child;
  child.setMenu(null);
  child.setAlwaysOnTop(true, "screen-saver");   // over full-screen apps and the taskbar, like the Mac's panel above the menu bar
  ignoring = true;
  child.setIgnoreMouseEvents(true, { forward: true });
  // A click in another app while a conversation is open here folds it (clickedElsewhere).
  child.on("blur", () => emit("side:blur"));
  child.on("closed", () => { if (win === child) { win = null; stop(); lastSent = ""; } });
  if (!watchingScreens) {
    watchingScreens = true;
    for (const e of ["display-metrics-changed", "display-added", "display-removed"] as const) screen.on(e as "display-added", () => place());
  }
  place();
  child.showInactive();
  schedule(false);
}

handle("side", {
  /** The edge and where the column was left on each one (saved by the page). */
  configure: (c: { left: boolean; tops: { left: number | null; right: number | null } }) => {
    left = !!c.left;
    tops = { left: c.tops?.left ?? null, right: c.tops?.right ?? null };
    place();
    return true;
  },
  /** As big as what the page draws now. */
  fit: (s: { width: number; height: number }) => {
    if (s && s.width > 0 && s.height > 0) { size = { width: s.width, height: s.height }; place(); }
    return true;
  },
  /** Clicks on what's drawn; elsewhere they go to whatever is below (the mouse still reaches the page). */
  interactive: (on: boolean) => {
    if (alive() && ignoring === !!on) { ignoring = !on; win!.setIgnoreMouseEvents(ignoring, { forward: true }); }
    return !ignoring;
  },
  /** The conversation's field takes the keyboard; done, it gives it back. */
  focus: (on: boolean) => {
    if (!alive()) return false;
    if (on) { win!.setFocusable(true); win!.focus(); }
    else { if (win!.isFocused()) win!.blur(); win!.setFocusable(false); }
    return on;
  },
  /** Alt-drag on the column: from where the mouse is now… */
  dragStart: () => {
    if (!alive()) return false;
    drag = { mouse: screen.getCursorScreenPoint().y, top: win!.getBounds().y };
    return true;
  },
  /** …to where it is now; the fraction to remember for this edge. */
  dragMove: () => {
    if (!drag || !alive()) return null;
    const a = area();
    const f = topFraction(a, dragTop(a, drag, screen.getCursorScreenPoint().y));
    if (left) tops.left = f; else tops.right = f;
    place();
    return f;
  },
  dragEnd: () => { drag = null; return tops; },
  // "Voltar ao meio" is a configure with nothing saved (screens/sideNotch/prefs.ts recenterSide).
});
