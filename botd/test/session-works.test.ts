// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The session on file is checked before botd uses it: a dead one is dropped (and botd signs in again from
// the app), but being offline doesn't drop it (a test Mac, 22/10: "register computer: … row-level security").
import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionWorks } from "../src/supabase-auth.ts";

const client = (getUser: () => Promise<unknown>) => ({ auth: { getUser } }) as never;

test("a session Supabase still knows works", async () => {
  assert.equal(await sessionWorks(client(async () => ({ data: { user: { id: "u" } }, error: null }))), true);
});

test("a session Supabase turned down is dead", async () => {
  assert.equal(await sessionWorks(client(async () => ({ data: { user: null }, error: { status: 403, message: "invalid JWT" } }))), false);
  assert.equal(await sessionWorks(client(async () => ({ data: { user: null }, error: { message: "Auth session missing!" } }))), false);
});

test("offline, the session is kept", async () => {
  assert.equal(await sessionWorks(client(async () => ({ data: { user: null }, error: { status: 0, message: "fetch failed" } }))), true);
  assert.equal(await sessionWorks(client(async () => { throw new Error("ENOTFOUND"); })), true);
});
