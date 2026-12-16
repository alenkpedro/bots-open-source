// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { fetchUploads } from "../src/uploads.ts";

function setup(attachments: unknown[]) {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const msg = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "", payload: { attachments }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: msg.id, status: "queued" } as never);
  return { store, run };
}

test("attachments sent from the iPhone are downloaded into the workspace", async () => {
  const ws = mkdtempSync(join(tmpdir(), "ws-"));
  const { store, run } = setup([{ name: "foto.jpg", path: "anexos/ab12-foto.jpg", storage_path: "u1/ab12-foto.jpg" }]);
  const asked: string[] = [];
  (store as any).download = async (p: string) => { asked.push(p); return new TextEncoder().encode("jpeg!"); };
  assert.deepEqual(await fetchUploads(store, run as never, ws), []);
  assert.deepEqual(asked, ["u1/ab12-foto.jpg"]);
  assert.equal(readFileSync(join(ws, "anexos/ab12-foto.jpg"), "utf8"), "jpeg!");
  await fetchUploads(store, run as never, ws);
  assert.equal(asked.length, 1, "doesn't download twice");
});

test("paths outside the workspace and failed downloads are refused", async () => {
  const ws = mkdtempSync(join(tmpdir(), "ws-"));
  const { store, run } = setup([
    { name: "evil", path: "../../evil.sh", storage_path: "u1/evil" },
    { name: "perdido.pdf", path: "anexos/perdido.pdf", storage_path: "u1/perdido.pdf" },
  ]);
  (store as any).download = async (p: string) => (p.includes("perdido") ? null : new Uint8Array([1]));
  assert.deepEqual(await fetchUploads(store, run as never, ws), ["perdido.pdf"]);
  assert.equal(existsSync(join(ws, "../../evil.sh")), false);
});

test("a big file in pieces is put together on the Mac, then leaves the cloud (free plan: 1 GB in all)", async () => {
  const ws = mkdtempSync(join(tmpdir(), "ws-"));
  const path = "u1/9f.mov.parts-3";
  const { store, run } = setup([{ name: "Vídeo.mov", path: "anexos/9f.mov", storage_path: path }]);
  const file = store.insert("files", { bot_id: null, conversation_id: (run as any).conversation_id, message_id: null, origin: "user_upload", name: "Vídeo.mov", mime: "video/quicktime", size_bytes: 3, local_path: join(ws, "anexos/9f.mov"), storage_path: path } as never) as any;
  const removed: string[] = [];
  (store as any).download = async () => new TextEncoder().encode("abc");
  (store as any).removeUpload = async (p: string) => { removed.push(p); };
  assert.deepEqual(await fetchUploads(store, run as never, ws), []);
  assert.equal(readFileSync(join(ws, "anexos/9f.mov"), "utf8"), "abc");
  assert.deepEqual(removed, [path]);
  assert.equal((store.get("files", file.id) as any).storage_path, null, "its card opens only on the Mac now");
});
