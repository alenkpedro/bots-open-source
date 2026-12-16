// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The account at the central point for the page (centralClient.ts; SupabaseStore.swift's `central`, 14/11): sign-in,
// approval, the access list, deleting the account, and the session on this PC's database that the data uses (with the
// central token while it's fresh, else this PC's key). Done here, not in the page: the central point answers no CORS to
// the app, the session is a file in the data folder, and the tokens never reach the page (only the data session does).
//
// Each call answers { ok, value } or { ok: false, error, status, code }: the page gets the central point's own words,
// without Electron's "Error invoking remote method" in front.

import { readFileSync, rmSync } from "node:fs";
import { release } from "node:os";
import { app, shell } from "electron";
import { handle } from "../ipc.ts";
import { independent, dataPath } from "../paths.ts";
import { writePrivate } from "../files.ts";
import { CentralClient, CentralError, DEFAULT_CENTRAL, accessState } from "../centralClient.ts";
import { active, config, appKey, localSession, oldServerConfig, restartAgent } from "./bolso.ts";
import { accountHome, type AccountHome } from "../centralClient.ts";

const sessionFile = () => dataPath("central", "session.json");
const rolesFile = () => dataPath("central", "roles.json");

/** BOTS_CENTRAL (development: `wrangler dev` on this computer) or the real one, the same botd checks the tokens with. */
export const central = new CentralClient({
  base: process.env.BOTS_CENTRAL || DEFAULT_CENTRAL,
  read: () => { try { return readFileSync(sessionFile(), "utf8"); } catch { return null; } },
  write: (text) => { if (text == null) rmSync(sessionFile(), { force: true }); else writePrivate(sessionFile(), text); },
});

/** The computer's database didn't open a session for the account (DataSessionError on the Mac). */
export class DataSessionError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code === "email_exists" ? "Este computador já tem outra conta com o seu e-mail. Fale com a gente pelo site."
      : status === 403 ? "Este computador não tem a sua conta. Saia e entre com a conta dele."
      : status === 0 ? "O banco deste computador não respondeu."
      : `O seu computador não abriu a sua conta (${status}).`);
    this.status = status; this.code = code;
  }
}

/**
 * A session on this PC's database for the central account. Once the central token expired, with this PC's key instead
 * (so opening the app renews nothing at the central point), when the database is this account's. `fresh`: the central
 * token even if it has to be renewed (a first sign-in here, or the approval just changed): botd checks it, makes the
 * account there the first time with the same id and copies the approval.
 */
export async function dataSession(fresh = false): Promise<{ access_token: string; refresh_token: string }> {
  if (independent) {
    const a = active();
    if (!a) throw new DataSessionError(0, "not_ready");
    return localSession(a.user_id);
  }
  const me = central.current();
  const c = config();
  if (!me) throw new CentralError(401, "no_session", "Entre na sua conta primeiro.");
  if (!c) throw new DataSessionError(0, "not_ready");
  if (!fresh && me.expired && active()?.user_id === me.id && appKey()) return localSession(me.id);
  const token = await central.token(fresh);
  let r: Response;
  try {
    r = await fetch(`${c.url}/auth/v1/token?grant_type=bots_central`, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: c.publishable_key }, body: JSON.stringify({ central_token: token }), signal: AbortSignal.timeout(20_000),
    });
  } catch { throw new DataSessionError(0, "network"); }
  const j = await r.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; error_code?: string };
  if (r.status !== 200 || !j.access_token || !j.refresh_token) throw new DataSessionError(r.status, j.error_code ?? "");
  return { access_token: j.access_token, refresh_token: j.refresh_token };
}

/** Where the account's data is, as the central point says it now (/auth/v1/user, a read: no write there); the session's
 *  copy when it doesn't answer (LocalServer.home, "sem perder nada", 14/11). */
async function home(): Promise<AccountHome | null> {
  try {
    const u = await central.request<{ app_metadata?: Record<string, unknown> }>("/auth/v1/user", { token: await central.token(), timeoutMs: 10_000 });
    const h = accountHome(u.app_metadata);
    if (h) return h;
  } catch { /* the copy kept here */ }
  return accountHome(central.stored()?.user.app_metadata);
}

/**
 * botd's sign-in on the old server for a PC that never had one there (LocalServer.handOffFromServer): the old server's
 * device-session takes the central token (same account id and e-mail) and answers a one-time token, which botd trades
 * for its own session (handoff.json, read once by botd's signInFromApp); then botd starts again to bring the data home.
 */
async function handOffFromServer(): Promise<"ok" | "down" | "refused"> {
  const old = oldServerConfig();
  if (!old) return "down";
  let token: string;
  try { token = await central.token(); } catch { return "down"; }
  let r: Response;
  try {
    r = await fetch(`${old.url}/functions/v1/device-session`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, ...(old.publishable_key ? { apikey: old.publishable_key } : {}) }, signal: AbortSignal.timeout(20_000),
    });
  } catch { return "down"; }
  if (r.status >= 500 || r.status === 409) return "down"; // 409: InstaBox's machine resting
  const t = await r.json().catch(() => null) as { token_hash?: string } | null;
  if (r.status !== 200 || !t?.token_hash) return "refused";
  writePrivate(dataPath("handoff.json"), JSON.stringify({ token_hash: t.token_hash }));
  restartAgent();
  return "ok";
}

type Roles = Record<string, string>;
const readRoles = (): Roles => { try { return JSON.parse(readFileSync(rolesFile(), "utf8")) as Roles; } catch { return {}; } };

/**
 * Admin or moderator at the central point (/admin/me). Kept here per account and asked again only while the token is
 * fresh (or never asked), so it never renews one by itself (SupabaseStore.isAccessAdmin).
 */
async function isAdmin(): Promise<boolean> {
  const me = central.current();
  if (!me) return false;
  const roles = readRoles();
  if (!me.expired || roles[me.id] == null) {
    try { roles[me.id] = (await central.request<{ role: string }>("/admin/me", { token: await central.token() })).role; }
    catch (e) { if (e instanceof CentralError && (e.status === 401 || e.status === 403)) roles[me.id] = "none"; }
    writePrivate(rolesFile(), JSON.stringify(roles));
  }
  return roles[me.id] === "admin" || roles[me.id] === "moderator";
}

type Answer = { ok: true; value: unknown } | { ok: false; error: string; status: number; code: string };
const answer = (fn: (...args: any[]) => unknown) => async (...args: unknown[]): Promise<Answer> => {
  try { return { ok: true, value: await fn(...args) }; }
  catch (e) {
    const status = e instanceof CentralError || e instanceof DataSessionError ? e.status : 0;
    const code = e instanceof CentralError || e instanceof DataSessionError ? e.code : "";
    return { ok: false, error: e instanceof Error ? e.message : String(e), status, code };
  }
};

handle("central", {
  /** The account kept on this PC (no network): id, e-mail, the approval its token says, the name Google or GitHub gave. */
  current: answer(async () => {
    if (!independent) return central.current();
    for (let i = 0; i < 300; i++) {
      const a = active();
      if (a && config()?.url === "http://127.0.0.1:54322" && appKey())
        return { id: a.user_id, email: a.email, access: "approved", expired: false, meta: {}, independent: true };
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error("O banco local não abriu. Confira o registro do agente.");
  }),
  providers: answer(() => central.providers()),
  sendCode: answer((email: string) => central.sendCode(email)),
  verify: answer((email: string, code: string) => central.verify(email, code)),
  /** Google or GitHub in the browser; it comes back as bots-app://auth-callback (callback). */
  oauth: answer(async (provider: "google" | "github") => { await shell.openExternal(central.authorizeURL(provider)); return true; }),
  callback: answer((url: string) => central.fromCallback(url)),
  signOut: answer(() => central.signOut()),
  deleteAccount: answer(() => central.deleteUser()),
  access: answer(async () => { const a = await central.access(); return { status: accessState(a.status), changed: a.changed }; }),
  isAdmin: answer(() => isAdmin()),
  /** Who is waiting or was refused (the admin's and moderators' list). */
  accessRequests: answer(async () => {
    type Row = { user_id: string; email: string | null; name: string | null; status: string; requested_at: number };
    const rows = await central.request<Row[]>("/admin/access", { query: { status: "waiting" }, token: await central.token() });
    return (Array.isArray(rows) ? rows : []).map((r) => ({ id: r.user_id, email: r.email, name: r.name, status: r.status, requestedAt: r.requested_at * 1000 }));
  }),
  decide: answer(async (userId: string, approve: boolean) => {
    await central.request(`/admin/access/${encodeURIComponent(userId)}`, { method: "POST", body: { approve }, token: await central.token() });
    return true;
  }),
  dataSession: answer((fresh?: boolean) => dataSession(!!fresh)),
  home: answer(() => home()),
  handOff: answer(() => handOffFromServer()),
  /** "Pedir seus dados ao Alex" (SupabaseStore.askForServerCopy): a note in his panel's feedback; he keeps the old
   *  server's full copy and sends it. */
  askForData: answer(async () => {
    const me = central.current();
    await central.request("/signals/v1/feedback", { method: "POST", token: await central.token(), body: {
      body: `Pedido de dados: ${me?.email ?? "?"} não conseguiu trazer os dados do servidor antigo para um computador novo (nem por backup). Mande a cópia.`,
      device: "windows", app_version: app.getVersion(), os_version: `Windows ${release()}`,
    } });
    return true;
  }),
});
