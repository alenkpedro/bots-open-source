// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bot's mascot on the Bots' computer (Alex, 31/10): what botd tells the apps watching a screen.
// No VM, no network: the file goes to a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserLabel, noteScreenPointer, onScreenPointer } from "../src/screen-pointer.ts";

test("a browser action in a few words, on the element Playwright names, never what's typed", () => {
  assert.equal(browserLabel("browser_click", "Botão Enviar"), "Clicando em Botão Enviar");
  assert.equal(browserLabel("browser_click"), "Clicando na página");
  assert.equal(browserLabel("browser_type", "Campo de busca"), "Digitando em Campo de busca");
  assert.equal(browserLabel("browser_hover", "Menu Produtos"), "Apontando para Menu Produtos");
  assert.equal(browserLabel("browser_select_option", "País"), "Escolhendo em País");
  assert.equal(browserLabel("browser_drag", "Cartão Tarefa 3"), "Arrastando Cartão Tarefa 3");
  assert.match(browserLabel("browser_click", "Grupo com Alex, Tati, Iago, Rui, Davi e Vera"), /^Clicando em Grupo com Alex$/, "a long name keeps its first part");
});

test("each action goes to whoever listens (the phone) and to its own file (the Mac), with the screen's size", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "pointer-")), "screen-activity.jsonl");
  const heard: unknown[] = [];
  const stop = onScreenPointer((p) => heard.push(p));
  const p = noteScreenPointer({ bot_id: "b1", screen: 3, tool: "browser_type", x: 640, y: 120, w: 1280, h: 800, element: "Assunto" }, file);
  stop();
  noteScreenPointer({ bot_id: "b1", screen: 3, tool: "browser_click", x: 10, y: 10, w: 1280, h: 800 }, file);
  assert.equal(heard.length, 1, "stopped listening");
  assert.deepEqual(heard[0], p);
  assert.equal(p.label, "Digitando em Assunto");
  await new Promise((r) => setTimeout(r, 50));
  const lines = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  const typed = lines.find((l) => l.tool === "browser_type");
  assert.deepEqual(typed, p);
  assert.ok(!("element" in typed), "the label, not the raw element");
});
