// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// MCP server (stdio) with the connected apps, for engines that can't ask before a tool runs (Codex,
// OpenCode, Grok, Cursor). They only got the apps set to run freely, Grok and Cursor none at all, so a
// Bot on GPT never saw the app the user had just connected (a Windows tester, 28/10). Here every app the
// Bot may use is one server: each tool is "<server>__<tool>", and a use that should ask goes to botd's
// approval card first (/approve, the same card Claude Code's permission prompt shows). apps-proxy.ts does the work.
// Env: BOTD_BRIDGE_URL, BOTD_APPROVE_TOKEN; the apps and their tokens come from botd (/apps), never
// from a file or the command line. No dependencies: newline-delimited JSON-RPC.

import { createInterface } from "node:readline";
import { postJson } from "./long-post.ts";
import { appsProxy, type Apps } from "./apps-proxy.ts";

const base = process.env.BOTD_BRIDGE_URL ?? "";
const token = process.env.BOTD_APPROVE_TOKEN ?? "";
const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
const post = (path: string, body: unknown) => postJson(`${base}${path}`, token, body);

// Started outside a Bot's turn (Grok or Cursor in the Bots workspace on their own): no apps.
const proxy = appsProxy(
  async () => { const { ok, body } = await post("/apps", {}); return ok && base ? body as unknown as Apps : { servers: {}, free: [], names: {} }; },
  async (tool_name, input) => { const { ok, body } = await post("/approve", { tool_name, input }); return ok ? body : { decision: "rejected", message: body.message }; },
);

createInterface({ input: process.stdin }).on("line", async (line) => {
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === "tools/call" && !base) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "No Bot's turn here." } });
  const answer = await proxy.rpc(m);
  if (answer) send(answer);
});
process.stdin.on("end", () => { proxy.close(); process.exit(0); });
