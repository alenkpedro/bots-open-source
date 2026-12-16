// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Connectors: MCP servers your Bots can use (Notion, GitHub, a docs server, your own).
// The database keeps how to reach each one; the secret (a token) stays on this Mac in a 0600
// file written by the Mac app. For every Claude Code turn botd adds the connected ones to the
// MCP config. Actions of an "ask" connector become approval cards; a "free" one runs without.

import { groupAllows, sharedGroupOf } from "./shared-groups.ts";
import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, mkdirSync, rmdirSync, statSync } from "node:fs";
import { dataDir, HOST, IS_WINDOWS, nodeBin, ownProgram } from "./platform.ts";
import { delimiter, dirname, join } from "node:path";
import { homedir } from "node:os";
import { composioSession, makeComposioSession, COMPOSIO_RULE } from "./composio.ts";
import type { Connector, DataLayer } from "./store.ts";

export const SECRETS_FILE = "connector-secrets.json";

export function secretsPath(dir = dataDir()) {
  return join(dir, SECRETS_FILE);
}

/** id → secret, as the Mac app saved them. Missing or unreadable file: no secrets. */
export function readSecrets(path = secretsPath()): Record<string, string> {
  try { return readSecretsStrict(path); } catch { return {}; }
}

/** The file as it is: none yet is {}, but one that's there and can't be read throws (writing
 *  over it would lose every other app's token). */
export function readSecretsStrict(path = secretsPath()): Record<string, string> {
  if (!existsSync(path)) return {};
  const raw = readFileSync(path, "utf8");
  if (!raw.trim()) return {};
  const all = JSON.parse(raw);
  if (!all || typeof all !== "object" || Array.isArray(all)) throw new Error("connector-secrets.json is not a token file");
  return all as Record<string, string>;
}

/** Changes the token file: one writer at a time with the Mac app (the same lock, a folder next to
 *  the file), reading what's there right before writing, 0600 from the start, put in place at once. */
export function updateSecrets(change: (all: Record<string, string>) => void, path = secretsPath()) {
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  const locked = acquireLock(lock);
  try {
    const all = readSecretsStrict(path);
    change(all);
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 }); chmodSync(tmp, 0o600); renameSync(tmp, path);
  } finally {
    if (locked) try { rmdirSync(lock); } catch { /* already gone */ }
  }
}

/** A lock left by a writer that died is taken over after 10 s; after 2 s of waiting it goes ahead. */
function acquireLock(lock: string): boolean {
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 40; i++) {
    try { mkdirSync(lock); return true; } catch { /* someone holds it */ }
    try { if (Date.now() - statSync(lock).ctimeMs > 10_000) { rmdirSync(lock); continue; } } catch { continue; }
    Atomics.wait(wait, 0, 0, 50);
  }
  return false;
}

/** The MCP server name Claude Code sees: tools become mcp__<name>__<tool>. */
export function serverName(c: Connector, taken: Set<string>): string {
  const base = "c_" + (c.display_name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "conector").slice(0, 24);
  let name = base, n = 2;
  while (taken.has(name)) name = `${base}_${n++}`;
  taken.add(name);
  return name;
}

/** Whether a Bot uses this app: every app, unless you turned it off for that Bot. No Bot: yes. */
export function usableBy(c: Connector, botId?: string): boolean {
  return !botId || !(c.config?.off_for ?? []).includes(botId);
}

export type ConnectorSetup = {
  servers: Record<string, unknown>;
  /** Tool patterns that need no card ("free" connectors). */
  allowed: string[];
  /** In a group with colleagues, apps not freed there, by server name → connector id: each use asks the owner on a card. */
  held?: Record<string, string>;
  /** Servers whose read-only actions run on their own and the rest asks ("auto" connectors). */
  smart: string[];
  /** Which connector each server name is, for the approval card's title. */
  names: Record<string, string>;
  /** Servers asked once per task: allowed on one card, the rest of that run goes on its own (Apps do Mac). */
  perTask: string[];
  /** For the system prompt: what's connected, and what's waiting for a token. */
  note: string;
};

/** The servers that come with botd, for apps that have none (Asaas). */
const BUILTIN: Record<string, string> = { asaas: "asaas-mcp" };

export function connectorSetup(store: DataLayer, secrets: Record<string, string> = readSecrets(), botId?: string, conversationId?: string): ConnectorSetup {
  const servers: Record<string, unknown> = {}, allowed: string[] = [], smart: string[] = [], names: Record<string, string> = {}, perTask: string[] = [];
  const held: Record<string, string> = {};
  const group = conversationId ? sharedGroupOf(store, conversationId) : undefined;
  let macApps = false, composio = false;
  const ready: string[] = [], missing: string[] = [];
  const taken = new Set<string>(["botd", "browser"]);
  for (const c of store.all("connectors")) {
    if (c.status !== "connected" || c.kind !== "mcp") continue;
    const cfg = c.config ?? {};
    // Turned off for this Bot: left out, its name still taken so the others keep theirs.
    // So is one not freed for this group with colleagues (shared-groups.ts).
    // In your own group with colleagues an app not freed there is still offered, but every use asks you
    // on a card (Alex, 25/10); in a group you visit, it's left out.
    const notFreed = !!conversationId && !groupAllows(store, conversationId, "connectors", c.id, botId);
    if (!usableBy(c, botId) || (notFreed && (!group || group.visiting))) { serverName(c, taken); continue; }
    const secret = cfg.secret ? secrets[c.id] : undefined;
    if (cfg.secret && !secret) { missing.push(c.display_name); continue; }
    const name = serverName(c, taken);
    // Composio in one click: the session botd made with your key (composio.ts), not an address you pasted.
    if (cfg.composio && secret && !cfg.url) {
      const url = composioSession(c.id, secret);
      if (!url) {
        const uid = (store as { userId?: string }).userId;
        if (uid) void makeComposioSession(c.id, secret, uid);
        missing.push(`${c.display_name} (preparing its session, ready on the next message)`);
        continue;
      }
      servers[name] = { type: "http", url, headers: { "x-api-key": secret } };
      composio = true;
    } else if (cfg.builtin && BUILTIN[cfg.builtin]) {
      const env: Record<string, string> = cfg.secret?.as === "env" && secret ? { [cfg.secret.name!]: secret } : {};
      servers[name] = { command: process.execPath, args: [ownProgram(BUILTIN[cfg.builtin])], env };
    } else if (cfg.transport === "stdio" && cfg.command) {
      const env: Record<string, string> = { ...stdioEnv(cfg, secret) };
      // "~/.local/bin/cua-driver": the home folder of whoever runs botd.
      const command = String(cfg.command).replace(/^~(?=\/)/, homedir());
      servers[name] = stdioLaunch(command, cfg.args ?? [], env);
      // Apps do Mac (Cua Driver, MIT): one card per task, not one per click.
      if (/(^|\/)cua-driver$/.test(command)) { perTask.push(name); macApps = true; }
    } else if (cfg.url ?? c.url) {
      const end = httpEndpoint(c, secret);
      if (!end) { missing.push(c.display_name); continue; }
      servers[name] = { type: "http", url: end.url, ...(Object.keys(end.headers).length ? { headers: end.headers } : {}) };
    } else continue;
    names[name] = c.display_name;
    if (notFreed) { held[name] = c.id; ready.push(`${c.display_name} (tools mcp__${name}__*; not freed in this group: each use asks your user on a card here)`); continue; }
    if (c.approval === "free") allowed.push(`mcp__${name}`);
    if (c.approval === "auto") smart.push(name);
    ready.push(`${c.display_name} (tools mcp__${name}__*${c.approval === "free" ? "" : c.approval === "auto" ? ", reading runs on its own; changes ask the user" : ", each use asks the user"})`);
  }
  const lines: string[] = [];
  if (macApps) lines.push(macAppsRule(botId ? store.get("bots", botId)?.name : undefined));
  if (composio) lines.push(COMPOSIO_RULE);
  if (ready.length) lines.push(`Connected apps you can use through their tools: ${ready.join("; ")}. Prefer them over the browser for those apps.`);
  if (missing.length) lines.push(`Added but waiting for the user to paste a token on the ${HOST} (Ajustes → Conectores): ${missing.join(", ")}.`);
  return { servers, allowed, smart, names, perTask, held, note: lines.join("\n") };
}

/** One app's server, as a turn would start it (none: off, or its token not on this computer yet). */
export function connectorSpec(store: DataLayer, id: string, secrets: Record<string, string> = readSecrets()): { spec: Record<string, unknown> | null; name: string } {
  const c = store.get("connectors", id) as Connector | undefined;
  if (!c) return { spec: null, name: "" };
  const one = { all: (t: string) => (t === "connectors" ? [c] : store.all(t as never)), get: store.get.bind(store) } as unknown as DataLayer;
  const { servers } = connectorSetup(one, secrets);
  return { spec: (Object.values(servers)[0] as Record<string, unknown> | undefined) ?? null, name: c.display_name };
}

/**
 * How an engine starts a server that runs on this computer. "npx"/"npm" go through the npm that comes
 * with the app's Node, when it has one (Windows): most people have no Node of their own, and there the
 * Bot never saw Brave, Obsidian or their own server (a Windows tester, 28/10). Any other bare name on
 * Windows goes through cmd, which finds .cmd shims; the engines start the command as it is.
 */
export function stdioLaunch(command: string, args: string[], env: Record<string, string> = {}): { command: string; args: string[]; env?: Record<string, string> } {
  const node = nodeBin();
  const cli = /^np[mx]$/.test(command) ? join(dirname(node), "node_modules", "npm", "bin", `${command}-cli.js`) : "";
  if (cli && existsSync(cli)) {
    // The package's own program is started with "node" too: this Node first on the path.
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
    const path = [dirname(node), env[key] ?? process.env[key]].filter(Boolean).join(delimiter);
    return { command: node, args: [cli, ...args], env: { ...env, [key]: path } };
  }
  const out = IS_WINDOWS && !/[\\/]/.test(command) && !/\.exe$/i.test(command)
    ? { command: process.env.ComSpec || "cmd.exe", args: ["/d", "/c", command, ...args] }
    : { command, args };
  return Object.keys(env).length ? { ...out, env } : out;
}

/** How botd itself reaches an app's MCP server over HTTP (its address and the token as it wants
 *  it), or null without a usable token. Also what routines watching an app (Notion) call. */
export function httpEndpoint(c: Connector, secret: string | undefined): { url: string; headers: Record<string, string> } | null {
  const cfg = c.config ?? {};
  if (!(cfg.url ?? c.url)) return null;
  if (cfg.secret && !secret) return null;
  const headers: Record<string, string> = {};
  if (cfg.secret?.as === "header" && secret) headers[cfg.secret.name!] = (cfg.secret.prefix ?? "") + secret;
  if (cfg.secret?.as === "oauth" && secret) {
    const t = oauthTokens(secret);
    if (!t) return null;
    headers.Authorization = `Bearer ${t.access_token}`;
  }
  let url = String(cfg.url ?? c.url);
  // A few servers (Tavily) take the key in the address instead of a header.
  if (cfg.secret?.as === "query" && secret) {
    const u = new URL(url); u.searchParams.set(cfg.secret.name!, secret); url = u.toString();
  }
  return { url, headers };
}

/** How to use the user's Mac apps through Cua Driver (its tools come in as a connected app). Your
 *  own session, named after you, so the user sees your cursor (not theirs) move while you work. */
export function macAppsRule(botName = "Bot"): string {
  const session = botName.replace(/["\n]/g, "").slice(0, 40) || "Bot";
  return "Apps do Mac (Cua Driver): you can operate the user's own Mac apps (Finder, Premiere, DaVinci, Ajustes, any app) through its tools. " +
    `Call get_guide once before the first action. Use session "${session}" on every call that takes one, and at the start call set_agent_cursor_enabled with it and enabled true: ` +
    "the user sees your own cursor on the screen while you work, apart from theirs. Work in the background, the user may be using the Mac: prefer element_token over x, y, " +
    "and don't launch apps unless the task needs it. Never reach for delivery_mode \"foreground\", bring_to_front or scope \"desktop\" on your own: they take the user's mouse and front window, " +
    "so each asks them on a card. When a background step doesn't land, try another background way first (set_value, invoke_menu, the app's own scripting); a no on that card means go on without it. Check each step (get_window_state or a screenshot) before the next. Never buy, send a message, delete, or type a password " +
    "through it without asking the user first (ask_question). Prefer a connected app's own tools or the files when they can do the job.";
}

/** "mcp__c_notion__notion-search" → "Notion: notion-search", for approval cards. */
export function connectorActionLabel(tool: string, names: Record<string, string>): string | null {
  const m = /^mcp__(c_[a-z0-9_]+)__(.+)$/.exec(tool);
  if (!m) return null;
  return `${names[m[1]] ?? m[1]}: ${m[2].replace(/[_-]+/g, " ")}`;
}

// ── Apps you log in to (MCP OAuth): the Mac app signs in and saves the tokens; botd renews them ──

export type OAuthTokens = {
  access_token: string; refresh_token?: string; expires_at?: number;
  token_endpoint: string; client_id: string; client_secret?: string; resource: string;
};

export function oauthTokens(secret: string): OAuthTokens | null {
  try { const t = JSON.parse(secret); return typeof t?.access_token === "string" && typeof t?.token_endpoint === "string" ? t : null; } catch { return null; }
}

/** Renews tokens that expire within 5 minutes and writes them back (same 0600 file). Returns how many. */
export async function refreshOAuthTokens(path = secretsPath(), now = Date.now() / 1000, fetcher: typeof fetch = fetch): Promise<number> {
  const secrets = readSecrets(path);
  let changed = 0;
  for (const [id, secret] of Object.entries(secrets)) {
    const t = oauthTokens(secret);
    if (!t?.refresh_token || !t.expires_at || t.expires_at - now > 300) continue;
    const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: t.client_id, resource: t.resource });
    if (t.client_secret) body.set("client_secret", t.client_secret);
    try {
      const res = await fetcher(t.token_endpoint, { method: "POST", body, headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const r = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
      if (!r.access_token) continue;
      secrets[id] = JSON.stringify({ ...t, access_token: r.access_token, refresh_token: r.refresh_token ?? t.refresh_token,
        expires_at: r.expires_in ? now + r.expires_in : undefined });
      changed++;
    } catch { /* try again next time */ }
  }
  if (changed) {
    // Re-read right before writing (under the lock): the Mac app may have saved a token meanwhile.
    try {
      updateSecrets((latest) => {
        for (const [id, s] of Object.entries(secrets)) if (oauthTokens(s) && latest[id] && oauthTokens(latest[id])) latest[id] = s;
      }, path);
    } catch { return 0; /* the file can't be read now: left as it is, renewed next time */ }
  }
  return changed;
}

/** A local server's environment: its token, or "usuario:senha" split in two (WordPress: user and application
 *  password, Alex 01/11), and the address you typed when the server wants it there (WP_API_URL). */
export function stdioEnv(cfg: { secret?: { as?: string; name?: string; prefix?: string; names?: string[] } | null; url?: unknown; url_env?: unknown }, secret: string | null | undefined): Record<string, string> {
  const env: Record<string, string> = {};
  if (cfg.secret?.as === "env" && secret) env[cfg.secret.name!] = (cfg.secret.prefix ?? "") + secret;
  const names = cfg.secret?.names ?? [];
  if (cfg.secret?.as === "env-pair" && secret && names.length === 2) {
    const i = secret.indexOf(":");
    if (i > 0) { env[names[0]] = secret.slice(0, i).trim(); env[names[1]] = secret.slice(i + 1).trim(); }
  }
  if (typeof cfg.url_env === "string" && typeof cfg.url === "string" && cfg.url) env[cfg.url_env] = cfg.url;
  return env;
}
