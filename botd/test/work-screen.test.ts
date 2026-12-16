// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { workPage, blankTab } from "../src/work-screen.ts";

test("the Bot's screen shows what it's doing: the step now, the ones before, escaped, refreshing until it ends", () => {
  const html = workPage("Nina", ["Pesquisou na web: preço <iPhone>", "Leu roteiro.md", "Escreveu resumo.md"]);
  assert.match(html, /Nina está trabalhando/);
  assert.match(html, /class="now"><span class="dot"><\/span>Escreveu resumo\.md/);
  assert.match(html, /<li>Leu roteiro\.md<\/li><li>Pesquisou na web: preço &lt;iPhone&gt;<\/li>/, "newest first, HTML escaped");
  assert.match(html, /http-equiv="refresh"/);
  const done = workPage("Nina", ["Leu roteiro.md"], true);
  assert.match(done, /Nina terminou/);
  assert.doesNotMatch(done, /http-equiv="refresh"/);
  assert.match(workPage("Nina", []), /Pensando…/);
});

test("only a tab that shows nothing gets the page; a site the Bot opened stays", () => {
  for (const u of ["", "about:blank", "chrome://newtab/", "chrome://new-tab-page/", "file:///home/x/.bots-status/screen-4.html"]) assert.ok(blankTab(u), u);
  for (const u of ["https://www.youtube.com/", "https://mail.google.com/mail/u/0/"]) assert.ok(!blankTab(u), u);
});
