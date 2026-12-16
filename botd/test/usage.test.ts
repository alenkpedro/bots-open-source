// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What each run spent lands on its row (the apps' Uso sums it per Bot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { addUsage, estimateCostUsd } from "../src/usage.ts";

test("usage adds up on the run, with an estimate when the engine gives no cost", () => {
  const store = new Store(null);
  const run = store.insert("runs", { bot_id: "b", conversation_id: "c", trigger_message_id: null, model: "auto", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  addUsage(store, run.id, { input: 1000, output: 200, costUsd: 0.01 });
  addUsage(store, run.id, { input: 500, output: 100, costUsd: estimateCostUsd("gpt-5", 500, 100) });
  const r = store.get("runs", run.id)!;
  assert.equal(r.input_tokens, 1500);
  assert.equal(r.output_tokens, 300);
  assert.equal(r.cost_microusd, 10_000 + Math.round((500 * 1.25 + 100 * 10)));
  assert.equal(estimateCostUsd("claude-opus-4", 1e6, 0), 15);
  assert.equal(estimateCostUsd("sonnet", 1e6, 0, 1e6), 0.3, "cache reads at a tenth");
  assert.equal(estimateCostUsd("llama3", 1e6, 1e6), 0, "unknown: no guess");
});
