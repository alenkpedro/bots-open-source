// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Meus dados › Contatos: my_contact gives the Bot the details it may use (in a Keychain in memory here, never
// the real one), only to the Bots allowed, the CPF only when asked for by name, and one line when nothing is kept.
import { test } from "node:test";
import assert from "node:assert/strict";

const { myContact, memoryContactVault, encodeContact, decodeContact, contactMayUse, defaultContactVault, addressLine } = await import("../src/contact-info.ts");
const { handleRpc } = await import("../src/mcp-protocol.ts");

const pedro = {
  name: "Pedro Alencar", email: "pedro@exemplo.com", phone: "+55 11 99999-0000",
  address: { street: "Rua das Flores", number: "123", complement: "apto 4", district: "Centro", city: "São Paulo", state: "SP", zip: "01000-000" },
  cpf: "123.456.789-09", allowed: "all" as const,
};
const parsed = (s: string) => JSON.parse(/: (\{.*\})/.exec(s)![1]);

test("tests never touch the real Keychain", () => {
  assert.equal(defaultContactVault(), null);
});

test("saved and read back whole, accents included", async () => {
  const vault = memoryContactVault();
  assert.equal(await vault.save(pedro), true);
  assert.deepEqual(await vault.read(), pedro);
  // What the app writes in the item's data: base64 of the JSON.
  assert.deepEqual(decodeContact(encodeContact(pedro)), pedro);
  assert.equal(decodeContact("não é base64 de json"), null);
  // An old item without allowed: every Bot.
  assert.equal(decodeContact(Buffer.from(JSON.stringify({ name: "X" })).toString("base64"))!.allowed, "all");
});

test("my_contact gives what's kept, the address in parts and in one line, never the CPF unasked", async () => {
  const out = await myContact("bot-1", {}, memoryContactVault(pedro));
  const got = parsed(out);
  assert.equal(got.name, "Pedro Alencar");
  assert.equal(got.email, "pedro@exemplo.com");
  assert.equal(got.phone, "+55 11 99999-0000");
  assert.equal(got.address.city, "São Paulo");
  assert.equal(got.address.one_line, "Rua das Flores, 123, apto 4 - Centro - São Paulo/SP - CEP 01000-000");
  assert.equal(got.cpf, undefined);
  assert.doesNotMatch(out, /123\.456\.789-09/);
});

test("the CPF goes only when the Bot lists it", async () => {
  const out = await myContact("bot-1", { fields: ["cpf"] }, memoryContactVault(pedro));
  assert.deepEqual(parsed(out), { cpf: "123.456.789-09" });
  const some = parsed(await myContact("bot-1", { fields: ["name", "email", "nonsense"] }, memoryContactVault(pedro)));
  assert.deepEqual(some, { name: "Pedro Alencar", email: "pedro@exemplo.com" });
});

test("only the Bots allowed may use it", async () => {
  const vault = memoryContactVault({ ...pedro, allowed: ["bot-1"] });
  assert.equal(contactMayUse((await vault.read())!, "bot-1"), true);
  assert.match(await myContact("bot-1", {}, vault), /Pedro Alencar/);
  const no = await myContact("bot-2", { fields: ["cpf"] }, vault);
  assert.match(no, /hasn't let you use/);
  assert.doesNotMatch(no, /Alex|123\.456/);
  assert.doesNotMatch(await myContact("bot-2", {}, memoryContactVault({ ...pedro, allowed: [] })), /Alex/);
});

test("nothing kept: one line telling the Bot to ask or go on", async () => {
  for (const vault of [memoryContactVault(), null]) {
    const out = await myContact("bot-1", {}, vault);
    assert.match(out, /ask them/);
    assert.equal(out.split("\n").length, 1);
  }
  // Kept, but not what the form needs.
  const partial = memoryContactVault({ name: "Alex", allowed: "all" });
  assert.match(await myContact("bot-1", { fields: ["cpf"] }, partial), /hasn't saved cpf/);
  const out = await myContact("bot-1", {}, partial);
  assert.deepEqual(parsed(out), { name: "Alex" });
  assert.match(out, /Not saved: email, phone, address/);
});

test("the address on one line skips what's empty", () => {
  assert.equal(addressLine({ city: "Curitiba", state: "PR" }), "Curitiba/PR");
  assert.equal(addressLine({ street: "Rua das Flores", number: "10", zip: "80000-000" }), "Rua das Flores, 10 - CEP 80000-000");
});

test("listed for CLI engines and answered on botd's bridge", async () => {
  const called: string[] = [];
  const post = async (path: string) => { called.push(path); return { ok: true, body: { result: "ok" } }; };
  const list = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { post, limited: true, google: [] }) as any;
  assert.ok(list.result.tools.some((t: { name: string }) => t.name === "my_contact"));
  await handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "my_contact", arguments: { fields: ["cpf"] } } }, { post, limited: true, google: [] });
  assert.deepEqual(called, ["/my_contact"]);
});

test("Contatos on the iPhone: read without the CPF (its last digits only), change through the private channel", async () => {
  const { startSecretRelay } = await import("../src/secret-relay.ts");
  const { memoryContactVault } = await import("../src/contact-info.ts");
  const vault = memoryContactVault({ name: "Alex", cpf: "123.456.789-09", allowed: "all" });
  const sent: [string, any][] = [];
  let fn: (e: string, p: Record<string, unknown>) => void = () => {};
  startSecretRelay((f) => { fn = f; return { send: async (e: string, p: any) => { sent.push([e, p]); } } as any }, (v) => v,
    undefined, undefined, undefined, undefined, undefined, undefined, () => vault);
  fn("contact_get", { nonce: "1" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.at(-1)![1].contact.name, "Alex");
  assert.equal(sent.at(-1)![1].contact.cpf_end, "09");
  assert.ok(!JSON.stringify(sent.at(-1)).includes("123.456"), "the CPF never goes whole");
  fn("contact_set", { nonce: "2", value: JSON.stringify({ phone: "(11) 99999-0000", allowed: ["b1"] }) });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(vault.kept?.phone, "(11) 99999-0000");
  assert.equal(vault.kept?.cpf, "123.456.789-09", "kept: the phone didn't send it");
  assert.deepEqual(vault.kept?.allowed, ["b1"]);
  fn("contact_set", { nonce: "3", value: "{nope" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.at(-1)![0], "failed");
});
