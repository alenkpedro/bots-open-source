// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot, type Run } from "../src/store.ts";
// The app's light or dark look comes from this Mac's settings; tests don't read them.
process.env.BOTS_REPORT_THEME = "light";
import { makePdf, reportHtml, cleanBody, chromeBinary, printWithChrome } from "../src/pdf.ts";

function setup() {
  const ws = mkdtempSync(join(tmpdir(), "pdf-"));
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Claudio", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  return { ws, store, bot, run: { id: "r", conversation_id: conv.id, bot_id: bot.id } as Run };
}

test("the Bot's body loses what runs or loads by itself, keeps the rest", () => {
  const out = cleanBody(`<h2>Oi</h2><script>alert(1)</script><p onclick="x()">texto</p><a href="javascript:alert(1)">a</a><style>p{}</style><img src=x onerror=y>`);
  assert.doesNotMatch(out, /script|onclick|onerror|javascript:|<style/i);
  assert.match(out, /<h2>Oi<\/h2>/);
  assert.match(out, /<p>texto<\/p>/);
});

test("the page: the Bot and the date on top, the title escaped, Inter inside", () => {
  const html = reportHtml({ title: "Radar <do> Grok", subtitle: "Hoje", html: "<p class=\"lead\">x</p>", bot: "Claudio", date: new Date("2026-10-19T12:00:00Z"), design: "editorial" });
  assert.match(html, /<div class="masthead"><span>Claudio<\/span><span>19 de outubro de 2026<\/span><\/div>/);
  assert.match(html, /<h1>Radar &lt;do&gt; Grok<\/h1>/);
  assert.match(html, /font-family: Inter; src: url\(data:font\/ttf;base64,/);
});

test("make_pdf: printed, the PDF goes to the chat as a file in relatorios/", async () => {
  const { ws, store, bot, run } = setup();
  const out = await makePdf(store, run, bot, ws, { title: "Radar do Grok Bot", html: "<h2>Novidades</h2><p>x</p>" }, async (_h, pdf) => { writeFileSync(pdf, "%PDF-1.4 " + "x".repeat(2000)); return true; });
  assert.match(out, /Sent relatorios\/radar-do-grok-bot-\d{4}-\d{2}-\d{2}\.pdf/);
  const m = store.all("messages")[0];
  assert.equal(m.kind, "file");
  const f = store.get("files", String(m.payload.file_id))!;
  assert.equal(f.mime, "application/pdf");
  assert.ok(readFileSync(f.local_path, "utf8").startsWith("%PDF"));
});

test("make_pdf: the design and theme asked for, or the app's look; a file name with the date doesn't get it twice", async () => {
  const { ws, store, bot, run } = setup();
  const printed = async (_h: string, pdf: string) => { writeFileSync(pdf, "%PDF-1.4 " + "x".repeat(2000)); return true; };
  const day = new Date().toISOString().slice(0, 10);
  const out = await makePdf(store, run, bot, ws, { title: "Radar GTA 6", html: "<p>x</p>", file_name: `radar-gta6-${day}`, design: "timeline", theme: "dark" }, printed, () => "light");
  assert.match(out, new RegExp(`Sent relatorios/radar-gta6-${day}\\.pdf .*design timeline, dark theme`));
  const page = readFileSync(join(ws, "relatorios", `radar-gta6-${day}.html`), "utf8");
  assert.match(page, /class="timeline dark"/);
  assert.match(page, /content="key=radar-gta;design=timeline;theme=dark"/);
  // No theme: the app's; the same report again: another design than last time.
  const again = await makePdf(store, run, bot, ws, { title: "Radar GTA 6", html: "<p>x</p>", file_name: "radar-gta6-amanha" }, printed, () => "dark");
  assert.match(again, /dark theme/);
  assert.doesNotMatch(again, /design timeline/);
});

test("make_pdf: no browser to print, the HTML goes instead and the Bot says so", async () => {
  const { ws, store, bot, run } = setup();
  const out = await makePdf(store, run, bot, ws, { title: "Relatório", html: "<p>x</p>" }, async () => false);
  assert.match(out, /No browser could print/);
  const f = store.get("files", String(store.all("messages")[0].payload.file_id))!;
  assert.equal(f.mime, "text/html");
  assert.ok(existsSync(f.local_path));
  assert.match(await makePdf(store, run, bot, ws, { title: "", html: "x" }), /needs a title/);
});

test("with Chrome on this Mac, it really prints a PDF", { skip: !chromeBinary() }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-real-"));
  const page = join(dir, "r.html"), pdf = join(dir, "r.pdf");
  writeFileSync(page, reportHtml({ title: "Teste", html: "<h2>Seção</h2><p>Olá</p>", bot: "Claudio", date: new Date() }));
  assert.equal(await printWithChrome(chromeBinary()!, page, pdf), true);
  assert.ok(readFileSync(pdf).subarray(0, 4).toString() === "%PDF");
});
