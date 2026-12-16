// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Grupos com colegas, in the database (migration 0049): a conversation of yours that colleagues join by an
// invite link. They read only the groups they're in, write through the group functions (the rows stay yours,
// so your botd answers them), and decide only the approvals they asked for that aren't yours to decide.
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
    insert into auth.users (id, email, email_confirmed_at) values ('${NEW}', 'novo@example.test', null);`);
  // Signed up later and waits for approval: without a confirmed e-mail, since an account with one gets in by itself
  // while there's room (0055, aprovação automática).
  return pg;
}

async function as(pg: PGlite, uid: string, text: string, params: unknown[] = []) {
  await pg.exec(`reset role; set request.jwt.claim.sub = '${uid}'; set role authenticated;`);
  try { return (await pg.query(text, params)).rows as any[]; } finally { await pg.exec("reset role;"); }
}
const fails = async (p: Promise<unknown>, re: RegExp) => assert.rejects(p, re);

/** The owner's group with one Bot, shared, and Ana in it through a link. */
async function setup() {
  const pg = await database();
  await as(pg, OWNER, "insert into user_settings (user_id) values ($1) on conflict do nothing", [OWNER]);
  const [{ create_bot: bot }] = await as(pg, OWNER, "select create_bot()");
  await as(pg, OWNER, "update runs set status = 'cancelled'");
  const [{ id: conv }] = await as(pg, OWNER, "insert into conversations (user_id, kind, title) values ($1, 'group', 'Lançamento') returning id", [OWNER]);
  await as(pg, OWNER, "insert into conversation_bots (user_id, conversation_id, bot_id) values ($1, $2, $3)", [OWNER, conv, bot]);
  const [{ id: mine }] = await as(pg, OWNER, "insert into messages (user_id, conversation_id, author_kind, body) values ($1, $2, 'user', 'antes de vocês chegarem') returning id", [OWNER, conv]);
  await as(pg, OWNER, "select share_group($1, 'Alex')", [conv]);
  const [{ create_invite: code }] = await as(pg, OWNER, "select create_invite($1)", [conv]);
  await as(pg, ANA, "select join_group($1, 'Ana')", [code]);
  return { pg, bot, conv, code, mine };
}

test("in by the link: Ana reads the group, its Bot and its whole history; Rui (not in it) reads nothing; the owner's other chats stay his", async () => {
  const { pg, bot, conv } = await setup();
  assert.deepEqual((await as(pg, ANA, "select id from conversations")).map((r) => r.id), [conv], "only the group, not the owner's direct chat");
  assert.deepEqual((await as(pg, ANA, "select id from bots")).map((r) => r.id), [bot]);
  assert.deepEqual((await as(pg, ANA, "select body from messages where conversation_id = $1 order by created_at", [conv])).map((r) => r.body), ["antes de vocês chegarem", "Ana entrou no grupo"]);
  assert.deepEqual((await as(pg, ANA, "select user_id, role, name from conversation_members order by joined_at")).map((r) => [r.role, r.name]), [["owner", "Alex"], ["member", "Ana"]]);
  assert.equal((await as(pg, RUI, "select id from conversations")).length, 0);
  assert.equal((await as(pg, RUI, "select id from messages")).length, 0);
  assert.equal((await as(pg, RUI, "select id from bots")).length, 0);
  assert.equal((await as(pg, RUI, "select * from conversation_members")).length, 0);
  assert.equal((await as(pg, ANA, "select * from conversation_invites")).length, 0, "a member doesn't see the links");
});

test("a member's message is the owner's row (his botd answers it), signed by her; runs go to the owner's Bots", async () => {
  const { pg, bot, conv } = await setup();
  const [m] = await as(pg, ANA, "select * from group_send($1, 'g1:abc:lacrado', 'c-1')", [conv]);
  assert.equal(m.user_id, OWNER);
  assert.equal(m.author_user_id, ANA);
  assert.equal(m.body, "g1:abc:lacrado", "a sealed body isn't cut");
  const runs = await as(pg, OWNER, "select user_id, bot_id, status from runs where trigger_message_id = $1", [m.id]);
  assert.deepEqual(runs.map((r) => [r.user_id, r.bot_id, r.status]), [[OWNER, bot, "queued"]]);
  const [again] = await as(pg, ANA, "select * from group_send($1, 'g1:abc:lacrado', 'c-1')", [conv]);
  assert.equal(again.id, m.id, "sent twice (a retry), stored once");
  await as(pg, ANA, "select * from group_send($1, 'só pro outro', null, '{}', $2)", [conv, ["00000000-0000-4000-8000-000000000000"]]);
  assert.equal((await as(pg, OWNER, "select count(*)::int as n from runs where status = 'queued'"))[0].n, 1, "naming nobody here wakes no Bot");
  await fails(as(pg, RUI, "select group_send($1, 'oi')", [conv]), /not a member/);
  await fails(as(pg, ANA, "insert into messages (user_id, conversation_id, author_kind, body) values ($1, $2, 'user', 'direto')", [ANA, conv]), /row-level security/);
  await fails(as(pg, ANA, "insert into messages (user_id, conversation_id, author_kind, body) values ($1, $2, 'user', 'como ele')", [OWNER, conv]), /row-level security/);
  assert.equal((await as(pg, ANA, "update messages set body = 'mudei' where conversation_id = $1 returning id", [conv])).length, 0, "she can't edit the owner's rows");
});

test("reading the group isn't owning it: a member can't hang rows of her own on the owner's chat, Bots or messages", async () => {
  const { pg, bot, conv, mine } = await setup();
  const own = (sql: string, params: unknown[]) => fails(as(pg, ANA, sql, params), /row-level security/);
  await own("insert into runs (user_id, bot_id, conversation_id) values ($1, $2, $3)", [ANA, bot, conv]);
  await own("insert into conversation_bots (user_id, conversation_id, bot_id) values ($1, $2, $3)", [ANA, conv, bot]);
  await own("insert into reactions (user_id, message_id, by_kind, emoji) values ($1, $2, 'user', '👍')", [ANA, mine]);
  await own("insert into pages (user_id, conversation_id, title) values ($1, $2, 'x')", [ANA, conv]);
  await fails(as(pg, ANA, "select send_message($1, 'pelo caminho do dono')", [conv]), /row-level security/);
});

test("links: expired, revoked or for an account not yet approved don't get in; only the owner or an admin makes one", async () => {
  const { pg, conv, code } = await setup();
  await fails(as(pg, ANA, "select create_invite($1)", [conv]), /only the owner or an admin/);
  await fails(as(pg, NEW, "select join_group($1)", [code]), /not approved/);
  await as(pg, OWNER, "select revoke_invite($1)", [code]);
  await fails(as(pg, RUI, "select join_group($1)", [code]), /invite not valid/);
  const [{ create_invite: old }] = await as(pg, OWNER, "select create_invite($1)", [conv]);
  await pg.query("update conversation_invites set expires_at = now() - interval '1 minute' where code = $1", [old]);
  await fails(as(pg, RUI, "select join_group($1)", [old]), /invite not valid/);
  await as(pg, OWNER, "select set_member_role($1, $2, 'admin')", [conv, ANA]);
  const [{ create_invite: hers }] = await as(pg, ANA, "select create_invite($1, 1)", [conv]);
  assert.equal((await as(pg, RUI, "select join_group($1, 'Rui') as c", [hers]))[0].c, conv, "an admin's link works");
  await fails(as(pg, ANA, "select share_group($1)", [conv]), /not your conversation/);
});

test("roles: the owner makes admins; an admin removes members but not other admins; anyone leaves; nobody removes the owner", async () => {
  const { pg, conv, code } = await setup();
  await as(pg, RUI, "select join_group($1, 'Rui')", [code]);
  await fails(as(pg, ANA, "select set_member_role($1, $2, 'admin')", [conv, RUI]), /only the owner/);
  await as(pg, OWNER, "select set_member_role($1, $2, 'admin')", [conv, ANA]);
  await as(pg, OWNER, "select set_member_role($1, $2, 'admin')", [conv, RUI]);
  await fails(as(pg, ANA, "select remove_member($1, $2)", [conv, RUI]), /not allowed/);
  await as(pg, OWNER, "select set_member_role($1, $2, 'member')", [conv, RUI]);
  await as(pg, ANA, "select remove_member($1, $2)", [conv, RUI]);
  assert.equal((await as(pg, RUI, "select id from messages")).length, 0, "out: he reads nothing anymore");
  await fails(as(pg, ANA, "select remove_member($1, $2)", [conv, OWNER]), /the owner stays/);
  await as(pg, ANA, "select remove_member($1, $2)", [conv, ANA]);
  assert.equal((await as(pg, ANA, "select id from conversations")).length, 0, "she left");
});

test("approvals: who asked decides theirs, unless it touches the owner's accounts or Mac (owner_only); others can't", async () => {
  const { pg, bot, conv, code } = await setup();
  await as(pg, RUI, "select join_group($1, 'Rui')", [code]);
  const [m] = await as(pg, ANA, "select * from group_send($1, 'pesquisa isso')", [conv]);
  const [{ id: run }] = await pg.query<any>("select id from runs where trigger_message_id = $1", [m.id]).then((r) => r.rows);
  const card = async (ownerOnly: boolean) => {
    const { rows: [msg] } = await pg.query<any>("insert into messages (user_id, conversation_id, author_kind, author_bot_id, kind) values ($1, $2, 'bot', $3, 'approval') returning id", [OWNER, conv, bot]);
    const { rows: [a] } = await pg.query<any>("insert into approvals (user_id, message_id, bot_id, run_id, kind, summary, owner_only) values ($1, $2, $3, $4, 'step', 'x', $5) returning id", [OWNER, msg.id, bot, run, ownerOnly]);
    return a.id as string;
  };
  const free = await card(false), owners = await card(true);
  assert.equal((await as(pg, ANA, "select id from approvals")).length, 2, "she sees the group's cards");
  await fails(as(pg, RUI, "select group_decide($1, true)", [free]), /only the owner decides/);
  await fails(as(pg, ANA, "select group_decide($1, true)", [owners]), /only the owner decides/);
  await as(pg, ANA, "select group_decide($1, true)", [free]);
  assert.equal((await pg.query<any>("select status from approvals where id = $1", [free])).rows[0].status, "approved");
  await fails(as(pg, ANA, "select group_decide($1, false)", [free]), /already decided/);
  assert.equal((await as(pg, ANA, "update approvals set status = 'approved' where id = $1 returning id", [owners])).length, 0, "not by hand either");
  assert.equal((await as(pg, OWNER, "update approvals set status = 'approved' where id = $1 returning id", [owners])).length, 1, "the owner decides as always");
});

test("a question card: any member answers, and the answer wakes the owner's Bot", async () => {
  const { pg, bot, conv } = await setup();
  const { rows: [msg] } = await pg.query<any>("insert into messages (user_id, conversation_id, author_kind, author_bot_id, kind) values ($1, $2, 'bot', $3, 'question') returning id", [OWNER, conv, bot]);
  const { rows: [q] } = await pg.query<any>("insert into questions (user_id, message_id, bot_id, prompt) values ($1, $2, $3, 'Hoje ou amanhã?') returning id", [OWNER, msg.id, bot]);
  const [a] = await as(pg, ANA, "select * from group_answer($1, 'Hoje')", [q.id]);
  assert.deepEqual([a.user_id, a.author_user_id, a.body], [OWNER, ANA, "Hoje"]);
  assert.equal((await pg.query<any>("select count(*)::int as n from runs where trigger_message_id = $1 and user_id = $2", [a.id, OWNER])).rows[0].n, 1);
  await fails(as(pg, RUI, "select group_answer($1, 'Amanhã')", [q.id]), /question not found/);
});

test("the group key: sealed for members only, by the owner or someone who has it; each reads only their own; public keys are for all", async () => {
  const { pg, conv, code } = await setup();
  await as(pg, ANA, "insert into user_keys (public_key) values ($1)", ["A".repeat(44)]);
  assert.equal((await as(pg, OWNER, "select public_key from user_keys where user_id = $1", [ANA])).length, 1);
  await fails(as(pg, RUI, "insert into user_keys (user_id, public_key) values ($1, $2)", [ANA, "B".repeat(44)]), /row-level security|duplicate/);
  await fails(as(pg, OWNER, "select put_group_key($1, $2, 'k1234567', 'lacrada')", [conv, RUI]), /not a member/);
  await as(pg, RUI, "select join_group($1)", [code]);
  await fails(as(pg, ANA, "select put_group_key($1, $2, 'k1234567', 'lacrada')", [conv, RUI]), /not allowed/);
  await as(pg, OWNER, "select put_group_key($1, $2, 'k1234567', 'para-ana')", [conv, ANA]);
  await as(pg, ANA, "select put_group_key($1, $2, 'k1234567', 'para-rui')", [conv, RUI]);
  assert.deepEqual((await as(pg, ANA, "select sealed from group_keys")).map((r) => r.sealed), ["para-ana"]);
  assert.deepEqual((await as(pg, RUI, "select sealed from group_keys")).map((r) => r.sealed), ["para-rui"]);
  await as(pg, OWNER, "select remove_member($1, $2)", [conv, RUI]);
  assert.equal((await pg.query("select * from group_keys where user_id = $1", [RUI])).rows.length, 0, "out: his sealed copy goes too");
});

test("the group's permissions: the owner sets them, members read them", async () => {
  const { pg, conv } = await setup();
  await as(pg, OWNER, `update group_settings set permissions = '{"computer": true}' where conversation_id = $1`, [conv]);
  assert.deepEqual((await as(pg, ANA, "select permissions from group_settings"))[0].permissions, { computer: true });
  assert.equal((await as(pg, ANA, `update group_settings set permissions = '{"commands": true}' returning 1`)).length, 0);
});

test("attachments: a member uploads to the group's folder (only her own part), everyone in it reads, and the file goes to the owner's botd", async () => {
  const { pg, conv, code } = await setup();
  await pg.exec("alter table storage.objects enable row level security; grant all on storage.objects to authenticated; grant usage on schema storage to authenticated; grant execute on all functions in schema storage to authenticated;");
  const put = (uid: string, name: string) => as(pg, uid, "insert into storage.objects (bucket_id, name) values ('uploads', $1) returning name", [name]);
  const path = `groups/${conv}/${ANA}/x.bin`;
  await put(ANA, path);
  await fails(put(ANA, `groups/${conv}/${OWNER}/y.bin`), /row-level security/);
  await fails(put(RUI, `groups/${conv}/${RUI}/z.bin`), /row-level security/);
  assert.equal((await as(pg, OWNER, "select name from storage.objects where name = $1", [path])).length, 1, "the owner (his botd) reads it");
  assert.equal((await as(pg, RUI, "select name from storage.objects")).length, 0);
  await fails(as(pg, ANA, "select group_add_file($1, 'x', 'image/png', 10, $2)", [conv, `${OWNER}/x.bin`]), /group's folder/);
  const [{ group_add_file: file }] = await as(pg, ANA, "select group_add_file($1, 'foto.png', 'image/png', 10, $2)", [conv, path]);
  const [m] = await as(pg, ANA, "select * from group_send($1, '', null, $2)", [conv, { attachments: [{ file_id: file }] }]);
  const [f] = (await pg.query<any>("select user_id, message_id from files where id = $1", [file])).rows;
  assert.deepEqual([f.user_id, f.message_id], [OWNER, m.id]);
  await as(pg, RUI, "select join_group($1)", [code]);
  assert.equal((await as(pg, RUI, "select name from storage.objects where name = $1", [path])).length, 1, "a newcomer sees what came before");
});

test("before more testers (0051): out means out, nobody overwrites someone's key, and a pending account gets nothing", async () => {
  const { pg, conv, code, mine } = await setup();
  await as(pg, RUI, "select join_group($1, 'Rui')", [code]);
  await as(pg, OWNER, "select remove_member($1, $2)", [conv, RUI]);
  await assert.rejects(as(pg, RUI, "select join_group($1)", [code]), /invite not valid/, "removed: the old link doesn't bring him back");
  const [{ create_invite: fresh }] = await as(pg, OWNER, "select create_invite($1)", [conv]);
  await as(pg, ANA, "select remove_member($1, $2)", [conv, ANA]);
  assert.equal((await pg.query<any>("select revoked_at from conversation_invites where code = $1", [fresh])).rows[0].revoked_at, null, "leaving on your own keeps the links");

  await as(pg, ANA, "select join_group($1, 'Ana')", [fresh]);
  await as(pg, RUI, "select join_group($1, 'Rui')", [fresh]);
  await as(pg, OWNER, "select put_group_key($1, $2, 'k1234567', 'do-dono')", [conv, OWNER]);
  await as(pg, OWNER, "select put_group_key($1, $2, 'k1234567', 'para-ana')", [conv, ANA]);
  await assert.rejects(as(pg, ANA, "select put_group_key($1, $2, 'k7654321', 'outra')", [conv, RUI]), /not allowed/, "only the key she holds");
  await as(pg, ANA, "select put_group_key($1, $2, 'k1234567', 'para-rui')", [conv, RUI]);
  await as(pg, ANA, "select put_group_key($1, $2, 'k1234567', 'lixo')", [conv, OWNER]);
  await as(pg, ANA, "select put_group_key($1, $2, 'k1234567', 'lixo')", [conv, RUI]);
  const sealed = (await pg.query<any>("select user_id, sealed from group_keys order by sealed")).rows.map((r) => [r.user_id, r.sealed]);
  assert.deepEqual(sealed, [[OWNER, "do-dono"], [ANA, "para-ana"], [RUI, "para-rui"]], "nobody's copy was overwritten");
  await as(pg, OWNER, "select put_group_key($1, $2, 'k7654321', 'nova-para-rui')", [conv, RUI]);
  assert.equal((await as(pg, RUI, "select sealed from group_keys"))[0].sealed, "nova-para-rui", "the owner still replaces copies");

  const [m] = await as(pg, ANA, "select * from group_send($1, 'oi', null, $2)", [conv, { answers_question_id: mine, thread_parent_id: "00000000-0000-4000-8000-000000000000" }]);
  assert.equal(m.payload.answers_question_id, undefined, "answering is group_answer's to say");
  assert.equal(m.thread_parent_id, null, "a reply only to a message of this group");
  const [r] = await as(pg, ANA, "select * from group_send($1, 'na thread', null, $2)", [conv, { thread_parent_id: mine }]);
  assert.equal(r.thread_parent_id, mine);
  await pg.query(`insert into storage.objects (bucket_id, name) values ('uploads', $1)`, [`groups/${conv}/${ANA}/a`]);
  const [{ group_add_file: file }] = await as(pg, ANA, "select group_add_file($1, '../../.ssh/x', 'text/plain', 1, $2)", [conv, `groups/${conv}/${ANA}/a`]);
  assert.equal((await pg.query<any>("select name from files where id = $1", [file])).rows[0].name, "_.._.ssh_x");

  await pg.query("update access set status = 'denied' where user_id = $1", [ANA]);
  await assert.rejects(as(pg, ANA, "select * from group_send($1, 'ainda aqui?')", [conv]), /not a member/, "access taken away: no more messages");
});

test("0051: a pending account doesn't upload, hand off to the cloud or speak with the cloud voice; the admin's e-mail must be confirmed", async () => {
  const pg = await database();
  await pg.exec("alter table storage.objects enable row level security; grant all on storage.objects to authenticated; grant usage on schema storage to authenticated; grant execute on all functions in schema storage to authenticated;");
  await fails(as(pg, NEW, "insert into storage.objects (bucket_id, name) values ('uploads', $1)", [`${NEW}/big.bin`]), /row-level security/);
  await as(pg, ANA, "insert into storage.objects (bucket_id, name) values ('uploads', $1)", [`${ANA}/ok.bin`]);
  await fails(as(pg, NEW, "insert into cloud_state (user_id) values ($1)", [NEW]), /row-level security/);

  assert.equal((await as(pg, NEW, "select tts_take(100) as ok"))[0].ok, false, "pending: no cloud voice");
  assert.equal((await as(pg, ANA, "select tts_take(1200) as ok"))[0].ok, true);
  assert.equal((await as(pg, ANA, "select tts_take(149000) as ok"))[0].ok, false, "over a day's worth");
  assert.equal((await as(pg, RUI, "select tts_take(1200) as ok"))[0].ok, true, "each account counts its own");
  assert.equal((await as(pg, ANA, "select * from tts_usage")).length, 0, "nobody reads the counts");

  const ADMIN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  await pg.query("insert into access_admins (email) values ('admin@example.invalid')"); await pg.query("insert into auth.users (id, email, email_confirmed_at) values ($1, 'ADMIN@example.invalid', null)", [ADMIN]);
  assert.equal((await as(pg, ADMIN, "select is_admin() as a"))[0].a, false, "same address, never confirmed: not the admin");
  await pg.query("update auth.users set email_confirmed_at = now() where id = $1", [ADMIN]);
  assert.equal((await as(pg, ADMIN, "select is_admin() as a"))[0].a, true);
});
