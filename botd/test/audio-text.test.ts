// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Audio you send gets its words written down, once, and kept on the message.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot, type Run, type Message } from "../src/store.ts";
import { transcribeAttachments } from "../src/audio-text.ts";

test("an audio attachment is written down once and kept by file id", { skip: process.platform !== "darwin" }, async () => {
  const ws = mkdtempSync(join(tmpdir(), "aud-"));
  // A short silent .wav (afconvert can read it).
  const header = Buffer.alloc(44); const samples = Buffer.alloc(16000 * 2);
  header.write("RIFF", 0); header.writeUInt32LE(36 + samples.length, 4); header.write("WAVE", 8); header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(samples.length, 40);
  writeFileSync(join(ws, "nota.wav"), Buffer.concat([header, samples]));
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const m = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "",
    payload: { attachments: [{ file_id: "f1", name: "nota.wav", path: "nota.wav", mime: "audio/wav" }] }, status: "done", client_id: null } as never) as Message;
  const run = { id: "r", conversation_id: conv.id, bot_id: bot.id, trigger_message_id: m.id } as Run;
  let calls = 0;
  const hear = async () => { calls++; return "oi tudo bem"; };
  const out = await transcribeAttachments(store, run, ws, hear, async () => true);
  assert.deepEqual(out, { f1: "oi tudo bem" });
  assert.equal((store.get("messages", m.id)!.payload.transcripts as any).f1, "oi tudo bem");
  await transcribeAttachments(store, run, ws, hear, async () => true);
  assert.equal(calls, 1, "not again");
});

test("only voice: audio attachments and nothing else joins the running work (Alex, 01/11)", async () => {
  const { onlyAudio } = await import("../src/audio-text.ts");
  const msg = (attachments: unknown[], extra: Record<string, unknown> = {}) => ({ author_kind: "user", payload: { attachments, ...extra } }) as never;
  assert.equal(onlyAudio(msg([{ file_id: "f", name: "voz.m4a", path: "voz.m4a" }])), true);
  assert.equal(onlyAudio(msg([{ file_id: "f", name: "x", path: "x", mime: "audio/ogg" }])), true);
  assert.equal(onlyAudio(msg([{ file_id: "f", name: "voz.m4a", path: "a" }, { file_id: "g", name: "foto.jpg", path: "b" }])), false, "a picture needs the full turn");
  assert.equal(onlyAudio(msg([])), false);
  assert.equal(onlyAudio(msg([{ file_id: "f", name: "voz.m4a", path: "a" }], { answers_question_id: "q" })), false, "an answer to a card goes its own way");
});

test("the line back right away: one plain sentence, or nothing", async () => {
  const { ackLine, ackPrompt } = await import("../src/agent.ts");
  assert.equal(ackLine(" “Anotado, troco o link para /clube2.” "), "Anotado, troco o link para /clube2.");
  assert.equal(ackLine(""), null);
  assert.equal(ackLine("a".repeat(200)), null, "too long is not a line");
  assert.equal(ackLine("Error: rate limited"), null);
  assert.match(ackPrompt("Lino", "cria a página clube2", "é clube2, não club2"), /Lino[\s\S]*clube2/);
});
