// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What each run spent: tokens and an estimated cost, on the run's row (runs.input_tokens,
// output_tokens, cost_microusd). The apps sum them per Bot (Uso, in the profile and in Ajustes).
import type { DataLayer } from "./store.ts";

/** USD per million tokens (input, output), list prices; the first match wins. Unknown: no cost. */
const PRICES: [RegExp, number, number][] = [
  [/opus/i, 15, 75],
  [/haiku/i, 1, 5],
  [/sonnet|claude|fable/i, 3, 15],
  [/gpt-5.*mini|o4-mini/i, 0.25, 2],
  [/gpt-5.*nano/i, 0.05, 0.4],
  [/gpt|codex|o3/i, 1.25, 10],
  [/gemini.*flash|antigravity/i, 0.3, 2.5],
  [/gemini/i, 1.25, 10],
  [/grok/i, 3, 15],
];

/** An estimate when the engine doesn't say what it cost. Cached input counts at a tenth. */
export function estimateCostUsd(model: string, input: number, output: number, cachedInput = 0): number {
  const p = PRICES.find(([re]) => re.test(model));
  if (!p) return 0;
  return ((Math.max(0, input - cachedInput) + cachedInput * 0.1) * p[1] + output * p[2]) / 1e6;
}

export type Usage = { input: number; output: number; costUsd: number };

/** Adds this usage to the run (an engine can report it more than once in a turn). */
export function addUsage(store: DataLayer, runId: string, u: Usage) {
  const run = store.get("runs", runId) as unknown as { input_tokens?: number; output_tokens?: number; cost_microusd?: number } | undefined;
  if (!run || (!u.input && !u.output && !u.costUsd)) return;
  store.update("runs", runId, {
    input_tokens: Math.min(2_000_000_000, (run.input_tokens ?? 0) + Math.round(u.input)),
    output_tokens: Math.min(2_000_000_000, (run.output_tokens ?? 0) + Math.round(u.output)),
    cost_microusd: (run.cost_microusd ?? 0) + Math.round(u.costUsd * 1e6),
  } as never);
}
