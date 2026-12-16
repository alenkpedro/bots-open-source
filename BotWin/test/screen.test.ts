// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Ver a tela": the Antigravity note (Extras.swift computerNote).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AppState } from "../src/renderer/lib/store.ts";
import type { BotRow } from "../src/renderer/lib/models.ts";

// derive.ts reads the preload's window.bots when it loads (and localStorage through the store).
const g = globalThis as Record<string, unknown>;
g.window ??= { bots: { platform: "win32" }, addEventListener: () => {}, removeEventListener: () => {} };
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
const { computerNote } = await import("../src/renderer/lib/derive.ts");

const bot = (model: string | null) => ({ id: "b", name: "Vega", model }) as BotRow;
const s = (auto: string) => ({ health: { ok: true, version: "x", model: auto, providers: [] } }) as unknown as AppState;

test("an Antigravity Bot is told to free the tools, until they are", () => {
  assert.match(computerNote(s("auto"), bot("cli:antigravity#gemini-3-pro"), false)!, /^Vega usa o Antigravity/);
  assert.equal(computerNote(s("auto"), bot("cli:antigravity"), true), null);
  assert.equal(computerNote(s("auto"), bot("cli:antigravity"), null), null); // not known yet
  assert.equal(computerNote(s("auto"), bot("cli:claude"), false), null);
  // "Automático" on a computer whose engine is Antigravity.
  assert.ok(computerNote(s("cli:antigravity"), bot(null), false));
});
