// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How much of the Grok, Antigravity, Cursor and OpenCode plans is used (Alex, 14/11: "como o Codenotch faz"). Claude
// Code and Codex tell botd themselves (limits.ts); these four don't, so botd asks each provider the way the Codenotch
// app (MIT, Swift) does, reimplemented here: the sign-in the CLI or app keeps in its own files, sent only to that
// provider's own HTTPS endpoint (or, for Antigravity, to the language server it runs on this computer).
//
// Rules this file keeps: never the macOS Keychain or anything that can open a password prompt (a provider whose
// sign-in lives only there is skipped: the cursor-agent CLI's token, Antigravity's Google sign-in); a token is never
// logged, stored or put in the heartbeat (only percents and reset times reach limits.json); each provider at most once
// in five minutes, every request with a timeout of 10 s or less, every failure silent (no reading, the old one stays).

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { request as httpsRequest } from "node:https";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { iso, setLimits, type LimitKind, type LimitWindow } from "./limits.ts";
import { OS, findProgram, type Os } from "./platform.ts";

export type Reading = { account?: string; windows: LimitWindow[] };
type Rows = Array<Record<string, unknown>>;

/** Everything a reader touches outside itself, so the tests run on fakes (no network, no real home). */
export type ProviderDeps = {
  now: () => number;
  fetch: typeof fetch;
  readText: (path: string) => string | null;
  /** A read-only SQLite query; null when the file can't be opened or the query fails. */
  sqlite: (path: string, sql: string, params: string[]) => Promise<Rows | null>;
  /** A program's output ("" when it fails): ps and lsof, or PowerShell on Windows. */
  run: (bin: string, args: string[]) => Promise<string>;
  /** A POST to a language server on this computer (127.0.0.1 only, its own self-signed certificate). */
  localPost: (port: number, path: string, body: string, headers: Record<string, string>) => Promise<{ status: number; text: string } | null>;
  home: string;
  env: NodeJS.ProcessEnv;
  os: Os;
  /** The Bots' own sign-ins (accounts.ts): engine and folder. */
  accounts: Array<{ id: string; engine: string; folder: string }>;
};

const TIMEOUT = 10_000;

// ── small helpers ───────────────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
/** A percent from 0–100 (these providers all say percents), one decimal. */
const pct = (v: unknown): number | null => { const n = num(v); return n === null ? null : Math.max(0, Math.round(n * 10) / 10); };
const parseJson = (text: string | null): unknown => { if (!text) return null; try { return JSON.parse(text); } catch { return null; } };

/** How long a window is, from its start and end: what kind it is when the provider doesn't say. */
export function spanKind(start: string | null, end: string | null): LimitKind | null {
  if (!start || !end) return null;
  const h = (Date.parse(end) - Date.parse(start)) / 3_600_000;
  if (!(h > 0)) return null;
  return h <= 6 ? "5h" : h <= 26 ? "day" : h <= 8 * 24 ? "week" : h <= 32 * 24 ? "month" : "period";
}

/** A GET or POST whose answer is JSON; null when it didn't answer in time. Never logs the request (it carries a token). */
async function call(d: ProviderDeps, url: string, init: RequestInit): Promise<{ status: number; body: unknown } | null> {
  if (!url.startsWith("https://")) return null;
  try {
    const r = await d.fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT) });
    return { status: r.status, body: parseJson(await r.text()) };
  } catch { return null; }
}

/** The claims of a JWT (not checked: only where the token says it ends and whose it is). */
export function jwtClaims(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try { return obj(JSON.parse(Buffer.from(part, "base64url").toString("utf8"))); } catch { return null; }
}

// ── the five-minute gate ───────────────────────────────────────────────────

const lastTry = new Map<string, number>();
/** Whether `provider` may be asked now; when it may, the clock starts over (a failure waits its five minutes too). */
export function due(provider: string, now: number, everyMs = 5 * 60_000): boolean {
  const was = lastTry.get(provider);
  if (was !== undefined && now - was < everyMs) return false;
  lastTry.set(provider, now);
  return true;
}

// ── Grok ───────────────────────────────────────────────────────────────────
// Codenotch GrokCredentials.load/pick, GrokLocalProvider.fetchSnapshot/liveToken/renew, GrokUsage.windows.

const GROK_ISSUER = "https://auth.x.ai";
const GROK_BILLING = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const GROK_TOKEN = `${GROK_ISSUER}/oauth2/token`;

/** Where Grok keeps its sign-in: $GROK_HOME or ~/.grok (Windows too: %USERPROFILE%\.grok), and each Bots account's own home. */
export function grokAuthFiles(d: Pick<ProviderDeps, "home" | "env" | "accounts">): Array<{ file: string; account?: string }> {
  const own = d.env.GROK_HOME ? join(d.env.GROK_HOME, "auth.json") : join(d.home, ".grok", "auth.json");
  return [{ file: own }, ...d.accounts.filter((a) => a.engine === "grok").map((a) => ({ file: join(a.folder, "home", ".grok", "auth.json"), account: a.id }))];
}

export type GrokCredential = { token: string; expiresAt: number | null; refresh: string | null; clientId: string | null };

/**
 * The xAI session in auth.json (keyed "issuer::client_id"): only one minted by auth.x.ai itself. A company's own
 * sign-in (OIDC) is meant for its own proxy, and sending it to Grok's public endpoint would hand it to someone else.
 * A live one first, then the first trusted one.
 */
export function grokCredential(text: string | null, now: number): GrokCredential | null {
  const root = obj(parseJson(text));
  if (!root) return null;
  const trusted = Object.entries(root).flatMap(([k, v]) => {
    const e = obj(v);
    return e && (k.split("::")[0] === GROK_ISSUER || e.oidc_issuer === GROK_ISSUER) ? [e] : [];
  });
  const expiry = (e: Record<string, unknown>) => { const t = str(e.expires_at); return t && !Number.isNaN(Date.parse(t)) ? Date.parse(t) : null; };
  const e = trusted.find((x) => { const t = expiry(x); return t === null || t > now; }) ?? trusted[0];
  const token = e && str(e.key);
  if (!e || !token) return null;
  return { token, expiresAt: expiry(e), refresh: str(e.refresh_token), clientId: str(e.oidc_client_id) };
}

/** Grok's credits answer: the weekly Grok Build allowance (or one bar per product). */
export function grokWindows(json: unknown): LimitWindow[] {
  const c = obj(obj(json)?.config);
  if (!c) return [];
  const period = obj(c.currentPeriod);
  const end = iso(period?.end) ?? iso(c.billingPeriodEnd);
  const start = iso(period?.end) ? iso(period?.start) : iso(c.billingPeriodStart);
  const type = (str(period?.type) ?? "").toUpperCase();
  const kind: LimitKind = type.includes("WEEK") ? "week" : type.includes("MONTH") ? "month" : type.includes("DAI") || type.includes("DAY") ? "day" : spanKind(start, end) ?? "period";
  const total = pct(c.creditUsagePercent);
  if (total !== null) return [{ kind, used: total, resets_at: end }];
  const products = Array.isArray(c.productUsage) ? c.productUsage.map(obj).filter((p): p is Record<string, unknown> => !!p) : [];
  const out = products.flatMap((p) => {
    const used = pct(p.usagePercent);
    // "GrokBuild" → "Grok Build", as Grok's own usage screen writes it.
    const label = (str(p.product) ?? "Uso").replace(/(?<=.)([A-Z])/g, " $1");
    return used === null ? [] : [{ kind, used, resets_at: end, ...(products.length > 1 ? { label } : {}) }];
  });
  // A fresh weekly period says nothing until there's use; Grok's own /usage shows it as 0%.
  if (!out.length && kind === "week" && end) return [{ kind, used: 0, resets_at: end }];
  return out;
}

/** An access token renewed here, in memory only (auth.json is the CLI's and is never written), per file. */
const grokRenewed = new Map<string, { token: string; expiresAt: number; from: string }>();
const fingerprint = (s: string) => createHash("sha256").update(s).digest("hex");

async function grokToken(d: ProviderDeps, file: string, c: GrokCredential): Promise<string | null> {
  const now = d.now();
  if (c.expiresAt === null || c.expiresAt > now + 60_000) { grokRenewed.delete(file); return c.token; }
  if (!c.refresh || !c.clientId) return null;
  const from = fingerprint(c.refresh);
  const held = grokRenewed.get(file);
  if (held && held.from === from && held.expiresAt > now + 60_000) return held.token;
  // The access token lasts six hours and the CLI renews it only while it runs: renewed here the way the CLI would,
  // at xAI's own token endpoint. auth.x.ai keeps the file's refresh token working after this (Codenotch, renew()).
  const r = await call(d, GROK_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: c.refresh, client_id: c.clientId }).toString(),
  });
  const token = r && r.status >= 200 && r.status < 300 ? str(obj(r.body)?.access_token) : null;
  if (!token) return null;
  const life = num(obj(r!.body)?.expires_in) ?? 3600;
  grokRenewed.set(file, { token, expiresAt: now + life * 1000, from });
  return token;
}

export async function readGrok(d: ProviderDeps): Promise<Reading[]> {
  const out: Reading[] = [];
  for (const { file, account } of grokAuthFiles(d)) {
    const c = grokCredential(d.readText(file), d.now());
    if (!c) continue;
    const token = await grokToken(d, file, c);
    if (!token) continue;
    const r = await call(d, GROK_BILLING, { headers: { Authorization: `Bearer ${token}`, "X-XAI-Token-Auth": "xai-grok-cli", Accept: "application/json" } });
    if (!r) continue;
    if (r.status === 401 || r.status === 403) { grokRenewed.delete(file); continue; }
    if (r.status < 200 || r.status >= 300) continue;
    const windows = grokWindows(r.body);
    if (windows.length) out.push({ ...(account ? { account } : {}), windows });
  }
  return out;
}

// ── Cursor ─────────────────────────────────────────────────────────────────
// Codenotch CursorCredentials.load(from:), CursorLocalProvider.fetchSnapshot, CursorUsage.windows. The cursor-agent
// CLI keeps its token in the Keychain (Codenotch CursorAgentKeychain), so only the Cursor app's own store is read.

const CURSOR_USAGE = "https://cursor.com/api/usage-summary";

/** The Cursor app's own store (VS Code's state.vscdb): Library/Application Support on the Mac, %APPDATA% on Windows, ~/.config on Linux. */
export function cursorStatePath(d: Pick<ProviderDeps, "home" | "env" | "os">): string {
  const tail = ["Cursor", "User", "globalStorage", "state.vscdb"];
  if (d.os === "mac") return join(d.home, "Library", "Application Support", ...tail);
  if (d.os === "windows") return join(d.env.APPDATA || join(d.home, "AppData", "Roaming"), ...tail);
  return join(d.env.XDG_CONFIG_HOME || join(d.home, ".config"), ...tail);
}

const text = (v: unknown): string | null => (typeof v === "string" ? v : v instanceof Uint8Array ? Buffer.from(v).toString("utf8") : null);

/** The session cookie Cursor's site wants: "{account}::{token}" (the account is the store's WorkOS id, or the token's subject). */
export function cursorCookie(rows: Rows | null): string | null {
  const value = (k: string) => text(rows?.find((r) => r.key === k)?.value)?.trim() || null;
  const token = value("cursorAuth/accessToken");
  if (!token) return null;
  const account = value("cursorAuth/stripeMembershipAuthId") ?? str(jwtClaims(token)?.sub);
  return account ? `WorkosCursorSessionToken=${account}::${token}` : null;
}

/** Cursor's usage summary: the Auto bar (Cursor's own models), the API bar when used, or a team plan's ceiling. */
export function cursorWindows(json: unknown): LimitWindow[] {
  const root = obj(json);
  if (!root) return [];
  const end = iso(root.billingCycleEnd);
  const kind = spanKind(iso(root.billingCycleStart), end) ?? "month";
  const usage = obj(root.individualUsage) ?? {};
  const plan = obj(usage.plan) ?? {};
  const out: LimitWindow[] = [];
  const auto = pct(plan.autoPercentUsed);
  if (auto !== null) out.push({ kind, used: auto, resets_at: end, label: "Auto" });
  const api = pct(plan.apiPercentUsed);
  if (api !== null && api > 0) out.push({ kind, used: api, resets_at: end, label: "API" });
  const overall = obj(usage.overall);
  const limit = num(overall?.limit), used = num(overall?.used);
  if (!out.length && overall?.enabled === true && limit && limit > 0 && used !== null) {
    out.push({ kind, used: Math.round((used / limit) * 1000) / 10, resets_at: end, label: "Incluído" });
  }
  return out;
}

export async function readCursor(d: ProviderDeps): Promise<Reading[]> {
  const rows = await d.sqlite(cursorStatePath(d), "SELECT key, value FROM ItemTable WHERE key IN (?, ?)", ["cursorAuth/accessToken", "cursorAuth/stripeMembershipAuthId"]);
  const cookie = cursorCookie(rows);
  if (!cookie) return [];
  const r = await call(d, CURSOR_USAGE, { headers: { Cookie: cookie, Accept: "application/json" } });
  if (!r || r.status < 200 || r.status >= 300) return [];
  const windows = cursorWindows(r.body);
  return windows.length ? [{ windows }] : [];
}

// ── Antigravity ────────────────────────────────────────────────────────────
// Codenotch AntigravityBridge.discover/listeningPorts/quota and AntigravityQuotaParser.parse. Google answers this
// question only to Antigravity itself, so botd asks the language server Antigravity runs on this computer (the IDE's,
// with the CSRF token on its command line, or the agy CLI's); while neither runs there's no reading. Its Google
// sign-in lives in the Keychain and is never read here.

const AG_RPC = "/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary";
export type LanguageServer = { pid: number; token: string | null; ports?: number[] };

/** The value after a flag on a command line ("--csrf_token abc" or "--csrf_token=abc"). */
function flag(line: string, name: string): string | null {
  const m = line.match(new RegExp(`${name}(?:=|\\s+)(\\S+)`));
  return m ? m[1] : null;
}
const isAgy = (cmd: string) => /(^|[\\/])agy(\.exe)?$/i.test(cmd.trim().split(/\s+/)[0] ?? "");

/** From `ps -A -o pid=,command=`: the IDE's language server first (it carries a CSRF token), then the agy CLI. */
export function languageServersFromPs(table: string): LanguageServer[] {
  const rows = table.split("\n").map((l) => l.trim().match(/^(\d+)\s+(.*)$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => ({ pid: Number(m[1]), cmd: m[2] }));
  const ide = rows.filter((r) => r.cmd.includes("language_server") && r.cmd.includes("--csrf_token")).map((r) => ({ pid: r.pid, token: flag(r.cmd, "--csrf_token") }));
  const cli = rows.filter((r) => isAgy(r.cmd)).map((r) => ({ pid: r.pid, token: null }));
  return [...ide, ...cli];
}

/** Ports in `lsof -nP -a -p PID -iTCP -sTCP:LISTEN` ("TCP 127.0.0.1:53412 (LISTEN)"). */
export function lsofPorts(out: string): number[] {
  const ports = out.split("\n").flatMap((l) => { const m = l.match(/:(\d+)\s+\(LISTEN\)/); return m ? [Number(m[1])] : []; });
  return [...new Set(ports)];
}

/** Windows: the same two, from one PowerShell call (process command lines and their listening ports). */
const PS_SCRIPT = `$ErrorActionPreference='SilentlyContinue'
Get-CimInstance Win32_Process | Where-Object { ($_.CommandLine -like '*language_server*' -and $_.CommandLine -like '*--csrf_token*') -or $_.Name -match '^agy(\\.exe)?$' } | ForEach-Object {
  [pscustomobject]@{ pid = $_.ProcessId; cmd = [string]$_.CommandLine; ports = @(Get-NetTCPConnection -State Listen -OwningProcess $_.ProcessId | ForEach-Object { $_.LocalPort }) }
} | ConvertTo-Json -Compress -Depth 3`;

export function languageServersFromPowerShell(out: string): LanguageServer[] {
  const v = parseJson(out.trim());
  const list = (Array.isArray(v) ? v : v ? [v] : []).map(obj).filter((x): x is Record<string, unknown> => !!x);
  const all = list.flatMap((x) => {
    const pid = num(x.pid), cmd = str(x.cmd) ?? "";
    const ports = (Array.isArray(x.ports) ? x.ports : [x.ports]).map(num).filter((p): p is number => p !== null);
    if (pid === null) return [];
    const token = cmd.includes("--csrf_token") ? flag(cmd, "--csrf_token") : null;
    return [{ pid, token, ports: [...new Set(ports)] }];
  });
  return [...all.filter((s) => s.token), ...all.filter((s) => !s.token)];
}

async function languageServers(d: ProviderDeps): Promise<LanguageServer[]> {
  if (d.os === "windows") return languageServersFromPowerShell(await d.run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS_SCRIPT]));
  const found = languageServersFromPs(await d.run("ps", ["-A", "-ww", "-o", "pid=,command="]));
  if (!found.length) return [];
  const lsof = findProgram(["/usr/sbin/lsof", "/usr/bin/lsof"]) ?? "lsof";
  for (const s of found) s.ports = lsofPorts(await d.run(lsof, ["-nP", "-a", "-p", String(s.pid), "-iTCP", "-sTCP:LISTEN"]));
  return found;
}

/** What's left of each bucket ("remainingFraction", or the oneof shape { case, value }), as 0–1. */
function remaining(b: Record<string, unknown>): number | null {
  const direct = num(b.remainingFraction);
  if (direct !== null) return direct;
  const r = obj(b.remaining);
  if (!r) return null;
  return num(r.remainingFraction) ?? (r.case === "remainingFraction" ? num(r.value) : null);
}
const norm = (s: string) => s.trim().toLowerCase().replace(/_/g, "-").replace(/ limit$/, "");
/** "week", "5h" or unknown, from the bucket's window, id or name (Codenotch AntigravityQuotaParser.cadence). */
function cadence(b: Record<string, unknown>): "week" | "5h" | null {
  const values = [b.window, b.bucketId, b.displayName].map(str).filter((v): v is string => !!v).map(norm);
  if (values.some((v) => v === "weekly" || v.endsWith("-weekly") || v.endsWith(" weekly"))) return "week";
  if (values.some((v) => ["session", "5h", "5-hour", "five hour", "five-hour", "hourly"].includes(v) || /-(session|5h|5-hour|five-hour|hourly)$/.test(v))) return "5h";
  return null;
}
/** The group as the apps say it. */
function groupLabel(name: string | null): string | undefined {
  if (!name) return undefined;
  const n = name.toLowerCase();
  if (n.includes("gemini")) return "Gemini";
  if (n.includes("claude") || n.includes("gpt")) return "Claude e GPT";
  return name;
}

/**
 * The quota summary (the language server's and Cloud Code's share one shape): groups of buckets, each saying what's
 * LEFT, turned into what's used. In each group and kind, the fullest bucket. A bucket with no stated cadence is a week
 * when it resets more than a day from now, else the 5 hours.
 */
export function antigravityWindows(json: unknown, now: number): LimitWindow[] {
  const root = obj(json);
  if (!root) return [];
  const groups = [obj(root.response)?.groups, obj(root.summary)?.groups, root.groups, root.quotaGroups].find((g) => Array.isArray(g) && g.length) as unknown[] | undefined;
  const best = new Map<string, LimitWindow>();
  const add = (w: LimitWindow) => { const k = `${w.kind}|${w.label ?? ""}`; const was = best.get(k); if (!was || (w.used ?? 0) > (was.used ?? 0)) best.set(k, w); };
  const kindOf = (b: Record<string, unknown>, reset: string | null): LimitKind => cadence(b) ?? (reset && Date.parse(reset) - now > 24 * 3_600_000 ? "week" : "5h");
  const fromBucket = (b: Record<string, unknown>, label: string | undefined) => {
    if (b.disabled === true) return;
    const reset = iso(b.resetTime);
    const left = remaining(b);
    let used: number | null = null;
    if (left !== null && left >= 0 && left <= 1) used = Math.round((1 - left) * 1000) / 10;
    else { const limit = num(b.limit), u = num(b.used); if (limit && limit > 0 && u !== null && u >= 0 && u <= limit * 1.5) used = Math.round((u / limit) * 1000) / 10; }
    if (used === null) return;
    add({ kind: kindOf(b, reset), used, resets_at: reset, ...(label ? { label } : {}) });
  };
  if (groups) {
    for (const g of groups.map(obj)) {
      if (!g) continue;
      const label = groupLabel(str(g.displayName));
      for (const b of (Array.isArray(g.buckets) ? g.buckets : []).map(obj)) if (b) fromBucket(b, label);
    }
  } else if (Array.isArray(root.buckets)) {
    // Buckets per model: Gemini apart from Claude/GPT, chat_ models left out.
    for (const b of root.buckets.map(obj)) {
      if (!b) continue;
      const model = norm(str(b.bucketId) ?? str(b.modelId) ?? str(b.name) ?? "");
      if (!model || model.startsWith("chat-")) continue;
      const label = model.includes("gemini") ? "Gemini" : /claude|gpt|openai/.test(model) ? "Claude e GPT" : null;
      if (label || num(b.limit) !== null) fromBucket(b, label ?? undefined);
    }
  }
  return [...best.values()];
}

export async function readAntigravity(d: ProviderDeps): Promise<Reading[]> {
  for (const s of await languageServers(d)) {
    for (const port of s.ports ?? []) {
      // forceRefresh: the server otherwise answers from its cache, which only moves when its own panel is opened.
      const r = await d.localPost(port, AG_RPC, JSON.stringify({ forceRefresh: true }), {
        "Content-Type": "application/json", ...(s.token ? { "x-codeium-csrf-token": s.token } : {}),
      });
      if (!r || r.status !== 200) continue;
      const windows = antigravityWindows(parseJson(r.text), d.now());
      if (windows.length) return [{ windows }];
    }
  }
  return [];
}

// ── OpenCode ───────────────────────────────────────────────────────────────
// Codenotch OpenCodeCredentials.load/loadFromDatabase/credential, OpenCodeProvider.endpoint/fetch, OpenCodeUsage.windows.

const OPENCODE_GO = "https://opencode.ai/zen/go/v1/usage";
const OPENCODE_OAUTH = "https://opencode.ai/inference/go/v1/usage";

/** OpenCode's data folder: $XDG_DATA_HOME/opencode or ~/.local/share/opencode (on every system), and each Bots account's own. */
export function opencodeDirs(d: Pick<ProviderDeps, "home" | "env" | "accounts">): Array<{ dir: string; account?: string }> {
  const own = join(d.env.XDG_DATA_HOME || join(d.home, ".local", "share"), "opencode");
  return [{ dir: own }, ...d.accounts.filter((a) => a.engine === "opencode").map((a) => ({ dir: join(a.folder, "data", "opencode"), account: a.id }))];
}

export type OpenCodeCredential = { token: string; oauth: boolean; org: string | null };

/** One stored credential in any shape OpenCode has written: a bare key, { type: "api", key }, or an OAuth sign-in. */
export function opencodeCredential(entry: unknown): OpenCodeCredential | null {
  const bare = str(entry);
  if (bare) return { token: bare, oauth: false, org: null };
  const e = obj(entry);
  if (!e) return null;
  if (e.type === "oauth") {
    const token = str(e.access);
    return token ? { token, oauth: true, org: str(obj(e.metadata)?.orgID) } : null;
  }
  const token = ["key", "apiKey", "api_key", "token", "accessToken"].map((k) => str(e[k])).find(Boolean);
  return token ? { token, oauth: false, org: null } : null;
}

/**
 * The database first (OpenCode 1.18+ keeps the sign-in there, and 2.x leaves a dead Go key in auth.json), the Go key
 * before the OAuth sign-in; auth.json only when the database has none. Only OpenCode's own two ids, never another
 * vendor's key that OpenCode also keeps.
 */
export async function opencodeLoad(d: ProviderDeps, dir: string): Promise<OpenCodeCredential | null> {
  const db = join(dir, "opencode.db");
  const sql = (active: boolean) => `SELECT integration_id, value FROM credential WHERE integration_id IN ('opencode-go', 'opencode')${active ? " AND COALESCE(active, 1) != 0" : ""} ORDER BY time_updated DESC`;
  const rows = (await d.sqlite(db, sql(true), [])) ?? (await d.sqlite(db, sql(false), []));
  for (const id of ["opencode-go", "opencode"]) {
    for (const r of rows ?? []) {
      if (r.integration_id !== id) continue;
      const c = opencodeCredential(parseJson(text(r.value)) ?? text(r.value));
      if (c) return c;
    }
  }
  const auth = obj(parseJson(d.readText(join(dir, "auth.json"))));
  if (!auth) return null;
  return opencodeCredential(auth["opencode-go"]) ?? (obj(auth.opencode)?.type === "oauth" ? opencodeCredential(auth.opencode) : null);
}

/** The Go plan's windows: rolling (5 hours), weekly and monthly, each "percent" used. */
export function opencodeWindows(json: unknown): LimitWindow[] {
  const usage = obj(obj(json)?.usage);
  if (!usage) return [];
  const kinds: Array<[string, LimitKind]> = [["rolling", "5h"], ["weekly", "week"], ["monthly", "month"]];
  return kinds.flatMap(([id, kind]) => {
    const e = obj(usage[id]);
    const used = pct(e?.percent);
    return used === null ? [] : [{ kind, used, resets_at: iso(e?.resetsAt) }];
  });
}

export async function readOpenCode(d: ProviderDeps): Promise<Reading[]> {
  const out: Reading[] = [];
  for (const { dir, account } of opencodeDirs(d)) {
    const c = await opencodeLoad(d, dir);
    if (!c) continue;
    // Each route refuses the other's credential: the Go key is for zen/, an OAuth sign-in for inference/.
    const headers: Record<string, string> = { Authorization: `Bearer ${c.token}`, Accept: "application/json" };
    if (c.oauth && c.org && /^[\w-]{1,128}$/.test(c.org)) headers["x-opencode-org-id"] = c.org;
    const r = await call(d, c.oauth ? OPENCODE_OAUTH : OPENCODE_GO, { headers });
    if (!r || r.status < 200 || r.status >= 300) continue;
    const windows = opencodeWindows(r.body);
    if (windows.length) out.push({ ...(account ? { account } : {}), windows });
  }
  return out;
}

// ── together ───────────────────────────────────────────────────────────────

export const PROVIDERS = { "cli:grok": readGrok, "cli:cursor": readCursor, "cli:antigravity": readAntigravity, "cli:opencode": readOpenCode } as const;

/**
 * Asks each installed engine's provider (the ones in `engines`) how much of its plan is used, at most once in
 * `everyMs` each; what comes back is the engine's reading (limits.ts setLimits) for the next heartbeat. Never throws.
 */
export function refreshProviderLimits(engines: readonly string[], deps: ProviderDeps = defaultDeps(), everyMs = 5 * 60_000): Promise<void> {
  const now = deps.now();
  const runs = Object.entries(PROVIDERS).filter(([engine]) => engines.includes(engine) && due(engine, now, everyMs)).map(async ([engine, read]) => {
    try {
      for (const r of await read(deps)) setLimits(engine, r.account, r.windows);
    } catch { /* silent: no reading this time */ }
  });
  return Promise.all(runs).then(() => {});
}

// ── the real computer ──────────────────────────────────────────────────────

async function sqliteRead(path: string, sql: string, params: string[]): Promise<Rows | null> {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    // Read-only, and not "immutable": the apps keep these in WAL mode, and immutable would serve a token they've
    // already rotated. A short busy wait, so a writer never holds botd up.
    const db = new DatabaseSync(path, { readOnly: true, timeout: 2000 });
    try { return db.prepare(sql).all(...params) as Rows; } finally { db.close(); }
  } catch { return null; }
}

function runProgram(bin: string, args: string[]): Promise<string> {
  return new Promise((done) => {
    try {
      execFile(bin, args, { timeout: TIMEOUT, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }, (err, out) => done(err ? "" : out));
    } catch { done(""); }
  });
}

function postLocal(port: number, path: string, body: string, headers: Record<string, string>): Promise<{ status: number; text: string } | null> {
  return new Promise((done) => {
    try {
      // 127.0.0.1 only: the language server's certificate is its own, so it isn't checked, and nothing leaves this computer.
      const req = httpsRequest({ host: "127.0.0.1", port, path, method: "POST", headers: { ...headers, "Content-Length": Buffer.byteLength(body) }, rejectUnauthorized: false, timeout: 5000 }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => { if (text.length < 1_000_000) text += c; });
        res.on("end", () => done({ status: res.statusCode ?? 0, text }));
        res.on("error", () => done(null));
      });
      req.on("timeout", () => { req.destroy(); done(null); });
      req.on("error", () => done(null));
      req.end(body);
    } catch { done(null); }
  });
}

export function defaultDeps(accounts: ProviderDeps["accounts"] = []): ProviderDeps {
  return {
    now: Date.now,
    fetch: globalThis.fetch,
    readText: (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } },
    sqlite: sqliteRead,
    run: runProgram,
    localPost: postLocal,
    home: homedir(),
    env: process.env,
    os: OS,
    accounts,
  };
}

/** Tests. */
export function resetProviderLimits() { lastTry.clear(); grokRenewed.clear(); }
