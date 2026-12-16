// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Local by default (replica/local.md, "Local por padrão, ponto central no Cloudflare grátis", Alex 14/11; LocalServer.swift):
// the Bots' data lives in botd's database on this PC (botd/src/bolso). The account is the central point's (central.ts);
// botd opens the database (bolso/ligado), brings the account's data home from the old server the first time
// (bolso/progresso.json while it does), or starts empty for a new account (bolso/ativo.json written here), or puts back a
// backup (bolso/restaurar.json, answered in restaurar-resultado.json), and writes bolso/ativo.json once the account is here.
// The app then talks to it (bolso/local.json), signed in with the central token or this PC's key (bolso/app-key, which
// never leaves the main process), and the iPhone pairs with a QR.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { handle } from "../ipc.ts";
import { independent, dataPath, resources } from "../paths.ts";
import { writePrivate } from "../files.ts";
import { restart, isDeveloper, needsSignIn } from "../botd.ts";
import { backupDrive, pairingQR } from "../bolsoParts.ts";

type Active = { user_id: string; email: string; since: string };
type Config = { url: string; publishable_key: string };
export type Backup = { file: string; at: string; bytes: number };
const file = (...p: string[]) => dataPath("bolso", ...p);
const read = <T>(name: string): T | null => { try { return JSON.parse(readFileSync(file(name), "utf8")) as T; } catch { return null; } };

export const requested = () => independent || existsSync(file("ligado"));
export const active = () => (requested() ? read<Active>("ativo.json") : null);
/** Where botd's database answers (written by botd every start). */
export const config = () => read<Config>("local.json");
/** Kept for files:supabaseConfig: this PC's database once the account is here. */
export const localConfig = () => (active() ? config() : null);
export const appKey = () => { try { return readFileSync(file("app-key"), "utf8").trim() || null; } catch { return null; } };

/** Backup (botd/src/bolso/backup.ts): on unless bolso/sem-backup is there. */
const backupOn = () => !existsSync(file("sem-backup"));
/** This account's backups, newest first (botd names them bots-<first 8 of the id>-<day>.bak). */
export function backups(userId: string): Backup[] {
  const drive = backupDrive();
  if (!drive || !userId) return [];
  let names: string[] = [];
  try { names = readdirSync(drive.folder); } catch { return []; }
  return names.filter((n) => n.startsWith(`bots-${userId.slice(0, 8)}-`) && n.endsWith(".bak")).flatMap((n) => {
    try { const s = statSync(join(drive.folder, n)); return [{ file: join(drive.folder, n), at: s.mtime.toISOString(), bytes: s.size }]; } catch { return []; }
  }).sort((a, b) => b.at.localeCompare(a.at));
}

/** The old server's address (supabase.json: the data folder's, else the installer's): where the data comes home from. */
export function oldServerConfig(): Config | null {
  for (const p of [dataPath("supabase.json"), resources("supabase.json")]) {
    try { const c = JSON.parse(readFileSync(p, "utf8")) as Config; if (c.url) return c; } catch { /* next */ }
  }
  return null;
}

/** This PC used the old server: botd's session there. Then the data comes home from there the first time. */
const cameFromServer = () => { try { return statSync(dataPath("session.json")).size > 20; } catch { return false; } };

/** botd starts again on this PC's database (and with whatever was asked for in bolso/). */
export function restartAgent() {
  mkdirSync(file(), { recursive: true });
  writePrivate(file("ligado"), "");
  if (!isDeveloper()) restart();
}

/** A session on this PC's database for the account, with this PC's key (only readable here). */
export async function localSession(userId: string): Promise<{ access_token: string; refresh_token: string }> {
  const c = config(), key = appKey();
  if (!c || !key) throw new Error("O banco deste computador ainda não está pronto.");
  const r = await fetch(`${c.url}/auth/v1/token?grant_type=bots_local`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, user_id: userId }), signal: AbortSignal.timeout(10_000),
  });
  const s = await r.json().catch(() => ({})) as { access_token?: string; refresh_token?: string };
  if (!s.access_token || !s.refresh_token) throw new Error("O banco deste computador não deixou entrar.");
  return { access_token: s.access_token, refresh_token: s.refresh_token };
}

handle("bolso", {
  state: () => {
    const a = active(), drive = backupDrive();
    const restored = read<{ ok: boolean; error?: string; at: string }>("restaurar-resultado.json");
    return {
      requested: requested(), active: a, progress: read<{ table: string; server: number; here: number }>("progresso.json"), config: config(),
      cameFromServer: cameFromServer(), restorePending: existsSync(file("restaurar.json")), restoreAnswer: restored,
      backup: { on: backupOn(), drive: drive?.name ?? null, last: a ? backups(a.user_id)[0]?.at ?? null : null,
        // The last backup's attachments (botd's bolso/backup-status.json): how many went, how many stayed out by size.
        status: read<{ files?: number; skipped?: number }>("backup-status.json") },
    };
  },
  backups: (userId: string) => backups(String(userId ?? "")),
  /** Backup on or off; botd reads the file at every daily tick, no restart needed. */
  backup: (on: boolean) => {
    mkdirSync(file(), { recursive: true });
    if (on) rmSync(file("sem-backup"), { force: true });
    else writePrivate(file("sem-backup"), "");
    return backupOn();
  },
  /** botd's database answers (any answer: a 401 says it's up). */
  answers: async () => {
    const c = config();
    if (!c) return false;
    try { await fetch(`${c.url}/auth/v1/user`, { signal: AbortSignal.timeout(2000) }); return true; } catch { return false; }
  },
  /** The old server, where the data comes home from, still answers; and botd can still sign in there (its log). */
  oldServer: async () => {
    if (needsSignIn()) return false;
    const old = oldServerConfig();
    if (!old) return false;
    try {
      const r = await fetch(`${old.url}/auth/v1/health`, { headers: old.publishable_key ? { apikey: old.publishable_key } : {}, signal: AbortSignal.timeout(10_000) });
      return r.status < 500;
    } catch { return false; }
  },
  /** The database opened (and the data brought home) by botd for this PC, without asking for anything else. */
  turnOn: () => { if (!requested()) restartAgent(); return true; },
  /** A new account: nothing to bring, the database starts empty with it (botd makes its row, bolso/index.ts). */
  startFresh: (id: string, email: string) => {
    mkdirSync(file(), { recursive: true });
    writePrivate(file("ativo.json"), JSON.stringify({ user_id: id, email, since: new Date().toISOString() }, null, 2));
    restartAgent();
    return true;
  },
  /** "Restaurar de um backup": botd puts it back before opening the database (backup.ts restoreRequested). */
  restore: (backupFile: string, id: string, email: string) => {
    mkdirSync(file(), { recursive: true });
    rmSync(file("restaurar-resultado.json"), { force: true });
    writePrivate(file("restaurar.json"), JSON.stringify({ file: backupFile, user_id: id, email }, null, 2));
    restartAgent();
    return true;
  },
  /** The account was deleted: this PC's database has nobody to open for (the next sign-in starts again). */
  forget: () => { rmSync(file("ativo.json"), { force: true }); return true; },
  /** A pairing code for the iPhone (10 minutes, once) and what its QR carries: where to reach this PC on the bridge, its
   *  publishable key, the code and, when the conversations are encrypted, the account's key (its recovery code). */
  pair: async (userId: string, e2e?: string | null) => {
    const c = config();
    if (!c || active()?.user_id !== userId) throw new Error("Este computador ainda está preparando os seus dados.");
    const s = await localSession(userId);
    const r = await fetch(`${c.url}/bolso/v1/pair`, { method: "POST", headers: { Authorization: `Bearer ${s.access_token}` }, signal: AbortSignal.timeout(10_000) });
    const p = await r.json().catch(() => ({})) as { code?: string; expires_at?: string; bridge?: string; host?: string };
    if (independent && p.code) return { code: p.code, expires_at: p.expires_at ?? new Date(Date.now()+600000).toISOString(), qr: p.code };
    if (!p.code || !p.bridge || !p.host) throw new Error("Não deu para gerar o código.");
    return { code: p.code, expires_at: p.expires_at ?? new Date(Date.now() + 600_000).toISOString(), qr: pairingQR({ ...p, key: c.publishable_key, e2e }) };
  },
});

