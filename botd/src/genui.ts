// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Answers that are more than text (the idea of CopilotKit's OpenIntelligentUI, done our way):
//  - show_chart: numbers become a native chart in the apps (Swift Charts), from plain data;
//  - show_widget: a small self-contained page (HTML/CSS/JS) the apps run in a sandbox with no
//    network, for things you play with: a calculator, a converter, sliders, a checklist.
// A widget's button sends a follow-up as your message (bots.reply("…")). It can show pictures from the
// Bot's own folder (src="file:capturas/post.png"): botd embeds them, shrunk, since the card has no files.

import type { DataLayer, Run, Bot } from "./store.ts";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, isAbsolute, join, resolve, sep } from "node:path";
import { workspaceRoot } from "./platform.ts";

/** Drafts for approval go on a native card with each original post (Alex, 20/10: Theo listed them as text). */
export const REPLIES_RULE = "Whenever you ask the person to approve drafts of replies, posts or comments (more than a quick yes/no about one sentence), use propose_replies: " +
  "first take a screenshot of each original post (browser_take_screenshot of that post's element, filename capturas/<name>.png) and pass it as picture, with who, the post's link and text, and your draft; when a post of yours goes with a video, pass the video as media so the person can watch it. " +
  "Never list drafts for approval in plain text. Then wait: the answers come as messages (Aprovo 1, Mudar 2: …, Descarto 3, Aprovo todas); publish only what was approved, the changed ones with the new text. " +
  "They are taps on the card, which already shows each decision: don't reply to each one; do what it says quietly and write one short line only when everything on the card is decided (what you published, what you dropped).";

/**
 * Modo direto (Pessoa2 and Pessoa1, 23/10: the Bots narrate every step and that spends tokens). With it on,
 * the Bot works without telling each step and writes once, at the end: the result, the conclusion, or what
 * went wrong. botd also keeps whatever it writes between steps out of the chat (cli-agent.ts).
 */
export function directRule(settings: { direct_mode?: boolean }): string {
  return settings.direct_mode
    ? "Modo direto is on: don't narrate your work or announce what you're about to do, and don't comment between steps. Work quietly and write once, at the end: the result or conclusion in a few lines, or what went wrong and what you need. Questions to the user still go with ask_question."
    : "";
}

/**
 * "@Gmail", "@Navegador": the person pointed the Bot to a tool with @ in the chat (Pessoa5, 24/10). Names
 * as the app's @ list writes them (a connected app without spaces); a Bot's or a person's name isn't one.
 */
export function toolMentionNote(text: string, apps: string[]): string {
  const said = [...String(text ?? "").matchAll(/(?:^|\s)@([\p{L}\p{N}][\p{L}\p{N}._-]*)/gu)].map((m) => m[1].toLowerCase());
  if (!said.length) return "";
  const fold = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const picked: string[] = [];
  if (said.includes("navegador")) picked.push("your browser (the browser tools)");
  if (said.includes("computador")) picked.push("your computer (computer_shell and its screen)");
  for (const a of apps) if (said.includes(fold(a)) && !picked.some((p) => p.includes(`"${a}"`))) picked.push(`the connected app "${a}" (its tools)`);
  return picked.length ? `\n\n[The user pointed you with @ to ${picked.join(", ")}: use that for this request.]` : "";
}

export const GENUI_RULE = [
  "Beyond text, you can answer with:",
  "- ask_question: any time you'd end with a question that has a few likely answers (which option, which file or client, go ahead or not, A or B), at the start or in the middle of a task: ask it with ask_question and its options instead of writing the choices as text, then end your turn. The person taps instead of typing (Pessoa5 and Pessoa6, 24/10: \"o Grok Bot pergunta com opções o tempo todo\"). An open question with no likely answers stays text.",
  "- show_chart: when numbers compare or change over time (prices across stores, a budget, a trend). Give the data; the app draws it.",
  "- show_widget: when the user would rather play than read (a loan or unit calculator, a converter, sliders to try options, a checklist, a timer).",
  "- Proposing or improving a UI component or a short screen (a card, button, price, list, form, short flow): show it with show_widget as an animated before/after, never as a still picture (Alex, 29/10); show_widget's description says how the card works and how that preview looks.",
  "Use them only when they really help, at most one per answer, with one or two sentences of text too.",
  REPLIES_RULE,
].join("\n");

type Series = { name: string; values: number[] };

export function showChart(store: DataLayer, run: Run, bot: Bot, input: { title?: unknown; type?: unknown; labels?: unknown; series?: unknown; unit?: unknown }): string {
  const labels = Array.isArray(input.labels) ? input.labels.map((l) => String(l).slice(0, 40)).slice(0, 24) : [];
  const series = (Array.isArray(input.series) ? input.series : []).slice(0, 4).map((s: any): Series => ({
    name: String(s?.name ?? "").slice(0, 40),
    values: (Array.isArray(s?.values) ? s.values : []).slice(0, labels.length).map((v: unknown) => Number(v)).map((v: number) => (Number.isFinite(v) ? v : 0)),
  })).filter((s) => s.values.length);
  if (!labels.length || !series.length) return "A chart needs labels and at least one series of numbers.";
  const type = ["bar", "line", "pie"].includes(String(input.type)) ? String(input.type) : "bar";
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "chart",
    body: String(input.title ?? "").slice(0, 120), status: "done", client_id: null,
    payload: { chart: { type, labels, series, unit: String(input.unit ?? "").slice(0, 12) } },
  } as never);
  return "Chart shown. Add one or two sentences with what matters; don't repeat the numbers as a list.";
}

export async function showWidget(store: DataLayer, run: Run, bot: Bot, input: { title?: unknown; html?: unknown }): Promise<string> {
  const raw = String(input.html ?? "");
  if (!raw.trim()) return "A widget needs its HTML.";
  if (raw.length > 60_000) return "That widget is too big (keep it under 60 KB).";
  const { html, missing } = await embedPictures(raw);
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget",
    body: String(input.title ?? "").slice(0, 120), payload: { html }, status: "done", client_id: null,
  } as never);
  return "Widget shown. Add one short sentence on how to use it." + (missing.length ? ` These pictures weren't found or were too big, so they don't show: ${missing.join(", ")}.` : "");
}

/** Sites the card knows by their logo; anything else shows as a plain link. */
const SITES = ["x", "instagram", "linkedin", "threads", "facebook", "reddit", "youtube", "tiktok", "bluesky"];
/** One post's screenshot on the card, and all of them: the card lives in the chat's database row. */
const REPLY_PICTURE_MAX = 120_000;
const REPLY_PICTURES_MAX = 450_000;

export const REPLIES_DESCRIPTION = "Ask the person to approve drafts of replies (to posts on X, Instagram, LinkedIn…) on one card: for each, who wrote the post, its site, link and text, " +
  "its screenshot in your folder (picture, like capturas/post-1.png) and your draft. They approve, change or discard each one there; it posts nothing. 1 to 10 items.";

export type ReplyItem = { who: string; site?: string; post_text?: string; post_url?: string; picture?: string; media_file_id?: string; draft: string };
const VIDEO = new Set([".mp4", ".mov", ".m4v", ".webm"]);
const MIME: Record<string, string> = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".m4v": "video/mp4", ".webm": "video/webm" };

/** The video a reply posts with, in the chat as a file that plays (and the card's play button opens it).
 *  The card only had a frame of it, and the video itself never reached the person (Theo, Alex 23/10). */
function shareMedia(store: DataLayer, run: Run, bot: Bot, real: string): string {
  const ext = extname(real).toLowerCase(), name = basename(real), size = statSync(real).size;
  const known = store.all("files").find((f) => (f as { local_path?: string }).local_path === real) as { id: string } | undefined;
  if (known) return known.id;
  const msg = store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: name, payload: {}, status: "done", client_id: null } as never) as { id: string };
  const file = store.insert("files", { bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output", name, mime: MIME[ext] ?? "video/mp4", size_bytes: size, local_path: real } as never) as { id: string };
  store.update("messages", msg.id, { payload: { file_id: file.id, name, size_bytes: size, mime: MIME[ext] ?? "video/mp4" } } as never);
  return file.id;
}

/**
 * Drafts of replies (to posts on X, Instagram…) on one native card: each with the original post's
 * screenshot, so the person approves, changes or discards each one there. It posts nothing itself.
 * Saved as a "widget" message with payload.replies (no new message kind, so no migration): apps that
 * know it draw the native card; older ones show payload.html, a plain version with the same buttons.
 */
export async function proposeReplies(store: DataLayer, run: Run, bot: Bot, input: { title?: unknown; items?: unknown }, root = join(workspaceRoot(), "workspace"), shrink: Shrink = shrinkPicture): Promise<string> {
  const raw = Array.isArray(input.items) ? input.items : [];
  if (!raw.length) return "propose_replies needs at least one item (who and draft).";
  if (raw.length > 10) return "At most 10 replies on one card: split them in two.";
  const items: ReplyItem[] = [];
  const missing: string[] = [];
  // The screenshots this card shows: they're delivered in it, not again as files (Theo, 22/10).
  const pictures: string[] = [];
  let total = 0;
  for (const [i, r] of raw.entries()) {
    const it = (r ?? {}) as Record<string, unknown>;
    const who = String(it.who ?? "").trim().slice(0, 80), draft = String(it.draft ?? "").trim().slice(0, 4000);
    if (!who || !draft) return `Item ${i + 1} needs who and draft.`;
    const item: ReplyItem = { who, draft };
    const site = String(it.site ?? "").toLowerCase().replace(/^twitter$/, "x").trim();
    if (site) item.site = SITES.includes(site) ? site : site.slice(0, 30);
    if (typeof it.post_text === "string" && it.post_text.trim()) item.post_text = it.post_text.trim().slice(0, 2000);
    if (typeof it.post_url === "string" && /^https?:\/\//.test(it.post_url)) item.post_url = it.post_url.slice(0, 500);
    // A video (in media, or passed as the picture): in the chat as a file that plays, and on the card.
    for (const v of [it.media, it.picture]) {
      if (typeof v !== "string" || !VIDEO.has(extname(v.trim()).toLowerCase())) continue;
      const real = picturePath(v.trim(), root);
      if (real && !item.media_file_id) { item.media_file_id = shareMedia(store, run, bot, real); pictures.push(real); }
      if (v === it.picture) it.picture = undefined;
    }
    if (typeof it.picture === "string" && it.picture.trim()) {
      // Too big at 640 px (a long thread): once more, narrower, before leaving it out.
      let data = await pictureIn(it.picture.trim(), root, shrink);
      if (data && data.length * 1.37 > REPLY_PICTURE_MAX) data = await pictureIn(it.picture.trim(), root, shrink, 420);
      if (!data || data.length * 1.37 > REPLY_PICTURE_MAX || total + data.length * 1.37 > REPLY_PICTURES_MAX) missing.push(it.picture.trim());
      else {
        total += data.length * 1.37; item.picture = `data:image/jpeg;base64,${data.toString("base64")}`;
        const real = picturePath(it.picture.trim(), root);
        if (real) pictures.push(real);
      }
    }
    items.push(item);
  }
  const title = String(input.title ?? "").trim().slice(0, 120) || (items.length > 1 ? "Respostas para aprovar" : "Resposta para aprovar");
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget",
    body: title, status: "done", client_id: null,
    payload: { replies: { items, decisions: {} }, html: repliesFallback(items), ...(pictures.length ? { pictures } : {}) },
  } as never);
  return "Card shown. Wait for the person's answers: they come as messages like 'Aprovo 1', 'Mudar 2: …', 'Descarto 3' (or 'Aprovo todas'). Publish only what was approved; don't answer each tap, one short line when the card is all decided." +
    (missing.length ? ` These pictures weren't found or were too big, so the card shows the post's text instead: ${missing.join(", ")}.` : "");
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The card for apps from before propose_replies: text and the same answers, no pictures (they're in payload.replies). */
function repliesFallback(items: ReplyItem[]): string {
  const btn = (text: string, label: string, main = false) =>
    `<button onclick='bots.reply(${esc(JSON.stringify(text))})' style="${main ? "background:var(--accent);color:var(--on-accent);border:0" : "background:none;color:var(--text);border:1px solid var(--border)"};border-radius:8px;padding:6px 12px;font:inherit">${label}</button>`;
  return `<div style="font:14px system-ui;color:var(--text)">` + items.map((it, i) =>
    `<div style="margin-bottom:14px"><b>${i + 1}. ${esc(it.who)}</b>${it.post_text ? `<div style="color:var(--muted);margin:4px 0">${esc(it.post_text.slice(0, 280))}</div>` : ""}` +
    `<div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px;margin:6px 0">${esc(it.draft)}</div>` +
    `${btn(`Aprovo ${i + 1} (${it.who})`, "Aprovar", true)} ${btn(`Descarto ${i + 1} (${it.who})`, "Descartar")}</div>`).join("") + `</div>`;
}

/** Pictures a widget may embed in all: a few posts' screenshots, not a gallery (the card lives in the chat's database row). */
const PICTURES_MAX = 450_000;

/**
 * src="file:<path>" → the picture shrunk (640 px wide JPEG) and embedded as data:, from the Bots' folder
 * only (never anything else on this Mac). What can't be found or doesn't fit is left out and named.
 */
export async function embedPictures(html: string, root = join(workspaceRoot(), "workspace"), shrink: Shrink = shrinkPicture): Promise<{ html: string; missing: string[] }> {
  const missing: string[] = [];
  let total = 0;
  const found = [...html.matchAll(/src=(["'])file:([^"']+)\1/g)];
  let out = html;
  for (const m of found) {
    const data = await pictureIn(m[2], root, shrink);
    if (!data || total + data.length * 1.37 > PICTURES_MAX) { missing.push(m[2]); out = out.replace(m[0], `src=""`); continue; }
    total += data.length * 1.37;
    out = out.replace(m[0], `src="data:image/jpeg;base64,${data.toString("base64")}"`);
  }
  return { html: out, missing };
}

type Shrink = (path: string, width?: number) => Promise<Buffer | null>;

/** A picture from the Bots' folder, shrunk; null when it's missing or outside the folder (a link out of it included). */
async function pictureIn(path: string, root: string, shrink: Shrink, width?: number): Promise<Buffer | null> {
  const real = picturePath(path, root);
  return real ? await shrink(real, width) : null;
}

/** Where a card's picture really is (inside the Bot's folder), or null. */
export function picturePath(path: string, root: string): string | null {
  const rel = path.replace(/^file:/, "").replace(/^\/+workspace\//, "").replace(/^~\//, "");
  // The browser's own screenshots land in .playwright-mcp/ (its output folder) when not given a path.
  const plain = isAbsolute(rel) ? rel : resolve(root, rel);
  const full = existsSync(plain) || isAbsolute(rel) ? plain : resolve(root, ".playwright-mcp", rel);
  try {
    const real = realpathSync(full), base = realpathSync(root);
    return real.startsWith(base + sep) ? real : null;
  } catch { return null; }
}

/** A JPEG at most `width` px wide (sips, on the Mac); null when it can't be read. */
function shrinkPicture(path: string, width = 640): Promise<Buffer | null> {
  if (!existsSync(path)) return Promise.resolve(null);
  const dir = mkdtempSync(join(tmpdir(), "botd-pic-"));
  const outFile = join(dir, "p.jpg");
  return new Promise((done) => {
    execFile("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "60", "--resampleWidth", String(width), path, "--out", outFile], { timeout: 15_000 }, (err) => {
      let buf: Buffer | null = null;
      if (!err) try { buf = readFileSync(outFile); } catch { buf = null; }
      rmSync(dir, { recursive: true, force: true });
      done(buf);
    });
  });
}
