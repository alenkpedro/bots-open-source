// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The links a Bot sends are checked when its answer is done, and the broken ones come out: a made-up or
// moved page used to land in the chat as a link that opened "404" (painel de ideias, 26/10). Only a page
// that surely isn't there counts (404, 410, a site that doesn't exist); a slow site, a login wall or a
// site that refuses robots stays, since it opens fine in the user's browser.
import type { DataLayer, Run } from "./store.ts";

const MD_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
const BARE = /\bhttps?:\/\/[^\s<>)\]]+/g;
/** Punctuation that ends a sentence, not the link. */
const trailing = (url: string) => url.replace(/[.,;:!?'"”’]+$/, "");

export function linksIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(MD_LINK)) out.add(m[2]);
  for (const m of text.replace(MD_LINK, "").matchAll(BARE)) out.add(trailing(m[0]));
  return [...out];
}

export type LinkFetch = (url: string, init: { method: string; redirect: "follow"; signal: AbortSignal }) => Promise<{ status: number }>;

/** Whether a link surely leads nowhere. Anything else (a timeout, 403, 5xx) counts as fine. */
export async function isBroken(url: string, fetcher: LinkFetch = fetch as unknown as LinkFetch, timeoutMs = 6000): Promise<boolean> {
  const look = async (method: string) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try { return (await fetcher(url, { method, redirect: "follow", signal: ctl.signal })).status; } finally { clearTimeout(timer); }
  };
  try {
    let status = await look("HEAD");
    // Some sites don't answer HEAD (405, 501) or answer it wrong: the page itself decides.
    if (status === 404 || status === 405 || status === 501) status = await look("GET");
    return status === 404 || status === 410;
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    return code === "ENOTFOUND";
  }
}

/** The text without the broken links: a markdown link keeps its words, a bare link goes, and so does a list item left empty. */
export function withoutBroken(text: string, broken: Set<string>): string {
  let out = text.replace(MD_LINK, (all, words: string, url: string) => (broken.has(url) ? words : all));
  // Markdown links are done above: the ones still there are fine and aren't in `broken`.
  out = out.replace(BARE, (url) => { const clean = trailing(url); return broken.has(clean) ? url.slice(clean.length) : url; });
  return out.split("\n").filter((line) => !/^\s*([-*•]|\d+[.)])\s*[:\-–—]?\s*$/.test(line)).join("\n")
    .replace(/\(\s*\)/g, "").replace(/[ \t]+([.,;:!?])/g, "$1").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** After a turn: the Bot's answers in it, without the links that lead nowhere. Returns how many came out. */
export async function dropBrokenLinks(store: DataLayer, run: Run, fetcher?: LinkFetch): Promise<number> {
  const since = Date.parse(run.started_at ?? run.created_at) - 1000;
  const said = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === run.bot_id
    && m.author_kind === "bot" && m.kind === "text" && Date.parse(m.created_at) >= since && /https?:\/\//.test(m.body));
  const urls = [...new Set(said.flatMap((m) => linksIn(m.body)))].slice(0, 20);
  if (!urls.length) return 0;
  const results = await Promise.all(urls.map(async (u) => [u, await isBroken(u, fetcher)] as const));
  const broken = new Set(results.filter(([, b]) => b).map(([u]) => u));
  if (!broken.size) return 0;
  for (const m of said) {
    const body = withoutBroken(m.body, broken);
    if (body !== m.body) store.update("messages", m.id, { body, payload: { ...m.payload, links_removed: linksIn(m.body).filter((u) => broken.has(u)) } } as never);
  }
  return broken.size;
}
