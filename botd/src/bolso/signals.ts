// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Alex's panel in local mode (central/src/signals.ts): this computer's apps still write their crash reports,
// feedback, ideas and "app aberto" rows to the database they talk to, which is now this computer's; botd sends them
// on to the central point, and adds its own signals: that it's alive (a beat), what happened (a task started or
// ended and with which engine, a Bot made, a routine ran) and the iPhones' push tokens (the central point sends
// Apple's notifications). Never a message, a Bot's name, a file or a screenshot. Every 5 minutes, only what's new
// since the last time (bolso/sinais.json keeps where it stopped).

import { readFileSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import type { PGlite } from "@electric-sql/pglite";
import type { CentralLink } from "./link.ts";

type Cursor = { crash: string; feedback: string; ideas: string; installs: string; events: string; devices?: string };
type Row = Record<string, any>;
const iso = (d: unknown) => new Date(d as string).toISOString();
const MAX = 20;

export function startSignals(o: { db: PGlite; userId: string; link: CentralLink; version: string; file: string; everyMs?: number; now?: () => number; log?: (m: string) => void }) {
  const log = o.log ?? (() => {}), now = o.now ?? Date.now;
  const read = (): Cursor => {
    try { return JSON.parse(readFileSync(o.file, "utf8")) as Cursor; } catch {
      // The first time: a week of what people chose to send Alex, and from now on for the rest.
      const week = new Date(now() - 7 * 86400_000).toISOString(), at = new Date(now()).toISOString();
      return { crash: week, feedback: week, ideas: week, installs: at, events: at };
    }
  };
  const save = (c: Cursor) => writeFileSync(o.file, JSON.stringify(c), { mode: 0o600 });
  const post = async (path: string, body: unknown, method = "POST") => {
    const r = await o.link.call(o.userId, path, { method, body: JSON.stringify(body) });
    if (r && !r.ok && r.status !== 429) log(`sinais: ${path} ${r.status}`);
    // 429: over today's cap for this kind; it's skipped rather than retried forever.
    return !!r && (r.ok || r.status === 429 || r.status === 400);
  };
  const q = async (sql: string, args: unknown[]) => (await o.db.query<Row>(sql, args)).rows;

  async function tick() {
    if (!o.link.has(o.userId)) return;
    const c = read();
    await post("/signals/v1/beat", { device: "agent", app_version: o.version, os_version: `${process.platform} ${release()}` });

    for (const r of await q(`select * from public.crash_reports where user_id = $1 and created_at > $2 order by created_at limit ${MAX}`, [o.userId, c.crash])) {
      if (!(await post("/signals/v1/crash", { kind: r.kind, signature: r.signature, reason: r.reason, payload: r.payload, device: r.device,
        app_version: r.app_version, os_version: r.os_version, occurred_at: iso(r.occurred_at) }))) break;
      c.crash = iso(r.created_at); save(c);
    }
    for (const r of await q(`select * from public.feedback where user_id = $1 and created_at > $2 order by created_at limit ${MAX}`, [o.userId, c.feedback])) {
      // The screenshot stays on this computer (the central point keeps no files); the text says there was one.
      if (!(await post("/signals/v1/feedback", { body: r.body + (r.screenshot_path ? "\n\n[com captura de tela, no computador da pessoa]" : ""), logs: r.logs,
        device: r.device, app_version: r.app_version, os_version: r.os_version }))) break;
      c.feedback = iso(r.created_at); save(c);
    }
    for (const r of await q(`select * from public.roadmap_ideas where user_id = $1 and source = 'app' and created_at > $2 order by created_at limit ${MAX}`, [o.userId, c.ideas])) {
      if (!(await post("/signals/v1/idea", { body: r.body, app_version: r.app_version }))) break;
      c.ideas = iso(r.created_at); save(c);
    }
    for (const r of await q(`select * from public.app_installs where user_id = $1 and last_seen_at > $2 order by last_seen_at`, [o.userId, c.installs])) {
      await post("/signals/v1/beat", { device: r.device, app_version: r.app_version, os_version: r.os_version });
      c.installs = iso(r.last_seen_at); save(c);
    }

    // What happened since the last batch: kinds, engines and times only.
    const since = c.events;
    const events = (await q(`select * from (
        select created_at as at, 'run_started' as kind, coalesce(engine, model) as detail from public.runs where user_id = $1 and created_at > $2
        union all select finished_at, case when status = 'error' then 'run_failed' else 'run_done' end, coalesce(engine, model) from public.runs
          where user_id = $1 and finished_at > $2 and status in ('done', 'error')
        union all select created_at, 'bot_created', null from public.bots where user_id = $1 and created_at > $2
        union all select created_at, 'routine_ran', status from public.routine_runs where user_id = $1 and created_at > $2 and not is_test
      ) e where at is not null order by at limit 50`, [o.userId, since])).map((e) => ({ kind: e.kind, detail: e.detail, at: iso(e.at) }));
    if (events.length && await post("/signals/v1/events", { events })) { c.events = events.at(-1)!.at; save(c); }

    // The iPhones' push tokens (written here by the iPhone): the central point sends to these, only when they changed.
    const tokens = (await q(`select distinct apns_token from public.devices where user_id = $1 and platform = 'ios' and apns_token is not null order by 1`, [o.userId]))
      .map((r) => String(r.apns_token)).slice(0, 20);
    const list = tokens.join(",");
    if (list !== (c.devices ?? "") && await post("/push/v1/devices", { devices: tokens.map((token) => ({ token })) }, "PUT")) { c.devices = list; save(c); }
  }

  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await tick(); } catch (e) { log(`sinais: ${(e as Error).message}`); } finally { busy = false; }
  };
  const first = setTimeout(() => void run(), 30_000), every = setInterval(() => void run(), o.everyMs ?? 5 * 60_000);
  first.unref?.(); every.unref?.();
  return { tick: run, stop() { clearTimeout(first); clearInterval(every); } };
}

/** The computer's approximate city for the panel (city.ts asks; null: the person turned it off, so it's forgotten). */
export async function saveCity(link: CentralLink, userId: string, p: { city: string | null; region: string | null; country: string | null; lat: number; lng: number } | null) {
  const r = await link.call(userId, "/signals/v1/location", p ? { method: "PUT", body: JSON.stringify(p) } : { method: "DELETE" });
  if (r && !r.ok) throw new Error(`central location ${r.status}`);
}
