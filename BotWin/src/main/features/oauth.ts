// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// OAuth helpers for the renderer (ports LoopbackReceiver from GoogleSignIn.swift): a one-request
// HTTP server on 127.0.0.1 for the redirect, and JSON fetches done here (no renderer CORS).
import http from "node:http";
import type { AddressInfo } from "node:net";
import { handle } from "../ipc.ts";

type Query = Record<string, string>;
type Waiter = { resolve: (r: { query: Query } | { error: string }) => void; timer: NodeJS.Timeout | null };
type Loop = { server: http.Server; result: Query | null; waiter: Waiter | null; timeoutMs: number; successHTML: string; failureHTML: string; closed: boolean };

const CANCELLED = "O login demorou demais e foi cancelado. Tente de novo.";
const loops = new Map<string, Loop>();
let seq = 0;

/** The page the browser lands on after the login: the app's look, light or dark, and a button back to Bots. */
export function donePage(ok: boolean): string {
  const title = ok ? "Google conectado" : "Não deu certo";
  const text = ok ? "Pode fechar esta aba. O Bots já está usando a sua conta do Google."
    : "O Google não autorizou o acesso. Volte ao Bots e tente de novo.";
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Bots</title><style>
:root{--bg:#f5f5f5;--card:#fff;--line:#e2e2e2;--text:#171717;--muted:#555;--accent:#2f5bd3;--on:#fff;--ok:#18794e;--bad:#c62828}
@media (prefers-color-scheme:dark){:root{--bg:#101010;--card:#1c1c1c;--line:#2e2e2e;--text:#ececec;--muted:#a3a3a3;--accent:#7aa2ff;--on:#0b0f1a;--ok:#4ade80;--bad:#ff6b6b}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:16px/1.5 "Segoe UI Variable Text","Segoe UI",-apple-system,BlinkMacSystemFont,system-ui,sans-serif;padding:16px}
.card{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:40px 32px 32px;text-align:center}
img{width:76px;height:76px;display:block;margin:0 auto 20px}
h1{font-size:23px;line-height:1.25;font-weight:600;letter-spacing:-.3px;margin:0 0 8px;display:flex;gap:8px;align-items:center;justify-content:center}
.dot{width:10px;height:10px;border-radius:50%;background:${ok ? "var(--ok)" : "var(--bad)"}}
p{color:var(--muted);margin:0 0 24px}
a.btn{display:inline-block;background:var(--accent);color:var(--on);text-decoration:none;font-weight:600;padding:12px 26px;border-radius:12px}
</style></head><body><main class="card">
<img src="https://updates.example.invalid/bots/updates/icon.png" alt="">
<h1><span class="dot"></span>${title}</h1><p>${text}</p>
<a class="btn" href="bots-app://">Voltar ao Bots</a>
</main></body></html>`;
}

function finish(id: string, r: { query: Query } | { error: string }) {
  const l = loops.get(id);
  if (!l) return;
  if (l.waiter) { if (l.waiter.timer) clearTimeout(l.waiter.timer); l.waiter.resolve(r); l.waiter = null; }
  close(id);
}

function close(id: string) {
  const l = loops.get(id);
  if (!l) return;
  loops.delete(id);
  if (!l.closed) { l.closed = true; try { l.server.close(); l.server.closeAllConnections?.(); } catch { /* already closed */ } }
}

handle("oauth", {
  /** Starts the one-time server; returns its port and an id for waitLoopback/cancelLoopback. */
  loopback: (opts: { path?: string; timeoutMs?: number; successHTML?: string; failureHTML?: string } = {}) =>
    new Promise<{ port: number; id: string }>((resolve, reject) => {
      const id = `lb${++seq}`;
      const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const query: Query = {};
        url.searchParams.forEach((v, k) => { if (!(k in query)) query[k] = v; });
        const l = loops.get(id);
        const isOAuth = query.code != null || query.error != null;
        const page = !isOAuth ? "<html><body></body></html>" : query.error == null ? (l?.successHTML ?? donePage(true)) : (l?.failureHTML ?? donePage(false));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(page), Connection: "close" });
        res.end(page);
        if (!isOAuth || !l || l.result) return;
        l.result = query;
        if (l.waiter) finish(id, { query }); // else kept until waitLoopback picks it up
      });
      server.on("error", (e) => { close(id); reject(e); });
      server.listen(0, "127.0.0.1", () => {
        loops.set(id, {
          server, result: null, waiter: null, timeoutMs: opts.timeoutMs ?? 300_000,
          successHTML: opts.successHTML || donePage(true), failureHTML: opts.failureHTML || donePage(false), closed: false,
        });
        resolve({ port: (server.address() as AddressInfo).port, id });
      });
    }),

  /** Resolves with the callback's query ({code, state, error, …}) or {error} on timeout/cancel. Never rejects. */
  waitLoopback: (id: string) => new Promise<{ query: Query } | { error: string }>((resolve) => {
    const l = loops.get(id);
    if (!l) { resolve({ error: CANCELLED }); return; }
    if (l.result) { const q = l.result; close(id); resolve({ query: q }); return; }
    const timer = setTimeout(() => finish(id, { error: CANCELLED }), l.timeoutMs);
    l.waiter = { resolve, timer };
  }),

  cancelLoopback: (id: string) => { finish(id, { error: "cancelled" }); return true; },

  /** A request from the main process: {status, json, text} (status 0 + error on network failure). */
  fetchJSON: async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 30_000);
    try {
      const r = await fetch(url, { method: init.method ?? "GET", headers: init.headers, body: init.body, signal: ctrl.signal });
      const text = await r.text();
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, json, text };
    } catch (e) {
      return { status: 0, json: null, text: "", error: e instanceof Error ? e.message : String(e) };
    } finally { clearTimeout(timer); }
  },
});
