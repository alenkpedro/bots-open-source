// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Signing in with 1Password (Alex, 22/10): on a sign-in card, "Usar o 1Password" has botd ask the
// 1Password CLI (op) on this Mac for that site's login. The 1Password app asks for Touch ID; the account
// and password go from 1Password straight into the page on the Bot's screen (site-login.ts fillLogin),
// never through the app, the iPhone, the database or the Bot. Off until you turn it on in Ajustes, and only
// for the Bots you pick (onepassword.json on this Mac, set over the private channel).
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { dataDir } from "./platform.ts";

export type OnePasswordSettings = { enabled: boolean; /** Who may use it; empty: every Bot. */ bots: string[] };
const DEFAULTS: OnePasswordSettings = { enabled: false, bots: [] };

export const onePasswordPath = (dir = dataDir()) => join(dir, "onepassword.json");
export function readOnePassword(path = onePasswordPath()): OnePasswordSettings {
  try { return { ...DEFAULTS, ...JSON.parse(readFileSync(path, "utf8")) }; } catch { return { ...DEFAULTS }; }
}
export function setOnePassword(change: Partial<OnePasswordSettings>, path = onePasswordPath()): OnePasswordSettings {
  const p = readOnePassword(path);
  const next = { enabled: typeof change.enabled === "boolean" ? change.enabled : p.enabled, bots: Array.isArray(change.bots) ? change.bots.filter((b) => typeof b === "string").slice(0, 100) : p.bots };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(next), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
  return next;
}

/** Where op is: botd runs from launchd with a short PATH, so the usual places are looked at too. */
export function opBin(): string | null {
  if (process.env.BOTD_OP_BIN !== undefined) return process.env.BOTD_OP_BIN || null;
  return ["/opt/homebrew/bin/op", "/usr/local/bin/op", "/usr/bin/op"].find((p) => existsSync(p)) ?? null;
}

function op(args: string[], timeoutMs = 60_000): Promise<string> {
  const bin = opBin();
  if (!bin) return Promise.reject(new Error("not installed"));
  // A minute: the Touch ID prompt waits for you.
  return new Promise((resolve, reject) => execFile(bin, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (e, out, err) =>
    e ? reject(new Error(String(err || e.message).trim().split("\n")[0].slice(0, 200))) : resolve(out)));
}

/** For Ajustes: whether op is here and linked to the 1Password app (account list asks for nothing). */
export async function onePasswordStatus(): Promise<"missing" | "not_linked" | "ready"> {
  if (!opBin()) return "missing";
  try { return JSON.parse(await op(["account", "list", "--format", "json"], 10_000)).length ? "ready" : "not_linked"; } catch { return "not_linked"; }
}

/** Whether this Bot's sign-in cards offer it (on, the Bot allowed, op installed). */
export function onePasswordFor(botId: string, path = onePasswordPath()): boolean {
  const p = readOnePassword(path);
  return p.enabled && (!p.bots.length || p.bots.includes(botId)) && !!opBin();
}

const hostOf = (href: string) => { try { return new URL(/^[a-z]+:\/\//i.test(href) ? href : `https://${href}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

/** The login 1Password keeps for a site: its account and password, or why not. The 1Password app asks for Touch ID. */
export async function onePasswordLogin(host: string): Promise<{ id: string; password: string } | string> {
  const want = host.replace(/^www\./, "").toLowerCase();
  let items: Array<{ id: string; title?: string; urls?: Array<{ href?: string; primary?: boolean }> }>;
  try { items = JSON.parse(await op(["item", "list", "--categories", "Login", "--format", "json"])); }
  catch (e) { return /not installed/.test((e as Error).message) ? "o 1Password CLI não está instalado neste Mac" : `o 1Password não respondeu (${(e as Error).message})`; }
  const hosts = (it: (typeof items)[number]) => (it.urls ?? []).map((u) => hostOf(u.href ?? "")).filter(Boolean);
  // The site itself first, then its subdomains or parent (accounts.google.com for google.com).
  const exact = items.filter((it) => hosts(it).includes(want));
  const near = items.filter((it) => hosts(it).some((h) => h.endsWith(`.${want}`) || want.endsWith(`.${h}`)));
  const item = exact[0] ?? near[0];
  if (!item) return `o 1Password não tem um login para ${want}`;
  let full: { fields?: Array<{ purpose?: string; type?: string; label?: string; value?: string }> };
  try { full = JSON.parse(await op(["item", "get", item.id, "--format", "json", "--reveal"])); }
  catch (e) { return `o 1Password não liberou o login (${(e as Error).message})`; }
  const fields = full.fields ?? [];
  const id = fields.find((f) => f.purpose === "USERNAME")?.value ?? fields.find((f) => /user|e-?mail|login/i.test(f.label ?? ""))?.value ?? "";
  const password = fields.find((f) => f.purpose === "PASSWORD")?.value ?? "";
  if (!password) return `o login de ${want} no 1Password não tem senha`;
  return { id, password };
}
