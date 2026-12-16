// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A new access request while the app is closed opens it hidden (once); with the app open, nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("new requests open the app once; old ones and an open app don't", async () => {
  process.env.BOTD_DATA_DIR = mkdtempSync(join(tmpdir(), "acc-watch-"));
  const { checkAccess } = await import("../src/access-watch.ts");
  let rows: Array<{ user_id: string; requested_at: string }> = [];
  let since = "";
  const client = {
    rpc: async () => ({ data: true, error: null }),
    from: () => ({ select: () => ({ eq: () => ({ gt: async (_c: string, v: string) => { since = v; return { data: rows.filter((r) => r.requested_at > v), error: null }; } }) }) }),
  };
  let opened = 0, running = false;
  const deps = { running: async () => running, open: () => { opened++; }, now: () => new Date("2026-10-16T10:00:00Z") };
  rows = [{ user_id: "old", requested_at: "2026-10-15T09:00:00Z" }];
  assert.deepEqual(await checkAccess(client, deps), [], "requests from before botd watched aren't news");
  assert.equal(since, "2026-10-16T10:00:00.000Z");
  rows.push({ user_id: "ana", requested_at: "2026-10-16T10:05:00Z" });
  assert.deepEqual(await checkAccess(client, deps), ["ana"]);
  assert.equal(opened, 1);
  assert.deepEqual(await checkAccess(client, deps), [], "announced once");
  rows.push({ user_id: "bia", requested_at: "2026-10-16T10:07:00Z" });
  running = true;
  assert.deepEqual(await checkAccess(client, deps), ["bia"]);
  assert.equal(opened, 1, "the open app tells you itself");
  delete process.env.BOTD_DATA_DIR;
});
