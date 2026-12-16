// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESIGNS, PALETTES, contrast, pickDesign, designScores, reportKey, reportDate, designedReport, shapeBody, wordsFor, textLanguage } from "../src/report-designs.ts";
import { lastDesign, reportHtml } from "../src/pdf.ts";

test("every text colour of every design, light and dark, is AA (4.5:1) on what it sits on", () => {
  for (const d of DESIGNS) for (const theme of ["light", "dark"] as const) {
    const p = PALETTES[d][theme];
    const pairs: [string, string, string][] = [
      ["text/bg", p.text, p.bg], ["text/surface", p.text, p.surface], ["muted/bg", p.muted, p.bg], ["muted/surface", p.muted, p.surface],
      ["accent/bg", p.accent, p.bg], ["accent/surface", p.accent, p.surface], ["link/bg", p.link, p.bg], ["link/surface", p.link, p.surface],
    ];
    for (const [name, [tagBg, tag]] of Object.entries({ ok: p.ok, warn: p.warn, bad: p.bad, info: p.info })) {
      pairs.push([`${name}/its tag`, tag, tagBg], [`${name}/bg`, tag, p.bg], [`${name}/surface`, tag, p.surface]);
    }
    for (const [name, fg, bg] of pairs) assert.ok(contrast(fg, bg) >= 4.5, `${d} ${theme} ${name}: ${contrast(fg, bg).toFixed(2)}`);
  }
});

test("the date and the page's own words are Portuguese, also with the language on \"system\"", () => {
  const nov14 = new Date("2026-11-14T12:00:00Z");
  assert.equal(reportDate(nov14, "pt-BR"), "14 de novembro de 2026");
  assert.equal(reportDate(nov14, "system"), "14 de novembro de 2026");
  assert.equal(reportDate(nov14, undefined), "14 de novembro de 2026");
  assert.equal(reportDate(nov14, "en"), "November 14, 2026");
  assert.equal(reportDate(nov14, "es-AR"), "14 de noviembre de 2026");
  // Late at night in São Paulo is already the next day in UTC: the date is the person's.
  assert.equal(reportDate(new Date("2026-11-15T01:30:00Z"), "pt-BR", "America/Sao_Paulo"), "14 de novembro de 2026");
  const memo = designedReport({ design: "memo", theme: "light", title: "T", body: "<p>x</p>", bot: "Luna", date: nov14, language: "system", fontFace: "", to: "Alex" });
  assert.match(memo, /<dt>Para<\/dt><dd>Alex<\/dd><dt>De<\/dt><dd>Luna<\/dd><dt>Data<\/dt><dd>14 de novembro de 2026<\/dd>/);
  assert.match(memo, /counter\(page\) " de " counter\(pages\)/);
  assert.doesNotMatch(memo, /November/);
  assert.equal(wordsFor("system").memo, "Memorando");
  // The page speaks the report's own language when it's clear.
  assert.equal(textLanguage("<p>A data está confirmada: o jogo sai na quinta e já tem pre-load para quem comprou. Isso não muda com o balanço, que também confirmou a data.</p>"), "pt-BR");
  assert.equal(textLanguage("<p>The date is confirmed and the pre-load is open for those who bought it. This is not going to change, and the studio has said that it is final.</p>"), "en");
  assert.equal(textLanguage("<p>ok</p>"), null);
});

test("each design is its own page: type, layout and cover differ, not just colours", () => {
  const body = `<p class="lead">x</p><h2>A</h2><div class="card"><h3>a</h3><p>b</p></div><div class="card"><h3>c</h3><p>d</p></div><table><tr><td>1</td></tr></table>`;
  const pages = DESIGNS.map((design) => designedReport({ design, theme: "light", title: "Título", body, bot: "Luna", date: new Date(), fontFace: "" }));
  assert.equal(new Set(pages.map((p) => /<header class="cover">[\s\S]*?<\/header>/.exec(p)![0].replace(/>[^<]*</g, "><"))).size, DESIGNS.length);
  assert.match(pages[0], /Charter/);                       // editorial: serif
  assert.match(pages[1], /class="facts"/);                 // dashboard: what it holds, in numbers
  assert.match(pages[2], /<dl>/);                          // memo: To / From / Date / Subject
  assert.match(pages[3], /border-left: 1\.4pt solid var\(--rule\)/);   // timeline: the rail
  assert.match(pages[4], /size: A4 landscape/);            // comparison: landscape
  const dark = designedReport({ design: "editorial", theme: "dark", title: "T", body, bot: "Luna", date: new Date(), fontFace: "" });
  assert.match(dark, /@page \{ background: #161513; \}/);  // no white frame around a dark page
  assert.match(dark, /<html lang="pt-BR" class="editorial dark">/);
});

test("cards in a row become one group, tables get a wrapper", () => {
  const out = shapeBody(`<h2>x</h2><div class="card"><h3>a</h3></div>\n<div class="card"><h3>b</h3></div><p>y</p><div class="card">c</div><table><tr><td>1</td></tr></table>`);
  assert.equal((out.match(/class="cards"/g) ?? []).length, 2);
  assert.match(out, /<div class="cards"><div class="card"><h3>a<\/h3><\/div>\n<div class="card"><h3>b<\/h3><\/div><\/div>/);
  assert.match(out, /<div class="table"><table>/);
});

test("the design fits the content and the project", () => {
  const cards = Array.from({ length: 6 }, (_, i) => `<div class="card"><h3>Item ${i}</h3><p>texto</p><p class="meta"><a href="https://x.com/${i}">fonte</a></p></div>`).join("");
  assert.equal(pickDesign({ title: "Radar de notícias GTA 6", html: `<p class="lead">${"a ".repeat(1500)}</p>${cards}` }), "editorial");
  assert.equal(pickDesign({ title: "Finanças de outubro", html: `<div class="stats"><div class="stat"><b>R$ 48 mil</b><span>entrou</span></div><div class="stat"><b>34%</b><span>sobra</span></div></div>` }), "dashboard");
  assert.equal(pickDesign({ title: "Trocar o editor da semana", html: "<p>Recomendo chamar o Bruno.</p><h2>Custo</h2><p>R$ 1.800.</p>" }), "memo");
  assert.equal(pickDesign({ title: "Semana do lançamento", html: `${"<p>" + "a ".repeat(900) + "</p>"}<h2>Segunda, 16/11</h2><p>x</p><h2>Terça, 17/11</h2><p>y</p><h2>Quarta, 18/11</h2><p>z</p>` }), "timeline");
  assert.equal(pickDesign({ title: "Microfones: qual escolher", html: `<p>${"a ".repeat(900)}</p><table><tr><th>Modelo</th><th>Preço</th><th>Conexão</th><th>Peso</th></tr></table>` }), "comparison");
  // The same plain notes lean to the project's own way: a finance server counts.
  const notes = { title: "Notas da semana", html: `<p>${"a ".repeat(1200)}</p><h2>Um</h2><p>b</p>` };
  assert.ok(designScores({ ...notes, project: "Finanças" }).dashboard > designScores(notes).dashboard);
});

test("the same report never gets the same design twice in a row", () => {
  const o = { title: "Radar GTA 6 · semana até 14/11/2026", html: `<p class="lead">x</p><div class="card"><h3>a</h3></div>` };
  const first = pickDesign(o);
  const second = pickDesign({ ...o, last: first });
  assert.notEqual(second, first);
  assert.notEqual(pickDesign({ ...o, last: second }), second);
  // Week to week the title changes its dates, not the report it is.
  assert.equal(reportKey("Radar GTA 6 · semana até 14/11/2026"), reportKey("Radar GTA 6 · semana até 21/11/2026"));
  assert.equal(reportKey("radar-gta6-2026-11-14"), reportKey("radar-gta6-2026-11-21"));
  assert.notEqual(reportKey("Finanças de outubro"), reportKey("Radar GTA 6"));
});

test("lastDesign reads the newest report with the same key in relatorios/", () => {
  const dir = mkdtempSync(join(tmpdir(), "rel-"));
  const page = (key: string, design: string) => reportHtml({ title: "T", html: "<p>x</p>", bot: "Luna", date: new Date(), design: design as never, key });
  writeFileSync(join(dir, "a.html"), page("radar-gta", "editorial"));
  writeFileSync(join(dir, "b.html"), page("radar-gta", "timeline"));
  writeFileSync(join(dir, "c.html"), page("financas-outubro", "dashboard"));
  const t = Date.now() / 1000;
  utimesSync(join(dir, "a.html"), t - 100, t - 100);
  utimesSync(join(dir, "b.html"), t - 10, t - 10);
  assert.equal(lastDesign(dir, "radar-gta"), "timeline");
  assert.equal(lastDesign(dir, "financas-outubro"), "dashboard");
  assert.equal(lastDesign(dir, "outro"), null);
  assert.equal(lastDesign(join(dir, "nao-existe"), "radar-gta"), null);
});
