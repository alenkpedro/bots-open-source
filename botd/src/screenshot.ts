// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// share_screenshot: the Bot shows you what's on its computer's screen (a page of results, a
// chart, a form it filled) as an image right in the chat, like the original does with its prints.
// The picture is saved in the shared workspace (capturas/) and shared like any file, so it's in
// the Library too, and the iPhone gets it through the file mirror.

import { chromium } from "playwright-core";
import { screenOf, cdpPort } from "./screens.ts";
import { blankTab } from "./work-screen.ts";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { vmShell } from "./vm.ts";

export const SCREENSHOT_RULE = "- Pictures of your screen (share_screenshot) only when the user asked to see something, or when the result itself is visual (a chart, a design, a layout) and words can't show it; then write your answer first and call it as the last step. Never to show your steps, progress, dialogs or menus, or that something worked: say it in one line instead. At most one per answer.";

/** The last page each Bot opened in its browser (browser_navigate), to bring its tab to the front for a picture. */
export const lastPage = new Map<string, string>();

const sameSite = (a: string, b: string) => { try { return new URL(a).hostname === new URL(b).hostname; } catch { return false; } };

/**
 * The tab the Bot worked in, brought to the front before the picture: the screen showed an empty tab
 * while its page sat behind it, and the Bot described a post or a WhatsApp that wasn't in the picture
 * (Theo, 20/10). Its last page's site, else the last tab that shows something. What's in front then.
 */
export async function bringWorkToFront(screen: number, want?: string): Promise<{ url: string; title: string } | null> {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort(screen)}`, { timeout: 6_000 }).catch(() => null);
  if (!browser) return null;
  try {
    const pages = browser.contexts().flatMap((c) => c.pages()).filter((p) => !p.url().startsWith("devtools://"));
    const pick = (want ? pages.find((p) => sameSite(p.url(), want)) : undefined) ?? pages.filter((p) => !blankTab(p.url())).at(-1);
    if (pick) { await pick.bringToFront().catch(() => {}); await new Promise((r) => setTimeout(r, 700)); }
    const front = pick ?? pages[0];
    return front ? { url: front.url(), title: await front.title().catch(() => "") } : null;
  } catch { return null; }
  finally { await browser.close().catch(() => {}); }
}

/** Pictures already shared, per run: one per answer, whatever the Bot tries (a long task sent one of every step). */
const shared = new Map<string, number>();

export async function shareScreenshot(store: DataLayer, run: Run, bot: Bot, workspace: string, signal?: AbortSignal): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  if ((shared.get(run.id) ?? 0) >= 1) return "Not shared: you already showed one picture in this answer (one at most). Say the rest in words.";
  const name = `capturas/tela-${stamp}.jpg`;
  const screen = screenOf(bot.id);
  const front = await bringWorkToFront(screen, lastPage.get(bot.id));
  // Nothing but an empty tab: no picture, and the Bot hears it instead of describing what it imagines.
  if (front && blankTab(front.url)) return "Not shared: your screen shows an empty tab, not your page. Open the page you meant (browser_navigate or browser_tabs), then share again; never describe a picture you didn't see.";
  // This Bot's own screen (vmShell sets DISPLAY for it).
  const r = await vmShell(`mkdir -p /workspace/capturas && import -window root -quality 82 /workspace/${name} && echo ok`, { timeoutMs: 20_000, signal, screen });
  const local = join(workspace, name);
  // The shared folder can take a moment to show the new file on the Mac side.
  for (let i = 0; i < 20 && !existsSync(local); i++) await new Promise((res) => setTimeout(res, 150));
  if (!r.output.includes("ok") || !existsSync(local)) return "Couldn't take the screenshot (is your computer awake?).";
  const size = statSync(local).size;
  const msg = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: name,
    payload: {}, status: "done", client_id: null,
  } as never) as Message;
  const file = store.insert("files", {
    bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output",
    name, mime: "image/jpeg", size_bytes: size, local_path: local,
  } as never) as { id: string };
  store.update("messages", msg.id, { payload: { file_id: file.id, name, size_bytes: size, mime: "image/jpeg", screenshot: true } });
  shared.set(run.id, (shared.get(run.id) ?? 0) + 1);
  if (shared.size > 500) shared.delete(shared.keys().next().value!);
  return front ? `Shared a picture of your screen: "${front.title || front.url}" (${front.url}). Describe only what that page shows.` : "Shared the screenshot in the chat.";
}
