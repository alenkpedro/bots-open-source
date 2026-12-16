// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// asaas-mcp.ts against a pretend Asaas API on this computer: the key in its header, filters in the
// query, reads marked read-only, and Asaas' own error words. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Store } from "../src/store.ts";
import { connectorSetup } from "../src/connectors.ts";

test("Asaas: reads and charges through its API, with the key only in the header", async () => {
  const seen: { method?: string; url?: string; key?: string; body: string }[] = [];
  const asaas = createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    seen.push({ method: req.method, url: req.url, key: String(req.headers.access_token), body });
    res.writeHead(req.url?.startsWith("/v3/payments/pay_x") ? 400 : 200, { "content-type": "application/json" });
    if (req.url?.startsWith("/v3/payments/pay_x")) return res.end(JSON.stringify({ errors: [{ code: "invalid", description: "Cobrança inexistente." }] }));
    res.end(JSON.stringify(req.url === "/v3/finance/balance" ? { balance: 1234.5 } : { id: "pay_1", ok: true }));
  });
  await new Promise<void>((r) => asaas.listen(0, "127.0.0.1", r));
  const port = (asaas.address() as { port: number }).port;
  const child = spawn(process.execPath, [join(import.meta.dirname, "..", "src", "asaas-mcp.ts")], {
    env: { ...process.env, ASAAS_API_KEY: "$aact_hmlg_teste", ASAAS_API_URL: `http://127.0.0.1:${port}/v3` }, stdio: ["pipe", "pipe", "inherit"],
  });
  const answers = new Map<number, (v: any) => void>();
  createInterface({ input: child.stdout }).on("line", (l) => { const m = JSON.parse(l); answers.get(m.id)?.(m); });
  let n = 0;
  const rpc = (method: string, params: unknown = {}) => new Promise<any>((done) => { answers.set(++n, done); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  const call = async (name: string, args: unknown = {}) => (await rpc("tools/call", { name, arguments: args })).result;
  try {
    const tools = (await rpc("tools/list")).result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
    assert.ok(tools.find((t) => t.name === "get_balance")?.annotations?.readOnlyHint);
    assert.equal(tools.find((t) => t.name === "create_payment")?.annotations, undefined, "a charge isn't a read");
    assert.ok(!tools.some((t) => /transfer|refund/.test(t.name)), "no money leaves the account from here");

    assert.equal((await call("get_balance")).content[0].text, '{"balance":1234.5}');
    await call("list_payments", { status: "OVERDUE", dueDateFrom: "2026-10-01" });
    assert.equal(seen.at(-1)!.url, "/v3/payments?status=OVERDUE&dueDate%5Bge%5D=2026-10-01");
    await call("create_payment", { customer: "cus_1", billingType: "PIX", value: 50, dueDate: "2026-11-01" });
    assert.deepEqual([seen.at(-1)!.method, JSON.parse(seen.at(-1)!.body).value], ["POST", 50]);
    assert.ok(seen.every((s) => s.key === "$aact_hmlg_teste"));

    const bad = await call("get_payment", { id: "pay_x" });
    assert.deepEqual([bad.isError, bad.content[0].text], [true, "Cobrança inexistente."]);
    assert.equal((await call("get_payment", { id: "../customers" })).content[0].text, "invalid id");
  } finally {
    child.kill();
    asaas.close();
  }
});

test("a connected Asaas becomes botd's own server, with the key in its environment", () => {
  const store = new Store(null);
  const c = store.insert("connectors", { kind: "mcp", provider: "asaas", url: null, status: "connected", approval: "auto", catalog_id: "asaas", display_name: "Asaas",
    config: { transport: "stdio", builtin: "asaas", secret: { as: "env", name: "ASAAS_API_KEY" } } } as never) as { id: string };
  const setup = connectorSetup(store, { [c.id]: "$aact_prod_x" });
  const server = setup.servers.c_asaas as { command: string; args: string[]; env: Record<string, string> };
  assert.equal(server.command, process.execPath);
  assert.match(server.args[0], /asaas-mcp\.ts$/);
  assert.deepEqual(server.env, { ASAAS_API_KEY: "$aact_prod_x" });
  assert.deepEqual(setup.smart, ["c_asaas"], "reads run on their own; charges ask");
});
