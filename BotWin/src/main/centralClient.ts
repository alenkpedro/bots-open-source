// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The account at the central point (central/, a Worker on Cloudflare's free plan; central/README.md), the Windows side of
// SupabaseStore.swift's `central` (BotMac, 14/11: local by default). Sign-in by a 6-digit code by e-mail, or Google and
// GitHub in the browser (PKCE, back through bots-app://auth-callback). The data isn't there: it lives in botd's database on
// this PC (botd/src/bolso), reached with a session of its own (features/central.ts dataSession).
//
// The session is a file only this account reads (0600, in the app's data folder), never the OS keychain, and it is never
// renewed in the background: every renewal is a write in the free plan's database (central/README.md, "Os apps não devem
// renovar a sessão central sozinhos"). It's renewed only when a fresh token is asked for and the one kept has expired.
// No Electron here, so the tests run it with a fake fetch and an in-memory file.

import { createHash, randomBytes } from "node:crypto";

export const DEFAULT_CENTRAL = "https://server.example.invalid";
/** Where Google and GitHub come back to (the only redirect the central point allows: REDIRECT_URLS). */
export const AUTH_CALLBACK = "bots-app://auth-callback";

export type CentralUser = {
  id: string; email?: string | null;
  app_metadata?: { access?: string; provider?: string } & Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};
export type CentralSession = { access_token: string; refresh_token: string; expires_at: number; user: CentralUser };
/** What the screens need from the session kept here (no network). */
export type CentralMe = { id: string; email: string; access: string | null; expired: boolean; meta: Record<string, unknown> };

/** The central point said no, or didn't answer (CentralError on the Mac). */
export class CentralError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, said?: string | null) {
    // The e-mail that didn't go says so in its own words (central codes.ts); any other 5xx is the service being down.
    super(code === "email_send_failed" && said ? said
      : status === 0 || status >= 500 ? "O serviço de contas dos Bots não respondeu. Tente de novo daqui a pouco."
      : said || `O serviço de contas dos Bots recusou o pedido (${status}).`);
    this.status = status; this.code = code;
  }
}

/** The claims of a JWT, read without checking it (the central point and botd check it; here it only says what it said). */
export function claims(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1] ?? "";
    return JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as Record<string, unknown>;
  } catch { return {}; }
}

/** PKCE (RFC 7636): a verifier kept here, its S256 challenge sent. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export class CentralClient {
  readonly base: string;
  private readonly read: () => string | null;
  private readonly write: (text: string | null) => void;
  private readonly fetch: Fetch;
  private readonly now: () => number;
  /** The browser sign-in on its way: its verifier, for the callback (once, 10 minutes). */
  private pending: { verifier: string; until: number } | null = null;
  /** One renewal at a time: two at once would spend the refresh token twice. */
  private renewing: Promise<CentralSession> | null = null;

  constructor(o: { base: string; read: () => string | null; write: (text: string | null) => void; fetch?: Fetch; now?: () => number }) {
    this.base = o.base.replace(/\/+$/, "");
    this.read = o.read; this.write = o.write;
    this.fetch = o.fetch ?? ((url, init) => fetch(url, init));
    this.now = o.now ?? (() => Date.now());
  }

  /** The session kept here, as it is (no network). */
  stored(): CentralSession | null {
    const t = this.read();
    if (!t) return null;
    try {
      const s = JSON.parse(t) as CentralSession;
      return s?.access_token && s.refresh_token && s.user?.id ? s : null;
    } catch { return null; }
  }
  /** Expired, with half a minute to spare (a token that dies on its way is as good as dead). */
  expired(s: CentralSession): boolean { return s.expires_at * 1000 - 30_000 <= this.now(); }

  current(): CentralMe | null {
    const s = this.stored();
    if (!s) return null;
    const said = s.user.app_metadata?.access ?? claims(s.access_token).access;
    return {
      id: s.user.id.toLowerCase(), email: String(s.user.email ?? claims(s.access_token).email ?? "").toLowerCase(),
      access: typeof said === "string" ? said : null, expired: this.expired(s), meta: s.user.user_metadata ?? {},
    };
  }

  private keep(s: CentralSession) {
    const at = typeof s.expires_at === "number" ? s.expires_at : Math.floor(this.now() / 1000) + 900;
    this.write(JSON.stringify({ access_token: s.access_token, refresh_token: s.refresh_token, expires_at: at, user: s.user }));
    return this.stored()!;
  }
  forget() { this.write(null); this.pending = null; }

  /** One request to the central point: its JSON, or a CentralError with its own words (GoTrue's `msg`). */
  async request<T = unknown>(path: string, o: { method?: string; query?: Record<string, string>; body?: unknown; token?: string; timeoutMs?: number } = {}): Promise<T> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = {};
    if (o.body !== undefined) headers["Content-Type"] = "application/json";
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    let r: { status: number; text(): Promise<string> };
    try {
      r = await this.fetch(url.toString(), { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: AbortSignal.timeout(o.timeoutMs ?? 15_000) });
    } catch { throw new CentralError(0, "network"); }
    const text = await r.text().catch(() => "");
    let json: Record<string, unknown> | null = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (r.status < 200 || r.status >= 300) {
      throw new CentralError(r.status, String(json?.error_code ?? json?.error ?? ""), (json?.msg ?? json?.error_description ?? null) as string | null);
    }
    return (json ?? {}) as T;
  }

  /** A token for the account: the one kept while it's fresh, renewed only when it expired (or `fresh`). */
  async token(fresh = false): Promise<string> {
    const s = this.stored();
    if (!s) throw new CentralError(401, "no_session", "Entre na sua conta primeiro.");
    if (!fresh && !this.expired(s)) return s.access_token;
    return (await this.refresh()).access_token;
  }
  /** Renews the session now: a new pair (the refresh token changes at each use) and what the account is now. */
  refresh(): Promise<CentralSession> {
    this.renewing ??= (async () => {
      const s = this.stored();
      if (!s) throw new CentralError(401, "no_session", "Entre na sua conta primeiro.");
      try {
        return this.keep(await this.request<CentralSession>("/auth/v1/token", { method: "POST", query: { grant_type: "refresh_token" }, body: { refresh_token: s.refresh_token } }));
      } catch (e) {
        // Gone at the central point (signed out everywhere, refused, the account deleted): signed out here too.
        if (e instanceof CentralError && e.status === 400 && e.code.startsWith("refresh_token")) { this.forget(); throw new CentralError(401, e.code, "Sua entrada venceu. Entre de novo."); }
        throw e;
      }
    })().finally(() => { this.renewing = null; });
    return this.renewing;
  }

  /** Google and GitHub, the ones turned on at the central point. Nothing when it doesn't answer. */
  async providers(): Promise<string[]> {
    try {
      const j = await this.request<{ external?: Record<string, boolean> }>("/auth/v1/settings", { timeoutMs: 8000 });
      return ["google", "github"].filter((p) => j.external?.[p] === true);
    } catch { return []; }
  }
  /** A 6-digit code by e-mail: signs in, or makes the account the first time. */
  async sendCode(email: string) { await this.request("/auth/v1/otp", { method: "POST", body: { email: email.trim().toLowerCase(), create_user: true } }); }
  async verify(email: string, code: string): Promise<CentralMe> {
    this.keep(await this.request<CentralSession>("/auth/v1/verify", { method: "POST", body: { type: "email", email: email.trim().toLowerCase(), token: code.replace(/\D/g, "") } }));
    return this.current()!;
  }
  /** The browser sign-in's address (the verifier stays here until the callback). */
  authorizeURL(provider: "google" | "github", redirect = AUTH_CALLBACK): string {
    const { verifier, challenge } = pkcePair();
    this.pending = { verifier, until: this.now() + 10 * 60_000 };
    const u = new URL(`${this.base}/auth/v1/authorize`);
    u.searchParams.set("provider", provider);
    u.searchParams.set("redirect_to", redirect);
    u.searchParams.set("code_challenge", challenge);
    u.searchParams.set("code_challenge_method", "s256");
    return u.toString();
  }
  /** Back from the browser: bots-app://auth-callback?code=… (or ?error=…) becomes the session. */
  async fromCallback(link: string): Promise<CentralMe> {
    const u = new URL(link);
    const q = new URLSearchParams([...u.searchParams, ...new URLSearchParams(u.hash.slice(1))]);
    if (q.get("error")) throw new CentralError(400, q.get("error")!, q.get("error_description") || "A entrada foi cancelada.");
    const code = q.get("code");
    const p = this.pending;
    if (!code || !p || p.until < this.now()) throw new CentralError(400, "flow_state_not_found", "Essa entrada venceu. Tente de novo pelo botão do Google ou do GitHub.");
    this.pending = null;
    this.keep(await this.request<CentralSession>("/auth/v1/token", { method: "POST", query: { grant_type: "pkce" }, body: { auth_code: code, code_verifier: p.verifier } }));
    return this.current()!;
  }

  /** Only this device: its line of sessions ends at the central point (when it answers), and the file goes. */
  async signOut() {
    try { await this.request("/auth/v1/logout", { method: "POST", query: { scope: "local" }, token: await this.token(), timeoutMs: 8000 }); } catch { /* signed out here anyway */ }
    this.forget();
  }
  /** Excluir a conta at the central point (the data on this PC goes first, from the app). */
  async deleteUser() {
    await this.request("/auth/v1/user", { method: "DELETE", token: await this.token() });
    this.forget();
  }

  /**
   * Approval, from the token's claim with no request while it says "approved" (the usual case). Waiting or refused: asked
   * again (/auth/v1/access, the waiting screen's look); a change renews the token once, so the next look is free again.
   * `changed`: the computer's database needs the new approval (it hides the data until then).
   */
  async access(): Promise<{ status: string; changed: boolean }> {
    const me = this.current();
    if (!me) return { status: "approved", changed: false };
    if (me.access === "approved") return { status: "approved", changed: false };
    let now: string;
    try { now = (await this.request<{ status: string }>("/auth/v1/access", { token: await this.token() })).status; }
    catch { return { status: me.access ?? "approved", changed: false }; }
    if (now === me.access) return { status: now, changed: false };
    const renewed = await this.refresh().then(() => true, () => false);
    return { status: now, changed: renewed };
  }
}

/** Where the account's data is (central users.ts homeClaims): from the old server ("server") or not, and whether a
 *  computer already brought it home (moved_at). null: a session from before the central point said it. */
export type AccountHome = { fromServer: boolean; moved: boolean };
export function accountHome(meta: Record<string, unknown> | null | undefined): AccountHome | null {
  const origin = meta?.origin;
  if (typeof origin !== "string") return null;
  return { fromServer: origin === "server", moved: meta?.moved_at != null && meta.moved_at !== "" };
}

/** The approval said as the app's three states (anything else waits). */
export const accessState = (s: string | null | undefined): "approved" | "pending" | "denied" =>
  s === "approved" ? "approved" : s === "denied" ? "denied" : "pending";
