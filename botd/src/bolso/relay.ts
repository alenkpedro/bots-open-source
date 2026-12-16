// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// This Mac's end of the bridge to the iPhone (relay/, a Cloudflare Worker): one WebSocket kept open to this
// Mac's Hub, which hands over each request the iPhone makes to https://<bridge>/h/<host id>/…; botd answers it
// from the database on this computer (127.0.0.1) and sends the answer back, and pipes the iPhone's live
// connection (Realtime) to the local one. The host id and its key are made once (bolso/ponte.json, 0600):
// the id goes to the iPhone when it pairs, the key never leaves this Mac. Reconnects by itself, waiting a
// little longer each time (up to a minute).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";

export type Bridge = { host: string; key: string };
export function bridgeIdentity(file: string): Bridge {
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ host: randomBytes(16).toString("hex"), key: randomBytes(32).toString("hex") }), { mode: 0o600 });
  return JSON.parse(readFileSync(file, "utf8")) as Bridge;
}

type Frame = { t: string; id?: string; method?: string; path?: string; headers?: Record<string, string>; body?: string; text?: string; data?: string };

/** The central point's knock when a routine's webhook arrived (central/src/hooks.ts): botd then fetches it there. */
export const WAKE_PATH = "/bots/v1/hooks-wake";

/** Keeps this Mac connected to the bridge; `stop()` closes it for good. `onWake`: the central point knocked. */
export function connectBridge(o: { bridge: string; id: Bridge; local: string; log?: (s: string) => void; onWake?: () => void }) {
  let ws: WebSocket | null = null, stopped = false, wait = 1000, beat: ReturnType<typeof setInterval> | undefined;
  const streams = new Map<string, WebSocket>();
  const log = o.log ?? (() => {});

  const connect = () => {
    if (stopped) return;
    const url = `${o.bridge.replace(/^http/, "ws").replace(/\/$/, "")}/hub/${o.id.host}?key=${o.id.key}`;
    ws = new WebSocket(url);
    ws.on("open", () => {
      wait = 1000; log("ponte: conectada");
      // Keeps the way open through home routers; the Hub answers without waking anything else.
      beat = setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ t: "ping" })), 25_000);
    });
    ws.on("message", (raw) => { let f: Frame; try { f = JSON.parse(String(raw)); } catch { return; } void handle(f); });
    ws.on("close", () => {
      clearInterval(beat);
      for (const s of streams.values()) s.close();
      streams.clear();
      if (stopped) return;
      setTimeout(connect, wait); wait = Math.min(wait * 2, 60_000);
    });
    ws.on("error", (e) => log(`ponte: ${e.message}`));
  };

  const send = (f: Frame) => { if (ws?.readyState === 1) ws.send(JSON.stringify(f)); };

  async function handle(f: Frame) {
    if (f.t === "req" && f.id && (f.path ?? "").split("?")[0] === WAKE_PATH) {
      // Only a knock: it carries nothing and opens nothing; botd fetches from the central point with its own key.
      o.onWake?.();
      send({ t: "res", id: f.id, status: o.onWake ? 202 : 404, headers: {}, body: "" } as Frame);
    } else if (f.t === "req" && f.id) {
      try {
        const r = await fetch(o.local + (f.path ?? "/"), { method: f.method, headers: f.headers, body: f.body ? Buffer.from(f.body, "base64") : undefined });
        const headers: Record<string, string> = {};
        r.headers.forEach((v, k) => { if (!/^(content-length|transfer-encoding|connection)$/i.test(k)) headers[k] = v; });
        send({ t: "res", id: f.id, status: r.status, headers, body: Buffer.from(await r.arrayBuffer()).toString("base64") } as Frame);
      } catch (e) {
        send({ t: "res", id: f.id, status: 502, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify({ message: (e as Error).message })).toString("base64") } as Frame);
      }
    } else if (f.t === "open" && f.id) {
      const id = f.id;
      const local = new WebSocket(o.local.replace(/^http/, "ws") + (f.path ?? "/"));
      streams.set(id, local);
      const early: Frame[] = [];
      local.on("open", () => { for (const m of early.splice(0)) forward(local, m); });
      local.on("message", (data, binary) => send(binary ? { t: "msg", id, data: Buffer.from(data as Buffer).toString("base64") } : { t: "msg", id, text: String(data) }));
      local.on("close", () => { if (streams.delete(id)) send({ t: "close", id }); });
      local.on("error", () => local.close());
      (local as WebSocket & { early?: Frame[] }).early = early;
    } else if (f.t === "msg" && f.id) {
      const s = streams.get(f.id);
      if (!s) return;
      if (s.readyState === 1) forward(s, f); else (s as WebSocket & { early?: Frame[] }).early?.push(f);
    } else if (f.t === "close" && f.id) {
      const s = streams.get(f.id);
      streams.delete(f.id);
      s?.close();
    }
  }
  const forward = (s: WebSocket, f: Frame) => s.send(f.text ?? Buffer.from(f.data ?? "", "base64"), { binary: f.text === undefined });

  connect();
  return { stop() { stopped = true; clearInterval(beat); ws?.close(); for (const s of streams.values()) s.close(); } };
}
