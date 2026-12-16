// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import { sendBark, barkConfig } from "../src/bark.ts";

const notice = { botName: "Léo", kind: "question", body: "Posso mandar a lista para o Kirk?", conversationId: "c1" };

test("without an encryption key, Bark gets who and what, never the text", async () => {
  let sent: any;
  const f = (async (_u: string, init: any) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ code: 200 })); }) as typeof fetch;
  assert.equal(await sendBark(notice, { key: "dev" }, f), null);
  assert.equal(sent.device_key, "dev");
  assert.equal(sent.body, "Léo tem uma pergunta.");
  assert.equal(sent.url, "bots-app://conversa/c1");
  assert.equal(sent.level, "timeSensitive");
  assert.ok(!JSON.stringify(sent).includes("Kirk"));
});

test("with a key, the text goes encrypted (AES-128-CBC)", async () => {
  let sent: any;
  const f = (async (u: string, init: any) => { assert.equal(u, "https://bark.example/push"); sent = JSON.parse(init.body); return new Response("{}"); }) as typeof fetch;
  const key = "0123456789abcdef";
  assert.equal(await sendBark(notice, { key: "dev", server: "https://bark.example/", encrypt_key: key }, f), null);
  assert.ok(!sent.body && sent.ciphertext && sent.iv);
  const d = createDecipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(sent.iv));
  const plain = JSON.parse(Buffer.concat([d.update(Buffer.from(sent.ciphertext, "base64")), d.final()]).toString());
  assert.match(plain.body, /Kirk/);
});

test("the config comes from the secrets file", () => {
  assert.equal(barkConfig({}), null);
  assert.deepEqual(barkConfig({ bark: JSON.stringify({ key: "k" }) }), { key: "k" });
});
