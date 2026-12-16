// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mascotes na lateral (screens/sideNotch/logic.ts, main/features/sideEdge.ts) against the Mac's NotchIsland.swift in
// its .side mode: which Bots the column shows, where the mouse is on it, where the bubble hangs, the edge's math and
// the saved settings. No network, no .env.local, nothing of this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  shownBots, activeBots, ringState, pillState, nearPill, onColumn, insideWindow, hoverIndex, bubblePlacement, columnHeight, columnX,
  sideColumnPath, bubbleTailPath, workingFor, doingLine, chatLines, optionsHere, parseSideSettings, PILL, NEAR_BAND, SIDE_INSET, SIDE_STEP, COLUMN_WIDTH,
  type BotsNow,
} from "../src/renderer/screens/sideNotch/logic.ts";
import { sideTop, clampTop, topFraction, sideBounds, dragTop, nearBounds, ABOVE_MIDDLE } from "../src/main/features/sideEdge.ts";

const bots = new Set(["main", "a", "b", "c", "d", "e", "f"]);
const now = (o: Partial<BotsNow>): BotsNow => ({ waiting: [], working: [], list: [], primary: null, exists: (id) => bots.has(id), ...o });

test("who waits comes first, then who works, each once, only Bots that exist (IslandState.activeBots)", () => {
  assert.deepEqual(activeBots(now({ waiting: ["b", "gone", "b"], working: ["a", "b"] })), ["b", "a"]);
});

test("the column always shows some: active first, then the main Bot and the list's order, up to five", () => {
  // Nobody busy: the main Bot leads the list's order (it vanished with nobody working; Alex, 22/10).
  assert.deepEqual(shownBots(now({ list: ["a", "b", "main", "c"], primary: "main" })), ["main", "a", "b", "c"]);
  // Busy ones first, the rest after them, never twice, five at most.
  assert.deepEqual(shownBots(now({ waiting: ["c"], working: ["d"], list: ["a", "b", "c", "d", "e", "f", "main"], primary: "main" })), ["c", "d", "main", "a", "b"]);
  assert.deepEqual(shownBots(now({})), []);
});

test("a ring: amber while it waits on you (even if it works too), the arc while it works, quiet otherwise", () => {
  const n = { waiting: ["a"], working: ["a", "b"] };
  assert.equal(ringState("a", n), "waiting");
  assert.equal(ringState("b", n), "working");
  assert.equal(ringState("c", n), "idle");
});

test("the folded pill's line: amber waiting, working, grey at rest", () => {
  assert.equal(pillState(1, 3), "waiting");
  assert.equal(pillState(0, 2), "working");
  assert.equal(pillState(0, 0), "resting");
});

test("folded, the mouse within 34 px of the pill opens it; farther, or gone, doesn't", () => {
  assert.equal(nearPill({ x: 5, y: 40 }), true);
  assert.equal(nearPill({ x: -NEAR_BAND, y: -NEAR_BAND }), true);
  assert.equal(nearPill({ x: -NEAR_BAND - 1, y: 40 }), false);
  assert.equal(nearPill({ x: 5, y: PILL.height + NEAR_BAND + 1 }), false);
  assert.equal(nearPill(null), false);
});

test("the column sits against the edge: on the right it's the window's last 64 px, on the left its first", () => {
  const win = { width: 398, height: 450 };
  assert.equal(columnX(win.width, false), 398 - COLUMN_WIDTH);
  assert.equal(columnX(win.width, true), 0);
  assert.equal(onColumn({ x: 360, y: 100 }, win, false), true);
  assert.equal(onColumn({ x: 100, y: 100 }, win, false), false);   // over the bubble's side of the window
  assert.equal(onColumn({ x: 30, y: 100 }, win, true), true);
  assert.equal(onColumn({ x: 360, y: 451 }, win, false), false);
  assert.equal(insideWindow({ x: -8, y: 455 }, win), true);
  assert.equal(insideWindow({ x: -9, y: 10 }, win), false);
});

test("the Bot under the mouse: one every 70 px below the top room, none above it or past the last", () => {
  assert.equal(hoverIndex(SIDE_INSET - 1, 3), null);
  assert.equal(hoverIndex(SIDE_INSET, 3), 0);
  assert.equal(hoverIndex(SIDE_INSET + SIDE_STEP + 1, 3), 1);
  assert.equal(hoverIndex(SIDE_INSET + 3 * SIDE_STEP, 3), 2);     // the last one's bottom edge still counts
  assert.equal(hoverIndex(SIDE_INSET + 3 * SIDE_STEP + 1, 3), null);
  assert.equal(hoverIndex(100, 0), null);
});

test("the bubble beside a Bot; a conversation hangs from the column's top with its tail moved down to the Bot", () => {
  assert.deepEqual(bubblePlacement(0, false), { top: 26, tail: 34 });
  assert.deepEqual(bubblePlacement(2, false), { top: 26 + 140, tail: 34 });
  assert.deepEqual(bubblePlacement(2, true), { top: 26, tail: 34 + 140 });
  assert.equal(columnHeight(3), 40 + 210 + 36);
});

test("the shapes: the column flares into the edge at both ends; the tail points right", () => {
  assert.equal(sideColumnPath(64, 286), "M64 0 Q64 26 24 26 Q0 26 0 50 L0 236 Q0 260 24 260 Q64 260 64 286 Z");
  assert.equal(bubbleTailPath(12, 22), "M0 0 Q5.4 9.9 12 11 Q5.4 12.1 0 22 Z");
});

test("working for: now, minutes, hours", () => {
  assert.equal(workingFor(20_000), "trabalhando agora");
  assert.equal(workingFor(3 * 60_000 + 5_000), "trabalhando há 3 min");
  assert.equal(workingFor(65 * 60_000), "trabalhando há 1 h 5 min");
  assert.equal(doingLine("lendo o arquivo"), "Lendo o arquivo…");
  assert.equal(doingLine(null), "Pensando…");
});

test("the conversation shows its last four text messages, no hidden ones, no call lines, none empty", () => {
  const m = (id: string, extra: Partial<{ kind: string; body: string; payload: Record<string, unknown> }> = {}) => ({ id, kind: "text", body: id, payload: {}, ...extra });
  const thread = [m("1"), m("2"), m("h", { payload: { hidden: true } }), m("3"), m("call", { payload: { voice_call: "x" } }), m("q", { kind: "question" }), m("e", { body: "  " }), m("4"), m("5")];
  assert.deepEqual(chatLines(thread).map((x) => x.id), ["2", "3", "4", "5"]);
});

test("a question's options are buttons here only with four or fewer and one answer", () => {
  assert.equal(optionsHere(3, false), true);
  assert.equal(optionsHere(5, false), false);
  assert.equal(optionsHere(2, true), false);
});

test("settings: off and on the right by default; nonsense falls back; positions are fractions of the screen", () => {
  const from = (o: Record<string, unknown>) => parseSideSettings((k) => o[k] ?? null);
  assert.deepEqual(from({}), { mode: "off", edge: "right", top: { left: null, right: null } });
  assert.deepEqual(from({ mode: "side", edge: "left", "top.left": 0.3, "top.right": 7 }), { mode: "side", edge: "left", top: { left: 0.3, right: null } });
  assert.equal(from({ mode: "island", edge: "top" }).mode, "off");
});

const area = { x: 0, y: 0, width: 1920, height: 1040 };   // a 1080p screen above a 40 px taskbar

test("the column's top: a little above the middle at first, where you left it after, always on the screen", () => {
  assert.equal(sideTop(area, null), 520 - ABOVE_MIDDLE);
  assert.equal(sideTop(area, 0.25), 260);
  assert.equal(sideTop(area, 0), 520 - ABOVE_MIDDLE);            // nothing sensible saved
  assert.equal(clampTop(area, -50), 4);
  assert.equal(clampTop(area, 2000), 1040 - 80);
  assert.equal(topFraction(area, 260), 0.25);
});

test("pinned to the right edge (or the left), beside a taskbar on that side", () => {
  assert.deepEqual(sideBounds(area, false, 380, { width: 10, height: 79 }), { x: 1910, y: 380, width: 10, height: 79 });
  assert.deepEqual(sideBounds(area, true, 380, { width: 397.4, height: 286 }), { x: 0, y: 380, width: 398, height: 286 });
  const rightBar = { x: 0, y: 0, width: 1872, height: 1080 };
  assert.equal(sideBounds(rightBar, false, 380, { width: 64, height: 200 }).x, 1872 - 64);
  // A second screen to the left of the main one: its work area starts below zero, the math follows it.
  assert.deepEqual(sideBounds({ x: -1280, y: 100, width: 1280, height: 1000 }, true, 300, { width: 10, height: 79 }), { x: -1280, y: 300, width: 10, height: 79 });
});

test("an Alt-drag moves the top by the mouse's travel, kept on the screen; near is within 200 px", () => {
  assert.equal(dragTop(area, { mouse: 500, top: 380 }, 560), 440);
  assert.equal(dragTop(area, { mouse: 500, top: 380 }, -400), 4);
  const b = { x: 1910, y: 380, width: 10, height: 79 };
  assert.equal(nearBounds(b, { x: 1700, y: 400 }), false);
  assert.equal(nearBounds(b, { x: 1711, y: 400 }), true);
});
