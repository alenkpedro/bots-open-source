// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How much of each brain's plan is used (Alex 01/11): Claude Code's rate_limit_event and Codex's session log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { limitsOf, nearLimit, noteClaudeLimit, noteCodexLimits, readCodexLimits, resetLimits, fromAppServer, refreshCodexLimits } from "../src/limits.ts";
import { planHeld } from "../src/routines.ts";
import { Store } from "../src/store.ts";
import { keepLimitsIn } from "../src/limits.ts";

/** A moment before the recorded windows start over (the readings below are from late October). */
const BEFORE = Date.UTC(2026, 8, 1);

test("Claude Code: the 5-hour window and the week, each kept, by account", () => {
  resetLimits();
  noteClaudeLimit({ status: "allowed", rateLimitType: "seven_day", utilization: 0.09, resetsAt: 1793847476 });
  noteClaudeLimit({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.82, resetsAt: 1793493532 });
  noteClaudeLimit({ status: "allowed", rateLimitType: "five_hour", utilization: 0.5 }, "trabalho");
  const [mine] = limitsOf("cli:claude", BEFORE).filter((l) => !l.account);
  assert.deepEqual(mine.windows.map((w) => [w.kind, w.used]), [["5h", 82], ["week", 9]]);
  assert.equal(mine.windows[1].resets_at, new Date(1793847476 * 1000).toISOString());
  assert.equal(mine.status, "allowed_warning");
  assert.equal(limitsOf("cli:claude", BEFORE).find((l) => l.account === "trabalho")!.windows[0].used, 50);
  noteClaudeLimit({ rateLimitType: "overage" });
  assert.equal(limitsOf("cli:claude", BEFORE).length, 2, "a kind it doesn't know is left out");
});

test("Claude Code: the windows the event doesn't name come from unifiedWindows (Claude Code 2.1.325)", () => {
  resetLimits();
  noteClaudeLimit({ status: "allowed_warning", resetsAt: 1795212000, rateLimitType: "seven_day", utilization: 0.86,
    unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 1794891000, status: "allowed" }, seven_day: { utilization: 0.86, resetsAt: 1795212000 } } });
  const [mine] = limitsOf("cli:claude", BEFORE);
  assert.deepEqual(mine.windows.map((w) => [w.kind, w.used]), [["5h", 10], ["week", 86]]);
  assert.equal(mine.windows[0].resets_at, new Date(1794891000 * 1000).toISOString());
  resetLimits();
});

test("Codex: the newest rate_limits in its session log", () => {
  resetLimits();
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  const t = new Date();
  const dir = join(home, "sessions", String(t.getFullYear()), String(t.getMonth() + 1).padStart(2, "0"), String(t.getDate()).padStart(2, "0"));
  mkdirSync(dir, { recursive: true });
  const line = (p: number) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", rate_limits: { primary: { used_percent: p, window_minutes: 300, resets_at: 1793493532 }, secondary: { used_percent: 60, window_minutes: 10080, resets_at: 1793847476 } } } });
  writeFileSync(join(dir, "rollout-a.jsonl"), [line(40), JSON.stringify({ type: "event_msg", payload: { type: "token_count", rate_limits: null } }), line(52)].join("\n") + "\n");
  noteCodexLimits(readCodexLimits(home));
  assert.deepEqual(limitsOf("cli:codex", BEFORE)[0].windows.map((w) => [w.kind, w.used]), [["5h", 52], ["week", 60]]);
  assert.equal(readCodexLimits(join(home, "nada")), null);
});

test("near the plan's limit (95%), a routine's slot waits; under it, or once it reset, it runs", () => {
  resetLimits();
  const now = Date.parse("2026-11-14T15:00:00Z");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: "cli:claude", pinned: false, hidden: false } as never) as any;
  assert.equal(planHeld(store, bot.id, now), null, "nothing known: go ahead");
  noteClaudeLimit({ rateLimitType: "five_hour", utilization: 0.8, resetsAt: (now + 3600_000) / 1000 });
  assert.equal(planHeld(store, bot.id, now), null, "80%: go ahead");
  noteClaudeLimit({ rateLimitType: "five_hour", utilization: 0.96, resetsAt: (now + 3600_000) / 1000 });
  assert.match(planHeld(store, bot.id, now) ?? "", /96% do limite das 5 horas/);
  assert.equal(nearLimit("cli:claude", null, now + 2 * 3600_000), null, "after it reset: go ahead");
  assert.equal(nearLimit("cli:codex", null, now), null, "another engine's plan isn't this one's");
  resetLimits();
});

test("Codex asked directly (its app-server's camelCase) reads like its logs; asked only when the logs say nothing", async () => {
  resetLimits();
  const raw = fromAppServer({ primary: { usedPercent: 13, windowDurationMins: 300, resetsAt: 1794694287 }, secondary: { usedPercent: 46, windowDurationMins: 10080, resetsAt: 1795089674 } });
  noteCodexLimits(raw);
  assert.deepEqual(limitsOf("cli:codex", BEFORE)[0].windows.map((w) => [w.kind, w.used]), [["5h", 13], ["week", 46]]);
  resetLimits();
  const home = mkdtempSync(join(tmpdir(), "codex-"));
  const asked: string[] = [];
  refreshCodexLimits([{ home }], Date.now(), 5 * 60_000, async (h) => { asked.push(h); return raw; });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, [home], "no log there: Codex itself");
  assert.equal(limitsOf("cli:codex", BEFORE)[0].windows.length, 2);
  refreshCodexLimits([{ home }], Date.now(), 5 * 60_000, async (h) => { asked.push(h); return raw; });
  assert.equal(asked.length, 1, "not again within five minutes");
  resetLimits();
});

test("kept on disk: a restarted botd still shows them; a window that started over since is left out", () => {
  const dir = mkdtempSync(join(tmpdir(), "limits-"));
  const file = join(dir, "limits.json");
  resetLimits();
  keepLimitsIn(file);
  const now = Date.now();
  noteClaudeLimit({ rateLimitType: "seven_day", utilization: 0.36, resetsAt: Math.floor(now / 1000) + 3 * 86400 });
  noteClaudeLimit({ rateLimitType: "five_hour", utilization: 0.9, resetsAt: Math.floor(now / 1000) - 60 });
  resetLimits();
  assert.equal(limitsOf("cli:claude").length, 0);
  keepLimitsIn(file);
  const [l] = limitsOf("cli:claude", now);
  assert.deepEqual(l.windows.map((w) => [w.kind, w.used]), [["week", 36]], "the 5 hours that already started over is gone");
  resetLimits();
});
