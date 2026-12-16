// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Which file names a reply says it delivered (and so should be a card).
import { test } from "node:test";
import assert from "node:assert/strict";
import { picturesNamed, promisedFiles } from "../src/cli-agent.ts";
import { whatWentWrong } from "../src/agent.ts";

test("a reply that says it sent a file names it; one that only mentions a file doesn't", () => {
  assert.deepEqual(promisedFiles("O arquivo pacientes_clareamento_completo.xlsx já está disponível no card para você baixar."), ["pacientes_clareamento_completo.xlsx"]);
  assert.deepEqual(promisedFiles("Criei relatorio.pdf e grafico.png, seguem aqui."), ["relatorio.pdf", "grafico.png"]);
  assert.deepEqual(promisedFiles("Li o contrato.pdf que você mandou e ele vence em março."), [], "only mentions it");
  assert.deepEqual(promisedFiles("Pronto, veja em https://site.com/a.pdf"), [], "a link isn't a file of the Bot's");
  assert.deepEqual(promisedFiles("Pronto! Tudo certo."), []);
  // Kirk explaining he couldn't attach the render: no "it didn't arrive" line.
  assert.deepEqual(promisedFiles("Alex, o card do Bot não aceita anexo desse tamanho: o render tem 388 MB. Deixei o arquivo V1 - VISULAS - D4VD CASE - 1080p.mp4 selecionado no Finder."), []);
});

test("a dropped connection is explained in plain words, naming whose servers", () => {
  const raw = 'API error (attempt 2): request failed: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse": write tcp [2804::1]:1->[2800::1]:443: write: broken pipe';
  assert.match(whatWentWrong(raw, "cli:antigravity"), /O Antigravity perdeu a conexão com os servidores do Google/);
  assert.match(whatWentWrong("read tcp 1.2.3.4:5->6.7.8.9:443: read: connection reset by peer", "cli:claude"), /servidores da Anthropic/);
});

test("only the file in the sentence that says it was sent is owed (Pessoa1, 19/10)", () => {
  assert.deepEqual(promisedFiles("Li o roteiro.md e criei o resumo.pdf, que está no card."), ["resumo.pdf"]);
  assert.deepEqual(promisedFiles("Usei a base clientes.xlsx da semana passada. Pronto! Criei o relatorio.pdf."), ["relatorio.pdf"]);
  assert.deepEqual(promisedFiles("O projeto.prproj continua igual.\nSegue em anexo o corte.mp4."), ["corte.mp4"]);
});

test("pictures a reply presents by name, and the folder it names without the words before it", () => {
  const text = "Estão em Clone Video/canais/thumbs/video04/nano-banana/:\n- A, thumb04-a-v2.jpg: \"GTA É NOSSO?\"\n- B, thumb04-b-so-no-brasil.jpg: \"SÓ NO BRASIL!\"\nQual vai ao ar?";
  const { names, folders } = picturesNamed(text);
  assert.deepEqual(names, ["thumb04-a-v2.jpg", "thumb04-b-so-no-brasil.jpg"]);
  assert.ok(folders.includes("Clone Video/canais/thumbs/video04/nano-banana/"), folders.join(" | "));
  assert.deepEqual(picturesNamed("Mandei o relatório.pdf e a planilha.").names, [], "only pictures");
});
