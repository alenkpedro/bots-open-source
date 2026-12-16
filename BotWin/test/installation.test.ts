// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { installation } from "../src/main/installation.ts";

test("Windows keeps incomplete transfers, mismatched users and independent databases separate", () => {
  const root = mkdtempSync(join(tmpdir(), "bots-pc-"));
  const id = "a".repeat(36);
  const put = (p:string, data = {}) => writeFileSync(join(root,p), JSON.stringify(data));
  try {
    assert.equal(installation(root).kind, "new");
    mkdirSync(join(root,"bolso"));
    put("bolso/ligado"); put("bolso/ativo.json",{user_id:id}); put("bolso/restaurar.json");
    assert.equal(installation(root).kind, "legacy");
    rmSync(join(root,"bolso/restaurar.json"));
    assert.deepEqual(installation(root), {kind:"migrate",id});
    mkdirSync(join(root,"central")); put("central/session.json",{user:{id:"other"}});
    assert.throws(() => installation(root));
    rmSync(join(root,"central/session.json"));
    mkdirSync(join(root,"independente/bolso"),{recursive:true});
    assert.throws(() => installation(root));
    put("independente/bolso/ativo.json",{user_id:id,independent:true,migrated:true});
    put("independente/migrado.json",{user_id:"other"});
    assert.throws(() => installation(root));
    put("independente/migrado.json",{user_id:id});
    assert.equal(installation(root).kind,"local");
  } finally { rmSync(root,{recursive:true}); }
});
