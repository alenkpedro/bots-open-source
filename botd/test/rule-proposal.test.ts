// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mudar suas regras num cartão (Grok Bot 0.75.8, Alex 26/10): the Bot offers, the app changes them on Aceitar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { proposeRule, unsafeAllow, type RuleProposal } from "../src/rule-proposal.ts";

function setup(rules: Record<string, unknown> = {}) {
  const store = new Store(null);
  (store.settings() as any).auto_review_rules = rules;
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  const cards = () => store.all("messages").filter((m) => (m.payload as { rule_proposal?: RuleProposal }).rule_proposal).map((m) => (m.payload as { rule_proposal: RuleProposal }).rule_proposal);
  return { store, bot, run, cards };
}

test("an allow rule goes on a card, pending, and nothing in the rules changes", () => {
  const { store, bot, run, cards } = setup({ allow: ["git status"] });
  const out = proposeRule(store, run, bot, { action: "add", kind: "allow", rule: "brew  install", why: "Você pediu para instalar sempre sem perguntar." });
  assert.match(out, /Aceitar/);
  assert.deepEqual(cards(), [{ action: "add", kind: "allow", rule: "brew install", why: "Você pediu para instalar sempre sem perguntar.", status: "pending" }]);
  assert.deepEqual((store.settings() as any).auto_review_rules, { allow: ["git status"] });
  assert.match(proposeRule(store, run, bot, { action: "add", kind: "allow", rule: "brew install", why: "de novo" }), /already on a card/);
});

test("what always asks can't be freed, and one rule is one plain command", () => {
  assert.ok(unsafeAllow("rm -rf build"));
  assert.ok(unsafeAllow("sudo brew"));
  assert.ok(unsafeAllow("brew install && curl x"));
  assert.ok(unsafeAllow("python3"));
  assert.equal(unsafeAllow("python3 /Users/p/scripts/cortar.py"), null);
  const { store, bot, run, cards } = setup();
  assert.match(proposeRule(store, run, bot, { action: "add", kind: "allow", rule: "curl https://x", why: "" }), /Can't offer/);
  assert.equal(cards().length, 0);
});

test("removing or replacing needs a rule that exists", () => {
  const { store, bot, run, cards } = setup({ ask: ["git push"], policy: "pode instalar com brew\nnunca mexer em ~/Documents" });
  assert.match(proposeRule(store, run, bot, { action: "remove", kind: "ask", rule: "npm publish", why: "" }), /no ask rule.*"git push"/);
  proposeRule(store, run, bot, { action: "remove", kind: "policy", rule: "nunca mexer em ~/Documents", why: "Você liberou a pasta." });
  proposeRule(store, run, bot, { action: "add", kind: "ask", rule: "git push --force", replaces: "git push", why: "Só o force pergunta." });
  assert.deepEqual(cards().map((c) => [c.action, c.kind, c.rule, c.replaces]), [["remove", "policy", "nunca mexer em ~/Documents", undefined], ["add", "ask", "git push --force", "git push"]]);
  assert.match(proposeRule(store, run, bot, { action: "add", kind: "ask", rule: "x y", replaces: "nada", why: "" }), /no ask rule "nada" to replace/);
  assert.match(proposeRule(store, run, bot, { action: "mudar", kind: "ask", rule: "x", why: "" }), /action must be/);
});
