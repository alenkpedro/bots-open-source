// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// botd's own Supabase session (separate from the Mac app's, so the two never fight over
// refresh-token rotation). Stored in the data dir with mode 0600, like the local API token.

import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";
import { existsSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export type SupabaseConfig = { url: string; publishable_key: string };

/** URL + publishable key: env (from .env.local) first, then supabase.json written by `npm run login`. */
export function loadConfig(dataDir: string): SupabaseConfig | null {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (url && key) return { url, publishable_key: key };
  const p = join(dataDir, "supabase.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
}

export function saveConfig(dataDir: string, c: SupabaseConfig) {
  writeFileSync(join(dataDir, "supabase.json"), JSON.stringify(c, null, 2), { mode: 0o600 });
}

/** File-backed storage for supabase-js auth (one JSON file, 0600). */
function fileStorage(path: string) {
  const read = (): Record<string, string> => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});
  return {
    getItem: (k: string) => read()[k] ?? null,
    setItem: (k: string, v: string) => { const all = read(); all[k] = v; writeFileSync(path, JSON.stringify(all), { mode: 0o600 }); },
    removeItem: (k: string) => { const all = read(); delete all[k]; writeFileSync(path, JSON.stringify(all), { mode: 0o600 }); },
  };
}

export function makeClient(dataDir: string, c: SupabaseConfig): SupabaseClient {
  return createClient(c.url, c.publishable_key, {
    auth: { storage: fileStorage(join(dataDir, "session.json")), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, init).then(awayAsUnavailable) },
  });
}

/**
 * The server's machine resting (InstaBox's free plan: 409 machine_cooldown every 8 hours, for ~20 min to 2 h)
 * reads as the server being away (503), which the session waits out. As a 409 it was a refusal: the session
 * was dropped, botd restarted as nobody and asked to sign in again (Alex 02/11).
 */
export async function awayAsUnavailable(res: Response): Promise<Response> {
  if (res.status !== 409) return res;
  const text = await res.clone().text().catch(() => "");
  if (!/"code"\s*:\s*"machine_(cooldown|sleeping|paused|starting|stopped)"/.test(text)) return res;
  return new Response(text, { status: 503, statusText: "Service Unavailable", headers: res.headers });
}

export function forgetSession(dataDir: string) { rmSync(join(dataDir, "session.json"), { force: true }); }

/**
 * The app's hand-off (handoff.json, 0600): a one-time magic-link token the Mac app got for this
 * same account from the device-session Edge Function. Exchanged for botd's own session and deleted,
 * used or not.
 */
/**
 * botd signs itself in again from the Mac app's own sign-in (app-session-*.json, 0600, in this same
 * folder): the app's access token asks the device-session Edge Function for a one-time token for
 * this account, like the app's hand-off. Only the access token is used, never the app's refresh
 * token (refreshing it would sign the app out). Before, a lost session left botd restarting forever
 * until the app noticed, and only for agents the app installed.
 */
export async function signInFromAppSession(client: SupabaseClient, dataDir: string, c: SupabaseConfig, now = Date.now()): Promise<Session | null> {
  // The session itself (not the sign-in's code verifier, which isn't JSON), and the one of this server: after the
  // move to the Bots' own server (28/10) the old project's file stays next to the new one.
  let file: string | undefined;
  try {
    const sessions = readdirSync(dataDir).filter((n) => /^app-session-.+-auth-token\.json$/.test(n));
    const ours = `app-session-sb-${new URL(c.url).hostname.split(".")[0]}-auth-token.json`;
    file = sessions.includes(ours) ? ours : sessions[0];
  } catch { return null; }
  if (!file) return null;
  try {
    const s = JSON.parse(readFileSync(join(dataDir, file), "utf8")) as Record<string, unknown>;
    const access = (s.accessToken ?? s.access_token) as string | undefined;
    const exp = Number(s.expiresAt ?? s.expires_at ?? 0);
    const expiresMs = exp > 1e12 ? exp : exp * 1000;
    if (!access || expiresMs - now < 60_000) {
      console.error("the app's own sign-in on this Mac has expired: opening the Bots app signs botd in again");
      return null;
    }
    const r = await fetch(`${c.url.replace(/\/$/, "")}/functions/v1/device-session`, {
      method: "POST", headers: { Authorization: `Bearer ${access}`, apikey: c.publishable_key }, signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) { console.error(`signing in from the app's session failed (${r.status})`); return null; }
    const { token_hash } = await r.json() as { token_hash?: string };
    if (!token_hash) return null;
    const { data, error } = await client.auth.verifyOtp({ token_hash, type: "magiclink" });
    if (error) { console.error("signing in from the app's session failed:", error.message); return null; }
    console.log("signed in again from the app's session on this Mac");
    return data.session;
  } catch (e) { console.error("signing in from the app's session failed:", (e as Error).message); return null; }
}

/** Whether the session on file still signs requests in. Only a "no" from Supabase counts: offline,
 *  it's kept (a dropped session would leave botd stopped until the network comes back). */
export async function sessionWorks(client: SupabaseClient): Promise<boolean> {
  try {
    const { data, error } = await client.auth.getUser();
    if (data.user) return true;
    if (!error) return false;
    const status = (error as { status?: number }).status ?? 0;
    return !(status === 401 || status === 403 || /jwt|session|refresh|not found|invalid/i.test(error.message));
  } catch { return true; }
}

export async function signInFromApp(client: SupabaseClient, dataDir: string) {
  const p = join(dataDir, "handoff.json");
  if (!existsSync(p)) return null;
  try {
    const { token_hash } = JSON.parse(readFileSync(p, "utf8")) as { token_hash?: string };
    if (!token_hash) return null;
    const { data, error } = await client.auth.verifyOtp({ token_hash, type: "magiclink" });
    if (error) { console.error("app sign-in hand-off failed:", error.message); return null; }
    return data.session;
  } catch { return null; } finally { rmSync(p, { force: true }); }
}
