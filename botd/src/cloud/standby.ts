// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// botd as the account's standby copy in the cloud (BOTD_ROLE=cloud, Bots na nuvem). It starts light:
// signed in, its "nuvem" computer registered, asking for the lease every few seconds and nothing else
// (no mirror loaded, no Realtime, no routines). When "Bots na nuvem" is on and the lease is its, main.ts
// opens the store and starts the Agent as usual (since 20/10 22:50 the cloud answers all the time while
// it's on, Mac on or off: migration 0045). Turned off, it stops taking work, lets what's running finish,
// sends the logins back, and the process ends; the container starts it again, in standby.

import type { SupabaseClient } from "@supabase/supabase-js";
import { CloudLease } from "./lease.ts";
import { registerComputerRow } from "../supabase-store.ts";

export const ROLE: "host" | "cloud" = process.env.BOTD_ROLE === "cloud" ? "cloud" : "host";
const POLL_MS = Number(process.env.BOTD_LEASE_POLL_MS ?? 15_000);

/** Waits (asking every POLL_MS) until this cloud copy holds the account's lease; the lease, active. */
export async function waitForLease(client: SupabaseClient, userId: string, version: string, opts: { pollMs?: number; signal?: AbortSignal } = {}): Promise<CloudLease> {
  const computerId = await registerComputerRow(client, userId, "cloud", { name: "nuvem", status: "asleep", daemon_version: version });
  const lease = new CloudLease((fn, args) => client.rpc(fn, args), computerId, { ttlSeconds: 60 });
  let said = "";
  for (;;) {
    if (opts.signal?.aborted) throw new Error("stopped");
    const state = await lease.tick();
    if (state === "active") { console.log("cloud: Bots na nuvem is on, taking over"); return lease; }
    if (lease.reason !== said) { said = lease.reason; console.log(`cloud: standing by (${said || "waiting"})`); }
    // Still here, for the app (and the admin panel): the standby copy is alive.
    await client.from("computers").update({ last_seen_at: new Date().toISOString(), status: "asleep" }).eq("id", computerId);
    await new Promise((r) => setTimeout(r, opts.pollMs ?? POLL_MS));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The Mac's side of "Bots na nuvem" on (Alex, 20/10 22:50: "ao ligar a opção no Mac só vai ter a
 * conexão nuvem, e quando desligar volta pro Mac"). With the option on, the Mac's botd stands by here,
 * light, before loading anything (the database refuses it work anyway, migration 0045); `whileOn` runs
 * every round (sending the hand-off if the cloud still needs it). Once it's off, it waits (up to
 * `handBackMs`) for the cloud copy to let go, which it does after sending back the logins, so the Mac
 * starts with them. True when it stood by (the Mac is coming back from the cloud).
 */
export async function waitWhileCloudOn(client: SupabaseClient, whileOn: () => Promise<void>, opts: { pollMs?: number; handBackMs?: number } = {}): Promise<boolean> {
  const poll = opts.pollMs ?? POLL_MS;
  let waited = false;
  for (;;) {
    const { data, error } = await client.from("user_settings").select("cloud_standby").maybeSingle();
    if (error || (data as { cloud_standby?: boolean } | null)?.cloud_standby !== true) break; // off (or a database without it)
    if (!waited) { waited = true; console.log("cloud: Bots na nuvem is on; the cloud answers, this Mac stands by"); }
    await whileOn().catch((e) => console.error("cloud:", (e as Error).message));
    await sleep(poll);
  }
  if (!waited) return false;
  console.log("cloud: Bots na nuvem was turned off; waiting for the cloud to hand back");
  const until = Date.now() + (opts.handBackMs ?? 3 * 60_000);
  while (Date.now() < until) {
    const { data } = await client.from("botd_leases").select("kind, expires_at").maybeSingle();
    const l = data as { kind?: string; expires_at?: string } | null;
    if (!l || l.kind !== "cloud" || Date.parse(l.expires_at ?? "") < Date.now()) break;
    await sleep(Math.min(poll, 5_000));
  }
  return true;
}

/**
 * The Mac working, and the option is turned on: it sends the hand-off now (`turnedOn`), takes no new
 * work, lets what's running finish (at most `graceMs`), and `stop`s, sending the logins and brains
 * up as it goes; then it starts again standing by (waitWhileCloudOn).
 */
export function watchCloudTurnOn(isOn: () => boolean, hooks: { turnedOn: () => Promise<void>; stopClaiming: () => void; working: () => boolean; stop: () => void; pollMs?: number; graceMs?: number }) {
  const timer = setInterval(async () => {
    if (!isOn()) return;
    clearInterval(timer);
    console.log("cloud: Bots na nuvem was turned on; handing this Mac's work to the cloud");
    await hooks.turnedOn().catch((e) => console.error("cloud:", (e as Error).message));
    hooks.stopClaiming();
    const until = Date.now() + (hooks.graceMs ?? 30 * 60_000);
    const wait = setInterval(() => {
      if (hooks.working() && Date.now() < until) return;
      clearInterval(wait);
      hooks.stop();
    }, 2_000);
  }, hooks.pollMs ?? POLL_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * While active: renews the lease every POLL_MS. When it's lost (the Mac came back), `stopClaiming`
 * at once, then `stop` once `working()` says nothing is running anymore (checked every 2 s, at most
 * `graceMs`: a stuck turn doesn't keep the cloud copy around forever).
 */
export function keepLease(lease: CloudLease, hooks: { stopClaiming: () => void; working: () => boolean; stop: () => void; pollMs?: number; graceMs?: number }) {
  const timer = setInterval(async () => {
    if ((await lease.tick()) !== "draining") return;
    clearInterval(timer);
    console.log(`cloud: handing back (${lease.reason}); finishing what's running`);
    hooks.stopClaiming();
    const until = Date.now() + (hooks.graceMs ?? 30 * 60_000);
    const wait = setInterval(() => {
      if (hooks.working() && Date.now() < until) return;
      clearInterval(wait);
      hooks.stop();
    }, 2_000);
  }, hooks.pollMs ?? POLL_MS);
  return () => clearInterval(timer);
}
