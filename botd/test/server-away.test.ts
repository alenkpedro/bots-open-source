// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import test from "node:test";
import assert from "node:assert/strict";
import { awayAsUnavailable } from "../src/supabase-auth.ts";

test("the server's machine resting reads as away (503), so the session waits instead of being dropped (Alex 02/11)", async () => {
  const cooling = new Response(JSON.stringify({ error: { code: "machine_cooldown", message: "machine is cooling down", retryable: true } }), { status: 409 });
  const away = await awayAsUnavailable(cooling);
  assert.equal(away.status, 503);
  assert.match(await away.text(), /machine_cooldown/);
  const conflict = new Response(JSON.stringify({ code: "23505", message: "duplicate key" }), { status: 409 });
  assert.equal((await awayAsUnavailable(conflict)).status, 409, "a real conflict stays one");
  assert.equal((await awayAsUnavailable(new Response("ok", { status: 200 }))).status, 200);
});
