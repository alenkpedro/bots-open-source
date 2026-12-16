// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// OpenRouter as a brain (Pessoa3, 26/10), with its key from Ajustes › Chaves. No network: the model isn't called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { saveKey, deleteKey } from "../src/keys.ts";
import { availableProviders, apiKey, forgetKeys, languageModel, resolveModelId } from "../src/models.ts";

test("a key put in Ajustes › Chaves makes OpenRouter a brain, with its router by default and any model it lists", () => {
  forgetKeys();
  assert.equal(availableProviders().includes("openrouter"), false);
  saveKey("OPENROUTER_API_KEY", "sk-or-test-1234");
  try {
    forgetKeys();
    assert.equal(apiKey("openrouter"), "sk-or-test-1234");
    assert.ok(availableProviders().includes("openrouter"));
    assert.equal(resolveModelId("openrouter"), "openrouter/openrouter/auto");
    const m = languageModel("openrouter/anthropic/claude-sonnet-4.5") as { modelId?: string; provider?: string };
    assert.equal(m.modelId, "anthropic/claude-sonnet-4.5", "the model after the provider, as OpenRouter names it");
  } finally { deleteKey("OPENROUTER_API_KEY"); forgetKeys(); }
});
