// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The live side of the database on this computer, in Supabase Realtime's protocol (Phoenix over a WebSocket,
// versions 1.0.0 and 2.0.0, including 2.0.0's binary broadcast), as the apps and botd use it: table changes
// (postgres_changes, each row only to the accounts that can read it), broadcast on private channels (screen:,
// secrets:, with the rules on realtime.messages) and presence. Changes come from triggers on the realtime
// publication's tables: the row goes to a queue (bolso_changes) and a NOTIFY carries only its number, since
// NOTIFY can't take a long text.

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { asAccount, verifyJwt, type Claims } from "./server.ts";

export async function installChangeFeed(db: PGlite): Promise<string[]> {
  await db.exec(`
    create table if not exists public.bolso_changes (id bigserial primary key, tbl text not null, op text not null, new jsonb, old jsonb, at timestamptz not null default now());
    revoke all on public.bolso_changes from anon, authenticated;
    create or replace function public.bolso_capture() returns trigger language plpgsql security definer as $$
    declare n bigint;
    begin
      insert into public.bolso_changes (tbl, op, new, old)
        values (tg_table_name, tg_op, case when tg_op <> 'DELETE' then to_jsonb(new) end, case when tg_op <> 'INSERT' then to_jsonb(old) end)
        returning id into n;
      perform pg_notify('bolso_changes', n::text);
      return null;
    end $$;
    revoke all on function public.bolso_capture() from anon, authenticated;`);
  const tables = (await db.query<{ t: string }>(`select tablename as t from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'`)).rows.map((r) => r.t);
  for (const t of tables) await db.exec(`drop trigger if exists bolso_feed on public."${t}"; create trigger bolso_feed after insert or update or delete on public."${t}" for each row execute function public.bolso_capture();`);
  return tables;
}

/** "conversation_id=eq.abc" (the kind of filter the apps send) → a test on a row. */
function rowFilter(filter?: string): (r: any) => boolean {
  const m = /^([a-z_][a-z0-9_]*)=(eq|neq|in)\.(.*)$/.exec(filter ?? "");
  if (!m) return () => true;
  const [, col, op, arg] = m;
  if (op === "in") { const set = new Set(arg.replace(/^\(|\)$/g, "").split(",")); return (r) => set.has(String(r?.[col])); }
  return op === "eq" ? (r) => String(r?.[col]) === arg : (r) => String(r?.[col]) !== arg;
}

type Sub = { event: string; schema?: string; table: string; filter?: string; id: number; test: (r: any) => boolean };
type Channel = { joinRef: string | null; changes: Sub[]; self: boolean };
type Sock = { ws: WebSocket; claims: Claims | null; channels: Map<string, Channel>; send: (topic: string, event: string, payload: unknown, ref?: string | null, joinRef?: string | null) => void };
type Change = { id: number; tbl: string; op: string; new: any; old: any; at: string };

/** Starts the live side on `db`; the returned function takes the server's WebSocket upgrades. */
export function startRealtime(db: PGlite, secret: string) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  const sockets = new Set<Sock>();

  /** A private channel: may this account read and write it? The same test the Realtime server makes,
   *  a row tried in realtime.messages and taken back. */
  async function allowed(claims: Claims | null, topic: string): Promise<boolean> {
    let ok = false;
    await asAccount(db, claims, async (tx: Transaction) => {
      await tx.query(`select set_config('realtime.topic', $1, true)`, [topic]);
      try {
        await tx.query(`insert into realtime.messages (topic, extension, payload, event, private) values ($1, 'broadcast', '{}', 'check', true)`, [topic]);
        ok = (await tx.query<{ n: number }>(`select count(*)::int n from realtime.messages where topic = $1`, [topic])).rows[0].n > 0;
      } catch { ok = false; }
      await tx.rollback();
    }).catch(() => {});
    return ok;
  }

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url ?? "/", "http://x");
    const arrays = url.searchParams.get("vsn") === "2.0.0";
    const sock: Sock = {
      ws, claims: verifyJwt(url.searchParams.get("apikey"), secret), channels: new Map(),
      send: (topic, event, payload, ref = null, joinRef = null) => {
        if (ws.readyState !== 1) return;
        ws.send(JSON.stringify(arrays ? [joinRef, ref, topic, event, payload] : { topic, event, payload, ref, join_ref: joinRef }));
      },
    };
    sockets.add(sock);
    ws.on("close", () => sockets.delete(sock));
    ws.on("message", async (raw: Buffer, isBinary: boolean) => {
      let msg: any;
      // 2.0.0 sends a broadcast as bytes (kind 3, user broadcast push); everything else is JSON.
      if (isBinary && raw[0] === 3) {
        const lens = [...raw.subarray(1, 6)], enc = raw[6];
        let at = 7;
        const take = (n: number) => { const s = raw.subarray(at, at + n).toString(); at += n; return s; };
        const [jr, rf, tp, userEvent] = [take(lens[0]), take(lens[1]), take(lens[2]), take(lens[3])];
        take(lens[4]);
        const body = raw.subarray(at);
        msg = [jr || null, rf || null, tp, "broadcast", { type: "broadcast", event: userEvent, payload: enc === 1 ? JSON.parse(body.toString() || "{}") : body.toString("base64") }];
      } else {
        try { msg = JSON.parse(String(raw)); } catch { return; }
      }
      const [joinRef, ref, topic, event, payload] = Array.isArray(msg) ? msg : [msg.join_ref, msg.ref, msg.topic, msg.event, msg.payload];
      const send = sock.send;
      if (topic === "phoenix" && event === "heartbeat") return send("phoenix", "phx_reply", { status: "ok", response: {} }, ref);
      if (event === "access_token") { const c = verifyJwt(payload?.access_token, secret); if (c) sock.claims = c; return; }
      if (event === "phx_join") {
        if (payload?.access_token) { const c = verifyJwt(payload.access_token, secret); if (c) sock.claims = c; }
        const cfg = payload?.config ?? {}, name = String(topic).replace(/^realtime:/, "");
        if (cfg.private && !(await allowed(sock.claims, name))) {
          return send(topic, "phx_reply", { status: "error", response: { reason: `Unauthorized: You do not have permissions to read from this Channel topic: ${name}` } }, ref, joinRef);
        }
        const changes: Sub[] = (cfg.postgres_changes ?? []).map((c: any, i: number) => ({ ...c, id: Date.now() * 100 + i, test: rowFilter(c.filter) }));
        sock.channels.set(topic, { joinRef, changes, self: !!cfg.broadcast?.self });
        send(topic, "phx_reply", { status: "ok", response: { postgres_changes: changes.map(({ test, ...c }) => c) } }, ref, joinRef);
        send(topic, "system", { status: "ok", message: "Subscribed to PostgreSQL", extension: "postgres_changes", channel: name });
        return;
      }
      if (event === "phx_leave") { sock.channels.delete(topic); return send(topic, "phx_reply", { status: "ok", response: {} }, ref, joinRef); }
      const ch = sock.channels.get(topic);
      if (!ch) return;
      if (event === "broadcast") {
        for (const s of sockets) { const o = s.channels.get(topic); if (o && (s !== sock || ch.self)) s.send(topic, "broadcast", payload, null, o.joinRef); }
      } else if (event === "presence" && payload?.event === "track") {
        const key = sock.claims?.sub ?? "anon";
        for (const s of sockets) { const o = s.channels.get(topic); if (o) s.send(topic, "presence_diff", { joins: { [key]: { metas: [{ phx_ref: String(ref), ...payload.payload }] } }, leaves: {} }, null, o.joinRef); }
      }
      if (ref) send(topic, "phx_reply", { status: "ok", response: {} }, ref, joinRef);
    });
  });

  // One change: to each subscription on its table, and only if that account can read the row now.
  async function deliver(change: Change) {
    for (const s of sockets) for (const [topic, ch] of s.channels) {
      const subs = ch.changes.filter((c) => (c.schema ?? "public") === "public" && (c.table === "*" || c.table === change.tbl) &&
        (c.event === "*" || c.event === change.op) && c.test(change.new ?? change.old));
      if (!subs.length) continue;
      let row = change.new;
      if (change.op !== "DELETE") {
        if (change.new?.id === undefined) continue;
        const seen = await asAccount(db, s.claims, (tx) => tx.query<{ r: unknown }>(`select to_jsonb(t) as r from public."${change.tbl}" t where id = $1`, [change.new.id])).catch(() => null);
        row = seen?.rows[0]?.r;
        if (!row) continue;
      } else if (s.claims?.role !== "service_role" && change.old?.user_id && change.old.user_id !== s.claims?.sub) continue;
      s.send(topic, "postgres_changes", {
        ids: subs.map((c) => c.id),
        data: { schema: "public", table: change.tbl, commit_timestamp: change.at, type: change.op, eventType: change.op,
          record: change.op === "DELETE" ? undefined : row, old_record: change.op === "INSERT" ? undefined : (change.old ?? {}), errors: null, columns: [] },
      }, null, ch.joinRef);
    }
  }
  let draining = Promise.resolve();
  void db.listen("bolso_changes", () => {
    draining = draining.then(async () => {
      const r = await db.query<Change>(`with d as (delete from public.bolso_changes returning *) select * from d order by id`).catch(() => null);
      for (const c of r?.rows ?? []) await deliver(c).catch(() => {});
    });
  });

  return (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!(req.url ?? "").startsWith("/realtime/v1/websocket")) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  };
}
