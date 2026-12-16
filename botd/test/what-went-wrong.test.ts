// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A failed task says what happened, in words the user can act on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { whatWentWrong } from "../src/agent.ts";

test("errors become something the user can do something about", () => {
  assert.match(whatWentWrong("Claude AI usage limit reached|1792140000", "cli:claude"), /O Claude chegou no limite de uso/);
  assert.match(whatWentWrong("Invalid API key · Please run /login", "cli:claude"), /saiu da sua conta/);
  assert.match(whatWentWrong("botd restarted", null), /agente do Mac reiniciou/);
  assert.match(whatWentWrong("fetch failed: ENOTFOUND api.anthropic.com", "cli:claude"), /sem conexão/);
  assert.match(whatWentWrong("Unexpected token < in JSON\nat line 3", "cli:codex"), /parou com um erro: Unexpected token < in JSON$/);
  assert.match(whatWentWrong(null, null), /sem dizer o motivo/);
});
