// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.BOTD_DATA_DIR ??= mkdtempSync(join(tmpdir(), "botd-composio-"));
const { makeComposioSession, composioSession, connectApp } = await import("../src/composio.ts");
const { connectorSetup } = await import("../src/connectors.ts");
const { Store } = await import("../src/store.ts");

test("the session is made once with your key (the connection manager on), kept by a fingerprint, never the key", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ session_id: "s1", mcp: { type: "http", url: "https://backend.composio.dev/tool_router/v3/s1/mcp" } }), { status: 201 });
  }) as unknown as typeof fetch;
  assert.equal(await makeComposioSession("c1", "ck_secret", "user-1", f), "https://backend.composio.dev/tool_router/v3/s1/mcp");
  assert.equal(calls.length, 1);
  assert.equal((calls[0].init.headers as Record<string, string>)["x-api-key"], "ck_secret");
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.user_id, "user-1");
  assert.deepEqual(body.manage_connections, { enable: true, callback_url: "https://updates.example.invalid/conectado.html", enable_wait_for_connections: true });
  assert.equal(await makeComposioSession("c1", "ck_secret", "user-1", f), "https://backend.composio.dev/tool_router/v3/s1/mcp");
  assert.equal(calls.length, 1, "made once");
  assert.doesNotMatch(readFileSync(join(process.env.BOTD_DATA_DIR!, "composio-sessions.json"), "utf8"), /ck_secret/);
  assert.equal(composioSession("c1", "another_key"), null, "another key: a new session");
});

test("connected with just the key, the Bots get its MCP server and how to use it; connect_app shows the card", () => {
  const store = new Store(null);
  const c = store.insert("connectors", { kind: "mcp", provider: "composio", display_name: "Composio", url: null, status: "connected", approval: "ask", catalog_id: "composio",
    config: { transport: "http", composio: true, secret: { as: "header", name: "x-api-key", prefix: "" } } } as never) as any;
  // c1's session is the one above; this connector has none yet: it says it's getting ready.
  const before = connectorSetup(store, { [c.id]: "ck_secret" });
  assert.equal(Object.keys(before.servers).length, 0);
  assert.match(before.note, /Composio \(preparing its session/);
  const bot = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never) as any;
  assert.match(connectApp(store, run, bot, "GitHub", "https://connect.composio.dev/link/abc"), /Showed the card to connect GitHub/);
  const card = store.all("messages").at(-1)!;
  assert.equal(card.kind, "connector_card");
  assert.equal(card.payload.link, "https://connect.composio.dev/link/abc");
  assert.match(connectApp(store, run, bot, "GitHub", "https://connect.composio.dev/link/abc"), /already in the chat/);
  assert.match(connectApp(store, run, bot, "GitHub", "javascript:alert(1)"), /Only https/);
});
