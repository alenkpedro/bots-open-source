// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The password goes to `security -i` through stdin, never as an argument (Alex, 25/10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { interactiveLine, quoteArg } from "../src/keychain-stdin.ts";

test("arguments are quoted for security -i, quotes and backslashes escaped", () => {
  assert.equal(quoteArg('se"n\\ha'), '"se\\"n\\\\ha"');
  assert.equal(interactiveLine(["add-generic-password", "-a", "kabum.com.br eu@x.com", "-w", "p a s s"]),
    '"add-generic-password" "-a" "kabum.com.br eu@x.com" "-w" "p a s s"');
});

test("a value with a line break can't go (it would end the command): nothing is run", () => {
  assert.equal(interactiveLine(["-w", "a\nb"]), null);
});
