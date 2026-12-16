// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Backup no iCloud (Bots local, Alex 29/10: "assim ela nunca perde"): once a day, the database on this computer
// goes to the person's own iCloud Drive (the hidden .bots/backups folder), sealed with the account's key (the
// same AES-GCM box as files, e2e.ts sealBytes), the last 7 kept. A new Mac restores it before anything else.
// On by default once the account's data is on this Mac; the app's switch turns it off (bolso/sem-backup).
// Nothing happens without iCloud Drive or without the key (an unsealed copy never leaves this Mac).
//
// Attachments too (Alex 14/11, "sem perder nada": a restore used to bring the database only). The pictures and files
// in bolso/arquivos never change under the same path, so they go incrementally: a content-addressed store beside
// the backups (anexos-<first 8 of the id>/<2>/<id>), each file sealed with the same key once, named by an HMAC of
// its bytes under that key (the name says nothing to anyone without the key), and each backup gets a sealed list of
// what it needs (bots-<id8>-<day>.anexos). A file no kept backup lists leaves the store. Limits, for iCloud Drive's
// free 5 GB that Photos and the iPhone's own backup share: a file over 150 MB (more than the app ever uploads) and,
// past 2 GB in all, the oldest files stay out of the backup; each one left out is named in the list, in the log and
// in bolso/backup-status.json (the app says how many). They are still on this computer.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHmac, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { openBytes, sealBytes, type Key } from "../e2e.ts";

const KEEP = 7;
const DAY_MS = 24 * 3600_000;
/** An attachment bigger than this stays out (the storage takes up to 150 MB, so only one written another way). */
export const ATTACH_MAX_FILE = 150 * 1024 * 1024;
/** All the attachments in the store at most: past it, the oldest stay out (iCloud's free plan is 5 GB for everything). */
export const ATTACH_MAX_TOTAL = 2 * 1024 * 1024 * 1024;

/** The person's iCloud Drive folder for backups, or null without iCloud Drive (the folder isn't there). On Windows,
 *  iCloud for Windows' folder, else OneDrive's (most PCs have it signed in): the backup went nowhere there. */
export function backupFolder(drive = cloudDrive()): string | null {
  return drive && existsSync(drive) ? join(drive, ".bots", "backups") : null;
}
/** Where the person's cloud drive is on this computer (null: none), the parts given for the tests. */
export function cloudDrive(platform: string = process.platform, home = homedir(), env: Record<string, string | undefined> = process.env, exists = existsSync): string | null {
  if (platform !== "win32") return join(home, "Library", "Mobile Documents", "com~apple~CloudDocs");
  const icloud = join(home, "iCloudDrive");
  return exists(icloud) ? icloud : env.OneDrive || null;
}
const prefix = (userId: string) => `bots-${userId.slice(0, 8)}-`;

/** This account's backups, newest first: file name, when, size. */
export function listBackups(folder: string, userId: string): { file: string; at: Date; bytes: number }[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((f) => f.startsWith(prefix(userId)) && f.endsWith(".bak"))
    .map((f) => { const s = statSync(join(folder, f)); return { file: join(folder, f), at: s.mtime, bytes: s.size }; })
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** What a backup's attachments list (sealed beside it, .anexos): each file's path in bolso/arquivos and its blob. */
export type AttachList = { v: 1; files: { path: string; id: string; bytes: number }[]; skipped: { path: string; bytes: number; why: "too_big" | "over_total" }[] };
export type AttachOptions = { files?: string; cache?: string; status?: string; maxFile?: number; maxTotal?: number };

export const attachListOf = (bak: string) => bak.replace(/\.bak$/, ".anexos");
export const attachStore = (folder: string, userId: string) => join(folder, `anexos-${userId.slice(0, 8)}`);
const blobFile = (store: string, id: string) => join(store, id.slice(0, 2), id);
/** iCloud Drive keeps a file it moved off this disk as ".<name>.icloud" until it's needed again. */
const evicted = (p: string) => join(dirname(p), `.${basename(p)}.icloud`);
const present = (p: string) => existsSync(p) || existsSync(evicted(p));
const blobId = (key: Key, bytes: Uint8Array) => createHmac("sha256", key).update("bots-anexo\0").update(bytes).digest("hex");
const keyTag = (key: Key) => createHmac("sha256", key).update("bots-anexo-tag").digest("hex").slice(0, 16);

/** Whole or not at all: iCloud may upload the file the moment it appears. */
function writeWhole(file: string, bytes: Uint8Array) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, bytes, { mode: 0o600 });
  renameSync(tmp, file);
}

/** Every file under bolso/arquivos (bucket/name, with "/"), its size and when it was written. */
function attachments(files: string): { path: string; full: string; bytes: number; at: number }[] {
  if (!existsSync(files)) return [];
  return (readdirSync(files, { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
    .filter((d) => d.isFile() && !d.name.endsWith(".tmp"))
    .map((d) => { const full = join(d.parentPath, d.name), st = statSync(full); return { path: full.slice(files.length + 1).split(sep).join("/"), full, bytes: st.size, at: st.mtimeMs }; });
}

type Cache = { tag: string; files: Record<string, { bytes: number; at: number; id: string }> };

/** The attachments into the store (only the new ones are read and sealed) and the list this backup needs. */
function backupAttachments(key: Key, store: string, o: AttachOptions): AttachList {
  const maxFile = o.maxFile ?? ATTACH_MAX_FILE, maxTotal = o.maxTotal ?? ATTACH_MAX_TOTAL, tag = keyTag(key);
  let cache: Cache = { tag, files: {} };
  try { const c = JSON.parse(readFileSync(o.cache!, "utf8")) as Cache; if (c.tag === tag) cache = c; } catch { /* a new one */ }
  const out: AttachList = { v: 1, files: [], skipped: [] };
  let total = 0;
  // Newest first: past the limit, what stays out is the oldest.
  for (const f of attachments(o.files!).sort((a, b) => b.at - a.at)) {
    if (f.bytes > maxFile) { out.skipped.push({ path: f.path, bytes: f.bytes, why: "too_big" }); continue; }
    if (total + f.bytes > maxTotal) { out.skipped.push({ path: f.path, bytes: f.bytes, why: "over_total" }); continue; }
    const known = cache.files[f.path];
    let id = known && known.bytes === f.bytes && known.at === f.at ? known.id : null;
    if (!id || !present(blobFile(store, id))) {
      const bytes = readFileSync(f.full);
      id = blobId(key, bytes);
      if (!present(blobFile(store, id))) writeWhole(blobFile(store, id), sealBytes(key, bytes));
    }
    cache.files[f.path] = { bytes: f.bytes, at: f.at, id };
    out.files.push({ path: f.path, id, bytes: f.bytes });
    total += f.bytes;
  }
  if (o.cache) {
    const seen = new Set(out.files.map((f) => f.path));
    for (const p of Object.keys(cache.files)) if (!seen.has(p)) delete cache.files[p];
    writeFileSync(o.cache, JSON.stringify(cache), { mode: 0o600 });
  }
  return out;
}

/** A backup's list of attachments, opened with the key (null: none, or not this key). */
export function openAttachList(bak: string, key: Key): AttachList | null {
  const f = attachListOf(bak);
  if (!existsSync(f)) return null;
  const plain = openBytes(key, readFileSync(f));
  try { return plain ? JSON.parse(Buffer.from(plain).toString("utf8")) as AttachList : null; } catch { return null; }
}

/** The store keeps only what a kept backup lists. A list this key can't open (an older key's) stops the cleaning:
 *  nothing is removed on a guess. */
function pruneStore(store: string, kept: string[], key: Key) {
  if (!existsSync(store)) return;
  const wanted = new Set<string>();
  for (const bak of kept) {
    if (!existsSync(attachListOf(bak))) continue;   // a backup from before the attachments
    const list = openAttachList(bak, key);
    if (!list) return;
    for (const f of list.files) wanted.add(f.id);
  }
  for (const d of readdirSync(store, { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[]) {
    if (!d.isFile()) continue;
    const id = d.name.replace(/^\.(.+)\.icloud$/, "$1");
    if (d.name.endsWith(".tmp") || !wanted.has(id)) rmSync(join(d.parentPath, d.name), { force: true });
  }
}

/** One backup now (sealed): the attachments' new files and list first, then the database; then only the newest KEEP of
 *  this account stay, and the store only what they list. */
export async function makeBackup(db: PGlite, key: Key, userId: string, folder: string, now = new Date(), o: AttachOptions = {}): Promise<string> {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const dump = new Uint8Array(await (await db.dumpDataDir("gzip")).arrayBuffer());
  const file = join(folder, `${prefix(userId)}${now.toISOString().slice(0, 10)}.bak`);
  const store = attachStore(folder, userId);
  if (o.files) {
    const list = backupAttachments(key, store, o);
    writeWhole(attachListOf(file), sealBytes(key, Buffer.from(JSON.stringify(list))));
    if (o.status) writeFileSync(o.status, JSON.stringify({ at: now.toISOString(), files: list.files.length, bytes: list.files.reduce((n, f) => n + f.bytes, 0),
      skipped: list.skipped.length, skipped_bytes: list.skipped.reduce((n, f) => n + f.bytes, 0), max_file: o.maxFile ?? ATTACH_MAX_FILE, max_total: o.maxTotal ?? ATTACH_MAX_TOTAL }, null, 2), { mode: 0o600 });
  }
  writeWhole(file, sealBytes(key, dump));
  for (const old of listBackups(folder, userId).slice(KEEP)) { rmSync(old.file, { force: true }); rmSync(attachListOf(old.file), { force: true }); }
  pruneStore(store, listBackups(folder, userId).map((b) => b.file), key);
  return file;
}

/** A backup's database, opened with the key (null: not this account's key, or a broken file). */
export function openBackup(file: string, key: Key): Blob | null {
  const plain = openBytes(key, readFileSync(file));
  return plain ? new Blob([Buffer.from(plain)], { type: "application/x-gzip" }) : null;
}

/** Once a day while botd runs (the first one now if the newest is older than that). */
export function startBackups(o: { db: PGlite; key: () => Key | null; userId: string; off: () => boolean; folder?: string | null; log?: (s: string) => void; attach?: AttachOptions }) {
  const folder = o.folder === undefined ? backupFolder() : o.folder;
  const log = o.log ?? (() => {});
  const tick = async () => {
    const key = o.key();
    if (!folder || o.off() || !key) return;
    const newest = listBackups(folder, o.userId)[0];
    if (newest && Date.now() - newest.at.getTime() < DAY_MS) return;
    try {
      const file = await makeBackup(o.db, key, o.userId, folder, new Date(), o.attach);
      const list = o.attach?.files ? openAttachList(file, key) : null;
      log(`backup no iCloud: ${file}${list ? ` (${list.files.length} anexos${list.skipped.length ? `; ${list.skipped.length} ficaram de fora: ${list.skipped.slice(0, 5).map((f) => `${f.path} ${Math.round(f.bytes / 1048576)} MB ${f.why}`).join(", ")}` : ""})` : ""}`);
    }
    catch (e) { log(`backup no iCloud: ${(e as Error).message}`); }
  };
  void tick();
  const timer = setInterval(() => void tick(), 3 * 3600_000);
  timer.unref();
  return () => clearInterval(timer);
}

/** iCloud Drive asked for files it moved off this disk (macOS: brctl), then up to `waitMs` for them to arrive. */
export async function fetchFromCloud(paths: string[], waitMs = 5 * 60_000): Promise<void> {
  const away = paths.filter((p) => !existsSync(p) && existsSync(evicted(p)));
  if (!away.length || process.platform !== "darwin") return;
  for (const p of away) await new Promise<void>((done) => execFile("brctl", ["download", p], { timeout: 30_000 }, () => done()));
  const until = Date.now() + waitMs;
  while (Date.now() < until && away.some((p) => !existsSync(p))) await new Promise((r) => setTimeout(r, 1000));
}

export type AttachRestore = { restored: number; missing: string[] };
type Missing = { bak: string; files: { path: string; id: string }[] };

/** A backup's attachments into `files` (bolso/arquivos): those not here yet are fetched from iCloud first; any that
 *  still don't open are named, and noted in `pending` for the next start to try again. */
async function restoreAttachments(bak: string, key: Key, files: string, o: { fetch?: (paths: string[]) => Promise<void>; pending?: string; only?: { path: string; id: string }[] } = {}): Promise<AttachRestore> {
  const list = o.only ? { files: o.only } : openAttachList(bak, key);
  if (!list) return { restored: 0, missing: existsSync(attachListOf(bak)) ? ["(a lista de anexos não abriu)"] : [] };
  const store = attachStore(dirname(bak), basename(bak).slice(5, 13));
  await (o.fetch ?? fetchFromCloud)(list.files.map((f) => blobFile(store, f.id)));
  let restored = 0;
  const missing: { path: string; id: string }[] = [];
  for (const f of list.files) {
    const blob = blobFile(store, f.id);
    const plain = existsSync(blob) ? openBytes(key, readFileSync(blob)) : null;
    if (!plain || blobId(key, plain) !== f.id) { missing.push({ path: f.path, id: f.id }); continue; }
    writeWhole(join(files, ...f.path.split("/")), plain);
    restored++;
  }
  if (o.pending) {
    if (missing.length) writeFileSync(o.pending, JSON.stringify({ bak, files: missing } satisfies Missing, null, 2), { mode: 0o600 });
    else rmSync(o.pending, { force: true });
  }
  return { restored, missing: missing.map((m) => m.path) };
}

/** Attachments a restore couldn't bring (iCloud still downloading them), tried again at a later start. */
export async function retryMissingAttachments(pending: string, keys: () => Key[], files: string, fetch?: (paths: string[]) => Promise<void>): Promise<AttachRestore | null> {
  let m: Missing;
  try { m = JSON.parse(readFileSync(pending, "utf8")) as Missing; } catch { return null; }
  const key = keys().find((k) => { try { return openBackup(m.bak, k) !== null; } catch { return false; } });
  if (!key) return null;
  return restoreAttachments(m.bak, key, files, { fetch, pending, only: m.files });
}

/** A backup put back as this computer's database (the one there, if any, set aside beside it), and its attachments
 *  into `files` (the folder there set aside too). The next openBolso runs the migrations newer than the backup. */
export async function restoreBackup(file: string, key: Key, dataDir: string, files?: string, o: { fetch?: (paths: string[]) => Promise<void>; pending?: string } = {}): Promise<AttachRestore> {
  const blob = openBackup(file, key);
  if (!blob) throw new Error("this backup doesn't open with this account's key");
  const at = Date.now();
  if (existsSync(dataDir)) renameSync(dataDir, `${dataDir}.antes-${at}`);
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
  const db = await PGlite.create({ dataDir, loadDataDir: blob, extensions: { pgcrypto, pg_trgm } });
  await db.close();
  if (!files) return { restored: 0, missing: [] };
  if (existsSync(files)) renameSync(files, `${files}.antes-${at}`);
  return restoreAttachments(file, key, files, o);
}

/** The keys this computer has for the account: e2e.key, the copies the app keeps beside it when a new one is
 *  made (e2e.key.<when>.bak), and the ones in the person's cloud drive (.bots/chave-*, a new Mac has only those). */
export function localKeys(dataDir: string, drive = cloudDrive()): Key[] {
  const files = [join(dataDir, "e2e.key")];
  if (existsSync(dataDir)) files.push(...readdirSync(dataDir).filter((f) => /^e2e\.key\..+\.bak$/.test(f)).map((f) => join(dataDir, f)));
  const cloud = drive ? join(drive, ".bots") : null;
  if (cloud && existsSync(cloud)) files.push(...readdirSync(cloud).filter((f) => f.startsWith("chave-")).map((f) => join(cloud, f)));
  return files.flatMap((f) => {
    try { const k = Buffer.from(readFileSync(f, "utf8").trim(), "base64"); return k.length === 32 ? [k] : []; } catch { return []; }
  });
}

export type RestoreAsk = { file: string; user_id: string; email: string };
export type RestoreAnswer = { ok: boolean; error?: string; file: string; at: string; files?: AttachRestore };

/** "Restaurar de um backup" (Alex 14/11, local by default: the old server may be gone): the app writes
 *  bolso/restaurar.json and starts botd again; before the database opens, that backup becomes it, with the first
 *  key here that opens it, and its account becomes this computer's (ativo.json). Once, whatever happens: the answer
 *  goes to bolso/restaurar-resultado.json for the app to say. Only this account's backups (bots-<id>-….bak). */
export async function restoreRequested(dir: string, keys: () => Key[], fetch?: (paths: string[]) => Promise<void>): Promise<RestoreAnswer | null> {
  const ask = join(dir, "restaurar.json");
  if (!existsSync(ask)) return null;
  let r: Partial<RestoreAsk> = {};
  try { r = JSON.parse(readFileSync(ask, "utf8")) as Partial<RestoreAsk>; } catch { /* answered below */ }
  rmSync(ask, { force: true });
  const answer = (a: Omit<RestoreAnswer, "at" | "file">): RestoreAnswer => {
    const out = { ...a, file: String(r.file ?? ""), at: new Date().toISOString() };
    writeFileSync(join(dir, "restaurar-resultado.json"), JSON.stringify(out, null, 2), { mode: 0o600 });
    return out;
  };
  const name = String(r.file ?? "").split(/[\\/]/).pop() ?? "";
  if (!r.file || !r.user_id || !r.email || !/^[0-9a-f-]{36}$/i.test(r.user_id) || !name.startsWith(prefix(r.user_id)) || !name.endsWith(".bak"))
    return answer({ ok: false, error: "not_this_account" });
  if (!existsSync(r.file)) return answer({ ok: false, error: "missing" });
  const key = keys().find((k) => { try { return openBackup(r.file!, k) !== null; } catch { return false; } });
  if (!key) return answer({ ok: false, error: "no_key" });
  let files: AttachRestore;
  try { files = await restoreBackup(r.file, key, join(dir, "banco"), join(dir, "arquivos"), { fetch, pending: join(dir, "anexos-faltando.json") }); }
  catch (e) { return answer({ ok: false, error: (e as Error).message }); }
  writeFileSync(join(dir, "ativo.json"), JSON.stringify({ user_id: r.user_id.toLowerCase(), email: r.email.toLowerCase(), since: new Date().toISOString(), restored: name }, null, 2), { mode: 0o600 });
  return answer({ ok: true, files });
}
