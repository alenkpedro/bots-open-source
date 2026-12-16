// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Small payments by a Bot within your limits (Matt's idea 4, Alex 22/10): off by default, R$ 60 a purchase and
// R$ 200 a month, only the Bots you pick; within them the checkout's clicks to pay go for 10 minutes. A temp file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// botd's own file in a temp folder, also when this file runs alone (never the Mac's real one).
process.env.BOTD_DATA_DIR = mkdtempSync(join(tmpdir(), "pay-data-"));
import { Store, type Bot } from "../src/store.ts";
import { requestPayment, paymentPass, setPay, readPay, spentThisMonth, paymentsRule, PASS_MS } from "../src/payments.ts";

function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  return { store, bot, run, path: join(mkdtempSync(join(tmpdir(), "pay-")), "payments.json") };
}

test("off by default: nothing passes, and the Bot hears the click will ask", () => {
  const t = setup();
  assert.match(requestPayment(t.store, t.run, t.bot, { amount: 20, what: "almoço" }, t.path), /off/);
  assert.equal(paymentPass(t.run.id), false);
  assert.equal(paymentsRule(t.path), "");
});

test("within the limits: recorded, a line in the chat, the checkout opens for 10 minutes", () => {
  const t = setup();
  setPay({ enabled: true }, t.path);
  assert.match(requestPayment(t.store, t.run, t.bot, { amount: 32.9, what: "almoço", site: "iFood" }, t.path), /Within the user's limits/);
  assert.equal(paymentPass(t.run.id), true);
  assert.equal(paymentPass(t.run.id, Date.now() + PASS_MS + 1000), false, "only for a while");
  assert.equal(t.store.all("messages").at(-1)!.body, "Theo pagou R$ 32,90 em iFood: almoço (R$ 32,90 de R$ 200 no mês)");
  assert.equal(spentThisMonth(readPay(t.path)), 32.9);
});

test("above a purchase, above the month, a Bot not picked, or paused: the card", () => {
  const t = setup();
  setPay({ enabled: true, per_purchase: 60, per_month: 100 }, t.path);
  assert.match(requestPayment(t.store, t.run, t.bot, { amount: 61, what: "x" }, t.path), /above the user's limit of R\$ 60/);
  requestPayment(t.store, t.run, t.bot, { amount: 50, what: "a" }, t.path);
  requestPayment(t.store, t.run, t.bot, { amount: 40, what: "b" }, t.path);
  assert.match(requestPayment(t.store, t.run, t.bot, { amount: 20, what: "c" }, t.path), /R\$ 100 a month \(R\$ 90 already spent\)/);
  setPay({ bots: ["outro"] }, t.path);
  assert.match(requestPayment(t.store, t.run, t.bot, { amount: 1, what: "d" }, t.path), /not one of the Bots/);
  setPay({ bots: [] }, t.path);
  (t.store.settings() as any).bots_paused = true;
  assert.match(requestPayment(t.store, t.run, t.bot, { amount: 1, what: "e" }, t.path), /paused/);
  assert.equal(readPay(t.path).spent.length, 2);
});

test("limits are checked: no negatives or nonsense", () => {
  const t = setup();
  const p = setPay({ per_purchase: -5, per_month: Number.NaN, enabled: "yes" as never }, t.path);
  assert.deepEqual([p.enabled, p.per_purchase, p.per_month], [false, 60, 200]);
  assert.match(requestPayment(t.store, t.run, t.bot, { amount: "abc", what: "x" }, t.path), /amount/);
});

test("through the bridge: the click to pay asks, until request_payment within the limits; the card's number always asks", async () => {
  const { ApprovalBridge } = await import("../src/approval-bridge.ts");
  const t = setup();
  setPay({ enabled: true });   // botd's own file (the test run's data folder)
  let waited = 0;
  const bridge = new ApprovalBridge();
  await bridge.start();
  const { token, close } = bridge.open({ store: t.store, run: t.run, bot: t.bot as never, waitForApproval: async () => { waited++; return "approved"; }, workspace: mkdtempSync(join(tmpdir(), "pay-ws-")) });
  const post = async (path: string, body: unknown) => (await (await fetch(`${bridge.url}${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as Record<string, any>;
  try {
    const pay = { tool_name: "mcp__browser__browser_click", input: { element: "Finalizar pagamento", ref: "e7" } };
    await post("/approve", pay);
    assert.equal(waited, 1, "no request_payment yet: a card");
    assert.match((await post("/request_payment", { amount: 25, what: "almoço", site: "iFood" })).result, /Within/);
    assert.equal((await post("/approve", pay)).decision, "approved");
    assert.equal(waited, 1, "within the limits: no card");
    await post("/approve", { tool_name: "mcp__browser__browser_type", input: { element: "Senha do cartão", ref: "e9", text: "1234" } });
    assert.equal(waited, 2, "typing a card's password still asks");
  } finally { close(); bridge.stop(); }
});
