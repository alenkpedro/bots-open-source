// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// On a call, what's meant to be read (a path, a link, code, a list) goes to the chat right away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isWritten } from "../src/voice.ts";

test("written things leave the call for the chat; spoken sentences stay", () => {
  assert.ok(isWritten("O arquivo está em ~/BotComputer/workspace/reddit-respostas.md"));
  assert.ok(isWritten("Veja https://exemplo.com"));
  assert.ok(isWritten("Rode `npm test`"));
  assert.ok(isWritten("São três passos:\n1. abrir\n2. salvar"));
  assert.ok(!isWritten("Pronto, terminei de separar as fotos."));
  assert.ok(!isWritten("Fica no app, na aba Ajustes e depois Geral."));
});
