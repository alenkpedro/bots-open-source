// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// When the app starts botd again: what launchd (KeepAlive, ThrottleInterval 10) and the Mac's
// self-heal (MacSetup.ensureAgentLoaded on the 30 s health tick) decide for the Mac, as plain rules.
// botd.ts applies them; test/agentPolicy.test.ts checks them.
//
// - botd exits on purpose when its Realtime connection can't recover, and counts on a fresh start:
//   a run that lasted a while is started again at once, a short one 10 s later (launchd's throttle).
// - It keeps dying right after starting (a broken install, a port in use): after 5 short runs in a
//   row the wait doubles, up to 5 minutes, so it doesn't spin all day. One long run resets it.
// - The server hasn't heard from it for 3 minutes (its row is 2 min stale, plus 1 min seen here)
//   while its process is up: it is stuck, so it is restarted, at most once every 10 minutes.
// - The pid on file belongs to another program now (Windows reuses pids): it is started again.

export const THROTTLE_MS = 10_000;
export const SHORT_RUN_MS = 60_000;
export const LOOP_AFTER = 5;
export const BACKOFF_MAX_MS = 5 * 60_000;
export const STUCK_AFTER_MS = 60_000;
export const STUCK_EVERY_MS = 10 * 60_000;

/** How long to wait before starting botd again, after `shortRuns` runs in a row that ended within a minute. */
export function restartDelay(shortRuns: number): number {
  if (shortRuns <= 0) return 0;
  if (shortRuns < LOOP_AFTER) return THROTTLE_MS;
  return Math.min(THROTTLE_MS * 2 ** (shortRuns - LOOP_AFTER + 1), BACKOFF_MAX_MS);
}

/** The count of short runs in a row, now that one more run ended after `ranMs` (null: the app didn't see it start). */
export const nextShortRuns = (shortRuns: number, ranMs: number | null) =>
  ranMs != null && ranMs < SHORT_RUN_MS ? shortRuns + 1 : 0;

export type HealInput = {
  state: "missing" | "stopped" | "running" | "developer";
  /** The process on file is really our node (not another program that got its pid). */
  ours: boolean;
  /** How long the app has seen the agent offline while connected to the server. */
  offlineMs: number;
  /** Since the last restart for being stuck (Infinity: never). */
  sinceStuckRestartMs: number;
};
/** "wait": the supervisor already starts a stopped agent (with its own wait). */
export type HealAction = "none" | "wait" | "start" | "restart";

/** What the 30 s tick does about an agent the server sees offline. */
export function healAction(h: HealInput): HealAction {
  if (h.state === "developer" || h.state === "missing") return "none";
  if (h.state === "stopped") return "wait";
  if (!h.ours) return "start";
  if (h.offlineMs >= STUCK_AFTER_MS && h.sinceStuckRestartMs >= STUCK_EVERY_MS) return "restart";
  return "none";
}
