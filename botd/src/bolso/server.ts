// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' database on this computer answering the way Supabase does (Bots local, replica/local.md), so the
// apps and botd only change the address they talk to. REST in PostgREST's shape, as far as the apps use it:
// select with columns, eq/neq/lt/lte/gt/gte/like/ilike/is/in/cs/cd and not., order, limit/offset/Range,
// single, insert/upsert/update/delete, rpc. Each request runs as the token's account, so the database's own
// access rules hold. Login in GoTrue's shape: a session from this computer's key (the Mac app) or a password,
// renewed with its refresh token (kept in the database: a botd restart signs nobody out), the user, sign-out.

import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { localWrites } from "./independent.ts";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { handleStorage } from "./storage.ts";
import { followFeatures, type CentralCheck } from "./central.ts";

export type Claims = { sub?: string; role?: string; email?: string; exp?: number; [k: string]: unknown };
type Reply = { status: number; body: unknown; headers?: Record<string, string> };
type Tx = Transaction | PGlite;

const b64u = (b: string | Buffer) => Buffer.from(b).toString("base64url");
export function signJwt(claims: Claims, secret: string): string {
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), body = b64u(JSON.stringify(claims));
  return `${head}.${body}.${b64u(createHmac("sha256", secret).update(`${head}.${body}`).digest())}`;
}
export function verifyJwt(token: string | null | undefined, secret: string): Claims | null {
  const [h, b, s] = String(token ?? "").split(".");
  if (!h || !b || !s) return null;
  const want = createHmac("sha256", secret).update(`${h}.${b}`).digest(), got = Buffer.from(s, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(b, "base64url").toString()) as Claims;
    return c.exp && c.exp * 1000 < Date.now() ? null : c;
  } catch { return null; }
}

class HttpError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
const IDENT = /^[a-z_][a-z0-9_]*$/;
const q = (id: string) => { if (!IDENT.test(id)) throw new HttpError(400, "PGRST100", `bad name: ${id}`); return `"${id}"`; };

/** "eq.5", "in.(a,b)", "not.is.null", "cs.{\"k\":1}" → SQL for one column, its values appended. */
function filterSql(col: string, raw: string, values: unknown[]): string {
  let neg = false, v = raw;
  if (v.startsWith("not.")) { neg = true; v = v.slice(4); }
  const dot = v.indexOf("."), op = v.slice(0, dot), arg = v.slice(dot + 1);
  const p = (x: unknown = arg) => { values.push(x); return `$${values.length}`; };
  const sql = (() => {
    switch (op) {
      case "eq": return `${q(col)} = ${p()}`;
      case "neq": return `${q(col)} <> ${p()}`;
      case "lt": return `${q(col)} < ${p()}`;
      case "lte": return `${q(col)} <= ${p()}`;
      case "gt": return `${q(col)} > ${p()}`;
      case "gte": return `${q(col)} >= ${p()}`;
      case "like": return `${q(col)} like ${p(arg.replaceAll("*", "%"))}`;
      case "ilike": return `${q(col)} ilike ${p(arg.replaceAll("*", "%"))}`;
      case "is": return `${q(col)} is ${({ null: "null", true: "true", false: "false", unknown: "unknown" } as Record<string, string>)[arg] ?? "null"}`;
      case "in": {
        const items = arg.replace(/^\(|\)$/g, "").match(/("([^"\\]|\\.)*"|[^,]+)/g) ?? [];
        return `${q(col)} = any(${p(items.map((s) => s.replace(/^"|"$/g, "").replace(/\\(.)/g, "$1")))})`;
      }
      // Contains / contained by: a JSON value (jsonb columns) or an array literal {a,b}.
      case "cs": case "cd": return `${q(col)} ${op === "cs" ? "@>" : "<@"} ${p()}${/^\{[^:"]*\}$/.test(arg) ? "" : "::jsonb"}`;
      default: throw new HttpError(400, "PGRST100", `unknown operator: ${op}`);
    }
  })();
  return neg ? `not (${sql})` : sql;
}
const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns", "or", "and"]);
function whereSql(params: URLSearchParams, values: unknown[]): string {
  const parts: string[] = [];
  for (const [k, v] of params) if (!RESERVED.has(k)) parts.push(filterSql(k, v, values));
  return parts.length ? ` where ${parts.join(" and ")}` : "";
}
const selectList = (s: string | null) => (!s || s === "*" ? "*" : s.split(",").map((c) => c.trim()).filter(Boolean).map((c) => (c === "*" ? "*" : q(c))).join(", "));
function orderSql(s: string | null): string {
  if (!s) return "";
  return " order by " + s.split(",").map((part) => {
    const [col, ...mods] = part.split(".");
    return `${q(col)}${mods.includes("desc") ? " desc" : " asc"}${mods.includes("nullsfirst") ? " nulls first" : mods.includes("nullslast") ? " nulls last" : ""}`;
  }).join(", ");
}

/** One request as the token's account: its claims, then its role, for this transaction only. */
export async function asAccount<T>(db: PGlite, claims: Claims | null, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const role = claims?.role === "service_role" ? "service_role" : claims?.sub ? "authenticated" : "anon";
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)`,
      [claims?.sub ?? "", role, JSON.stringify(claims ?? {})]);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
}

/** `arrays`: the parameters that take a Postgres list (uuid[], text[]…). */
type Shape = { set: boolean; row: boolean; void: boolean; arrays: string[] };
const shapes = new Map<string, Shape | null>();
async function shapeOf(db: PGlite, name: string): Promise<Shape | null> {
  if (shapes.has(name)) return shapes.get(name)!;
  const r = await db.query<Shape>(`select p.proretset as set, t.typtype = 'c' or p.prorettype = 'record'::regtype as row, p.prorettype = 'void'::regtype as void,
      coalesce((select array_agg(a.name) from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) a(name, typ)
        join pg_type at on at.oid = a.typ where at.typcategory = 'A'), '{}') as arrays
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype where n.nspname = 'public' and p.proname = $1 limit 1`, [name]);
  shapes.set(name, r.rows[0] ?? null);
  return r.rows[0] ?? null;
}
/** A list in Postgres' text form: ["a", null] → {"a",NULL}, quotes and backslashes escaped. */
export function pgArray(list: unknown[]): string {
  const item = (x: unknown) => (x === null || x === undefined ? "NULL" : `"${String(x).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`);
  return `{${list.map(item).join(",")}}`;
}
const agg = (sql: string) => `with w as (${sql}) select coalesce(jsonb_agg(to_jsonb(w)), '[]') as v from w`;

export async function handleRest(db: PGlite, claims: Claims | null, method: string, path: string, params: URLSearchParams, headers: IncomingHttpHeaders, body: any): Promise<Reply> {
  const prefer = String(headers.prefer ?? ""), wantsOne = String(headers.accept ?? "").includes("vnd.pgrst.object");
  const values: unknown[] = [];
  const rpc = /^\/rest\/v1\/rpc\/([a-z_][a-z0-9_]*)$/.exec(path);
  if (rpc) {
    const name = rpc[1], shape = await shapeOf(db, name);
    if (!shape) throw new HttpError(404, "PGRST202", `Could not find the function public.${name}`);
    // A list for a list parameter (send_message's p_mentions: []) goes in Postgres' own form; as JSON text it was
    // "malformed array literal" and the message didn't go (Alex 08/11). Other objects go as JSON, for jsonb.
    const args = Object.entries(body ?? {}).map(([k, v]) => {
      values.push(Array.isArray(v) && shape.arrays.includes(k) ? pgArray(v) : v !== null && typeof v === "object" ? JSON.stringify(v) : v);
      return `${q(k)} => $${values.length}`;
    });
    const call = `public.${q(name)}(${args.join(", ")})`;
    return asAccount(db, claims, async (tx) => {
      if (shape.void) { await tx.query(`select ${call}`, values); return { status: 200, body: null }; }
      if (shape.set || shape.row) {
        const r = await tx.query<{ v: unknown[] }>(`select coalesce(jsonb_agg(to_jsonb(x)), '[]') as v from ${call} x`, values);
        return { status: 200, body: shape.set ? r.rows[0].v : r.rows[0].v[0] ?? null };
      }
      return { status: 200, body: (await tx.query<{ v: unknown }>(`select to_jsonb(${call}) as v`, values)).rows[0].v };
    });
  }
  const m = /^\/rest\/v1\/([a-z_][a-z0-9_]*)$/.exec(path);
  if (!m || m[1].startsWith("bolso_")) throw new HttpError(404, "PGRST205", "not found");
  const table = `public.${q(m[1])}`;
  const out = (rows: unknown[]) => {
    if (!wantsOne) return rows;
    if (rows.length !== 1) throw new HttpError(406, "PGRST116", `JSON object requested, multiple (or no) rows returned (${rows.length})`);
    return rows[0];
  };
  const returning = prefer.includes("return=representation") ? ` returning ${selectList(params.get("select"))}` : "";
  return asAccount(db, claims, async (tx) => {
    if (method === "GET" || method === "HEAD") {
      let limit = params.get("limit"), offset = params.get("offset");
      const range = /^(\d+)-(\d+)?$/.exec(String(headers.range ?? ""));
      if (range) { offset = range[1]; if (range[2]) limit = String(Number(range[2]) - Number(range[1]) + 1); }
      const where = whereSql(params, values);
      const r = await tx.query<{ v: unknown[] }>(`select coalesce(jsonb_agg(to_jsonb(x)), '[]') as v from (select ${selectList(params.get("select"))} from ${table}${where}` +
        `${orderSql(params.get("order"))}${limit ? ` limit ${Number(limit)}` : ""}${offset ? ` offset ${Number(offset)}` : ""}) x`, values);
      const extra: Record<string, string> = {};
      if (prefer.includes("count=exact")) {
        const c = await tx.query<{ n: number }>(`select count(*)::int as n from ${table}${where}`, values);
        extra["content-range"] = `${offset ?? 0}-${Number(offset ?? 0) + r.rows[0].v.length - 1}/${c.rows[0].n}`;
      }
      return { status: 200, body: method === "HEAD" ? null : out(r.rows[0].v), headers: extra };
    }
    if (method === "POST") {
      const rows = Array.isArray(body) ? body : [body];
      if (!rows.length) return { status: 201, body: [] };
      const cols = (params.get("columns")?.split(",") ?? Object.keys(rows[0])).map((c) => c.trim().replace(/^"|"$/g, ""));
      values.push(JSON.stringify(rows));
      let sql = `insert into ${table} (${cols.map(q).join(", ")}) select ${cols.map(q).join(", ")} from jsonb_populate_recordset(null::${table}, $1::jsonb)`;
      if (prefer.includes("resolution=merge-duplicates") || prefer.includes("resolution=ignore-duplicates")) {
        const target = (params.get("on_conflict") ?? "id").split(",").map((c) => q(c.trim()));
        const set = cols.filter((c) => !target.includes(`"${c}"`)).map((c) => `${q(c)} = excluded.${q(c)}`);
        sql += prefer.includes("ignore-duplicates") || !set.length ? ` on conflict (${target.join(", ")}) do nothing` : ` on conflict (${target.join(", ")}) do update set ${set.join(", ")}`;
      }
      const r = await tx.query<{ v: unknown[] }>(returning ? agg(sql + returning) : sql, values);
      return { status: 201, body: returning ? out(r.rows[0].v) : null };
    }
    if (method === "PATCH") {
      const cols = Object.keys(body ?? {});
      if (!cols.length) return { status: 204, body: null };
      values.push(JSON.stringify(body));
      // A row subquery: the filters read only the table's own columns.
      const list = cols.map(q).join(", "), from = `(select ${list} from jsonb_populate_record(null::${table}, $1::jsonb))`;
      const sql = `update ${table} set ${cols.length === 1 ? `${list} = ${from}` : `(${list}) = ${from}`}${whereSql(params, values)}`;
      const r = await tx.query<{ v: unknown[] }>(returning ? agg(sql + returning) : sql, values);
      return { status: returning ? 200 : 204, body: returning ? out(r.rows[0].v) : null };
    }
    if (method === "DELETE") {
      const sql = `delete from ${table}${whereSql(params, values)}`;
      const r = await tx.query<{ v: unknown[] }>(returning ? agg(sql + returning) : sql, values);
      return { status: returning ? 200 : 204, body: returning ? out(r.rows[0].v) : null };
    }
    throw new HttpError(405, "PGRST117", `${method} not allowed`);
  });
}

/** Postgres's errors as PostgREST's: a duplicate is 409, a refused write 403, the rest 400. */
function pgError(e: any): Reply {
  if (e instanceof HttpError) return { status: e.status, body: { code: e.code, message: e.message, details: null, hint: null } };
  const code = String(e?.code ?? "XX000");
  const status = code === "42501" ? 403 : code.startsWith("23") ? 409 : 400;
  return { status, body: { code, message: String(e?.message ?? e), details: e?.detail ?? null, hint: e?.hint ?? null } };
}

// ── login ────────────────────────────────────────────────────────────────

const SESSION_SECONDS = 3600;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
function userJson(u: any) {
  return { id: u.id, aud: "authenticated", role: "authenticated", email: u.email, phone: "", email_confirmed_at: iso(u.email_confirmed_at),
    confirmed_at: iso(u.email_confirmed_at), last_sign_in_at: iso(u.last_sign_in_at ?? new Date()), app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: u.raw_user_meta_data ?? {}, identities: [], created_at: iso(u.created_at), updated_at: iso(u.created_at), is_anonymous: false };
}
async function newSession(db: Tx, u: any, secret: string) {
  const now = Math.floor(Date.now() / 1000), refresh = randomBytes(24).toString("hex");
  await db.query(`insert into public.bolso_sessions (token_hash, user_id) values ($1, $2)`, [hash(refresh), u.id]);
  return { access_token: signJwt({ sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + SESSION_SECONDS, session_id: hash(refresh).slice(0, 16) }, secret),
    token_type: "bearer", expires_in: SESSION_SECONDS, expires_at: now + SESSION_SECONDS, refresh_token: refresh, user: userJson(u) };
}

export async function handleAuth(db: PGlite, secret: string, localKey: string, method: string, path: string, params: URLSearchParams, claims: Claims | null, body: any, bridged = false,
  central?: CentralCheck): Promise<Reply> {
  const fail = (status: number, code: string, msg: string): Reply => ({ status, body: { code: status, error_code: code, msg, error: code, error_description: msg } });
  if (path === "/auth/v1/token" && method === "POST") {
    const grant = params.get("grant_type");
    // This computer's own apps: the key only this account on this computer can read (bolso/app-key, 0600).
    if (grant === "bots_local") {
      if (bridged) return fail(403, "forbidden", "Only on this computer");
      const k = Buffer.from(String(body?.key ?? "")), want = Buffer.from(localKey);
      if (k.length !== want.length || !timingSafeEqual(k, want)) return fail(400, "invalid_credentials", "Invalid local key");
      const r = await db.query(`update auth.users set last_sign_in_at = now() where id = $1 returning *`, [body?.user_id ?? null]);
      return r.rows[0] ? { status: 200, body: await newSession(db, r.rows[0], secret) } : fail(400, "user_not_found", "No such account on this computer");
    }
    // An iPhone pairing with this Mac: the code the Mac showed in its QR, once, for 10 minutes.
    if (grant === "bots_pair") {
      const r = await db.query<{ user_id: string }>(`delete from public.bolso_pairings where code_hash = $1 and expires_at > now() returning user_id`, [hash(String(body?.code ?? ""))]);
      if (!r.rows[0]) return fail(400, "invalid_credentials", "This pairing code doesn't work anymore: show a new one on the Mac");
      const u = await db.query(`update auth.users set last_sign_in_at = now() where id = $1 returning *`, [r.rows[0].user_id]);
      return { status: 200, body: await newSession(db, u.rows[0], secret) };
    }
    // The central point's sign-in (central/, Cloudflare): its token says who this is, and the account is made here
    // with the same id and e-mail the first time. Through the bridge only an account already on this computer.
    if (grant === "bots_central") {
      if (!central) return fail(400, "unsupported_grant_type", "No central point on this computer");
      const c = await central(String(body?.central_token ?? body?.access_token ?? ""));
      if (!c) return fail(400, "invalid_credentials", "Invalid central token");
      const had = await db.query(`select id from auth.users where id = $1`, [c.sub]);
      if (!had.rows[0]) {
        if (bridged) return fail(403, "forbidden", "This account isn't on this computer");
        const other = await db.query(`select id from auth.users where lower(email) = lower($1)`, [c.email]);
        if (other.rows[0]) return fail(409, "email_exists", "Another account on this computer has this e-mail");
        await addAccount(db, c.sub, c.email.toLowerCase());
      }
      // Approval is decided at the central point; the local access list (what the apps read) follows it.
      if (["pending", "approved", "denied"].includes(c.access))
        await db.query(`update public.access set status = $2, decided_at = case when $2 = 'pending' then null else coalesce(decided_at, now()) end
          where user_id = $1 and status <> $2`, [c.sub, c.access]);
      // So are the features Alex turned on for the account (central.ts followFeatures): the apps' my_features() reads them.
      await followFeatures(db, c.sub, c.features);
      const r = await db.query(`update auth.users set last_sign_in_at = now() where id = $1 returning *`, [c.sub]);
      return { status: 200, body: await newSession(db, r.rows[0], secret) };
    }
    if (grant === "password") {
      const r = await db.query(`update auth.users set last_sign_in_at = now() where lower(email) = lower($1) and encrypted_password is not null
        and encrypted_password = crypt($2, encrypted_password) returning *`, [body?.email ?? "", body?.password ?? ""]);
      return r.rows[0] ? { status: 200, body: await newSession(db, r.rows[0], secret) } : fail(400, "invalid_credentials", "Invalid login credentials");
    }
    if (grant === "refresh_token") {
      const old = await db.query<{ user_id: string }>(`delete from public.bolso_sessions where token_hash = $1 returning user_id`, [hash(String(body?.refresh_token ?? ""))]);
      if (!old.rows[0]) return fail(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
      const r = await db.query(`select * from auth.users where id = $1`, [old.rows[0].user_id]);
      return { status: 200, body: await newSession(db, r.rows[0], secret) };
    }
    return fail(400, "unsupported_grant_type", "unsupported grant type");
  }
  if (path === "/auth/v1/user" && method === "GET") {
    if (!claims?.sub) return fail(401, "no_authorization", "This endpoint requires a valid Bearer token");
    const r = await db.query(`select * from auth.users where id = $1`, [claims.sub]);
    return r.rows[0] ? { status: 200, body: userJson(r.rows[0]) } : fail(404, "user_not_found", "User not found");
  }
  if (path === "/auth/v1/logout") {
    if (claims?.sub && claims.session_id && method === "POST")
      await db.query("delete from public.bolso_sessions where user_id = $1 and left(token_hash,16) = $2", [claims.sub, claims.session_id]);
    return { status: 204, body: null };
  }
  return fail(404, "not_found", "not available on this computer");
}

/** The account's row on this computer (same id and e-mail as on the server), with a password only for tests. */
export async function addAccount(db: PGlite, id: string | null, email: string, password?: string): Promise<string> {
  const had = await db.query<{ id: string }>(`select id from auth.users where ${id ? "id = $1" : "lower(email) = lower($1)"}`, [id ?? email]);
  if (had.rows[0]) return had.rows[0].id;
  const r = await db.query<{ id: string }>(`insert into auth.users (id, email, encrypted_password, email_confirmed_at) values (coalesce($1::uuid, gen_random_uuid()), $2,
    case when $3::text is null then null else crypt($3, gen_salt('bf')) end, now()) returning id`, [id, email, password ?? null]);
  return r.rows[0].id;
}

export const SESSIONS_TABLE = `create table if not exists public.bolso_sessions (token_hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()); revoke all on public.bolso_sessions from anon, authenticated;
  create table if not exists public.bolso_pairings (code_hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null); revoke all on public.bolso_pairings from anon, authenticated;`;

/** A pairing code for this account (the Mac app shows it in a QR with the bridge's address): 10 minutes, once. */
export async function newPairing(db: PGlite, userId: string): Promise<{ code: string; expires_at: string }> {
  const code = randomBytes(18).toString("base64url");
  const r = await db.query<{ expires_at: string }>(`insert into public.bolso_pairings (code_hash, user_id, expires_at) values ($1, $2, now() + interval '10 minutes') returning expires_at`, [hash(code), userId]);
  return { code, expires_at: new Date(r.rows[0].expires_at).toISOString() };
}

export type Started = { server: Server; url: string; port: number };
/** `files`: where attachments live (bolso/arquivos); without it, /storage/v1 isn't served. */
export function startServer(o: { independentKey?: string; db: PGlite; secret: string; localKey: string; port?: number; host?: string; pairInfo?: () => Record<string, string>;
  files?: string; central?: CentralCheck; onUpgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  /** What the old Edge Functions answered (google-oauth, fish-tts, download, push), sent on to the central point for the
   *  signed-in account (link.ts forwardFunction). Without it, /functions/v1 answers 404 as before. */
  functions?: (name: string, userId: string, o: { method: string; search: string; body: Uint8Array; contentType?: string; signal: AbortSignal }) => Promise<Response>;
  /** The central point's own routes the apps reach here (link.ts CENTRAL_ROUTES: the notices, an idea), sent on the
   *  same way (link.ts forwardRoute). Without it, they answer 404. */
  routes?: { paths: Readonly<Record<string, string>>; forward: (path: string, userId: string, o: { method: string; search: string; body: Uint8Array; contentType?: string; signal: AbortSignal }) => Promise<Response> } }): Promise<Started> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
      res.end(body === null || body === undefined ? "" : JSON.stringify(body));
    };
    // Bytes, not text: an attachment's body is binary (a picture read as text came out broken).
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    try {
      const token = String(req.headers.authorization ?? "").replace(/^Bearer /i, "") || String(req.headers.apikey ?? "");
      const claims = verifyJwt(token, o.secret);
      if (token && !claims) return send(401, { code: "PGRST301", message: "JWT expired or invalid" });
      if (url.pathname.startsWith("/storage/v1/") && o.files) {
        const r = await handleStorage(o.db, claims, o.files, req.method ?? "GET", url.pathname, req.headers, raw);
        if (!Buffer.isBuffer(r.body)) return send(r.status, r.body, r.headers);
        res.writeHead(r.status, { "content-length": String(r.body.length), ...r.headers });
        return void res.end(req.method === "HEAD" ? undefined : r.body);
      }
      // The old Edge Functions and the central point's own routes the apps use, through the central point: the answer
      // streams back as it comes (the cloud voice plays as it's made).
      const fn = url.pathname.startsWith("/functions/v1/") && o.functions ? url.pathname.slice("/functions/v1/".length) : null;
      const route = !fn && o.routes && Object.hasOwn(o.routes.paths, url.pathname) ? url.pathname : null;
      if (fn !== null || route !== null) {
        if (!claims?.sub) return send(401, { error: "sign in first" });
        const gone = new AbortController();
        res.on("close", () => { if (!res.writableFinished) gone.abort(); });
        const f = { method: req.method ?? "POST", search: url.search, body: raw, contentType: req.headers["content-type"], signal: gone.signal };
        const r = fn !== null ? await o.functions!(fn, claims.sub, f) : await o.routes!.forward(route!, claims.sub, f);
        const headers: Record<string, string> = {};
        r.headers.forEach((v, k) => { if (!/^(content-length|content-encoding|transfer-encoding|connection)$/i.test(k)) headers[k] = v; });
        res.writeHead(r.status, headers);
        if (r.body) for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
        return void res.end();
      }
      const body = raw.length ? JSON.parse(raw.toString("utf8")) : null;
      if (url.pathname.startsWith("/rest/v1/")) { const r = await handleRest(o.db, claims, req.method ?? "GET", url.pathname, url.searchParams, req.headers, body); return send(r.status, r.body, r.headers); }
      // The Mac app asks for a pairing code for the iPhone, signed in as the account (never through the bridge).
      if (url.pathname === "/bolso/v1/pair" && req.method === "POST") {
        if (!claims?.sub) return send(401, { message: "not signed in" });
        if (req.headers["x-bots-bridge"]) return send(403, { message: "only from this computer" });
        return send(200, { ...(await newPairing(o.db, claims.sub)), ...(o.pairInfo?.() ?? {}) });
      }
      if (url.pathname.startsWith("/auth/v1/")) {
        const r = await handleAuth(o.db, o.secret, o.localKey, req.method ?? "GET", url.pathname, url.searchParams, claims, body ?? {}, !!req.headers["x-bots-bridge"], o.central);
        // Only the initial, single-use pairing or the local OS owner may retrieve the key. Never on refresh.
        if (o.independentKey && r.status === 200 && url.pathname === "/auth/v1/token" && req.method === "POST"
          && ["bots_pair", "bots_local"].includes(url.searchParams.get("grant_type") ?? "")) {
          return send(200, { ...r.body as object, independent_key: o.independentKey, local_writes: localWrites(),
            publishable_key: signJwt({ role: "anon", iss: "bots-local" }, o.secret) }, { "cache-control": "no-store" });
        }
        return send(r.status, r.body);
      }
      // The project's Edge Functions stay on the server (Google, push, download…): an answer the apps already handle.
      if (url.pathname.startsWith("/functions/v1/")) return send(404, { error: "not available on this computer" });
      send(404, { message: "not found" });
    } catch (e) { const r = pgError(e); send(r.status, r.body); }
  });
  if (o.onUpgrade) server.on("upgrade", o.onUpgrade);
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(o.port ?? 0, o.host ?? "127.0.0.1", () => { const port = (server.address() as { port: number }).port; done({ server, port, url: `http://127.0.0.1:${port}` }); });
  });
}
