// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";

import { codexModelArgs } from "../src/cli-agent.ts";
test("Codex: the Bot's model and reasoning go to the command; a strange name doesn't (Pessoa4, 24/10)", () => {
  assert.deepEqual(codexModelArgs({ model: "gpt-6.1-sol:high" }), ["-m", "gpt-6.1-sol", "-c", 'model_reasoning_effort="high"']);
  assert.deepEqual(codexModelArgs({ model: "gpt-6-luna" }), ["-m", "gpt-6-luna"]);
  assert.deepEqual(codexModelArgs({ effort: "low" }), ["-c", 'model_reasoning_effort="low"']);   // Inteligente
  assert.deepEqual(codexModelArgs({ model: "x; rm -rf ~" }), []);
});

import { claudeModelArgs } from "../src/cli-agent.ts";
test("Claude: the Bot's model and effort go to the command, like Codex; a strange name doesn't (Alex, 30/10)", () => {
  assert.deepEqual(claudeModelArgs({ model: "opus:max" }), ["--model", "opus", "--effort", "max"]);
  assert.deepEqual(claudeModelArgs({ model: "sonnet" }), ["--model", "sonnet"]);
  assert.deepEqual(claudeModelArgs({ model: "claude-opus-5-5" }), ["--model", "claude-opus-5-5"]);
  assert.deepEqual(claudeModelArgs({}), []);
  assert.deepEqual(claudeModelArgs({ model: "x; rm -rf ~" }), []);
});

import { toolMentionNote } from "../src/genui.ts";
test("@ a tool in the chat: the Bot is told to use it; a Bot's or person's @name says nothing (Pessoa5, 24/10)", () => {
  assert.match(toolMentionNote("resume os e-mails de hoje @Gmail por favor", ["Gmail", "Notion"]), /connected app "Gmail"/);
  assert.match(toolMentionNote("@navegador abre o site", []), /your browser/);
  assert.match(toolMentionNote("salva no @GoogleDrive", ["Google Drive"]), /"Google Drive"/);
  assert.equal(toolMentionNote("@Atlas vê isso, e manda pro pedro@site.com", ["Gmail"]), "");
});

import { apiVoice, apiSpeech, callVoice, voiceText } from "../src/voice.ts";
test("call voices from your own ElevenLabs or OpenAI key: only with the key; the request each service expects (Pessoa5, 24/10)", async () => {
  const keys = { ELEVENLABS_API_KEY: "el-key", OPENAI_API_KEY: "oa-key", ELEVENLABS_VOICE_ID: "myClone123" };
  assert.equal(apiVoice("oa_coral", {}), null);
  assert.deepEqual(apiVoice("oa_coral", keys), { kind: "openai", id: "coral", key: "oa-key", model: "gpt-4o-mini-tts" });
  assert.equal(apiVoice("el_mine", keys)?.id, "myClone123");
  assert.equal(apiVoice("el_bad/../x", keys), null);
  assert.equal(apiVoice("ph_padrao", keys), null);
  assert.equal(voiceText("R$ 12", "oa_coral"), "R$ 12");   // read as written, like Phonon
  const asked: Array<{ url: string; init: RequestInit }> = [];
  const f = (async (url: string, init: RequestInit) => { asked.push({ url, init }); return new Response(new Uint8Array([1, 2, 3, 4])); }) as typeof fetch;
  await apiSpeech(apiVoice("el_mine", keys)!, "Oi", 1, "pcm", undefined, f);
  await apiSpeech(apiVoice("oa_coral", keys)!, "Oi", 1.2, "mp3", undefined, f);
  assert.match(asked[0].url, /api\.elevenlabs\.io\/v1\/text-to-speech\/myClone123\/stream\?output_format=pcm_24000/);
  assert.equal((asked[0].init.headers as Record<string, string>)["xi-api-key"], "el-key");
  assert.equal(asked[1].url, "https://api.openai.com/v1/audio/speech");
  assert.deepEqual(JSON.parse(String(asked[1].init.body)), { model: "gpt-4o-mini-tts", voice: "coral", input: "Oi", speed: 1.2, response_format: "mp3" });
  const bad = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(apiSpeech(apiVoice("oa_coral", keys)!, "Oi", 1, "pcm", undefined, bad), /OpenAI answered 401/);
  assert.equal(callVoice("xx_old"), "ph_padrao");
});
