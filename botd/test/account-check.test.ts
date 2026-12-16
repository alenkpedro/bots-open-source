// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountCheck } from "../src/engines.ts";

// A check that hangs (Claude Code waiting on a locked Keychain's `security`) is stopped with what it started, and the
// next one waits instead of asking again (Alex, 14/11: the password dialog kept coming back).
test("a hanging account check takes its children with it and then stays quiet", { skip: process.platform === "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "check-"));
  const marker = join(dir, "child-alive");
  const bin = join(dir, "fake-cli");
  // The CLI starts a child that would write the marker after 1.5 s, then hangs.
  writeFileSync(bin, `#!/bin/sh\n(sleep 1.5; touch "${marker}") &\nsleep 30\n`);
  chmodSync(bin, 0o755);
  const started = Date.now();
  assert.equal(await accountCheck(bin, [], "fake", 300), null);
  assert.ok(Date.now() - started < 2000);
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(existsSync(marker), false, "the child it started was stopped too");
  // Asked again right away: no new process, no answer.
  assert.equal(await accountCheck(bin, [], "fake", 300), null);
});

test("an account check that answers gives its output", { skip: process.platform === "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "check-"));
  const bin = join(dir, "fake-cli");
  writeFileSync(bin, `#!/bin/sh\necho '{"loggedIn":true}'\n`);
  chmodSync(bin, 0o755);
  const r = await accountCheck(bin, [], "fake-ok", 3000);
  assert.equal(r?.out.trim(), '{"loggedIn":true}');
});
