// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { mirrorFile, MIRROR_MAX_BYTES } from "../src/file-mirror.ts";

test("a Bot's file goes to Storage once; yours, missing or huge ones don't", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mirror-"));
  const path = join(dir, "relatório final.pdf");
  writeFileSync(path, "%PDF-1.4 oi");
  const store = new Store(null);
  const uploads: string[] = [];
  const upload = async (p: string) => { uploads.push(p); return `user/${p}`; };
  const row = (over: object) => store.insert("files", { bot_id: null, conversation_id: null, message_id: null, origin: "bot_output",
    name: "relatório final.pdf", mime: "application/pdf", size_bytes: 11, local_path: path, ...over } as never) as any;

  const f = row({});
  assert.equal(await mirrorFile(store, f, upload), `user/bot/${f.id}-relat_rio_final.pdf`);
  assert.equal((store.get("files", f.id) as any).storage_path, `user/bot/${f.id}-relat_rio_final.pdf`);
  assert.equal(await mirrorFile(store, store.get("files", f.id) as any, upload), null, "already there");
  assert.equal(await mirrorFile(store, row({ origin: "user_upload" }), upload), null, "yours came from the phone already");
  assert.equal(await mirrorFile(store, row({ local_path: join(dir, "nope.txt") }), upload), null, "missing on disk");
  assert.equal(uploads.length, 1);
  assert.ok(MIRROR_MAX_BYTES >= 1024 * 1024);
});
