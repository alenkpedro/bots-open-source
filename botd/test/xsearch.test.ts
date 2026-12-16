// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { xSearch } from "../src/xsearch.ts";

test("X search without an xAI key explains what's missing instead of failing", async () => {
  delete process.env.XAI_API_KEY; // the test run sets BOTD_NO_KEYCHAIN, so no Keychain lookup either
  assert.match(await xSearch("DaVinci Resolve"), /needs the user's xAI API key/);
});
