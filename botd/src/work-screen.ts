// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bot's screen is never a blank Chrome while it works (Alex, 20/10: "não é melhor deixar sempre
// na tela quando tiver trabalhando?"). A Bot holds its screen for the whole turn, but it often works
// elsewhere: searching, reading files, thinking. Its browser then shows a page of what it's doing, the
// step now and the ones before, refreshed as they come; when it opens a site, the site takes its place.

import { chromium } from "playwright-core";
import { cdpPort } from "./screens.ts";
import { vmRaw } from "./vm.ts";

type Work = { bot: string; steps: string[]; done: boolean; timer: NodeJS.Timeout | null };
const shown = new Map<number, Work>();
let home: string | null = null;

/** The page, as HTML: the Bot's name, what it's doing now and the last steps. Refreshes itself. */
export function workPage(bot: string, steps: string[], done = false): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const now = done ? `${bot} terminou` : steps.at(-1) ?? "Pensando…";
  const before = steps.slice(done ? -6 : -7, done ? undefined : -1).reverse();
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">${done ? "" : '<meta http-equiv="refresh" content="2">'}
<title>${esc(bot)} · ${esc(now)}</title>
<style>
html,body{margin:0;height:100%;background:#111214;color:#ECECEC;font:16px -apple-system,"Inter","Segoe UI",sans-serif}
main{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;text-align:center;padding:0 10%}
.who{font-size:15px;color:#9A9AA0;letter-spacing:.02em}
.now{font-size:34px;font-weight:700;line-height:1.25;max-width:900px}
.dot{display:inline-block;width:12px;height:12px;border-radius:50%;background:${done ? "#22C55E" : "#4F8BFF"};margin-right:12px;vertical-align:middle;${done ? "" : "animation:p 1.2s ease-in-out infinite"}}
@keyframes p{50%{opacity:.25}}
ul{list-style:none;margin:8px 0 0;padding:0;color:#8A8A90;font-size:15px;line-height:1.9}
</style></head><body><main>
<div class="who">${esc(bot)}${done ? "" : " está trabalhando"}</div>
<div class="now"><span class="dot"></span>${esc(now)}</div>
${before.length ? `<ul>${before.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
</main></body></html>`;
}

async function write(screen: number, html: string): Promise<string | null> {
  const b64 = Buffer.from(html).toString("base64");
  const r = await vmRaw(`mkdir -p ~/.bots-status && echo ${b64} | base64 -d > ~/.bots-status/screen-${screen}.html.new && mv -f ~/.bots-status/screen-${screen}.html.new ~/.bots-status/screen-${screen}.html && echo "$HOME"`, 10_000).catch(() => null);
  const h = r?.exit_code === 0 ? r.output.trim().split("\n").at(-1) ?? null : null;
  if (h) home = h;
  return h;
}

const fileURL = (screen: number) => home ? `file://${home}/.bots-status/screen-${screen}.html` : null;

/** A tab that shows nothing: the new tab page, about:blank, or our page from an earlier turn. */
export function blankTab(url: string): boolean {
  return url === "" || url === "about:blank" || url.startsWith("chrome://newtab") || url.startsWith("chrome://new-tab-page") || /\/\.bots-status\/screen-\d+\.html$/.test(url);
}

/** The turn starts: its page goes up, and a blank browser tab opens it. Never throws. */
export async function startWork(screen: number, bot: string): Promise<void> {
  const w: Work = { bot, steps: [], done: false, timer: null };
  shown.set(screen, w);
  if (!(await write(screen, workPage(bot, [])))) return;
  const url = fileURL(screen);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort(screen)}`, { timeout: 8_000 }).catch(() => null);
  if (!browser || !url) return;
  try {
    const page = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().startsWith("devtools://"));
    if (page && blankTab(page.url())) await page.goto(url, { timeout: 8_000 }).catch(() => {});
  } finally { await browser.close().catch(() => {}); }
}

/** A new step ("Leu roteiro.md", "Pesquisou na web…"): the page follows, at most about once a second. */
export function noteWork(screen: number, bot: string, step: string | null) {
  if (!step) return;
  let w = shown.get(screen);
  if (!w || w.bot !== bot || w.done) { w = { bot, steps: [], done: false, timer: null }; shown.set(screen, w); }
  w.steps = [...w.steps, step].slice(-12);
  if (w.timer) return;
  w.timer = setTimeout(() => { w!.timer = null; void write(screen, workPage(w!.bot, w!.steps)); }, 800);
  w.timer.unref?.();
}

/** The turn ended: "Nina terminou", with what it did. */
export function endWork(screen: number, bot: string) {
  const w = shown.get(screen);
  if (!w || w.bot !== bot) return;
  if (w.timer) { clearTimeout(w.timer); w.timer = null; }
  w.done = true;
  void write(screen, workPage(bot, w.steps, true));
}
