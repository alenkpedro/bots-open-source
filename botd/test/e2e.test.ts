// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// End-to-end encryption: the database only sees "e1:…"; the right key reads it back, any other doesn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newKey, seal, open, sealRow, openRow, needsSealing, sealBytes, openBytes, recoveryCode, keyFromRecoveryCode, keyMatches, CHECK_TEXT, LOCKED, isSealed } from "../src/e2e.ts";

test("text: sealed, read back with the key, refused with another", () => {
  const k = newKey();
  const s = seal(k, "Pessoa2, já estou logado no Reddit 🎬");
  assert.ok(isSealed(s));
  assert.ok(!s.includes("Reddit"));
  assert.equal(open(k, s), "Pessoa2, já estou logado no Reddit 🎬");
  assert.equal(open(newKey(), s), null);
  assert.equal(open(null, s), null);
  assert.equal(open(k, "texto antigo"), "texto antigo", "history written before encryption still reads");
  assert.notEqual(seal(k, "igual"), seal(k, "igual"), "same text, different bytes");
  assert.equal(seal(k, ""), "");
});

test("rows: content sealed, structure readable, attachments keep their ids", () => {
  const k = newKey();
  const row = { id: "m1", conversation_id: "c1", author_kind: "user", kind: "text", status: "done", body: "segredo",
    payload: { attachments: [{ file_id: "f1", name: "contrato.pdf" }], reply_to: "m0" } };
  const sealed = sealRow(k, "messages", row) as any;
  assert.equal(sealed.id, "m1"); assert.equal(sealed.kind, "text"); assert.equal(sealed.status, "done");
  assert.ok(isSealed(sealed.body));
  assert.deepEqual(sealed.payload.attachments, [{ file_id: "f1" }]);
  assert.ok(!JSON.stringify(sealed).includes("contrato") && !JSON.stringify(sealed).includes("segredo"));
  assert.deepEqual(openRow(k, "messages", sealed), row);
  assert.equal((openRow(null, "messages", sealed) as any).body, LOCKED);
  assert.ok(needsSealing("messages", row));
  assert.ok(!needsSealing("messages", sealed));
  assert.deepEqual(sealRow(k, "messages", { payload: {} }), { payload: {} });
  assert.deepEqual(sealRow(null, "messages", row), row, "no key: nothing changes");
  const q = sealRow(k, "questions", { prompt: "Qual?", options: ["a", "b"], answer: null }) as any;
  assert.deepEqual(openRow(k, "questions", q), { prompt: "Qual?", options: ["a", "b"], answer: null });
});

test("files: sealed bytes, plain files pass through", () => {
  const k = newKey();
  const bytes = new TextEncoder().encode("%PDF-1.7 conteúdo");
  const s = sealBytes(k, bytes);
  assert.deepEqual(Buffer.from(openBytes(k, s)!), Buffer.from(bytes));
  assert.equal(openBytes(newKey(), s), null);
  assert.deepEqual(openBytes(k, bytes), bytes);
});

test("recovery code: round trip, typos caught, look-alikes forgiven", () => {
  const k = newKey();
  const code = recoveryCode(k);
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){13}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.deepEqual(keyFromRecoveryCode(code), k);
  assert.deepEqual(keyFromRecoveryCode(code.toLowerCase().replace(/-/g, " ")), k);
  const typo = (code[0] === "A" ? "B" : "A") + code.slice(1);
  assert.equal(keyFromRecoveryCode(typo), null);
  assert.equal(keyFromRecoveryCode("curto"), null);
});

test("check value tells the right key from a wrong one", () => {
  const k = newKey();
  const check = seal(k, CHECK_TEXT);
  assert.ok(keyMatches(k, check));
  assert.ok(!keyMatches(newKey(), check));
});

// The same sealed value the Swift side must read (BotMacTests, testE2EReadsBotdFormat).
export const VECTOR = { key: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=", text: "Olá, Bots! 🔒" };
test("fixed vector (shared with the Swift tests)", () => {
  const k = Buffer.from(VECTOR.key, "base64");
  const s = seal(k, VECTOR.text);
  assert.equal(open(k, s), VECTOR.text);
  assert.equal(recoveryCode(k), recoveryCode(Buffer.from(VECTOR.key, "base64")));
  console.log("vector sealed:", s, "code:", recoveryCode(k));
});

test("stored files lose their names when encrypted", async () => {
  const { nameless } = await import("../src/supabase-store.ts");
  const p = nameless("bot/1234-Fatura_Bradesco_out-2026.xlsx");
  assert.match(p, /^bot\/[0-9a-f-]{36}\.xlsx$/);
  assert.ok(!p.includes("Fatura"));
  assert.match(nameless("semextensao"), /^[0-9a-f-]{36}$/);
});

test("a Bot's brain choice: engine and model", async () => {
  const { splitChoice } = await import("../src/engines.ts");
  assert.deepEqual(splitChoice("cli:claude#opus"), { engine: "cli:claude", model: "opus", account: null });
  assert.deepEqual(splitChoice("cli:antigravity#gemini-3.8-flash-low"), { engine: "cli:antigravity", model: "gemini-3.8-flash-low", account: null });
  assert.deepEqual(splitChoice("cli:codex"), { engine: "cli:codex", model: null, account: null });
  assert.deepEqual(splitChoice(null), { engine: null, model: null, account: null });
});
