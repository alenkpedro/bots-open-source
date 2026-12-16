// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The logins of the Bots' browsers go with the work (Bots na nuvem, part 3). The Mac's computer and
// the cloud's are two Linux machines with the same layout (the shared logins in ~/.bot-logins, screen
// 1's profile ~/.bot-chrome, each Bot's ~/.bot-chrome-b-<bot>, see screens.ts), and Chromium's "basic"
// cookie encryption reads the same on both. So the logins are a bundle of those profiles' cookies and
// sites' local storage (what "Logins do seu navegador" and handing a screen back already share), sealed
// with a key only the Mac and the cloud copy have (cloud-logins.key, sent in the hand-off), kept in
// Storage at <user>/cloud/logins.bin, with who wrote it last and when in cloud_state.
//  - The Mac sends it every 10 minutes while its computer is on (only when it changed), and when it stops.
//  - The cloud copy, once it takes over, puts the Mac's into its computer before the first Bot works;
//    while working it sends its own, and once more when it hands back.
//  - The Mac, back, puts the cloud's into its computer (when no Bot is working there) before sending its own.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sealBytes, openBytes } from "../e2e.ts";
import { loginsKey } from "./enroll.ts";

export type Origin = "host" | "cloud";
export type LoginsMeta = { logins_at: string | null; logins_origin: Origin | null; logins_hash: string | null };

/** Copies of the login files (sqlite's own backup for cookies, safe while the browser writes) packed as tar.gz, in base64. */
export function packCommand(withLocalStorage = true): string {
  const ls = withLocalStorage
    ? `  for l in "$d/Local Storage" "$d/Default/Local Storage"; do [ -d "$l" ] && mkdir -p "$s/$(dirname "$l")" && cp -r "$l" "$s/$l"; done\n`
    : "";
  return `set -e; s=$(mktemp -d); cd "$HOME"
for d in .bot-logins .bot-chrome .bot-chrome-[0-9]* .bot-chrome-b-*; do
  [ -d "$d" ] || continue
  for f in "$d/Cookies" "$d/Default/Cookies" "$d/Default/Network/Cookies"; do
    [ -f "$f" ] && mkdir -p "$s/$(dirname "$f")" && python3 -c 'import sqlite3,sys; a=sqlite3.connect(sys.argv[1]); b=sqlite3.connect(sys.argv[2]); a.backup(b); b.close()' "$f" "$s/$f"
  done
${ls}done
cd "$s"; if [ -n "$(ls -A)" ]; then tar czf - . | base64 -w0; fi; cd /; rm -rf "$s"`;
}

/**
 * Reads a bundle (tar.gz on stdin, in base64) into the computer's profiles: the browsers close gently
 * first (so they don't write their old cookies over these; they reopen when a Bot needs them), the
 * shared logins go in first and each profile after, newer, so a Bot's own logins aren't replaced by
 * the shared ones when its browser starts. A site's local storage is replaced whole (a half-old
 * LevelDB is a broken one).
 */
export const UNPACK_COMMAND = `set -e; s=$(mktemp -d); base64 -d | tar xzf - -C "$s"; cd "$s"
pkill -TERM -f '[c]hromium.*user-data-dir=' || true
for i in $(seq 1 30); do pgrep -f '[c]hromium.*user-data-dir=' >/dev/null || break; sleep 0.3; done
put() { d="$1"; [ -d "$d" ] || return 0
  for f in "$d/Cookies" "$d/Default/Cookies" "$d/Default/Network/Cookies"; do
    [ -f "$f" ] || continue; mkdir -p "$HOME/$(dirname "$f")"; rm -f "$HOME/$f-journal" "$HOME/$f-wal" "$HOME/$f-shm"; cp -f "$f" "$HOME/$f"
  done
  for l in "$d/Local Storage" "$d/Default/Local Storage"; do
    [ -d "$l" ] || continue; mkdir -p "$HOME/$(dirname "$l")"; rm -rf "$HOME/$l"; cp -r "$l" "$HOME/$l"
  done; }
put .bot-logins; sleep 1.1
for d in .bot-chrome .bot-chrome-[0-9]* .bot-chrome-b-*; do put "$d"; done
cd /; rm -rf "$s"; echo unpacked`;

/** What the sync needs from the computer (vm.ts), the database and Storage: injected, so tests can fake them. */
export type SyncDeps = {
  role: Origin;
  key: Buffer;
  /** The computer is on now (the sync never wakes it, except the cloud's first pull, via ensure). */
  running(): Promise<boolean>;
  ensure(): Promise<boolean>;
  run(command: string, timeoutMs: number): Promise<{ exit_code: number; output: string }>;
  pipe(command: string, input: string, timeoutMs: number): Promise<{ exit_code: number; output: string }>;
  readMeta(): Promise<LoginsMeta | null>;
  writeMeta(meta: LoginsMeta): Promise<void>;
  put(bytes: Uint8Array): Promise<boolean>;
  get(): Promise<Uint8Array | null>;
  /** When the bundle written last here was applied (persisted between starts). */
  applied: { read(): string | null; write(at: string): void };
  /** No Bot is working on this computer (the Mac doesn't close browsers under a working Bot). */
  idle(): boolean;
};

/** The base64 bundle as bytes, if it's a whole gzip (a cut-off one isn't). */
function bundleBytes(b64: string): Buffer | null {
  const t = b64.trim();
  if (!t) return null;
  try { const bytes = Buffer.from(t, "base64"); gunzipSync(bytes); return bytes; } catch { return null; }
}

export class LoginsSync {
  private deps: SyncDeps;
  private lastHash: string | null = null;
  constructor(deps: SyncDeps) { this.deps = deps; }

  /** Sends this computer's logins if they changed since the last bundle. "sent", "same", or why not. */
  /** wake: start the computer for it (the Mac handing its work to the cloud: its logins have to go now). */
  async push(opts: { wake?: boolean } = {}): Promise<string> {
    const d = this.deps;
    if (!(opts.wake ? await d.ensure() : await d.running())) return "computer off";
    // Local storage can be big (some sites keep a lot): over the pipe's limit, cookies only.
    let r = await d.run(packCommand(true), 60_000);
    let bytes = r.exit_code === 0 ? bundleBytes(r.output) : null;
    if (!bytes) { r = await d.run(packCommand(false), 60_000); bytes = r.exit_code === 0 ? bundleBytes(r.output) : null; }
    if (!bytes) return r.output.trim() ? "couldn't pack" : "no logins yet";
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (hash === this.lastHash) return "same";
    const meta = await d.readMeta();
    if (meta?.logins_hash === hash) { this.lastHash = hash; return "same"; }
    // The other side's newer bundle not applied here yet: sending ours would overwrite it.
    if (meta && meta.logins_origin && meta.logins_origin !== d.role && this.newer(meta)) return "theirs first";
    if (!(await d.put(sealBytes(d.key, bytes)))) return "couldn't upload";
    const at = new Date().toISOString();
    await d.writeMeta({ logins_at: at, logins_origin: d.role, logins_hash: hash });
    d.applied.write(at);
    this.lastHash = hash;
    return "sent";
  }

  private newer(meta: LoginsMeta) {
    const applied = this.deps.applied.read();
    return !!meta.logins_at && (!applied || Date.parse(meta.logins_at) > Date.parse(applied));
  }

  /** Puts the other side's newer bundle into this computer. "applied", "nothing new", or why not. */
  async pull(opts: { wake?: boolean } = {}): Promise<string> {
    const d = this.deps;
    const meta = await d.readMeta();
    if (!meta?.logins_at || !meta.logins_origin || meta.logins_origin === d.role || !this.newer(meta)) return "nothing new";
    if (!d.idle()) return "a Bot is working";
    if (!(opts.wake ? await d.ensure() : await d.running())) return "computer off";
    const sealed = await d.get();
    if (!sealed) return "couldn't download";
    const bytes = openBytes(d.key, sealed);
    if (!bytes) return "couldn't open (another key?)";
    const r = await d.pipe(UNPACK_COMMAND, Buffer.from(bytes).toString("base64"), 120_000);
    if (!r.output.includes("unpacked")) return `couldn't apply (${r.output.trim().slice(-200)})`;
    d.applied.write(meta.logins_at);
    this.lastHash = meta.logins_hash;
    return "applied";
  }
}

// ── wiring (main.ts) ──────────────────────────────────────────────────────

const PUSH_MS = 10 * 60_000, PULL_CHECK_MS = 2 * 60_000;

/** The logins key: made by the Mac; on the cloud, the one the supervisor put there from the hand-off. */
function keyFor(role: Origin, dataDir: string): Buffer | null {
  if (role === "host") return loginsKey(dataDir);
  const p = join(dataDir, "cloud-logins.key");
  if (!existsSync(p)) return null;
  const k = Buffer.from(readFileSync(p, "utf8").trim(), "base64");
  return k.length === 32 ? k : null;
}

export function startLoginsSync(store: { userId: string; settings(): { cloud_standby?: boolean } }, client: SupabaseClient, dataDir: string, role: Origin, idle: () => boolean = () => true,
  opts: { cameBack?: boolean } = {}): (o?: { wake?: boolean }) => Promise<void> {
  // The Mac sends its logins while the option is on (it's handing over), and takes the cloud's back
  // when it comes back from it (cameBack); the cloud copy always.
  const enabled = () => role === "cloud" || store.settings().cloud_standby === true || !!opts.cameBack;
  let key: Buffer | null = null;
  const path = `${store.userId}/cloud/logins.bin`;
  const appliedFile = join(dataDir, "cloud-logins-applied.json");
  let sync: LoginsSync | null = null;
  const make = async () => {
    if (sync) return sync;
    key ??= keyFor(role, dataDir);
    if (!key) return null;
    const vm = await import("../vm.ts");
    sync = new LoginsSync({
      role, key,
      running: async () => (await vm.vmState()) === "running",
      ensure: () => vm.ensureVm(),
      run: (c, t) => vm.vmRaw(c, t),
      pipe: (c, input, t) => vm.vmPipe(c, input, t),
      readMeta: async () => {
        const { data } = await client.from("cloud_state").select("logins_at, logins_origin, logins_hash").maybeSingle();
        return (data as LoginsMeta | null) ?? null;
      },
      writeMeta: async (m) => { await client.from("cloud_state").upsert({ user_id: store.userId, ...m, updated_at: new Date().toISOString() }); },
      put: async (bytes) => !(await client.storage.from("uploads").upload(path, bytes, { contentType: "application/octet-stream", upsert: true })).error,
      get: async () => {
        const { data, error } = await client.storage.from("uploads").download(path);
        return error || !data ? null : new Uint8Array(await data.arrayBuffer());
      },
      applied: {
        read: () => { try { return (JSON.parse(readFileSync(appliedFile, "utf8")) as { at?: string }).at ?? null; } catch { return null; } },
        write: (at) => writeFileSync(appliedFile, JSON.stringify({ at }), { mode: 0o600 }),
      },
      idle,
    });
    return sync;
  };
  const log = (what: string, r: string) => { if (r === "sent" || r === "applied" || r.startsWith("couldn't")) console.log(`cloud logins: ${what} ${r}`); };
  const pull = async (wake = false) => { if (!enabled()) return; const s = await make(); if (s) log("pull", await s.pull({ wake }).catch((e) => `couldn't (${(e as Error).message})`)); };
  const push = async (wake = false) => { if (!enabled()) return; const s = await make(); if (s) log("push", await s.push({ wake }).catch((e) => `couldn't (${(e as Error).message})`)); };

  // The cloud takes over: the Mac's logins first, waking its computer for it. The Mac: whatever the cloud left.
  // Back from the cloud, the Mac's computer is woken for the cloud's logins right away.
  const first = setTimeout(() => void pull(role === "cloud" || !!opts.cameBack).then(() => push()), role === "cloud" || opts.cameBack ? 1_000 : 30_000);
  const pulls = setInterval(() => void pull(), PULL_CHECK_MS);
  const pushes = setInterval(() => void push(), PUSH_MS);
  for (const t of [first, pulls, pushes]) t.unref();
  pushNow = push;
  return async (o: { wake?: boolean } = {}) => {
    clearTimeout(first); clearInterval(pulls); clearInterval(pushes);
    await push(!!o.wake); // stopping (the Mac shutting down, the cloud handing back): the latest goes up
  };
}

let pushNow: (() => Promise<void>) | null = null;
/** A screen was handed back or a login was carried in: send the logins soon (not on every change). */
let soon: NodeJS.Timeout | null = null;
export function loginsChanged() {
  if (!pushNow || soon) return;
  soon = setTimeout(() => { soon = null; void pushNow?.(); }, 30_000);
  soon.unref();
}
