// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Mac's half of turning the cloud on (Bots na nuvem). With "Manter os Bots funcionando com o Mac
// desligado" on (user_settings.cloud_standby), the Mac's botd hands the cloud what its standby copy
// needs, sealed for the supervisor (seal.ts): a one-time sign-in (device-session, as the app does for
// this botd), the account's encryption key, the key of the logins bundle and the API keys this Mac
// has. The supervisor takes it (cloud_supervisor_poll) and sets up the cloud copy. Sent again when the
// one sent wasn't taken in time (the sign-in expires) or the cloud copy was reset (enrolled_at null).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SupabaseConfig } from "../supabase-auth.ts";
import { sealFor, type Handoff } from "./seal.ts";
import { loadKey } from "../e2e.ts";
import { PROVIDERS, apiKey, type ProviderId } from "../models.ts";
import { systemSecret } from "../platform.ts";

export type CloudStateRow = { handoff: string | null; handoff_at: string | null; enrolled_at: string | null };

/** A magic-link sign-in lives about an hour: one not taken in 45 minutes is sent again. */
const STALE_HANDOFF_MS = 45 * 60_000;

/** Taken by the supervisor this long ago and the cloud copy never showed up: it didn't start. */
const NEVER_CAME_UP_MS = 15 * 60_000;

/** The cloud copy came up and then went quiet this long (its sign-in died, it crashed for good): the
 *  Mac sends a new hand-off, which the supervisor starts fresh. Before, only a copy that never came up
 *  was retried, and Pessoa7's cloud stayed silent all day on 22/10 with her Mac standing by. */
const WENT_SILENT_MS = 10 * 60_000;

/**
 * Whether the Mac should (re)send the hand-off now. `cloudSeenAt`: when the cloud copy last checked in
 * (its computers row). The supervisor marks a hand-off taken as soon as it reads it, even when it
 * doesn't open or its sign-in then fails; that one used to count as done for good, and the cloud
 * stayed down until someone cleared enrolled_at by hand.
 */
export function needsHandoff(enabled: boolean, row: CloudStateRow | null, now = Date.now(), cloudSeenAt: string | null = null): boolean {
  if (!enabled) return false;
  if (!row) return true;
  if (row.enrolled_at) {
    const took = Date.parse(row.enrolled_at);
    const cameUp = !!cloudSeenAt && Date.parse(cloudSeenAt) >= took;
    if (!cameUp) return now - took > NEVER_CAME_UP_MS;
    return now - Date.parse(cloudSeenAt!) > WENT_SILENT_MS && now - took > WENT_SILENT_MS;
  }
  if (!row.handoff) return true;
  return !row.handoff_at || now - Date.parse(row.handoff_at) > STALE_HANDOFF_MS;
}

/** The key that seals the logins bundle (logins-sync.ts), made once on this Mac (0600). */
export function loginsKey(dataDir: string): Buffer {
  const p = join(dataDir, "cloud-logins.key");
  if (existsSync(p)) {
    const k = Buffer.from(readFileSync(p, "utf8").trim(), "base64");
    if (k.length === 32) return k;
  }
  const k = randomBytes(32);
  writeFileSync(p, k.toString("base64"), { mode: 0o600 });
  return k;
}

/** A one-time sign-in for this account from device-session, with this botd's own session. */
async function oneTimeSignIn(client: SupabaseClient, config: SupabaseConfig): Promise<string | null> {
  const { data: { session } } = await client.auth.getSession();
  if (!session?.access_token) return null;
  const r = await fetch(`${config.url.replace(/\/$/, "")}/functions/v1/device-session`, {
    method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, apikey: config.publishable_key }, signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) { console.error(`cloud: device-session answered ${r.status}`); return null; }
  return ((await r.json()) as { token_hash?: string }).token_hash ?? null;
}

/** What goes in the hand-off (the sign-in aside): keys and API keys. */
export function handoffExtras(dataDir: string): Pick<Handoff, "e2e_key" | "logins_key" | "env"> {
  const env: Record<string, string> = {};
  for (const p of Object.keys(PROVIDERS) as ProviderId[]) { const k = apiKey(p); if (k) env[PROVIDERS[p].env] = k; }
  // Claude with the user's own subscription in the cloud: the long-lived token `claude setup-token` makes,
  // kept in this Mac's Keychain (botclone.claude-token). The cloud's `claude` reads it from the environment.
  const claude = process.env.CLAUDE_CODE_OAUTH_TOKEN || systemSecret("botclone.claude-token");
  if (claude) env.CLAUDE_CODE_OAUTH_TOKEN = claude;
  const e2e = loadKey(dataDir);
  return { ...(e2e ? { e2e_key: e2e.toString("base64") } : {}), logins_key: loginsKey(dataDir).toString("base64"), ...(Object.keys(env).length ? { env } : {}) };
}

/** One check: sends the hand-off if it's needed. "sent", "not-needed", or why not. */
export async function enrollOnce(client: SupabaseClient, config: SupabaseConfig, dataDir: string, userId: string, enabled: boolean): Promise<string> {
  const { data: row, error } = await client.from("cloud_state").select("handoff, handoff_at, enrolled_at").maybeSingle();
  if (error) return `no cloud_state (${error.message})`; // the migration isn't there yet
  const { data: cloud } = await client.from("computers").select("last_seen_at").eq("kind", "cloud").maybeSingle();
  if (!needsHandoff(enabled, row as CloudStateRow | null, Date.now(), (cloud?.last_seen_at as string | undefined) ?? null)) return "not-needed";
  const { data: pub } = await client.rpc("cloud_supervisor_key");
  if (typeof pub !== "string" || !pub) return "the cloud isn't set up yet (no supervisor key)";
  const token_hash = await oneTimeSignIn(client, config);
  if (!token_hash) return "couldn't get a sign-in for the cloud";
  const handoff: Handoff = { token_hash, ...handoffExtras(dataDir), from: hostname(), at: new Date().toISOString() };
  const { error: upErr } = await client.from("cloud_state").upsert({ user_id: userId, handoff: sealFor(pub, handoff), handoff_at: handoff.at, enrolled_at: null, updated_at: handoff.at });
  return upErr ? `couldn't save the hand-off (${upErr.message})` : "sent";
}

/** Checks every minute (and at start) while botd runs on the Mac. */
export function startCloudEnrollment(store: { settings(): { cloud_standby?: boolean }; userId: string }, client: SupabaseClient, config: SupabaseConfig, dataDir: string) {
  let said = "";
  const check = async () => {
    try {
      const r = await enrollOnce(client, config, dataDir, store.userId, store.settings().cloud_standby === true);
      if (r !== said && r !== "not-needed") console.log(`cloud: ${r}`);
      said = r;
    } catch (e) { console.error("cloud: enrolling:", (e as Error).message); }
  };
  setTimeout(check, 20_000).unref();
  setInterval(check, 60_000).unref();
}
