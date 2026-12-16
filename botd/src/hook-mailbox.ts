// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The routines' mailbox at the central point (central/src/hooks.ts), from this computer's side. The routines live
// here, so botd tells the central point which ones take webhooks (GitHub, Slack, any service) with what they need to
// check a delivery (the secret, the filters, on or paused), again whenever they change. A delivery that checks out
// waits there; botd fetches what's waiting, starts each routine's run here (a queued routine_runs row with the
// event, the same as when the server used to insert it) and acks it. The arrival wakes botd at once through the
// bridge it already keeps open (relay.ts, /bots/v1/hooks-wake); a look every 10 minutes catches anything else.
// With no routine on a webhook, nothing is asked at all (the free plan counts every request).

import type { DataLayer, Routine } from "./store.ts";
import type { CentralLink } from "./bolso/link.ts";

const HOOKED = new Set(["github", "slack", "webhook"]);
type Waiting = { id: string; routine_id: string; event: Record<string, unknown>; created_at: string };

/** What the central point needs of each routine on a webhook (never its instructions or name). */
export function registration(routines: Routine[]) {
  return routines.filter((r) => HOOKED.has(r.trigger ?? "") && typeof r.hook_secret === "string" && r.hook_secret.length >= 8)
    .map((r) => {
      const c = r.trigger_config ?? {};
      const config = r.trigger === "slack" ? { channel: c.channel ?? "", events: c.events ?? [], keywords: c.keywords ?? [] }
        : r.trigger === "webhook" ? { service: c.service ?? "webhook", events: c.events ?? [] } : { events: c.events ?? [] };
      return { id: r.id, trigger: r.trigger!, secret: r.hook_secret!, enabled: r.enabled !== false, config };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function startHookMailbox(o: { store: DataLayer; userId: string; link: CentralLink; bridgeHost?: string; everyMs?: number; debounceMs?: number; log?: (m: string) => void }) {
  const log = o.log ?? (() => {});
  let sent = "", stopped = false, looking: Promise<number> | null = null, again = false, lastWake = 0;
  let debounce: ReturnType<typeof setTimeout> | undefined, later: ReturnType<typeof setTimeout> | undefined;
  const hooked = () => registration(o.store.all("routines") as Routine[]);

  /** The list as it is now, when it changed since the last time it reached the central point. */
  async function sync(): Promise<boolean> {
    const list = hooked(), body = JSON.stringify({ routines: list, bridge: o.bridgeHost });
    if (body === sent) return false;
    // Nothing to tell and never told: no request.
    if (!list.length && !sent) { sent = body; return false; }
    const r = await o.link.call(o.userId, "/hooks/v1/routines", { method: "PUT", body });
    if (!r) return false;
    if (!r.ok) { log(`gatilhos: registrar ${r.status}`); return false; }
    sent = body;
    log(`gatilhos: ${list.length} rotina(s) registrada(s) no central`);
    return true;
  }

  /** Fetches what's waiting, starts each run here, acks. Answers how many runs started. */
  async function fetchAndStart(): Promise<number> {
    if (!hooked().length) return 0;
    let started = 0;
    for (let round = 0; round < 10; round++) {
      const r = await o.link.call(o.userId, "/hooks/v1/events", { method: "GET" });
      if (!r?.ok) { if (r) log(`gatilhos: buscar ${r.status}`); return started; }
      const waiting = await r.json() as Waiting[];
      if (!waiting.length) return started;
      const runs = o.store.all("routine_runs");
      for (const w of waiting) {
        const routine = o.store.get("routines", w.routine_id) as Routine | undefined;
        // Already started (botd stopped before the ack), or a routine that's gone: only acked.
        if (!routine || runs.some((x) => (x.event as Record<string, unknown> | null | undefined)?.hook_event_id === w.id)) continue;
        o.store.insert("routine_runs", { routine_id: routine.id, run_id: null, scheduled_for: w.created_at, is_test: false, status: "queued", summary: null,
          event: { ...w.event, hook_event_id: w.id } } as never);
        started++;
      }
      const ack = await o.link.call(o.userId, "/hooks/v1/ack", { method: "POST", body: JSON.stringify({ ids: waiting.map((w) => w.id) }) });
      if (!ack?.ok) return started;
      if (waiting.length < 50) return started;
    }
    return started;
  }

  /** One look at a time; a wake during a look makes one more right after. */
  function look(): Promise<number> {
    if (looking) { again = true; return looking; }
    looking = (async () => {
      let n = 0;
      try {
        do { again = false; await sync(); n += await fetchAndStart(); } while (again && !stopped);
      } catch (e) { log(`gatilhos: ${(e as Error).message}`); }
      finally { looking = null; }
      if (n) log(`gatilhos: ${n} evento(s) chegaram`);
      return n;
    })();
    return looking;
  }

  const unsubscribe = o.store.subscribe((c) => {
    if (c.table !== "routines" || stopped) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => void sync().catch((e: Error) => log(`gatilhos: ${e.message}`)), o.debounceMs ?? 2000);
  });
  const timer = setInterval(() => void look(), o.everyMs ?? 10 * 60_000);
  timer.unref?.();
  void look();
  return {
    look, sync,
    /** The bridge said something arrived: a look now (at most one every 3 s; more wakes meanwhile ride on it). */
    wake() {
      if (stopped || later) return;
      const wait = lastWake + 3000 - Date.now();
      if (wait > 0) { later = setTimeout(() => { later = undefined; lastWake = Date.now(); void look(); }, wait); return; }
      lastWake = Date.now();
      void look();
    },
    stop() { stopped = true; clearInterval(timer); clearTimeout(debounce); clearTimeout(later); unsubscribe(); },
  };
}
