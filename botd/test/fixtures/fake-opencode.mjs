#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Stands in for `opencode run --format json … [--session id] <prompt>` (shapes recorded from opencode 1.18).
import { appendFileSync, readFileSync } from "node:fs";
const argv = process.argv.slice(2);
// botd asks the version to pick its flags (OpenCode 2 has --standalone, not --pure / --dir).
if (argv[0] === "--version") { console.log(process.env.FAKE_OPENCODE_VERSION ?? "1.18.0"); process.exit(0); }
const config = process.env.OPENCODE_CONFIG ? JSON.parse(readFileSync(process.env.OPENCODE_CONFIG, "utf8")) : null;
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv, config }) + "\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const s = argv.indexOf("--session");
const sessionID = s >= 0 ? argv[s + 1] : "ses_" + Math.random().toString(36).slice(2, 8);
const prompt = argv.at(-1).replace(/^<bots_instructions>[\s\S]*?<\/bots_instructions>\n\n/, "").replace(/\n\n\[Style for this reply:[\s\S]*\]$/, "");
out({ type: "step_start", sessionID, part: { type: "step-start" } });
if (prompt.startsWith("RUN:")) {
  out({ type: "tool_use", sessionID, part: { type: "tool", tool: "bash", state: { status: "error", input: { command: "ls" }, error: "The user has specified a rule which prevents you from using this specific tool call (permission denied)" } } });
}
out({ type: "text", sessionID, part: { type: "text", text: `Eco: ${prompt}` } });
out({ type: "text", sessionID, part: { type: "text", synthetic: true, text: "Continue if you have next steps." } });
out({ type: "step_finish", sessionID, part: { type: "step-finish", reason: "stop" } });
