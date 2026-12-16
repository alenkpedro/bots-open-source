// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Message } from "../src/store.ts";
import { sendApprovedDraft, callConnectorTool, watchApprovedDrafts } from "../src/send.ts";

test("a draft with no way to send is marked failed, never sent", async () => {
  const store = new Store(null, {});
  const m = store.insert("messages", { conversation_id: "c", author_kind: "bot", author_bot_id: null, kind: "draft", body: "Oi", payload: { channel: "message", draft_status: "send_requested" }, status: "done", client_id: null } as never) as Message;
  await sendApprovedDraft(store, m);
  assert.equal(store.get("messages", m.id)!.payload.draft_status, "failed");
});

test("nothing is sent until the card says send_requested", () => {
  const store = new Store(null, {});
  let calls = 0;
  watchApprovedDrafts(store);
  store.subscribe((c) => { if (c.table === "messages" && (c.row as any).payload?.draft_status === "failed") calls++; });
  const m = store.insert("messages", { conversation_id: "c", author_kind: "bot", author_bot_id: null, kind: "draft", body: "Oi", payload: { channel: "message", draft_status: "pending" }, status: "done", client_id: null } as never) as Message;
  assert.equal(calls, 0);
  store.update("messages", m.id, { payload: { ...m.payload, draft_status: "send_requested" } } as never);
});

test("a connected app's tool gets called with the text", async () => {
  const seen: any[] = [];
  const f = (async (_u: string, init: any) => {
    const b = JSON.parse(init.body); seen.push(b);
    if (b.method === "tools/call") return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: { content: [{ type: "text", text: "ok" }] } }), { headers: { "content-type": "application/json" } });
    if (b.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: {} }), { headers: { "content-type": "application/json", "mcp-session-id": "s1" } });
    return new Response("", { status: 202 });
  }) as typeof fetch;
  assert.equal(await callConnectorTool("https://app.example/mcp", {}, "send_message", { channel: "#geral", text: "Oi" }, f), "ok");
  assert.deepEqual(seen.at(-1).params, { name: "send_message", arguments: { channel: "#geral", text: "Oi" } });
});

import { handleRpc } from "../src/mcp-protocol.ts";

test("every brain without Claude Code's prompt gets run_on_mac, through the Bots' approval", async () => {
  const out = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" } as any, { post: async () => ({ ok: true, body: {} }), limited: true, google: [] }) as any;
  assert.ok(out.result.tools.some((t: any) => t.name === "run_on_mac"));
  const claude = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" } as any, { post: async () => ({ ok: true, body: {} }), limited: false, google: [] }) as any;
  assert.ok(!claude.result.tools.some((t: any) => t.name === "run_on_mac"));   // Claude Code has its own prompt, with the same card
});

import { draftFiles } from "../src/drafts.ts";
import { matchRelayChat } from "../src/relay.ts";
import { rfc822 } from "../src/google.ts";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { after } from "node:test";
import { join } from "node:path";
import { homedir } from "node:os";

const dir = mkdtempSync(join(homedir(), ".bots-test-"));
writeFileSync(join(dir, "GUIA.md"), "# Guia");
after(() => rmSync(dir, { recursive: true, force: true }));

test("a card's files: found in the Bot's folder (also as /workspace/…), missing ones left out", () => {
  const files = draftFiles(["GUIA.md", "/workspace/GUIA.md", "nao-existe.pdf", 3], dir);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, "GUIA.md");
  assert.equal(files[0].mime, "text/markdown");
});

test("the card's 'Para' finds the one chat (name, then network)", () => {
  const chats = [
    { id: "!a", name: "Pessoa1 Exemplo", network: "WhatsApp", last: 2 },
    { id: "!b", name: "Pessoa1 Exemplo - Editor de Vídeo", network: "Instagram", last: 1 },
  ];
  assert.equal(matchRelayChat(chats, "Pessoa1 Exemplo (WhatsApp)")?.id, "!a");
  assert.equal(matchRelayChat(chats, "Pessoa1 Exemplo")?.id, "!a");
  assert.equal(matchRelayChat(chats, "Pessoa2 (WhatsApp)"), null);
});

test("an e-mail with attachments is multipart, the file in base64", () => {
  const raw = rfc822("r@x.com", "Guia", "Segue o guia.", undefined, [{ name: "GUIA.md", mime: "text/markdown", data: Buffer.from("# Guia") }]);
  assert.match(raw, /multipart\/mixed/);
  assert.match(raw, /Content-Disposition: attachment/);
  assert.ok(raw.includes(Buffer.from("# Guia").toString("base64")));
});

test("a big video goes with a WhatsApp card (up to 2 GB), not with an e-mail (25 MB); the Bot hears why", async () => {
  const { draftFiles, maxDraftBytes } = await import("../src/drafts.ts");
  const { mkdtempSync, truncateSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { homedir } = await import("node:os");
  const dir = mkdtempSync(join(homedir(), ".botd-test-big-"));
  const video = join(dir, "render-1080p.mp4");
  writeFileSync(video, ""); truncateSync(video, 388 * 1024 * 1024);   // 388 MB, sparse: instant
  try {
    const tooBig: string[] = [];
    assert.equal(draftFiles([video], dir, maxDraftBytes("message"), tooBig).length, 1, "WhatsApp takes it");
    assert.equal(draftFiles([video], dir, maxDraftBytes("email"), tooBig).length, 0, "e-mail doesn't");
    assert.deepEqual(tooBig, ["render-1080p.mp4 (388 MB)"]);
  } finally { (await import("node:fs")).rmSync(dir, { recursive: true, force: true }); }
});
