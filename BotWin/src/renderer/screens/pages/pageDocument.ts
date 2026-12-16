// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The page's document (BotKitUI Pages.swift PageDocument): the cover (Bot · date, title) over the Bot's body, in
// pdf.ts's design on screen, so Exportar PDF comes out like the screen. The body is the same simple HTML as
// make_pdf, with botd's ids on each block (data-b) and data-changed on the blocks its last update touched.
// Pure (no DOM): the screens give it the colours. Shown in a sandboxed iframe whose CSP lets nothing load from
// outside (the Mac's content blocker); the bridge talks to the app with postMessage instead of WebKit's handlers.
import type { PageInfo } from "../../lib/pages.ts";
import { CHARTS_CSS, renderBars, renderCharts } from "./pageCharts.ts";

export type PageMode = "read" | "edit" | "thumb" | "print";

/** Nothing from outside loads in a page (Tati): no network at all, only what's inline. */
export const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";

/** What the Bot wrote, without anything that runs or loads by itself (botd cleans it too: this is the second lock). */
export function cleanPage(html: string): string {
  // The Bot's <style> and live pieces (botd pages.ts cleanPage) stay: set aside while the rest is cleaned.
  const kept: string[] = [];
  const keep = (piece: string) => `\u0000${kept.push(piece) - 1}\u0000`;
  let s = html.replace(/\u0000/g, "")
    .replace(/<figure\b[^>]*\bdata-live\b[^>]*>\s*<template\b[^>]*>[\s\S]*?<\/template\s*>\s*<\/figure\s*>/gi, keep)
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, (style) => keep(cleanCss(style)));
  const rules: Array<[RegExp, string]> = [
    [/<\s*(script|style|iframe|object|embed)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, ""],
    [/<\s*\/?\s*(script|style|iframe|object|embed|link|meta|base)\b[^>]*>/gi, ""],
    [/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ""],
    [/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "$1=\"#\""],
  ];
  for (const [re, to] of rules) s = s.replace(re, to);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)] ?? "");
}

/** The second lock on the Bot's CSS (botd pages.ts cleanCss): nothing it names loads from outside. */
export function cleanCss(css: string): string {
  return css.replace(/@import\b[^;]*;?/gi, "")
    .replace(/url\(\s*(?!["']?\s*data:)[^)]*\)/gi, "none")
    .replace(/(["'])\s*(https?:|\/\/|ftp:)[^"']*\1/gi, "$1$1")
    .replace(/expression\s*\(|-moz-binding|behavior\s*:/gi, "");
}

/** The body as it shows: cleaned, its charts drawn and its bars measured. `locked`: in Editar the drawings can't be typed into. */
export const pageBody = (html: string, locked = false) => renderBars(renderCharts(cleanPage(html), locked));

/** The page's colours as CSS variables (the app's theme, not the system's: a light app on a dark PC kept a dark canvas under dark text). */
export type PageColors = { text: string; muted: string; subtle: string; surface: string; surface2: string; border: string; success: string; accent: string };
export function pageVars(c: PageColors, dark: boolean): string {
  return `--text: ${c.text}; --muted: ${c.muted}; --subtle: ${c.subtle}; --surface: ${c.surface}; --surface2: ${c.surface2}; --border: ${c.border}; `
    + `--success: ${c.success}; --accent: ${c.accent}; color-scheme: ${dark ? "dark" : "light"};`;
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** "25 de out de 2026" (the Mac's pt_BR date without the abbreviation's dot). */
export const coverDate = (d: Date) => `${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}`;

export const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The whole page. `thumbScale`: the card's picture is drawn at this many pixels per point (the card shows the top
 * of the page at half size; a 2× picture stays sharp on a 2× screen).
 */
export function pageDocument(page: PageInfo, mode: PageMode, vars: string, thumbScale = 1): string {
  const by = [page.bot, coverDate(new Date(page.updatedAt))].join(" · ");
  const extra = mode === "thumb" ? thumbCSS(thumbScale) : mode === "print" ? PRINT_CSS : "";
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">
<style>
:root { ${vars} }
${PAGE_CSS}
${CHARTS_CSS}
${LIVE_CSS}
${extra}
</style></head><body class="${mode === "edit" ? "editing" : ""}">
<div class="page"><header class="cover"><div class="by"><span class="dot"></span>${escapeText(by)}</div>
<h1>${escapeText(page.title)}</h1></header>
<main${mode === "edit" ? ` contenteditable="true"` : ""}>${pageBody(page.html, mode === "edit")}</main></div>
${mode === "thumb" || mode === "print" ? "" : pageScript(mode === "edit")}
</body></html>`;
}

/**
 * The live pieces (a frame of their own) and the team's blocks the app fills (data-team; Pages.swift liveCSS). Before
 * the script runs (the card's picture, the PDF), each shows what it is in a quiet box.
 */
const LIVE_CSS = `
figure[data-live] { margin: 0 0 18px; }
figure[data-live] > iframe { display: block; width: 100%; border: 0; border-radius: 12px; background: transparent; }
figure[data-live]:not(.on), section[data-team]:empty { min-height: 72px; border: 1px dashed var(--border); border-radius: 12px; margin: 0 0 18px;
  display: grid; place-items: center; color: var(--muted); font-size: 12px; }
figure[data-live]:not(.on)::before { content: "Animação ao vivo no app"; }
section[data-team]:empty::before { content: "Equipe ao vivo no app"; }
section[data-team] { margin: 0 0 20px; }
.team-title { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; margin: 0 0 8px; }
.team-list { display: flex; flex-direction: column; gap: 2px; }
.team-item { display: grid; grid-template-columns: 10px 1fr auto; gap: 4px 10px; align-items: baseline; padding: 7px 8px; border-radius: 8px; font-size: 14px; }
.team-item[data-chat] { cursor: pointer; } .team-item[data-chat]:hover { background: var(--surface); }
.team-item .dot { width: 8px; height: 8px; border-radius: 3px; align-self: center; }
.team-item b { font-weight: 600; margin-right: 6px; }
.team-item .when { font-size: 12px; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.team-item .doing { color: var(--muted); }
.team-empty { font-size: 13px; color: var(--muted); padding: 6px 8px; }
.team-heat { display: grid; gap: 3px; align-items: center; font-size: 12px; overflow-x: auto; }
.team-heat .name { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 8px; }
.team-heat .cell { height: 16px; border-radius: 4px; background: var(--surface2); }
.team-heat .day { font-size: 10px; color: var(--muted); text-align: center; }
`;

/** pdf.ts's scale, on screen (Iago): title 30/650, lead 17 muted, section 19/620, text 15/1.6, 720 wide at most. Change marks: success at 10% and a 3 px bar. */
const PAGE_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; background: transparent; color: var(--text); }
body { font-family: Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; font-size: 15px; line-height: 1.6;
  letter-spacing: -0.005em; font-feature-settings: "cv11", "ss01"; }
.page { max-width: 720px; margin: 0 auto; padding: 28px 32px 120px; }
.by { display: flex; align-items: center; gap: 8px; font-size: 11px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.dot { width: 9px; height: 9px; border-radius: 3px; background: var(--accent); }
h1 { font-size: 30px; line-height: 1.15; font-weight: 650; letter-spacing: -0.02em; margin: 10px 0 6px; }
main > p.lead:first-child, p.lead, .subtitle { font-size: 17px; line-height: 1.5; color: var(--muted); margin: 0 0 20px; }
h2 { font-size: 19px; font-weight: 620; letter-spacing: -0.01em; margin: 28px 0 10px; }
h3 { font-size: 16px; font-weight: 600; margin: 18px 0 6px; }
p { margin: 0 0 12px; }
ul, ol { margin: 0 0 14px; padding-left: 22px; }
li { margin: 0 0 6px; }
a { color: var(--accent); text-decoration: none; }
strong, b { font-weight: 620; }
blockquote { margin: 0 0 14px; padding: 10px 14px; border-left: 3px solid var(--border); background: var(--surface); border-radius: 0 8px 8px 0; }
table { width: 100%; border-collapse: collapse; margin: 0 0 16px; font-size: 0.93em; }
th { text-align: left; font-weight: 600; color: var(--muted); font-size: 0.8em; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1.5px solid var(--border); padding: 6px 8px; }
td { border-bottom: 1px solid var(--border); padding: 7px 8px; vertical-align: top; }
.card { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px 4px; margin: 0 0 12px; }
.card h3 { margin-top: 0; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin: 0 0 16px; }
.grid .card { margin: 0; }
.meta { font-size: 0.87em; color: var(--muted); }
.tag { display: inline-block; font-size: 0.75em; font-weight: 600; padding: 1px 8px; border-radius: 99px; background: var(--surface2); color: var(--muted); margin-right: 4px; }
hr { border: 0; border-top: 1px solid var(--border); margin: 20px 0; }
code { font: 0.87em "Cascadia Mono", Consolas, ui-monospace, monospace; background: var(--surface); padding: 1px 4px; border-radius: 4px; }
img { max-width: 100%; }
[data-changed] { background: color-mix(in srgb, var(--success) 10%, transparent); box-shadow: inset 3px 0 0 var(--success);
  border-radius: 4px; padding: 4px 10px; margin-left: -10px; margin-right: -10px; transition: background .6s, box-shadow .6s; }
[data-changed].seen { background: transparent; box-shadow: none; }
/* The selected passage keeps its colour while the bar has the keyboard, and the Bot's words come into a mark. */
::selection, ::highlight(bots-pick) { background-color: color-mix(in srgb, var(--accent) 30%, transparent); }
.bots-rw { background: color-mix(in srgb, var(--accent) 20%, transparent); border-radius: 3px; -webkit-box-decoration-break: clone; box-decoration-break: clone;
  transition: background-color .32s cubic-bezier(.22,1,.36,1); }
.bots-rw.going { background: color-mix(in srgb, var(--accent) 12%, transparent); }
main[contenteditable] { outline: none; }
main[contenteditable] > *:focus-within, main[contenteditable] > .here { box-shadow: 0 0 0 1.5px var(--accent); border-radius: 6px; }
#bar { position: absolute; display: none; gap: 2px; padding: 3px; border-radius: 8px; background: var(--surface2); border: 1px solid var(--border);
  box-shadow: 0 4px 14px rgba(0,0,0,.18); z-index: 9; }
#bar button { all: unset; width: 26px; height: 24px; display: grid; place-items: center; border-radius: 5px; font: 600 12px Inter, "Segoe UI", system-ui; color: var(--text); cursor: default; }
#bar button:hover { background: var(--surface); }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 18px 24px; margin: 8px 0 26px; }
.stat b, .stat strong { display: block; font-size: 30px; font-weight: 650; letter-spacing: -0.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
.stat span { display: block; font-size: 12.5px; color: var(--muted); margin-top: 5px; }
.stat em { display: block; font-style: normal; font-size: 12px; font-weight: 600; margin-top: 3px; color: var(--muted); }
.stat em.up { color: var(--success); } .stat em.down { color: #E5484D; } .stat em.warn { color: #D9822B; }
.grid { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.card { border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px 6px; background: color-mix(in srgb, var(--surface) 55%, transparent); }
.card h3 { font-size: 15px; margin: 0 0 6px; }
.card p { color: var(--muted); font-size: 0.94em; }
/* The value's column has a fixed width, so every track starts and ends in the same place and the lengths compare. */
ul.bars { list-style: none; padding: 0; margin: 4px 0 20px; }
ul.bars li { display: grid; grid-template-columns: minmax(110px, 30%) 1fr 8.5em; align-items: center; gap: 12px; margin: 0; padding: 7px 0; font-size: 14px; }
ul.bars li::after { content: ""; grid-column: 2; grid-row: 1; height: 7px; border-radius: 4px;
  background: linear-gradient(var(--accent), var(--accent)) left / calc(var(--v, 0) * 100%) 100% no-repeat, var(--surface2); }
ul.bars li > b, ul.bars li > strong { grid-column: 3; font-weight: 500; font-size: 13px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
ul.bars li > span { grid-column: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tabbar { display: flex; gap: 18px; border-bottom: 1px solid var(--border); margin: 4px 0 14px; }
.tabbar button { all: unset; font: 500 13px Inter, "Segoe UI", system-ui, sans-serif; color: var(--muted); padding: 7px 0; cursor: default; }
.tabbar button.on { color: var(--text); box-shadow: inset 0 -2px 0 var(--accent); }
.tabs.ready > section { display: none; } .tabs.ready > section.on { display: block; }
.tabs:not(.ready) > section[data-tab]::before { content: attr(data-tab); display: block; font-size: 11px; font-weight: 600; color: var(--muted);
  text-transform: uppercase; letter-spacing: 0.05em; margin: 14px 0 6px; }
table { border: 1px solid var(--border); border-radius: 12px; border-collapse: separate; border-spacing: 0; overflow: hidden; }
th { background: color-mix(in srgb, var(--surface) 70%, transparent); border-bottom: 1px solid var(--border); padding: 8px 10px; }
td { padding: 8px 10px; } tr:last-child td { border-bottom: 0; }
.sources { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12px; color: var(--muted); margin: 0 0 18px; }
.sources a, .sources span { display: inline-block; padding: 2px 10px; border-radius: 99px; background: var(--surface2); color: var(--muted); }
`;

/**
 * The card's picture: the top of the page at half size, nothing to touch. The opening paragraph stays out and the
 * numbers' labels at most two lines, so the numbers fit whole (they were cut mid-line; design review, 28/10).
 */
const thumbCSS = (scale: number) => `
html { zoom: ${0.5 * scale}; overflow: hidden; } body { overflow: hidden; } .page { padding: 22px 26px; max-width: none; }
[data-changed] { background: none; box-shadow: none; }
main > p.lead:first-child, .subtitle { display: none; }
.stats { margin-top: 4px; gap: 14px 14px; }
.stat span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.stat em { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

/** Exportar PDF: the page as on screen, without the marks, on white. */
const PRINT_CSS = `
html, body { background: #FFFFFF; } .page { max-width: none; padding: 36px 44px; }
[data-changed] { background: none; box-shadow: none; padding: 0; margin-left: 0; margin-right: 0; }
`;

/**
 * The bridge: links go to the app, change marks fade once you've scrolled past them, and in Editar the little bar
 * (bold, italic, heading, list, link) and saving after 2 s still. Messages to the app: { page: 1, link | dirty | save |
 * askLink | selection | spot | esc }; from it: { page: 1, cmd, url? } / { page: 1, apply } / { page: 1, flush } /
 * { page: 1, assist: "begin" | "stream" | "done" | "keep" | "discard" | "clear", text? } (the bar under a passage).
 */
export function pageScript(edit: boolean): string {
  return `<script>
(function () {
  var post = function (m) { m.page = 1; try { parent.postMessage(m, '*'); } catch (e) {} };
  var main = document.querySelector('main'), editing = ${edit ? "true" : "false"};
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    if (!editing) post({ link: a.href });
  });
  // A mark is seen once it was on screen and scrolled off the top.
  var shown = new Set();
  var io = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (e.isIntersecting) shown.add(e.target);
      else if (shown.has(e.target) && e.boundingClientRect.top < 0) e.target.classList.add('seen');
    });
  });
  document.querySelectorAll('[data-changed]').forEach(function (el) { io.observe(el); });
  function html() {
    var c = main.cloneNode(true), ids = {};
    c.querySelectorAll('[data-changed]').forEach(function (el) { el.removeAttribute('data-changed'); el.classList.remove('seen'); });
    c.querySelectorAll('.here').forEach(function (el) { el.classList.remove('here'); });
    // A chart goes back to its data (the app draws it again): the Bot reads numbers, not drawings.
    c.querySelectorAll('figure[data-chart]').forEach(function (el) { el.innerHTML = ''; el.classList.remove('chart'); el.removeAttribute('contenteditable'); });
    // The bars' lengths are the app's (from data-value), not the page's.
    c.querySelectorAll('ul.bars > li').forEach(function (el) { el.style.removeProperty('--v'); if (!el.getAttribute('style')) el.removeAttribute('style'); });
    c.querySelectorAll('.tabbar').forEach(function (el) { el.remove(); });
    // Live pieces and the team's blocks go back to what the Bot wrote: the app draws them again.
    c.querySelectorAll('figure[data-live]').forEach(function (el) { el.querySelectorAll('iframe').forEach(function (f) { f.remove(); }); el.classList.remove('on'); el.removeAttribute('contenteditable'); });
    c.querySelectorAll('section[data-team]').forEach(function (el) { el.innerHTML = ''; el.removeAttribute('contenteditable'); });
    c.querySelectorAll('.tabs').forEach(function (el) { el.classList.remove('ready'); });
    c.querySelectorAll('section.on').forEach(function (el) { el.classList.remove('on'); });
    // Enter copies the paragraph with its id: the copy gets a new one from botd.
    c.querySelectorAll('[data-b]').forEach(function (el) {
      var id = el.getAttribute('data-b');
      if (ids[id]) el.removeAttribute('data-b'); else ids[id] = 1;
    });
    c.querySelectorAll('[class=""]').forEach(function (el) { el.removeAttribute('class'); });
    return c.innerHTML;
  }
  // The link's address is asked by the app (an iframe has no prompt): the selection waits for it.
  var held = null;
  function cmd(name, url) {
    main.focus();
    if (name === 'bold' || name === 'italic') document.execCommand(name);
    else if (name === 'heading') {
      var b = block(); document.execCommand('formatBlock', false, b && b.tagName === 'H2' ? 'p' : 'h2');
    } else if (name === 'list') document.execCommand('insertUnorderedList');
    else if (name === 'link') {
      if (url === undefined) { var s = window.getSelection(); held = s.rangeCount ? s.getRangeAt(0).cloneRange() : null; post({ askLink: true }); return; }
      if (held) { var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(held); held = null; }
      if (url && !/^\\s*javascript:/i.test(url)) document.execCommand('createLink', false, url);
    }
    changed();
  }
  function block() {
    var s = window.getSelection(); if (!s.rangeCount) return null;
    var n = s.anchorNode; while (n && n.parentNode !== main) n = n.parentNode;
    return n && n.nodeType === 1 ? n : null;
  }
  var timer = null;
  function changed() { post({ dirty: true }); clearTimeout(timer); timer = setTimeout(save, 2000); }
  function save() { clearTimeout(timer); timer = null; touched.clear(); post({ save: html() }); }
  // Editing together: the blocks you typed in (by their data-b) are yours until you save; the Bot's new version
  // comes into every other block live, marked, without moving your cursor.
  var touched = new Set();
  function plain(el) { var c = el.cloneNode(true); c.removeAttribute('data-changed'); c.classList.remove('seen'); c.classList.remove('here'); if (!c.getAttribute('class')) c.removeAttribute('class'); return c.outerHTML; }
  function apply(incoming) {
    var t = document.createElement('div'); t.innerHTML = incoming;
    var here = {}; Array.prototype.forEach.call(main.children, function (el) { var id = el.getAttribute('data-b'); if (id) here[id] = el; });
    var cur = block(), seen = {}, prev = null;
    Array.prototype.forEach.call(t.children, function (n) {
      var id = n.getAttribute('data-b'); if (!id) return;
      seen[id] = 1;
      var el = here[id];
      if (el) {
        if (!touched.has(id) && el !== cur && plain(el) !== plain(n)) {
          var c = n.cloneNode(true); c.setAttribute('data-changed', ''); el.replaceWith(c); el = c; io.observe(c);
        }
      } else {
        var c = n.cloneNode(true); c.setAttribute('data-changed', '');
        if (prev && prev.parentNode === main) prev.after(c); else main.insertBefore(c, main.firstChild);
        el = c; io.observe(c);
      }
      prev = el;
    });
    Object.keys(here).forEach(function (id) { if (!seen[id] && !touched.has(id) && here[id] !== cur) here[id].remove(); });
  }
  // Ctrl+F (Grok Bot 0.70.2, Alex 26/10): the app's find bar asks; the next (or previous) place is selected, wrapping around.
  var find = function (text, back) {
    var sel = window.getSelection();
    if (!text) { if (sel) sel.removeAllRanges(); post({ found: false, count: 0 }); return; }
    var hay = (document.body.innerText || '').toLowerCase(), needle = text.toLowerCase(), count = 0, at = hay.indexOf(needle);
    while (at >= 0 && count < 999) { count++; at = hay.indexOf(needle, at + needle.length); }
    var found = count > 0 && window.find(text, false, !!back, true, false, false, false);
    post({ found: found, count: count });
  };
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); post({ findKey: 1 }); }
    // The bar under a passage lives in the app: Esc here is its Esc (stop, or close it).
    if (e.key === 'Escape' && !editing && (pick || job)) { e.preventDefault(); post({ esc: 1 }); }
  });
  // Live pieces: each in a frame of its own (no network, nothing of the page or the app), the team passed in.
  var team = null, names = ['--text', '--muted', '--subtle', '--surface', '--surface2', '--border', '--success', '--accent'];
  var csp = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";
  function liveDoc(code) {
    var cs = getComputedStyle(document.documentElement), vars = names.map(function (n) { return n + ':' + cs.getPropertyValue(n); }).join(';');
    return '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
      '<style>:root{' + vars + ';color-scheme:' + cs.getPropertyValue('color-scheme') + '}html,body{margin:0;background:transparent;color:var(--text);font:14px/1.4 -apple-system,system-ui,sans-serif}</style>' +
      '<script>window.bots={team:null,_f:[],onTeam:function(f){this._f.push(f);if(this.team)f(this.team);}};' +
      'addEventListener("message",function(e){if(e.source!==parent||!e.data||!e.data.botsTeam)return;bots.team=e.data.botsTeam;bots._f.forEach(function(f){try{f(bots.team)}catch(x){}})});</scr' + 'ipt>' +
      '</head><body>' + code + '</body></html>';
  }
  function mountLive(root) {
    (root || document).querySelectorAll('figure[data-live]').forEach(function (fig) {
      var t = fig.querySelector('template');
      if (!t || fig.querySelector('iframe')) return;
      var f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.style.height = (parseInt(fig.getAttribute('data-height'), 10) || 360) + 'px';
      f.srcdoc = liveDoc(t.content.children.length ? t.innerHTML : t.content.textContent);  // botd sends it as text; markup too, just in case
      f.addEventListener('load', function () { if (team) f.contentWindow.postMessage({ botsTeam: team.bots }, '*'); });
      fig.setAttribute('contenteditable', 'false');
      fig.appendChild(f); fig.classList.add('on');
    });
  }
  function esc(t) { var d = document.createElement('div'); d.textContent = t == null ? '' : String(t); return d.innerHTML; }
  var titles = { waiting: 'Esperando você', finished: 'Terminadas', routines: 'Próximas rotinas', heatmap: 'Tarefas por dia', now: 'Agora' };
  var states = { working: 'trabalhando', waiting: 'esperando você', queued: 'na fila', paused: 'pausado', free: 'livre' };
  var empty = { waiting: 'Nada esperando você.', finished: 'Nenhuma tarefa terminada ainda.', routines: 'Nenhuma rotina marcada.', heatmap: 'Nenhuma tarefa terminada nesses dias.', now: 'Nenhum Bot.' };
  function row(i) {
    return '<div class="team-item"' + (i.chat ? ' data-chat="' + esc(i.chat) + '"' : '') + '><span class="dot" style="background:' + esc(i.color) + '"></span>' +
      '<span><b>' + esc(i.bot) + '</b>' + esc(i.text) + '</span><span class="when">' + esc(i.when) + '</span></div>';
  }
  function teamBlock(kind) {
    var t = team, inner = '';
    if (kind === 'now') inner = t.bots.map(function (b) { return row({ bot: b.name, color: b.color, text: b.doing ? b.doing : '', when: states[b.state] || b.state }); }).join('');
    else if (kind === 'heatmap') {
      var max = 1; t.heat.forEach(function (h) { h.counts.forEach(function (n) { if (n > max) max = n; }); });
      if (t.heat.length) {
        inner = '<div class="team-heat" style="grid-template-columns:minmax(60px,140px) repeat(' + t.days.length + ',minmax(14px,1fr))"><span></span>' +
          t.days.map(function (d, i) { return '<span class="day">' + (i % 2 === t.days.length % 2 ? '' : esc(d)) + '</span>'; }).join('') +
          t.heat.map(function (h) {
            return '<span class="name">' + esc(h.bot) + '</span>' + h.counts.map(function (n, i) {
              return '<span class="cell" title="' + esc(h.bot + ' · ' + t.days[i] + ': ' + n) + '"' + (n ? ' style="background:color-mix(in srgb,' + esc(h.color) + ' ' + Math.round(25 + 75 * n / max) + '%,transparent)"' : '') + '></span>';
            }).join('');
          }).join('') + '</div>';
      }
    } else inner = (t[kind] || []).map(row).join('');
    return '<div class="team-title">' + titles[kind] + '</div>' + (inner ? (kind === 'heatmap' ? inner : '<div class="team-list">' + inner + '</div>') : '<div class="team-empty">' + empty[kind] + '</div>');
  }
  function paintTeam() {
    if (!team) return;
    document.querySelectorAll('section[data-team]').forEach(function (sec) {
      var kind = sec.getAttribute('data-team');
      if (!titles[kind]) return;
      sec.setAttribute('contenteditable', 'false');
      sec.innerHTML = teamBlock(kind);
    });
    document.querySelectorAll('figure[data-live] > iframe').forEach(function (f) { try { f.contentWindow.postMessage({ botsTeam: team.bots }, '*'); } catch (e) {} });
  }
  document.addEventListener('click', function (e) {
    var it = !editing && e.target.closest && e.target.closest('.team-item[data-chat]');
    if (it) post({ chat: it.getAttribute('data-chat') });
  });
  mountLive();
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== parent || !d || d.page !== 1) return;
    if (typeof d.find === 'string') find(d.find, d.back);
    else if (typeof d.cmd === 'string' && editing) cmd(d.cmd, d.url);
    else if (typeof d.apply === 'string' && editing) { apply(d.apply); mountLive(); paintTeam(); }
    else if (d.team) { team = d.team; paintTeam(); }
    else if (d.flush && timer) save();
    else if (typeof d.assist === 'string' && !editing && assist[d.assist]) assist[d.assist](d.text);
  });
  // Tabs, when reading: a bar over the sections, the first one shown (editing shows them all, labelled).
  if (!editing) document.querySelectorAll('.tabs').forEach(function (t) {
    var parts = Array.prototype.filter.call(t.children, function (c) { return c.tagName === 'SECTION'; });
    if (parts.length < 2) return;
    var bar = document.createElement('div'); bar.className = 'tabbar';
    parts.forEach(function (sec, i) {
      var b = document.createElement('button'); b.textContent = sec.getAttribute('data-tab') || ('Parte ' + (i + 1));
      b.addEventListener('click', function () {
        parts.forEach(function (x, k) { x.classList.toggle('on', k === i); bar.children[k].classList.toggle('on', k === i); });
      });
      bar.appendChild(b);
    });
    t.insertBefore(bar, t.firstChild); t.classList.add('ready');
    parts[0].classList.add('on'); bar.children[0].classList.add('on');
  });
  // The bar under a selected passage (SelectionBar.swift), while reading: where the passage is (so the bar sits
  // under its last line and follows it), and the passage changed in place as the Bot writes, marked, then kept
  // (saved as your edit) or put back. One block at a time: a passage across blocks has no single place to go back into.
  var pick = null, job = null, pressing = false, picking = null, hl = !!(window.CSS && CSS.highlights && window.Highlight);
  function topOf(n) { while (n && n.parentNode !== main) n = n.parentNode; return n && n.nodeType === 1 ? n : null; }
  function spot() {
    var r = job ? job.mark : pick && pick.range;
    if (!r) return null;
    var rs = Array.prototype.filter.call(r.getClientRects(), function (x) { return x.width > 0 || x.height > 0; });
    if (!rs.length) return null;
    var b = r.getBoundingClientRect(), last = rs[rs.length - 1];
    return { x: b.left, y: b.top, w: b.width, h: b.height, bottom: last.bottom };
  }
  function paint() {
    if (!hl) return;
    if (pick && !job) CSS.highlights.set('bots-pick', new Highlight(pick.range)); else CSS.highlights.delete('bots-pick');
  }
  function picked() { return pick ? { text: pick.text || pick.range.toString(), paragraph: (pick.block.innerText || '').slice(0, 6000), spot: spot() } : null; }
  function choose() {
    picking = null;
    if (job || pressing) return;
    var s = window.getSelection();
    var r = s.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : null;
    // The bar's field took the keyboard: the page lost focus, not the passage.
    if (!r && !document.hasFocus()) return;
    var b = r && topOf(r.startContainer), text = r ? s.toString() : '';
    if (!r || !b || b !== topOf(r.endContainer) || !text.trim() ||
        (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentNode).closest('figure, section[data-team], .tabbar')) {
      if (pick) { pick = null; paint(); post({ selection: false }); }
      return;
    }
    pick = { range: r.cloneRange(), block: b, text: text };
    paint();
    post({ selection: picked() });
  }
  var moving = false;
  function follow() {
    if (moving) return; moving = true;
    requestAnimationFrame(function () { moving = false; var s = spot(); if (s) post({ spot: s }); });
  }
  if (!editing) {
    // Only once the mouse lets go (dragging, the bar would chase the pointer).
    document.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse' && e.button === 0) pressing = true; });
    document.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') return; pressing = false; clearTimeout(picking); picking = setTimeout(choose, 10); });
    document.addEventListener('mouseup', function () { if (pressing) return; clearTimeout(picking); picking = setTimeout(choose, 10); });
    document.addEventListener('selectionchange', function () { clearTimeout(picking); picking = setTimeout(choose, 220); });
    window.addEventListener('scroll', follow, { passive: true });
    window.addEventListener('resize', follow);
  }
  var assist = {
    begin: function () {
      if (job || !pick) return;
      var r = pick.range, mark = document.createElement('span'), old = r.extractContents();
      mark.className = 'bots-rw going';
      mark.appendChild(old.cloneNode(true));
      r.insertNode(mark);
      job = { mark: mark, old: old, block: pick.block };
      pick = null; paint();
      window.getSelection().removeAllRanges();
    },
    stream: function (t) { if (!job || typeof t !== 'string') return; job.mark.textContent = t; follow(); },
    done: function () { if (job) job.mark.classList.remove('going'); follow(); },
    keep: function () {
      if (!job) return;
      job.mark.replaceWith(document.createTextNode(job.mark.textContent));
      job.block.normalize(); job = null;
      post({ save: html() });
    },
    // What was there goes back, selected again (so "Tentar de novo" has its passage).
    discard: function () {
      if (!job) return;
      var first = job.old.firstChild, last = job.old.lastChild, block = job.block;
      job.mark.replaceWith(job.old); job = null;
      if (first) { var r = document.createRange(); r.setStartBefore(first); r.setEndAfter(last); pick = { range: r, block: block }; }
      paint(); follow();
    },
    clear: function () { assist.discard(); pick = null; paint(); window.getSelection().removeAllRanges(); }
  };
  if (!editing) return;
  var bar = document.createElement('div'); bar.id = 'bar'; bar.setAttribute('contenteditable', 'false');
  [['bold', '<b>B</b>', 'Negrito'], ['italic', '<i>I</i>', 'Itálico'], ['heading', 'H', 'Título'], ['list', '•', 'Lista'], ['link', '🔗', 'Link']].forEach(function (b) {
    var x = document.createElement('button'); x.innerHTML = b[1]; x.title = b[2];
    x.addEventListener('mousedown', function (e) { e.preventDefault(); cmd(b[0]); });
    bar.appendChild(x);
  });
  document.body.appendChild(bar);
  var last = null;
  document.addEventListener('selectionchange', function () {
    var b = block();
    if (last && last !== b) last.classList.remove('here');
    last = b;
    if (!b) { bar.style.display = 'none'; return; }
    b.classList.add('here');
    var r = b.getBoundingClientRect();
    bar.style.display = 'flex';
    bar.style.left = (r.left + window.scrollX + Math.max(0, r.width / 2 - 70)) + 'px';
    bar.style.top = (r.top + window.scrollY - 34) + 'px';
  });
  main.addEventListener('input', function () {
    var b = block(); if (b && b.getAttribute('data-b')) touched.add(b.getAttribute('data-b'));
    changed();
  });
  window.addEventListener('blur', function () { if (timer) save(); });
  main.focus();
})();
</script>`;
}
