// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What a run tried: every tool call it made, from any engine, as "tool(arg)". The turn's end (turn-end.ts) and the
// stuck check (stuck.ts) read it. Only in memory: it matters while the run and the turns right after it live.

/** `result` and `failed` come when the engine reports them (the API engine does; the CLIs only say which tool ran). */
export interface TrailCall { tool: string; input: unknown; at: number; id?: string; result?: string; failed?: boolean }

const trails = new Map<string, TrailCall[]>();
/** Old runs go so this never grows without end (a run's trail is read within minutes). */
const MAX_RUNS = 200;

type Listener = (runId: string, trail: TrailCall[]) => void;
const listeners = new Set<Listener>();
/** Called after every call and every result (stuck.ts watches with it). Returns the unsubscribe. */
export function onTrail(fn: Listener): () => void { listeners.add(fn); return () => listeners.delete(fn); }
const tell = (runId: string) => { const t = trails.get(runId); if (t) for (const fn of listeners) fn(runId, t); };

export function noteCall(runId: string, tool: string, input: unknown, at = Date.now(), id?: string) {
  const list = trails.get(runId) ?? [];
  list.push({ tool, input, at, id });
  trails.delete(runId);
  trails.set(runId, list);
  while (trails.size > MAX_RUNS) trails.delete(trails.keys().next().value!);
  if (id === undefined) tell(runId);
}

/** A call's result, matched by its id (the API engine's toolCallId). */
export function noteResult(runId: string, id: string, result: unknown, failed: boolean) {
  const call = trails.get(runId)?.findLast((c) => c.id === id);
  if (!call) return;
  call.result = typeof result === "string" ? result : JSON.stringify(result ?? "");
  call.failed = failed;
  tell(runId);
}

export function trailOf(runId: string): TrailCall[] { return trails.get(runId) ?? []; }

/** "browser_open(https://youtube.com/…)": the tool and its most telling argument, short. */
export function callLine(c: TrailCall): string {
  const i = c.input && typeof c.input === "object" ? c.input as Record<string, unknown> : {};
  const arg = ["url", "query", "command", "path", "file_path", "pattern", "text", "q"].map((k) => i[k]).find((v) => typeof v === "string" && v.trim())
    ?? (typeof c.input === "string" ? c.input : "");
  const a = String(arg).replace(/\s+/g, " ").trim();
  return `${c.tool}(${a.length > 80 ? a.slice(0, 80) + "…" : a})`;
}
