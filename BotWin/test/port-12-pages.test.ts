// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 1.2 page screens' pure parts, against the Mac's (BotKitUI PagesTests.swift: PageDocument, PageCharts) and
// CompareClips.swift. Same vectors where they exist. No network, no .env.local.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPage, pageDocument, pageVars, coverDate } from "../src/renderer/screens/pages/pageDocument.ts";
import { renderCharts, renderBars, niceMax, niceStep, chartNumber } from "../src/renderer/screens/pages/pageCharts.ts";
import { compareVideo, compareAspect, arrangementLabel, changeAsked, changeMessage, compareBoxHeight } from "../src/renderer/lib/pagesExtra.ts";
import type { PageInfo } from "../src/renderer/lib/pages.ts";

const page: PageInfo = {
  id: "p1", title: "Canal Exemplo: semana 43", bot: "Rafa", botSeed: "rafa", version: 4, updatedAt: new Date(1_800_000_000_000).toISOString(),
  routine: null, html: `<p class="lead" data-b="a">4 episódios</p><p data-b="b" data-changed>O EP 216 está atrasado</p>`, state: { kind: "ready" }, byYou: false,
};

test("page: the body loses what runs (pageBodyLosesWhatRuns)", () => {
  const out = cleanPage(`<p onclick="x()">oi</p><script>alert(1)</script><a href="javascript:x()">l</a><iframe src="https://a"></iframe><style>p{}</style>`);
  // The Bot's <style> stays now (each page with its own look, 29/10); what runs still goes.
  assert.equal(out, `<p>oi</p><a href="#">l</a><style>p{}</style>`);
});

test("page: its own look and live pieces stay, nothing from outside (pageKeepsItsLookAndLivePieces)", () => {
  const live = `<figure data-b="a1" data-live data-height="300"><template>&lt;script&gt;el.onclick = go; x = "https://a";&lt;/script&gt;</template></figure>`;
  const out = cleanPage(`<style>@import url(https://a/f.css); body{background:url("https://a/b.png") #000;font:ui-serif}</style>` + live + `<p onclick="x()">oi</p>`);
  assert.ok(out.includes(live), "the live piece's code stays as the Bot wrote it");
  assert.ok(out.includes("font:ui-serif"));
  assert.ok(!out.includes("@import") && !out.includes("https://a/b.png") && !out.includes("https://a/f.css"));
  assert.ok(out.endsWith("<p>oi</p>"));
  const page = { id: "p", title: "T", bot: "Rafa", botSeed: "x", version: 1, updatedAt: new Date().toISOString(), html: live + `<section data-team="waiting"></section>` } as unknown as PageInfo;
  const read = pageDocument(page, "read", "");
  assert.ok(read.includes("allow-scripts") && read.includes("mountLive") && read.includes("paintTeam"));
  const thumb = pageDocument(page, "thumb", "");
  assert.ok(!thumb.includes("<script") && thumb.includes("Animação ao vivo no app") && thumb.includes("Equipe ao vivo no app"));
});

test("page: reads with its cover and marks; edits in place; the picture has no script", () => {
  const read = pageDocument(page, "read", "");
  assert.ok(read.includes("<h1>Canal Exemplo: semana 43</h1>"));
  assert.ok(read.includes("data-changed"));
  assert.ok(!read.includes("<main contenteditable"));
  assert.ok(read.includes("parent.postMessage"));
  assert.ok(read.includes("max-width: 720px"));
  assert.ok(read.includes("default-src 'none'"), "nothing loads from outside");
  assert.ok(pageDocument(page, "edit", "").includes(`<main contenteditable="true">`));
  const thumb = pageDocument(page, "thumb", "");
  assert.ok(!thumb.includes("<script>"));
  assert.ok(thumb.includes("zoom: 0.5"));
  assert.ok(pageDocument(page, "thumb", "", 2).includes("zoom: 1;"), "a 2× picture lays out the same page");
  assert.ok(!pageDocument(page, "print", "").includes("<script>"));
  // The cover is escaped.
  assert.ok(pageDocument({ ...page, title: "<b>x</b>" }, "read", "").includes("<h1>&lt;b&gt;x&lt;/b&gt;</h1>"));
  assert.equal(coverDate(new Date(2026, 9, 25)), "25 de out de 2026");
  assert.ok(pageVars({ text: "#1", muted: "#2", subtle: "#3", surface: "#4", surface2: "#5", border: "#6", success: "#7", accent: "#8" }, true).endsWith("color-scheme: dark;"));
});

test("page: the blocks' look, and tabs only when reading (pageBlocksHaveTheirLookAndTabsOnlyWhenReading)", () => {
  const read = pageDocument(page, "read", "");
  assert.ok(read.includes(".stats {") && read.includes("ul.bars li::after") && read.includes(".tabbar"));
  assert.ok(pageDocument(page, "print", "").includes(".tabs:not(.ready) > section[data-tab]::before"));
});

test("page charts: drawn from the data (pageChartsDrawFromData)", () => {
  const html = `<p data-b="a">antes</p><figure data-b="c" data-chart='{"type":"bar","title":"Entregas","labels":["S41","S42"],"series":[{"name":"Episódios","values":[3,5]}]}'></figure>`;
  const out = renderCharts(html);
  assert.ok(out.includes("<svg"));
  assert.ok(out.includes("<figcaption>Entregas</figcaption>"));
  assert.ok(out.includes(`data-chart='{"type":"bar"`), "the data stays on the figure");
  assert.ok(out.includes(`data-b="c"`));
  assert.equal(out.split("<rect").length - 1, 2);
  assert.ok(!out.includes("<script"));
  assert.ok(renderCharts(html, true).includes(`contenteditable="false"`));
  const bad = `<figure data-chart='{nope'></figure>`;
  assert.equal(renderCharts(bad), bad);
});

test("page charts: types and escaping (pageChartTypesAndEscaping)", () => {
  const spec = (t: string) => `<figure data-chart='{"type":"${t}","title":"<b>x</b>","labels":["A&B","C"],"series":[{"values":[2,1]},{"name":"Meta","values":[3,3]}]}'></figure>`;
  for (const t of ["bar", "hbar", "line", "donut"]) {
    const out = renderCharts(spec(t));
    assert.ok(out.includes("<svg"), t);
    assert.ok(out.includes("&lt;b&gt;x&lt;/b&gt;"), `${t}: the title is escaped where it's drawn`);
    assert.ok(!out.includes("<figcaption><b>"), t);
  }
  assert.ok(renderCharts(spec("line")).includes("<polyline"));
  assert.ok(renderCharts(spec("donut")).includes("<path"));
  // Entities from the browser's own serialising (double quotes) read back.
  const browser = `<figure data-chart="{&quot;labels&quot;:[&quot;a&quot;],&quot;series&quot;:[{&quot;values&quot;:[1]}]}"></figure>`;
  assert.ok(renderCharts(browser).includes("<svg"));
  assert.equal(niceMax(37), 40);
  assert.equal(niceMax(4), 4);
  assert.equal(niceStep(4), 1);
  assert.equal(chartNumber(1.5, "%"), "1,5%");
  assert.equal(chartNumber(30, "R$ "), "R$ 30");
  assert.equal(chartNumber(12, "kg"), "12 kg");
  assert.equal(chartNumber(5, "$"), "$5");
});

test("page bars get their lengths (pageBarsGetTheirLengths)", () => {
  const html = `<ul class="bars"><li data-value="5.4"><span>Norte</span><b>$5,4M</b></li><li data-value="2,7"><span>Sul</span><b>$2,7M</b></li></ul><ul><li data-value="9">x</li></ul>`;
  const out = renderBars(html);
  assert.ok(out.includes(`style="--v:1.000"`));
  assert.ok(out.includes(`style="--v:0.500"`));
  assert.ok(out.endsWith(`<ul><li data-value="9">x</li></ul>`), "only lists of class bars");
});

test("Hoje/Ajuste: the card's video from the payload (CompareClips)", () => {
  const compare = { side: { file_id: "f1", width: 1280, height: 400 }, stacked: { file_id: "f2", width: 640, height: 800 }, layout: "stacked" };
  const v = compareVideo(null, { payload: { tool: "record_compare", compare } });
  assert.deepEqual(v, { side: { fileId: "f1", width: 1280, height: 400 }, stacked: { fileId: "f2", width: 640, height: 800 }, arrangement: "stacked" });
  // From the approval when the message doesn't have it; side by side unless it says stacked.
  const fromApproval = compareVideo({ payload: { compare: { ...compare, layout: undefined as never } } }, { payload: {} });
  assert.equal(fromApproval?.arrangement, "side");
  assert.equal(compareVideo(null, { payload: { compare: { side: { file_id: "f1" } } } }), null, "both clips or none");
  assert.equal(compareVideo(null, { payload: {} }), null);
  assert.equal(compareAspect({ fileId: "x", width: 0, height: 0 }), 16 / 9);
  assert.equal(compareAspect(v!.side), 3.2);
  assert.equal(compareBoxHeight(400, 16 / 9), 225);
  assert.equal(compareBoxHeight(400, 0.5), 460, "capped");
  assert.equal(arrangementLabel("side"), "Lado a lado");
  assert.equal(arrangementLabel("stacked"), "Um em cima do outro");
  assert.equal(changeAsked({ payload: { changed: true } }), true);
  assert.equal(changeAsked({ payload: {} }), false);
  assert.equal(changeMessage("  mola mais suave "), "Mudar: mola mais suave");
});
