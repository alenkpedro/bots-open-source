// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The step by step under a Bot's answer: each tool call in a few words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stepLabel, nowLabel, liveLine, livePrompt } from "../src/cli-agent.ts";

test("tool calls read as short steps", () => {
  assert.equal(stepLabel("Read", { file_path: "/Users/p/BotComputer/workspace/roteiro.md" }), "Leu roteiro.md");
  assert.equal(stepLabel("Bash", { command: "ffmpeg -i a.mov b.mp4" }), "Rodou: ffmpeg -i a.mov b.mp4");
  assert.equal(stepLabel("WebFetch", { url: "https://www.kabum.com.br/produto/1" }), "Abriu kabum.com.br");
  assert.equal(stepLabel("mcp__browser__browser_navigate", { url: "https://frame.io/x" }), "Abriu frame.io no navegador");
  assert.equal(stepLabel("mcp__browser__browser_snapshot"), null, "looking isn't a step");
  assert.equal(stepLabel("mcp__botd__message_bot", { bot: "Kirk" }), "Chamou Kirk");
  assert.equal(stepLabel("mcp__c_notion__notion-search"), "notion: notion search");
});

test("the live line says the step as it happens, with what it's on", () => {
  assert.equal(nowLabel("Read", { file_path: "/x/club.html" }), "lendo club.html");
  assert.equal(nowLabel("WebFetch", { url: "https://www.viajandocomoleo.com/club/" }), "lendo viajandocomoleo.com/club");
  assert.equal(nowLabel("WebSearch", { query: "caixa ícone visa infinite" }), "pesquisando “caixa ícone visa infinite”");
  assert.equal(nowLabel("mcp__browser__browser_click", { element: "Enviar" }), "clicando em Enviar");
  assert.equal(nowLabel("mcp__browser__browser_navigate", { url: "https://instagram.com/" }), "abrindo instagram.com");
  assert.equal(nowLabel("Bash", { command: "cd ~/v && npx remotion render src/index.tsx" }), "rodando remotion");
  assert.equal(nowLabel("Bash", { command: "ffmpeg -i a.mov b.mp4" }), "rodando ffmpeg");
  assert.equal(nowLabel("mcp__botd__message_bot", { bot: "Kirk" }), "chamando Kirk");
  assert.equal(nowLabel("mcp__c_notion__notion-search"), "usando o notion");
  assert.equal(nowLabel("mcp__browser__browser_snapshot"), null);
});

test("the live line: a short status about the task, never a result", () => {
  assert.equal(liveLine("“preenchendo o cadastro do Instagram.”"), "Preenchendo o cadastro do Instagram");
  assert.equal(liveLine("Pronto, o Instagram foi criado."), null, "a result isn't the line while it works");
  assert.equal(liveLine("   "), null);
  assert.equal(liveLine("a ".repeat(100)), null);
  const p = livePrompt("Max", "cria um Instagram para o canal", ["Abriu instagram.com no navegador", "Preencheu no navegador"], "Vou preencher o cadastro.", "Abrindo o Instagram");
  assert.match(p, /cria um Instagram/); assert.match(p, /- Preencheu no navegador/); assert.match(p, /não repita/);
});
