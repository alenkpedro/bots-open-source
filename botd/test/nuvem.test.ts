// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots na nuvem, in botd: the cloud copy's lease clock (standby → active → draining), handing back
// only after what's running ends, the sealed hand-off, and when the Mac sends it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CloudLease, parseAnswer, type LeaseAnswer } from "../src/cloud/lease.ts";
import { keepLease } from "../src/cloud/standby.ts";
import { newSupervisorKeys, sealFor, openWith } from "../src/cloud/seal.ts";
import { configFromEnv, healthReport, scrubLog, signedOut } from "../src/cloud/supervisor.ts";
import { needsHandoff } from "../src/cloud/enroll.ts";

/** A take_lease that answers from a script (an Error: the database can't be reached). */
function scripted(answers: Array<LeaseAnswer | Error>) {
  const calls: string[] = [];
  const rpc = async (fn: string) => {
    calls.push(fn);
    if (fn !== "take_lease") return { data: null, error: null };
    const a = (answers.length > 1 ? answers.shift() : answers[0]) ?? { held: false }; // the last one repeats
    return a instanceof Error ? { data: null, error: { message: a.message } } : { data: a, error: null };
  };
  return { rpc, calls };
}

test("the cloud copy stands by while the Mac is on, works when it's off, and drains when it's back", async () => {
  const events: string[] = [];
  const { rpc } = scripted([{ held: false, reason: "mac_online" }, { held: true, fresh: true }, { held: true, fresh: false }, { held: false, reason: "mac_online" }]);
  const lease = new CloudLease(rpc, "c1", { onActive: (fresh) => events.push(`active:${fresh}`), onLost: (r) => events.push(`lost:${r}`) });
  assert.equal(await lease.tick(), "standby");
  assert.equal(lease.reason, "mac_online");
  assert.equal(await lease.tick(), "active");
  assert.equal(await lease.tick(), "active");
  assert.equal(await lease.tick(), "draining");
  assert.equal(await lease.tick(), "draining", "once lost, it doesn't come back in the same process");
  assert.deepEqual(events, ["active:true", "lost:mac_online"]);
});

test("an unreachable database: the active copy keeps going until its lease could have expired, then stops", async () => {
  let now = 0;
  const { rpc } = scripted([{ held: true, fresh: true }, new Error("fetch failed")]);
  const lease = new CloudLease(rpc, "c1", { ttlSeconds: 60, now: () => now });
  assert.equal(await lease.tick(), "active");
  now = 30_000; assert.equal(await lease.tick(), "active", "half the lease left: keep working");
  now = 55_000; assert.equal(await lease.tick(), "draining", "it may have expired: the database refuses new work anyway");
  assert.equal(lease.reason, "unreachable");
  // In standby, an error changes nothing.
  const idle = new CloudLease(scripted([new Error("x")]).rpc, "c2");
  assert.equal(await idle.tick(), "standby");
});

test("handing back: stops taking work at once, and stops only once nothing is running", async () => {
  const { rpc } = scripted([{ held: true }, { held: false, reason: "mac_online" }]);
  const lease = new CloudLease(rpc, "c1");
  await lease.tick();
  let working = true, stopped = false, claiming = true;
  keepLease(lease, { stopClaiming: () => { claiming = false; }, working: () => working, stop: () => { stopped = true; }, pollMs: 10 });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(claiming, false, "no new work once the Mac is back");
  await new Promise((r) => setTimeout(r, 2_100));
  assert.equal(stopped, false, "a turn still running finishes first");
  working = false;
  await new Promise((r) => setTimeout(r, 2_100));
  assert.equal(stopped, true);
});

test("release gives the lease back on a clean stop", async () => {
  const { rpc, calls } = scripted([{ held: true }]);
  const lease = new CloudLease(rpc, "c1");
  await lease.release();
  assert.deepEqual(calls, [], "nothing to give back in standby");
  await lease.tick(); await lease.release();
  assert.deepEqual(calls, ["take_lease", "release_lease"]);
});

test("take_lease's answer is read however the client hands it back", () => {
  assert.deepEqual(parseAnswer({ held: true, fresh: false }), { held: true, fresh: false, reason: undefined });
  assert.deepEqual(parseAnswer([{ take_lease: { held: false, reason: "mac_online" } }]), { held: false, fresh: undefined, reason: "mac_online" });
  assert.deepEqual(parseAnswer('{"held":true}'), { held: true, fresh: undefined, reason: undefined });
  assert.equal(parseAnswer(null), null);
  assert.equal(parseAnswer({ nope: 1 }), null);
});

test("the hand-off opens only with the supervisor's key, and not once changed", () => {
  const sup = newSupervisorKeys(), other = newSupervisorKeys();
  const value = { token_hash: "abc", logins_key: "k", from: "Mac", at: "now", env: { ANTHROPIC_API_KEY: "sk-x" } };
  const sealed = sealFor(sup.publicKey, value);
  assert.ok(sealed.startsWith("cs1:"));
  assert.ok(!sealed.includes("sk-x") && !sealed.includes("abc"), "nothing readable in the sealed text");
  assert.deepEqual(openWith(sup.privateKey, sealed), value);
  assert.equal(openWith(other.privateKey, sealed), null, "another key can't");
  const raw = Buffer.from(sealed.slice(4), "base64"); raw[50] ^= 1;
  assert.equal(openWith(sup.privateKey, "cs1:" + raw.toString("base64")), null, "a changed one is refused");
  assert.throws(() => sealFor("short", value), /X25519/);
});

test("the Mac sends the hand-off when the cloud is on and not set up, and again when the one sent went stale", () => {
  const now = Date.parse("2026-10-20T12:00:00Z");
  assert.equal(needsHandoff(false, null, now), false, "off: nothing");
  assert.equal(needsHandoff(true, null, now), true, "on, never sent");
  assert.equal(needsHandoff(true, { handoff: null, handoff_at: null, enrolled_at: "2026-10-20T11:00:00Z" }, now, "2026-10-20T11:59:00Z"), false, "already set up");
  // Came up, then went quiet (its sign-in died): sent again, so the supervisor starts it fresh.
  assert.equal(needsHandoff(true, { handoff: null, handoff_at: null, enrolled_at: "2026-10-20T11:00:00Z" }, now, "2026-10-20T11:01:00Z"), true, "came up, then went silent");
  assert.equal(needsHandoff(true, { handoff: null, handoff_at: null, enrolled_at: "2026-10-20T11:00:00Z" }, now, "2026-10-20T11:52:00Z"), false, "quiet only a few minutes");
  assert.equal(needsHandoff(true, { handoff: null, handoff_at: null, enrolled_at: "2026-10-20T11:55:00Z" }, now), false, "taken just now: give it time to start");
  // Taken but never came up (the hand-off didn't open, or its sign-in failed): sent again.
  assert.equal(needsHandoff(true, { handoff: null, handoff_at: null, enrolled_at: "2026-10-20T11:00:00Z" }, now), true, "never came up");
  assert.equal(needsHandoff(true, { handoff: null, handoff_at: null, enrolled_at: "2026-10-20T11:00:00Z" }, now, "2026-10-20T10:00:00Z"), true, "seen only before it was taken");
  assert.equal(needsHandoff(true, { handoff: "cs1:x", handoff_at: "2026-10-20T11:50:00Z", enrolled_at: null }, now), false, "waiting for the supervisor");
  assert.equal(needsHandoff(true, { handoff: "cs1:x", handoff_at: "2026-10-20T11:00:00Z", enrolled_at: null }, now), true, "its sign-in is about to expire");
  assert.equal(needsHandoff(true, { handoff: null, handoff_at: "2026-10-20T11:00:00Z", enrolled_at: null }, now), true, "reset by the owner");
});

test("the cloud's logs go to the admin panel without tokens or keys, and a lost sign-in is noticed", () => {
  const log = 'token_hash: "abc123secret" Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N ibk_0123456789abcdef sk-ant-api03-xxxxxxxxxxxx ok';
  const out = scrubLog(log);
  for (const leak of ["abc123secret", "eyJhbGci", "ibk_0123", "sk-ant-api03"]) assert.ok(!out.includes(leak), leak);
  assert.ok(out.endsWith("ok"));
  assert.ok(signedOut("x\nSupabase is configured but botd isn't signed in. Open the Bots app"));
  assert.ok(signedOut("session lost: the heartbeat reaches nothing"));
  assert.ok(!signedOut("botd 0.1.0 on Supabase as someone"));
});

test("the cloud's state goes to the central point's /cloud/v1/health with the supervisor's token, not the old server", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const keyFile = join(mkdtempSync(join(tmpdir(), "sup-")), "key.pem");
  writeFileSync(keyFile, "pem");
  const base = { SUPABASE_URL: "https://velho.example", SUPABASE_PUBLISHABLE_KEY: "pk", BOTS_SUPERVISOR_SECRET: "segredo", BOTS_SUPERVISOR_KEY_FILE: keyFile };
  const cfg = configFromEnv({ ...base, BOTD_CENTRAL: "https://central.test/" });
  assert.deepEqual([cfg.centralUrl, cfg.centralToken], ["https://central.test", "segredo"], "the same secret by default");
  assert.equal(configFromEnv({ ...base, CLOUD_SUPERVISOR_TOKEN: "outro" }).centralToken, "outro");
  assert.match(configFromEnv(base).centralUrl, /^https:\/\/bots-central\./);
  const rows = Array.from({ length: 50 }, (_, i) => ({ key: `botd:${i}`, state: "running" }));
  const [url, init] = healthReport(cfg, rows);
  assert.equal(url, "https://central.test/cloud/v1/health");
  assert.equal(new Headers(init.headers).get("authorization"), "Bearer segredo");
  const body = JSON.parse(String(init.body));
  assert.equal(body.rows.length, 45, "the central point takes up to 45");
  assert.ok(!("p_secret" in body), "the secret goes only in the header");
});

test("the supervisor's new sign-in goes with the new server's address (Pessoa7, 31/10: the old one looped)", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { Supervisor } = await import("../src/cloud/supervisor.ts");
  const stateDir = mkdtempSync(join(tmpdir(), "nuvem-"));
  const cfg = { stateDir, supabaseUrl: "https://novo.example", supabaseKey: "pk", secret: "s", privateKeyPem: "", botdImage: "x", computerImage: "y",
    capacity: 4, wakePort: 0, uid: process.getuid?.() ?? 1000, remoteDocker: "true" };
  const sup = new Supervisor(cfg as never, {} as never);
  const user = "11111111-2222-3333-4444-555555555555";
  // A botd handed off before the move: its folder still points at the old server.
  const dir = (sup as any).userDir((sup as any).user(user).short);
  mkdirSync(join(dir, "data", "botd"), { recursive: true });
  writeFileSync(join(dir, "data", "botd", "supabase.json"), JSON.stringify({ url: "https://antigo.example", publishable_key: "old" }));
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ token_hash: "th" }), { status: 200 })) as typeof fetch;
  try { await sup.signInAgain(user); } finally { globalThis.fetch = real; }
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "data", "botd", "supabase.json"), "utf8")), { url: "https://novo.example", publishable_key: "pk" });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "data", "botd", "handoff.json"), "utf8")), { token_hash: "th" });
});
