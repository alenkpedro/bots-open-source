// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import test from "node:test";
import assert from "node:assert/strict";
import { SupabaseStore } from "../src/supabase-store.ts";

test("realtime keeps rejoining while a new channel never answers, and stops once live (Alex 01/11)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "error", () => {});
  // Only what rejoinLater touches: a channel that never says anything is a listen() that changes nothing.
  const s = Object.assign(Object.create(SupabaseStore.prototype), {
    live: false, closing: false, generation: 1, rejoins: 0, rejoinTimer: null, channel: null, client: { removeChannel: async () => {} },
  });
  let joins = 0;
  s.listen = () => { joins++; s.generation++; };
  s.rejoinLater(1);
  t.mock.timers.tick(15_000);
  assert.equal(joins, 1, "first try");
  t.mock.timers.tick(30_000);
  assert.equal(joins, 2, "the silent channel is replaced too");
  s.live = true;
  t.mock.timers.tick(10 * 60_000);
  assert.equal(joins, 2, "live: no more tries");
});
