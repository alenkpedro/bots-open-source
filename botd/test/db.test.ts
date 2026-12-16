// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Applies supabase/migrations in Postgres (PGlite) set up the way Supabase does it
// (roles, auth.uid() from the JWT claim, default grants), then attacks RLS with a second user.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const MIGRATIONS = join(import.meta.dirname, "..", "..", "supabase", "migrations");
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function db() {
  const pg = new PGlite({ extensions: { pgcrypto, pg_trgm } });
  await pg.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin; create role authenticated nologin;
    create publication supabase_realtime; create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    create schema realtime; create table realtime.messages (id bigserial primary key, topic text, payload jsonb);
    alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
    insert into auth.users values ('${A}', 'a@example.test'), ('${B}', 'b@example.test');`);
  for (const f of readdirSync(MIGRATIONS).sort()) await pg.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  await pg.exec(`
    grant usage on schema public, auth to authenticated;
    grant all on all tables in schema public to authenticated;
    grant execute on all functions in schema public to authenticated;
    grant execute on function auth.uid() to authenticated;`);
  const as = async (user: string, sql: string, params: unknown[] = []) => {
    await pg.exec(`reset role; set request.jwt.claim.sub = '${user}'; set role authenticated;`);
    try { return (await pg.query(sql, params)).rows as any[]; } finally { await pg.exec("reset role;"); }
  };
  return { pg, as };
}

test("migrations apply and the owner can do the whole loop", async () => {
  const { as } = await db();
  await as(A, "insert into user_settings (user_id) values ($1)", [A]);
  const [{ create_bot: bot }] = await as(A, "select create_bot('Atlas')");
  const [conv] = await as(A, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  const runs = await as(A, "select intro, status from runs");
  assert.deepEqual(runs, [{ intro: true, status: "queued" }]);
  const [m1] = await as(A, "select * from send_message($1, 'oi', 'c1')", [conv.conversation_id]);
  const [m2] = await as(A, "select * from send_message($1, 'oi', 'c1')", [conv.conversation_id]);
  assert.equal(m1.id, m2.id, "send_message is idempotent on client_id");
  assert.equal((await as(A, "select count(*)::int n from runs"))[0].n, 2);
});

test("a second user sees nothing and can't write into the first user's data", async () => {
  const { as } = await db();
  const [{ create_bot: bot }] = await as(A, "select create_bot('Atlas')");
  const [{ conversation_id: conv }] = await as(A, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  await as(A, "select send_message($1, 'segredo', null)", [conv]);

  for (const t of ["bots", "conversations", "conversation_bots", "messages", "runs"]) {
    assert.equal((await as(B, `select count(*)::int n from ${t}`))[0].n, 0, `B must not read ${t}`);
  }
  await assert.rejects(as(B, "insert into messages (user_id, conversation_id, author_kind, body) values ($1, $2, 'user', 'x')", [B, conv]), /row-level security/);
  await assert.rejects(as(B, "insert into runs (user_id, bot_id, conversation_id) values ($1, $2, $3)", [B, bot, conv]), /row-level security/);
  await assert.rejects(as(B, "insert into conversation_bots values ($1, $2, $3)", [conv, bot, B]), /row-level security/);
  await assert.rejects(as(B, "select send_message($1, 'x', null)", [conv]), /row-level security/);
  await assert.rejects(as(B, "insert into bots (user_id, name) values ($1, 'fake')", [A]), /row-level security/);
  assert.equal((await as(B, "update bots set name = 'hacked' where id = $1 returning id", [bot])).length, 0);
  assert.equal((await as(B, "delete from messages returning id")).length, 0);
  assert.equal((await as(A, "select name from bots"))[0].name, "Atlas");
});

test("questions close once; one active run per Bot; claim skips locked", async () => {
  const { as } = await db();
  const [{ create_bot: bot }] = await as(A, "select create_bot()");
  const [{ conversation_id: conv }] = await as(A, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  const [msg] = await as(A, "insert into messages (user_id, conversation_id, author_kind, author_bot_id, kind, body) values ($1,$2,'bot',$3,'question','Nome?') returning id", [A, conv, bot]);
  const [q] = await as(A, "insert into questions (user_id, message_id, bot_id, prompt, options) values ($1,$2,$3,'Nome?','[\"Kai\",\"Lume\"]') returning id", [A, msg.id, bot]);
  await as(A, "select answer_question($1, 'Lume')", [q.id]);
  await assert.rejects(as(A, "select answer_question($1, 'Kai')", [q.id]), /already closed/);
  assert.equal((await as(B, "select count(*)::int n from questions"))[0].n, 0);

  const [comp] = await as(A, "insert into computers (user_id, name) values ($1, 'Mac') returning id", [A]);
  const [first] = await as(A, "select (claim_run($1)).id", [comp.id]);
  assert.ok(first.id, "claims the intro run");
  const [second] = await as(A, "select (claim_run($1)).id", [comp.id]);
  assert.equal(second.id, null, "the answer's run waits: one active run per Bot");
});

test("delete_my_account removes everything of that user only", async () => {
  const { as, pg } = await db();
  await as(A, "select create_bot('A1')");
  await as(B, "select create_bot('B1')");
  await as(A, "select delete_my_account()");
  const left = (await pg.query<{ user_id: string }>("select user_id from bots")).rows.map((r) => r.user_id);
  assert.deepEqual(left, [B]);
  assert.equal((await pg.query("select 1 from auth.users where id = $1", [A])).rows.length, 0);
});

test("BUG-008 deleting a Bot that already talked removes its conversation and keeps its files", async () => {
  const { as } = await db();
  const [{ create_bot: bot }] = await as(A, "select create_bot('Atlas')");
  const [{ conversation_id: conv }] = await as(A, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  await as(A, "insert into messages (user_id, conversation_id, author_kind, author_bot_id, body) values ($1, $2, 'bot', $3, 'oi')", [A, conv, bot]);
  await as(A, "insert into files (user_id, bot_id, conversation_id, origin, name, mime, size_bytes, local_path) values ($1, $2, null, 'bot_output', 'a.txt', 'text/plain', 1, '/tmp/a')", [A, bot]);
  await as(A, "delete from bots where id = $1", [bot]);
  assert.equal((await as(A, "select count(*)::int n from conversations"))[0].n, 0, "the Bot's direct conversation goes with it");
  assert.equal((await as(A, "select count(*)::int n from messages"))[0].n, 0);
  assert.equal((await as(A, "select count(*)::int n from files"))[0].n, 1, "files stay in the Library");
});

test("0006 send_message with attachments: links the file, allows empty text only with attachments", async () => {
  const { as } = await db();
  const [{ create_bot: bot }] = await as(A, "select create_bot('Atlas')");
  const [{ conversation_id: conv }] = await as(A, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  const [f] = await as(A, "insert into files (user_id, bot_id, conversation_id, origin, name, mime, size_bytes, local_path) values ($1,$2,$3,'user_upload','foto.png','image/png',10,'/w/anexos/foto.png') returning id", [A, bot, conv]);
  const payload = JSON.stringify({ attachments: [{ file_id: f.id, name: "foto.png", path: "anexos/foto.png", mime: "image/png" }] });
  const [m] = await as(A, "select * from send_message($1, '', 'c-att', $2::jsonb)", [conv, payload]);
  assert.equal(m.body, "");
  assert.equal((await as(A, "select message_id from files where id = $1", [f.id]))[0].message_id, m.id);
  await assert.rejects(as(A, "select * from send_message($1, '  ', null, '{}'::jsonb)", [conv]), /message is empty/);
  const [b] = await as(B, "select count(*)::int n from files"); assert.equal(b.n, 0);
});

test("0007 reactions: owner reacts; a second user can't react to someone else's message", async () => {
  const { as } = await db();
  const [{ create_bot: bot }] = await as(A, "select create_bot('Atlas')");
  const [{ conversation_id: conv }] = await as(A, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  const [m] = await as(A, "select * from send_message($1, 'oi', null, '{}'::jsonb)", [conv]);
  await as(A, "insert into reactions (user_id, message_id, by_kind, by_bot_id, emoji) values ($1, $2, 'bot', $3, '👍')", [A, m.id, bot]);
  await assert.rejects(as(A, "insert into reactions (user_id, message_id, by_kind, by_bot_id, emoji) values ($1, $2, 'bot', $3, '👍')", [A, m.id, bot]), /duplicate key/);
  await assert.rejects(as(B, "insert into reactions (user_id, message_id, by_kind, emoji) values ($1, $2, 'user', '😈')", [B, m.id]), /row-level security/);
  assert.equal((await as(B, "select count(*)::int n from reactions"))[0].n, 0);
  await as(A, "delete from bots where id = $1", [bot]);
  assert.equal((await as(A, "select count(*)::int n from reactions"))[0].n, 0, "goes with the Bot");
});

test("groups: create_group takes 2 or more of your own Bots; @mentions route send_message", async () => {
  const { as } = await db();
  const ids: string[] = [];
  for (const n of ["Orion", "Vega", "Ana", "Anabel"]) ids.push((await as(A, "select create_bot($1)", [n]))[0].create_bot);
  const [{ create_bot: other }] = await as(B, "select create_bot('Intruso')");
  await assert.rejects(as(A, "select create_group('x', $1)", [[ids[0]]]), /2 to 50/);
  await assert.rejects(as(A, "select create_group('x', $1)", [[ids[0], other]]), /2 to 50/, "someone else's Bot can't join");
  const [{ create_group: g }] = await as(A, "select create_group('  Pesquisa  ', $1)", [ids]);
  assert.deepEqual(await as(A, "select kind, title from conversations where id = $1", [g]), [{ kind: "group", title: "Pesquisa" }]);
  assert.equal((await as(B, "select count(*)::int n from conversations where id = $1", [g]))[0].n, 0);

  const woken = async (body: string) => {
    const [m] = await as(A, "select * from send_message($1, $2, null)", [g, body]);
    return (await as(A, "select b.name from runs r join bots b on b.id = r.bot_id where r.trigger_message_id = $1 order by b.name", [m.id])).map((r) => r.name);
  };
  assert.deepEqual(await woken("oi pessoal"), ["Ana", "Anabel", "Orion", "Vega"]);
  assert.deepEqual(await woken("@vega e @ORION, olhem isso"), ["Orion", "Vega"]);
  assert.deepEqual(await woken("@Anabel só você"), ["Anabel"], "'@Anabel' doesn't wake Ana");
});

test("030 + 041 big groups: more than 6 Bots, a message naming nobody reaches every member (botd's quick read picks who answers)", async () => {
  const { as } = await db();
  const ids: string[] = [];
  for (const n of ["Chefe", "RH", "Aprendiz", "Garimpeiro", "Cirurgião", "Montador", "Curador", "Revisor"]) ids.push((await as(A, "select create_bot($1)", [n]))[0].create_bot);
  const [{ create_group: g }] = await as(A, "select create_group('Esteira', $1)", [ids]);
  const woken = async (body: string) => {
    const [m] = await as(A, "select * from send_message($1, $2, null)", [g, body]);
    return (await as(A, "select b.name from runs r join bots b on b.id = r.bot_id where r.trigger_message_id = $1 order by b.name", [m.id])).map((r) => r.name);
  };
  assert.equal((await woken("bom dia, time")).length, 8, "no coordinator now (migration 41)");
  assert.deepEqual(await woken("@RH e @Revisor, vejam"), ["RH", "Revisor"]);
});

test("031 + 041 teams: even with a leader, a message naming nobody reaches every member; the board is yours only", async () => {
  const { as } = await db();
  const ids: string[] = [];
  for (const n of ["Lia", "Davi", "Rui"]) ids.push((await as(A, "select create_bot($1)", [n]))[0].create_bot);
  const [{ create_group: g }] = await as(A, "select create_group('Site', $1)", [ids]);
  await as(A, "update conversations set leader_bot_id = $3, team = $2 where id = $1", [g, JSON.stringify({ roles: { [ids[0]]: "Design" } }), ids[1]]);
  const woken = async (body: string) => {
    const [m] = await as(A, "select * from send_message($1, $2, null)", [g, body]);
    return (await as(A, "select b.name from runs r join bots b on b.id = r.bot_id where r.trigger_message_id = $1 order by b.name", [m.id])).map((r) => r.name);
  };
  assert.deepEqual(await woken("bom dia, equipe"), ["Davi", "Lia", "Rui"], "every member; botd picks who answers");
  assert.deepEqual(await woken("@Rui, olha isso"), ["Rui"]);
  await as(A, "insert into team_items (conversation_id, kind, title) values ($1, 'task', 'Logo nova')", [g]);
  assert.equal((await as(B, "select count(*)::int n from team_items")) [0].n, 0, "another account sees nothing");
  await assert.rejects(as(B, "insert into team_items (conversation_id, kind, title) values ($1, 'note', 'x')", [g]));
  await assert.rejects(as(A, "insert into team_items (conversation_id, kind, title, status) values ($1, 'task', 'x', 'later')", [g]));
});

test("0012 groups: rename, add and remove members (2 to 6, your own Bots), with a line in the chat", async () => {
  const { as } = await db();
  const ids: string[] = [];
  for (const n of ["Orion", "Vega", "Lupa"]) ids.push((await as(A, "select create_bot($1)", [n]))[0].create_bot);
  const [{ create_bot: other }] = await as(B, "select create_bot('Intruso')");
  const [{ create_group: g }] = await as(A, "select create_group(null, $1)", [ids.slice(0, 2)]);
  await as(A, "select rename_group($1, '  Estúdio  ')", [g]);
  assert.equal((await as(A, "select title from conversations where id = $1", [g]))[0].title, "Estúdio");
  await as(A, "select rename_group($1, '')", [g]);
  assert.equal((await as(A, "select title from conversations where id = $1", [g]))[0].title, null, "an empty name goes back to the members' names");
  await assert.rejects(as(B, "select rename_group($1, 'meu')", [g]), /not your group/);

  await as(A, "select add_group_member($1, $2)", [g, ids[2]]);
  await as(A, "select add_group_member($1, $2)", [g, ids[2]]); // twice is fine
  assert.equal((await as(A, "select count(*)::int n from conversation_bots where conversation_id = $1", [g]))[0].n, 3);
  await assert.rejects(as(A, "select add_group_member($1, $2)", [g, other]), /not your Bot/);
  await assert.rejects(as(B, "select add_group_member($1, $2)", [g, other]), /not your group/);

  await as(A, "select remove_group_member($1, $2)", [g, ids[0]]);
  await assert.rejects(as(A, "select remove_group_member($1, $2)", [g, ids[1]]), /2 to 6/, "a group keeps at least 2 Bots");
  const lines = (await as(A, "select body from messages where conversation_id = $1 and kind = 'status' order by created_at", [g])).map((r) => r.body);
  assert.deepEqual(lines, ["Lupa entrou no grupo", "Orion saiu do grupo"]);
});
