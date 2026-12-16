// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A second sign-in for your own Mac's agent (botd), asked by the Bots app you're signed in to.
// It answers a one-time magic-link token for the caller's own account (never anyone else's), and
// sends no e-mail: the app hands the token to botd, which exchanges it for a session of its own,
// so the app and botd never share (and fight over) one refresh token.
// Deploy with "Verify JWT" off: the function checks the caller's session itself.
//
// Also with the central point's token (central/, Cloudflare, 14/11, "sem perder nada"): a brand-new computer of
// someone whose data is still only here has no session on this server, only the central one. The central token
// (ES256, checked against CENTRAL_URL's /.well-known/jwks.json) names the same account id (the accounts were
// imported there with their ids here) and e-mail; both must match a user here. botd then brings the data home.

import { createClient } from "jsr:@supabase/supabase-js@2";

function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string; } catch { return ""; }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });
const CENTRAL = (Deno.env.get("CENTRAL_URL") ?? "https://server.example.invalid").replace(/\/+$/, "");

type Jwk = { kty?: string; crv?: string; x?: string; y?: string; kid?: string };
let jwks: { at: number; keys: Jwk[] } | null = null;
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

/** The central token's account ({id, email}), or null when it isn't one (signed elsewhere, expired, another audience). */
async function centralAccount(jwt: string): Promise<{ id: string; email: string } | null> {
  const [h, b, s] = jwt.split(".");
  if (!h || !b || !s) return null;
  let head: { alg?: string; kid?: string }, claims: Record<string, unknown>;
  try { head = JSON.parse(new TextDecoder().decode(unb64(h))); claims = JSON.parse(new TextDecoder().decode(unb64(b))); } catch { return null; }
  if (head.alg !== "ES256" || claims.iss !== CENTRAL || claims.aud !== "bots") return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now() || typeof claims.sub !== "string" || typeof claims.email !== "string") return null;
  for (const fresh of [false, true]) {
    if (fresh || !jwks || Date.now() - jwks.at > 600_000) {
      const r = await fetch(`${CENTRAL}/.well-known/jwks.json`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
      if (!r?.ok) return null;
      jwks = { at: Date.now(), keys: ((await r.json()) as { keys?: Jwk[] }).keys ?? [] };
    }
    const k = jwks.keys.find((x) => x.kid === head.kid && x.kty === "EC");
    if (!k) continue;
    const pub = await crypto.subtle.importKey("jwk", { kty: "EC", crv: k.crv, x: k.x, y: k.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64(s), new TextEncoder().encode(`${h}.${b}`));
    return ok ? { id: claims.sub.toLowerCase(), email: claims.email.toLowerCase() } : null;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return new Response("sign in first", { status: 401 });
  let email: string | undefined;
  const central = await centralAccount(jwt).catch(() => null);
  if (central) {
    // The same id AND the same e-mail here: an account the central point made on its own isn't anyone's here.
    const { data, error } = await admin.auth.admin.getUserById(central.id);
    if (error || !data?.user?.email || data.user.email.toLowerCase() !== central.email) return new Response("no such account here", { status: 404 });
    email = data.user.email;
  } else {
    const { data: { user }, error } = await admin.auth.getUser(jwt);
    if (error || !user?.email) return new Response("sign in first", { status: 401 });
    email = user.email;
  }
  const { data, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const token_hash = data?.properties?.hashed_token;
  if (linkError || !token_hash) return new Response(linkError?.message ?? "no token", { status: 500 });
  return Response.json({ token_hash, email });
});
