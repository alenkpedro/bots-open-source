// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Your logins from the browser on this PC, carried into the browser of the Bots' computer so you
// don't sign in to everything again there (BrowserLogins.swift + BrowserLoginsSheet.swift). Only
// the sites you choose leave this PC.
//
// Windows differs from the Mac in how the cookies are protected:
//  - Chromium family (Chrome, Edge, Brave, Opera, Vivaldi…): cookies.sqlite-style DB with values
//    encrypted AES-256-GCM. The key is in "Local State" (os_crypt.encrypted_key), itself protected
//    with DPAPI for the current user — we unprotect it with a short PowerShell call, then decrypt
//    with node's crypto. Recent Chrome adds "app-bound" encryption (v20 cookies): a user-DPAPI key
//    can't read those, so we detect them and say to use "À mão" (sign in on the computer, or paste
//    a session cookie).
//  - Firefox family: cookies.sqlite in plain SQLite, nothing to unlock.
//
// Reading SQLite uses node:sqlite (Node 24 in Electron 44). The carry into the Bots' computer uses
// the DevTools protocol (Storage.setCookies) over 127.0.0.1:47222, the way the Mac does over CDP.

import { spawn } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handle } from "../ipc.ts";
import { IS_WINDOWS } from "../paths.ts";
import { inside, state, wake, SCREEN_URL } from "./computer.ts";

const CDP = "http://127.0.0.1:47222";
const LOCALAPPDATA = () => process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
const APPDATA = () => process.env.APPDATA || join(homedir(), "AppData", "Roaming");

type Kind = "chromium" | "firefox";
type Browser = { id: string; name: string; kind: Kind; root: string };

/** Where each browser keeps its user data, on Windows (the Mac's list, where it exists here). */
function allBrowsers(): Browser[] {
  const local = LOCALAPPDATA(), roaming = APPDATA();
  const chromium = (id: string, name: string, rel: string): Browser => ({ id, name, kind: "chromium", root: join(local, ...rel.split("/")) });
  const firefox = (id: string, name: string, rel: string): Browser => ({ id, name, kind: "firefox", root: join(roaming, ...rel.split("/")) });
  return [
    chromium("chrome", "Chrome", "Google/Chrome/User Data"),
    firefox("firefox", "Firefox", "Mozilla/Firefox"),
    chromium("edge", "Edge", "Microsoft/Edge/User Data"),
    chromium("brave", "Brave", "BraveSoftware/Brave-Browser/User Data"),
    chromium("opera", "Opera", "Opera Software/Opera Stable"),
    chromium("operagx", "Opera GX", "Opera Software/Opera GX Stable"),
    chromium("vivaldi", "Vivaldi", "Vivaldi/User Data"),
    chromium("comet", "Comet", "Perplexity/Comet/User Data"),
    chromium("yandex", "Yandex", "Yandex/YandexBrowser/User Data"),
    chromium("chromium", "Chromium", "Chromium/User Data"),
    chromium("thorium", "Thorium", "Thorium/User Data"),
    chromium("sidekick", "Sidekick", "Sidekick/User Data"),
    chromium("wavebox", "Wavebox", "WaveboxApp/User Data"),
    chromium("coccoc", "Cốc Cốc", "CocCoc/Browser/User Data"),
    chromium("chrome-beta", "Chrome Beta", "Google/Chrome Beta/User Data"),
    chromium("chrome-dev", "Chrome Dev", "Google/Chrome Dev/User Data"),
    chromium("chrome-canary", "Chrome Canary", "Google/Chrome SxS/User Data"),
    chromium("brave-beta", "Brave Beta", "BraveSoftware/Brave-Browser-Beta/User Data"),
    chromium("brave-nightly", "Brave Nightly", "BraveSoftware/Brave-Browser-Nightly/User Data"),
    chromium("edge-beta", "Edge Beta", "Microsoft/Edge Beta/User Data"),
    chromium("edge-dev", "Edge Dev", "Microsoft/Edge Dev/User Data"),
    firefox("zen", "Zen", "zen"),
    firefox("librewolf", "LibreWolf", "librewolf"),
    firefox("waterfox", "Waterfox", "Waterfox"),
    firefox("floorp", "Floorp", "Floorp"),
    firefox("mullvad", "Mullvad Browser", "Mullvad/MullvadBrowser"),
  ];
}
function browser(id: string): Browser | undefined { return allBrowsers().find((b) => b.id === id); }

function installed(b: Browser): boolean {
  return existsSync(join(b.root, b.kind === "chromium" ? "Local State" : "profiles.ini"));
}

/** Where a Chromium profile keeps its cookies: "<profile>/Network/Cookies" (newer) or "<profile>/Cookies". */
function cookieFile(b: Browser, profile: string): string | null {
  const dir = profile ? join(b.root, profile) : b.root;
  return [join(dir, "Network", "Cookies"), join(dir, "Cookies")].find((p) => existsSync(p)) ?? null;
}

type Profile = { id: string; name: string };
function profiles(b: Browser): Profile[] {
  if (b.kind === "firefox") {
    let ini: string;
    try { ini = readFileSync(join(b.root, "profiles.ini"), "utf8"); } catch { return []; }
    const out: Profile[] = [];
    let name: string | undefined, path: string | undefined;
    const flush = () => { if (path && existsSync(join(b.root, path, "cookies.sqlite"))) out.push({ id: path, name: name ?? path }); };
    for (const line of ini.split(/\r?\n/).map((l) => l.trim())) {
      if (line.startsWith("[")) { flush(); name = undefined; path = undefined; }
      else if (line.startsWith("Name=")) name = line.slice(5);
      else if (line.startsWith("Path=")) path = line.slice(5);
    }
    flush();
    return out;
  }
  let info: Record<string, { name?: string }> | undefined;
  try {
    const ls = JSON.parse(readFileSync(join(b.root, "Local State"), "utf8")) as { profile?: { info_cache?: Record<string, { name?: string }> } };
    info = ls.profile?.info_cache;
  } catch { /* Opera keeps its one profile in the folder itself */ }
  if (!info) return cookieFile(b, "") ? [{ id: "", name: "Padrão" }] : [];
  const found = Object.entries(info).filter(([dir]) => cookieFile(b, dir)).map(([dir, v]) => ({ id: dir, name: v.name ?? dir }))
    .sort((a, bb) => (a.id === "Default" ? -1 : bb.id === "Default" ? 1 : a.name.localeCompare(bb.name)));
  return found.length ? found : cookieFile(b, "") ? [{ id: "", name: "Padrão" }] : [];
}

/** The site a cookie belongs to: ".google.com" → "google.com"; "x.com.br" kept whole (BrowserLogins.site). */
function site(host: string): string {
  const parts = host.replace(/^\.+|\.+$/g, "").toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const second = parts[parts.length - 2], tld = parts[parts.length - 1];
  const keep = tld.length === 2 && ["com", "co", "net", "org", "gov", "edu", "ac"].includes(second) ? 3 : 2;
  return parts.slice(parts.length - keep).join(".");
}

type Cookie = { host: string; name: string; path: string; value: string; secure: boolean; httpOnly: boolean; sameSite: number; expires: number | null };

/** A read-only copy of a locked SQLite DB (Cookies, with its -wal/-shm). Caller removes the dir. */
function copyDb(src: string, base: string): { db: DatabaseSync; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "bots-logins-"));
  try {
    for (const suffix of ["", "-wal", "-shm"]) if (existsSync(src + suffix)) copyFileSync(src + suffix, join(dir, base + suffix));
    const db = new DatabaseSync(join(dir, base), { readOnly: true });
    return { db, dir };
  } catch (e) {
    // Nothing of the copy (the logins of every site) stays behind in %TEMP%.
    rmSync(dir, { recursive: true, force: true });
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EBUSY" || code === "EPERM") throw new Error("O navegador está usando os logins agora. Feche o navegador e tente de novo.");
    throw e;
  }
}
const chromeTime = (t: number): number | null => (t > 0 ? t / 1_000_000 - 11_644_473_600 : null);

/** The sites with logins in a profile, most recently used first (no key needed for the list). */
function sitesOf(b: Browser, p: Profile): Array<{ id: string; cookies: number; lastUsed: number | null }> {
  const src = b.kind === "firefox" ? join(b.root, p.id, "cookies.sqlite") : cookieFile(b, p.id);
  if (!src) throw new Error("Esse navegador não tem perfis com logins.");
  const { db, dir } = copyDb(src, b.kind === "firefox" ? "cookies.sqlite" : "Cookies");
  const count = new Map<string, number>(), last = new Map<string, number>();
  const now = Date.now() / 1000;
  try {
    if (b.kind === "firefox") {
      for (const r of db.prepare("select host, expiry, lastAccessed from moz_cookies").all() as Array<{ host: string; expiry: number; lastAccessed: number }>) {
        let exp = Number(r.expiry); if (exp > 1e11) exp /= 1000;
        if (exp > 0 && exp < now) continue;
        const s = site(r.host); count.set(s, (count.get(s) ?? 0) + 1);
        const used = Number(r.lastAccessed) / 1_000_000;
        if (used > (last.get(s) ?? 0)) last.set(s, used);
      }
    } else {
      for (const r of db.prepare("select host_key, last_access_utc from cookies").all() as Array<{ host_key: string; last_access_utc: number }>) {
        const s = site(r.host_key); count.set(s, (count.get(s) ?? 0) + 1);
        const used = chromeTime(Number(r.last_access_utc)) ?? 0;
        if (used > (last.get(s) ?? 0)) last.set(s, used);
      }
    }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  return [...count].map(([id, cookies]) => ({ id, cookies, lastUsed: last.get(id) ? Math.round(last.get(id)! * 1000) : null }))
    .sort((a, bb) => (bb.lastUsed ?? 0) - (a.lastUsed ?? 0));
}

// ── Chromium cookie decryption (Windows) ─────────────────────────────────────

/** The AES key from Local State: base64 "DPAPI"+blob, unprotected for the current user. */
async function chromiumKey(b: Browser): Promise<Buffer> {
  let encryptedKey: string;
  try {
    const ls = JSON.parse(readFileSync(join(b.root, "Local State"), "utf8")) as { os_crypt?: { encrypted_key?: string } };
    encryptedKey = ls.os_crypt?.encrypted_key ?? "";
  } catch { throw new Error("Não deu para ler a chave dos cookies do navegador. Feche-o e tente de novo."); }
  if (!encryptedKey) throw new Error("Esse navegador não guarda a chave dos cookies onde o Bots sabe ler.");
  const blob = Buffer.from(encryptedKey, "base64");
  const prefix = blob.subarray(0, 5).toString("latin1");
  if (prefix !== "DPAPI") throw new Error("APP_BOUND"); // app-bound ("APPB"): a user key can't read it
  const key = await dpapiUnprotect(blob.subarray(5));
  if (!key) throw new Error("O Windows não liberou a chave dos cookies do navegador. Tente de novo.");
  return key;
}

/** DPAPI CryptUnprotectData for the current user, via a short PowerShell call (15 s at most). */
function dpapiUnprotect(data: Buffer): Promise<Buffer | null> {
  return new Promise((done) => {
    const ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "-"], {
      windowsHide: true, env: { ...process.env, BL_KEY: data.toString("base64") },
    });
    const timer = setTimeout(() => { console.error("browserLogins: DPAPI timed out"); ps.kill(); }, 15_000);
    let err = "";
    ps.stderr.on("data", (b: Buffer) => { err += b.toString("utf8"); });
    ps.stdin.end("Add-Type -AssemblyName System.Security\n" +
      "$e=[Convert]::FromBase64String($env:BL_KEY)\n" +
      "$d=[System.Security.Cryptography.ProtectedData]::Unprotect($e,$null,'CurrentUser')\n" +
      "[Convert]::ToBase64String($d)\n");
    let out = "";
    ps.stdout.on("data", (b: Buffer) => { out += b.toString("utf8"); });
    ps.on("error", (e) => { clearTimeout(timer); console.error("browserLogins: DPAPI", e); done(null); });
    ps.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && err.trim()) console.error("browserLogins: DPAPI", err.trim().slice(0, 500));
      const t = out.trim(); done(code === 0 && t ? Buffer.from(t, "base64") : null);
    });
  });
}

/**
 * One cookie value: "v10"/"v11" AES-256-GCM (nonce 12, tag 16). "v20" is app-bound: unreadable here.
 * From DB version 24 (Chromium 130+) the plain value starts with the SHA-256 of the host: dropped.
 */
function decrypt(blob: Buffer, key: Buffer, hostHash: boolean): string | null {
  const tag = blob.subarray(0, 3).toString("latin1");
  if (tag === "v20") return null; // app-bound
  if (tag !== "v10" && tag !== "v11") return null;
  const nonce = blob.subarray(3, 15), body = blob.subarray(15, blob.length - 16), authTag = blob.subarray(blob.length - 16);
  try {
    const d = createDecipheriv("aes-256-gcm", key, nonce);
    d.setAuthTag(authTag);
    const plain = Buffer.concat([d.update(body), d.final()]);
    return (hostHash ? plain.subarray(32) : plain).toString("utf8");
  } catch { return null; }
}

/** The chosen sites' cookies, readable. */
async function cookies(b: Browser, p: Profile, chosen: Set<string>): Promise<{ cookies: Cookie[]; appBound: number }> {
  if (b.kind === "firefox") return { cookies: firefoxCookies(b, p).filter((c) => chosen.has(site(c.host))), appBound: 0 };
  const key = await chromiumKey(b);
  const src = cookieFile(b, p.id);
  if (!src) throw new Error("Não achei esse perfil do navegador.");
  const { db, dir } = copyDb(src, "Cookies");
  const out: Cookie[] = [];
  let appBound = 0;
  const now = Date.now() / 1000;
  try {
    let version = 0;
    try { version = Number((db.prepare("select value from meta where key = 'version'").get() as { value?: unknown } | undefined)?.value) || 0; } catch { /* old DB */ }
    const rows = db.prepare("select host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite, has_expires from cookies")
      .all() as Array<Record<string, unknown>>;
    for (const r of rows) {
      const host = String(r.host_key);
      if (!chosen.has(site(host))) continue;
      let value = String(r.value ?? "");
      if (!value && r.encrypted_value instanceof Uint8Array && r.encrypted_value.length) {
        const dec = decrypt(Buffer.from(r.encrypted_value), key, version >= 24);
        if (dec == null) { if (Buffer.from(r.encrypted_value).subarray(0, 3).toString("latin1") === "v20") appBound++; continue; }
        value = dec;
      }
      const expires = Number(r.has_expires) === 1 ? chromeTime(Number(r.expires_utc)) : null;
      if (expires != null && expires < now) continue;
      out.push({ host, name: String(r.name), path: String(r.path || "/"), value, secure: Number(r.is_secure) === 1,
        httpOnly: Number(r.is_httponly) === 1, sameSite: Number(r.samesite), expires });
    }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  return { cookies: out, appBound };
}

function firefoxCookies(b: Browser, p: Profile): Cookie[] {
  const { db, dir } = copyDb(join(b.root, p.id, "cookies.sqlite"), "cookies.sqlite");
  const out: Cookie[] = [];
  const now = Date.now() / 1000;
  try {
    for (const r of db.prepare("select host, name, value, path, expiry, isSecure, isHttpOnly, sameSite from moz_cookies").all() as Array<Record<string, unknown>>) {
      let exp = Number(r.expiry); if (exp > 1e11) exp /= 1000;
      if (exp > 0 && exp < now) continue;
      out.push({ host: String(r.host), name: String(r.name), path: String(r.path || "/"), value: String(r.value), secure: Number(r.isSecure) === 1,
        httpOnly: Number(r.isHttpOnly) === 1, sameSite: Number(r.sameSite), expires: exp > 0 ? exp : null });
    }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  return out;
}

// ── carrying the cookies into the Bots' computer browser (CDP) ───────────────

/** As the DevTools protocol takes it (Storage.setCookies). */
function cdp(c: Cookie): Record<string, unknown> {
  const path = c.path || "/";
  const d: Record<string, unknown> = { name: c.name, value: c.value, path, secure: c.secure, httpOnly: c.httpOnly };
  // ".site.com" is for the site and its subdomains; "app.site.com" only for that address.
  if (c.host.startsWith(".")) d.domain = c.host; else d.url = `${c.secure ? "https" : "http"}://${c.host}${path}`;
  if (c.sameSite === 0) d.sameSite = "None"; else if (c.sameSite === 1) d.sameSite = "Lax"; else if (c.sameSite === 2) d.sameSite = "Strict";
  if (c.expires != null) d.expires = c.expires;
  return d;
}

/**
 * Screen 1's browser running and reachable from this PC; its DevTools websocket URL. Started the way
 * botd starts it (a transient systemd service inside the computer: a background job would die with
 * the shell session). A new computer has no browser open.
 */
async function browserSocket(): Promise<string> {
  if ((await state()).phase === "missing") throw new Error("O computador dos Bots não está instalado neste PC. Em Ajustes › Preparar este PC, crie o computador dos Bots.");
  if (!(await wake())) throw new Error("O computador dos Bots não ligou. Ligue em Ajustes › Computador dos Bots e tente de novo.");
  const started = (await inside(
    `test -x "$HOME/.local/bin/bots-browser" || { echo missing; exit 0; }; ` +
    `pgrep -f '[c]hromium.*user-data-dir=[^ ]*\\.bot-chrome( |$)' >/dev/null || sudo systemd-run --quiet --unit=bots-browser-1-$(date +%s) ` +
    `--uid=$(id -u) --gid=$(id -g) --setenv=DISPLAY=:1 --setenv=HOME=$HOME --setenv=BOTS_SCREEN=1 $HOME/.local/bin/bots-browser about:blank; ` +
    `for i in $(seq 1 90); do curl -sf -m 2 http://127.0.0.1:47222/json/version >/dev/null && { echo up; exit 0; }; sleep 0.5; done; echo down`,
    80_000)).out.trim();
  if (started.includes("missing")) throw new Error("O navegador do computador dos Bots não está instalado. Em Ajustes › Preparar este PC, prepare o computador dos Bots de novo.");
  if (!started.includes("up")) throw new Error("O navegador do computador dos Bots não abriu (o computador pode estar lento). Espere um minuto e tente de novo.");
  for (let i = 0; i < 30; i++) {
    try {
      const info = await (await fetch(`${CDP}/json/version`, { signal: AbortSignal.timeout(2000) })).json() as { webSocketDebuggerUrl?: string };
      if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
    } catch { /* keep trying */ }
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error("O navegador abriu no computador dos Bots, mas este PC não conseguiu falar com ele. Reinicie o computador dos Bots em Ajustes e tente de novo.");
}

/** Into the browser of the Bots' computer (screen 1), then written to disk by closing it. */
async function carryCookies(list: Cookie[]): Promise<void> {
  if (!list.length) return; // nothing to carry: never close a browser a Bot may be using
  const url = await browserSocket();
  const ws = new WebSocket(url);
  const CALL_MS = 15_000;
  // Calls waiting for an answer: a closed socket or 15 s without one fails them, never hangs.
  const pending = new Map<number, { ok: () => void; bad: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const settle = (id: number, err?: Error) => {
    const p = pending.get(id); if (!p) return;
    pending.delete(id); clearTimeout(p.timer);
    if (err) p.bad(err); else p.ok();
  };
  ws.onmessage = (ev: MessageEvent) => {
    let msg: { id?: number; error?: { message?: string } };
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (typeof msg.id === "number") settle(msg.id, msg.error ? new Error(`O navegador recusou: ${msg.error.message ?? "erro"}`) : undefined);
  };
  ws.onclose = () => { for (const id of [...pending.keys()]) settle(id, new Error("O navegador do computador dos Bots fechou a conexão.")); };
  await new Promise<void>((ok, bad) => {
    const timer = setTimeout(() => { bad(new Error("O navegador do computador dos Bots não respondeu. Tente de novo.")); ws.close(); }, CALL_MS);
    ws.onopen = () => { clearTimeout(timer); ok(); };
    ws.onerror = () => { clearTimeout(timer); bad(new Error("O navegador do computador dos Bots não aceitou a conexão.")); };
  });
  let nextId = 1;
  const call = (method: string, params: Record<string, unknown>) => new Promise<void>((ok, bad) => {
    const id = nextId++;
    const timer = setTimeout(() => settle(id, new Error("O navegador do computador dos Bots não respondeu. Tente de novo.")), CALL_MS);
    pending.set(id, { ok, bad, timer });
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { settle(id, e instanceof Error ? e : new Error(String(e))); }
  });
  try {
    for (let i = 0; i < list.length; i += 200) {
      await call("Storage.setCookies", { cookies: list.slice(i, i + 200).map(cdp) });
    }
    // Closing the browser writes the cookies to disk; it starts again when it's next needed.
    try { await call("Browser.close", {}); } catch { /* best effort */ }
  } finally { ws.close(); }
}

// ── handlers ─────────────────────────────────────────────────────────────────

const APP_BOUND_MESSAGE = "Este navegador protege os cookies de um jeito novo (encriptação ligada ao app) que o Bots não consegue ler. Use “À mão”: abra o site no computador dos Bots e entre você, ou cole um token.";

/** The profile chosen in the picker; never another one in its place (it would carry the wrong account). */
function profileOf(b: Browser, profileId: string): Profile {
  const p = profiles(b).find((x) => x.id === profileId);
  if (!p) throw new Error("Não achei esse perfil do navegador. Escolha o perfil de novo.");
  return p;
}

handle("browserLogins", {
  /** The installed browsers, each with its profiles (for the picker). */
  list: () => {
    if (!IS_WINDOWS) return [];
    return allBrowsers().filter(installed).map((b) => ({ id: b.id, name: b.name, kind: b.kind, profiles: profiles(b) }));
  },
  sites: (id: string, profileId: string) => {
    const b = browser(id); if (!b) throw new Error("Não achei esse navegador.");
    return sitesOf(b, profileOf(b, profileId));
  },
  carry: async (id: string, profileId: string, chosen: string[]) => {
    const b = browser(id); if (!b) throw new Error("Não achei esse navegador.");
    const p = profileOf(b, profileId);
    let got: { cookies: Cookie[]; appBound: number };
    try { got = await cookies(b, p, new Set(chosen)); }
    catch (e) {
      if (e instanceof Error && e.message === "APP_BOUND") throw new Error(APP_BOUND_MESSAGE);
      throw e;
    }
    // Chrome 127+ keeps the "DPAPI" key but writes v20 cookies: none readable is not a success.
    if (got.cookies.length === 0 && got.appBound > 0) throw new Error(APP_BOUND_MESSAGE);
    await carryCookies(got.cookies);
    return { count: chosen.length, cookies: got.cookies.length, appBound: got.appBound };
  },
  /** À mão: open a site in the Bots' computer browser (screen 1), where you sign in yourself. */
  open: async (address: string) => {
    let text = address.trim();
    if (!text.includes("://")) text = "https://" + text;
    let url: URL;
    try { url = new URL(text); } catch { throw new Error("Esse endereço não parece um site."); }
    if (!url.host || (url.protocol !== "https:" && url.protocol !== "http:")) throw new Error("Esse endereço não parece um site.");
    await browserSocket();
    const r = await fetch(`${CDP}/json/new?${encodeURIComponent(url.href)}`, { method: "PUT", signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!r) throw new Error("O navegador do computador dos Bots não abriu o site. Tente de novo.");
    return true;
  },
  /** "Guardar o login": the site you just signed in to is already in the computer's browser profile. */
  // Chromium writes the cookies to disk by itself within seconds; closing the browser to force it
  // would end the session of a Bot using it.
  keep: () => true,
  /** A session cookie (a token) you paste for a site, as if you had signed in there. */
  token: async (siteText: string, name: string, value: string) => {
    const host = siteText.trim().replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
    const n = name.trim(), v = value.trim();
    if (!host.includes(".") || !n || !v) throw new Error("Preencha o site, o nome do cookie e o valor.");
    const cookie: Cookie = { host: host.startsWith("www.") ? "." + host.slice(4) : "." + host, name: n, path: "/", value: v,
      secure: true, httpOnly: true, sameSite: -1, expires: Date.now() / 1000 + 365 * 86_400 };
    await carryCookies([cookie]);
    return true;
  },
  screenURL: () => SCREEN_URL,
});

