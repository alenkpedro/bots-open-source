// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { providerToken, payload, preference, oneTap, isDangerous } from "../../supabase/functions/push/apns.ts";

test("APNs provider token: ES256, signed with the .p8 key, kid and team inside", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const p8 = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const jwt = await providerToken(p8, "ABC123DEFG", "TEAM123456", 1_800_000_000);
  const [h, b, s] = jwt.split(".");
  const dec = (x: string) => JSON.parse(Buffer.from(x, "base64url").toString());
  assert.deepEqual(dec(h), { alg: "ES256", kid: "ABC123DEFG" });
  assert.deepEqual(dec(b), { iss: "TEAM123456", iat: 1_800_000_000 });
  assert.ok(verify("sha256", Buffer.from(`${h}.${b}`), { key: publicKey.export({ type: "spki", format: "pem" }), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
});

test("push payload: the app's words, thread per conversation, markdown out", () => {
  const p = payload({ id: "m1", conversation_id: "c1", kind: "question", body: "**Posso** comprar?" }, "Lupa");
  assert.equal(p.aps.alert.title, "Lupa tem uma pergunta");
  assert.equal(p.aps.alert.body, "Posso comprar?");
  assert.equal(p.aps["thread-id"], "c1");
  assert.equal(p.conversation_id, "c1");
  assert.equal(preference("approval"), "notify_approvals");
  assert.equal(preference("text"), "notify_results");
});

test("a sealed message says only who, not what", () => {
  const p = payload({ id: "m2", conversation_id: "c1", kind: "text", body: "e1:QUJD" }, "Orion");
  assert.equal(p.aps.alert.title, "Orion");
  assert.equal(p.aps.alert.body, "Toque para ler.");
});

test("a request: Permitir / Negar on the notification only for a plain Bots action", () => {
  const step = { kind: "step", summary: "Abrir a planilha", payload: { tool: "mcp__google__sheets_read", command: "planilha de vendas" } };
  assert.equal(oneTap(step, "Abrir a planilha"), true);
  // A command on the Mac, or what deletes or pays: seen whole in the app first.
  assert.equal(oneTap({ kind: "shell", summary: "Listar", payload: { command: "ls" } }, "Listar"), false);
  assert.equal(oneTap({ kind: "step", summary: "x", payload: { tool: "Bash", command: "ls" } }, "x"), false);
  assert.equal(oneTap({ kind: "step", summary: "Apagar o evento", payload: { tool: "mcp__google__calendar_delete" } }, "Apagar o evento"), false);
  // Sealed: the server can't tell.
  assert.equal(oneTap({ kind: "step", summary: "e1:QUJD", payload: { e1: "QUJD" } }, "e1:QUJD"), false);
  assert.ok(isDangerous("cd x && /bin/rm -rf y", ""));
  assert.ok(isDangerous("python3 -c 'print(1)'", ""));
  assert.ok(!isDangerous("ls -la", "Ver a pasta"));

  const allow = payload({ id: "m3", conversation_id: "c1", kind: "approval", body: "Abrir a planilha", approval_id: "a1", one_tap: true }, "Lupa");
  assert.equal(allow.aps.category, "bots.approve");
  assert.equal(allow.approval_id, "a1");
  assert.equal(allow.aps.alert.title, "Lupa precisa da sua aprovação");
  const open = payload({ id: "m4", conversation_id: "c1", kind: "approval", body: "Rodar ls", approval_id: "a2", one_tap: false }, "Lupa");
  assert.equal(open.aps.category, "bots.approve.open");
  // No approval row linked: no buttons that couldn't answer it.
  assert.equal(payload({ id: "m5", conversation_id: "c1", kind: "approval", body: "x" }, "Lupa").aps.category, undefined);
});
