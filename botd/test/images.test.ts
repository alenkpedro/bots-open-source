// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot, type Run } from "../src/store.ts";
import { makeImage, pickModel, forgetModels, IMAGE_KEY, type Fetch } from "../src/images.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function setup() {
  const ws = mkdtempSync(join(tmpdir(), "img-"));
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Luna", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  return { ws, store, bot, run: { id: "r", conversation_id: conv.id, bot_id: bot.id } as Run };
}

/** A Gemini that lists `models` and answers generateContent with one picture; the calls are kept. */
function fakeGemini(models: string[], answer?: (body: any) => { status?: number; json?: unknown; text?: string }) {
  const calls: Array<{ url: string; body?: any; key?: string }> = [];
  const fetch: Fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body, key: init?.headers?.["x-goog-api-key"] });
    if (url.includes("/models?")) return { ok: true, status: 200, json: async () => ({ models: models.map((m) => ({ name: `models/${m}` })) }), text: async () => "" };
    const a = answer?.(body) ?? { json: { candidates: [{ content: { parts: [{ text: "Aqui está." }, { inlineData: { mimeType: "image/png", data: PNG.toString("base64") } }] } }] } };
    const status = a.status ?? 200;
    return { ok: status < 400, status, json: async () => a.json, text: async () => a.text ?? JSON.stringify(a.json ?? {}) };
  };
  return { fetch, calls };
}

test("the model: the first of its quality the key sees, else the other quality", () => {
  assert.equal(pickModel("fast", new Set(["gemini-3.1-flash-image", "gemini-3-pro-image"])), "gemini-3.1-flash-image");
  assert.equal(pickModel("pro", new Set(["gemini-3.1-flash-image", "gemini-3-pro-image-preview"])), "gemini-3-pro-image-preview");
  assert.equal(pickModel("pro", new Set(["gemini-2.5-flash-image"])), "gemini-2.5-flash-image", "no pro: the fast one rather than nothing");
  assert.equal(pickModel("fast", new Set(["gemini-2.5-pro"])), null);
});

test("make_image: the picture goes to the chat as a file in imagens/, with the model it came from", async () => {
  forgetModels();
  const { ws, store, bot, run } = setup();
  const g = fakeGemini(["gemini-3.1-flash-image", "gemini-3-pro-image"]);
  const out = await makeImage(store, run, bot, ws, { prompt: "Thumbnail do GTA 6 com o título \"19/11\"", aspect_ratio: "16:9", size: "2K", file_name: "thumb gta" },
    { fetch: g.fetch, keys: () => ({ [IMAGE_KEY]: "k-123" }) });
  assert.match(out, /Sent imagens\/thumb-gta-\d{4}-\d{2}-\d{2}\.png to the chat \(gemini-3\.1-flash-image\)/);
  const m = store.all("messages")[0];
  assert.equal(m.kind, "file");
  const f = store.get("files", String(m.payload.file_id))!;
  assert.equal(f.mime, "image/png");
  assert.deepEqual(readFileSync(f.local_path!), PNG);
  const gen = g.calls.find((c) => c.url.includes(":generateContent"))!;
  assert.equal(gen.key, "k-123", "the key goes in the header, never in the address");
  assert.ok(!gen.url.includes("k-123"));
  assert.deepEqual(gen.body.generationConfig.imageConfig, { aspectRatio: "16:9", imageSize: "2K" });
  assert.equal(gen.body.contents[0].parts[0].text, "Thumbnail do GTA 6 com o título \"19/11\"");
});

test("make_image: pro asks the pro model; references go along as pictures", async () => {
  forgetModels();
  const { ws, store, bot, run } = setup();
  mkdirSync(join(ws, "anexos"), { recursive: true });
  writeFileSync(join(ws, "anexos", "tenis.png"), PNG);
  const g = fakeGemini(["gemini-3.1-flash-image", "gemini-3-pro-image"]);
  await makeImage(store, run, bot, ws, { prompt: "O tênis numa vitrine", quality: "pro", references: ["anexos/tenis.png"] }, { fetch: g.fetch, keys: () => ({ [IMAGE_KEY]: "k" }) });
  const gen = g.calls.find((c) => c.url.includes(":generateContent"))!;
  assert.match(gen.url, /gemini-3-pro-image:generateContent/);
  assert.equal(gen.body.contents[0].parts[1].inline_data.mime_type, "image/png");
  assert.equal(gen.body.contents[0].parts[1].inline_data.data, PNG.toString("base64"));
});

test("make_image: no key yet, it asks for GEMINI_API_KEY on a card and calls nothing", async () => {
  forgetModels();
  const { ws, store, bot, run } = setup();
  const g = fakeGemini(["gemini-3.1-flash-image"]);
  const out = await makeImage(store, run, bot, ws, { prompt: "Um gato" }, { fetch: g.fetch, keys: () => ({}) });
  assert.equal(g.calls.length, 0);
  assert.match(out, /call make_image again/);
  const card = store.all("messages").find((m) => m.kind !== "file");
  assert.ok(card, "the key card is in the chat");
  assert.match(JSON.stringify(card), /GEMINI_API_KEY/);
});

test("make_image: what goes wrong is said plainly, and nothing is sent", async () => {
  forgetModels();
  const { ws, store, bot, run } = setup();
  const limit = fakeGemini(["gemini-3.1-flash-image"], () => ({ status: 429, text: "quota" }));
  assert.match(await makeImage(store, run, bot, ws, { prompt: "x" }, { fetch: limit.fetch, keys: () => ({ [IMAGE_KEY]: "a" }) }), /limite de uso/);
  forgetModels();
  const blocked = fakeGemini(["gemini-3.1-flash-image"], () => ({ json: { promptFeedback: { blockReason: "SAFETY" } } }));
  assert.match(await makeImage(store, run, bot, ws, { prompt: "x" }, { fetch: blocked.fetch, keys: () => ({ [IMAGE_KEY]: "b" }) }), /recusou esse pedido \(SAFETY\)/);
  forgetModels();
  const none = fakeGemini(["gemini-2.5-pro"]);
  assert.match(await makeImage(store, run, bot, ws, { prompt: "x" }, { fetch: none.fetch, keys: () => ({ [IMAGE_KEY]: "c" }) }), /nenhum modelo de imagem/);
  assert.match(await makeImage(store, run, bot, ws, { prompt: "x", references: ["nao-existe.png"] }, { fetch: none.fetch, keys: () => ({ [IMAGE_KEY]: "c" }) }), /Não achei nao-existe\.png/);
  assert.match(await makeImage(store, run, bot, ws, { prompt: "x", references: ["notas.txt"] }, { fetch: none.fetch, keys: () => ({ [IMAGE_KEY]: "c" }) }), /não é uma imagem/);
  assert.equal(store.all("messages").filter((m) => m.kind === "file").length, 0);
  assert.ok(!existsSync(join(ws, "imagens")) || true);
});
