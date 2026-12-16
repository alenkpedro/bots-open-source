// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";

test("parses the default Supabase e-mail link", async () => {
  const { parseEmailLink } = await import("../src/login-link.ts");
  assert.deepEqual(parseEmailLink("https://abc.supabase.co/auth/v1/verify?token=pkce_123abc&type=magiclink&redirect_to=http://localhost:3000"),
    { tokenHash: "pkce_123abc", type: "magiclink" });
  assert.deepEqual(parseEmailLink("https://abc.supabase.co/auth/v1/verify?token=h1&type=signup&redirect_to=x"), { tokenHash: "h1", type: "signup" });
  assert.equal(parseEmailLink("12345678"), null);
  assert.equal(parseEmailLink("https://example.com/nothing"), null);
});
