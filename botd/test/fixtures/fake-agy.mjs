#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Stands in for `agy -p … --output-format stream-json [--conversation id]` (shapes recorded from agy 1.3).
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv }) + "\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const c = argv.indexOf("--conversation");
const id = c >= 0 ? argv[c + 1] : "conv-" + Math.random().toString(36).slice(2, 8);
const prompt = argv[argv.indexOf("-p") + 1].split("\n\n---\n\n").at(-1).replace(/\n\n\[Style for this reply:[\s\S]*\]$/, "");
out({ event: "init", conversation_id: id, init: { cwd: process.cwd(), tools: [] } });
out({ event: "step_update", step_update: { conversation_id: id, step_index: 0, state: "DONE", step_type: "user_input" } });
if (prompt.startsWith("RUN:")) {
  out({ event: "step_update", step_update: { conversation_id: id, step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "ls" } } } });
  out({ event: "step_update", step_update: { conversation_id: id, step_index: 1, state: "DONE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "ls" }, output: "" } } });
}
out({ event: "step_update", step_update: { conversation_id: id, step_index: 2, state: "ACTIVE", step_type: "agent_response", text_delta: "Eco: " } });
out({ event: "step_update", step_update: { conversation_id: id, step_index: 2, state: "DONE", step_type: "agent_response", text_delta: prompt } });
out({ event: "result", result: { conversation_id: id, status: "SUCCESS", response: `Eco: ${prompt}` } });
