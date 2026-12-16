// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Agent updates without a new app: signed, newer, same packages; unpacked next to the app's copy;
// boot.mjs runs the newest and goes back to the app's own after three failed starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, privateFile, readState, sha256, signedByRelease, wanted, type AgentFeed } from "../src/agent-update.ts";
import { betaAllowed, downloadUrl, releaseFile } from "../../supabase/functions/download/check.ts";

const keys = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
  return { pub, sign: (b: Buffer) => sign(null, b, privateKey).toString("base64") };
};

test("only the release key's signature counts", () => {
  const k = keys(), other = keys();
  const data = Buffer.from("botd");
  assert.equal(signedByRelease(data, k.sign(data), k.pub), true);
  assert.equal(signedByRelease(data, other.sign(data), k.pub), false);
  assert.equal(signedByRelease(Buffer.from("botd!"), k.sign(data), k.pub), false);
  assert.equal(signedByRelease(data, "garbage", k.pub), false);
});

test("a version is taken when it's newer, not set aside, and built on the same packages", () => {
  const feed: AgentFeed = { built_at: 200, url: "u", signature: "s", lock: "L" };
  assert.equal(wanted(feed, 100, {}, "L"), true);
  assert.equal(wanted(feed, 200, {}, "L"), false, "same as running");
  assert.equal(wanted(feed, 100, { active: 200 }, "L"), false, "already downloaded");
  assert.equal(wanted(feed, 100, { bad: [200] }, "L"), false, "set aside");
  assert.equal(wanted(feed, 100, {}, "other"), false, "new packages need the app's update");
  assert.equal(wanted(null, 100, {}, "L"), false);
});

/** A fake installed runtime: runtime/botd with boot.mjs, BUILT_AT, a lockfile, node_modules and a main that says who it is. */
function runtime(builtAt: number) {
  const root = mkdtempSync(join(tmpdir(), "botd-rt-"));
  const app = join(root, "botd");
  mkdirSync(join(app, "src"), { recursive: true });
  mkdirSync(join(app, "node_modules"));
  cpSync(new URL("../boot.mjs", import.meta.url), join(app, "boot.mjs"));
  writeFileSync(join(app, "BUILT_AT"), String(builtAt));
  writeFileSync(join(app, "package-lock.json"), "{lock}");
  writeFileSync(join(app, "src", "main.ts"), `console.log("app " + process.env.BOTD_BUILT_AT);`);
  return { root, app, paths: { app, dir: join(root, "agent-updates"), state: join(root, "agent-updates", "state.json"), builtAt } };
}

function archive(main: string, files: Record<string, string> = { "main.ts": main }) {
  const stage = mkdtempSync(join(tmpdir(), "botd-stage-"));
  mkdirSync(join(stage, "src"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(stage, "src", name), text);
  const file = join(stage, "a.tar.gz");
  execFileSync("tar", ["-czf", file, "-C", stage, "src"]);
  return readFileSync(file);
}

const boot = (app: string) => execFileSync(process.execPath, ["boot.mjs"], { cwd: app, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

test("a verified newer version is unpacked with the app's packages, and boot.mjs runs it", async () => {
  const rt = runtime(100);
  const data = archive(`console.log("update " + process.env.BOTD_BUILT_AT);`);
  const k = keys();
  const feed: AgentFeed = { built_at: 200, url: "x", signature: k.sign(data), lock: sha256("{lock}") };
  const at = await check(rt.paths, { fetchFeed: async () => feed, download: async () => data }, () => {}, k.pub);
  assert.equal(at, 200);
  const v = join(rt.root, "agent-updates", "200");
  assert.ok(existsSync(join(v, "src", "main.ts")));
  assert.equal(readlinkSync(join(v, "node_modules")), join(rt.app, "node_modules"));
  assert.deepEqual(readState(rt.paths.state), { active: 200, fails: 0 });
  assert.equal(boot(rt.app), "update 200");
  // Already there: nothing to do.
  assert.equal(await check({ ...rt.paths, builtAt: 200 }, { fetchFeed: async () => feed, download: async () => data }, () => {}, k.pub), null);
});

test("a sealed version (src/main.mjs, botd/seal) is taken too, and boot.mjs runs main.mjs before the main.ts that loads it", async () => {
  const rt = runtime(100);
  const k = keys();
  const sealed = archive("", { "main.mjs": `console.log("sealed " + process.env.BOTD_BUILT_AT);` });
  const feed: AgentFeed = { built_at: 200, url: "x", signature: k.sign(sealed), lock: sha256("{lock}") };
  assert.equal(await check(rt.paths, { fetchFeed: async () => feed, download: async () => sealed }, () => {}, k.pub), 200);
  assert.equal(boot(rt.app), "sealed 200");
  // As release-agent.sh ships it: with the main.ts that older apps' boot.mjs starts.
  const both = archive("", { "main.mjs": `console.log("sealed " + process.env.BOTD_BUILT_AT);`, "main.ts": `console.log("source");` });
  const next: AgentFeed = { built_at: 300, url: "x", signature: k.sign(both), lock: sha256("{lock}") };
  assert.equal(await check({ ...rt.paths, builtAt: 200 }, { fetchFeed: async () => next, download: async () => both }, () => {}, k.pub), 300);
  assert.equal(boot(rt.app), "sealed 300");
});

test("an archive without botd's entry is ignored", async () => {
  const rt = runtime(100);
  const k = keys();
  const data = archive("", { "other.mjs": "" });
  const logs: string[] = [];
  const feed: AgentFeed = { built_at: 200, url: "x", signature: k.sign(data), lock: sha256("{lock}") };
  assert.equal(await check(rt.paths, { fetchFeed: async () => feed, download: async () => data }, (s) => logs.push(s), k.pub), null);
  assert.match(logs.join("\n"), /no src\/main\.mjs or src\/main\.ts inside/);
  assert.equal(boot(rt.app), "app 100");
});

test("a download signed by anyone else is refused and nothing changes", async () => {
  const rt = runtime(100);
  const data = archive(`console.log("evil");`);
  const logs: string[] = [];
  const feed: AgentFeed = { built_at: 200, url: "x", signature: keys().sign(data), lock: sha256("{lock}") };
  assert.equal(await check(rt.paths, { fetchFeed: async () => feed, download: async () => data }, (s) => logs.push(s), keys().pub), null);
  assert.match(logs.join("\n"), /signature doesn't match/);
  assert.equal(existsSync(join(rt.root, "agent-updates", "200")), false);
  assert.equal(boot(rt.app), "app 100");
});

test("boot.mjs: back to the app's own after three starts that didn't last", () => {
  const rt = runtime(100);
  const v = join(rt.root, "agent-updates", "200");
  mkdirSync(join(v, "src"), { recursive: true });
  writeFileSync(join(v, "src", "main.ts"), `console.log("update " + process.env.BOTD_BUILT_AT);`);
  writeFileSync(rt.paths.state, JSON.stringify({ active: 200, fails: 0 }));
  assert.equal(boot(rt.app), "update 200");
  assert.equal(readState(rt.paths.state).fails, 1, "each start counts until botd says it's up");
  boot(rt.app); boot(rt.app);
  assert.equal(boot(rt.app), "app 100", "three starts that never lasted: the app's own");
  assert.deepEqual(readState(rt.paths.state).bad, [200]);
  assert.equal(boot(rt.app), "app 100");
});

test("boot.mjs: an update older than the app's own copy (the app was updated since) isn't used", () => {
  const rt = runtime(300);
  const v = join(rt.root, "agent-updates", "200");
  mkdirSync(join(v, "src"), { recursive: true });
  writeFileSync(join(v, "src", "main.ts"), `console.log("update");`);
  writeFileSync(rt.paths.state, JSON.stringify({ active: 200, fails: 0 }));
  assert.equal(boot(rt.app), "app 300");
});

test("a private agent (the download function) is asked with the account's session, and skipped without one", async () => {
  const rt = runtime(100);
  const data = archive(`console.log("private");`);
  const k = keys();
  const url = downloadUrl("https://x.supabase.co/functions/v1", "agent-200/botd-200.tar.gz");
  assert.equal(privateFile(url), "agent-200/botd-200.tar.gz");
  assert.equal(privateFile("https://github.com/example/bots/releases/download/agent-200/botd-200.tar.gz"), null);
  const feed: AgentFeed = { built_at: 200, url, signature: k.sign(data), lock: sha256("{lock}") };
  const logs: string[] = [];
  assert.equal(await check(rt.paths, { fetchFeed: async () => feed, download: async () => data }, (s) => logs.push(s), k.pub), null);
  assert.match(logs[0], /needs the Bots account/);
  const asked: string[] = [], got: string[] = [];
  const at = await check(rt.paths, { fetchFeed: async () => feed, link: async (f) => { asked.push(f); return "https://short-lived/x"; }, download: async (u) => { got.push(u); return data; } }, () => {}, k.pub);
  assert.equal(at, 200);
  assert.deepEqual([asked, got], [["agent-200/botd-200.tar.gz"], ["https://short-lived/x"]]);
});

test("the download function takes only a release's file, never a path out of it", () => {
  assert.deepEqual(releaseFile({ file: "v1.0.9/Bots-mac-arm64.zip" }), { tag: "v1.0.9", name: "Bots-mac-arm64.zip" });
  assert.deepEqual(releaseFile({ file: "v1.1/Bots-mac.zip" }), { tag: "v1.1", name: "Bots-mac.zip" }, "a version with two numbers (1.1)");
  assert.deepEqual(releaseFile({ file: "agent-1792771234/botd-1792771234.tar.gz" }), { tag: "agent-1792771234", name: "botd-1792771234.tar.gz" });
  for (const bad of [{ file: "../x" }, { file: "v1.0.9/../secret" }, { file: "main/Bots.zip" }, { file: "v1.0.9/a/b" }, { file: "v1.0.9/.env" }, {}, null, "v1.0.9/x"])
    assert.equal(releaseFile(bad), null, JSON.stringify(bad));
});

test("the beta's secret link: only a beta's files, only with the whole secret", () => {
  const secret = "s".repeat(40);
  assert.deepEqual(releaseFile({ file: "beta-92/BotsBeta.ipa" }), { tag: "beta-92", name: "BotsBeta.ipa" });
  assert.equal(betaAllowed("beta-92", secret, secret), true);
  assert.equal(betaAllowed("v1.1", secret, secret), false, "the app and the agent need an account");
  assert.equal(betaAllowed("agent-1", secret, secret), false);
  assert.equal(betaAllowed("beta-92", secret.slice(1), secret), false);
  assert.equal(betaAllowed("beta-92", "t" + secret.slice(1), secret), false);
  assert.equal(betaAllowed("beta-92", null, secret), false);
  assert.equal(betaAllowed("beta-92", "short", "short"), false, "a short secret is no secret");
  assert.equal(betaAllowed("beta-92", "", undefined), false, "not set up: nothing");
});
