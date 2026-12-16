// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The preview card (show_preview): the pieces numbered, the caption, then buttons to approve (Alex 01/11, Grok Bot's carousel).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot, type Run } from "../src/store.ts";
import { showPreview } from "../src/tools.ts";

function setup() {
  const ws = mkdtempSync(join(tmpdir(), "prev-"));
  for (const n of ["1.png", "2.png", "3.png"]) writeFileSync(join(ws, n), "png");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lino", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as { id: string };
  const run = { id: "r", conversation_id: conv.id, bot_id: bot.id, trigger_message_id: null } as unknown as Run;
  return { ws, store, bot, run };
}

test("a preview is a question with the pieces in order and the caption", () => {
  const { ws, store, bot, run } = setup();
  const said = showPreview(store, run, bot, ws, { files: ["1.png", "2.png", "3.png", "../fora.png"], caption: "Legenda do post" });
  assert.match(said, /Preview shown \(3 files\)/);
  const msg = store.all("messages").find((m) => m.kind === "question")!;
  assert.equal(msg.body, "Posso publicar assim?");
  assert.deepEqual(msg.payload.options, ["Pode publicar", "Quero ajustar"]);
  const preview = msg.payload.preview as { title: string; file_ids: string[]; caption: string };
  assert.equal(preview.title, "Prévia das 3 peças");
  assert.equal(preview.caption, "Legenda do post");
  assert.deepEqual(preview.file_ids.map((id) => store.get("files", id)!.name), ["1.png", "2.png", "3.png"], "in order, the one outside left out");
  assert.ok(store.all("questions").some((q) => q.message_id === msg.id && q.status === "open"), "answered like any question");
});

test("nothing to show: says so, no card", () => {
  const { ws, store, bot, run } = setup();
  assert.match(showPreview(store, run, bot, ws, { files: ["nao-existe.png"] }), /None of those files/);
  assert.equal(store.all("messages").length, 0);
});
