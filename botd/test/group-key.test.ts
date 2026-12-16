// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The group's key (grupos com colegas): what's sealed with it opens with it alone, and it travels to a member
// sealed to the X25519 pair derived from their account key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { accountKeyPair, addGroupKey, forgetGroupKeys, newKey, open, openBytes, openGroupKey, openRow, sealBytes, sealGroupKey, sealRow, seal } from "../src/e2e.ts";

test("a group's text and files: g1 with the key's id, opened by whoever holds that key, whatever account key they have", () => {
  forgetGroupKeys();
  const g = addGroupKey(newKey()), mine = newKey(), hers = newKey();
  const s = seal(g, "oi, pessoal");
  assert.match(s, new RegExp(`^g1:${g.id}:`));
  assert.equal(open(mine, s), "oi, pessoal");
  assert.equal(open(hers, s), "oi, pessoal");
  assert.equal(open(null, s), "oi, pessoal", "no account key needed");
  assert.equal(seal(g, s), s, "already sealed with it");
  assert.notEqual(seal(mine, s).slice(0, 3), "g1:", "sealed with the account key, it's the account's");
  const row = sealRow(g, "messages", { body: "texto", payload: { a: 1, attachments: [{ file_id: "f" }] } });
  assert.deepEqual(openRow(mine, "messages", row), { body: "texto", payload: { a: 1, attachments: [{ file_id: "f" }] } });
  assert.deepEqual(Buffer.from(openBytes(null, sealBytes(g, Buffer.from("bytes")))!).toString(), "bytes");
  forgetGroupKeys();
  assert.equal(open(mine, s), null, "without the group's key: locked");
  assert.equal(openBytes(mine, sealBytes(g, Buffer.from("x"))), null);
});

test("the key reaches a member sealed to her account's pair; nobody else opens it", () => {
  const ana = newKey(), rui = newKey(), group = newKey();
  const pub = accountKeyPair(ana).publicKey;
  assert.equal(pub, accountKeyPair(ana).publicKey, "the same pair from the same account key (app and botd)");
  assert.equal(Buffer.from(pub, "base64").length, 32);
  const sealed = sealGroupKey(group, pub);
  assert.deepEqual(openGroupKey(ana, sealed), group);
  assert.equal(openGroupKey(rui, sealed), null);
  assert.equal(openGroupKey(ana, "lixo"), null);
});

test("the app's side (E2E.swift) and botd's match: made by Swift, opened here", () => {
  forgetGroupKeys();
  const acct = Buffer.alloc(32, 1), group = Buffer.alloc(32, 2);
  assert.equal(accountKeyPair(acct).publicKey, "ddL1xF1wAm6iXpHGKPRCK8RBy72oBOgXpw4yF4jqmnU=");
  const key = openGroupKey(acct, "bRKFErby6TbcG2blt/L8D0GzP8QUjndBEuEEz6erUhuHXNM1Zyqx4KaS/Z4ur2OBazcScD/PWffQxguPcbro4nNjqrHKuPWgZLv0gv3uphECRAW0gQERNU7a9v4=");
  assert.deepEqual(key, group);
  assert.equal(addGroupKey(key!).id, "75877bb41d393b5f");
  assert.equal(open(null, "g1:75877bb41d393b5f:DX5ftbl8wx2Ro5xgreGA5wx3Z1DJGA4RUG76BuCedrqBYku8"), "do Swift");
  assert.equal(Buffer.from(openBytes(null, Buffer.from("Qk9UU0cxNzU4NzdiYjQxZDM5M2I1ZsjdK21GY/fvRe6mKhEauHQS2aHe27QopzFVo4/P8STnW0bSBjVQQmB0dw==", "base64"))!).toString(), "bytes do Swift");
});
