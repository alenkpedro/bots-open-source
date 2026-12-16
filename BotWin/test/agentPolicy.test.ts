// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// When the app starts botd again (main/agentPolicy.ts): launchd's throttle, a back-off for an agent
// that keeps dying, and the 30 s tick's self-heal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { healAction, nextShortRuns, restartDelay, BACKOFF_MAX_MS, STUCK_EVERY_MS } from "../src/main/agentPolicy.ts";

test("a long run comes back at once, short ones every 10 s, then the wait doubles up to 5 min", () => {
  assert.equal(restartDelay(0), 0);
  assert.equal(restartDelay(1), 10_000);
  assert.equal(restartDelay(4), 10_000);
  assert.equal(restartDelay(5), 20_000);
  assert.equal(restartDelay(6), 40_000);
  assert.equal(restartDelay(20), BACKOFF_MAX_MS);
  assert.equal(nextShortRuns(3, 5_000), 4);
  assert.equal(nextShortRuns(7, 10 * 60_000), 0); // one long run resets it
  assert.equal(nextShortRuns(2, null), 0); // the app didn't see it start
});

test("the 30 s tick: stuck ones restart (not too often), a stolen pid starts fresh", () => {
  const base = { state: "running" as const, ours: true, offlineMs: 0, sinceStuckRestartMs: Infinity };
  assert.equal(healAction(base), "none");
  assert.equal(healAction({ ...base, offlineMs: 90_000 }), "restart");
  assert.equal(healAction({ ...base, offlineMs: 90_000, sinceStuckRestartMs: 60_000 }), "none");
  assert.equal(healAction({ ...base, offlineMs: 90_000, sinceStuckRestartMs: STUCK_EVERY_MS }), "restart");
  assert.equal(healAction({ ...base, ours: false }), "start");
  assert.equal(healAction({ ...base, state: "stopped" }), "wait");
  assert.equal(healAction({ ...base, state: "developer", offlineMs: 1e9 }), "none");
  assert.equal(healAction({ ...base, state: "missing" }), "none");
});
