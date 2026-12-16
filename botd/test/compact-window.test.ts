// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanEnv, AUTO_COMPACT_TOKENS } from "../src/engines.ts";
import { SESSION_MAX_TOKENS } from "../src/cli-agent.ts";

// Opus and Sonnet come with a 1M window and Claude Code only summarized near 967k: a long browser
// task re-read 390k tokens a step (Pessoa1, 20/10). Every engine process gets the 200k window.
test("Claude Code summarizes a long task at 150k, the same size that ends a session", () => {
  assert.equal(cleanEnv().CLAUDE_CODE_AUTO_COMPACT_WINDOW, "150000");
  assert.equal(AUTO_COMPACT_TOKENS, SESSION_MAX_TOKENS);
  // An account's own variables still go on top.
  assert.equal(cleanEnv({ CLAUDE_CONFIG_DIR: "/tmp/x" }).CLAUDE_CONFIG_DIR, "/tmp/x");
});
