// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Where a run's time goes (Alex, 18/10: computer tasks 2–3x faster, measuring first). Per run:
// waking the Bots' computer, opening its screen and browser, each tool call (browser_*,
// computer_shell, share_screenshot…), the screenshot's own steps, the engine's first output and
// the model (the turn minus the time spent in tools). When the run ends, one line in botd's log and
// one JSON line in debug/timings.jsonl, in botd's data (the last 500); recentTimings() for scripts.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { dirname } from "node:path";

type Span = { what: string; ms: number; start?: number; tool?: boolean };
type Open = { botId: string; started: number; spans: Span[]; inflight: Map<string, { what: string; at: number }> };

export type StepTotals = { n: number; ms: number; max: number };
export type TimingSummary = {
  run_id: string; bot_id: string; engine: string | null; status: string | null; at: string;
  /** Launch to finish. */
  total_ms: number;
  /** The model and everything that isn't a tool call: the engine's turn (or the whole run) minus tools_ms. */
  model_ms: number;
  /** Time inside tool calls (overlapping calls count once). */
  tools_ms: number;
  /** Per step: tool calls by name, and the setup steps (vm.ensure, browser.launch, screen.wait…). */
  steps: Record<string, StepTotals>;
};

const open = new Map<string, Open>();
const recent: TimingSummary[] = [];
const KEEP_LINES = 500;
let sink: { file: string | null; log: boolean } = { file: null, log: false };

/** main.ts: where summaries go (tests keep them in memory only). */
export function configureTimings(o: { file?: string | null; log?: boolean }) { sink = { file: o.file ?? null, log: !!o.log }; }

export function beginTimings(runId: string, botId: string, now = Date.now()) {
  open.set(runId, { botId, started: now, spans: [], inflight: new Map() });
}

/** One step of a run that took `ms` (ignored when the run isn't being timed). */
export function addSpan(runId: string | null | undefined, what: string, ms: number, opts: { tool?: boolean; start?: number } = {}) {
  const o = runId ? open.get(runId) : undefined;
  if (!o || !Number.isFinite(ms) || ms < 0) return;
  o.spans.push({ what, ms, ...opts });
}

/** Runs fn and adds how long it took. */
export async function timed<T>(runId: string | null | undefined, what: string, fn: () => Promise<T>, tool = false): Promise<T> {
  const start = Date.now();
  try { return await fn(); } finally { addSpan(runId, what, Date.now() - start, { tool, start }); }
}

/** A tool call seen in an engine's output (started → ended by its id). */
export function toolStarted(runId: string, id: string, tool: string, now = Date.now()) {
  open.get(runId)?.inflight.set(id, { what: toolName(tool), at: now });
}
/** A command still running in this run (a shell, a script on the Mac or the Bots' computer), or null. */
export function runningCommand(runId: string): string | null {
  for (const t of open.get(runId)?.inflight.values() ?? []) if (/^(Bash|run_shell|run_on_mac|computer_shell|shell)$/i.test(t.what)) return t.what;
  return null;
}
export function toolEnded(runId: string, id: string, now = Date.now()) {
  const o = open.get(runId);
  const t = o?.inflight.get(id);
  if (!o || !t) return;
  o.inflight.delete(id);
  o.spans.push({ what: t.what, ms: now - t.at, start: t.at, tool: true });
}

/** "mcp__browser__browser_navigate" → "browser_navigate", "mcp__botd__computer_shell" → "computer_shell". */
export function toolName(tool: string): string {
  return tool.replace(/^mcp__(browser|bots_browser|botd|bots)__/, "").replace(/^mcp__/, "");
}

/** The run ended: its summary (null if it wasn't timed), logged and kept. */
export function endTimings(runId: string, info: { engine?: string | null; status?: string | null } = {}, now = Date.now()): TimingSummary | null {
  const o = open.get(runId);
  if (!o) return null;
  open.delete(runId);
  for (const [, t] of o.inflight) o.spans.push({ what: t.what, ms: now - t.at, start: t.at, tool: true }); // cut short by the end
  const summary = summarize(runId, o, info, now);
  recent.push(summary);
  if (recent.length > 50) recent.shift();
  // Only runs that did something worth timing (a tool, the computer): a plain answer says nothing new.
  if (o.spans.some((s) => s.what !== "engine.turn" && s.what !== "engine.first_output")) {
    if (sink.log) console.log(summaryLine(summary));
    if (sink.file) keep(sink.file, summary);
  }
  return summary;
}

function summarize(runId: string, o: Open, info: { engine?: string | null; status?: string | null }, now: number): TimingSummary {
  const steps: Record<string, StepTotals> = {};
  for (const s of o.spans) {
    const t = (steps[s.what] ??= { n: 0, ms: 0, max: 0 });
    t.n++; t.ms += s.ms; t.max = Math.max(t.max, s.ms);
  }
  // Tool time once, even when calls overlap (the engines can run several at a time).
  const intervals = o.spans.filter((s) => s.tool).map((s) => [s.start ?? 0, (s.start ?? 0) + s.ms] as const).sort((a, b) => a[0] - b[0]);
  let tools = 0, end = -Infinity;
  for (const [a, b] of intervals) { if (b <= end) continue; tools += b - Math.max(a, end); end = b; }
  const total = now - o.started;
  const turn = steps["engine.turn"]?.ms ?? total;
  return {
    run_id: runId, bot_id: o.botId, engine: info.engine ?? null, status: info.status ?? null, at: new Date(o.started).toISOString(),
    total_ms: total, tools_ms: Math.round(tools), model_ms: Math.max(0, Math.round(turn - tools)), steps,
  };
}

const sec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
/** "timings 1a2b3c4d cli:claude 48.2s: model 31.0s, tools 17.2s [browser_navigate 3×4.1s …] setup [vm.ensure 0.2s …]" */
export function summaryLine(s: TimingSummary): string {
  const entries = Object.entries(s.steps).sort((a, b) => b[1].ms - a[1].ms);
  const setup = entries.filter(([k]) => k.includes(".") && k !== "engine.turn").map(([k, v]) => `${k} ${v.n > 1 ? `${v.n}×` : ""}${sec(v.ms)}`);
  const tools = entries.filter(([k]) => !k.includes(".")).map(([k, v]) => `${k} ${v.n}×${sec(v.ms)}`);
  return `timings ${s.run_id.slice(0, 8)} ${s.engine ?? ""} ${sec(s.total_ms)}: model ${sec(s.model_ms)}, tools ${sec(s.tools_ms)}` +
    (tools.length ? ` [${tools.join(", ")}]` : "") + (setup.length ? ` setup [${setup.join(", ")}]` : "") + (s.status && s.status !== "done" ? ` (${s.status})` : "");
}

function keep(file: string, s: TimingSummary) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify(s) + "\n", { mode: 0o600 });
    // Now and then, only the last KEEP_LINES stay.
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 400 * KEEP_LINES) {
      const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
      if (lines.length > KEEP_LINES) writeFileSync(file, lines.slice(-KEEP_LINES).join("\n") + "\n", { mode: 0o600 });
    }
  } catch { /* debug only */ }
}

/** The last summaries of this process (newest last). */
export function recentTimings(): TimingSummary[] { return [...recent]; }
/** The summaries kept in a debug file (newest last). */
export function readTimings(file: string): TimingSummary[] {
  try { return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as TimingSummary); } catch { return []; }
}
