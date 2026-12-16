// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The brains' sign-ins go with the work too (Bots na nuvem, pedido do Alex, 20/10: "precisa ter os
// outros cérebros, outra pessoa usa o Antigravity"). Each Bot thinks with the brain it chose (Claude
// Code, Codex, OpenCode, Antigravity, Grok), on the engine's own sign-in or on one of the extra
// accounts (accounts.ts). The cloud copy needs the same sign-ins, and since these are OAuth logins
// that renew (and rotate) their tokens as they're used, the newest one has to come back to the Mac,
// or the Mac's sign-in dies. So, like the browsers' logins (logins-sync.ts): a bundle, sealed with the
// logins key, sent only when it changed, put in place before the first Bot works on the other side and
// never while a Bot works.
//
// The same sign-in lives in different places on each side, so the bundle is by name, not by path:
//   name                          Mac                                         cloud (Linux)
//   claude                        Keychain "Claude Code-credentials[-<dir>]"  <config dir>/.credentials.json
//   codex                         <codex home>/auth.json, or Keychain          <codex home>/auth.json
//                                 "Codex Auth" / "cli|<hash of the home>"
//   opencode, opencode/db         <XDG_DATA_HOME or ~/.local/share>/opencode: auth.json (1.x) and, from
//                                 2.x, the credential and account tables of opencode.db (both sides)
//   antigravity/<file>            ~/.gemini/<file>; the token also in Keychain "gemini"/"antigravity"
//   grok                          ~/.grok/auth.json (both)
//   accounts/<id>/…               BotClone/accounts/<id>: account.json, signed-in, and that engine's
//                                 sign-in as above, inside the account's folder
// A sign-in that changed here since the last bundle and is newer (by its own expiry or refresh time)
// than the one arriving is kept: a token refreshed on this side meanwhile isn't thrown away.

import { createHash } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sealBytes, openBytes } from "../e2e.ts";
import { ACCOUNT_ENGINES, type AccountEngine } from "../accounts.ts";
import { claudeConfigDir, codexHome } from "../engines.ts";
import { dataPath, OS } from "../platform.ts";
import { loginsKey } from "./enroll.ts";

export type Origin = "host" | "cloud";
/** One sign-in: how to read and write it on this side. */
export type Slot = { name: string; read(): Promise<string | null>; write(value: string): Promise<void> };

// ── the Keychain (Mac) ────────────────────────────────────────────────────

export type Keychain = { get(service: string, account?: string): Promise<string | null>; set(service: string, account: string, value: string): Promise<void> };

/** Through /usr/bin/security, as Claude Code itself does (its items let `security` read them without
 *  asking). Others' items (Codex, Antigravity) make macOS ask once; "Sempre permitir" keeps it quiet. */
export const macKeychain: Keychain = {
  get: (service, account) => new Promise((done) => {
    execFile("security", ["find-generic-password", "-s", service, ...(account ? ["-a", account] : []), "-w"], { timeout: 60_000 }, (e, out) => done(e ? null : String(out).replace(/\n$/, "") || null));
  }),
  set: (service, account, value) => new Promise((done) => {
    execFile("security", ["add-generic-password", "-U", "-s", service, "-a", account, "-w", value], { timeout: 60_000 }, () => done());
  }),
};

/** Claude Code's Keychain item for a config folder (its own rule: no folder, no suffix). */
export const claudeService = (configDir: string | null) =>
  `Claude Code-credentials${configDir ? `-${createHash("sha256").update(configDir.normalize("NFC")).digest("hex").slice(0, 8)}` : ""}`;
/** Codex's Keychain account for its home. */
export const codexKeychainAccount = (home: string) => `cli|${createHash("sha256").update(home).digest("hex").slice(0, 16)}`;

// ── where each sign-in lives ──────────────────────────────────────────────

const ANTIGRAVITY_FILES = ["jetski-standalone-oauth-token", "oauth_creds.json", "google_accounts.json"];

function fileSlot(name: string, path: string): Slot {
  return {
    name,
    read: async () => { try { return readFileSync(path, "utf8"); } catch { return null; } },
    write: async (v) => { mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); writeFileSync(path, v, { mode: 0o600 }); },
  };
}

/** OpenCode 2.x keeps its sign-ins in its database: these tables' rows, as JSON (null when there are none). */
const OPENCODE_TABLES = ["credential", "account", "control_account", "account_state"];
export function opencodeDbSlot(name: string, dir: string): Slot {
  const file = join(dir, "opencode.db");
  return {
    name,
    read: async () => {
      if (!existsSync(file)) return null;
      try {
        const db = new DatabaseSync(file, { readOnly: true });
        try {
          const out: Record<string, unknown[]> = {};
          for (const t of OPENCODE_TABLES) { try { out[t] = db.prepare(`select * from ${t} order by 1`).all(); } catch { /* not in this version */ } }
          return Object.values(out).some((rows) => rows.length) ? JSON.stringify(out) : null;
        } finally { db.close(); }
      } catch { return null; }
    },
    write: async (v) => {
      // A new side's OpenCode makes its database the first time it runs.
      if (!existsSync(file)) { try { execFileSync("opencode", ["auth", "list"], { timeout: 60_000, stdio: "ignore", env: { ...process.env, XDG_DATA_HOME: dirname(dir) } }); } catch { /* not installed */ } }
      if (!existsSync(file)) return;
      const rows = JSON.parse(v) as Record<string, Array<Record<string, unknown>>>;
      const db = new DatabaseSync(file);
      try {
        db.exec("begin");
        for (const t of OPENCODE_TABLES) {
          if (!rows[t]) continue;
          db.exec(`delete from ${t}`);
          for (const r of rows[t]) {
            const cols = Object.keys(r);
            db.prepare(`insert into ${t} (${cols.map((c) => `"${c}"`).join(",")}) values (${cols.map(() => "?").join(",")})`).run(...(cols.map((c) => r[c]) as never[]));
          }
        }
        db.exec("commit");
      } catch (e) { try { db.exec("rollback"); } catch { /* none open */ } throw e; } finally { db.close(); }
    },
  };
}

/**
 * A sign-in kept in the Keychain on the Mac, in a file on Linux. `prefer`: where the Mac's CLI looks
 * first. Codex uses its auth.json when there is one (else the Keychain); Claude Code and Antigravity
 * keep the live token in the Keychain (Antigravity's old file on the Mac can be hours behind: seen
 * 20/10), so it's read from there, and written back to both.
 */
function keychainOrFile(name: string, mac: boolean, kc: Keychain, service: string, account: string, file: string, prefer: "file" | "keychain" = "file"): Slot {
  const f = fileSlot(name, file);
  if (!mac) return f;
  return {
    name,
    read: async () => prefer === "file" ? (await f.read()) ?? (await kc.get(service, account)) : (await kc.get(service, account)) ?? (await f.read()),
    write: async (v) => {
      if (prefer === "file" && existsSync(file)) return f.write(v);
      await kc.set(service, account, v);
      if (prefer === "keychain" && existsSync(file)) await f.write(v);
    },
  };
}

export type Places = { mac: boolean; home: string; accountsDir: string; claudeDir: string | null; codexHome: string; xdgData: string; user: string; keychain: Keychain };

export function placesHere(kc: Keychain = macKeychain): Places {
  const home = homedir();
  return {
    mac: OS === "mac", home, accountsDir: process.env.BOTD_ACCOUNTS_DIR ?? dataPath("accounts"),
    claudeDir: claudeConfigDir(), codexHome: codexHome(), xdgData: process.env.XDG_DATA_HOME ?? join(home, ".local", "share"),
    user: process.env.USER ?? "user", keychain: kc,
  };
}

function claudeSlot(name: string, p: Places, configDir: string | null): Slot {
  const file = join(configDir ?? join(p.home, ".claude"), ".credentials.json");
  return keychainOrFile(name, p.mac, p.keychain, claudeService(configDir), p.user, file, "keychain");
}
function codexSlot(name: string, p: Places, home: string): Slot {
  return keychainOrFile(name, p.mac, p.keychain, "Codex Auth", codexKeychainAccount(home), join(home, "auth.json"));
}
/** `ownFile`: an extra account, whose sign-in is its own file (the Keychain item is the default sign-in's: never touched for it). */
function antigravitySlots(prefix: string, p: Places, home: string, ownFile = false): Slot[] {
  return ANTIGRAVITY_FILES.map((f) => {
    const file = join(home, ".gemini", f);
    // On the Mac the CLI keeps its live token in the Keychain; the file is where it goes on Linux.
    return f === "jetski-standalone-oauth-token" && !ownFile ? keychainOrFile(`${prefix}/${f}`, p.mac, p.keychain, "gemini", "antigravity", file, "keychain") : fileSlot(`${prefix}/${f}`, file);
  });
}

/** Every sign-in this side has a place for: the engines' own, and each extra account's. */
export function slots(p: Places): Slot[] {
  const out: Slot[] = [
    claudeSlot("claude", p, p.claudeDir),
    codexSlot("codex", p, p.codexHome),
    fileSlot("opencode", join(p.xdgData, "opencode", "auth.json")),
    opencodeDbSlot("opencode/db", join(p.xdgData, "opencode")),
    ...antigravitySlots("antigravity", p, p.home),
    fileSlot("grok", join(p.home, ".grok", "auth.json")),
  ];
  let ids: string[] = [];
  try { ids = readdirSync(p.accountsDir).filter((id) => /^[a-z0-9]{4,16}$/.test(id)); } catch { /* none */ }
  for (const id of ids) out.push(...accountSlots(p, id));
  return out;
}

/** An extra account's files; its engine from account.json (or from the bundle arriving, for a new one). */
export function accountSlots(p: Places, id: string, engine?: AccountEngine): Slot[] {
  const dir = join(p.accountsDir, id), pre = `accounts/${id}`;
  if (!engine) {
    try { engine = (JSON.parse(readFileSync(join(dir, "account.json"), "utf8")) as { engine?: AccountEngine }).engine; } catch { /* no account.json */ }
  }
  if (!engine || !(ACCOUNT_ENGINES as readonly string[]).includes(engine)) return [];
  const own: Slot[] =
    engine === "claude" ? [claudeSlot(`${pre}/claude`, p, dir)]
    : engine === "codex" ? [codexSlot(`${pre}/codex`, p, dir)]
    : engine === "opencode" ? [fileSlot(`${pre}/opencode`, join(dir, "data", "opencode", "auth.json")), opencodeDbSlot(`${pre}/opencode/db`, join(dir, "data", "opencode"))]
    : engine === "antigravity" ? antigravitySlots(`${pre}/antigravity`, p, join(dir, "home"), true)
    : [fileSlot(`${pre}/grok`, join(dir, "home", ".grok", "auth.json"))];
  return [fileSlot(`${pre}/account.json`, join(dir, "account.json")), fileSlot(`${pre}/signed-in`, join(dir, "signed-in")), ...own];
}

// ── comparing sign-ins ────────────────────────────────────────────────────

const STAMP_KEYS = new Set(["expiresAt", "expires_at", "expiry_date", "expiry", "expires", "last_refresh", "lastRefresh", "token_expiry", "time_updated"]);
/** The latest time a sign-in carries (its token's expiry or last refresh), in ms; null when it says none. */
export function stampOf(value: string): number | null {
  let best: number | null = null;
  const visit = (v: unknown, depth: number) => {
    if (!v || typeof v !== "object" || depth > 4) return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (STAMP_KEYS.has(k)) {
        const ms = typeof x === "number" ? (x > 1e12 ? x : x * 1000) : typeof x === "string" ? Date.parse(x) : NaN;
        if (Number.isFinite(ms)) best = Math.max(best ?? 0, ms);
      } else visit(x, depth + 1);
    }
  };
  try { visit(JSON.parse(value), 0); } catch { /* not JSON */ }
  return best;
}
const hashOf = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 32);

/** What this side has now, by name (only what exists). */
export async function collect(all: Slot[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const s of all) { const v = await s.read(); if (v !== null) out[s.name] = v; }
  return out;
}

/**
 * Puts the arriving sign-ins in place. One that changed here since the last bundle (`synced` holds
 * each one's hash then) and is newer than the arriving one stays. The names written.
 */
export async function apply(p: Places, entries: Record<string, string>, synced: Record<string, string>): Promise<string[]> {
  // New accounts first: their account.json says which engine they are (and so where their sign-in goes).
  for (const [name, v] of Object.entries(entries)) {
    const m = /^accounts\/([a-z0-9]{4,16})\/account\.json$/.exec(name);
    if (m && !existsSync(join(p.accountsDir, m[1], "account.json"))) await fileSlot(name, join(p.accountsDir, m[1], "account.json")).write(v);
  }
  const here = new Map(slots(p).map((s) => [s.name, s]));
  const written: string[] = [];
  for (const [name, incoming] of Object.entries(entries)) {
    const slot = here.get(name);
    if (!slot) continue;
    const local = await slot.read();
    if (local === incoming) continue;
    if (local !== null && synced[name] !== hashOf(local)) {
      const a = stampOf(local), b = stampOf(incoming);
      if (a !== null && b !== null && a > b) continue; // refreshed here meanwhile, and newer
    }
    await slot.write(incoming);
    written.push(name);
  }
  return written;
}

// ── the sync ──────────────────────────────────────────────────────────────

export type BrainsMeta = { brains_at: string | null; brains_origin: Origin | null; brains_hash: string | null };
export type BrainsDeps = {
  role: Origin; key: Buffer; places: Places;
  readMeta(): Promise<BrainsMeta | null>; writeMeta(m: BrainsMeta): Promise<void>;
  put(bytes: Uint8Array): Promise<boolean>; get(): Promise<Uint8Array | null>;
  /** What was synced last: when, and each sign-in's hash then. */
  state: { read(): { at: string | null; hashes: Record<string, string> }; write(s: { at: string; hashes: Record<string, string> }): void };
  idle(): boolean;
};

const bundleHash = (e: Record<string, string>) => hashOf(JSON.stringify(Object.keys(e).sort().map((k) => [k, e[k]])));

export class BrainsSync {
  private d: BrainsDeps;
  constructor(d: BrainsDeps) { this.d = d; }

  private newer(meta: BrainsMeta) {
    const at = this.d.state.read().at;
    return !!meta.brains_at && (!at || Date.parse(meta.brains_at) > Date.parse(at));
  }

  async push(): Promise<string> {
    const d = this.d;
    const entries = await collect(slots(d.places));
    if (!Object.keys(entries).length) return "no sign-ins";
    const hash = bundleHash(entries);
    const meta = await d.readMeta();
    if (meta?.brains_hash === hash) return "same";
    if (meta?.brains_origin && meta.brains_origin !== d.role && this.newer(meta)) return "theirs first";
    if (!(await d.put(sealBytes(d.key, gzipSync(JSON.stringify({ v: 1, entries })))))) return "couldn't upload";
    const at = new Date().toISOString();
    await d.writeMeta({ brains_at: at, brains_origin: d.role, brains_hash: hash });
    d.state.write({ at, hashes: Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, hashOf(v)])) });
    return "sent";
  }

  async pull(): Promise<string> {
    const d = this.d;
    const meta = await d.readMeta();
    if (!meta?.brains_at || !meta.brains_origin || meta.brains_origin === d.role || !this.newer(meta)) return "nothing new";
    if (!d.idle()) return "a Bot is working";
    const sealed = await d.get();
    if (!sealed) return "couldn't download";
    const opened = openBytes(d.key, sealed);
    if (!opened) return "couldn't open (another key?)";
    let entries: Record<string, string>;
    try { entries = (JSON.parse(gunzipSync(opened).toString("utf8")) as { entries: Record<string, string> }).entries; } catch { return "couldn't read"; }
    const written = await apply(d.places, entries, d.state.read().hashes);
    const now = await collect(slots(d.places));
    d.state.write({ at: meta.brains_at, hashes: Object.fromEntries(Object.entries(now).map(([k, v]) => [k, hashOf(v)])) });
    return `applied ${written.length}`;
  }
}

// ── wiring (main.ts) ──────────────────────────────────────────────────────

function keyFor(role: Origin, dataDir: string): Buffer | null {
  if (role === "host") return loginsKey(dataDir);
  try { const k = Buffer.from(readFileSync(join(dataDir, "cloud-logins.key"), "utf8").trim(), "base64"); return k.length === 32 ? k : null; } catch { return null; }
}

/**
 * Starts the sync. `ready` resolves once the first pull is done (main.ts waits on it before the Agent
 * takes work: the cloud's Bots start with the Mac's sign-ins; the Mac's with what the cloud renewed).
 */
export function startBrainsSync(store: { userId: string; settings(): { cloud_standby?: boolean } }, client: SupabaseClient, dataDir: string, role: Origin, idle: () => boolean, opts: { cameBack?: boolean } = {}) {
  const key = keyFor(role, dataDir);
  const path = `${store.userId}/cloud/brains.bin`, stateFile = join(dataDir, "cloud-brains.json");
  const sync = key ? new BrainsSync({
    role, key, places: placesHere(),
    readMeta: async () => {
      const { data, error } = await client.from("cloud_state").select("brains_at, brains_origin, brains_hash").maybeSingle();
      return error ? null : (data as BrainsMeta | null);
    },
    writeMeta: async (m) => { await client.from("cloud_state").upsert({ user_id: store.userId, ...m, updated_at: new Date().toISOString() }); },
    put: async (bytes) => !(await client.storage.from("uploads").upload(path, bytes, { contentType: "application/octet-stream", upsert: true })).error,
    get: async () => { const { data, error } = await client.storage.from("uploads").download(path); return error || !data ? null : new Uint8Array(await data.arrayBuffer()); },
    state: {
      read: () => { try { return JSON.parse(readFileSync(stateFile, "utf8")); } catch { return { at: null, hashes: {} }; } },
      write: (s) => writeFileSync(stateFile, JSON.stringify(s), { mode: 0o600 }),
    },
    idle,
  }) : null;
  const on = () => !!sync && (role === "cloud" || store.settings().cloud_standby === true || !!opts.cameBack); // back from the cloud: its sign-ins come home
  const log = (what: string, r: string) => { if (r === "sent" || r.startsWith("applied") || r.startsWith("couldn't")) console.log(`cloud brains: ${what} ${r}`); };
  const pull = async () => { if (on()) log("pull", await sync!.pull().catch((e) => `couldn't (${(e as Error).message})`)); };
  const push = async () => { if (on()) log("push", await sync!.push().catch((e) => `couldn't (${(e as Error).message})`)); };
  const ready = Promise.race([pull(), new Promise((r) => setTimeout(r, 30_000))]).then(() => {});
  const pulls = setInterval(() => void pull(), 2 * 60_000), pushes = setInterval(() => void push(), 10 * 60_000);
  pulls.unref(); pushes.unref();
  pullNow = async () => on() ? sync!.pull().then((r) => { log("pull", r); return r; }).catch(() => "couldn't") : "off";
  return { ready, push, stop: async () => { clearInterval(pulls); clearInterval(pushes); await push(); } };
}

let pullNow: (() => Promise<string>) | null = null;
/** The cloud, asked to work with a brain it has no sign-in for yet: look for the Mac's now instead of in two minutes. */
export async function pullBrainsNow(): Promise<boolean> {
  return (await pullNow?.() ?? "off").startsWith("applied");
}
