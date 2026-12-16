// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The central point's sign-in reaching this computer (grant_type=bots_central, src/bolso/central.ts): a token
// signed by the central point (here a key made in the test, its JWKS served by a fake fetch: no network) opens a
// local session for the same account id, creating the account the first time; the approval follows the token;
// a token from another key, expired, for another issuer or through the bridge for a stranger opens nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webcrypto } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { startBolso } from "../src/bolso/index.ts";
import { addAccount } from "../src/bolso/server.ts";
import { centralCheck, followFeatures } from "../src/bolso/central.ts";
import { centralLink } from "../src/bolso/link.ts";
import { writeFileSync } from "node:fs";

const ISS = "https://central.test";
const b64 = (b: ArrayBuffer | Uint8Array | string) => Buffer.from(typeof b === "string" ? b : new Uint8Array(b)).toString("base64url");

async function centralKey(kid: string) {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const pub = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    jwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y, kid, alg: "ES256", use: "sig" },
    sign: async (claims: Record<string, unknown>) => {
      const h = b64(JSON.stringify({ alg: "ES256", typ: "JWT", kid })), p = b64(JSON.stringify(claims));
      return `${h}.${p}.${b64(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(`${h}.${p}`)))}`;
    },
  };
}
const claims = (o: Record<string, unknown> = {}) => {
  const at = Math.floor(Date.now() / 1000);
  return { iss: ISS, aud: "bots", sub: "7f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f", email: "Pessoa@Test", role: "authenticated", approved: true, access: "approved", iat: at, exp: at + 900, ...o };
};

async function setup() {
  const key = await centralKey("k1");
  const jwks = { keys: [key.jwk] };
  let fetches = 0;
  const fakeFetch = (async (url: string | URL) => {
    fetches++;
    assert.equal(String(url), `${ISS}/.well-known/jwks.json`);
    return new Response(JSON.stringify(jwks), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const srv = await startBolso({ dir: mkdtempSync(join(tmpdir(), "bolso-central-")), port: 0, central: centralCheck({ url: ISS, fetch: fakeFetch }) });
  const signIn = (token: string, headers: Record<string, string> = {}) => fetch(`${srv.url}/auth/v1/token?grant_type=bots_central`, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ central_token: token }) });
  return { srv, key, jwks, signIn, fetches: () => fetches };
}

test("central token: the first sign-in makes the account here with the same id and e-mail, and the session works", async () => {
  const { srv, key, signIn, fetches } = await setup();
  const c = claims();
  const r = await signIn(await key.sign(c));
  assert.equal(r.status, 200, await r.clone().text());
  const s = await r.json() as { access_token: string; refresh_token: string; user: { id: string; email: string } };
  assert.deepEqual([s.user.id, s.user.email], [c.sub, "pessoa@test"]);
  const u = await srv.db.query<{ id: string; email: string }>(`select id, email from auth.users where id = $1`, [c.sub]);
  assert.equal(u.rows[0]?.email, "pessoa@test");
  // The session is an ordinary local one: the database's own rules hold for it.
  const client = createClient(srv.url, srv.publishableKey, { accessToken: async () => s.access_token });
  const bot = await client.from("bots").insert({ user_id: c.sub, name: "Atlas" }).select("name").single();
  assert.equal(bot.data?.name, "Atlas", bot.error?.message);
  assert.equal((await client.from("access").select("status").eq("user_id", c.sub).single()).data?.status, "approved");
  // Again: the same account, nothing new; the keys came from the fake JWKS once.
  const again = await (await signIn(await key.sign(claims()))).json() as { user: { id: string } };
  assert.equal(again.user.id, c.sub);
  assert.equal((await srv.db.query<{ n: number }>(`select count(*)::int as n from auth.users`)).rows[0].n, 1);
  assert.equal(fetches(), 1);
  srv.server.close();
  await srv.db.close();
});

test("central token: the approval follows it (waiting, refused, approved again)", async () => {
  const { srv, key, signIn } = await setup();
  const status = async () => (await srv.db.query<{ status: string }>(`select status from public.access where user_id = $1`, [claims().sub])).rows[0]?.status;
  assert.equal((await signIn(await key.sign(claims({ approved: false, access: "pending" })))).status, 200);
  assert.equal(await status(), "pending");
  await signIn(await key.sign(claims({ approved: false, access: "denied" })));
  assert.equal(await status(), "denied");
  await signIn(await key.sign(claims()));
  assert.equal(await status(), "approved");
  srv.server.close();
  await srv.db.close();
});

test("central token: another key, expired, another issuer or audience, or garbage open nothing", async () => {
  const { srv, key, signIn } = await setup();
  const stranger = await centralKey("k1");   // same kid, different key
  for (const t of [await stranger.sign(claims()), await key.sign(claims({ exp: Math.floor(Date.now() / 1000) - 5 })), await key.sign(claims({ iss: "https://evil.test" })),
    await key.sign(claims({ aud: "outro" })), await key.sign(claims({ sub: "nao-e-um-id" })), "a.b.c", ""]) {
    const r = await signIn(t);
    assert.equal(r.status, 400, t.slice(0, 20));
  }
  assert.equal((await srv.db.query<{ n: number }>(`select count(*)::int as n from auth.users`)).rows[0].n, 0);
  srv.server.close();
  await srv.db.close();
});

test("central token: a new key at the central point is fetched once when a token names it", async () => {
  const { srv, key, jwks, signIn, fetches } = await setup();
  assert.equal((await signIn(await key.sign(claims()))).status, 200);   // the keys are now kept
  const next = await centralKey("k2");
  jwks.keys.push(next.jwk);
  assert.equal((await signIn(await next.sign(claims()))).status, 200);
  assert.equal(fetches(), 2);
  srv.server.close();
  await srv.db.close();
});

test("central token through the bridge: only an account already on this computer; an e-mail taken by another id is refused", async () => {
  const { srv, key, signIn } = await setup();
  const bridged = { "x-bots-bridge": "1" };
  assert.equal((await signIn(await key.sign(claims()), bridged)).status, 403);
  assert.equal((await signIn(await key.sign(claims()))).status, 200);
  assert.equal((await signIn(await key.sign(claims()), bridged)).status, 200);
  await addAccount(srv.db, "11111111-2222-4333-8444-555555555555", "outra@test");
  const clash = await signIn(await key.sign(claims({ sub: "99999999-2222-4333-8444-555555555555", email: "Outra@Test" })));
  assert.equal(clash.status, 409);
  srv.server.close();
  await srv.db.close();
});

test("central token: the features Alex turned on reach the apps' my_features() here, and follow each new token (app or computer)", async () => {
  const { srv, key, signIn } = await setup();
  const r = await signIn(await key.sign(claims({ features: ["plugins", "nuvem"] })));
  assert.equal(r.status, 200);
  const s = await r.json() as { access_token: string };
  // The apps' call, unchanged (BotMac SupabaseStore.myFeatures, BotWin db.myFeatures): an RPC to this computer.
  const client = createClient(srv.url, srv.publishableKey, { accessToken: async () => s.access_token });
  const mine = async () => { const x = await client.rpc("my_features"); assert.equal(x.error, null); return x.data; };
  assert.deepEqual(await mine(), ["nuvem", "plugins"]);
  // Turned off at the central point: the next sign-in follows, as a copy from the central point (not noted to go
  // back to the old server, sync.ts); a token from before the claim changes nothing.
  await srv.db.query(`delete from public.bolso_pending`);
  await signIn(await key.sign(claims({ features: ["nuvem"] })));
  assert.deepEqual(await mine(), ["nuvem"]);
  assert.equal((await srv.db.query(`select 1 from public.bolso_pending where tbl = 'access'`)).rows.length, 0);
  await signIn(await key.sign(claims()));
  assert.deepEqual(await mine(), ["nuvem"]);

  // botd's own token (link.ts): each renewal hands its claims over, and the copy follows (index.ts wires followFeatures).
  const file = join(mkdtempSync(join(tmpdir(), "bolso-link-")), "central.json");
  writeFileSync(file, JSON.stringify({ [claims().sub]: { computer_id: "c0000000-0000-4000-8000-000000000000", key: "k" } }));
  let features: string[] = ["plugins"];
  const seen: string[][] = [];
  const linkNow = () => centralLink({ base: ISS, file, fetch: (async (url: string | URL) => {
    assert.equal(String(url), `${ISS}/auth/v1/token?grant_type=computer`);
    return Response.json({ access_token: await key.sign(claims({ provider: "computer", features })), expires_in: 900 });
  }) as typeof fetch, onToken: (userId, c) => { seen.push(c.features as string[]); void followFeatures(srv.db, userId, c.features); } });
  const link = linkNow();
  assert.ok(await link.token(claims().sub));
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(await mine(), ["plugins"]);
  // Kept in memory while it lasts: no new token, no change. A new one (here, a fresh link: as after it ends) brings it.
  features = [];
  await link.token(claims().sub);
  assert.equal(seen.length, 1);
  await linkNow().token(claims().sub);
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(seen, [["plugins"], []]);
  assert.deepEqual(await mine(), []);
  // Garbage in the claim is left out; the same list again writes nothing.
  assert.equal(await followFeatures(srv.db, claims().sub, ["plugins", 7, "Not Valid", "plugins"]), true);
  assert.deepEqual(await mine(), ["plugins"]);
  assert.equal(await followFeatures(srv.db, claims().sub, ["plugins"]), false);
  srv.server.close();
  await srv.db.close();
});
