// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Local by default (Alex 14/11): how a computer's database starts for the apps. A new account has nothing to bring,
// so the app writes ativo.json and botd makes its row at start (this computer's key then signs it in); "Restaurar de
// um backup" (bolso/restaurar.json) puts a backup back before the database opens, with the first key here that opens
// it, makes its account this computer's and answers in restaurar-resultado.json, once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { startBolso } from "../src/bolso/index.ts";
import { addAccount } from "../src/bolso/server.ts";
import { localKeys, makeBackup } from "../src/bolso/backup.ts";

const fresh = () => { const d = join(mkdtempSync(join(tmpdir(), "bolso-start-")), "bolso"); mkdirSync(d); return d; };
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const signIn = async (url: string, dir: string, userId: string) => fetch(`${url}/auth/v1/token?grant_type=bots_local`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ key: readFileSync(join(dir, "app-key"), "utf8").trim(), user_id: userId }) });

test("a new account: ativo.json written by the app makes its row at start, and this computer's key signs it in", async () => {
  const dir = fresh(), id = "2b7c1d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f";
  writeFileSync(join(dir, "ativo.json"), JSON.stringify({ user_id: id, email: "nova@test", since: new Date().toISOString() }));
  const srv = await startBolso({ dir, port: 0 });
  const r = await signIn(srv.url, dir, id);
  assert.equal(r.status, 200, await r.clone().text());
  const s = await r.json() as { access_token: string; user: { email: string } };
  assert.equal(s.user.email, "nova@test");
  const client = createClient(srv.url, srv.publishableKey, { accessToken: async () => s.access_token });
  assert.equal((await client.from("bots").insert({ user_id: id, name: "Atlas" }).select("name").single()).data?.name, "Atlas");
  srv.server.close(); await srv.db.close();
  // A restart doesn't make it twice.
  const again = await startBolso({ dir, port: 0 });
  assert.equal((await again.db.query<{ n: number }>(`select count(*)::int as n from auth.users`)).rows[0].n, 1);
  again.server.close(); await again.db.close();
});

test("Restaurar de um backup: the backup becomes the database before it opens, with the key that opens it, once", async () => {
  // The old computer: an account with a Bot, backed up with its key.
  const old = fresh(), key = randomBytes(32);
  const srv = await startBolso({ dir: old, port: 0 });
  const id = await addAccount(srv.db, null, "pessoa@test");
  await srv.db.query(`insert into public.bots (user_id, name) values ($1, 'Lupa')`, [id]);
  const folder = join(mkdtempSync(join(tmpdir(), "icloud-")), ".bots", "backups");
  const file = await makeBackup(srv.db, key, id, folder);
  srv.server.close(); await srv.db.close();

  // The new computer asks for it; the right key is the second one it has.
  const dir = fresh();
  writeFileSync(join(dir, "restaurar.json"), JSON.stringify({ file, user_id: id, email: "Pessoa@Test" }));
  const back = await startBolso({ dir, port: 0, keys: () => [randomBytes(32), key] });
  assert.deepEqual((await back.db.query<{ name: string }>(`select name from public.bots`)).rows.map((r) => r.name), ["Lupa"]);
  assert.equal(read(join(dir, "restaurar-resultado.json")).ok, true);
  assert.equal(existsSync(join(dir, "restaurar.json")), false, "asked once");
  const active = read(join(dir, "ativo.json"));
  assert.deepEqual([active.user_id, active.email], [id, "pessoa@test"]);
  assert.equal((await signIn(back.url, dir, id)).status, 200);
  back.server.close(); await back.db.close();
});

test("Restaurar de um backup: no key that opens it, or another account's file, changes nothing and says why", async () => {
  const old = fresh(), key = randomBytes(32);
  const srv = await startBolso({ dir: old, port: 0 });
  const id = await addAccount(srv.db, null, "pessoa@test");
  const folder = join(mkdtempSync(join(tmpdir(), "icloud-")), ".bots", "backups");
  const file = await makeBackup(srv.db, key, id, folder);
  srv.server.close(); await srv.db.close();

  const dir = fresh();
  writeFileSync(join(dir, "restaurar.json"), JSON.stringify({ file, user_id: id, email: "pessoa@test" }));
  const a = await startBolso({ dir, port: 0, keys: () => [randomBytes(32)] });
  assert.equal(read(join(dir, "restaurar-resultado.json")).error, "no_key");
  assert.equal(existsSync(join(dir, "ativo.json")), false);
  assert.equal((await a.db.query<{ n: number }>(`select count(*)::int as n from auth.users`)).rows[0].n, 0);
  a.server.close(); await a.db.close();

  writeFileSync(join(dir, "restaurar.json"), JSON.stringify({ file, user_id: "9b7c1d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f", email: "outra@test" }));
  const b = await startBolso({ dir, port: 0, keys: () => [key] });
  assert.equal(read(join(dir, "restaurar-resultado.json")).error, "not_this_account");
  b.server.close(); await b.db.close();
});

test("the keys a backup may need: e2e.key, the copies kept beside it, and the cloud drive's", () => {
  const data = mkdtempSync(join(tmpdir(), "keys-")), drive = mkdtempSync(join(tmpdir(), "drive-"));
  const k = () => randomBytes(32);
  const [a, b, c] = [k(), k(), k()];
  writeFileSync(join(data, "e2e.key"), a.toString("base64"));
  writeFileSync(join(data, "e2e.key.2026-11-01T10-00-00Z.bak"), b.toString("base64"));
  writeFileSync(join(data, "e2e.key.tmp"), "nada");
  mkdirSync(join(drive, ".bots"));
  writeFileSync(join(drive, ".bots", "chave-abc"), c.toString("base64"));
  assert.deepEqual(localKeys(data, drive).map((x) => x.toString("hex")).sort(), [a, b, c].map((x) => x.toString("hex")).sort());
  assert.deepEqual(localKeys(join(data, "nada"), null), []);
});
