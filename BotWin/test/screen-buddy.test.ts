// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bot's mascot over the live screen (Alex, 31/10): where it goes, and reading botd's file. No Electron.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fitted, placeBuddy } from "../src/renderer/lib/screenBuddy.ts";
import { readScreenPointers } from "../src/main/features/screen-pointer.ts";

test("the spot follows noVNC's fit: scaled, centred, and the mascot beside it inside the picture", () => {
  assert.deepEqual(fitted({ w: 1280, h: 800 }, { w: 640, h: 400 }), { left: 0, top: 0, scale: 0.5 });
  const wide = fitted({ w: 1280, h: 800 }, { w: 1000, h: 400 });
  assert.equal(wide.scale, 0.5); assert.equal(wide.left, 180); assert.equal(wide.top, 0);
  const p = placeBuddy({ x: 640, y: 400, w: 1280, h: 800 }, { w: 640, h: 400 }, 24);
  assert.deepEqual(p.target, { x: 320, y: 200 });
  assert.ok(p.spot.x > p.target.x && p.spot.y > p.target.y, "right and below");
  const corner = placeBuddy({ x: 1279, y: 799, w: 1280, h: 800 }, { w: 640, h: 400 }, 24);
  assert.ok(corner.spot.x <= 640 - 12 && corner.spot.y <= 400 - 12, "never out of the picture");
});

test("botd's file: only new lines, only this screen, the newest; a half-written line waits", () => {
  const file = join(mkdtempSync(join(tmpdir(), "buddy-")), "screen-activity.jsonl");
  assert.deepEqual(readScreenPointers(file, 2, -1), { offset: 0, pointer: null }, "no file yet");
  writeFileSync(file, JSON.stringify({ time: 1, bot_id: "a", screen: 2, tool: "browser_click", x: 1, y: 1, w: 1280, h: 800, label: "velho" }) + "\n");
  const start = readScreenPointers(file, 2, -1);
  assert.equal(start.pointer, null, "what was there before the screen opened doesn't play");
  const line = (o: object) => JSON.stringify({ tool: "browser_click", w: 1280, h: 800, ...o }) + "\n";
  appendFileSync(file, line({ time: 2, bot_id: "a", screen: 2, x: 10, y: 20, label: "Clicando em A" }) + line({ time: 3, bot_id: "b", screen: 3, x: 5, y: 5, label: "outra tela" })
    + line({ time: 4, bot_id: "a", screen: 2, x: 30, y: 40, label: "Clicando em B" }) + '{"time": 5, "bot_id": "a", "scr');
  const r = readScreenPointers(file, 2, start.offset);
  assert.equal(r.pointer?.label, "Clicando em B");
  assert.equal(readScreenPointers(file, 2, r.offset).pointer, null, "the half line isn't read yet");
  appendFileSync(file, 'een": 2, "x": 1, "y": 2, "label": "Digitando"}\n');
  assert.equal(readScreenPointers(file, 2, r.offset).pointer?.label, "Digitando");
  writeFileSync(file, line({ time: 9, bot_id: "a", screen: 2, x: 1, y: 1, label: "depois de cortar" }));
  assert.equal(readScreenPointers(file, 2, 10_000).pointer?.label, "depois de cortar", "botd trimmed it: from the start");
});
