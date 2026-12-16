// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Demo mode, for development only: the app opens on a made-up account (BotMac's DemoData.swift, `-previewDemo YES`)
// so every screen can be looked at and screenshotted without signing in. Nothing real is touched.
//
//   BOTS_DEMO=1 npm run dev                          the demo, on the last screen it remembers (none: Pixel's chat)
//   BOTS_DEMO=1 BOTS_DEMO_ROUTE=channel:team npm run dev   opens straight on a screen (spec/port-1.2-data.md, "Demo mode")
//
// On only when BOTS_DEMO=1 reaches `electron-vite dev` (never in a packaged build: app.isPackaged and import.meta.env.DEV
// both have to say development). Then, before anything else starts:
// - the data folder, the Bots' workspace and Electron's profile (localStorage, the single-instance lock) go to a new
//   temporary folder, so the real app's data and a real app open beside it are left alone;
// - the main process has no network (fetch refuses) and the page reaches only the dev server (localhost);
// - botd isn't started, refreshed or signed in, nothing is installed, no console or browser opens, no notification
//   shows, the updater and the tray stay off (the channels below answer instead);
// - the page gets `demo:info` and swaps the database for its own made-up one (src/renderer/lib/demo.ts).

import { app, session } from "electron";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, overrideInvoke } from "../ipc.ts";

/** Development and BOTS_DEMO=1: the demo is on. */
export const DEMO = !app.isPackaged && !!import.meta.env?.DEV && process.env.BOTS_DEMO === "1";
const ROUTE = DEMO ? (process.env.BOTS_DEMO_ROUTE ?? "").trim() || null : null;

const NO = "Modo demonstração: isto não faz nada aqui.";

/** What the page's calls get in the demo instead of the real thing (anything that starts a program, opens a window
 *  outside the app, writes outside the temporary folder or would go to the network). Others run as usual, on the
 *  temporary folder. */
const ANSWERS: Record<string, (...args: unknown[]) => unknown> = {
  "botd:state": () => "running", "botd:failure": () => null, "botd:version": () => "demo", "botd:install": () => null, "botd:start": () => null,
  "botd:restart": () => null, "botd:needsSignIn": () => false, "botd:heal": () => "none",
  "setup:start": () => true, "setup:signInClaude": () => false, "setup:signInCodex": () => false, "setup:startVoice": () => false,
  "setup:claudeInstalled": () => true, "setup:codexPCSignedIn": () => true, "setup:voiceRunning": () => false,
  "accounts:add": () => ({ error: NO }), "accounts:signIn": () => NO, "accounts:signOut": () => NO, "accounts:remove": () => NO,
  "computer:wake": () => null, "computer:sleep": () => null, "computer:saveRestore": () => null, "computer:restore": () => null,
  "computer:startRecording": () => null, "computer:stopRecording": () => null, "computer:setStartsByItself": () => true,
  "updater:check": () => ({ phase: "upToDate" }), "updater:install": () => false,
  "bolso:backup": () => false, "bolso:turnOn": () => false, "bolso:startFresh": () => false, "bolso:restore": () => false, "bolso:forget": () => false,
  // The account is never asked of the central point here (the demo's made-up one is used); the sign-in screen shows both buttons.
  "central:providers": () => ({ ok: true, value: ["google", "github"] }), "central:current": () => ({ ok: true, value: null }),
  "bark:on": () => false, "bark:off": () => false, "bark:saveAndTest": () => NO,
  "appKeys:create": () => null, "appKeys:save": () => null, "appKeys:revoke": () => null,
  "whatsapp:linked": () => false, "web:get": () => null,
  "files:openExternal": () => false, "files:open": () => false, "files:reveal": () => false, "files:openWith": () => false,
  "files:setTakeover": () => false, "files:ensureSupabaseConfig": () => true,
  "app:notify": () => false, "app:setOpenAtLogin": () => false, "app:relaunch": () => false,
};
/** Whole areas that only reach outside (sign-ins through the browser, the browser's saved logins). */
const REFUSED_AREAS = new Set(["oauth", "browserLogins", "central"]);

if (DEMO) {
  // A new folder each launch: what the demo changes is gone the next time.
  const root = mkdtempSync(join(tmpdir(), "bots-demo-"));
  process.env.BOTD_DATA_DIR = join(root, "data");
  process.env.BOTD_WORKSPACE = join(root, "BotComputer");
  for (const d of [process.env.BOTD_DATA_DIR, join(process.env.BOTD_WORKSPACE, "workspace")]) mkdirSync(d, { recursive: true });
  app.setPath("userData", join(root, "profile"));
  // No network from the main process (botd's sign-in, the updater's feed, link previews…).
  globalThis.fetch = (async () => { throw new Error("Modo demonstração: sem rede."); }) as typeof fetch;
  overrideInvoke((channel) => {
    if (channel in ANSWERS) return { value: ANSWERS[channel]() };
    if (REFUSED_AREAS.has(channel.split(":")[0])) return { error: NO };
    return null;
  });
  void app.whenReady().then(() => {
    // The page reaches only the dev server and its own files; any other address is cancelled.
    session.defaultSession.webRequest.onBeforeRequest((d, done) => {
      let ok = false;
      try {
        const u = new URL(d.url);
        ok = ["file:", "data:", "blob:", "devtools:", "chrome-extension:", "chrome:"].includes(u.protocol)
          || ((u.protocol === "http:" || u.protocol === "ws:") && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
      } catch { /* not a URL: cancelled */ }
      done({ cancel: !ok });
    });
  });
  console.log(`Bots: modo demonstração (dados em ${root})${ROUTE ? `, abrindo ${ROUTE}` : ""}`);
}

handle("demo", {
  /** null outside the demo; in it, the screen to open first (BOTS_DEMO_ROUTE). */
  info: () => (DEMO ? { route: ROUTE } : null),
});
