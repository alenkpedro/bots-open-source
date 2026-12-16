// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The model that reads your review rules in plain words: Claude Code's small model, one turn,
// no tools. Missing CLI means no judge (commands just ask, as before).

import { killTree, spawnProgram } from "./platform.ts";
import { tmpdir } from "node:os";
import { cliPath, cleanEnv } from "./engines.ts";
import type { Judge } from "./reviewer.ts";
import type { DataLayer } from "./store.ts";
import { addUsage, estimateCostUsd, type Usage } from "./usage.ts";

/**
 * `bill`: the run this read is for. The quick reads (who answers in a team, the auto-review, the card's
 * sentence, a routine's check, reactions) count in that run's usage, like the Bot's own turn: they didn't
 * count anywhere (Pessoa1, 22/10).
 */
export function claudeJudge(bill?: { store: DataLayer; runId: string }): Judge | null {
  const bin = cliPath("claude");
  if (!bin) return null;
  return (prompt, signal) => new Promise((resolve, reject) => {
    const child = spawnProgram(bin, ["-p", prompt, "--model", "haiku", "--output-format", "json", "--max-turns", "1"],
      { cwd: tmpdir(), env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout!.on("data", (d) => { out += d; });
    signal?.addEventListener("abort", () => { killTree(child); reject(new Error("timeout")); }, { once: true });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`judge exited ${code}`));
      const r = judgeResult(out);
      if (bill && r.usage) addUsage(bill.store, bill.runId, r.usage);
      resolve(r.text);
    });
  });
}

/** Claude Code's JSON result: the answer and what it cost. Plain text (an older CLI) is the answer as is. */
export function judgeResult(out: string): { text: string; usage?: Usage } {
  try {
    const o = JSON.parse(out.trim()) as { result?: unknown; total_cost_usd?: unknown; usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
    if (typeof o.result !== "string") return { text: out };
    const u = o.usage ?? {};
    const input = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output = u.output_tokens ?? 0;
    const costUsd = typeof o.total_cost_usd === "number" ? o.total_cost_usd : estimateCostUsd("haiku", input, output, u.cache_read_input_tokens ?? 0);
    return { text: o.result, usage: { input, output, costUsd } };
  } catch { return { text: out }; }
}
