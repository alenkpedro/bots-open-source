// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' database on this computer (Bots local, replica/local.md), started by botd when BOTD_BOLSO=1:
// PGlite in bolso/banco under botd's data folder, answering like Supabase on 127.0.0.1 (54321, or
// BOTD_BOLSO_PORT). Its signing secret and the apps' local key are files only this account can read
// (bolso/segredo, bolso/app-key, 0600). bolso/local.json tells this computer's apps where it is and its
// publishable key, the same shape as supabase.json.

import { accountKey, owner } from "./independent.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { dataPath } from "../platform.ts";
import { openBolso } from "./db.ts";
import type { PGlite } from "@electric-sql/pglite";
import { addAccount, SESSIONS_TABLE, signJwt, startServer, type Started } from "./server.ts";
import { installChangeFeed, startRealtime } from "./realtime.ts";
import { bridgeIdentity } from "./relay.ts";
import { OBJECTS_INDEX } from "./storage.ts";
import { installNotes } from "./sync.ts";
import { centralCheck, DEFAULT_CENTRAL, followFeatures, type CentralCheck } from "./central.ts";
import { CENTRAL_ROUTES, centralLink, forwardFunction, forwardRoute, type CentralLink } from "./link.ts";
import { localKeys, restoreRequested, retryMissingAttachments } from "./backup.ts";
import { keepReportingMoved } from "./moved.ts";
import type { Key } from "../e2e.ts";

/** The bridge between the iPhone and the Mac (relay/, Alex's Cloudflare account). */
export const DEFAULT_BRIDGE = "https://server.example.invalid";

/** Asked for: BOTD_BOLSO=1, or the app's switch (bolso/ligado). */
export const bolsoOn = () => process.env.BOTD_BOLSO === "1" || existsSync(dataPath("bolso", "ligado"));
/** The account whose data was brought home: from then on botd and this Mac's apps work on this database. */
export type Active = { user_id: string; email: string; since: string; counts?: { table: string; server: number; here: number }[] };
export function activeAccount(): Active | null {
  try { return JSON.parse(readFileSync(dataPath("bolso", "ativo.json"), "utf8")) as Active; } catch { return null; }
}
export function markActive(a: Active) { writeFileSync(dataPath("bolso", "ativo.json"), JSON.stringify(a, null, 2), { mode: 0o600 }); }

function readActive(dir: string): Active | null {
  try { return JSON.parse(readFileSync(join(dir, "ativo.json"), "utf8")) as Active; } catch { return null; }
}

/** A session on this database for the active account (this computer's key), for botd's own work. */
export async function localSession(b: BolsoServer, userId: string): Promise<{ access_token: string; refresh_token: string }> {
  const key = readFileSync(dataPath("bolso", "app-key"), "utf8").trim();
  const r = await fetch(`${b.url}/auth/v1/token?grant_type=bots_local`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, user_id: userId }) });
  if (!r.ok) throw new Error(`local sign-in: ${r.status} ${await r.text()}`);
  return await r.json() as { access_token: string; refresh_token: string };
}

/** A file of 32 random bytes made once (0600), read every start. */
function secretFile(path: string): string {
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString("hex"), { mode: 0o600 });
  return readFileSync(path, "utf8").trim();
}

/** files: where the attachments live (bolso/arquivos/<bucket>/<path>). link: this computer's way to the central point. */
/** movedSaid: whether the central point heard that this account's data came home here (moved.ts), tried again now. */
export type BolsoServer = Started & { db: PGlite; publishableKey: string; applied: string[]; files: string; link: CentralLink | null; movedSaid: () => Promise<boolean>; stopMoved: () => void };

/** `central`: how a central token is checked (tests pass one with a fake JWKS); by default the central point's keys.
 *  `keys`: the account keys a backup may be sealed with (tests pass theirs); by default the ones on this computer.
 *  `link`: this computer's key at the central point (link.ts); by default one in bolso/central.json, only when the
 *  real central point checks the tokens (a test with a fake one gets no link unless it passes its own). */
export async function startBolso(o: { independent?: boolean; dir?: string; port?: number; migrations?: string; central?: CentralCheck; keys?: () => Key[]; link?: CentralLink | null; fetchFromCloud?: (paths: string[]) => Promise<void> } = {}): Promise<BolsoServer> {
  const dir = o.dir ?? dataPath("bolso");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const localOwner = o.independent ? owner(dir) : null;
  const secret = secretFile(join(dir, "segredo")), localKey = secretFile(join(dir, "app-key"));
  // "Restaurar de um backup" asked by the app: done before the database opens (backup.ts restoreRequested).
  const keys = o.keys ?? (() => localKeys(dirname(dir)));
  const restored = !localOwner && await restoreRequested(dir, keys, o.fetchFromCloud);
  if (restored) console.log(`bolso: restaurar ${restored.file}: ${restored.ok ? `pronto, ${restored.files?.restored ?? 0} anexos` : restored.error}${restored.files?.missing.length ? `; ${restored.files.missing.length} anexos ainda não vieram do iCloud (tento de novo depois)` : ""}`);
  // Attachments a restore couldn't bring yet (iCloud still downloading them): tried again, without holding the start.
  else if (!localOwner && existsSync(join(dir, "anexos-faltando.json"))) void retryMissingAttachments(join(dir, "anexos-faltando.json"), keys, join(dir, "arquivos"), o.fetchFromCloud)
    .then((r) => r && console.log(`bolso: anexos do backup: mais ${r.restored}${r.missing.length ? `, faltam ${r.missing.length}` : ", todos aqui"}`))
    .catch((e: Error) => console.error("bolso: anexos do backup:", e.message));
  const { db, applied } = await openBolso(join(dir, "banco"), o.migrations);
  // Local by default (Alex 14/11): a new account starts on this computer with nothing to bring (the app writes
  // ativo.json after the central sign-in), so its row is made here, before botd signs in with this computer's key.
  const active = readActive(dir);
  if (localOwner) {
    await addAccount(db, localOwner.user_id, localOwner.email);
    await db.query("update public.access set status = 'approved', decided_at = coalesce(decided_at, now()) where user_id = $1 and status <> 'approved'", [localOwner.user_id]);
  } else if (active) await addAccount(db, active.user_id, active.email).catch((e: Error) => console.error("bolso: conta deste computador:", e.message));
  await db.exec(SESSIONS_TABLE);
  await db.exec(OBJECTS_INDEX);
  await installChangeFeed(db);
  // What's written here is noted, to go to the server when the switch is turned off (sync.ts).
  if (!localOwner) await installNotes(db);
  // A pairing QR carries the bridge's address and this Mac's id there (bridgeIdentity: the key stays here).
  const pairInfo = () => ({ bridge: process.env.BOTD_PONTE ?? DEFAULT_BRIDGE, host: bridgeIdentity(join(dir, "ponte.json")).host });
  const centralUrl = process.env.BOTD_CENTRAL ?? DEFAULT_CENTRAL;
  const link = localOwner ? null : o.link !== undefined ? o.link : o.central ? null
    : centralLink({ base: centralUrl, file: join(dir, "central.json"), log: (m) => console.log(m),
      // Each renewal of this computer's own token brings the account's features as the central point has them now.
      onToken: (userId, c) => void followFeatures(db, userId, c.features).then((changed) => { if (changed) console.log("central: recursos da conta atualizados"); })
        .catch((e: Error) => console.error("central: recursos da conta:", e.message)) });
  const check = o.central ?? centralCheck({ url: centralUrl });
  // The account's data came home here (from the old server or a backup): the central point hears it once (moved.ts).
  const moved = localOwner ? { now: async () => false, stop: () => {} } : keepReportingMoved(dir, link, (m) => console.log(m));
  // An app signing in with its central token also links this computer to the account, once (link.ts).
  const central: CentralCheck = async (token) => {
    const c = await check(token);
    if (c && link && c.provider !== "computer" && !link.has(c.sub)) void link.enroll(c.sub, token).then((ok) => { if (ok) void moved.now(); })
      .catch((e: Error) => console.error("central: ligar este computador:", e.message));
    return c;
  };
  const independentKey = localOwner ? await accountKey(db, dirname(dir), localOwner.user_id) : undefined;
  const started = await startServer({ independentKey, db, secret, localKey, pairInfo: localOwner ? undefined : pairInfo, files: join(dir, "arquivos"), central: localOwner ? undefined : central,
    port: o.port ?? Number(process.env.BOTD_BOLSO_PORT ?? 54321), onUpgrade: startRealtime(db, secret),
    functions: link ? (name, userId, f) => forwardFunction(link, userId, name, f) : undefined,
    routes: link ? { paths: CENTRAL_ROUTES, forward: (path, userId, f) => forwardRoute(link, userId, path, f) } : undefined });
  const publishableKey = signJwt({ role: "anon", iss: "bots-local" }, secret);
  writeFileSync(join(dir, "local.json"), JSON.stringify({ url: started.url, publishable_key: publishableKey }, null, 2), { mode: 0o600 });
  return { ...started, db, publishableKey, applied, files: join(dir, "arquivos"), link, movedSaid: moved.now, stopMoved: moved.stop };
}
