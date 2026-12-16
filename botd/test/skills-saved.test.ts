// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { saveSkill, skillsPrompt, expandSkill, slugify, readSkill } from "../src/skills.ts";

test("a Bot saves a skill, sees it in its prompt, and /slug runs it", () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const other = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "y", model: null, pinned: false, hidden: false } as never) as Bot;
  assert.equal(slugify("Preço na KaBuM!"), "preco-na-kabum");
  assert.match(saveSkill(store, bot, { name: "Preço na KaBuM!", when_to_use: "comparar preço", instructions: "1. Abrir a KaBuM\n2. Buscar" }), /\/preco-na-kabum/);
  assert.match(skillsPrompt(store, bot), /\/preco-na-kabum: Preço na KaBuM!/);
  assert.equal(skillsPrompt(store, other), "", "another Bot's skill stays its own");
  assert.match(expandSkill(store, "/preco-na-kabum AirPods"), /Run your skill "Preço na KaBuM!"[\s\S]*2\. Buscar[\s\S]*AirPods$/);
  assert.equal(expandSkill(store, "/nada assim"), "/nada assim");
  saveSkill(store, bot, { name: "preço na kabum", instructions: "1. Novo" });
  assert.equal(store.all("skills").length, 1, "same name updates");
  assert.match(store.all("skills")[0].instructions, /Novo/);
});

test("a long skill: the prompt has its start and says it goes on; read_skill gives all of it (Pessoa1, 21/10)", () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Edu", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const steps = Array.from({ length: 60 }, (_, i) => `${i + 1}. Passo número ${i + 1} da edição.`).join("\n");
  saveSkill(store, bot, { name: "Editar vídeo", instructions: steps });
  const prompt = skillsPrompt(store, bot);
  assert.ok(!prompt.includes("60. Passo"), "the prompt carries only the start");
  assert.match(prompt, /it goes on: call read_skill "editar-video"/);
  const whole = readSkill(store, bot, "/editar-video");
  assert.match(whole, /^\/editar-video: Editar vídeo/);
  assert.match(whole, /60\. Passo número 60 da edição\.$/);
  assert.match(readSkill(store, bot, "nada"), /No skill "nada"\. Yours: editar-video/);
  saveSkill(store, bot, { name: "Curta", instructions: "1. Só isso." });
  assert.ok(!skillsPrompt(store, bot).includes('read_skill "curta"'), "a short one says nothing more");
});

test("a connector's skills show only while the app is connected", () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const gh = store.insert("connectors", { kind: "mcp", provider: "github", display_name: "GitHub", url: null, status: "connected", config: {}, approval: "ask", catalog_id: "github" } as never);
  store.insert("skills", { name: "Revisar um pull request", slug: "revisar-pr", when_to_use: "", instructions: "1. Abra o PR.", status: "active", bot_id: null, connector_id: gh.id } as never);
  assert.match(skillsPrompt(store, bot), /\/revisar-pr: Revisar um pull request \[with GitHub\]\n  1\. Abra o PR\./);
  assert.match(expandSkill(store, "/revisar-pr #12"), /Abra o PR/);
  store.update("connectors", gh.id, { status: "disabled" } as never);
  assert.equal(skillsPrompt(store, bot), "");
  assert.equal(expandSkill(store, "/revisar-pr #12"), "/revisar-pr #12");
});
