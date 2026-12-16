// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Apps conectados: other apps on this computer read your Bots (who they are, their memories, their work
// as it happens) from an address only this computer reaches. Read only: nothing here writes, starts or
// stops anything (Pessoa2, 23/10: his app needed the memories and the work live without a window open).
//
// Each app has its own key, made in the Mac app (Ajustes › Apps › Apps conectados): the app writes only
// its sha256 to app-keys.json (0600) and shows the key once. Revoking removes the line, and the next
// request (or the live stream's next beat) is refused. botd writes when each key was last used to
// app-keys-used.json, and where it listens to app-api.json, so an app finds it if the port changes.
//
// What stays out: shared groups with colleagues (their people's work isn't yours to hand out), the text
// of conversations, and saved keys (every text goes through redact()).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./platform.ts";
import { readSecrets } from "./connectors.ts";
import { redact } from "./keys.ts";
import { planMessage } from "./plan.ts";
import { sharedGroupOf } from "./shared-groups.ts";
import { isSealed } from "./e2e.ts";
import type { Change, DataLayer, Memory, Run } from "./store.ts";

export const KEYS_FILE = "app-keys.json";
export const USED_FILE = "app-keys-used.json";
export const INFO_FILE = "app-api.json";
export const DEFAULT_PORT = 4518;

export type AppKey = { id: string; name: string; hash: string; created_at: string };

export const hashKey = (key: string) => createHash("sha256").update(key.trim()).digest("hex");

/** The keys as the Mac app saved them. Missing or broken file: none (nobody gets in). */
export function readAppKeys(dir = dataDir()): AppKey[] {
  try {
    const all = JSON.parse(readFileSync(join(dir, KEYS_FILE), "utf8"));
    return Array.isArray(all) ? all.filter((k) => k && typeof k.hash === "string" && /^[0-9a-f]{64}$/.test(k.hash) && typeof k.id === "string") : [];
  } catch { return []; }
}

/** The app a key belongs to, or undefined. Compared in constant time, so timing says nothing. */
export function appFor(key: string, keys: AppKey[]): AppKey | undefined {
  if (!key) return undefined;
  const h = Buffer.from(hashKey(key), "hex");
  let found: AppKey | undefined;
  for (const k of keys) if (timingSafeEqual(h, Buffer.from(k.hash, "hex"))) found = k;
  return found;
}

// ── what an app sees ─────────────────────────────────────────────────────

type Clean = (text: string) => string;
const RUN_LIMIT = 50;

/** Runs in a shared group are the colleagues' work too: they stay out. */
const runHidden = (store: DataLayer, run: Run) => !!sharedGroupOf(store, run.conversation_id);
/** A value this Mac couldn't open (another key) says nothing useful: left out, never shown sealed. */
const readable = (text: string | null | undefined) => typeof text === "string" && !isSealed(text);

export function botView(store: DataLayer, botId: string) {
  const b = store.get("bots", botId);
  if (!b || b.hidden) return null;
  const active = store.all("runs").find((r) => r.bot_id === b.id && (r.status === "running" || r.status === "waiting_user") && !runHidden(store, r));
  return { id: b.id, name: b.name, label: b.label, paused: !!b.paused, working: !!active, current_run_id: active?.id ?? null };
}

export function memoryView(store: DataLayer, m: Memory, clean: Clean) {
  if (!readable(m.text) || !botView(store, m.bot_id)) return null;
  const from = m.source_run_id ? store.get("runs", m.source_run_id) : undefined;
  if (from && runHidden(store, from)) return null;
  return { id: m.id, bot_id: m.bot_id, kind: m.kind, text: clean(m.text), created_at: m.created_at, updated_at: m.updated_at };
}

export function runView(store: DataLayer, run: Run, clean: Clean) {
  if (runHidden(store, run) || !botView(store, run.bot_id)) return null;
  const plan = (planMessage(store, run.id)?.payload as { plan?: { steps?: Array<{ text: string; status: string }> } } | undefined)?.plan;
  return {
    id: run.id, bot_id: run.bot_id, status: run.status, from_routine: !!run.routine_id, engine: run.engine ?? null,
    created_at: run.created_at, started_at: run.started_at, finished_at: run.finished_at,
    cost_usd: run.cost_microusd ? run.cost_microusd / 1e6 : 0,
    error: readable(run.error) ? clean(run.error!) : null,
    steps: (plan?.steps ?? []).map((s) => ({ text: clean(s.text), status: s.status })),
  };
}

/** A change in the data, as the live stream sends it (null: nothing an app should hear). */
export function eventFor(store: DataLayer, c: Change, clean: Clean): { event: string; data: unknown } | null {
  if (c.table === "bots") {
    if (c.op === "delete") return { event: "bot_removed", data: { id: c.row.id } };
    const v = botView(store, c.row.id);
    return v ? { event: "bot", data: v } : null;
  }
  if (c.table === "memories") {
    if (c.op === "delete") return { event: "memory_removed", data: { id: c.row.id } };
    const m = store.get("memories", c.row.id);
    const v = m && memoryView(store, m, clean);
    return v ? { event: "memory", data: v } : null;
  }
  if (c.table === "runs" && c.op === "upsert") {
    const r = store.get("runs", c.row.id);
    const v = r && runView(store, r, clean);
    return v ? { event: "run", data: v } : null;
  }
  // The steps card changed: the run it belongs to, again, with its new steps.
  if (c.table === "messages" && c.op === "upsert") {
    const runId = (c.row.payload as { plan?: { run_id?: string } } | undefined)?.plan?.run_id;
    const r = runId ? store.get("runs", runId) : undefined;
    const v = r && runView(store, r, clean);
    return v ? { event: "run", data: v } : null;
  }
  return null;
}

// ── the server ───────────────────────────────────────────────────────────

export type AppApiOptions = { dir?: string; secrets?: () => Record<string, string>; heartbeatMs?: number };

export function createAppApi(store: DataLayer, o: AppApiOptions = {}): Server {
  const dir = o.dir ?? dataDir();
  const secrets = o.secrets ?? (() => readSecrets());
  const clean: Clean = (text) => redact(text, secrets());
  const used = new Map<string, string>();
  let flushAt = 0;
  const markUsed = (app: AppKey) => {
    used.set(app.id, new Date().toISOString());
    // At most once a minute: the app shows "último uso", not every request.
    if (Date.now() - flushAt < 60_000) return;
    flushAt = Date.now();
    try {
      const path = join(dir, USED_FILE);
      const before = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
      writeFileSync(`${path}.tmp`, JSON.stringify({ ...before, ...Object.fromEntries(used) }), { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    } catch { /* only the "último uso" line waits */ }
  };
  const appOf = (req: IncomingMessage) => appFor(String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""), readAppKeys(dir));

  return createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    // A web page can point a name of its own at 127.0.0.1 (DNS rebinding): only these names are this computer.
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "");
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) return send(403, { error: "host" });
    // No CORS headers: a page in a browser can't read what comes back, even with a key.
    if (req.method !== "GET") return send(405, { error: "somente leitura" });
    const app = appOf(req);
    if (!app) return send(401, { error: "chave inválida ou revogada" });
    markUsed(app);

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "v1") return send(404, { error: "não encontrado" });

    if (parts[1] === "bots" && parts.length === 2) {
      return send(200, { bots: store.all("bots").map((b) => botView(store, b.id)).filter(Boolean) });
    }
    if (parts[1] === "bots" && parts[3] === "memories" && parts.length === 4) {
      if (!botView(store, parts[2])) return send(404, { error: "Bot não encontrado" });
      const memories = store.all("memories").filter((m) => m.bot_id === parts[2]).map((m) => memoryView(store, m, clean)).filter(Boolean);
      return send(200, { memories });
    }
    if (parts[1] === "runs" && parts.length === 2) {
      const bot = url.searchParams.get("bot");
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), RUN_LIMIT);
      const runs = store.all("runs").filter((r) => !bot || r.bot_id === bot)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((r) => runView(store, r, clean)).filter(Boolean).slice(0, limit);
      return send(200, { runs });
    }
    if (parts[1] === "events" && parts.length === 2) return stream(store, req, res, clean, () => !!appOf(req), o.heartbeatMs ?? 25_000);
    return send(404, { error: "não encontrado" });
  });
}

/** Server-sent events: each change as it happens. Every beat checks the key again, so revoking ends it. */
function stream(store: DataLayer, req: IncomingMessage, res: ServerResponse, clean: Clean, stillValid: () => boolean, heartbeatMs: number) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const write = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  write("hello", { at: new Date().toISOString() });
  const stop = store.subscribe((c) => {
    const e = eventFor(store, c, clean);
    if (e) write(e.event, e.data);
  });
  const beat = setInterval(() => {
    if (!stillValid()) { write("revoked", {}); res.end(); return; }
    res.write(": beat\n\n");
  }, heartbeatMs);
  beat.unref();
  const close = () => { clearInterval(beat); stop(); };
  req.on("close", close);
  res.on("close", close);
}

/** Starts listening (the usual port, or any free one if taken) and writes where, for the apps. */
export async function startAppApi(store: DataLayer, version: string, o: AppApiOptions & { port?: number } = {}): Promise<Server> {
  const dir = o.dir ?? dataDir();
  const server = createAppApi(store, o);
  const listen = (port: number) => new Promise<boolean>((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => resolve(true));
  });
  if (!(await listen(o.port ?? DEFAULT_PORT))) await listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  writeFileSync(join(dir, INFO_FILE), JSON.stringify({ url: `http://127.0.0.1:${port}/v1`, port, version, pid: process.pid }), { mode: 0o600 });
  return server;
}
