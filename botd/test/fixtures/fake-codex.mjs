#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Stands in for `codex exec --json … [resume <id>] <prompt>` (event shapes recorded from codex-cli 0.160).
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const argv = process.argv.slice(2);
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv, env: { CODEX_HOME: process.env.CODEX_HOME } }) + "\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const r = argv.indexOf("resume");
const thread = r >= 0 ? argv[r + 1] : "thr-" + Math.random().toString(36).slice(2, 8);
const prompt = (argv.at(-1) === "-" ? readFileSync(0, "utf8") : argv.at(-1)).replace(/^<bots_instructions>[\s\S]*?<\/bots_instructions>\n\n/, "").replace(/\n\n\[Style for this reply:[\s\S]*\]$/, "");
const cwd = argv[argv.indexOf("-C") + 1];
out({ type: "thread.started", thread_id: thread });
out({ type: "turn.started" });
if (prompt === "FAIL") {
  out({ type: "turn.failed", error: { message: "unexpected status 401 Unauthorized" } });
} else {
  if (prompt === "NARRATE") {
    // Codex writes each thought as a whole message, then the step (Theo, 26/10).
    out({ type: "item.completed", item: { id: "n1", type: "agent_message", text: "Vou mandar as DMs agora." } });
    out({ type: "item.completed", item: { id: "n2", type: "agent_message", text: "A mensagem já está escrita, vou conferir." } });
    out({ type: "item.started", item: { id: "n3", type: "command_execution", command: "true", status: "in_progress" } });
    out({ type: "item.completed", item: { id: "n4", type: "agent_message", text: "Texto certo, vou enviar." } });
    out({ type: "item.started", item: { id: "n5", type: "command_execution", command: "true", status: "in_progress" } });
    out({ type: "item.completed", item: { id: "n6", type: "agent_message", text: "Mandei as duas DMs." } });
    out({ type: "item.completed", item: { id: "n7", type: "agent_message", text: "Chegaram certinhas." } });
    out({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
    process.exit(0);
  }
  if (prompt.startsWith("FILE:")) {
    out({ type: "item.started", item: { id: "i1", type: "command_execution", command: "printf oi > feito.csv", status: "in_progress" } });
    writeFileSync(join(cwd, "feito.csv"), "oi");
    out({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "printf oi > feito.csv", exit_code: 0, status: "completed" } });
  }
  out({ type: "item.completed", item: { id: "i2", type: "agent_message", text: `Eco: ${prompt}` } });
  out({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
}
