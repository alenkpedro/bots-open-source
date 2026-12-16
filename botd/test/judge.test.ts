// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewFull, judgeCommand, judgePrompt } from "../src/reviewer.ts";

const says = (answer: string) => async () => answer;

test("plain-words rules: ALLOW lets it run, anything else asks", async () => {
  const policy = "Pode rodar os testes e instalar pacotes do projeto com npm.";
  const asked = { request: "instala o zod no projeto" };
  assert.deepEqual((await reviewFull("auto_review", "Bash", "npm install zod", { policy }, "instalar zod", says("ALLOW\nInstalar pacote do projeto é permitido"), undefined, undefined, asked)).decision, "approve");
  assert.equal((await reviewFull("auto_review", "Bash", "npm install zod", { policy }, "x", says("ASK\nnão está claro"))).decision, "ask");
  assert.equal((await reviewFull("auto_review", "Bash", "npm install zod", { policy }, "x", says("Well, ALLOW maybe"))).decision, "ask", "only a clear first line");
  assert.equal((await reviewFull("auto_review", "Bash", "npm install zod", { policy }, "x", async () => { throw new Error("no cli"); })).decision, "ask");
});

test("command rules still win, and the judge is only for auto-review", async () => {
  const allow = says("ALLOW\nok");
  assert.equal((await reviewFull("auto_review", "Bash", "git push origin", { ask: ["git push"], policy: "pode tudo" }, "x", allow)).decision, "ask");
  assert.equal((await reviewFull("always_ask", "Bash", "npm install", { policy: "pode tudo" }, "x", allow)).decision, "ask");
  assert.equal((await reviewFull("auto_review", "Bash", "npm install", {}, "x", allow)).decision, "ask", "no sentences, no judge");
  assert.equal((await reviewFull("auto_review", "Bash", "ls -la", { policy: "nada" }, "x", says("ASK"))).decision, "approve", "read-only passes before the judge");
});

test("a judge that hangs gives up and asks", async () => {
  const hang = (_p: string, signal?: AbortSignal) => new Promise<string>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("t"))));
  assert.equal((await judgeCommand(hang, "pode tudo", "npm i", "x", 50)).decision, "ask");
  assert.match(judgePrompt("pode instalar", "brew install jq", "instalar jq"), /Command: brew install jq/);
});

test("a read that failed gets a second look before the card; a clear ASK doesn't (Grok Bot 0.75.8)", async () => {
  let calls = 0;
  const flaky = async () => { calls++; if (calls === 1) throw new Error("rede"); return "ALLOW\nvocê liberou npm"; };
  assert.equal((await judgeCommand(flaky, "pode instalar", "npm i", "x", 200, "instala as dependências")).decision, "approve");
  assert.equal(calls, 2);
  let asks = 0;
  const no = async () => { asks++; return "ASK\nnão está nas regras"; };
  assert.equal((await judgeCommand(no, "pode instalar", "npm publish", "x", 200, "publica")).decision, "ask");
  assert.equal(asks, 1, "a clear answer isn't asked twice");
  let mumbles = 0;
  const mumble = async () => { mumbles++; return "hmm"; };
  assert.equal((await judgeCommand(mumble, "pode instalar", "npm i", "x", 200, "instala")).decision, "ask");
  assert.equal(mumbles, 2, "neither ALLOW nor ASK: one more look, then the card");
});
