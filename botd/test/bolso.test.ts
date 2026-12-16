// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots local: the database on this computer (src/bolso) answering like Supabase, checked with the same client
// botd uses (supabase-js): every kind of query the apps send, the access rules between two accounts, the live
// side (a new message reaches who can read it and nobody else, private channels only for their account, the
// binary broadcast), the login (this computer's key, refresh, a botd restart keeping the session) and a
// migration added later running once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, copyFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { startBolso, type BolsoServer } from "../src/bolso/index.ts";
import { addAccount, signJwt } from "../src/bolso/server.ts";
import { openBolso, migrationsDir } from "../src/bolso/db.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 2000) => { for (let t = 0; t < ms && !ok(); t += 10) await wait(10); };

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "bolso-"));
  const srv = await startBolso({ dir, port: 0 });
  const secret = readFileSync(join(dir, "segredo"), "utf8").trim();
  const key = readFileSync(join(dir, "app-key"), "utf8").trim();
  return { dir, srv, secret, key };
}
/** An account and a client signed in as it through this computer's key (the Mac app's way). */
async function account(srv: BolsoServer, key: string, email: string) {
  const id = await addAccount(srv.db, null, email);
  const r = await fetch(`${srv.url}/auth/v1/token?grant_type=bots_local`, { method: "POST", headers: { "content-type": "application/json", apikey: srv.publishableKey }, body: JSON.stringify({ key, user_id: id }) });
  const session = await r.json() as { access_token: string; refresh_token: string };
  const client = createClient(srv.url, srv.publishableKey, { accessToken: async () => session.access_token });
  return { id, client, session };
}
test("every kind of query the apps send, as one account, and the other account sees and changes nothing", async () => {
  const { srv, key } = await setup();
  const A = await account(srv, key, "a@test"), B = await account(srv, key, "b@test");
  const a = A.client, b = B.client;
  const ins = await a.from("bots").insert({ user_id: A.id, name: "Atlas", label: "Financeiro" }).select().single();
  assert.equal(ins.data?.name, "Atlas", ins.error?.message);
  const bot = ins.data!.id;
  const two = await a.from("bots").insert([{ user_id: A.id, name: "Lupa" }, { user_id: A.id, name: "Pixel" }]).select("id,name");
  assert.deepEqual(Object.keys(two.data![0]), ["id", "name"]);
  assert.equal((await a.from("bots").select("name").eq("id", bot)).data?.[0]?.name, "Atlas");
  assert.deepEqual((await a.from("bots").select("name").order("name", { ascending: false }).limit(2)).data?.map((r) => r.name), ["Pixel", "Lupa"]);
  const rng = await a.from("bots").select("name", { count: "exact" }).order("name").range(1, 2);
  assert.deepEqual([rng.data?.map((r) => r.name), rng.count], [["Lupa", "Pixel"], 3]);
  assert.deepEqual((await a.from("bots").select("name").in("name", ["Atlas", "Pixel"]).order("name")).data?.map((r) => r.name), ["Atlas", "Pixel"]);
  assert.equal((await a.from("bots").update({ label: "Contas" }).eq("id", bot).select("label").single()).data?.label, "Contas");
  assert.equal((await a.from("bots").upsert({ id: bot, user_id: A.id, name: "Atlas 2" }, { onConflict: "id" }).select("name").single()).data?.name, "Atlas 2");
  const conv = (await a.from("conversations").insert({ user_id: A.id, kind: "direct" }).select("id").single()).data!.id;
  await a.from("conversation_bots").insert({ conversation_id: conv, bot_id: bot, user_id: A.id });
  await a.from("messages").insert({ user_id: A.id, conversation_id: conv, author_kind: "user", kind: "text", body: "oi", payload: { floor: "money" } });
  assert.equal((await a.from("messages").select("body").contains("payload", { floor: "money" })).data?.length, 1);
  assert.equal((await a.from("messages").select("body").gt("created_at", "2020-01-01T00:00:00Z")).data?.length, 1);
  assert.equal((await a.from("bots").select("name").eq("name", "ninguém").maybeSingle()).data, null);
  assert.deepEqual((await a.from("bots").select("name").is("label", null).order("name")).data?.map((r) => r.name), ["Lupa", "Pixel"]);
  assert.equal((await a.from("bots").select("name").not("label", "is", null)).data?.length, 1);
  assert.equal((await a.from("conversation_bots").insert({ conversation_id: conv, bot_id: bot, user_id: A.id })).status, 409, "a duplicate is a 409, as on Supabase");
  assert.ok(!(await a.rpc("my_features")).error);
  // The Mac sends a message with an empty list of mentions: "malformed array literal" before (Alex 08/11).
  for (const mentions of [[], [bot]]) {
    const sent = await a.rpc("send_message", { p_conversation: conv, p_body: `com ${mentions.length}`, p_client_id: null, p_payload: {}, p_mentions: mentions });
    assert.ok(!sent.error, sent.error?.message);
  }
  assert.ok(!(await a.from("bots").delete().eq("name", "Pixel")).error);
  assert.equal((await a.from("bots").select("id")).data?.length, 2);
  assert.equal((await b.from("bots").select("name")).data?.length, 0, "the other account sees nothing");
  assert.equal((await b.from("bots").update({ name: "roubado" }).eq("id", bot).select()).data?.length ?? 0, 0, "and changes nothing");
  assert.equal((await a.from("bolso_sessions").select("*")).status, 404, "botd's own tables aren't reachable");
  srv.server.close();
  await srv.db.close();
});

test("live: a new message reaches who can read it, private channels open only for their account, broadcast arrives", async () => {
  const { srv, key } = await setup();
  const A = await account(srv, key, "a@test"), A2 = await account(srv, key, "a@test"), B = await account(srv, key, "b@test");
  const conv = (await A.client.from("conversations").insert({ user_id: A.id, kind: "direct" }).select("id").single()).data!.id;
  const gotA: any[] = [], gotB: any[] = [];
  const sub = (c: SupabaseClient, name: string, opts: any, on?: (ch: any) => any) => new Promise<string>((done) => {
    let ch = c.channel(name, opts);
    if (on) ch = on(ch);
    ch.subscribe((st: string) => { if (st !== "CLOSED") done(st); });
  });
  assert.equal(await sub(A.client, "a", {}, (ch) => ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conv}` }, (p: any) => gotA.push(p))), "SUBSCRIBED");
  assert.equal(await sub(B.client, "b", {}, (ch) => ch.on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (p: any) => gotB.push(p))), "SUBSCRIBED");
  await A.client.from("messages").insert({ user_id: A.id, conversation_id: conv, author_kind: "user", kind: "text", body: "ao vivo" });
  await until(() => gotA.length > 0);
  assert.equal(gotA[0]?.new?.body, "ao vivo");
  await wait(100);
  assert.equal(gotB.length, 0, "the other account doesn't get it");

  const topic = `screen:${A.id}`, heard: any[] = [];
  const own = A.client.channel(topic, { config: { private: true } });
  assert.equal(await new Promise((d) => own.subscribe((st) => d(st))), "SUBSCRIBED");
  assert.equal(await sub(A2.client, topic, { config: { private: true } }, (ch) => ch.on("broadcast", { event: "frame" }, (p: any) => heard.push(p))), "SUBSCRIBED");
  assert.equal(await sub(B.client, topic, { config: { private: true } }), "CHANNEL_ERROR", "someone else's screen channel stays shut");
  await own.send({ type: "broadcast", event: "frame", payload: { n: 1 } });
  await until(() => heard.length > 0);
  assert.equal(heard[0]?.payload?.n, 1);
  for (const c of [A.client, A2.client, B.client]) await c.removeAllChannels();
  srv.server.close();
  await srv.db.close();
});

test("login: only this computer's key opens a session; it renews, and a botd restart keeps it", async () => {
  const { srv, key, dir } = await setup();
  const A = await account(srv, key, "a@test");
  const bad = await fetch(`${srv.url}/auth/v1/token?grant_type=bots_local`, { method: "POST", body: JSON.stringify({ key: "x".repeat(key.length), user_id: A.id }), headers: { "content-type": "application/json" } });
  assert.equal(bad.status, 400);
  const forged = createClient(srv.url, srv.publishableKey, { accessToken: async () => signJwt({ sub: A.id, role: "authenticated" }, "not-the-secret") });
  assert.notEqual((await forged.from("bots").select("id")).status, 200, "a token this computer didn't sign is refused");
  const me = await (await fetch(`${srv.url}/auth/v1/user`, { headers: { authorization: `Bearer ${A.session.access_token}` } })).json() as { id: string };
  assert.equal(me.id, A.id);
  srv.server.close();
  await srv.db.close();
  // Same folder, a new botd: the refresh token still works.
  const again = await startBolso({ dir, port: 0 });
  const r = await fetch(`${again.url}/auth/v1/token?grant_type=refresh_token`, { method: "POST", body: JSON.stringify({ refresh_token: A.session.refresh_token }), headers: { "content-type": "application/json" } });
  assert.equal(r.status, 200);
  const reuse = await fetch(`${again.url}/auth/v1/token?grant_type=refresh_token`, { method: "POST", body: JSON.stringify({ refresh_token: A.session.refresh_token }), headers: { "content-type": "application/json" } });
  assert.equal(reuse.status, 400, "a refresh token works once");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "local.json"), "utf8")).url, again.url);
  again.server.close();
  await again.db.close();
});

test("a migration added in a later botd runs once, on the next start", async () => {
  const mig = mkdtempSync(join(tmpdir(), "bolso-mig-"));
  for (const f of readdirSync(migrationsDir())) copyFileSync(join(migrationsDir(), f), join(mig, f));
  const data = join(mkdtempSync(join(tmpdir(), "bolso-db-")), "banco");
  mkdirSync(data, { recursive: true });
  const first = await openBolso(data, mig);
  assert.equal(first.applied.length, readdirSync(mig).filter((f) => f.endsWith(".sql")).length);
  await first.db.close();
  writeFileSync(join(mig, "29991231000000_nova.sql"), "create table public.nova (id int);");
  const second = await openBolso(data, mig);
  assert.deepEqual(second.applied, ["29991231000000_nova.sql"]);
  await second.db.close();
  const third = await openBolso(data, mig);
  assert.deepEqual(third.applied, []);
  await third.db.close();
});

test("bringing the account's data home: what it can read on the server, with its ids, counted; again adds only what's new", async () => {
  const { bringHome } = await import("../src/bolso/import.ts");
  const cloud = await setup(), home = await setup();   // the "server" is another database of this kind, standing in for Supabase
  const A = await account(cloud.srv, cloud.key, "a@test"), B = await account(cloud.srv, cloud.key, "b@test");
  const bot = (await A.client.rpc("create_bot", { p_name: "Atlas" })).data as string;
  const conv = (await A.client.from("conversation_bots").select("conversation_id").eq("bot_id", bot).single()).data!.conversation_id;
  for (let i = 0; i < 3; i++) await A.client.from("messages").insert({ user_id: A.id, conversation_id: conv, author_kind: "user", kind: "text", body: `oi ${i}` });
  await B.client.rpc("create_bot", { p_name: "Do outro" });
  const runsBefore = (await A.client.from("runs").select("id")).data!.length;

  const counts = await bringHome(A.client, home.srv.db, { id: A.id, email: "a@test" });
  const n = (t: string) => counts.find((c) => c.table === t);
  assert.deepEqual([n("bots")?.server, n("bots")?.here], [1, 1], "only this account's Bot");
  assert.deepEqual([n("messages")?.server, n("messages")?.here], [3, 3]);
  assert.equal(n("runs")?.here, runsBefore, "copied runs, and no new greeting queued by the copy");
  assert.equal(n("conversations")?.here, 1, "no second conversation made by a trigger");
  const local = createClient(home.srv.url, home.srv.publishableKey, { accessToken: async () =>
    ((await (await fetch(`${home.srv.url}/auth/v1/token?grant_type=bots_local`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: home.key, user_id: A.id }) })).json()) as { access_token: string }).access_token });
  assert.equal((await local.from("bots").select("id,name").single()).data?.id, bot, "same id, readable by the account here");

  await A.client.from("messages").insert({ user_id: A.id, conversation_id: conv, author_kind: "user", kind: "text", body: "nova" });
  const again = await bringHome(A.client, home.srv.db, { id: A.id, email: "a@test" });
  assert.equal(again.find((c) => c.table === "messages")?.here, 4, "the second time adds only the new one");
  for (const s of [cloud.srv, home.srv]) { s.server.close(); await s.db.close(); }
});

// Alex, 16/11: the screen sat at "37 de 37" because a routine run made on this computer took the same slot (routine,
// time) as the server's under another id, and the mirror stopped on the unique key. The server's wins.
test("bringing home: a row here holding the same slot of another unique key under a different id gives way to the server's", async () => {
  const { bringHome } = await import("../src/bolso/import.ts");
  const cloud = await setup(), home = await setup();
  const A = await account(cloud.srv, cloud.key, "a@test");
  const bot = (await A.client.rpc("create_bot", { p_name: "Atlas" })).data as string;
  const routine = (await A.client.from("routines").insert({ user_id: A.id, bot_id: bot, name: "Vagas", cron: "0 8 * * *", timezone: "America/Sao_Paulo", instructions: "x" }).select("id").single()).data!.id as string;
  const at = "2026-11-15T11:00:00.000Z";
  const me = { id: A.id, email: "a@test" };
  await bringHome(A.client, home.srv.db, me);
  // This computer ran the routine for 08:00 on its own (another id), then the server got its own run for the same slot.
  await home.srv.db.query(`insert into public.routine_runs (id, user_id, routine_id, scheduled_for, status) values (gen_random_uuid(), $1, $2, $3, 'done')`, [A.id, routine, at]);
  const server = (await A.client.from("routine_runs").insert({ user_id: A.id, routine_id: routine, scheduled_for: at, status: "done" }).select("id").single()).data!.id as string;
  await bringHome(A.client, home.srv.db, me);
  const here = await home.srv.db.query<{ id: string }>(`select id from public.routine_runs where routine_id = $1`, [routine]);
  assert.deepEqual(here.rows.map((r) => r.id), [server], "the server's run, once");
  for (const s of [cloud.srv, home.srv]) { s.server.close(); await s.db.close(); }
});

test("attachments: each account writes, reads and removes only its own folder, in the forms both clients send, and they come home with the data", async () => {
  const { bringHome } = await import("../src/bolso/import.ts");
  const { srv, key, dir } = await setup();
  const A = await account(srv, key, "a@test"), B = await account(srv, key, "b@test");
  const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255, 254, 10, 13]);   // bytes that break as text
  const path = `${A.id}/conv/foto.png`;
  // supabase-js sends a Blob as a form (the Windows app, botd).
  const up = await A.client.storage.from("uploads").upload(path, new Blob([picture], { type: "image/png" }), { contentType: "image/png" });
  assert.ok(!up.error, up.error?.message);
  assert.deepEqual([...readFileSync(join(dir, "arquivos", "uploads", A.id, "conv", "foto.png"))], [...picture], "the bytes on disk, whole");
  const down = await A.client.storage.from("uploads").download(path);
  assert.deepEqual([...new Uint8Array(await down.data!.arrayBuffer())], [...picture]);
  assert.equal(down.data!.type, "image/png");
  // The raw body (a Buffer, as the bridge forwards some clients' uploads), upsert replacing it.
  const raw = await fetch(`${srv.url}/storage/v1/object/uploads/${path}`, { method: "POST", headers: { authorization: `Bearer ${A.session.access_token}`, "content-type": "image/png", "x-upsert": "true" }, body: Buffer.from([1, 2, 3]) });
  assert.equal(raw.status, 200);
  assert.deepEqual([...new Uint8Array(await (await A.client.storage.from("uploads").download(path)).data!.arrayBuffer())], [1, 2, 3]);
  assert.ok((await A.client.storage.from("uploads").upload(path, new Blob([picture]))).error, "without upsert, one already there stays");
  // The other account: can't read it, can't write in A's folder, can't remove it.
  assert.ok((await B.client.storage.from("uploads").download(path)).error, "B can't read A's file");
  assert.ok((await B.client.storage.from("uploads").upload(`${A.id}/x.png`, new Blob([picture]))).error, "nor write in A's folder");
  assert.equal((await B.client.storage.from("uploads").remove([path])).data?.length, 0, "nor remove it");
  for (const method of ["GET", "POST"]) {
    const out = await fetch(`${srv.url}/storage/v1/object/uploads/${A.id}/..%2F..%2F..%2Fsegredo`, { method, headers: { authorization: `Bearer ${A.session.access_token}`, "content-type": "text/plain" }, body: method === "POST" ? "x" : undefined });
    assert.equal(out.status, 400, `no way out of the folder (${method})`);
  }
  assert.notEqual(readFileSync(join(dir, "segredo"), "utf8"), "x");
  const listed = await A.client.storage.from("uploads").list(A.id);
  assert.deepEqual(listed.data?.map((e) => [e.name, e.id === null]), [["conv", true]]);

  // Coming home: A's files (only A's) from the "server" to this computer's folder.
  const home = await setup();
  await B.client.storage.from("uploads").upload(`${B.id}/dele.png`, new Blob([picture]));
  const counts = await bringHome(A.client, home.srv.db, { id: A.id, email: "a@test" }, undefined, home.srv.files);
  assert.deepEqual(counts.find((c) => c.table === "arquivos"), { table: "arquivos", server: 1, here: 1 });
  assert.deepEqual([...readFileSync(join(home.srv.files, "uploads", A.id, "conv", "foto.png"))], [1, 2, 3]);
  const again = await bringHome(A.client, home.srv.db, { id: A.id, email: "a@test" }, undefined, home.srv.files);
  assert.equal(again.find((c) => c.table === "arquivos")?.here, 1, "again: nothing fetched twice");

  assert.equal((await A.client.storage.from("uploads").remove([path])).data?.length, 1);
  assert.ok((await A.client.storage.from("uploads").download(path)).error, "gone");
  for (const s of [srv, home.srv]) { s.server.close(); await s.db.close(); }
});

/** A client on this computer's database signed in as an account that came from the server (same id). */
async function localAs(srv: BolsoServer, key: string, id: string) {
  const s = await (await fetch(`${srv.url}/auth/v1/token?grant_type=bots_local`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, user_id: id }) })).json() as { access_token: string };
  return createClient(srv.url, srv.publishableKey, { accessToken: async () => s.access_token });
}
const botNames = async (c: SupabaseClient) => ((await c.from("bots").select("name").order("name")).data ?? []).map((r) => r.name as string);

test("switching: Bots deleted on this computer stay deleted on the server when it's turned off, and don't come back when it's turned on again (Alex 14/11)", async () => {
  const { bringHome } = await import("../src/bolso/import.ts");
  const { sendBack, markInSync, needsSendBack } = await import("../src/bolso/sync.ts");
  const cloud = await setup();   // the "server"
  const A = await account(cloud.srv, cloud.key, "a@test");
  for (const n of ["Atlas", "Lupa", "Pixel"]) await A.client.rpc("create_bot", { p_name: n });
  const home = await setup();
  const me = { id: A.id, email: "a@test" };
  // Turning on (main.ts): whatever is noted goes first (a new database: nothing, and nothing on the server is touched).
  assert.equal(await needsSendBack(home.srv.db), false);
  await sendBack(A.client, home.srv.db, me);
  assert.deepEqual(await botNames(A.client), ["Atlas", "Lupa", "Pixel"], "a new database deletes nothing on the server");
  await bringHome(A.client, home.srv.db, me);
  await markInSync(home.srv.db, A.id);
  const local = await localAs(home.srv, home.key, A.id);
  assert.deepEqual(await botNames(local), ["Atlas", "Lupa", "Pixel"]);

  // On this computer: every Bot deleted, one new; on the server meanwhile (the iPhone there), one more.
  assert.ok(!(await local.from("bots").delete().neq("name", "")).error);
  assert.ok(!(await local.rpc("create_bot", { p_name: "Novo" })).error);
  await A.client.rpc("create_bot", { p_name: "Do iPhone" });

  // Turned off: what changed here goes to the server, deletions included.
  assert.equal(await needsSendBack(home.srv.db), true);
  const sent = await sendBack(A.client, home.srv.db, me);
  assert.equal(sent?.left, 0, sent?.error);
  assert.deepEqual(await botNames(A.client), ["Do iPhone", "Novo"], "the deleted Bots are gone from the server too");
  const convs = (await A.client.from("conversation_bots").select("bot_id")).data ?? [];
  assert.equal(convs.length, 2, "and their conversations");
  assert.equal(await needsSendBack(home.srv.db), false, "nothing left noted");

  // Back on the server for a while: the iPhone deletes "Novo". Turned on again: the mirror, nothing comes back.
  await A.client.from("bots").delete().eq("name", "Novo");
  await sendBack(A.client, home.srv.db, me);
  await bringHome(A.client, home.srv.db, me);
  await markInSync(home.srv.db, A.id);
  assert.deepEqual(await botNames(local), ["Do iPhone"], "deleted here or there, it stays deleted");
  const n = async (c: SupabaseClient, t: string) => (await c.from(t).select("*", { count: "exact", head: true })).count;
  for (const t of ["conversations", "conversation_bots", "messages"]) assert.equal(await n(local, t), await n(A.client, t), `${t}: the same on both sides`);
  for (const s of [cloud.srv, home.srv]) { s.server.close(); await s.db.close(); }
});

test("switching, a database from before the notes (Alex's, since 08/11): compared once by when it was filled", async () => {
  const { bringHome } = await import("../src/bolso/import.ts");
  const { sendBack, needsSendBack } = await import("../src/bolso/sync.ts");
  const cloud = await setup();
  const A = await account(cloud.srv, cloud.key, "a@test");
  for (const n of ["Atlas", "Lupa"]) await A.client.rpc("create_bot", { p_name: n });
  const home = await setup();
  const me = { id: A.id, email: "a@test" };
  await bringHome(A.client, home.srv.db, me);   // the old way: no in_sync_at
  const local = await localAs(home.srv, home.key, A.id);
  // What the old botd did with no notes: a Bot deleted, a Bot made.
  assert.ok(!(await local.from("bots").delete().eq("name", "Atlas")).error);
  assert.ok(!(await local.rpc("create_bot", { p_name: "Novo" })).error);
  await home.srv.db.exec(`truncate public.bolso_pending; delete from public.bolso_sync`);
  assert.equal(await needsSendBack(home.srv.db), true, "an old database that was the server");
  const sent = await sendBack(A.client, home.srv.db, me);
  assert.equal(sent?.left, 0, sent?.error);
  assert.deepEqual(await botNames(A.client), ["Lupa", "Novo"]);
  assert.equal(await needsSendBack(home.srv.db), false, "compared once");
  for (const s of [cloud.srv, home.srv]) { s.server.close(); await s.db.close(); }
});

test("pairing an iPhone: the Mac's code opens a session once; from outside (the bridge), neither the code request nor the Mac's key work", async () => {
  const { srv, key, dir } = await setup();
  const A = await account(srv, key, "a@test");
  const pair = await fetch(`${srv.url}/bolso/v1/pair`, { method: "POST", headers: { authorization: `Bearer ${A.session.access_token}` } });
  const p = await pair.json() as { code: string; bridge: string; host: string; expires_at: string };
  assert.equal(pair.status, 200);
  assert.match(p.host, /^[a-f0-9]{32}$/);
  assert.equal(p.host, JSON.parse(readFileSync(join(dir, "ponte.json"), "utf8")).host);
  const viaBridge = (path: string, body: unknown) => fetch(`${srv.url}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-bots-bridge": "1" }, body: JSON.stringify(body) });
  const phone = await viaBridge("/auth/v1/token?grant_type=bots_pair", { code: p.code });
  assert.equal(phone.status, 200);
  assert.equal(((await phone.json()) as { user: { id: string } }).user.id, A.id);
  assert.equal((await viaBridge("/auth/v1/token?grant_type=bots_pair", { code: p.code })).status, 400, "a code works once");
  assert.equal((await viaBridge("/auth/v1/token?grant_type=bots_local", { key, user_id: A.id })).status, 403, "the Mac's key only on the Mac");
  assert.equal((await fetch(`${srv.url}/bolso/v1/pair`, { method: "POST", headers: { authorization: `Bearer ${A.session.access_token}`, "x-bots-bridge": "1" } })).status, 403, "no new codes from outside");
  assert.equal((await fetch(`${srv.url}/bolso/v1/pair`, { method: "POST" })).status, 401);
  srv.server.close(); await srv.db.close();
});

test("Backup no iCloud: sealed with the account's key, the last 7 kept, and back on a new Mac only with that key", async () => {
  const { makeBackup, listBackups, restoreBackup, startBackups } = await import("../src/bolso/backup.ts");
  const { randomBytes } = await import("node:crypto");
  const { srv, key: appKey } = await setup();
  const A = await account(srv, appKey, "a@test");
  await A.client.rpc("create_bot", { p_name: "Atlas" });
  const icloud = mkdtempSync(join(tmpdir(), "icloud-")), folder = join(icloud, ".bots", "backups");
  const key = randomBytes(32);
  for (let d = 1; d <= 9; d++) await makeBackup(srv.db, key, A.id, folder, new Date(`2026-10-${String(d).padStart(2, "0")}T12:00:00Z`));
  const kept = listBackups(folder, A.id);
  assert.equal(kept.length, 7, "only the last 7");
  assert.ok(!readFileSync(kept[0].file).includes(Buffer.from("Atlas")), "nothing readable in iCloud");
  // A new Mac: the newest backup becomes its database, then opens normally (with its migrations).
  const fresh = join(mkdtempSync(join(tmpdir(), "novo-mac-")), "bolso");
  mkdirSync(fresh);
  await assert.rejects(restoreBackup(kept[0].file, randomBytes(32), join(fresh, "banco")), /doesn't open/);
  await restoreBackup(kept[0].file, key, join(fresh, "banco"));
  const back = await startBolso({ dir: fresh, port: 0 });
  assert.equal((await back.db.query<{ name: string }>(`select name from public.bots`)).rows[0]?.name, "Atlas");
  back.server.close(); await back.db.close();
  // Daily: nothing new while the newest is less than a day old; nothing at all when turned off or without the key.
  const before = listBackups(folder, A.id).length;
  const stop = startBackups({ db: srv.db, key: () => key, userId: A.id, off: () => true, folder });
  stop();
  assert.equal(listBackups(folder, A.id).length, before);
  srv.server.close(); await srv.db.close();
});

test("Backup on Windows: iCloud for Windows' folder when it's there, else OneDrive's, else nowhere", async () => {
  const { cloudDrive, backupFolder } = await import("../src/bolso/backup.ts");
  const home = "C:\\Users\\ana", icloud = join(home, "iCloudDrive");
  assert.equal(cloudDrive("win32", home, { OneDrive: "D:\\OneDrive" }, (p) => p === icloud), icloud);
  assert.equal(cloudDrive("win32", home, { OneDrive: "D:\\OneDrive" }, () => false), "D:\\OneDrive");
  assert.equal(cloudDrive("win32", home, {}, () => false), null);
  assert.equal(backupFolder(null), null, "no cloud drive: no backup");
  assert.equal(cloudDrive("darwin", "/Users/ana"), join("/Users/ana", "Library", "Mobile Documents", "com~apple~CloudDocs"));
});
