// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots na nuvem, in the database (migrations 0042 and 0045): who may work (with the option on, only the cloud;
// off, only the Mac, as before), turning it on and off, claim_run refusing the other, and the supervisor's poll.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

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
    grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated, anon;`);
  return pg;
}

/** Runs `text` as `uid` (RLS on), like a signed-in client. */
async function as(pg: PGlite, uid: string, text: string, params: unknown[] = []) {
  await pg.exec(`reset role; set request.jwt.claim.sub = '${uid}'; set role authenticated;`);
  try { return (await pg.query(text, params)).rows as any[]; } finally { await pg.exec("reset role;"); }
}

async function setup() {
  const pg = await database();
  const [{ id: mac }] = await as(pg, USER, `insert into computers (user_id, name, kind, status, last_seen_at) values ($1, 'Mac', 'host', 'awake', now()) returning id`, [USER]);
  const [{ id: cloud }] = await as(pg, USER, `insert into computers (user_id, name, kind, status, last_seen_at) values ($1, 'nuvem', 'cloud', 'awake', now()) returning id`, [USER]);
  await as(pg, USER, "insert into user_settings (user_id) values ($1) on conflict do nothing", [USER]);
  const [{ create_bot: bot }] = await as(pg, USER, "select create_bot()");
  await as(pg, USER, "update runs set status = 'cancelled'"); // the introduction
  const [{ conversation_id: conv }] = await as(pg, USER, "select conversation_id from conversation_bots where bot_id = $1", [bot]);
  return { pg, mac, cloud, bot, conv };
}
const lease = async (pg: PGlite, computer: string) => (await as(pg, USER, "select take_lease($1, 60) as l", [computer]))[0].l;
const macAway = (pg: PGlite, mac: string) => pg.query(`update computers set last_seen_at = now() - interval '5 minutes' where id = $1`, [mac]);
const macBack = (pg: PGlite, mac: string) => pg.query(`update computers set last_seen_at = now(), status = 'awake' where id = $1`, [mac]);
const say = (pg: PGlite, conv: string, body = "oi") => as(pg, USER, "select send_message($1, $2)", [conv, body]);
const claim = async (pg: PGlite, computer: string) => { const r = (await as(pg, USER, "select * from claim_run($1)", [computer]))[0]; return r?.id ? r : null; };

const cloudOn = (pg: PGlite, on = true) => as(pg, USER, "update user_settings set cloud_standby = $1", [on]);

test("option off (everyone today): the Mac answers, the cloud gets no lease and no work, even with the Mac off", async () => {
  const { pg, mac, cloud, conv } = await setup();
  assert.deepEqual(await lease(pg, mac), { held: true, fresh: true });
  assert.deepEqual(await lease(pg, cloud), { held: false, reason: "cloud_off" });
  await say(pg, conv);
  assert.equal(await claim(pg, cloud), null, "the cloud never works with the option off");
  await macAway(pg, mac);
  assert.deepEqual(await lease(pg, cloud), { held: false, reason: "cloud_off" }, "not even with the Mac off");
  assert.equal((await claim(pg, mac))?.claimed_by, mac);
});

test("option on: the cloud answers all the time, Mac on or off; the Mac holds nothing and claim_run refuses it (an old Mac too)", async () => {
  const { pg, mac, cloud, conv } = await setup();
  await cloudOn(pg);
  assert.deepEqual(await lease(pg, mac), { held: false, reason: "cloud_on" });
  assert.deepEqual(await lease(pg, cloud), { held: true, fresh: true }, "with the Mac on and heartbeating");
  assert.deepEqual(await lease(pg, cloud), { held: true, fresh: false });
  await say(pg, conv);
  assert.equal(await claim(pg, mac), null, "an old Mac (no take_lease) calling claim_run gets nothing");
  assert.equal((await claim(pg, cloud))?.claimed_by, cloud);
});

test("turning it off: the cloud loses the lease at its next round and gets no new work; the Mac answers again", async () => {
  const { pg, mac, cloud, conv } = await setup();
  await cloudOn(pg);
  await lease(pg, cloud);
  await say(pg, conv);
  const run = await claim(pg, cloud);
  await cloudOn(pg, false);
  assert.deepEqual(await lease(pg, cloud), { held: false, reason: "cloud_off" });
  assert.equal((await pg.query<any>("select count(*)::int n from botd_leases")).rows[0].n, 0, "the cloud holds nothing");
  // The cloud's run finishes there; the Bot's next message goes to the Mac once it ends.
  await say(pg, conv, "mais");
  assert.equal(await claim(pg, mac), null, "the Bot is still busy in the cloud");
  await pg.query("update runs set status = 'done', finished_at = now() where id = $1", [run.id]);
  assert.equal(await claim(pg, cloud), null);
  assert.equal((await claim(pg, mac))?.claimed_by, mac);
  assert.deepEqual(await lease(pg, mac), { held: true, fresh: true });
});

test("turning it on with the Mac off: what the Mac left running ends as interrupted; with the Mac on, its turn is left to finish", async () => {
  const { pg, mac, cloud, bot, conv } = await setup();
  await say(pg, conv);
  const onMac = await claim(pg, mac);
  await cloudOn(pg);
  assert.equal((await lease(pg, cloud)).held, true);
  const [kept] = await pg.query<any>("select status from runs where id = $1", [onMac.id]).then((r) => r.rows);
  assert.equal(kept.status, "running", "the Mac is on: it finishes its own turn");
  await lease(pg, cloud).then(() => pg.query("delete from botd_leases"));
  await macAway(pg, mac);
  assert.deepEqual(await lease(pg, cloud), { held: true, fresh: true });
  const [left] = await pg.query<any>("select status, error from runs where id = $1", [onMac.id]).then((r) => r.rows);
  assert.deepEqual({ ...left }, { status: "error", error: "mac_offline" });
  await say(pg, conv, "de novo");
  assert.equal((await claim(pg, cloud))?.bot_id, bot);
});

test("someone else's computer is refused; nobody reads another account's lease", async () => {
  const { pg, cloud } = await setup();
  await cloudOn(pg);
  await lease(pg, cloud);
  await assert.rejects(as(pg, OTHER, "select take_lease($1, 60)", [cloud]), /not your computer/);
  assert.equal((await as(pg, OTHER, "select count(*)::int n from botd_leases"))[0].n, 0);
});
test("the supervisor's poll needs its secret, returns who has the cloud on and clears the hand-offs it read", async () => {
  const { pg } = await setup();
  await pg.query(`insert into cloud_config values ('supervisor_secret_sha256', $1)`, [createHash("sha256").update("s3cret").digest("hex")]);
  await as(pg, USER, "update user_settings set cloud_standby = true");
  await as(pg, USER, "insert into cloud_state (user_id, handoff, handoff_at) values ($1, 'sealed-thing', now())", [USER]);
  await assert.rejects(as(pg, OTHER, "select * from cloud_supervisor_poll('wrong')"), /not the supervisor/);
  const first = await as(pg, OTHER, "select * from cloud_supervisor_poll('s3cret')");
  assert.equal(first.length, 1);
  assert.equal(first[0].user_id, USER);
  assert.equal(first[0].enabled, true);
  assert.equal(first[0].handoff, "sealed-thing");
  assert.equal(first[0].mac_seen, true, "the Mac heartbeats in this setup");
  const again = await as(pg, OTHER, "select * from cloud_supervisor_poll('s3cret')");
  assert.equal(again[0].handoff, null, "a hand-off is used once");
  // Turned off later: still listed (enrolled), so the supervisor can put its cloud botd away.
  await as(pg, USER, "update user_settings set cloud_standby = false");
  const off = await as(pg, OTHER, "select * from cloud_supervisor_poll('s3cret')");
  assert.deepEqual(off.map((r) => r.enabled), [false]);
});

test("waking: a message for someone with the cloud on and the Mac off never fails, even without pg_net", async () => {
  const { pg, mac, conv } = await setup();
  await pg.query(`insert into cloud_config values ('wake_url', 'https://47900-x.instabox.tech/wake')`);
  await as(pg, USER, "update user_settings set cloud_standby = true");
  await macAway(pg, mac);
  await say(pg, conv);
  assert.equal((await pg.query<any>("select count(*)::int n from runs where status = 'queued'")).rows[0].n, 1);
});
