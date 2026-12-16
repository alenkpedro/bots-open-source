// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The browser on a Bot's own screen of the Bots' computer, for Antigravity (registered in the Bots
// workspace's .agents/mcp_config.json as "bots_browser"). Antigravity starts it with the Bot's turn's
// environment: BOTD_CDP says which screen. Without it (Antigravity used outside a Bot's turn), it's an
// MCP server with no tools.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BROWSER_FLAGS } from "./browser-hold.ts";
import { ownProgram } from "./platform.ts";

const cdp = process.env.BOTD_CDP;
if (cdp) {
  const cli = fileURLToPath(new URL("../node_modules/@playwright/mcp/cli.js", import.meta.url));
  // Through browser-hold.ts, so it waits while you're in control of the screen (BOTD_TAKEOVER, its mark).
  const hold = ownProgram("browser-hold");
  const child = spawn(process.execPath, [hold, process.env.BOTD_TAKEOVER ?? "", cli, ...BROWSER_FLAGS, "--cdp-endpoint", cdp], { stdio: "inherit" });
  child.on("exit", (code) => process.exit(code ?? 0));
} else {
  const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
  createInterface({ input: process.stdin }).on("line", (line) => {
    let m: any; try { m = JSON.parse(line); } catch { return; }
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "bots_browser", version: "1" } } });
    else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });
    else if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Only inside a Bot's turn." } });
  });
}
