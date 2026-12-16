// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Páginas vivas (Alex, 21/10/2026, como as do Grok Bot): um relatório, memo ou dashboard que o Bot
// escreve numa página que fica no chat, você edita no app e uma rotina pode manter atualizada.
//  - O Bot escreve o corpo em HTML simples, o mesmo do make_pdf (o Exportar PDF sai igual à tela).
//  - Cada bloco do topo ganha um id (data-b). Assim dá para saber o que mudou entre uma versão e
//    outra (pages.changed, as marcas verdes do app) mesmo quando o Bot reescreve a página inteira.
//  - O banco dá o número da versão e guarda o histórico (migração 47). O app salva com a versão em
//    que editou: se o Bot mudou antes, o app avisa do conflito sem passar pelo botd.
//  - No chat vai como widget (payload.page / payload.page_update, com payload.html): os apps que
//    conhecem desenham o cartão; os de antes mostram a página como um widget comum.

import { randomBytes } from "node:crypto";
import type { DataLayer, Run, Bot, Message, Page } from "./store.ts";
import { cleanBody } from "./pdf.ts";

export const PAGES_RULE = [
  "Living pages: when the user wants a report, memo, plan or dashboard they'll come back to, edit, or want kept up to date (\"um relatório que eu possa editar\", \"mantém isso atualizado\"), make it a page with create_page instead of make_pdf.",
  "- How to write one (its HTML, look, live pieces, charts, the team's live state) is in create_page's description, and how to change one in update_page's: read it before the first one.",
].join("\n");

// What a page holds and how it looks: in create_page's description, read when a Bot makes one, not in every turn's
// instructions, where it went into every call of every Bot (Alex, 14/11: "tá gastando muito limite").
const PAGES_HOW = [
  "- The html is simple HTML (p.lead, h2, p, ul, table, blockquote, div.card, span.tag, a href, inline svg); nothing loads from the web (no fonts, pictures or scripts from outside: they're blocked).",
  "- Give each page a look of its own that fits what it is (a newsletter's numbers, a home lab's machines, a team's office), not the same look every time: a <style> block at the top may restyle anything (background, colours, the system's fonts like ui-serif, ui-rounded or ui-monospace, layout, borders), and the app's colours are there as var(--text), var(--muted), var(--surface), var(--border), var(--accent). It must read well in light and dark; .cover is the app's header (Bot · date, title) if you want to restyle or hide it. Keep it calm: one strong idea, not every effect.",
  "- A live piece (an animation, a little 2D scene of the team, a canvas, a game): <figure data-live data-height=\"360\"><template>its own html, <style> and <script></template></figure>. It runs in a frame of its own with no network; at most 60000 characters. window.bots.team has the team now (bots: [{id, name, color, state: working|waiting|queued|paused|free, doing}]) and window.bots.onTeam(fn) calls fn whenever it changes. Use one per page at most, and only when it earns its place.",
  "- The team's live state, drawn by the app and always current (no routine needed): <section data-team=\"waiting\"></section> (what waits on the user: questions, approvals), \"finished\" (tasks the Bots finished lately), \"routines\" (the next routines of every Bot), \"heatmap\" (finished tasks per Bot per day, 14 days) or \"now\" (who's working on what). Leave them empty; your <style> may restyle them (.team-list, .team-item, .team-heat). team_activity tells you the same numbers when you need them to write.",
  "- Make it look like a good dashboard, not a wall of text: start with p.lead (one sentence that says what matters), then use the ready blocks the app styles (plain HTML, no style attributes):",
  "  · numbers that stand out: <div class=\"stats\"><div class=\"stat\"><b>R$ 10 mi</b><span>meta do trimestre</span><em class=\"up\">84% da meta</em></div>…</div> (3 or 4 stats; em.up green, em.down red, em.warn orange, or a plain em);",
  "  · cards: <div class=\"grid\"><div class=\"card\"><h3>Título</h3><p>Uma ou duas linhas.</p></div>…</div>;",
  "  · a bar per item (regions, people, channels): <ul class=\"bars\"><li data-value=\"5.4\"><span>América do Norte</span><b>US$ 5,4 mi · 52 negócios</b></li>…</ul> (data-value is the number, the length comes from it);",
  "  · tabs for two or three views of the same thing: <div class=\"tabs\"><section data-tab=\"Por segmento\">…</section><section data-tab=\"Por região\">…</section></div>;",
  "  · tables with a header row for lists (top prospects, tasks), and the sources at the end: <p class=\"sources\"><a href=\"…\">Nome da fonte</a>…</p>.",
  "- Charts (dashboards): write the data, the app draws it: <figure data-chart='{\"type\":\"bar\",\"title\":\"Entregas por semana\",\"labels\":[\"S41\",\"S42\"],\"series\":[{\"name\":\"Episódios\",\"values\":[3,5]}],\"unit\":\"\"}'></figure>. type: bar (columns; several series side by side), hbar (a ranking), line (over time) or donut (parts of a whole, one series). Numbers only in values; unit like \"%\", \"R$\" or \"views\". Leave the figure empty: it's drawn on screen and in the PDF.",
  "- After create_page or update_page, write one or two lines in the chat with what's in it or what changed; don't repeat the page.",
].join("\n");
// Changing one, with the user editing too: in update_page's.
const PAGES_EDIT = [
  "- The user may be editing the page while you work (you edit together): update_page with the version you read; if it says the page changed, read_page again and change only what you meant to, keeping their text.",
  "- To change a page (the user asked, or a routine runs), read_page first and update_page with the version you read and the whole new html. Keep the data-b attribute of every block you don't change, so only what changed shows as new.",
  "- The user may edit the page too: never undo their edits; if update_page says the page changed, read it again and work from their version.",
  "- To keep a page up to date, create a routine whose instructions say to read_page and update_page that page (by its id); its updates show as \"atualiza sozinha\".",
].join("\n");

export const PAGE_DESCRIPTIONS = {
  create_page: "Make a living page in the chat (a report, memo, plan or dashboard the user can open, edit, export as PDF and have kept up to date): title and the body in simple HTML, like make_pdf's, with charts as <figure data-chart='{…}'> (see below).\n\n" + PAGES_HOW,
  update_page: "Change a page: its id, the version you read with read_page, and the whole new html (keep data-b on blocks you don't change) and/or a new title. note: why, in a few words (\"a pedido\", \"rotina\"). Refused if the page changed since.\n\n" + PAGES_EDIT,
  read_page: "Read a page (its title, version, who changed it last and its html with block ids). With no page_id, lists the pages of this chat.",
};

/** team_activity (team-activity.ts), here so the MCP server reads it without the store. */
export const TEAM_ACTIVITY_DESCRIPTION = "What your team is doing, to plan or write a dashboard: what waits on the user (questions, approvals), what each Bot finished lately, the next routines of every Bot and finished tasks per Bot per day. Read-only; pages can show the same live with <section data-team=…>.";

/** What a page may hold (the database checks 600000 sealed). */
export const PAGE_MAX = 300_000;
/** The card's html for apps from before pages: a widget's limit (genui.ts). */
const FALLBACK_MAX = 58_000;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*?(\/?)>/g;

/** The page's top-level blocks, in order. Loose text between them becomes a paragraph. */
export function topBlocks(html: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0, last = 0;
  const loose = (text: string) => { if (text.trim()) out.push(`<p>${text.trim()}</p>`); };
  for (const m of html.matchAll(TAG)) {
    const at = m.index!, end = at + m[0].length;
    if (m[0].startsWith("<!--")) { if (depth === 0) { loose(html.slice(last, at)); last = end; } continue; } // a comment at the top is dropped
    const closing = m[1] === "/", name = m[2].toLowerCase(), self = m[3] === "/" || VOID.has(name);
    if (depth === 0) {
      if (closing) continue; // a stray </x> at the top: dropped
      loose(html.slice(last, at));
      if (self) { out.push(m[0]); last = end; continue; }
      start = at; depth = 1; last = end;
      continue;
    }
    if (self) continue;
    depth += closing ? -1 : 1;
    if (depth === 0) { out.push(html.slice(start, end)); last = end; }
  }
  if (depth > 0) out.push(html.slice(start)); // left open: the rest is one block
  else loose(html.slice(last));
  return out;
}

const ID = /\sdata-b\s*=\s*(["'])([^"']*)\1/i;
const blockId = (b: string): string | null => { const head = b.match(/^<[^>]*>/)?.[0] ?? ""; return head.match(ID)?.[2] || null; };
/** A block as it reads, without its id or marks: what tells whether it changed. */
const content = (b: string) => b.replace(/^<[^>]*>/, (head) => head.replace(/\sdata-(b|changed)\s*=\s*(["'])[^"']*\2/gi, "")).replace(/\s+/g, " ").trim();
const withId = (b: string, id: string) => b.replace(/^<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/, (_, tag: string, attrs: string, slash: string) =>
  `<${tag} data-b="${id}"${attrs.replace(/\sdata-(b|changed)\s*=\s*(["'])[^"']*\2/gi, "")}${slash}>`);
const newId = (taken: Set<string>) => { let id; do id = randomBytes(4).toString("hex").slice(0, 6); while (taken.has(id)); taken.add(id); return id; };

/**
 * The new html with an id on every block, and which blocks changed from `before`. A block keeps its
 * id when the Bot kept it (data-b) or when the same text was there already; anything else is new.
 */
export function markBlocks(html: string, before = ""): { html: string; changed: string[] } {
  const old = new Map<string, string>();
  for (const b of topBlocks(before)) { const id = blockId(b); if (id) old.set(id, content(b)); }
  const unused = new Map([...old].map(([id, c]) => [id, c]));
  const taken = new Set<string>();
  const changed: string[] = [];
  const blocks = topBlocks(html).map((b) => {
    let id = blockId(b);
    if (id && (taken.has(id) || !/^[\w-]{1,24}$/.test(id))) id = null; // a copied block (same id twice) or a strange one: a new id
    const text = content(b);
    if (id && old.has(id)) {
      taken.add(id); unused.delete(id);
      if (old.get(id) !== text) changed.push(id);
      return withId(b, id);
    }
    const same = [...unused].find(([, c]) => c === text)?.[0];
    if (same && !taken.has(same)) { taken.add(same); unused.delete(same); return withId(b, same); }
    const fresh = id && !old.has(id) && !taken.has(id) ? (taken.add(id), id) : newId(new Set([...taken, ...old.keys()]));
    taken.add(fresh);
    changed.push(fresh);
    return withId(b, fresh);
  });
  return { html: blocks.join("\n"), changed: before ? changed : [] };
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const URL_ATTR = /\s(href|xlink:href|src|srcset|action|formaction|background|poster|data|ping)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
/** A link as the browser reads it: entities decoded, no blanks or control characters. */
const codePoint = (n: number) => n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "\uFFFD";
const asRead = (v: string) => v.replace(/^["']|["']$/g, "")
  .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => codePoint(parseInt(h, 16)))
  .replace(/&#(\d+);?/g, (_, d: string) => codePoint(Number(d)))
  .replace(/&(colon|tab|newline);/gi, (_, n: string) => ({ colon: ":", tab: "", newline: "" })[n.toLowerCase() as "colon"])
  .replace(/[\u0000- \u007f]+/g, "").toLowerCase();

/**
 * cleanBody, and more for a page that stays in the apps (Tati, 21/10/2026): links only to http(s),
 * mailto, tel or the page itself (javascript: and data: in any spelling are gone), nothing loaded
 * from anywhere (src, srcset…), no forms, and no SVG animation that could rewrite a link.
 */
export function cleanPage(html: string): string {
  // Each page with its own look (Alex, 29/10, after Grok Bot's pages): the Bot's <style> and its live
  // pieces stay, set aside while the rest is cleaned and cleaned on their own.
  const kept: string[] = [];
  const keep = (piece: string) => `\u0000${kept.push(piece) - 1}\u0000`;
  const body = html.replace(/\u0000/g, "")
    .replace(LIVE, (_, attrs: string, code: string) => keep(livePiece(attrs, code)))
    .replace(/<\s*style\b([^>]*)>([\s\S]*?)<\s*\/\s*style\s*>/gi, (_, attrs: string, css: string) => {
      const id = attrs.match(ID)?.[2];
      return keep(`<style${id ? ` data-b="${esc(id)}"` : ""}>${cleanCss(css)}</style>`);
    });
  return cleanBody(body)
    .replace(/<\s*\/?\s*(form|input|button|select|option|textarea|animate|animatemotion|animatetransform|set|use|foreignobject|template)\b[^>]*>/gi, "")
    .replace(URL_ATTR, (whole, name: string, value: string) => {
      if (!/href$/i.test(name)) return "";
      const url = asRead(value);
      return /^(https?:|mailto:|tel:|#)/.test(url) || !/^[\w+.-]*:/.test(url) ? whole : ` ${name}="#"`;
    })
    .replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, (_, v: string) => ` style=${v[0]}${cleanCss(v.slice(1, -1))}${v[0]}`)
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)] ?? "");
}

/**
 * The Bot's CSS, with nothing that loads from outside (the apps block the network too: this is the first lock):
 * no @import, url() only for data:, no quoted web address (image-set), no tags.
 */
export function cleanCss(css: string): string {
  return css.replace(/</g, "")
    .replace(/@import\b[^;]*;?/gi, "")
    .replace(/url\(\s*(?!["']?\s*data:)[^)]*\)/gi, "none")
    .replace(/(["'])\s*(https?:|\/\/|ftp:)[^"']*\1/gi, "$1$1")
    .replace(/expression\s*\(|-moz-binding|behavior\s*:/gi, "");
}

/** A live piece: <figure data-live data-height="360"><template>html, css and js</template></figure> (an animation, a game, a canvas). */
const LIVE = /<figure\b([^>]*\bdata-live\b[^>]*)>\s*<template\b[^>]*>([\s\S]*?)<\/template\s*>\s*<\/figure\s*>/gi;
/** What a live piece may hold, like show_widget's. */
export const LIVE_MAX = 60_000;
const unescape = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
/**
 * Its code goes in as text (escaped), so the cleaning, the block ids and the apps' editors never read it
 * as tags: the apps run it in a frame of its own, with no network and no way into the page or the app.
 * Apps from before it don't show a <template>. The same code read back (escaped) comes out the same.
 */
function livePiece(attrs: string, code: string): string {
  const id = attrs.match(ID)?.[2];
  const height = Math.min(1200, Math.max(120, Number(attrs.match(/\sdata-height\s*=\s*["']?(\d+)/i)?.[1]) || 360));
  const text = unescape(code).trim().slice(0, LIVE_MAX);
  return `<figure${id ? ` data-b="${esc(id)}"` : ""} data-live data-height="${height}"><template>${esc(text)}</template></figure>`;
}

/** The page for apps from before pages: a plain widget, cut at a widget's size. */
export function fallbackHtml(title: string, html: string): string {
  let body = "";
  for (const b of topBlocks(html)) { if (body.length + b.length > FALLBACK_MAX) { body += `<p style="color:var(--muted)">…</p>`; break; } body += b; }
  return `<div style="font:15px/1.55 system-ui;color:var(--text)"><h1 style="font-size:22px;margin:0 0 10px">${esc(title)}</h1>${body}</div>`;
}

/** The pages a Bot may touch: its own, and the ones in conversations it's in. */
function reachable(store: DataLayer, bot: Bot, page: Page): boolean {
  if (page.bot_id === bot.id) return true;
  return store.get("conversations", page.conversation_id)?.bot_ids?.includes(bot.id) ?? false;
}

const who = (store: DataLayer, p: Page) => p.updated_by_kind === "user" ? "the user" : store.get("bots", p.updated_by_bot_id ?? "")?.name ?? "a Bot";

export function createPage(store: DataLayer, run: Run, bot: Bot, input: { title?: unknown; html?: unknown; note?: unknown }): string {
  const title = String(input.title ?? "").trim().slice(0, 140);
  const raw = cleanPage(String(input.html ?? ""));
  if (!title || !raw.trim()) return "create_page needs a title and the html body.";
  if (raw.length > PAGE_MAX) return `That page is too big (${raw.length} characters, at most ${PAGE_MAX}): split it, or keep it shorter.`;
  const { html } = markBlocks(raw);
  const page = store.insert("pages", {
    conversation_id: run.conversation_id, bot_id: bot.id, title, html, note: String(input.note ?? "").slice(0, 500), version: 1, changed: [],
    updated_by_kind: "bot", updated_by_bot_id: bot.id, routine_id: run.routine_id ?? null,
  } as never) as Page;
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget", body: title, status: "done", client_id: null,
    payload: { page: { id: page.id, title, version: 1 }, html: fallbackHtml(title, html) },
  } as never);
  return `Page "${title}" made (id ${page.id}, version 1) and shown in the chat. Write one or two lines with what's in it; don't repeat the page.`;
}

export async function updatePage(store: DataLayer, run: Run, bot: Bot, input: { page_id?: unknown; version?: unknown; html?: unknown; title?: unknown; note?: unknown }): Promise<string> {
  const page = store.get("pages", String(input.page_id ?? "")) as Page | undefined;
  if (!page || !reachable(store, bot, page)) return "No such page here. read_page with no id lists the pages of this chat.";
  const changedSince = (p: Page) => `The page changed since (now version ${p.version}, by ${who(store, p)}). read_page again and work from that version; never undo the user's edits.`;
  if (Number(input.version) !== page.version) return changedSince(page);
  const title = input.title === undefined ? page.title : String(input.title).trim().slice(0, 140) || page.title;
  const raw = input.html === undefined ? page.html : cleanPage(String(input.html));
  if (!raw.trim()) return "update_page needs the whole new html (or only a new title).";
  if (raw.length > PAGE_MAX) return `That page is too big (${raw.length} characters, at most ${PAGE_MAX}).`;
  const { html, changed } = markBlocks(raw, page.html);
  if (html === page.html && title === page.title) return "Nothing changed: the page is the same.";
  const patch = {
    title, html, note: String(input.note ?? "").slice(0, 500), changed,
    updated_by_kind: "bot", updated_by_bot_id: bot.id, ...(run.routine_id ? { routine_id: run.routine_id } : {}),
  } as Partial<Page>;
  let version = page.version + 1; // the database gives the same number (migration 47)
  if (store.updateWhere) {
    // Saved only if nobody (the user in the app, another Mac) saved since the version the Bot read:
    // the mirror may not have their edit yet, and writing over it would lose it without a word.
    const saved = await store.updateWhere("pages", page.id, { version: page.version }, patch) as Page | null;
    if (!saved) { const now = store.get("pages", page.id) as Page | undefined; return now ? changedSince(now) : "That page was deleted."; }
    version = saved.version;
  } else store.update("pages", page.id, { ...patch, version } as never);
  store.insert("messages", {
    conversation_id: page.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget", body: title, status: "done", client_id: null,
    payload: { page_update: { id: page.id, title, version, changed: changed.length }, html: `<div style="font:14px system-ui;color:var(--text)">Atualizei <b>${esc(title)}</b> · versão ${version}</div>` },
  } as never);
  return `Page updated to version ${version} (${changed.length} block(s) changed). Say in one line what changed.`;
}

export function readPage(store: DataLayer, run: Run, bot: Bot, input: { page_id?: unknown }): string {
  const id = String(input.page_id ?? "").trim();
  if (!id) {
    const list = (store.all("pages") as Page[]).filter((p) => p.conversation_id === run.conversation_id || p.bot_id === bot.id)
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? "")).slice(0, 30);
    if (!list.length) return "No pages yet.";
    return list.map((p) => `${p.id} · "${p.title}" · version ${p.version} · last by ${who(store, p)} ${p.updated_at ?? ""}`).join("\n");
  }
  const page = store.get("pages", id) as Page | undefined;
  if (!page || !reachable(store, bot, page)) return "No such page here. read_page with no id lists the pages of this chat.";
  const routine = page.routine_id ? store.get("routines", page.routine_id) : undefined;
  return [
    `Page "${page.title}" (id ${page.id}), version ${page.version}, last changed by ${who(store, page)} ${page.updated_at ?? ""}${page.updated_by_kind === "user" ? " (keep their edits)" : ""}.`,
    routine ? `Kept up to date by the routine "${routine.name}" (${routine.cron || routine.trigger}).` : "",
    "Its html (keep data-b on blocks you don't change; pass this version to update_page):",
    page.html,
  ].filter(Boolean).join("\n");
}

/** How a page in the chat reads in the history the model sees. */
export function pageNote(store: DataLayer, m: Message): string | null {
  const p = m.payload as { page?: { id: string; title: string }; page_update?: { id: string; title: string; version: number }; page_id?: string };
  const ref = p.page ?? p.page_update;
  if (ref) {
    const now = store.get("pages", ref.id) as Page | undefined;
    const since = now && now.updated_by_kind === "user" ? `; the user edited it since, now version ${now.version}` : "";
    return p.page ? `[I made the page "${ref.title}" (page id ${ref.id})${since}]` : `[I updated the page "${ref.title}" to version ${p.page_update!.version} (page id ${ref.id})${since}]`;
  }
  if (p.page_id) {
    const page = store.get("pages", p.page_id) as Page | undefined;
    return page ? `[about the page "${page.title}" (page id ${page.id}, version ${page.version}): read_page, then update_page]` : null;
  }
  return null;
}
