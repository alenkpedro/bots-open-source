// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A page a Bot made opens with its pictures, styles and fonts, also from its kept copy (Iago's abas.html, Alex 26/10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selfContainedHtml } from "../src/html-bundle.ts";
import { keepVersion } from "../src/cli-agent.ts";

const page = () => {
  const dir = mkdtempSync(join(tmpdir(), "page-"));
  mkdirSync(join(dir, "assets")); mkdirSync(join(dir, "ph", "fonts"), { recursive: true });
  writeFileSync(join(dir, "assets", "mascote.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(dir, "ph", "regular.css"), ".ph{font-family:x;src:url(\"fonts/ph.woff2\") format('woff2')}");
  writeFileSync(join(dir, "ph", "fonts", "ph.woff2"), "w");
  writeFileSync(join(dir, "abas.html"), [
    '<link rel="stylesheet" href="ph/regular.css">',
    '<img class="av" src="assets/mascote.png"><img src="https://site.com/x.png"><img src="assets/sumiu.png">',
    '<div style="background:url(assets/mascote.png)"></div>',
  ].join("\n"));
  return dir;
};

test("a page's pictures, stylesheets and their fonts go inside it; links to the web and missing files stay as they were", () => {
  const dir = page();
  const out = selfContainedHtml(readFileSync(join(dir, "abas.html"), "utf8"), dir);
  assert.match(out, /<img class="av" src="data:image\/png;base64,iVBORw==">/);
  assert.match(out, /<style>\.ph\{font-family:x;src:url\("data:font\/woff2;base64,dw=="\) format\('woff2'\)\}<\/style>/, "the font is found from the stylesheet's folder");
  assert.match(out, /src="https:\/\/site\.com\/x\.png"/);
  assert.match(out, /src="assets\/sumiu\.png"/);
  assert.match(out, /background:url\(data:image\/png;base64,/);
});

test("the kept version of a page opens complete from its own folder", () => {
  const dir = page();
  const kept = keepVersion(join(dir, "abas.html"), 100, join(dir, "..", `${Date.now()}-versions`));
  assert.notEqual(kept, join(dir, "abas.html"));
  assert.match(readFileSync(kept, "utf8"), /src="data:image\/png;base64,/);
});

test("past the limit, the rest stays a link", () => {
  const dir = page();
  const out = selfContainedHtml(readFileSync(join(dir, "abas.html"), "utf8"), dir, 3);
  assert.match(out, /src="assets\/mascote\.png"/);
});
