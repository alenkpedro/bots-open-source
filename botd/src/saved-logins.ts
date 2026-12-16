// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Meus dados › Logins (spec "Meus dados", Alex 23/10): a site sign-in typed on the request_login card with
// "Salvar para a próxima" on is kept in this Mac's Keychain, and the next time a Bot asks for that site botd
// types it in by itself, with no card. Like the API keys, the Bot never sees the password: it goes from the
// Keychain straight to the page fill, never to the model, a log or the database.
//
// One Keychain item per site (generic password, service botclone.logins):
//   label   = the host ("kabum.com.br"), which is how botd finds it (`security -l` matches it exactly);
//   account = "host user", so Keychain Access tells them apart;
//   comment = base64 of the JSON below (site, user, who asked, last use, who may use it). Base64 because
//             `security` prints a non-ASCII or quoted comment in ways that don't parse back reliably;
//   data    = the password.
// The app (SavedLogins.swift) lists them from the attributes alone, so it never reads a password to show them.
import { execFile } from "node:child_process";
import { securityViaStdin } from "./keychain-stdin.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { OS, dataDir } from "./platform.ts";

export const LOGINS_SERVICE = "botclone.logins";

/** What is kept next to a password: never the password itself. */
export type LoginMeta = {
  site: string; host: string; user: string;
  /** The Bot that asked when it was saved. */
  bot_id: string | null; bot_name: string | null;
  saved_at: string;
  used_at: string | null; used_by: string | null; used_by_id: string | null;
  /** "all" (every Bot on this Mac) or the ids of the Bots that may use it. */
  allowed: "all" | string[];
};

export interface LoginVault {
  /** The login kept for this host, password included (only for the page fill), or null. */
  find(host: string): Promise<{ meta: LoginMeta; password: string } | null>;
  /** Kept (replacing that site's earlier one, if any). False when the Keychain said no. */
  save(meta: LoginMeta, password: string): Promise<boolean>;
  remove(host: string): Promise<boolean>;
  /** Every login kept (without passwords): Ajustes on the iPhone lists them through the Mac. */
  list(): Promise<LoginMeta[]>;
}

/** "kabum.com.br" from "www.KaBuM.com.br": the key a login is kept under. */
export const loginHost = (host: string) => host.trim().toLowerCase().replace(/^www\./, "");

export function mayUse(meta: LoginMeta, botId: string): boolean {
  return meta.allowed === "all" || meta.allowed.includes(botId);
}

export const encodeMeta = (m: LoginMeta) => Buffer.from(JSON.stringify(m), "utf8").toString("base64");
export function decodeMeta(s: string): LoginMeta | null {
  try {
    const m = JSON.parse(Buffer.from(s, "base64").toString("utf8")) as LoginMeta;
    return m && typeof m.host === "string" && typeof m.user === "string" ? { ...m, allowed: Array.isArray(m.allowed) ? m.allowed : "all" } : null;
  } catch { return null; }
}

/** Tests: a Keychain in memory. */
export function memoryVault(): LoginVault & { items: Map<string, { meta: LoginMeta; password: string }> } {
  const items = new Map<string, { meta: LoginMeta; password: string }>();
  return {
    items,
    async find(host) { const it = items.get(loginHost(host)); return it ? { meta: { ...it.meta }, password: it.password } : null; },
    async save(meta, password) { items.set(loginHost(meta.host), { meta: { ...meta, host: loginHost(meta.host) }, password }); return true; },
    async remove(host) { return items.delete(loginHost(host)); },
    async list() { return [...items.values()].map((it) => ({ ...it.meta })); },
  };
}

// `security` finds one item per search and can't list a service's items, so the sites kept are noted in a
// file next to botd's data: hosts only, never a user or a password.
const indexPath = () => join(dataDir(), "saved-logins.json");
function readIndex(): string[] {
  try { const v = JSON.parse(readFileSync(indexPath(), "utf8")); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}
function writeIndex(hosts: string[]) {
  try { writeFileSync(indexPath(), JSON.stringify([...new Set(hosts)].sort()), { mode: 0o600 }); } catch { /* the list on the iPhone waits */ }
}

/** `security`, quietly: its errors carry the whole command line (a password included), so they never leave here. */
function security(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((done) => {
    execFile("/usr/bin/security", args, { timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, out) => done({ ok: !err, out: err ? "" : String(out) }));
  });
}

/** The apps that may read these items without macOS asking: `security` (botd) and the Bots app, where it is. */
export function trusted(): string[] {
  const apps = ["/Applications/Bots.app", "/Applications/Bots Beta.app", join(homedir(), "Applications", "Bots.app")].filter((p) => existsSync(p));
  return ["/usr/bin/security", ...apps].flatMap((p) => ["-T", p]);
}

/** The value of one attribute in `security find-generic-password`'s listing ("acct", "icmt"…). */
function attribute(listing: string, name: string): string | null {
  const line = listing.split("\n").find((l) => l.trim().startsWith(`"${name}"<blob>=`));
  if (!line) return null;
  const hex = /=0x([0-9A-Fa-f]+)/.exec(line);
  if (hex) return Buffer.from(hex[1], "hex").toString("utf8");
  const quoted = /="(.*)"\s*$/.exec(line);
  return quoted ? quoted[1] : null;
}

/** This Mac's Keychain (login keychain), through /usr/bin/security. */
export function keychainVault(): LoginVault {
  const find = async (host: string) => {
    const h = loginHost(host);
    const listed = await security(["find-generic-password", "-s", LOGINS_SERVICE, "-l", h]);
    if (!listed.ok) return null;
    const meta = decodeMeta(attribute(listed.out, "icmt") ?? "");
    const account = attribute(listed.out, "acct");
    if (!meta || !account) return null;
    const pw = await security(["find-generic-password", "-s", LOGINS_SERVICE, "-a", account, "-w"]);
    if (!pw.ok) return null;
    return { meta, password: pw.out.replace(/\n$/, ""), account };
  };
  return {
    async find(host) { const got = await find(host); return got ? { meta: got.meta, password: got.password } : null; },
    async save(meta, password) {
      const h = loginHost(meta.host);
      const account = `${h} ${meta.user}`;
      // One per site: another account kept for it goes (the newest sign-in is the one that works).
      const before = await find(h);
      if (before && before.account !== account) await security(["delete-generic-password", "-s", LOGINS_SERVICE, "-a", before.account]);
      // Through stdin (security -i), so the password never shows in the process list (keychain-stdin.ts).
      const r = await securityViaStdin(["add-generic-password", "-U", "-s", LOGINS_SERVICE, "-a", account, "-l", h, "-D", "Login salvo pelos Bots",
        "-j", encodeMeta({ ...meta, host: h }), ...trusted(), "-w", password]);
      if (r.ok) writeIndex([...readIndex(), h]);
      return r.ok;
    },
    async remove(host) {
      const got = await find(host);
      const ok = got ? (await security(["delete-generic-password", "-s", LOGINS_SERVICE, "-a", got.account])).ok : false;
      if (ok || !got) writeIndex(readIndex().filter((x) => x !== loginHost(host)));
      return ok;
    },
    async list() {
      const out: LoginMeta[] = [];
      for (const h of readIndex()) {
        const listed = await security(["find-generic-password", "-s", LOGINS_SERVICE, "-l", h]);
        const meta = listed.ok ? decodeMeta(attribute(listed.out, "icmt") ?? "") : null;
        if (meta) out.push(meta);
      }
      return out.sort((a, b) => (b.used_at ?? b.saved_at).localeCompare(a.used_at ?? a.saved_at));
    },
  };
}

/** The Keychain on a Mac; nothing elsewhere or in tests (BOTD_NO_KEYCHAIN), so nothing is ever saved there. */
export function defaultVault(): LoginVault | null {
  return OS === "mac" && !process.env.BOTD_NO_KEYCHAIN ? keychainVault() : null;
}
