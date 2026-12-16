// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Living pages, the parts that need a browser of their own (BotKitUI Pages.swift PageSnapshots and PageExport):
// - snapshot: a page card's picture, made once by a single hidden window, one page at a time. A live web view per
//   card, made again every time the chat opened, was most of switching to a chat with pages on the Mac (Alex, 22/10).
// - pdf: Exportar PDF, from the same html as the screen.
// Both load in their own session where nothing from outside loads (the Mac's content blocker), with no script: the
// charts are drawn before the page gets here.
import { BrowserWindow, session, type Session } from "electron";
import { handle } from "../ipc.ts";

let offline: Session | null = null;
function offlineSession(): Session {
  if (offline) return offline;
  offline = session.fromPartition("bots-pages");
  // Only the page itself: a style="background:url(https://…)" got past the cleaning once.
  offline.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(data|about|blob):/i.test(d.url) }));
  return offline;
}

const asURL = (html: string) => "data:text/html;charset=utf-8;base64," + Buffer.from(html, "utf8").toString("base64");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Loaded, or `ms` at most (a page that never says it finished doesn't hold the line). */
function load(w: BrowserWindow, html: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => { if (!done) { done = true; resolve(ok); } };
    w.webContents.once("did-finish-load", () => finish(true));
    w.webContents.once("did-fail-load", () => finish(false));
    setTimeout(() => finish(false), ms);
    w.loadURL(asURL(html)).catch(() => finish(false));
  });
}

// ── card pictures ──────────────────────────────────────────────────────────

let shooter: BrowserWindow | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;
/** The last job in line: each waits for the one before. */
let tail: Promise<unknown> = Promise.resolve();

function shooterWindow(width: number, height: number): BrowserWindow {
  if (!shooter || shooter.isDestroyed()) {
    shooter = new BrowserWindow({
      show: false, width, height, useContentSize: true, frame: false, transparent: true, skipTaskbar: true,
      webPreferences: { offscreen: true, javascript: false, sandbox: true, session: offlineSession(), backgroundThrottling: false },
    });
  }
  shooter.setContentSize(width, height);
  return shooter;
}

/** The top of a page as a PNG data URL, `width`×`height` pixels (null when it couldn't be made). */
async function snapshot(html: string, width: number, height: number): Promise<string | null> {
  const w = Math.max(40, Math.min(2000, Math.round(width))), h = Math.max(40, Math.min(1000, Math.round(height)));
  const job = tail.then(async () => {
    if (idle) clearTimeout(idle);
    try {
      const win = shooterWindow(w, h);
      await load(win, String(html), 4000);
      await sleep(250); // fonts and charts settle
      const img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
      return img.isEmpty() ? null : img.toDataURL();
    } catch { return null; } finally {
      // The window goes when no picture was asked for a while (it holds a renderer process).
      idle = setTimeout(() => { shooter?.destroy(); shooter = null; }, 30_000);
    }
  });
  tail = job.catch(() => null);
  return job;
}

// ── Exportar PDF ───────────────────────────────────────────────────────────

/** The page as a PDF (A4), from its print html (light, without the marks). */
async function pdf(html: string): Promise<Uint8Array | null> {
  const win = new BrowserWindow({ show: false, width: 794, height: 1123, webPreferences: { javascript: false, sandbox: true, session: offlineSession() } });
  try {
    if (!(await load(win, String(html), 15_000))) return null;
    const data = await win.webContents.printToPDF({ printBackground: true, pageSize: "A4", margins: { top: 0, bottom: 0, left: 0, right: 0 } });
    return new Uint8Array(data);
  } catch { return null; } finally { win.destroy(); }
}

handle("pages", { snapshot, pdf });
