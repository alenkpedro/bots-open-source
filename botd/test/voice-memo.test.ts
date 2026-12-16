// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot, type Run } from "../src/store.ts";
import { sendVoiceMemo } from "../src/voice-memo.ts";

test("a voice memo: the audio in audios/, a voice message with the words, a file for the iPhone", async () => {
  const ws = mkdtempSync(join(tmpdir(), "memo-"));
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = { id: "r", conversation_id: conv.id, bot_id: bot.id } as Run;
  const said: string[] = [];
  const out = await sendVoiceMemo(store, run, bot, ws, "**Oi!** Tudo certo por aqui.", async (t) => { said.push(t); return new Uint8Array([1, 2, 3]); });
  assert.match(out, /Sent the voice memo/);
  assert.deepEqual(said, ["Oi! Tudo certo por aqui."], "markdown out before speaking");
  const m = store.all("messages")[0];
  assert.equal(m.kind, "voice");
  assert.equal(m.body, "Oi! Tudo certo por aqui.");
  const f = store.get("files", String(m.payload.file_id))!;
  assert.equal(f.mime, "audio/mpeg");
  assert.deepEqual([...readFileSync(f.local_path)], [1, 2, 3]);
  const off = await sendVoiceMemo(store, run, bot, ws, "oi", async () => { throw new Error("down"); });
  assert.match(off, /isn't available/);
});
