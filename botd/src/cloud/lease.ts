// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Who answers the account: the Mac or its standby botd in the cloud (Bots na nuvem). The database
// decides (take_lease, migration 0045): with "Bots na nuvem" on, only the cloud holds the lease; off,
// only the Mac (0042 had the cloud answer only while the Mac was off). This is the cloud side's clock: it asks every few seconds and says when it became
// the one working (active) and when it has to give it back (draining: finish what it has, take
// nothing new). A renewal that can't reach the database counts as lost once the lease could have
// expired: then the database already refuses this copy new work (claim_run), so stopping is right.

export type LeaseAnswer = { held: boolean; fresh?: boolean; reason?: string };
export type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
export type LeaseState = "standby" | "active" | "draining";

export type LeaseOptions = {
  ttlSeconds?: number;
  /** Became the one working (fresh: just taken, not a renewal of one it already had). */
  onActive?: (fresh: boolean) => void;
  /** Has to give it back: the Mac is on (mac_online), someone else has it, or it couldn't renew. */
  onLost?: (reason: string) => void;
  now?: () => number;
};

export class CloudLease {
  state: LeaseState = "standby";
  /** Why it was lost last (for the logs and the app). */
  reason = "";
  private rpc: Rpc;
  private computerId: string;
  private ttlMs: number;
  private opts: LeaseOptions;
  private lastHeld = 0;

  constructor(rpc: Rpc, computerId: string, opts: LeaseOptions = {}) {
    this.rpc = rpc; this.computerId = computerId; this.opts = opts;
    this.ttlMs = (opts.ttlSeconds ?? 60) * 1000;
  }

  private now() { return this.opts.now?.() ?? Date.now(); }

  /** One round: asks for (or renews) the lease and moves the state. */
  async tick(): Promise<LeaseState> {
    if (this.state === "draining") return this.state; // once lost, this process ends; a new one starts in standby
    let answer: LeaseAnswer | null = null;
    try {
      const { data, error } = await this.rpc("take_lease", { p_computer: this.computerId, p_ttl_seconds: Math.round(this.ttlMs / 1000) });
      if (!error) answer = parseAnswer(data);
      else console.error("cloud lease:", error.message);
    } catch (e) { console.error("cloud lease:", (e as Error).message); }

    if (!answer) {
      // Couldn't ask. Active: keep going while the lease surely hasn't expired (with a margin); after
      // that the database gives this copy nothing anyway, so it stops.
      if (this.state === "active" && this.now() - this.lastHeld > this.ttlMs - 10_000) this.lose("unreachable");
      return this.state;
    }
    if (answer.held) {
      this.lastHeld = this.now();
      if (this.state === "standby") { this.state = "active"; this.opts.onActive?.(answer.fresh ?? true); }
    } else if (this.state === "active") this.lose(answer.reason ?? "lost");
    else this.reason = answer.reason ?? "";
    return this.state;
  }

  private lose(reason: string) {
    this.state = "draining"; this.reason = reason;
    this.opts.onLost?.(reason);
  }

  /** Gives it back now (a clean stop while active), so the Mac or a new copy doesn't wait for it to expire. */
  async release() {
    if (this.state === "standby") return;
    try { await this.rpc("release_lease", { p_computer: this.computerId }); } catch { /* it expires by itself */ }
  }
}

/** PostgREST hands a jsonb result back as the object itself (or, through some clients, wrapped in a row). */
export function parseAnswer(data: unknown): LeaseAnswer | null {
  let v = data as Record<string, unknown> | null;
  if (Array.isArray(v)) v = v[0] ?? null;
  if (v && typeof v === "object" && "take_lease" in v) v = v.take_lease as Record<string, unknown>;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  if (!v || typeof v !== "object" || typeof v.held !== "boolean") return null;
  return { held: v.held, fresh: typeof v.fresh === "boolean" ? v.fresh : undefined, reason: typeof v.reason === "string" ? v.reason : undefined };
}
