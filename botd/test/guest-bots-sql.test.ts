// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots de convidados (migration 0053): an owner or admin of someone else's group brings their own Bots. Each
// message wakes each Bot on its owner's computer; a visiting Bot writes only through its functions; and the
// group says when people come, go or become admins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const MIGRATIONS = join(import.meta.dirname, "..", "..", "supabase", "migrations");
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ANA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RUI = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", NEW = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

async function database() {
  const pg = new PGlite({ extensions: { pgcrypto, pg_trgm } });
  await pg.exec(`create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz default now(), raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin; create role authenticated nologin; create publication supabase_realtime; create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    create schema realtime; create table realtime.messages (id bigserial primary key, topic text, payload jsonb);
    alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
    create schema extensions;
    insert into auth.users (id, email) values ('${OWNER}', 'dono@example.test'), ('${ANA}', 'ana@example.test'), ('${RUI}', 'rui@example.test');`);
  for (const f of readdirSync(MIGRATIONS).sort()) await pg.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  await pg.exec(`grant usage on schema public, auth to authenticated, anon; grant all on all tables in schema public to authenticated;
    grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated, anon;
    insert into auth.users (id, email) values ('${NEW}', 'novo@example.test');`);   // signed up later: waits for approval
  return pg;
}

async function as(pg: PGlite, uid: string, text: string, params: unknown[] = []) {
  await pg.exec(`reset role; set request.jwt.claim.sub = '${uid}'; set role authenticated;`);
  try { return (await pg.query(text, params)).rows as any[]; } finally { await pg.exec("reset role;"); }
}
const fails = async (p: Promise<unknown>, re: RegExp) => assert.rejects(p, re);

/** The owner's group with his Bot, shared; Ana in by the link, made admin, with a Bot of hers in it. */
async function setup() {
  const pg = await database();
  for (const u of [OWNER, ANA]) await as(pg, u, "insert into user_settings (user_id) values ($1) on conflict do nothing", [u]);
  const [{ create_bot: bot }] = await as(pg, OWNER, "select create_bot()");
  const [{ create_bot: hers }] = await as(pg, ANA, "select create_bot()");
  await as(pg, OWNER, "update runs set status = 'cancelled'");
  await as(pg, ANA, "update runs set status = 'cancelled'");
  const [{ id: conv }] = await as(pg, OWNER, "insert into conversations (user_id, kind, title) values ($1, 'group', 'Lançamento') returning id", [OWNER]);
  await as(pg, OWNER, "insert into conversation_bots (user_id, conversation_id, bot_id) values ($1, $2, $3)", [OWNER, conv, bot]);
  await as(pg, OWNER, "select share_group($1, 'Alex')", [conv]);
  const [{ create_invite: code }] = await as(pg, OWNER, "select create_invite($1)", [conv]);
  await as(pg, ANA, "select join_group($1, 'Ana')", [code]);
  return { pg, bot, hers, conv };
}
const notices = async (pg: PGlite, conv: string) =>
  (await as(pg, OWNER, "select body from messages where conversation_id = $1 and author_kind = 'system' order by created_at, body", [conv])).map((r) => r.body);
const pending = async (pg: PGlite, uid: string, conv: string) =>
  (await as(pg, uid, "select bot_id from runs where conversation_id = $1 and status = 'queued' and user_id = auth.uid() order by bot_id", [conv])).map((r) => r.bot_id);
const clear = async (pg: PGlite) => { for (const u of [OWNER, ANA]) await as(pg, u, "update runs set status = 'cancelled'"); };

test("only the owner or an admin brings Bots, and only their own; the group says who came and who's admin", async () => {
  const { pg, bot, hers, conv } = await setup();
  await fails(as(pg, ANA, "select add_group_bots($1, $2)", [conv, [hers]]), /only the owner or an admin/);
  await as(pg, OWNER, "select set_member_role($1, $2, 'admin')", [conv, ANA]);
  await fails(as(pg, ANA, "select add_group_bots($1, $2)", [conv, [bot]]), /only your own Bots/);
  await as(pg, ANA, "select add_group_bots($1, $2)", [conv, [hers]]);
  const [{ name }] = await as(pg, ANA, "select name from bots where id = $1", [hers]);
  assert.deepEqual(await notices(pg, conv), ["Ana entrou no grupo", "Ana agora é admin", `${name} entrou no grupo, com Ana`]);
  assert.deepEqual((await as(pg, OWNER, "select bot_id, user_id from conversation_bots where conversation_id = $1 order by user_id", [conv])),
    [{ bot_id: bot, user_id: OWNER }, { bot_id: hers, user_id: ANA }], "each Bot stays its owner's");
  assert.equal((await as(pg, OWNER, "select id from bots where id = $1", [hers])).length, 1, "the owner sees her Bot in his group");
});

test("each message wakes each Bot on its owner's computer: all without @, only the named with it", async () => {
  const { pg, bot, hers, conv } = await setup();
  await as(pg, OWNER, "select set_member_role($1, $2, 'admin')", [conv, ANA]);
  await as(pg, ANA, "select add_group_bots($1, $2)", [conv, [hers]]);
  await clear(pg);
  await as(pg, OWNER, "select send_message($1, 'bom dia, pessoal')", [conv]);
  assert.deepEqual(await pending(pg, OWNER, conv), [bot], "his run, his row");
  assert.deepEqual(await pending(pg, ANA, conv), [hers], "hers, on her computer");
  await clear(pg);
  await as(pg, OWNER, "select send_message($1, 'g1:selado', null, '{}', $2)", [conv, [hers]]);
  assert.deepEqual(await pending(pg, OWNER, conv), [], "named someone else: his Bot stays asleep");
  assert.deepEqual(await pending(pg, ANA, conv), [hers]);
  await clear(pg);
  await as(pg, ANA, "select group_send($1, 'oi', null, '{}', $2)", [conv, [bot]]);
  assert.deepEqual(await pending(pg, OWNER, conv), [bot]);
  assert.deepEqual(await pending(pg, ANA, conv), []);
  await clear(pg);
  await as(pg, ANA, "select group_send($1, 'oi de novo')", [conv]);
  assert.deepEqual([...await pending(pg, OWNER, conv), ...await pending(pg, ANA, conv)].sort(), [bot, hers].sort());
});

test("a visiting Bot writes, streams and takes back only its own messages, as the group's rows", async () => {
  const { pg, bot, hers, conv } = await setup();
  await as(pg, OWNER, "select set_member_role($1, $2, 'admin')", [conv, ANA]);
  await as(pg, ANA, "select add_group_bots($1, $2)", [conv, [hers]]);
  const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  await as(pg, ANA, "select guest_bot_say($1, $2, $3, 'text', 'Digitando', '{}', 'streaming')", [id, conv, hers]);
  await as(pg, ANA, "select guest_bot_edit($1, 'Pronto, Alex.', null, 'done')", [id]);
  assert.deepEqual(await as(pg, OWNER, "select user_id, author_bot_id, body, status from messages where id = $1", [id]),
    [{ user_id: OWNER, author_bot_id: hers, body: "Pronto, Alex.", status: "done" }]);
  await fails(as(pg, ANA, "select guest_bot_say($1, $2, $3, 'text', 'fingindo')", ["ffffffff-ffff-4fff-8fff-ffffffffffff", conv, bot]), /not your Bot/);
  await fails(as(pg, RUI, "select guest_bot_edit($1, 'invadindo')", [id]), /not your Bot/);
  await fails(as(pg, ANA, "select guest_bot_say($1, $2, $3, 'approval', 'x')", ["ffffffff-ffff-4fff-8fff-ffffffffffff", conv, hers]), /not here/);
  await as(pg, ANA, "select guest_bot_unsay($1)", [id]);
  assert.equal((await as(pg, OWNER, "select id from messages where id = $1", [id])).length, 0);
});

test("leaving takes your Bots along; being removed says who removed you", async () => {
  const { pg, hers, conv } = await setup();
  await as(pg, OWNER, "select set_member_role($1, $2, 'admin')", [conv, ANA]);
  await as(pg, ANA, "select add_group_bots($1, $2)", [conv, [hers]]);
  await as(pg, ANA, "select remove_member($1, $2)", [conv, ANA]);
  assert.equal((await as(pg, OWNER, "select 1 from conversation_bots where bot_id = $1", [hers])).length, 0);
  assert.equal((await notices(pg, conv)).at(-1), "Ana saiu do grupo");
  const [{ create_invite: code }] = await as(pg, OWNER, "select create_invite($1)", [conv]);
  await as(pg, ANA, "select join_group($1, 'Ana')", [code]);
  await as(pg, OWNER, "select remove_member($1, $2)", [conv, ANA]);
  assert.equal((await notices(pg, conv)).at(-1), "Alex tirou Ana do grupo");
});
