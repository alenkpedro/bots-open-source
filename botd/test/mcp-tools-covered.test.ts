// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Every tool tools/list announces must be answered by tools/call (relay_find_chat and relay_read
// were listed but fell through to "Method not found: tools/call").
import { test } from "node:test";
import assert from "node:assert/strict";

// Turn every optional group on before the module reads its flags.
Object.assign(process.env, { BOTD_MAIN: "1", BOTD_FRAMEIO: "1", BOTD_RELAY: "1", BOTD_TEAM: "1" });
const { handleRpc } = await import("../src/mcp-protocol.ts");
const { GOOGLE_TOOLS } = await import("../src/google.ts");

test("every name in tools/list is covered by tools/call", async () => {
  const called: string[] = [];
  const post = async (path: string) => { called.push(path); return { ok: true, body: { result: "ok", decision: "approved" } }; };
  for (const limited of [false, true]) {
    const ctx = { post, limited, google: Object.keys(GOOGLE_TOOLS) };
    const list = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, ctx) as any;
    const names: string[] = list.result.tools.map((t: { name: string }) => t.name);
    assert.ok(names.includes("relay_find_chat") && names.includes("relay_read") && names.includes("relay_download"));
    for (const name of names) {
      const out = await handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: { tool_name: "x", input: {} } } }, ctx) as any;
      assert.equal(out.error, undefined, `${name} (limited: ${limited}): ${out.error?.message}`);
    }
  }
  assert.ok(called.includes("/relay_find_chat") && called.includes("/relay_read") && called.includes("/relay_download"));
});
