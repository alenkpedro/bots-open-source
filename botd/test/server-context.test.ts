// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Servers (Alex, 12/11): a folder with a name, an icon and what the project is. Each of its Bots reads that context in
// the steady part of its prompt, on both engines; Bots outside it don't, and the main Bot sees one line per project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store, type Bot } from "../src/store.ts";
import { Agent, cliPersona } from "../src/agent.ts";
import { serverPrompt } from "../src/team.ts";
import { createApi } from "../src/server.ts";

const ABOUT = "Canal sobre GTA 6 para quem joga no console, tom leve e direto.";

function world() {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: `${name} trabalha.`, avatar_seed: "m:0:0", avatar_url: null, model: null, pinned: false, hidden: false } as never) as Bot;
  const chief = bot("Bento"), leon = bot("Leon"), bia = bot("Bia");
  store.insert("conversations", { kind: "group", title: "Canal do YouTube", bot_ids: [leon.id], last_message_at: null, last_read_at: null, draft: "",
    leader_bot_id: null, team: { folder: true, icon: "Y", hue: 3, about: ABOUT } } as never);
  return { store, chief, leon, bia };
}

test("serverPrompt: the project for a Bot in it, nothing for a Bot outside, one line per project for the main Bot", () => {
  const w = world();
  assert.equal(serverPrompt(w.store, w.leon), `# O projeto: Canal do YouTube\n${ABOUT}\nEverything you do here is for this project: its audience, its tone and what it is come first.`);
  assert.equal(serverPrompt(w.store, w.bia), "");
  const main = serverPrompt(w.store, w.chief);
  assert.match(main, /^# Os projetos/);
  assert.match(main, /- Canal do YouTube: Canal sobre GTA 6/);
  assert.doesNotMatch(main, /# O projeto:/);
});

test("the agent CLIs' persona (their steady prompt) carries the server only for its Bots", () => {
  const w = world();
  assert.match(cliPersona(w.store, w.leon), /# O projeto: Canal do YouTube\nCanal sobre GTA 6/);
  assert.doesNotMatch(cliPersona(w.store, w.bia), /Canal do YouTube/);
  // The same on every turn: nothing in it changes between turns.
  assert.equal(cliPersona(w.store, w.leon), cliPersona(w.store, w.leon));
});

test("the API engine puts the server in the cached steady block of a Bot in it, not of others", async () => {
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  const chunks = [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "ok" }, { type: "text-end", id: "t" }, { type: "finish", usage, finishReason: { unified: "stop", raw: "stop" } }];
  const m = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: chunks as never[], chunkDelayInMs: 0 }) }) });
  const dir = mkdtempSync(join(tmpdir(), "botd-servers-"));
  const store = new Store(null);
  const agent = new Agent({ store, workspaceRoot: dir, modelOverride: m });
  const server = createApi(store, agent, "t");
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const api = async (method: string, path: string, body?: unknown) =>
    (await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
  try {
    const main = await api("POST", "/v1/bots", { name: "Bento" });
    await agent.idle();
    const leon = await api("POST", "/v1/bots", { name: "Leon" });
    const bia = await api("POST", "/v1/bots", { name: "Bia" });
    await agent.idle();
    assert.ok(main.bot.id);
    store.insert("conversations", { kind: "group", title: "Canal do YouTube", bot_ids: [leon.bot.id], last_message_at: null, last_read_at: null, draft: "",
      leader_bot_id: null, team: { folder: true, icon: "Y", about: ABOUT } } as never);
    const steady = async (conv: string) => {
      await api("POST", `/v1/conversations/${conv}/messages`, { body: "oi" });
      await agent.idle();
      const sys = m.doStreamCalls.at(-1)!.prompt.find((x) => x.role === "system")!;
      assert.deepEqual(sys.providerOptions, { anthropic: { cacheControl: { type: "ephemeral" } } }, "the server rides in the cached block");
      return sys.content as string;
    };
    assert.match(await steady(leon.conversation.id), /# O projeto: Canal do YouTube\nCanal sobre GTA 6/);
    assert.doesNotMatch(await steady(bia.conversation.id), /Canal do YouTube/);
  } finally { server.close(); }
});
