// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Agent updates without a new app: botd looks at updates/agent.json on the Pages site, downloads a
// newer botd (only its code: Node and the packages stay the app's), checks the release signature
// (the same Ed25519 key as the app's updater), unpacks it next to the app's copy and, once no Bot
// is working, quits; launchd starts it again and boot.mjs runs the new code. A version that doesn't
// come up three times in a row is set aside and the app's own copy runs again (boot.mjs).
//
// Only for an agent the app installed (boot.mjs sets BOTD_RUNTIME); a developer's botd never updates.
//   runtime/botd/                the app's copy (boot.mjs, BUILT_AT, src, node_modules)
// src holds the sealed agent (main.mjs and the programs it starts, botd/seal) plus a main.ts that
// only loads main.mjs, so apps from before the sealed agent still take and run it; older updates
// came as source (src/main.ts) and still run too.
//   runtime/agent-updates/<at>/  each downloaded version (src, and node_modules → the app's)
//   runtime/agent-updates/state.json  { active, fails, bad }

import { createHash, createPublicKey, verify } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

export const FEED = "https://updates.example.invalid/updates/agent.json";
/** The release key's public half (scripts/update-sign.mjs key; Info.plist BotsUpdatePublicKey). */
export const PUBLIC_KEY = "DbSHDGaQESI9v84WxG1HObQU86uTfACidvJuMmaVngQ=";

export type AgentFeed = { built_at: number; url: string; signature: string; lock: string; notes?: string };
export type UpdateState = { active?: number | null; fails?: number; bad?: number[] };

const run = promisify(execFile);

/** The app's copy of botd and where updates go, or null when this botd wasn't started by boot.mjs. */
export function updatePaths(env = process.env) {
  const app = env.BOTD_RUNTIME;
  if (!app) return null;
  const dir = join(app, "..", "agent-updates");
  return { app, dir, state: join(dir, "state.json"), builtAt: Number(env.BOTD_BUILT_AT) || 0 };
}

export function readState(file: string): UpdateState {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; }
}
function writeState(file: string, s: UpdateState) { writeFileSync(file, JSON.stringify(s)); }

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** A release signature over these bytes (Ed25519, raw 32-byte public key). */
export function signedByRelease(data: Buffer, signature: string, publicKey = PUBLIC_KEY): boolean {
  try {
    const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey, "base64")]);
    return verify(null, data, createPublicKey({ key: der, format: "der", type: "spki" }), Buffer.from(signature, "base64"));
  } catch { return false; }
}

/** Whether a feed's version is one for this Mac: newer, not set aside, and built on the same packages. */
export function wanted(feed: AgentFeed | null, current: number, state: UpdateState, lock: string): boolean {
  if (!feed || typeof feed.built_at !== "number" || typeof feed.url !== "string" || typeof feed.signature !== "string") return false;
  if (feed.built_at <= current || feed.built_at <= (state.active ?? 0)) return false;
  if ((state.bad ?? []).includes(feed.built_at)) return false;
  // New packages need the app's own update (they come inside it).
  return feed.lock === lock;
}

/** The botd ran its first minute (or stopped on purpose): boot.mjs stops counting failed starts. */
export function bootOk(env = process.env) {
  const p = updatePaths(env);
  if (!p || !existsSync(p.state)) return;
  const s = readState(p.state);
  if (s.fails) writeState(p.state, { ...s, fails: 0 });
}

type Options = {
  /** Something a restart would cut short: a Bot working, a run in the queue. */
  busy: () => boolean;
  /** Stops botd cleanly (launchd starts it again). */
  restart: () => void;
  fetchFeed?: () => Promise<AgentFeed | null>;
  download?: (url: string) => Promise<Buffer>;
  /** A short-lived link to a file in the private repository, asked with this account's session (the download function). */
  link?: (file: string) => Promise<string>;
  log?: (s: string) => void;
  everyMs?: number;
};

/** Checks a minute after starting, then every 30 minutes. Returns a stop function. */
export function startAgentUpdates(o: Options): () => void {
  const p = updatePaths();
  if (!p) return () => {};
  const log = o.log ?? ((s) => console.log(`agent update: ${s}`));
  let ready: number | null = null;
  let checking = false;
  const tick = async () => {
    if (checking) return;
    checking = true;
    try {
      if (ready === null) ready = await check(p, o, log);
      // Downloaded: switch once nothing is running.
      if (ready !== null && !o.busy()) {
        log(`switching to ${ready}`);
        o.restart();
      }
    } catch (e) { log(`failed: ${(e as Error).message}`); }
    finally { checking = false; }
  };
  const first = setTimeout(tick, 60_000);
  const every = setInterval(() => void tick(), o.everyMs ?? 30 * 60_000);
  // While a downloaded version waits for the Bots to finish, look more often.
  const soon = setInterval(() => { if (ready !== null) void tick(); }, 30_000);
  for (const t of [first, every, soon]) t.unref();
  return () => { clearTimeout(first); clearInterval(every); clearInterval(soon); };
}

/** Downloads and unpacks a newer version; its built_at once it's ready to run, null otherwise. */
export async function check(p: NonNullable<ReturnType<typeof updatePaths>>, o: Pick<Options, "fetchFeed" | "download" | "link">, log: (s: string) => void,
                            publicKey = PUBLIC_KEY): Promise<number | null> {
  const feed = await (o.fetchFeed ?? defaultFeed)();
  const state = readState(p.state);
  const lockFile = join(p.app, "package-lock.json");
  const lock = existsSync(lockFile) ? sha256(readFileSync(lockFile)) : "";
  if (!feed || !wanted(feed, p.builtAt, state, lock)) return null;
  const file = privateFile(feed.url);
  if (file && !o.link) { log(`${feed.built_at}: needs the Bots account to download, skipped`); return null; }
  const data = await (o.download ?? defaultDownload)(file ? await o.link!(file) : feed.url);
  if (!signedByRelease(data, feed.signature, publicKey)) { log(`${feed.built_at}: signature doesn't match, ignored`); return null; }
  mkdirSync(p.dir, { recursive: true });
  const target = join(p.dir, String(feed.built_at));
  const temp = `${target}.tmp`;
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  const archive = join(p.dir, `${feed.built_at}.tar.gz`);
  writeFileSync(archive, data);
  try { await run("tar", ["-xzf", archive, "-C", temp]); } finally { rmSync(archive, { force: true }); }
  if (!["main.mjs", "main.ts"].some((f) => existsSync(join(temp, "src", f)))) { rmSync(temp, { recursive: true, force: true }); log(`${feed.built_at}: no src/main.mjs or src/main.ts inside, ignored`); return null; }
  // The packages are the app's (same lockfile, checked above).
  symlinkSync(join(p.app, "node_modules"), join(temp, "node_modules"), "dir");
  rmSync(target, { recursive: true, force: true });
  renameSync(temp, target);
  writeState(p.state, { ...state, active: feed.built_at, fails: 0 });
  // Keep this one and the one running now; older downloads go.
  for (const name of readdirSync(p.dir)) {
    const at = Number(name);
    if (at && at !== feed.built_at && at !== p.builtAt) rmSync(join(p.dir, name), { recursive: true, force: true });
  }
  log(`${feed.built_at} ready${feed.notes ? ` (${feed.notes})` : ""}`);
  return feed.built_at;
}

/** A feed url for a file in the private repository (supabase/functions/download): its "<tag>/<file>", or null. */
export function privateFile(url: string): string | null {
  try { const u = new URL(url); return u.pathname.endsWith("/functions/v1/download") ? u.searchParams.get("file") : null; } catch { return null; }
}

async function defaultFeed(): Promise<AgentFeed | null> {
  const r = await fetch(`${FEED}?t=${Date.now()}`, { signal: AbortSignal.timeout(20_000) });
  return r.ok ? await r.json() as AgentFeed : null;
}
async function defaultDownload(url: string): Promise<Buffer> {
  const r = await fetch(url, { signal: AbortSignal.timeout(5 * 60_000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
