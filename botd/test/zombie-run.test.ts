// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A run that ended while it waited on you (stopped, replaced by your next message) must stay ended:
// coming back as "running" would block that Bot's queue for good.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, backToWork } from "../src/store.ts";

test("back to work only while still waiting", () => {
  const store = new Store(null);
  const run = (status: string) => store.insert("runs", {
    bot_id: "b", conversation_id: "c", trigger_message_id: null, model: "m", status, intro: false, error: null, started_at: null, finished_at: null,
  } as never);
  const waiting = run("waiting_user");
  backToWork(store, waiting.id);
  assert.equal(store.get("runs", waiting.id)?.status, "running");
  for (const end of ["cancelled", "done", "error"]) {
    const ended = run(end);
    backToWork(store, ended.id);
    assert.equal(store.get("runs", ended.id)?.status, end);
  }
});
