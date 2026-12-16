// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The connected apps as one MCP server, for engines that can't ask before a tool runs: each tool is
// "<server>__<tool>", and a use that should ask goes to botd's approval card first. Served two ways:
//   apps-mcp.ts: stdio, started by an engine on this computer (Codex, OpenCode, Grok, Cursor).
//   approval-bridge.ts /apps-mcp: over HTTP, for OpenCode on the Bots' computer. There it only got the
//   apps set to run freely, so a Bot on the free engine never saw n8n or the browser that ask (a tester, 29/10).
// The apps' servers run here, on the user's computer, with their tokens; never inside the Bots' computer.

import { createInterface } from "node:readline";
import type { ChildProcess } from "node:child_process";
import { spawnProgram } from "./platform.ts";

export type Spec = { command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string> };
export type Apps = { servers: Record<string, Spec>; free: string[]; names: Record<string, string> };
type Tool = { name: string; description?: string; inputSchema?: unknown; annotations?: unknown };
type Rpc = { jsonrpc?: string; id?: string | number; method?: string; params?: any; result?: unknown; error?: unknown };
/** Asks the user on the card; "approved" lets the call through, anything else is the reason it didn't. */
export type Approve = (tool: string, input: Record<string, unknown>) => Promise<{ decision?: unknown; message?: unknown }>;

const PROTOCOL = "2025-06-18";

/** One app's server, spoken to as an MCP client. */
interface Client { request(method: string, params?: unknown): Promise<any>; close(): void }

/** A server this computer starts: JSON lines on its stdin and stdout. */
function stdioClient(spec: Spec): Client {
  const child: ChildProcess = spawnProgram(spec.command!, spec.args ?? [], { env: { ...process.env, ...spec.env }, stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map<number, { done: (v: any) => void; fail: (e: Error) => void }>();
  let next = 1;
  const failAll = (e: Error) => { for (const w of waiting.values()) w.fail(e); waiting.clear(); };
  child.on("error", failAll);
  child.on("exit", () => failAll(new Error("the app's server stopped")));
  createInterface({ input: child.stdout! }).on("line", (line) => {
    let m: any;
    try { m = JSON.parse(line); } catch { return; }
    const w = typeof m.id === "number" ? waiting.get(m.id) : undefined;
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.fail(new Error(String(m.error.message ?? "error"))); else w.done(m.result);
  });
  return {
    request: (method, params) => new Promise((done, fail) => {
      const id = next++;
      waiting.set(id, { done, fail });
      child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    }),
    close: () => { child.kill(); },
  };
}

/** A web server (MCP "streamable HTTP"): one POST per message, the answer as JSON or as server-sent events. */
function httpClient(spec: Spec): Client {
  let session = "";
  let next = 1;
  const call = async (body: object) => {
    const res = await fetch(spec.url!, {
      method: "POST",
      headers: { ...spec.headers, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL, ...(session ? { "mcp-session-id": session } : {}) },
      body: JSON.stringify(body),
    });
    session = res.headers.get("mcp-session-id") ?? session;
    if (!res.ok) throw new Error(`the app answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res;
  };
  return {
    async request(method, params) {
      const id = next++;
      const res = await call({ jsonrpc: "2.0", id, method, params });
      const text = await res.text();
      const messages = (res.headers.get("content-type") ?? "").includes("text/event-stream")
        ? text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => { try { return JSON.parse(l.slice(5)); } catch { return null; } })
        : [JSON.parse(text || "null")].flat();
      const m = messages.find((x) => x && x.id === id);
      if (!m) throw new Error("the app gave no answer");
      if (m.error) throw new Error(String(m.error.message ?? "error"));
      if (method === "initialize") await call({ jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => {});
      return m.result;
    },
    close: () => {},
  };
}

const NONE: Apps = { servers: {}, free: [], names: {} };
/** How long one app has to start and list its tools: the engines list them all at once, before the turn
 *  (Codex gives up after 120 s), and one that hung hid the others too (Playwright and n8n on Windows, 29/10). */
export const APP_WAIT = { ms: 45_000 };
const inTime = <T>(p: Promise<T>, what: string) => Promise.race([p, new Promise<never>((_, fail) =>
  setTimeout(() => fail(new Error(`${what} took more than ${APP_WAIT.ms / 1000} s`)), APP_WAIT.ms).unref())]);

/** "Testar conexão" on an app (like OpenBot's, Pessoa3 30/10): starts its server as a turn would, asks for its tools and
 *  says what went wrong in the person's words: a refused token, no answer, or the server's own error. */
export async function checkApp(spec: Spec): Promise<{ ok: true; tools: string[] } | { ok: false; why: string }> {
  const cl = spec.url ? httpClient(spec) : stdioClient(spec);
  try {
    await inTime(cl.request("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "bots", version: "1" } }), "starting");
    const got: Tool[] = (await inTime(cl.request("tools/list", {}), "listing its tools"))?.tools ?? [];
    return { ok: true, tools: got.map((t) => t.name) };
  } catch (e) {
    const m = (e as Error).message;
    const status = /answered (\d{3})/.exec(m)?.[1];
    return { ok: false, why: status === "401" || status === "403" ? `Recusado: o servidor respondeu ${status}. Confira o token ou a chave do app.`
      : /took more than/.test(m) ? `Não respondeu em ${APP_WAIT.ms / 1000} s.`
      : status ? `O servidor respondeu ${status}.` : `Não conectou: ${m.slice(0, 160)}` };
  } finally { cl.close(); }
}

/** One turn's apps: loaded once, each app's server started on first use and kept until close(). */
export function appsProxy(load: () => Promise<Apps>, approve: Approve) {
  let apps: Promise<Apps> | null = null;
  const clients = new Map<string, Promise<Client>>();
  const loadApps = () => (apps ??= load().catch((): Apps => NONE));

  function client(name: string, spec: Spec): Promise<Client> {
    let c = clients.get(name);
    if (!c) {
      c = (async () => {
        const cl = spec.url ? httpClient(spec) : stdioClient(spec);
        try {
          await inTime(cl.request("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "bots", version: "1" } }), "starting");
        } catch (e) { cl.close(); throw e; }
        return cl;
      })();
      // A server that didn't start is tried again on the next call.
      c.catch(() => clients.delete(name));
      clients.set(name, c);
    }
    return c;
  }

  /** Every app's tools, named "<server>__<tool>"; an app that doesn't answer is left out (and said in the log). */
  async function listTools(): Promise<Tool[]> {
    const { servers, names } = await loadApps();
    const lists = await Promise.all(Object.entries(servers).map(async ([name, spec]) => {
      try {
        const got: Tool[] = (await inTime((await client(name, spec)).request("tools/list", {}), "listing its tools"))?.tools ?? [];
        return got.map((t) => ({ ...t, name: `${name}__${t.name}`, description: `[${names[name] ?? name}] ${t.description ?? ""}`.trim() }));
      } catch (e) {
        console.error(`apps: ${names[name] ?? name} didn't start: ${(e as Error).message}`);
        return [];
      }
    }));
    return lists.flat();
  }

  async function callTool(full: string, input: Record<string, unknown>) {
    const { servers, free } = await loadApps();
    const cut = full.indexOf("__");
    const name = full.slice(0, cut), tool = full.slice(cut + 2);
    const spec = servers[name];
    if (cut < 0 || !spec) return { isError: true, content: [{ type: "text", text: `No connected app called ${name}.` }] };
    if (!free.includes(`mcp__${name}`)) {
      try {
        const body = await approve(`mcp__${name}__${tool}`, input);
        if (body.decision !== "approved") return { isError: true, content: [{ type: "text", text: String(body.message ?? "The owner did not allow this.") }] };
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: `Couldn't reach the owner for approval (${(e as Error).message}).` }] };
      }
    }
    try {
      return await (await client(name, spec)).request("tools/call", { name: tool, arguments: input });
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: `The app failed: ${(e as Error).message}` }] };
    }
  }

  /** One JSON-RPC message in, its answer out (null for a notification). */
  async function rpc(m: Rpc): Promise<Rpc | null> {
    if (m.method === "initialize") return { jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "bots_apps", version: "1" } } };
    if (m.method === "tools/list") return { jsonrpc: "2.0", id: m.id, result: { tools: await listTools() } };
    if (m.method === "tools/call") return { jsonrpc: "2.0", id: m.id, result: await callTool(String(m.params?.name ?? ""), m.params?.arguments ?? {}) };
    if (m.id !== undefined) return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } };
    return null;
  }

  const close = () => { for (const c of clients.values()) void c.then((cl) => cl.close(), () => {}); clients.clear(); };
  return { rpc, close };
}
