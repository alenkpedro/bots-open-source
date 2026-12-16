// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Páginas com cara própria (Alex, 29/10): o <style> do Bot e as peças vivas passam pela limpeza
// sem nada que carregue de fora, e team_activity conta o que a equipe fez.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { cleanPage, cleanCss, markBlocks, topBlocks } from "../src/pages.ts";
import { teamActivity } from "../src/team-activity.ts";

test("a page keeps its own <style>, without anything that loads from outside", () => {
  const html = cleanPage(`<style>@import url(https://x.com/f.css); body { background: url("https://x.com/a.png") #111; font-family: ui-serif; }
.k { background: url(data:image/png;base64,AAA); content: image-set("//x.com/b.png" 1x); }</style><p class="lead">Oi</p>`);
  assert.match(html, /<style>/);
  assert.match(html, /font-family: ui-serif/);
  assert.match(html, /url\(data:image\/png;base64,AAA\)/, "data: stays");
  assert.ok(!/https?:|\/\/x\.com|@import/.test(html), html);
  assert.equal(cleanCss("a{} </style><script>x</script>"), "a{} /style>script>x/script>");
  // style attributes too, keeping their quotes whole
  const attr = cleanPage(`<div style="background-image: image-set('https://x.com/a.png' 1x); color: red">x</div>`);
  assert.equal(attr, `<div style="background-image: image-set('' 1x); color: red">x</div>`);
});

test("a live piece keeps its code as text, the same when read back, and scripts elsewhere still go", () => {
  const code = `<canvas id="c"></canvas><style>canvas{width:100%}</style><script>if (a < b && c > d) go("x"); el.onclick = f;</script>`;
  const html = cleanPage(`<p>antes</p><figure data-live data-height="9999"><template>${code}</template></figure><script>alert(1)</script>`);
  assert.ok(!html.includes("<script"), "nothing runs in the page itself");
  assert.match(html, /<figure data-live data-height="1200"><template>&lt;canvas id=&quot;c&quot;&gt;/);
  assert.ok(html.includes("a &lt; b &amp;&amp; c &gt; d"));
  // The blocks see one figure, not the code's tags; the page read back and sent again is the same.
  const marked = markBlocks(html).html;
  assert.equal(topBlocks(marked).length, 2);
  assert.equal(cleanPage(marked), marked);
  // A <template> that isn't a live piece is just dropped as a tag.
  assert.equal(cleanPage(`<template><p>x</p></template>`), "<p>x</p>");
});

test("team_activity: waiting, finished, routines and the heat map of the Bots", () => {
  const store = new Store(null);
  const now = Date.parse("2026-10-29T12:00:00Z");
  const rafa = store.insert("bots", { name: "Rafa", label: null, description: "", avatar_seed: "x", model: null, pinned: true, hidden: false } as never) as Bot;
  const lia = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "y", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: "", bot_ids: [lia.id] } as never) as { id: string };
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "Resumo da newsletter", status: "done", payload: {} } as never) as { id: string };
  store.insert("questions", { message_id: "m", bot_id: lia.id, prompt: "Mando hoje ou amanhã?", options: [], allow_custom: true, answer: null, status: "open", answered_at: null } as never);
  store.insert("approvals", { message_id: "m2", bot_id: rafa.id, run_id: null, kind: "shell", summary: "Rodar o deploy", payload: {}, status: "pending", decided_at: null } as never);
  store.insert("runs", { bot_id: lia.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "done", intro: false, error: null, started_at: null, finished_at: "2026-10-29T10:00:00Z" } as never);
  store.insert("runs", { bot_id: lia.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "done", intro: false, error: null, started_at: null, finished_at: "2026-10-28T10:00:00Z" } as never);
  store.insert("runs", { bot_id: rafa.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  store.insert("routines", { bot_id: rafa.id, name: "Bom dia", cron: "0 9 * * *", timezone: "America/Sao_Paulo", instructions: "", enabled: true, next_run_at: "2026-10-30T12:00:00Z", last_run_at: null } as never);
  store.insert("routines", { bot_id: rafa.id, name: "Parada", cron: "0 9 * * *", timezone: "America/Sao_Paulo", instructions: "", enabled: false, next_run_at: "2026-10-30T12:00:00Z", last_run_at: null } as never);
  const out = teamActivity(store, rafa, { days: 3 }, now);
  assert.match(out, /Rafa \(working now\)/);
  assert.match(out, /Waiting on the user \(2\)/);
  assert.match(out, /Lia asks: Mando hoje ou amanhã\?/);
  assert.match(out, /Rafa needs an ok: Rodar o deploy/);
  assert.match(out, /Finished in the last 3 days \(2\)/);
  assert.match(out, /Lia: Resumo da newsletter/);
  assert.match(out, /Next routines \(1\):\n- Rafa: "Bom dia"/);
  assert.match(out, /- Lia: 0 1 1/);
});
