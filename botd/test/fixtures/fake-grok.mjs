#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Stands in for `grok -p … --output-format streaming-json` (shapes recorded from the real CLI).
// Headless Grok cancels tools that need approval, like terminal commands.
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const prompt = (arg("-p") ?? "").replace(/\n\n\[Style for this reply:[\s\S]*\]$/, ""), resume = arg("--resume");
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv }) + "\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const sessionId = resume ?? "grok-" + Math.random().toString(36).slice(2, 8);
out({ type: "available_commands", tools: ["run_terminal_command"], commands: [] });
if (prompt.includes("RUN:")) {
  out({ type: "tool_call", toolCallId: "c1", toolName: "run_terminal_command", status: "pending", rawInput: { command: "ls" } });
  out({ type: "tool_call_update", toolCallId: "c1", status: "failed", content: [{ type: "content", content: { type: "text", text: "User cancelled the execution for tool `run_terminal_command`" } }] });
  out({ type: "end", stopReason: "cancelled", sessionId });
} else {
  out({ type: "text", data: "Oi, " }); out({ type: "text", data: "aqui é o Grok." });
  out({ type: "end", stopReason: "end_turn", sessionId });
}
