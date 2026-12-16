// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Updates without a store (port of BotMac/Sources/Updater.swift): the app reads a small feed on the
// project's GitHub Pages, downloads the new installer in the background, checks it was signed with
// the project's Ed25519 key (the same key as the Mac's BotsUpdatePublicKey; scripts/update-sign.mjs
// and scripts/update-sign-windows.mjs sign each release), and says so once it's ready. "Atualizar"
// runs the NSIS installer silently (it closes Bots, swaps it in place and opens it again with
// --force-run); the new version then installs its newer agent by itself (refreshAgentIfNeeded).
//
// Feed: https://updates.example.invalid/bots/updates/windows.json
//   {
//     "version": "0.6.0",                 // compared numerically with app.getVersion()
//     "build": 14,                        // optional, informative (the Mac's build number)
//     "notes": "O que mudou.",            // optional
//     "assets": {                         // one NSIS installer per architecture
//       "x64":   { "url": "https://…/Bots-Setup-0.6.0-x64.exe",   "signature": "<base64 Ed25519>", "size": 123456 },
//       "arm64": { "url": "https://…/Bots-Setup-0.6.0-arm64.exe", "signature": "<base64 Ed25519>", "size": 123456 }
//     },
//     "url": "https://…/Bots-Setup-0.6.0-x64.exe",   // optional fallback for any other architecture
//     "signature": "<base64 Ed25519>"                // (and what a client without `assets` reads)
//   }
// The signature covers the entire installer file's bytes (crypto.sign(null, bytes, privateKey)).
// New fields can be added freely; clients ignore what they don't know.
//
// State (renderer: src/renderer/lib/updater.ts): {phase, version?, progress?, error?}, pushed as
// the "updater:state" event and read with updater:state.

import { app } from "electron";
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { spawn } from "node:child_process";
import { writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { handle, emit } from "../ipc.ts";
import { IS_WINDOWS } from "../paths.ts";

export type UpdaterState = {
  phase: "idle" | "checking" | "upToDate" | "downloading" | "ready" | "failed";
  version?: string; progress?: number; error?: string;
};

type Asset = { url: string; signature: string; size?: number };
type Feed = { version: string; build?: number; notes?: string; url?: string; signature?: string; assets?: Partial<Record<string, Asset>> };

const FEED_URL = process.env.BOTS_UPDATE_FEED || "https://updates.example.invalid/bots/updates/windows.json";
/** Ed25519 raw public key, base64 (BotMac/project.yml BotsUpdatePublicKey). */
const PUBLIC_KEY = "DbSHDGaQESI9v84WxG1HObQU86uTfACidvJuMmaVngQ=";
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const FIRST_CHECK_MS = 20_000;
// Hourly, like the Mac (f2667a8): a new version shows up the same day.
const EVERY_MS = 3600_000;

let state: UpdaterState = { phase: "idle" };
let staged: string | null = null;
let timer: NodeJS.Timeout | null = null;

function setState(next: UpdaterState) {
  state = next;
  emit("updater:state", state);
}

function publicKey(): KeyObject | null {
  try {
    const raw = Buffer.from(PUBLIC_KEY, "base64");
    if (raw.length !== 32) return null;
    return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });
  } catch { return null; }
}

/** Updates run only from an installed Windows build (or with BOTS_UPDATE_FEED, for testing). */
const enabled = () => (app.isPackaged && IS_WINDOWS) || !!process.env.BOTS_UPDATE_FEED;
const currentVersion = () => process.env.BOTS_PRETEND_VERSION || app.getVersion();

/** Numeric compare of dotted versions ("0.10.0" > "0.9.3"); like String.compare(options: .numeric). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.\-+]/).map((x) => parseInt(x, 10) || 0), pb = b.split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** The installer for this computer's architecture; the top-level url is the fallback. */
export function assetFor(feed: Feed, arch: string = process.arch): Asset | null {
  const a = feed.assets?.[arch];
  if (a?.url && a.signature) return a;
  if (feed.url && feed.signature) return { url: feed.url, signature: feed.signature };
  // An arm64 PC runs the x64 build emulated.
  const x64 = feed.assets?.x64;
  if (arch === "arm64" && x64?.url && x64.signature) return x64;
  return null;
}

class Failure extends Error {}

export async function check(quiet = false): Promise<UpdaterState> {
  if (state.phase === "ready" || state.phase === "downloading" || state.phase === "checking") return state;
  const key = publicKey();
  if (!enabled() || !key) {
    if (!quiet) setState({ phase: "failed", error: "Este app não tem atualizações configuradas." });
    return state;
  }
  setState({ phase: "checking" });
  try {
    const res = await fetch(FEED_URL, { cache: "no-store", headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`feed ${res.status}`);
    const feed = (await res.json()) as Feed;
    if (!feed?.version || compareVersions(feed.version, currentVersion()) <= 0) { setState({ phase: "upToDate" }); return state; }
    const asset = assetFor(feed);
    if (!asset) { setState({ phase: "upToDate" }); return state; }
    setState({ phase: "downloading", progress: 0, version: feed.version });
    const bytes = await download(asset, feed.version);
    const sig = Buffer.from(asset.signature, "base64");
    let valid = false;
    try { valid = sig.length === 64 && verify(null, bytes, key, sig); } catch { valid = false; }
    if (!valid) throw new Failure("A versão baixada não tem a assinatura do Bots; foi descartada.");
    const file = join(app.getPath("temp"), `Bots-Setup-${feed.version.replace(/[^0-9A-Za-z.\-]/g, "")}-${process.arch}.exe`);
    await writeFile(file, bytes);
    if (staged && staged !== file) void rm(staged, { force: true }).catch(() => {});
    staged = file;
    setState({ phase: "ready", version: feed.version });
  } catch (e) {
    if (e instanceof Failure) setState({ phase: "failed", error: e.message });
    else setState(quiet ? { phase: "idle" } : { phase: "failed", error: "Não deu para procurar atualizações agora." });
  }
  return state;
}

/** Downloads the installer into memory, reporting how far it got (it's ~100 MB). */
async function download(asset: Asset, version: string): Promise<Buffer> {
  const res = await fetch(asset.url, { redirect: "follow" });
  if (res.status !== 200 || !res.body) throw new Error(`download ${res.status}`);
  const total = Number(res.headers.get("content-length")) || asset.size || 0;
  const chunks: Uint8Array[] = [];
  let got = 0, shown = -1;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    if (total > 0) {
      const pct = Math.min(1, got / total);
      if (Math.floor(pct * 100) !== shown) { shown = Math.floor(pct * 100); setState({ phase: "downloading", progress: pct, version }); }
    }
  }
  return Buffer.concat(chunks);
}

/** Runs the silent installer (it waits for Bots to close, installs, and reopens it) and quits. */
function install(): boolean {
  if (state.phase !== "ready" || !staged) return false;
  try {
    const child = spawn(staged, ["/S", "--force-run"], { detached: true, stdio: "ignore", windowsHide: false });
    child.on("error", () => setState({ phase: "failed", error: "Não deu para instalar a atualização." }));
    child.unref();
    setTimeout(() => app.quit(), 300);
    return true;
  } catch {
    setState({ phase: "failed", error: "Não deu para instalar a atualização." });
    return false;
  }
}

/**
 * A quiet check a little after launch, then every hour; and back to the app, a quiet check too (at most every
 * 10 minutes), so a new version shows up soon after it's out, not up to an hour later (Updater.swift, testers 21/10).
 */
let lastQuiet = 0;
function start() {
  if (!enabled() || timer) return;
  app.on("browser-window-focus", () => {
    if (Date.now() - lastQuiet < 600_000) return;
    lastQuiet = Date.now();
    void check(true);
  });
  timer = setTimeout(function tick() {
    lastQuiet = Date.now();
    void check(true);
    timer = setTimeout(tick, EVERY_MS);
  }, FIRST_CHECK_MS);
}

handle("updater", {
  state: () => state,
  check: (opts?: { quiet?: boolean }) => check(!!opts?.quiet),
  install,
});

void app.whenReady().then(start);
