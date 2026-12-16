#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Stands in for `cursor-agent -p … --output-format stream-json --stream-partial-output` (event shapes
// from cursor.com/docs/cli/reference/output-format): deltas carry timestamp_ms; the copy flushed
// before a tool call also has model_call_id, and the end-of-turn copy has neither.
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const prompt = (arg("-p") ?? "").replace(/\n\n\[Style for this reply:[\s\S]*\]$/, "");
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv }) + "\n");
const session_id = arg("--resume") ?? "cursor-" + Math.random().toString(36).slice(2, 8);
const out = (o) => process.stdout.write(JSON.stringify({ ...o, session_id }) + "\n");
const say = (text, extra = {}) => out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, ...extra });
out({ type: "system", subtype: "init", apiKeySource: "login", cwd: arg("--workspace"), model: "Claude 4 Sonnet", permissionMode: "default" });
if (prompt.includes("FAIL")) {
  out({ type: "result", subtype: "error", is_error: true, result: "Not logged in" });
  process.exit(1);
}
say("Vou ler ", { timestamp_ms: 1 }); say("o arquivo.", { timestamp_ms: 2 });
say("Vou ler o arquivo.", { timestamp_ms: 3, model_call_id: "m1" });
out({ type: "tool_call", subtype: "started", call_id: "t1", tool_call: { readToolCall: { args: { path: "README.md" } } } });
out({ type: "tool_call", subtype: "completed", call_id: "t1", tool_call: { readToolCall: { args: { path: "README.md" }, result: { success: { content: "# Oi" } } } } });
say("Pronto, ", { timestamp_ms: 4 }); say("aqui é o Cursor.", { timestamp_ms: 5 });
say("Vou ler o arquivo.Pronto, aqui é o Cursor.");
out({ type: "result", subtype: "success", is_error: false, result: "Vou ler o arquivo.Pronto, aqui é o Cursor." });
