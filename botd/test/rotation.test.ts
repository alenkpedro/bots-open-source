// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Brain rotation (Pessoa2 Exemplo's idea, Alex 22/10): light by default, strong when the conversation asks,
// back after 20 quiet minutes; "upgrade cerebral" for an hour; each brain in its own terms.
import { test } from "node:test";
import assert from "node:assert/strict";
import { levelFor, isHeavy, rotated, rotationNote, resetRotation, STAY_MS, BOOST_MS } from "../src/rotation.ts";

test("what's heavy: explaining, designing, code, analysis, the computer, long messages; small talk isn't", () => {
  for (const t of ["me explica como funciona o imposto", "desenha uma tela de login", "cria um quadro com as tarefas", "faz uma skill pra isso",
    "corrige esse bug no código", "analisa essa planilha", "entra no site do banco e baixa o extrato", "how do I deploy this?"]) assert.ok(isHeavy(t), t);
  for (const t of ["oi", "valeu!", "que horas são?", "toca uma música", "bom dia, tudo bem?"]) assert.ok(!isHeavy(t), t);
  assert.ok(isHeavy("ok", 1), "a file with it");
  assert.ok(isHeavy("a".repeat(400)));
});

test("light, up when asked, stays 20 minutes, then back at the next message", () => {
  resetRotation();
  const t0 = 1_000_000;
  assert.deepEqual(levelFor("b", "c", "oi", 0, t0), { level: "light", change: null });
  assert.deepEqual(levelFor("b", "c", "me explica isso", 0, t0 + 1000), { level: "strong", change: "up" });
  assert.deepEqual(levelFor("b", "c", "valeu", 0, t0 + 60_000), { level: "strong", change: null }, "mid-conversation stays strong");
  assert.deepEqual(levelFor("b", "c", "valeu", 0, t0 + 1000 + STAY_MS + 1), { level: "light", change: null });
  assert.equal(levelFor("other", "c", "oi", 0, t0).level, "light", "per Bot and chat");
});

test("upgrade cerebral for an hour; economy mode back down; already there says so", () => {
  resetRotation();
  const t0 = 5_000_000;
  assert.deepEqual(levelFor("b", "c", "upgrade cerebral e me explica tal coisa", 0, t0), { level: "strong", change: "boost" });
  assert.equal(levelFor("b", "c", "modo turbo", 0, t0 + 1000).change, "already_strong");
  assert.equal(levelFor("b", "c", "oi", 0, t0 + BOOST_MS - 1000).level, "strong", "the hour holds");
  assert.equal(levelFor("b", "c", "modo econômico", 0, t0 + 2000).change, "down");
  assert.equal(levelFor("b", "c", "volta ao normal", 0, t0 + 3000).change, "already_light");
});

test("each brain in its terms", () => {
  assert.deepEqual(rotated("claude", "light"), { model: "haiku", name: "Haiku" });
  assert.deepEqual(rotated("claude", "strong"), { model: "opus", name: "Opus" });
  assert.equal(rotated("codex", "strong").effort, "high");
  assert.equal(rotated("grok", "light").effort, "low");
  const agy = [{ id: "gemini-3.8-flash-high" }, { id: "gemini-3.8-flash-medium" }, { id: "gemini-3.8-flash-low" }];
  assert.equal(rotated("antigravity", "light", agy).model, "gemini-3.8-flash-low");
  assert.equal(rotated("antigravity", "strong", agy).model, "gemini-3.8-flash-high");
  assert.equal(rotated("cursor", "strong").model, undefined, "unknown: left as it is");
  assert.equal(rotationNote("up", "Opus").line, "Subi para o Opus para isto.");
  assert.match(rotationNote("boost", "Opus").note, /brain upgrade/);
});
