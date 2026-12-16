// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots na nuvem, the brains' sign-ins: from the Mac (Keychain and files) to the cloud (files), the
// renewed tokens back to the Mac, an extra account appearing on the other side, a token refreshed
// here meanwhile kept, and the cloud picking each Bot's brain with what arrived.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrainsSync, apply, collect, slots, stampOf, claudeService, codexKeychainAccount, type Places, type Keychain, type BrainsMeta } from "../src/cloud/brains.ts";
import { newKey } from "../src/e2e.ts";

function fakeKeychain(): Keychain & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    get: async (s, a) => items.get(`${s}|${a ?? "pedro"}`) ?? null,
    set: async (s, a, v) => { items.set(`${s}|${a}`, v); },
  };
}

function places(mac: boolean, kc: Keychain = fakeKeychain()): Places {
  const root = mkdtempSync(join(tmpdir(), mac ? "brains-mac-" : "brains-cloud-"));
  const home = join(root, "home"), data = join(root, "BotClone");
  mkdirSync(home, { recursive: true }); mkdirSync(join(data, "codex"), { recursive: true });
  return { mac, home, accountsDir: join(data, "accounts"), claudeDir: null, codexHome: join(data, "codex"), xdgData: join(home, ".local", "share"), user: "pedro", keychain: kc };
}

const token = (who: string, expiresAt: number) => JSON.stringify({ claudeAiOauth: { accessToken: `at-${who}`, refreshToken: `rt-${who}`, expiresAt } });
const write = (path: string, v: string) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, v); };

/** The Mac: Claude in the Keychain, Antigravity's token in the Keychain (its other files on disk), OpenCode and Grok in files, and a second Antigravity account. */
function pedrosMac() {
  const kc = fakeKeychain();
  const p = places(true, kc);
  kc.items.set(`${claudeService(null)}|pedro`, token("mac", 1000));
  kc.items.set("gemini|antigravity", JSON.stringify({ token: { access_token: "agy-1", refresh_token: "agy-r1", expiry: "2026-10-20T10:00:00Z" } }));
  write(join(p.home, ".gemini", "google_accounts.json"), JSON.stringify({ active: "demo@example.invalid", old: [] }));
  write(join(p.xdgData, "opencode", "auth.json"), JSON.stringify({ anthropic: { type: "api", key: "sk-x" } }));
  write(join(p.home, ".grok", "auth.json"), JSON.stringify({ "https://auth.x.ai": { key: "g1" } }));
  write(join(p.accountsDir, "esp0sa", "account.json"), JSON.stringify({ engine: "antigravity", label: "Conta da Ju" }));
  write(join(p.accountsDir, "esp0sa", "signed-in"), "");
  write(join(p.accountsDir, "esp0sa", "home", ".gemini", "jetski-standalone-oauth-token"), JSON.stringify({ token: { access_token: "ju-1", expiry: "2026-10-20T10:00:00Z" } }));
  return { p, kc };
}

/** Two sides sharing one cloud_state row and one Storage file, as in the real thing. */
function shared() {
  const s = { meta: null as BrainsMeta | null, blob: null as Uint8Array | null, key: newKey() };
  const side = (role: "host" | "cloud", p: Places, idle = () => true) => {
    let state = { at: null as string | null, hashes: {} as Record<string, string> };
    return new BrainsSync({
      role, key: s.key, places: p, idle,
      readMeta: async () => s.meta, writeMeta: async (m) => { s.meta = m; },
      put: async (b) => { s.blob = b; return true; }, get: async () => s.blob,
      state: { read: () => state, write: (x) => { state = x; } },
    });
  };
  return { s, side };
}

test("the Mac's brains go to the cloud as files; what the cloud renews comes back into the Mac's Keychain", async () => {
  const mac = pedrosMac(), cloud = places(false);
  const w = shared();
  const m = w.side("host", mac.p), c = w.side("cloud", cloud);
  assert.equal(await m.push(), "sent");
  assert.equal(await m.push(), "same", "nothing changed: not sent again");
  assert.ok(!Buffer.from(w.s.blob!).toString("latin1").includes("rt-mac"), "sealed in Storage");

  assert.equal(await c.pull(), "applied 7"); // account.json goes first, before the rest
  assert.equal(readFileSync(join(cloud.home, ".claude", ".credentials.json"), "utf8"), token("mac", 1000));
  assert.match(readFileSync(join(cloud.home, ".gemini", "jetski-standalone-oauth-token"), "utf8"), /agy-1/);
  assert.ok(existsSync(join(cloud.xdgData, "opencode", "auth.json")));
  assert.ok(existsSync(join(cloud.home, ".grok", "auth.json")));
  assert.match(readFileSync(join(cloud.accountsDir, "esp0sa", "account.json"), "utf8"), /antigravity/, "the extra account exists in the cloud");
  assert.ok(existsSync(join(cloud.accountsDir, "esp0sa", "signed-in")));
  assert.match(readFileSync(join(cloud.accountsDir, "esp0sa", "home", ".gemini", "jetski-standalone-oauth-token"), "utf8"), /ju-1/);

  // The cloud's CLIs renew (and rotate) their tokens while the Mac is off.
  await new Promise((r) => setTimeout(r, 5));
  write(join(cloud.home, ".claude", ".credentials.json"), token("cloud", 2000));
  write(join(cloud.home, ".gemini", "jetski-standalone-oauth-token"), JSON.stringify({ token: { access_token: "agy-2", refresh_token: "agy-r2", expiry: "2026-10-20T12:00:00Z" } }));
  assert.equal(await c.push(), "sent");

  // The Mac is back: its older sign-ins don't go over the cloud's; it takes the new ones first, into the Keychain.
  assert.equal(await m.push(), "theirs first");
  assert.equal(await m.pull(), "applied 2");
  assert.equal(mac.kc.items.get(`${claudeService(null)}|pedro`), token("cloud", 2000));
  assert.match(mac.kc.items.get("gemini|antigravity")!, /agy-r2/);
  assert.ok(!existsSync(join(mac.p.home, ".gemini", "jetski-standalone-oauth-token")), "a Keychain sign-in stays in the Keychain");
  assert.equal(await m.pull(), "nothing new");
});

test("a sign-in renewed on this side meanwhile, newer than the one arriving, is kept", async () => {
  const mac = pedrosMac(), cloud = places(false);
  const w = shared();
  const m = w.side("host", mac.p), c = w.side("cloud", cloud);
  await m.push(); await c.pull();
  await new Promise((r) => setTimeout(r, 5));
  write(join(cloud.home, ".claude", ".credentials.json"), token("cloud", 2000));
  await c.push();
  // Meanwhile the Mac's own Claude refreshed (Alex used it), to a later expiry.
  mac.kc.items.set(`${claudeService(null)}|pedro`, token("mac-fresh", 3000));
  await m.pull();
  assert.equal(mac.kc.items.get(`${claudeService(null)}|pedro`), token("mac-fresh", 3000));
});

test("never put in place while a Bot works; another key can't open it", async () => {
  const mac = pedrosMac(), cloud = places(false);
  const w = shared();
  await w.side("host", mac.p).push();
  assert.equal(await w.side("cloud", cloud, () => false).pull(), "a Bot is working");
  const other = { ...w.s }; void other;
  const stranger = new BrainsSync({ role: "cloud", key: newKey(), places: cloud, idle: () => true, readMeta: async () => w.s.meta, writeMeta: async () => {}, put: async () => true, get: async () => w.s.blob, state: { read: () => ({ at: null, hashes: {} }), write: () => {} } });
  assert.equal(await stranger.pull(), "couldn't open (another key?)");
});

test("where each sign-in lives: Claude's Keychain name per folder, Codex's Keychain account per home, files on Linux", async () => {
  assert.equal(claudeService(null), "Claude Code-credentials");
  assert.match(claudeService("/Users/ju/Library/Application Support/BotClone/claude"), /^Claude Code-credentials-[0-9a-f]{8}$/);
  // Codex's own rule (checked against the Mac's Keychain, 20/10): "cli|" + the home's sha256, 16 hex.
  assert.equal(codexKeychainAccount("/Users/demo/.codex"), "cli|4bf6146eece3f9a0");
  const kc = fakeKeychain(), p = places(true, kc);
  kc.items.set(`Codex Auth|${codexKeychainAccount(p.codexHome)}`, JSON.stringify({ tokens: { refresh_token: "c1" }, last_refresh: "2026-10-20T00:00:00Z" }));
  const got = await collect(slots(p));
  assert.match(got.codex, /c1/);
  const cloud = places(false);
  await apply(cloud, { codex: got.codex }, {});
  assert.match(readFileSync(join(cloud.codexHome, "auth.json"), "utf8"), /c1/, "a file in the cloud's Codex home");
  assert.equal(stampOf(JSON.stringify({ token: { expiry: "2026-10-20T12:00:00Z" } })), Date.parse("2026-10-20T12:00:00Z"));
  assert.equal(stampOf(JSON.stringify({ expiry_date: 1790000000000 })), 1790000000000);
  assert.equal(stampOf("not json"), null);
});

test("OpenCode 2.x: its sign-ins are rows in its database, and they go over as rows", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const make = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "opencode.db"));
    db.exec("create table credential (id text primary key, integration_id text, label text not null, value text not null, connector_id text, method_id text, active integer, time_created integer not null, time_updated integer not null); create table account (id text primary key, email text not null, url text not null, access_token text not null, refresh_token text not null, token_expiry integer, time_created integer not null, time_updated integer not null); create table session (id text)");
    return db;
  };
  const { opencodeDbSlot } = await import("../src/cloud/brains.ts");
  const mac = mkdtempSync(join(tmpdir(), "oc-mac-")), cloud = mkdtempSync(join(tmpdir(), "oc-cloud-"));
  const a = make(mac);
  a.prepare("insert into credential values (?,?,?,?,?,?,?,?,?)").run("c1", "anthropic", "Anthropic", '{"type":"api","key":"sk-x"}', null, "api", 1, 1, 2);
  a.prepare("insert into session values ('s1')").run(); a.close();
  make(cloud).close();
  const from = opencodeDbSlot("opencode/db", mac), to = opencodeDbSlot("opencode/db", cloud);
  const v = await from.read();
  assert.match(v!, /sk-x/);
  assert.ok(!v!.includes("s1"), "only the sign-in tables, not the conversations");
  await to.write(v!);
  assert.equal(await to.read(), v);
  assert.equal(await opencodeDbSlot("x", join(cloud, "none")).read(), null);
});

test("in the cloud each Bot thinks with its own brain: the engine it chose and the account that came over", async () => {
  const cloud = places(false);
  const mac = pedrosMac();
  const w = shared();
  await w.side("host", mac.p).push();
  await w.side("cloud", cloud).pull();
  // A fake agy in the cloud's image.
  const bin = join(cloud.home, "agy");
  writeFileSync(bin, "#!/bin/sh\n[ \"$1\" = --version ] && echo 1.4.3 && exit 0\n[ \"$1\" = models ] && printf 'gemini-3.8-flash-high\\tGemini Flash High\\n' && exit 0\nexit 0\n");
  chmodSync(bin, 0o755);
  process.env.BOTD_ANTIGRAVITY_BIN = bin;
  process.env.BOTD_ACCOUNTS_DIR = cloud.accountsDir;
  for (const n of ["CLAUDE", "CODEX", "OPENCODE", "GROK"]) process.env[`BOTD_${n}_BIN`] = join(cloud.home, "missing");
  const { resolveEngine, splitChoice, detectEngines } = await import("../src/engines.ts");
  const { accountEnv } = await import("../src/accounts.ts");
  await detectEngines(true);
  const choice = splitChoice("cli:antigravity#gemini-3.8-flash-high~esp0sa");
  const engine = await resolveEngine(choice.engine);
  assert.equal(engine?.id, "cli:antigravity");
  assert.deepEqual(engine?.accounts, [{ id: "esp0sa", label: "Conta da Ju", ready: true }]);
  const env = accountEnv(choice.account!, "antigravity");
  assert.ok("env" in env, JSON.stringify(env));
  const home = (env as { env: { HOME: string } }).env.HOME;
  assert.match(readFileSync(join(home, ".gemini", "jetski-standalone-oauth-token"), "utf8"), /ju-1/, "the account's own sign-in, where agy looks with that HOME");
});
