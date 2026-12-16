// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Páginas vivas (Alex, 21/10/2026): blocos com id e o que mudou entre versões, as ferramentas do Bot
// e, no banco (migração 47), a versão dada pelo banco, o histórico e o conflito de quem editou antes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { Store, type Bot, type Page } from "../src/store.ts";
import { topBlocks, markBlocks, createPage, updatePage, readPage, pageNote, fallbackHtml, cleanPage } from "../src/pages.ts";

test("blocks: loose text becomes a paragraph, nested tags stay in their block, void tags stand alone", () => {
  assert.deepEqual(topBlocks(`solto <h2>A</h2><div class="card"><h3>x</h3><p>y <b>z</b></p></div><hr><!-- nota --><p>fim</p> resto`),
    ["<p>solto</p>", "<h2>A</h2>", `<div class="card"><h3>x</h3><p>y <b>z</b></p></div>`, "<hr>", "<p>fim</p>", "<p>resto</p>"]);
  assert.deepEqual(topBlocks(`<p>aberto <b>sem fim`), [`<p>aberto <b>sem fim`]);
  assert.deepEqual(topBlocks(`<p title="a > b">ok</p>`), [`<p title="a > b">ok</p>`], "a > inside an attribute doesn't end the tag");
});

test("blocks keep their ids across versions; only what changed is marked, even when the Bot rewrites it all without ids", () => {
  const v1 = markBlocks(`<p class="lead">Resumo</p><h2>O que saiu</h2><p>EP 212 ok</p><p>EP 216 atrasado</p>`);
  const ids = topBlocks(v1.html).map((b) => b.match(/data-b="(\w+)"/)![1]);
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual(v1.changed, [], "a new page marks nothing");
  // The Bot kept the ids it didn't touch and changed one paragraph (same id, new text).
  const kept = v1.html.replace("EP 216 atrasado", "EP 216 entregue");
  const v2 = markBlocks(kept, v1.html);
  assert.deepEqual(v2.changed, [ids[3]]);
  assert.equal(v2.html, kept);
  // Rewritten whole, no ids, one block moved and one new: same text keeps its id, the new one is marked.
  const v3 = markBlocks(`<h2>O que saiu</h2><p class="lead">Resumo</p><p>EP 212 ok</p><p>EP 216 entregue</p><p>EP 217 novo</p>`, v2.html);
  const ids3 = topBlocks(v3.html).map((b) => b.match(/data-b="(\w+)"/)![1]);
  assert.deepEqual(ids3.slice(0, 4), [ids[1], ids[0], ids[2], ids[3]]);
  assert.deepEqual(v3.changed, [ids3[4]]);
  // The same id twice (a copied block) gets a new one; a data-changed left behind is dropped.
  const v4 = markBlocks(`<p data-b="${ids[0]}" data-changed="1">Resumo</p><p data-b="${ids[0]}">cópia</p>`, v3.html);
  const ids4 = topBlocks(v4.html).map((b) => b.match(/data-b="(\w+)"/)![1]);
  assert.equal(ids4[0], ids[0]);
  assert.notEqual(ids4[1], ids[0]);
  assert.ok(!v4.html.includes("data-changed"));
});

function setupStore() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Rafa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const other = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "y", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: "", bot_ids: [bot.id] } as never) as { id: string };
  const run = { id: "r", conversation_id: conv.id, bot_id: bot.id, routine_id: null } as any;
  return { store, bot, other, conv, run };
}

test("create_page: a page and its card in the chat (a widget older apps still show), scripts dropped", () => {
  const { store, bot, run } = setupStore();
  assert.match(createPage(store, run, bot, { title: "", html: "<p>x</p>" }), /needs a title/);
  assert.match(createPage(store, run, bot, { title: "Semana 43", html: `<p class="lead">4 entregues</p><script>alert(1)</script><p onclick="x()">EP 216</p>` }), /version 1/);
  const page = store.all("pages")[0] as Page;
  assert.equal(page.version, 1);
  assert.equal(page.updated_by_kind, "bot");
  assert.ok(!page.html.includes("script") && !page.html.includes("onclick"));
  assert.equal(topBlocks(page.html).filter((b) => /data-b="/.test(b)).length, 2);
  const card = store.all("messages").at(-1)!;
  assert.equal(card.kind, "widget");
  assert.deepEqual((card.payload as any).page, { id: page.id, title: "Semana 43", version: 1 });
  assert.match((card.payload as any).html, /Semana 43.*4 entregues/s);
  assert.equal(pageNote(store, card), `[I made the page "Semana 43" (page id ${page.id})]`);
});

test("update_page: needs the version it read, never undoes the user's edit, marks what changed and says so in the chat", async () => {
  const { store, bot, other, run } = setupStore();
  createPage(store, run, bot, { title: "Semana 43", html: `<p>EP 212 ok</p><p>EP 216 atrasado</p>` });
  const page = store.all("pages")[0] as Page;
  // The user edited it in the app (the database bumped the version).
  store.update("pages", page.id, { html: page.html.replace("atrasado", "atrasado dois dias"), version: 2, updated_by_kind: "user", updated_by_bot_id: null, changed: [] } as never);
  assert.match(await updatePage(store, run, bot, { page_id: page.id, version: 1, html: "<p>tudo novo</p>" }), /changed since \(now version 2, by the user\)/);
  assert.match(readPage(store, run, bot, { page_id: page.id }), /version 2, last changed by the user.*keep their edits/s);
  assert.match(pageNote(store, store.all("messages")[0])!, /the user edited it since, now version 2/);
  const read = (store.get("pages", page.id) as Page).html;
  assert.match(await updatePage(store, run, bot, { page_id: page.id, version: 2, html: read.replace("EP 212 ok", "EP 212 e 213 ok") }), /version 3 \(1 block/);
  const now = store.get("pages", page.id) as Page;
  assert.equal(now.version, 3);
  assert.equal(now.changed.length, 1);
  assert.match(now.html, /atrasado dois dias/, "the user's text stayed");
  const line = store.all("messages").at(-1)!;
  assert.deepEqual((line.payload as any).page_update, { id: page.id, title: "Semana 43", version: 3, changed: 1 });
  assert.match(await updatePage(store, run, bot, { page_id: page.id, version: 3, html: now.html }), /Nothing changed/);
  // A Bot from outside this chat neither sees nor changes it.
  const theirs = { ...run, bot_id: other.id, conversation_id: "elsewhere" };
  assert.match(readPage(store, theirs, other, { page_id: page.id }), /No such page/);
  assert.match(await updatePage(store, theirs, other, { page_id: page.id, version: 3, html: "<p>x</p>" }), /No such page/);
  assert.match(readPage(store, run, bot, {}), new RegExp(`${page.id} · "Semana 43" · version 3`));
});

test("a routine's update links the page to it; asking about a page shows which one", async () => {
  const { store, bot, run } = setupStore();
  createPage(store, run, bot, { title: "Painel", html: "<p>a</p>" });
  const page = store.all("pages")[0] as Page;
  await updatePage(store, { ...run, routine_id: "rot-1" }, bot, { page_id: page.id, version: 1, html: "<p>b</p>", note: "rotina" });
  assert.equal((store.get("pages", page.id) as Page).routine_id, "rot-1");
  const ask = store.insert("messages", { conversation_id: run.conversation_id, author_kind: "user", author_bot_id: null, kind: "text", body: "põe o atrasado em cima", status: "done", client_id: null, payload: { page_id: page.id } } as never);
  assert.match(pageNote(store, ask as never)!, /about the page "Painel".*version 2/);
});

test("update_page on Supabase: saved only on the version the Bot read; an edit the mirror hadn't seen yet wins and is said", async () => {
  const { store, bot, run } = setupStore();
  createPage(store, run, bot, { title: "Semana 43", html: "<p>EP 212 ok</p>" });
  const page = store.all("pages")[0] as Page;
  // The database already has the user's edit (version 2); the mirror still says version 1.
  const remote = { ...page, html: `<p data-b="u1">editado no iPhone</p>`, version: 2, updated_by_kind: "user", updated_by_bot_id: null };
  const calls: unknown[] = [];
  (store as any).updateWhere = async (_t: string, id: string, match: Record<string, number>, patch: Partial<Page>) => {
    calls.push({ match, patch });
    if (match.version !== remote.version) { store.update("pages", id, remote as never); return null; }
    Object.assign(remote, patch, { version: remote.version + 1 });
    store.update("pages", id, remote as never);
    return store.get("pages", id);
  };
  const before = store.all("messages").length;
  assert.match(await updatePage(store, run, bot, { page_id: page.id, version: 1, html: "<p>tudo novo</p>" }), /changed since \(now version 2, by the user\)/);
  assert.equal(store.all("messages").length, before, "no 'Atualizei' line for a save that didn't happen");
  assert.match((store.get("pages", page.id) as Page).html, /editado no iPhone/, "the user's edit stayed");
  assert.equal((calls[0] as any).patch.version, undefined, "the database numbers the version");
  assert.match(await updatePage(store, run, bot, { page_id: page.id, version: 2, html: `<p data-b="u1">editado no iPhone</p><p>mais</p>` }), /version 3 \(1 block/);
  assert.equal((store.all("messages").at(-1)!.payload as any).page_update.version, 3);
});

test("a page keeps no way to run or load anything, however it's spelled", () => {
  const html = cleanPage([
    `<p><a href=javascript:alert(1)>a</a> <a href="&#106;avascript:alert(1)">b</a> <a href="java&#x09;script:x">c</a> <a href="JaVaScRiPt&colon;x">d</a></p>`,
    `<p><a href="data:text/html,<b>x</b>">e</a> <a href=" vbscript:x">f</a></p>`,
    `<p><img src="https://evil.example/t.png" srcset="https://evil.example/2x.png 2x"> <form action="https://evil.example"><input name="s"><button>ok</button></form></p>`,
    `<svg><a xlink:href="javascript:x"><text>g</text></a><animate attributeName="href" to="javascript:x"/></svg>`,
    `<p><a href="https://bots.app/x">ok</a> <a href="#topo">topo</a> <a href="mailto:a@b.c">mail</a></p>`,
  ].join(""));
  assert.doesNotMatch(html, /javascript|vbscript|data:|&#106;|&colon;|evil\.example|<form|<input|<button|<animate|srcset/i);
  assert.match(html, /href="https:\/\/bots\.app\/x"/);
  assert.match(html, /href="#topo"/);
  assert.match(html, /href="mailto:a@b\.c"/);
});

test("the card for older apps stays within a widget's size", () => {
  const big = Array.from({ length: 3000 }, (_, i) => `<p>parágrafo ${i} ${"x".repeat(40)}</p>`).join("");
  const html = fallbackHtml("Grande", big);
  assert.ok(html.length < 60_000);
  assert.match(html, /…<\/p><\/div>$/);
});

// ── no banco ──────────────────────────────────────────────

const MIGRATIONS = join(import.meta.dirname, "..", "..", "supabase", "migrations");
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function database() {
  const pg = new PGlite({ extensions: { pgcrypto, pg_trgm } });
  await pg.exec(`create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin; create role authenticated nologin; create publication supabase_realtime; create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    create schema realtime; create table realtime.messages (id bigserial primary key, topic text, payload jsonb);
    alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
    create schema extensions;
    insert into auth.users values ('${USER}', 'me@example.test'), ('${OTHER}', 'other@example.test');`);
  for (const f of readdirSync(MIGRATIONS).sort()) await pg.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  await pg.exec(`grant usage on schema public, auth to authenticated, anon; grant all on all tables in schema public to authenticated;
    grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated, anon;
    delete from access; insert into access (user_id, status) values ('${USER}', 'approved'), ('${OTHER}', 'approved');`);
  return pg;
}

async function as(pg: PGlite, uid: string, text: string, params: unknown[] = []) {
  await pg.exec(`reset role; set request.jwt.claim.sub = '${uid}'; set role authenticated;`);
  try { return (await pg.query(text, params)).rows as any[]; } finally { await pg.exec("reset role;"); }
}

test("no banco: the database numbers the versions and keeps the history; an edit on an old version changes nothing (the app's conflict)", async () => {
  const pg = await database();
  await as(pg, USER, "insert into user_settings (user_id) values ($1) on conflict do nothing", [USER]);
  const [{ create_bot: bot }] = await as(pg, USER, "select create_bot()");
  const [{ conversation_id: conv }] = await as(pg, USER, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  const [{ id: page }] = await as(pg, USER, `insert into pages (conversation_id, bot_id, title, html, updated_by_kind, updated_by_bot_id) values ($1, $2, 'Semana 43', '<p data-b="a1">v1</p>', 'bot', $2) returning id`, [conv, bot]);
  // The Bot updates (botd sends version 2; the database would give it anyway).
  await as(pg, USER, `update pages set html = '<p data-b="a1">v2</p>', version = 99, changed = '{a1}' where id = $1`, [page]);
  assert.equal((await as(pg, USER, "select version from pages where id = $1", [page]))[0].version, 2, "the number comes from the database");
  // The app saves an edit made on version 1: nothing changes, so it shows the conflict.
  const stale = await as(pg, USER, `update pages set html = '<p data-b="a1">minha</p>', updated_by_kind = 'user' where id = $1 and version = 1 returning id`, [page]);
  assert.equal(stale.length, 0);
  const ok = await as(pg, USER, `update pages set html = '<p data-b="a1">minha</p>', updated_by_kind = 'user' where id = $1 and version = 2 returning version, changed, updated_by_bot_id`, [page]);
  assert.deepEqual(ok, [{ version: 3, changed: [], updated_by_bot_id: null }], "a user edit marks nothing");
  // Only the note or the routine: same version, no new history.
  await as(pg, USER, `update pages set note = 'rotina' where id = $1`, [page]);
  const history = await as(pg, USER, "select version, author_kind, html from page_versions where page_id = $1 order by version", [page]);
  assert.deepEqual(history.map((h) => [h.version, h.author_kind]), [[1, "bot"], [2, "bot"], [3, "user"]]);
  // History is written by the database only; nobody else reads it.
  await assert.rejects(as(pg, USER, `insert into page_versions (page_id, version, title, html, author_kind) values ($1, 9, 'x', 'x', 'user')`, [page]));
  assert.equal((await as(pg, OTHER, "select * from pages")).length, 0);
  assert.equal((await as(pg, OTHER, "select * from page_versions")).length, 0);
  await assert.rejects(as(pg, OTHER, `insert into pages (conversation_id, title) values ($1, 'x')`, [conv]), "a page can't point at someone else's chat");
  // Deleting the page takes its history along.
  await as(pg, USER, "delete from pages where id = $1", [page]);
  assert.equal((await pg.query("select count(*)::int as n from page_versions")).rows[0] && ((await pg.query("select count(*)::int as n from page_versions")).rows[0] as any).n, 0);
});

test("a chart is data the app draws: cleaning keeps it, and its block gets an id like any other", () => {
  const chart = `<figure data-chart='{"type":"bar","labels":["S41","S42"],"series":[{"values":[3,5]}]}'></figure>`;
  assert.equal(cleanPage(chart), chart);
  const marked = markBlocks(`<p>antes</p>${chart}`);
  assert.equal(topBlocks(marked.html).length, 2);
  assert.match(marked.html, /<figure data-b="[^"]+" data-chart='\{"type":"bar"/);
});
