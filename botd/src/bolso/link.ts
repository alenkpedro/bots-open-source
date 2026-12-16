// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// This computer's own way to the central point (central/, Cloudflare): when an app signs in here with a central
// token (grant bots_central), botd uses that token once to enroll this computer (POST /computer/v1/enroll) and
// keeps the key it gets (bolso/central.json, 0600, one per account). From then on botd trades the key for a central
// token of its own (15 minutes, kept in memory) for what only the central point does: Apple's push, Google's token
// refresh, the cloud voice, the update links, the routines' mailbox and the panel's signals. A key the central
// point no longer knows (the computer was removed, the account excluded) is forgotten, and the next sign-in in
// an app enrolls again.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";

type Keys = Record<string, { computer_id: string; key: string }>;
export type CentralLink = {
  readonly base: string;
  /** Whether this account has a key on this computer. */
  has(userId: string): boolean;
  /** Enrolls this computer with an app's central token (once per account; again only after the key is lost). */
  enroll(userId: string, appToken: string): Promise<boolean>;
  /** A central token of this computer's own for the account, or null when it isn't enrolled (or the key stopped working). */
  token(userId: string): Promise<string | null>;
  /** A request to the central point as this computer, for the account. Null when it isn't enrolled. */
  call(userId: string, path: string, init?: RequestInit): Promise<Response | null>;
};

/** `onToken`: called with the claims of each new token of this computer's own (what the central point says of the
 *  account now: its access, its features), so what this computer keeps from it follows (index.ts: followFeatures). */
export function centralLink(o: { base: string; file: string; fetch?: typeof fetch; name?: string; log?: (m: string) => void;
  onToken?: (userId: string, claims: Record<string, unknown>) => void }): CentralLink {
  const base = o.base.replace(/\/+$/, ""), get = o.fetch ?? fetch, log = o.log ?? (() => {});
  const read = (): Keys => { try { return existsSync(o.file) ? JSON.parse(readFileSync(o.file, "utf8")) as Keys : {}; } catch { return {}; } };
  const write = (k: Keys) => writeFileSync(o.file, JSON.stringify(k, null, 2), { mode: 0o600 });
  const tokens = new Map<string, { token: string; until: number }>();
  const enrolling = new Map<string, Promise<boolean>>();

  async function token(userId: string): Promise<string | null> {
    const had = tokens.get(userId);
    if (had && had.until > Date.now()) return had.token;
    const k = read()[userId];
    if (!k) return null;
    const r = await get(`${base}/auth/v1/token?grant_type=computer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(k), signal: AbortSignal.timeout(15_000) });
    if (r.status === 400) {
      // The central point doesn't know this key any more: forgotten, so the next app sign-in enrolls again.
      const all = read(); delete all[userId]; write(all); tokens.delete(userId);
      log("central: a chave deste computador não vale mais; entre de novo no app para ligar");
      return null;
    }
    if (!r.ok) throw new Error(`central token ${r.status}`);
    const t = await r.json() as { access_token: string; expires_in: number };
    // A minute early, so a request never leaves with a token about to end.
    tokens.set(userId, { token: t.access_token, until: Date.now() + Math.max(30, t.expires_in - 60) * 1000 });
    if (o.onToken) {
      // Straight from the central point over HTTPS, so its payload is read as it is (botd doesn't need to check it).
      try { o.onToken(userId, JSON.parse(Buffer.from(t.access_token.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>); }
      catch (e) { log(`central: o token novo não deu para ler: ${(e as Error).message}`); }
    }
    return t.access_token;
  }

  return {
    base,
    has: (userId) => !!read()[userId],
    enroll(userId, appToken) {
      if (read()[userId]) return Promise.resolve(true);
      let p = enrolling.get(userId);
      if (!p) {
        p = (async () => {
          const r = await get(`${base}/computer/v1/enroll`, { method: "POST", headers: { authorization: `Bearer ${appToken}`, "content-type": "application/json" },
            body: JSON.stringify({ name: o.name ?? hostname() }), signal: AbortSignal.timeout(15_000) });
          if (!r.ok) { log(`central: não deu para ligar este computador (${r.status})`); return false; }
          const k = await r.json() as { computer_id: string; key: string };
          write({ ...read(), [userId]: { computer_id: k.computer_id, key: k.key } });
          log("central: este computador está ligado à conta");
          return true;
        })().finally(() => enrolling.delete(userId));
        enrolling.set(userId, p);
      }
      return p;
    },
    token,
    async call(userId, path, init = {}) {
      const t = await token(userId);
      if (!t) return null;
      const headers = new Headers(init.headers);
      headers.set("authorization", `Bearer ${t}`);
      if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
      return get(`${base}${path}`, { ...init, headers });
    },
  };
}

/** What botd's own callers and this computer's apps asked of the old Edge Functions, now answered by the central point. */
export const CENTRAL_FUNCTIONS = ["google-oauth", "fish-tts", "download", "push"];
/** The central point's own routes this computer's apps (and the iPhone through the bridge) reach through the local
 *  server, as they are: the notices on now (they lived in the old server's `announcements`) and "Sugerir uma ideia"
 *  (central/README.md, "Quadro, avisos" and "sinais"). Path → the one method that goes. */
export const CENTRAL_ROUTES: Readonly<Record<string, string>> = { "/announcements/v1": "GET", "/signals/v1/idea": "POST" };
type Forward = { method: string; search: string; body?: Uint8Array; contentType?: string; signal?: AbortSignal };

/** The local server's /functions/v1/<name>, sent on to the central point as this computer, for the signed-in account. */
export function forwardFunction(link: CentralLink, userId: string, name: string, o: Forward): Promise<Response> {
  if (!CENTRAL_FUNCTIONS.includes(name)) return Promise.resolve(Response.json({ error: "not available on this computer" }, { status: 404 }));
  return forward(link, userId, `/functions/v1/${name}`, o);
}

/** One of CENTRAL_ROUTES on the local server, sent on to the central point as this computer, for the signed-in account. */
export function forwardRoute(link: CentralLink, userId: string, path: string, o: Forward): Promise<Response> {
  if (CENTRAL_ROUTES[path] !== o.method.toUpperCase()) return Promise.resolve(Response.json({ error: "not available on this computer" }, { status: 404 }));
  return forward(link, userId, path, o);
}

async function forward(link: CentralLink, userId: string, path: string, o: Forward): Promise<Response> {
  const notLinked = () => Response.json({ error: "this computer isn't linked to the central point yet: sign in again in the Bots app" }, { status: 503 });
  try {
    const r = await link.call(userId, `${path}${o.search}`, {
      method: o.method, signal: o.signal, redirect: "manual",
      ...(o.body?.length && o.method !== "GET" && o.method !== "HEAD" ? { body: o.body as BodyInit } : {}),
      headers: o.contentType ? { "content-type": o.contentType } : {},
    });
    return r ?? notLinked();
  } catch (e) {
    return Response.json({ error: `central point unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}
