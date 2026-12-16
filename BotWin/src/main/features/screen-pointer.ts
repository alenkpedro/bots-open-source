// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' clicks and typing on their screens, for their mascots over the live screen (ScreenBuddy.tsx;
// ScreenActivity in ComputerScreen.swift). botd writes one JSON line per action to screen-activity.jsonl
// (botd/src/screen-pointer.ts): {time, bot_id, screen, tool, x, y, w, h, label}. Read from where the app
// last stopped, only while a screen shows; nothing here may throw into the app.

import { closeSync, openSync, readSync, statSync } from "node:fs";

export type ScreenPointerLine = { time: number; bot_id: string; screen: number; tool: string; x: number; y: number; w: number; h: number; label: string };

/** The newest action on `screen` written after `offset`, and where the file ends now. offset < 0: start at its end. */
export function readScreenPointers(file: string, screen: number, offset: number): { offset: number; pointer: ScreenPointerLine | null } {
  let size = 0;
  try { size = statSync(file).size; } catch { return { offset: 0, pointer: null }; }
  if (offset < 0) return { offset: size, pointer: null };
  if (size < offset) offset = 0; // botd trimmed it: from the start
  if (size === offset) return { offset, pointer: null };
  const buf = Buffer.alloc(Math.min(size - offset, 256 * 1024));
  let read = 0;
  try { const fd = openSync(file, "r"); try { read = readSync(fd, buf, 0, buf.length, offset); } finally { closeSync(fd); } } catch { return { offset, pointer: null }; }
  const text = buf.subarray(0, read).toString("utf8");
  const end = text.lastIndexOf("\n");
  if (end < 0) return { offset, pointer: null }; // a line still being written waits
  let pointer: ScreenPointerLine | null = null;
  for (const line of text.slice(0, end).split("\n")) {
    try {
      const o = JSON.parse(line);
      if (o?.screen === screen && typeof o.bot_id === "string" && Number.isFinite(o.x) && Number.isFinite(o.y)) pointer = o;
    } catch { /* a broken line is skipped */ }
  }
  return { offset: offset + Buffer.byteLength(text.slice(0, end + 1)), pointer };
}
