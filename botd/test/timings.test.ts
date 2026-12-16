// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Where a run's time goes: setup steps, tools (overlapping calls once) and the model (the rest of the turn).
import { test } from "node:test";
import assert from "node:assert/strict";
import { beginTimings, addSpan, toolStarted, toolEnded, endTimings, summaryLine, toolName } from "../src/timings.ts";

test("a run's summary: tools once even when they overlap, the model is the turn minus the tools", () => {
  beginTimings("run-1", "bot", 0);
  addSpan("run-1", "vm.ensure", 1200);
  toolStarted("run-1", "a", "mcp__browser__browser_navigate", 1000);
  toolStarted("run-1", "b", "mcp__botd__computer_shell", 2000);
  toolEnded("run-1", "a", 4000);
  toolEnded("run-1", "b", 5000);
  addSpan("run-1", "engine.turn", 10_000);
  const s = endTimings("run-1", { engine: "cli:claude", status: "done" }, 10_500)!;
  assert.equal(s.total_ms, 10_500);
  assert.equal(s.tools_ms, 4000, "1 s to 5 s, the overlap counted once");
  assert.equal(s.model_ms, 6000);
  assert.equal(s.steps.browser_navigate.n, 1);
  assert.match(summaryLine(s), /model 6\.0s, tools 4\.0s \[.*browser_navigate 1×3\.0s.*\] setup \[vm\.ensure 1\.2s\]/);
  assert.equal(toolName("mcp__bots_browser__browser_click"), "browser_click");
  assert.equal(endTimings("run-1"), null, "once");
});
