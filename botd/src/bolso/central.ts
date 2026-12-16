// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The central point's sign-in reaching this computer (central/, Cloudflare): the apps sign in there (code by
// e-mail, Google, Apple, GitHub) and hand botd the "central token" (ES256, 15 minutes); grant_type=bots_central
// checks it against the central point's public keys (/.well-known/jwks.json, kept 10 minutes, fetched again once
// when a token names a key we don't have) and opens a local session for the same account id.

import { webcrypto } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";

export type CentralClaims = { sub: string; email: string; approved: boolean; access: "pending" | "approved" | "denied"; exp: number; [k: string]: unknown };
type Jwk = { kty?: string; crv?: string; x?: string; y?: string; kid?: string };
export type CentralCheck = (token: string) => Promise<CentralClaims | null>;

/** Where the central point lives (BOTD_CENTRAL overrides): the Worker in central/, on Alex's Cloudflare account. */
export const DEFAULT_CENTRAL = "https://server.example.invalid";

const EC = { name: "ECDSA", namedCurve: "P-256" } as const;
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

/**
 * `url`: the central point's address (also the tokens' issuer). `fetch` is swappable so tests use a fake JWKS.
 * Answers the token's claims, or null for anything not signed by the central point, expired or for someone else.
 */
export function centralCheck(o: { url: string; fetch?: typeof fetch; ttlMs?: number }): CentralCheck {
  const base = o.url.replace(/\/+$/, ""), get = o.fetch ?? fetch, ttl = o.ttlMs ?? 10 * 60_000;
  let cache: { at: number; keys: Jwk[] } | null = null;
  let loading: Promise<Jwk[]> | null = null;
  async function keys(fresh: boolean): Promise<Jwk[]> {
    if (cache && !fresh && Date.now() - cache.at < ttl) return cache.keys;
    // One fetch at a time: many apps signing in at once share it.
    loading ??= (async () => {
      try {
        const r = await get(`${base}/.well-known/jwks.json`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error(`central jwks ${r.status}`);
        const keys = ((await r.json()) as { keys?: Jwk[] }).keys ?? [];
        cache = { at: Date.now(), keys };
        return keys;
      } finally { loading = null; }
    })();
    return loading;
  }
  return async (token: string) => {
    const [h, b, s] = String(token ?? "").split(".");
    if (!h || !b || !s) return null;
    let head: { alg?: string; kid?: string }, claims: CentralClaims;
    try { head = JSON.parse(Buffer.from(h, "base64url").toString()); claims = JSON.parse(Buffer.from(b, "base64url").toString()); } catch { return null; }
    if (head.alg !== "ES256") return null;
    let key = (await keys(false).catch(() => cache?.keys ?? [])).find((k) => k.kid === head.kid);
    if (!key) key = (await keys(true).catch(() => [] as Jwk[])).find((k) => k.kid === head.kid);
    if (!key || key.kty !== "EC") return null;
    try {
      const pub = await webcrypto.subtle.importKey("jwk", { kty: "EC", crv: key.crv, x: key.x, y: key.y }, EC, false, ["verify"]);
      if (!(await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64(s), new TextEncoder().encode(`${h}.${b}`)))) return null;
    } catch { return null; }
    if (claims.iss !== base || claims.aud !== "bots" || typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;
    if (typeof claims.sub !== "string" || !/^[0-9a-f-]{36}$/i.test(claims.sub) || typeof claims.email !== "string") return null;
    return claims;
  };
}

/**
 * The features Alex turned on for the account at the central point (claim `features`, central/src/features.ts), copied
 * into this computer's access row: the apps' my_features() (Supabase migration 40) reads them there, unchanged, here and
 * on the iPhone through the bridge. Called with every central token this computer sees (an app's sign-in, botd's own
 * token each time it renews, link.ts), so the copy is at most one token old. A token without the claim (from before it)
 * changes nothing. Written as a copy from the server (replica): not noted for the old server (sync.ts), no trigger.
 * Answers whether something changed.
 */
export async function followFeatures(db: PGlite, userId: string, features: unknown): Promise<boolean> {
  if (!Array.isArray(features) || !/^[0-9a-f-]{36}$/i.test(userId)) return false;
  const list = [...new Set(features.filter((f): f is string => typeof f === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(f)))].sort();
  return db.transaction(async (tx) => {
    await tx.exec(`set local session_replication_role = replica`);
    const r = await tx.query(`update public.access set features = $2::text[] where user_id = $1 and features is distinct from $2::text[]`, [userId, `{${list.join(",")}}`]);
    return (r.affectedRows ?? 0) > 0;
  });
}
