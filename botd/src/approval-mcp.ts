// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// MCP server (stdio) that Claude Code starts for each Bot turn. Claude calls its "approve" tool
// (--permission-prompt-tool mcp__botd__approve) before any tool that isn't pre-allowed; we
// forward the request to botd, which shows an approval card in the app and waits for you.
// It also gives the Bot its memory tools (remember, forget) and computer_shell (a terminal on
// the Bot's own Linux computer), which need no approval.
// Env: BOTD_BRIDGE_URL, BOTD_APPROVE_TOKEN. No dependencies: newline-delimited JSON-RPC.

import { createInterface } from "node:readline";
import { handleRpc } from "./mcp-protocol.ts";
import { postJson } from "./long-post.ts";

const google = (process.env.BOTD_GOOGLE ?? "").split(",").filter(Boolean);
const limited = process.env.BOTD_LIMITED === "1";

const base = process.env.BOTD_BRIDGE_URL!;
const token = process.env.BOTD_APPROVE_TOKEN!;
const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");

const post = (path: string, body: unknown) => postJson(`${base}${path}`, token, body);

createInterface({ input: process.stdin }).on("line", async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  // Started outside a Bot's turn (Antigravity in the Bots workspace on its own): no tools.
  if (!base) {
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "bots", version: "1" } } });
    else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });
    else if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Only inside a Bot's turn." } });
    return;
  }
  const answer = await handleRpc(m, { post, limited, google });
  if (answer) send(answer);
});
