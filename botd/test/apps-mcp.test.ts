// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// apps-mcp.ts: the connected apps for engines that can't ask (Codex, OpenCode, Grok, Cursor), with a
// pretend botd (its /apps and /approve) and a pretend app server. No network, no real engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { stdioLaunch } from "../src/connectors.ts";

const APP = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
rl.on("line", (l) => {
  const m = JSON.parse(l);
  if (m.method === "initialize") say({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } } });
  if (m.method === "tools/list") say({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "charge", description: "Cria uma cobrança", inputSchema: { type: "object" } }] } });
  if (m.method === "tools/call") say({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "ok " + process.env.APP_TOKEN + " " + JSON.stringify(m.params) }] } });
});`;

test("an app that asks reaches the engine through one server, with botd's card before each use", async () => {
  const app = join(mkdtempSync(join(tmpdir(), "apps-mcp-")), "app.cjs");
  writeFileSync(app, APP);
  const asked: unknown[] = [];
  let answer = "rejected";
  const bridge = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    assert.equal(req.headers.authorization, "Bearer turn-token");
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url === "/apps") return res.end(JSON.stringify({ servers: { c_asaas: { command: process.execPath, args: [app], env: { APP_TOKEN: "segredo" } } }, free: [], names: { c_asaas: "Asaas" } }));
    asked.push(JSON.parse(raw));
    res.end(JSON.stringify({ decision: answer, message: "Você não deixou." }));
  });
  await new Promise<void>((r) => bridge.listen(0, "127.0.0.1", r));
  const port = (bridge.address() as { port: number }).port;
  const child = spawn(process.execPath, [join(import.meta.dirname, "..", "src", "apps-mcp.ts")], {
    env: { ...process.env, BOTD_BRIDGE_URL: `http://127.0.0.1:${port}`, BOTD_APPROVE_TOKEN: "turn-token" }, stdio: ["pipe", "pipe", "inherit"],
  });
  const answers = new Map<number, (v: any) => void>();
  createInterface({ input: child.stdout }).on("line", (l) => { const m = JSON.parse(l); answers.get(m.id)?.(m); });
  let id = 0;
  const rpc = (method: string, params: unknown = {}) => new Promise<any>((done) => { answers.set(++id, done); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  try {
    await rpc("initialize");
    const { result: list } = await rpc("tools/list");
    assert.deepEqual(list.tools.map((t: { name: string; description: string }) => [t.name, t.description]), [["c_asaas__charge", "[Asaas] Cria uma cobrança"]]);

    const no = await rpc("tools/call", { name: "c_asaas__charge", arguments: { value: 10 } });
    assert.equal(no.result.isError, true);
    assert.match(no.result.content[0].text, /não deixou/);
    assert.deepEqual(asked, [{ tool_name: "mcp__c_asaas__charge", input: { value: 10 } }], "the card names the app's tool as Claude Code would");

    answer = "approved";
    const yes = await rpc("tools/call", { name: "c_asaas__charge", arguments: { value: 10 } });
    assert.equal(yes.result.content[0].text, 'ok segredo {"name":"charge","arguments":{"value":10}}', "the app gets its own token and the call");
  } finally {
    child.kill();
    bridge.close();
  }
});

test("npx on a computer without Node goes through the npm next to the app's Node", () => {
  const dir = mkdtempSync(join(tmpdir(), "apps-node-"));
  const cli = join(dir, "node_modules", "npm", "bin", "npx-cli.js");
  mkdirSync(join(dir, "node_modules", "npm", "bin"), { recursive: true });
  writeFileSync(cli, "");
  const before = process.env.BOTD_NODE;
  process.env.BOTD_NODE = join(dir, "node.exe");
  try {
    const l = stdioLaunch("npx", ["-y", "pkg"], { TOKEN: "t" });
    assert.equal(l.command, join(dir, "node.exe"));
    assert.deepEqual(l.args, [cli, "-y", "pkg"]);
    assert.equal(l.env?.TOKEN, "t");
    const path = Object.entries(l.env ?? {}).find(([k]) => k.toUpperCase() === "PATH")?.[1] ?? "";
    assert.ok(path.startsWith(dir), "the package's own program finds this Node");
    assert.deepEqual(stdioLaunch("/usr/local/bin/cua-driver", ["mcp"]), { command: "/usr/local/bin/cua-driver", args: ["mcp"] });
  } finally {
    if (before === undefined) delete process.env.BOTD_NODE; else process.env.BOTD_NODE = before;
  }
});

test("on the Bots' computer (OpenCode) an app that asks comes through this Mac's /apps-mcp, with the card first (n8n, a tester, 29/10)", async () => {
  const { ApprovalBridge } = await import("../src/approval-bridge.ts");
  const { Store } = await import("../src/store.ts");
  const app = join(mkdtempSync(join(tmpdir(), "apps-vm-")), "app.cjs");
  writeFileSync(app, APP);
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Bia", label: null, description: "" } as never) as { id: string };
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as { id: string };
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never);
  store.insert("connectors", { kind: "mcp", provider: "n8n", url: null, status: "connected", approval: "ask", catalog_id: "n8n", display_name: "n8n",
    config: { transport: "stdio", command: process.execPath, args: [app] } } as never);
  const bridge = new ApprovalBridge();
  await bridge.start();
  const { token, close } = bridge.open({ store, run, bot, waitForApproval: async () => "approved" } as never);
  let id = 0;
  const rpc = async (method: string, params: unknown = {}) => ((await (await fetch(`${bridge.url}/apps-mcp`, { method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) })).json()) as any).result;
  try {
    await rpc("initialize");
    assert.deepEqual((await rpc("tools/list")).tools.map((t: { name: string }) => t.name), ["c_n8n__charge"]);
    const yes = await rpc("tools/call", { name: "c_n8n__charge", arguments: { value: 10 } });
    assert.equal(store.all("approvals").length, 1, "the use asked on a card first");
    assert.match(yes.content[0].text, /^ok undefined \{"name":"charge"/);
    const other = await fetch(`${bridge.url}/apps-mcp`, { method: "POST", headers: { authorization: "Bearer outro" }, body: "{}" });
    assert.equal(other.status, 401, "only this turn's token");
  } finally { close(); bridge.stop(); }
});

test("an app that never answers is left out after its time, and the others still come (Playwright and n8n on Windows, 29/10)", async () => {
  const { appsProxy, APP_WAIT } = await import("../src/apps-proxy.ts");
  const dir = mkdtempSync(join(tmpdir(), "apps-slow-"));
  writeFileSync(join(dir, "app.cjs"), APP);
  writeFileSync(join(dir, "stuck.cjs"), "process.stdin.resume();");
  const was = APP_WAIT.ms;
  APP_WAIT.ms = 3000;
  const proxy = appsProxy(async () => ({
    servers: { c_navegador: { command: process.execPath, args: [join(dir, "stuck.cjs")] }, c_n8n: { command: process.execPath, args: [join(dir, "app.cjs")] } },
    free: [], names: { c_navegador: "Navegador", c_n8n: "n8n" },
  }), async () => ({ decision: "approved" }));
  try {
    const answer = await proxy.rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }) as { result: { tools: { name: string }[] } };
    assert.deepEqual(answer.result.tools.map((t) => t.name), ["c_n8n__charge"]);
  } finally { APP_WAIT.ms = was; proxy.close(); }
});

test("Testar conexão: an app that works says its tools; a refused token and a silent server say why (Pessoa3, 30/10)", async () => {
  const { checkApp, APP_WAIT } = await import("../src/apps-proxy.ts");
  const { connectorSpec } = await import("../src/connectors.ts");
  const { Store } = await import("../src/store.ts");
  const dir = mkdtempSync(join(tmpdir(), "apps-check-"));
  writeFileSync(join(dir, "app.cjs"), APP);
  writeFileSync(join(dir, "stuck.cjs"), "process.stdin.resume();");
  const store = new Store(null);
  const c = store.insert("connectors", { kind: "mcp", provider: "n8n", url: null, status: "connected", approval: "ask", catalog_id: "n8n", display_name: "n8n",
    config: { transport: "stdio", command: process.execPath, args: [join(dir, "app.cjs")] } } as never) as { id: string };
  const { spec } = connectorSpec(store, c.id, {});
  assert.deepEqual(await checkApp(spec as never), { ok: true, tools: ["charge"] });
  const refuses = createServer((_, res) => { res.writeHead(401); res.end("bad token"); });
  await new Promise<void>((done) => refuses.listen(0, "127.0.0.1", done));
  try {
    const r = await checkApp({ url: `http://127.0.0.1:${(refuses.address() as { port: number }).port}/mcp` });
    assert.equal(r.ok, false);
    assert.match((r as { why: string }).why, /^Recusado: o servidor respondeu 401/);
  } finally { refuses.close(); }
  const was = APP_WAIT.ms;
  APP_WAIT.ms = 1500;
  try { assert.deepEqual(await checkApp({ command: process.execPath, args: [join(dir, "stuck.cjs")] }), { ok: false, why: "Não respondeu em 1.5 s." }); }
  finally { APP_WAIT.ms = was; }
});
