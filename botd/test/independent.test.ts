// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { startBolso } from "../src/bolso/index.ts";
import { owner } from "../src/bolso/independent.ts";
import { open } from "../src/e2e.ts";

test("an independent installation refuses to take over an earlier account", () => {
  const dir = mkdtempSync(join(tmpdir(), "bots-existing-"));
  try {
    writeFileSync(join(dir, "ativo.json"), '{"user_id":"original"}');
    assert.throws(() => owner(dir), /incompatível/);
    assert.equal(readFileSync(join(dir, "ativo.json"), "utf8"), '{"user_id":"original"}');
    rmSync(join(dir, "ativo.json"));
    writeFileSync(join(dir, "segredo"), "old");
    assert.throws(() => owner(dir), /existente/);
  } finally { rmSync(dir, {recursive:true}); }
});

test("independent: no central login, one-time direct pairing, durable encrypted account and session", async () => {
  const root = mkdtempSync(join(tmpdir(), "bots-independent-"));
  const dir = join(root, "bolso");
  const start = () => startBolso({dir, independent: true, port: 0, central: async () => { throw new Error("central contacted"); }});
  let server = await start();
  const login = (grant: string, body: object, bridge = false) => fetch(server.url + "/auth/v1/token?grant_type=" + grant,
    {method:"POST", headers: bridge ? {"x-bots-bridge":"1"} : {}, body: JSON.stringify(body)});
  const stop = async () => { server.server.close(); await server.db.close(); };
  try {
    assert.equal(server.link, null);
    assert.equal((await login("bots_central", {})).status, 400);
    const { user_id } = owner(dir);
    const local = {user_id, key: readFileSync(join(dir, "app-key"), "utf8")};
    assert.equal((await login("bots_local", local, true)).status, 403);
    const s = await (await login("bots_local", local)).json() as any;
    const headers = {Authorization: "Bearer " + s.access_token};
    const {code} = await (await fetch(server.url + "/bolso/v1/pair", {method:"POST", headers})).json() as any;
    assert.ok(code);
    await fetch(server.url + "/auth/v1/logout?scope=local", {method:"POST", headers});
    assert.equal((await login("refresh_token", {refresh_token:s.refresh_token})).status, 400);
    const phone = await (await login("bots_pair", {code}, true)).json() as any;
    assert.equal(phone.user.id, user_id);
    assert.equal(phone.independent_key, s.independent_key);
    assert.equal((await login("bots_pair", {code})).status, 400);
    const client = createClient(server.url, phone.publishable_key, {accessToken: async () => phone.access_token});
    const proof = (await client.from("e2e_keys").select("check_value").single()).data;
    assert.equal(open(Buffer.from(phone.independent_key, "base64"), proof?.check_value), "bots-e2e-ok");
    assert.equal((await client.from("bots").insert({user_id, name:"Lupa"})).error, null);
    await stop();
    server = await start();
    assert.equal(owner(dir).user_id, user_id);
    const renewed = await (await login("refresh_token", {refresh_token: phone.refresh_token})).json() as any;
    assert.equal(renewed.independent_key, undefined);
    const again = createClient(server.url, phone.publishable_key, {accessToken: async () => renewed.access_token});
    assert.equal((await again.from("bots").select("name").eq("name", "Lupa").single()).data?.name, "Lupa");
  } finally { await stop(); rmSync(root, {recursive:true}); }
});

test("independent hosting keeps external model providers available", async () => {
  const before = process.env;
  try {
    process.env = { ...before, BOTD_STANDALONE: "1", BOTD_NO_KEYCHAIN: "1", OPENAI_API_KEY: "placeholder" };
    const { apiKey, forgetKeys } = await import("../src/models.ts");
    forgetKeys();
    assert.equal(apiKey("openai"), "placeholder");
    forgetKeys();
  } finally { process.env = before; }
});

import { migrateIndependent } from "../src/bolso/migrate-independent.ts";
import { mkdirSync } from "node:fs";
import { SupabaseStore } from "../src/supabase-store.ts";
import { newKey, seal } from "../src/e2e.ts";
import { addAccount, newPairing } from "../src/bolso/server.ts";

test("migration verifies the legacy key and files, preserves the database and resumes without replay", async () => {
  const root = mkdtempSync(join(tmpdir(), "bots-migrate-"));
  const dir = join(root, "bolso");
  const target = join(root, "independente", "bolso");
  const key = newKey();
  const email = "original@example.org";
  const legacy = await startBolso({dir, port:0, link:null});
  try {
    const id = await addAccount(legacy.db, null, email);
    const old = JSON.stringify({user_id:id,email,since:new Date().toISOString()});
    writeFileSync(join(dir, "ativo.json"), old);
    writeFileSync(join(dir, "ligado"), "");
    await legacy.db.query("insert into e2e_keys(user_id,check_value) values ($1,$2)", [id,seal(key,"bots-e2e-ok")]);
    await legacy.db.query("insert into bots(user_id,name) values ($1,$2)", [id,seal(key,"Lupa")]);
    await legacy.db.query("insert into storage.buckets(id,name) values ('test-migration','test-migration')");
    await legacy.db.query("insert into storage.objects(bucket_id,name,owner) values ('test-migration','file',$1)", [id]);
    await newPairing(legacy.db,id);
    legacy.server.close();
    await legacy.db.close();
    await assert.rejects(migrateIndependent(root,id), /anexos/);
    mkdirSync(join(dir,"arquivos","test-migration"), {recursive:true});
    writeFileSync(join(dir,"arquivos","test-migration","file"),"conteúdo");
    writeFileSync(join(root,"e2e.key"),newKey().toString("base64"));
    await assert.rejects(migrateIndependent(root,id), /chave/);
    writeFileSync(join(root,"e2e.key.2026.bak"),key.toString("base64"));
    await migrateIndependent(root,id);
    const migrated = await startBolso({dir:target,port:0,independent:true});
    try {
      assert.equal(owner(target).user_id,id);
      assert.equal(owner(target).email,email);
      assert.equal(open(key,(await migrated.db.query<{name:string}>("select name from bots")).rows[0].name),"Lupa");
      assert.equal((await migrated.db.query("select * from bolso_pairings")).rows.length,0);
      assert.equal(readFileSync(join(target,"arquivos","test-migration","file"),"utf8"),"conteúdo");
      await migrated.db.query("insert into bots(user_id,name) values ($1,'novo')",[id]);
      await migrateIndependent(root,id);
      assert.equal((await migrated.db.query("select * from bots")).rows.length,2);
      assert.equal(readFileSync(join(dir,"ativo.json"),"utf8"),old);
    } finally { migrated.server.close(); await migrated.db.close(); }
  } finally {
    if (!legacy.db.closed) { legacy.server.close(); await legacy.db.close(); }
    rmSync(root,{recursive:true,force:true});
  }
});

test("Mac stores new personal text without sealing and still opens encrypted history", async () => {
  const key = newKey();
  const client = createClient("http://127.0.0.1:54322", "test", {auth:{persistSession:false}});
  const store = new SupabaseStore(client, "test", key);
  const before = {...process.env};
  try {
    process.env.BOTD_STANDALONE = "1";
    process.env.BOTD_LOCAL_MAC = "1";
    assert.equal(store.sealText("nova conversa"), "nova conversa");
    assert.equal(store.openText(seal(key, "histórico")), "histórico");
    assert.equal(await store.sealHistory(), 0);
    delete process.env.BOTD_LOCAL_MAC;
    assert.match(store.sealText("na VPS"), /^e1:/);
  } finally {
    for (const name of ["BOTD_STANDALONE", "BOTD_LOCAL_MAC"]) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  }
});
