// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A small browser for the brains without one of their own (LM Studio, Ollama, the APIs): the
// Chromium on the Bot's own screen of the Bots' computer, through DevTools. Four steps a small model
// can follow: open a page, read it (text plus numbered things to click or fill), click one, type in one.

import { tool } from "ai";
import { z } from "zod";
import { chromium, type Browser, type Page } from "playwright-core";

export function simpleBrowserTools(cdp: string) {
  let browser: Browser | null = null;
  const page = async (): Promise<Page> => {
    browser ??= await chromium.connectOverCDP(cdp, { timeout: 60_000 });
    const ctx = browser.contexts()[0] ?? await browser.newContext();
    return ctx.pages().at(-1) ?? await ctx.newPage();
  };
  /** The page as text, and what can be clicked or filled, numbered. */
  const read = async (p: Page) => {
    const items = await p.evaluate(() => {
      const out: string[] = [];
      let n = 0;
      for (const el of Array.from(document.querySelectorAll("a, button, input, textarea, select, [role=button], [role=link], [contenteditable=true]"))) {
        const r = (el as HTMLElement).getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || n >= 120) continue;
        n++;
        el.setAttribute("data-bots-n", String(n));
        const label = ((el as HTMLElement).innerText || (el as HTMLInputElement).placeholder || el.getAttribute("aria-label") || (el as HTMLInputElement).value || (el as HTMLAnchorElement).href || "").replace(/\s+/g, " ").trim().slice(0, 80);
        out.push(`[${n}] ${el.tagName.toLowerCase()}${(el as HTMLInputElement).type ? `(${(el as HTMLInputElement).type})` : ""} ${label}`);
      }
      return out;
    });
    const text = (await p.evaluate(() => document.body?.innerText ?? "")).replace(/\n{3,}/g, "\n\n").slice(0, 6000);
    return `${await p.title()} — ${p.url()}\n\n${text}\n\nClickable / fillable:\n${items.join("\n")}`;
  };
  const tools = {
    browser_open: tool({
      description: "Open a web page in your browser (on your own screen of the Bots' computer, with the user's shared logins). Returns the page's text and its numbered links, buttons and fields.",
      inputSchema: z.object({ url: z.string().min(4) }),
      execute: async ({ url }) => {
        try { const p = await page(); await p.goto(/^https?:/.test(url) ? url : `https://${url}`, { waitUntil: "domcontentloaded", timeout: 60_000 }); return await read(p); }
        catch (e) { return `Couldn't open it: ${(e as Error).message.split("\n")[0]}`; }
      },
    }),
    browser_read: tool({
      description: "Read the page that's open now: its text and numbered links, buttons and fields.",
      inputSchema: z.object({}),
      execute: async () => { try { return await read(await page()); } catch (e) { return `Couldn't read it: ${(e as Error).message.split("\n")[0]}`; } },
    }),
    browser_click: tool({
      description: "Click a numbered link or button from the last read. Returns the page after the click.",
      inputSchema: z.object({ n: z.number() }),
      execute: async ({ n }) => {
        try { const p = await page(); await p.locator(`[data-bots-n="${n}"]`).first().click({ timeout: 15_000 }); await p.waitForLoadState("domcontentloaded").catch(() => {}); return await read(p); }
        catch (e) { return `Couldn't click [${n}]: ${(e as Error).message.split("\n")[0]}. Read the page again.`; }
      },
    }),
    browser_type: tool({
      description: "Type into a numbered field from the last read (replaces what's there); submit: true presses Enter after.",
      inputSchema: z.object({ n: z.number(), text: z.string(), submit: z.boolean().optional() }),
      execute: async ({ n, text, submit }) => {
        try { const p = await page(); const f = p.locator(`[data-bots-n="${n}"]`).first(); await f.fill(text, { timeout: 15_000 }); if (submit) { await f.press("Enter"); await p.waitForLoadState("domcontentloaded").catch(() => {}); } return await read(p); }
        catch (e) { return `Couldn't type in [${n}]: ${(e as Error).message.split("\n")[0]}`; }
      },
    }),
  };
  return { tools, close: async () => { await browser?.close().catch(() => {}); browser = null; } };
}

export const SIMPLE_BROWSER_RULE =
  "You have a browser on your own screen of the Bots' computer (with the user's shared logins): browser_open a page, then browser_click / browser_type by the numbers browser_read gives you. Read again after anything changes the page.";
