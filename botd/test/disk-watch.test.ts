// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Disco quase cheio (Grok Bot 0.71.2, Alex 26/10): said once in the main Bot's chat, with the biggest files; never deletes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot } from "../src/store.ts";
import { warnLowDisk, isLow, biggestFiles, WARN_EVERY_MS } from "../src/disk-watch.ts";

const GB = 1024 ** 3;
function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  return { store, bot, conv };
}

test("low is under 5 GB or 3% of the disk", () => {
  assert.equal(isLow({ free: 4 * GB, total: 1000 * GB }), true);
  assert.equal(isLow({ free: 20 * GB, total: 1000 * GB }), true);
  assert.equal(isLow({ free: 50 * GB, total: 1000 * GB }), false);
});

test("the main Bot says it once, with the biggest files, and again only days later", () => {
  const { store, conv } = setup();
  const root = "/Users/p/BotComputer";
  const files = () => [{ path: `${root}/workspace/render.mov`, size: 12 * GB }, { path: `${root}/workspace/cache.zip`, size: 300 * 1024 ** 2 }];
  const now = Date.now();
  const m = warnLowDisk(store, { free: 2 * GB, total: 500 * GB }, files, now, root)!;
  assert.equal(m.conversation_id, conv.id);
  assert.match(m.body, /sobram 2,0 GB/);
  assert.match(m.body, /workspace\/render\.mov \(12,0 GB\)/);
  assert.match(m.body, /cache\.zip \(300 MB\)/);
  assert.match(m.body, /Só apago o que você disser/);
  assert.equal(warnLowDisk(store, { free: 1 * GB, total: 500 * GB }, files, now + 3600_000, root), null, "not again the same day");
  assert.equal(warnLowDisk(store, { free: 100 * GB, total: 500 * GB }, files, now, root), null, "not low: nothing");
  assert.ok(warnLowDisk(store, { free: 1 * GB, total: 500 * GB }, files, Date.parse(m.created_at) + WARN_EVERY_MS + 1, root), "still low days later: said again");
});

test("the walk finds big files, biggest first, and touches nothing", () => {
  const root = mkdtempSync(join(tmpdir(), "disk-"));
  mkdirSync(join(root, "a"));
  writeFileSync(join(root, "a", "small.txt"), "x");
  const big = Buffer.alloc(51 * 1024 ** 2), bigger = Buffer.alloc(60 * 1024 ** 2);
  writeFileSync(join(root, "a", "big.bin"), big);
  writeFileSync(join(root, "bigger.bin"), bigger);
  assert.deepEqual(biggestFiles(root).map((f) => f.path), [join(root, "bigger.bin"), join(root, "a", "big.bin")]);
  assert.ok(existsSync(join(root, "bigger.bin")));
});
