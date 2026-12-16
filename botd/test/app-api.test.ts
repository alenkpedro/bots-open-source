// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { Store } from "../src/store.ts";
import { startAppApi, hashKey, appFor, KEYS_FILE, INFO_FILE } from "../src/app-api.ts";

const KEY = "bk_" + "a".repeat(64);

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "app-api-"));
  writeFileSync(join(dir, KEYS_FILE), JSON.stringify([{ id: "k1", name: "App do Pessoa2", hash: hashKey(KEY), created_at: "2026-10-23T10:00:00Z" }]));
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: "Redes", description: "", avatar_seed: "o", model: null, pinned: false, hidden: false } as never);
  const hidden = store.insert("bots", { name: "Interno", label: null, description: "", avatar_seed: "i", model: null, pinned: false, hidden: true } as never);
  const mine = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const shared = store.insert("conversations", { kind: "group", title: "Com colegas", bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  // A shared group with colleagues: only the remote store knows them; here, as the store would answer.
  (store as unknown as { sharedGroup: (id: string) => unknown }).sharedGroup = (id) => id === shared.id ? { conversation_id: id, owner_id: "u1", people: [], permissions: {} } : undefined;
  const run = (conversation_id: string, extra: Record<string, unknown> = {}) => store.insert("runs", {
    bot_id: bot.id, conversation_id, trigger_message_id: null, model: "auto", status: "done", intro: false, error: null, started_at: null, finished_at: null, ...extra,
  } as never);
  return { dir, store, bot, hidden, mine, shared, run };
}

async function serve(s: ReturnType<typeof setup>, secrets: Record<string, string> = {}) {
  const server = await startAppApi(s.store, "test", { dir: s.dir, port: 0, secrets: () => secrets, heartbeatMs: 50 });
  return { server, port: (server.address() as AddressInfo).port };
}

function get(port: number, path: string, o: { key?: string; method?: string; host?: string } = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: o.method ?? "GET", headers: { host: o.host ?? `127.0.0.1:${port}`, ...(o.key ? { authorization: `Bearer ${o.key}` } : {}) } }, (res) => {
      let raw = "";
      res.on("data", (c) => raw += c);
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: raw ? JSON.parse(raw) : null }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("only an app with a valid key gets in, only reading, only by this computer's names", async () => {
  const s = setup();
  const { server, port } = await serve(s);
  try {
    assert.equal((await get(port, "/v1/bots")).status, 401);
    assert.equal((await get(port, "/v1/bots", { key: "bk_errada" })).status, 401);
    assert.equal((await get(port, "/v1/bots", { key: KEY, method: "POST" })).status, 405);
    assert.equal((await get(port, "/v1/bots", { key: KEY, method: "DELETE" })).status, 405);
    assert.equal((await get(port, "/v1/bots", { key: KEY, host: "evil.example" })).status, 403, "DNS rebinding");
    const ok = await get(port, "/v1/bots", { key: KEY, host: `localhost:${port}` });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.bots.map((b: { name: string }) => b.name), ["Orion"], "hidden Bots stay out");
    const info = JSON.parse(readFileSync(join(s.dir, INFO_FILE), "utf8"));
    assert.equal(info.port, port);
  } finally { server.close(); }
});

test("revoking a key (the app removes its line) shuts it out at once", async () => {
  const s = setup();
  const { server, port } = await serve(s);
  try {
    assert.equal((await get(port, "/v1/bots", { key: KEY })).status, 200);
    writeFileSync(join(s.dir, KEYS_FILE), "[]");
    assert.equal((await get(port, "/v1/bots", { key: KEY })).status, 401);
  } finally { server.close(); }
});

test("memories and runs: shared groups, sealed values and saved keys stay out", async () => {
  const s = setup();
  const sharedRun = s.run(s.shared.id);
  const myRun = s.run(s.mine.id, { status: "error", error: "falhou com sk-live-123456789", cost_microusd: 25_000 });
  s.store.insert("memories", { bot_id: s.bot.id, kind: "preference", text: "Posta no X às 9h", source_run_id: myRun.id } as never);
  s.store.insert("memories", { bot_id: s.bot.id, kind: "fact", text: "Do grupo com colegas", source_run_id: sharedRun.id } as never);
  s.store.insert("memories", { bot_id: s.bot.id, kind: "fact", text: "e1:AAAA", source_run_id: null } as never);
  s.store.insert("messages", { conversation_id: s.mine.id, author_kind: "bot", author_bot_id: s.bot.id, kind: "widget", body: "Etapas", status: "done", client_id: null,
    payload: { plan: { run_id: myRun.id, steps: [{ text: "Curadoria", status: "completed" }, { text: "Postar", status: "in_progress" }], started_at: "x", finished_at: null, outcome: null } } } as never);
  const { server, port } = await serve(s, { "key:openai": "sk-live-123456789" });
  try {
    const mem = await get(port, `/v1/bots/${s.bot.id}/memories`, { key: KEY });
    assert.deepEqual(mem.body.memories.map((m: { text: string }) => m.text), ["Posta no X às 9h"]);
    assert.equal((await get(port, `/v1/bots/${s.hidden.id}/memories`, { key: KEY })).status, 404);
    const runs = await get(port, "/v1/runs", { key: KEY });
    assert.deepEqual(runs.body.runs.map((r: { id: string }) => r.id), [myRun.id], "the shared group's run stays out");
    const r = runs.body.runs[0];
    assert.equal(r.error, "falhou com «key:openai»");
    assert.equal(r.cost_usd, 0.025);
    assert.deepEqual(r.steps, [{ text: "Curadoria", status: "completed" }, { text: "Postar", status: "in_progress" }]);
  } finally { server.close(); }
});

test("the live stream sends changes as they happen and ends when the key is revoked", async () => {
  const s = setup();
  const { server, port } = await serve(s);
  try {
    const events: string[] = [];
    const ended = new Promise<void>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/v1/events", headers: { authorization: `Bearer ${KEY}` } }, (res) => {
        assert.equal(res.statusCode, 200);
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          for (const m of chunk.matchAll(/event: (\w+)\ndata: (.*)\n/g)) {
            events.push(m[1] === "memory" ? `memory:${JSON.parse(m[2]).text}` : m[1]);
            if (m[1] === "hello") {
              s.store.insert("memories", { bot_id: s.bot.id, kind: "fact", text: "Comprou uma moto", source_run_id: null } as never);
              s.run(s.shared.id, { status: "running" });
              setTimeout(() => writeFileSync(join(s.dir, KEYS_FILE), "[]"), 20);
            }
          }
        });
        res.on("end", resolve);
      });
      req.on("error", reject);
      req.end();
    });
    await ended;
    assert.deepEqual(events, ["hello", "memory:Comprou uma moto", "revoked"], "the shared group's run isn't sent");
  } finally { server.close(); }
});

test("a key is matched by its hash only", () => {
  const keys = [{ id: "k1", name: "A", hash: hashKey(KEY), created_at: "" }];
  assert.equal(appFor(KEY, keys)?.id, "k1");
  assert.equal(appFor(` ${KEY}\n`, keys)?.id, "k1");
  assert.equal(appFor("", keys), undefined);
  assert.equal(appFor(KEY.slice(0, -1), keys), undefined);
});
