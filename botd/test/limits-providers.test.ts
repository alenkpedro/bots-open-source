// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Grok, Antigravity, Cursor and OpenCode plan use (limits-providers.ts), on fakes only: no network, no real home.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  antigravityWindows, cursorCookie, cursorStatePath, cursorWindows, due, grokAuthFiles, grokCredential, grokWindows,
  languageServersFromPowerShell, languageServersFromPs, lsofPorts, opencodeCredential, opencodeDirs, opencodeLoad, opencodeWindows,
  readAntigravity, readCursor, readGrok, readOpenCode, refreshProviderLimits, resetProviderLimits, spanKind, type ProviderDeps,
} from "../src/limits-providers.ts";
import { limitsOf, resetLimits } from "../src/limits.ts";

const NOW = Date.UTC(2026, 10, 14, 12);
const HOME = join("/fake", "home");
const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

type Call = { url: string; init: RequestInit };
/** A computer of fakes: files by path, SQLite rows by path, programs by name, answers by URL. */
function fakes(o: {
  files?: Record<string, string>; db?: Record<string, Array<Record<string, unknown>>>; run?: Record<string, string>;
  answers?: Record<string, { status: number; body: unknown }>; local?: Record<number, { status: number; text: string }>;
  os?: ProviderDeps["os"]; env?: NodeJS.ProcessEnv; accounts?: ProviderDeps["accounts"];
} = {}) {
  const calls: Call[] = [], localCalls: Array<{ port: number; headers: Record<string, string> }> = [];
  const deps: ProviderDeps = {
    now: () => NOW,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const a = o.answers?.[url];
      if (!a) throw new Error("offline");
      return new Response(JSON.stringify(a.body), { status: a.status });
    }) as unknown as typeof fetch,
    readText: (p) => o.files?.[p] ?? null,
    sqlite: async (p) => o.db?.[p] ?? null,
    run: async (bin) => o.run?.[bin.split(/[\\/]/).pop()!] ?? "",
    localPost: async (port, _path, _body, headers) => { localCalls.push({ port, headers }); return o.local?.[port] ?? null; },
    home: HOME, env: o.env ?? {}, os: o.os ?? "mac", accounts: o.accounts ?? [],
  };
  return { deps, calls, localCalls };
}

// ── shared ──────────────────────────────────────────────────────────────────

test("a window's kind from its length; the five-minute gate per provider", () => {
  assert.equal(spanKind("2026-11-14T00:00:00Z", "2026-11-14T05:00:00Z"), "5h");
  assert.equal(spanKind("2026-11-14T00:00:00Z", "2026-11-15T00:00:00Z"), "day");
  assert.equal(spanKind("2026-11-07T00:00:00Z", "2026-11-14T00:00:00Z"), "week");
  assert.equal(spanKind("2026-10-24T00:00:00Z", "2026-11-24T00:00:00Z"), "month");
  assert.equal(spanKind(null, "2026-11-24T00:00:00Z"), null);
  resetProviderLimits();
  assert.equal(due("cli:grok", NOW), true);
  assert.equal(due("cli:grok", NOW + 60_000), false, "a minute later: not yet");
  assert.equal(due("cli:cursor", NOW + 60_000), true, "each provider has its own clock");
  assert.equal(due("cli:grok", NOW + 5 * 60_000), true, "five minutes later: again");
});

test("refreshProviderLimits: only installed engines, at most once in five minutes, readings into the heartbeat", async () => {
  resetProviderLimits(); resetLimits();
  const f = fakes({
    files: { [join(HOME, ".local", "share", "opencode", "auth.json")]: JSON.stringify({ "opencode-go": { type: "api", key: "oc_k" } }) },
    answers: { "https://opencode.ai/zen/go/v1/usage": { status: 200, body: { usage: { rolling: { percent: 12, resetsAt: "2026-11-14T15:00:00.000Z" } } } } },
  });
  await refreshProviderLimits(["cli:claude", "cli:opencode"], f.deps);
  assert.equal(f.calls.length, 1, "Grok, Cursor and Antigravity aren't installed: nothing asked of them");
  assert.deepEqual(limitsOf("cli:opencode", NOW)[0].windows, [{ kind: "5h", used: 12, resets_at: "2026-11-14T15:00:00.000Z" }]);
  await refreshProviderLimits(["cli:opencode"], f.deps);
  assert.equal(f.calls.length, 1, "asked again within five minutes: no call");
  assert.equal(JSON.stringify(limitsOf("cli:opencode", NOW)).includes("oc_k"), false, "the key never reaches the reading");
});

test("a provider that fails says nothing and throws nothing; the old reading stays", async () => {
  resetProviderLimits(); resetLimits();
  const f = fakes({ files: { [join(HOME, ".grok", "auth.json")]: "{ not json" } });
  await refreshProviderLimits(["cli:grok", "cli:cursor", "cli:antigravity", "cli:opencode"], f.deps);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(limitsOf("cli:grok", NOW), []);
});

// ── Grok ────────────────────────────────────────────────────────────────────

const GROK_FILE = join(HOME, ".grok", "auth.json");
const grokAuth = (expires: string, extra: object = {}) => JSON.stringify({
  "https://corp.example.com::abc": { key: "corp-token", expires_at: "2099-01-01T00:00:00Z" },
  "https://auth.x.ai::client-1": { key: "xai-token", expires_at: expires, refresh_token: "rt-1", oidc_client_id: "client-1", ...extra },
});
const CREDITS = { config: {
  currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", start: "2026-11-12T08:21:18.802818+00:00", end: "2026-11-19T08:21:18.802818+00:00" },
  creditUsagePercent: 8.0, productUsage: [{ product: "GrokBuild", usagePercent: 8.0 }],
} };

test("Grok: auth.json under ~/.grok or $GROK_HOME, and each Bots account's own home", () => {
  assert.deepEqual(grokAuthFiles({ home: HOME, env: {}, accounts: [{ id: "g1", engine: "grok", folder: "/acc/g1" }, { id: "c1", engine: "codex", folder: "/acc/c1" }] }),
    [{ file: GROK_FILE }, { file: join("/acc/g1", "home", ".grok", "auth.json"), account: "g1" }]);
  assert.equal(grokAuthFiles({ home: HOME, env: { GROK_HOME: "/x/grok" }, accounts: [] })[0].file, join("/x/grok", "auth.json"));
});

test("Grok: only xAI's own session is used, never a company sign-in", () => {
  const c = grokCredential(grokAuth("2099-01-01T00:00:00Z"), NOW)!;
  assert.equal(c.token, "xai-token");
  assert.equal(c.clientId, "client-1");
  assert.equal(grokCredential(JSON.stringify({ "https://auth.x.ai.example.com::id": { key: "k" } }), NOW), null, "a look-alike issuer");
  assert.equal(grokCredential(JSON.stringify({ "x::y": { key: "k", oidc_issuer: "https://auth.x.ai" } }), NOW)!.token, "k");
  assert.equal(grokCredential(null, NOW), null);
});

test("Grok: credits → the week; one bar per product when there's no total; a fresh week is 0%", () => {
  assert.deepEqual(grokWindows(CREDITS), [{ kind: "week", used: 8, resets_at: "2026-11-19T08:21:18.802Z" }]);
  const products = grokWindows({ config: { currentPeriod: CREDITS.config.currentPeriod, productUsage: [{ product: "GrokBuild", usagePercent: 30 }, { product: "GrokImagine", usagePercent: 5 }] } });
  assert.deepEqual(products.map((w) => [w.label, w.used]), [["Grok Build", 30], ["Grok Imagine", 5]]);
  assert.deepEqual(grokWindows({ config: { currentPeriod: CREDITS.config.currentPeriod } }).map((w) => w.used), [0]);
  assert.equal(grokWindows({ config: { billingPeriodStart: "2026-11-01T00:00:00Z", billingPeriodEnd: "2026-12-01T00:00:00Z", creditUsagePercent: 40 } })[0].kind, "month");
  assert.deepEqual(grokWindows({}), []);
});

test("Grok: the live token goes to Grok's billing endpoint; an expired one is renewed at auth.x.ai, in memory only", async () => {
  resetProviderLimits();
  const live = fakes({ files: { [GROK_FILE]: grokAuth("2099-01-01T00:00:00Z") }, answers: { "https://cli-chat-proxy.grok.com/v1/billing?format=credits": { status: 200, body: CREDITS } } });
  assert.deepEqual((await readGrok(live.deps))[0].windows.map((w) => w.used), [8]);
  assert.equal(live.calls.length, 1);
  assert.equal((live.calls[0].init.headers as Record<string, string>).Authorization, "Bearer xai-token");

  const expired = fakes({ files: { [GROK_FILE]: grokAuth("2026-11-01T00:00:00Z") }, answers: {
    "https://auth.x.ai/oauth2/token": { status: 200, body: { access_token: "minted", expires_in: 21600 } },
    "https://cli-chat-proxy.grok.com/v1/billing?format=credits": { status: 200, body: CREDITS },
  } });
  await readGrok(expired.deps);
  assert.deepEqual(expired.calls.map((c) => c.url), ["https://auth.x.ai/oauth2/token", "https://cli-chat-proxy.grok.com/v1/billing?format=credits"]);
  assert.match(String(expired.calls[0].init.body), /grant_type=refresh_token&refresh_token=rt-1&client_id=client-1/);
  assert.equal((expired.calls[1].init.headers as Record<string, string>).Authorization, "Bearer minted");
  await readGrok(expired.deps);
  assert.equal(expired.calls.filter((c) => c.url.includes("oauth2")).length, 1, "the renewed token is reused while it lives");

  resetProviderLimits();
  const refused = fakes({ files: { [GROK_FILE]: grokAuth("2026-11-01T00:00:00Z") }, answers: { "https://auth.x.ai/oauth2/token": { status: 400, body: {} } } });
  assert.deepEqual(await readGrok(refused.deps), []);
  assert.equal(refused.calls.length, 1, "no billing call without a live token");
});

// ── Cursor ──────────────────────────────────────────────────────────────────

test("Cursor: the app's own state.vscdb on each system", () => {
  assert.equal(cursorStatePath({ home: HOME, env: {}, os: "mac" }), join(HOME, "Library", "Application Support", "Cursor", "User", "globalStorage", "state.vscdb"));
  assert.equal(cursorStatePath({ home: HOME, env: { APPDATA: "C:\\Users\\p\\AppData\\Roaming" }, os: "windows" }), join("C:\\Users\\p\\AppData\\Roaming", "Cursor", "User", "globalStorage", "state.vscdb"));
  assert.equal(cursorStatePath({ home: HOME, env: {}, os: "linux" }), join(HOME, ".config", "Cursor", "User", "globalStorage", "state.vscdb"));
});

test("Cursor: the session cookie is the account id and the token; the token's subject when the store has no id", () => {
  assert.equal(cursorCookie([{ key: "cursorAuth/accessToken", value: "tok" }, { key: "cursorAuth/stripeMembershipAuthId", value: "user_1" }]), "WorkosCursorSessionToken=user_1::tok");
  const t = jwt({ sub: "auth0|u2" });
  assert.equal(cursorCookie([{ key: "cursorAuth/accessToken", value: new TextEncoder().encode(t) }]), `WorkosCursorSessionToken=auth0|u2::${t}`);
  assert.equal(cursorCookie([{ key: "cursorAuth/accessToken", value: "not-a-jwt" }]), null);
  assert.equal(cursorCookie(null), null);
});

test("Cursor: Auto and API bars for the month; a team plan's ceiling", () => {
  const free = { billingCycleStart: "2026-10-24T03:32:15.933Z", billingCycleEnd: "2026-11-24T03:32:15.933Z", membershipType: "free",
    individualUsage: { plan: { autoPercentUsed: 0, apiPercentUsed: 19, totalPercentUsed: 9.5 }, onDemand: { enabled: false } } };
  assert.deepEqual(cursorWindows(free), [
    { kind: "month", used: 0, resets_at: "2026-11-24T03:32:15.933Z", label: "Auto" },
    { kind: "month", used: 19, resets_at: "2026-11-24T03:32:15.933Z", label: "API" },
  ]);
  const team = { billingCycleEnd: "2026-11-24T00:00:00Z", individualUsage: { overall: { enabled: true, used: 6907, limit: 45000 } } };
  assert.deepEqual(cursorWindows(team), [{ kind: "month", used: 15.3, resets_at: "2026-11-24T00:00:00.000Z", label: "Incluído" }]);
  assert.deepEqual(cursorWindows({ isUnlimited: true }), []);
});

test("Cursor: the cookie goes only to cursor.com; no store, no call", async () => {
  const path = cursorStatePath({ home: HOME, env: {}, os: "mac" });
  const f = fakes({ db: { [path]: [{ key: "cursorAuth/accessToken", value: "tok" }, { key: "cursorAuth/stripeMembershipAuthId", value: "u" }] },
    answers: { "https://cursor.com/api/usage-summary": { status: 200, body: { billingCycleEnd: "2026-11-24T00:00:00Z", individualUsage: { plan: { autoPercentUsed: 42 } } } } } });
  assert.equal((await readCursor(f.deps))[0].windows[0].used, 42);
  assert.equal((f.calls[0].init.headers as Record<string, string>).Cookie, "WorkosCursorSessionToken=u::tok");
  const none = fakes();
  assert.deepEqual(await readCursor(none.deps), []);
  assert.equal(none.calls.length, 0);
});

// ── Antigravity ─────────────────────────────────────────────────────────────

const PS = `  101 /usr/bin/zsh
  202 /Applications/Antigravity.app/Contents/Resources/bin/language_server --standalone --csrf_token abc-123 --https_server_port 0
  303 /Users/p/.local/bin/agy chat
  404 /usr/bin/legacy-tool --flag
`;

test("Antigravity: its language servers from the process table (IDE first, then agy), ports from lsof or PowerShell", () => {
  assert.deepEqual(languageServersFromPs(PS), [{ pid: 202, token: "abc-123" }, { pid: 303, token: null }]);
  assert.deepEqual(lsofPorts("COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nlanguage_ 202 p 12u IPv4 0x1 0t0 TCP 127.0.0.1:53412 (LISTEN)\nlanguage_ 202 p 13u IPv4 0x2 0t0 TCP 127.0.0.1:53413 (LISTEN)\n"), [53412, 53413]);
  assert.deepEqual(languageServersFromPowerShell(JSON.stringify([{ pid: 9, cmd: "C:\\agy.exe", ports: 7000 }, { pid: 8, cmd: "language_server.exe --csrf_token=t1", ports: [7100, 7101] }])),
    [{ pid: 8, token: "t1", ports: [7100, 7101] }, { pid: 9, token: null, ports: [7000] }]);
  assert.deepEqual(languageServersFromPowerShell(""), []);
});

test("Antigravity: what's left of each group, as what's used, by kind", () => {
  const summary = { response: { groups: [
    { displayName: "Claude and GPT models", buckets: [{ bucketId: "3p-5h", window: "5h", remainingFraction: 0.75, resetTime: "2026-11-14T15:00:00Z" }] },
    { displayName: "Gemini Models", buckets: [
      { displayName: "Five Hour Limit", remaining: { case: "remainingFraction", value: 0.9 }, resetTime: "2026-11-14T16:00:00Z" },
      { displayName: "Weekly Limit", remaining: { remainingFraction: 0.4 }, resetTime: "2026-11-18T00:00:00Z" },
      { bucketId: "off", remainingFraction: 0, disabled: true },
    ] },
  ] } };
  assert.deepEqual(antigravityWindows(summary, NOW).map((w) => [w.kind, w.label, w.used]), [["5h", "Claude e GPT", 25], ["5h", "Gemini", 10], ["week", "Gemini", 60]]);
  const perModel = { buckets: [
    { modelId: "gemini-3-pro", remainingFraction: 0.5, resetTime: "2026-11-14T14:00:00Z" },
    { modelId: "gemini-3-flash", remainingFraction: 0.2, resetTime: "2026-11-14T14:00:00Z" },
    { modelId: "claude-sonnet", remainingFraction: 0.7, resetTime: "2026-11-20T00:00:00Z" },
    { modelId: "chat_internal", remainingFraction: 0 },
  ] };
  assert.deepEqual(antigravityWindows(perModel, NOW).map((w) => [w.kind, w.label, w.used]), [["5h", "Gemini", 80], ["week", "Claude e GPT", 30]]);
  assert.deepEqual(antigravityWindows({}, NOW), []);
});

test("Antigravity: asks the IDE's server with its CSRF token, port by port; nothing when Antigravity isn't running", async () => {
  const f = fakes({
    run: { ps: PS, lsof: "x 202 p 1u IPv4 0 0t0 TCP 127.0.0.1:5001 (LISTEN)\nx 202 p 2u IPv4 0 0t0 TCP 127.0.0.1:5002 (LISTEN)\n" },
    local: { 5002: { status: 200, text: JSON.stringify({ groups: [{ displayName: "Gemini Models", buckets: [{ window: "weekly", remainingFraction: 0.5, resetTime: "2026-11-18T00:00:00Z" }] }] }) } },
  });
  const r = await readAntigravity(f.deps);
  assert.deepEqual(r[0].windows.map((w) => [w.kind, w.used]), [["week", 50]]);
  assert.deepEqual(f.localCalls.map((c) => c.port), [5001, 5002]);
  assert.equal(f.localCalls[0].headers["x-codeium-csrf-token"], "abc-123");
  assert.equal(f.calls.length, 0, "nothing goes to the internet from here");
  const idle = fakes({ run: { ps: "  1 /sbin/launchd\n" } });
  assert.deepEqual(await readAntigravity(idle.deps), []);
  assert.equal(idle.localCalls.length, 0);
});

// ── OpenCode ────────────────────────────────────────────────────────────────

test("OpenCode: its data folder ($XDG_DATA_HOME or ~/.local/share, every system) and each Bots account's", () => {
  assert.deepEqual(opencodeDirs({ home: HOME, env: {}, accounts: [{ id: "o1", engine: "opencode", folder: "/acc/o1" }] }),
    [{ dir: join(HOME, ".local", "share", "opencode") }, { dir: join("/acc/o1", "data", "opencode"), account: "o1" }]);
  assert.equal(opencodeDirs({ home: HOME, env: { XDG_DATA_HOME: "/xdg" }, accounts: [] })[0].dir, join("/xdg", "opencode"));
});

test("OpenCode: every shape of stored credential; the database before auth.json; never another vendor's key", async () => {
  assert.deepEqual(opencodeCredential("k"), { token: "k", oauth: false, org: null });
  assert.deepEqual(opencodeCredential({ type: "api", key: "k2" }), { token: "k2", oauth: false, org: null });
  assert.deepEqual(opencodeCredential({ type: "oauth", access: "a", metadata: { orgID: "org_1" } }), { token: "a", oauth: true, org: "org_1" });
  assert.equal(opencodeCredential({ type: "oauth" }), null);
  const dir = "/oc";
  const both = fakes({
    db: { [join(dir, "opencode.db")]: [{ integration_id: "openrouter", value: '{"type":"api","key":"other"}' }, { integration_id: "opencode", value: '{"type":"oauth","access":"db-oauth"}' }, { integration_id: "opencode-go", value: '{"type":"api","key":"db-go"}' }] },
    files: { [join(dir, "auth.json")]: JSON.stringify({ "opencode-go": { type: "api", key: "dead" } }) },
  });
  assert.equal((await opencodeLoad(both.deps, dir))!.token, "db-go", "the Go key first, from the database");
  const fileOnly = fakes({ files: { [join(dir, "auth.json")]: JSON.stringify({ openai: { key: "x" }, opencode: { type: "oauth", access: "file-oauth" } }) } });
  assert.deepEqual(await opencodeLoad(fileOnly.deps, dir), { token: "file-oauth", oauth: true, org: null });
  assert.equal(await opencodeLoad(fakes({ files: { [join(dir, "auth.json")]: JSON.stringify({ openai: { key: "x" } }) } }).deps, dir), null);
});

test("OpenCode: the Go windows (5 hours, week, month); a Go key to zen/, an OAuth sign-in to inference/ with its org", async () => {
  const body = { usage: { rolling: { status: "ok", percent: 3, resetsAt: "2026-11-14T15:00:00.611Z" }, weekly: { percent: 20, resetsAt: "2026-11-16T00:00:00.611Z" }, monthly: { percent: 55.55, resetsAt: "2026-12-03T13:09:45.611Z" } } };
  assert.deepEqual(opencodeWindows(body).map((w) => [w.kind, w.used]), [["5h", 3], ["week", 20], ["month", 55.6]]);
  assert.deepEqual(opencodeWindows({ usage: {} }), []);
  const oauth = fakes({
    files: { [join(HOME, ".local", "share", "opencode", "auth.json")]: JSON.stringify({ opencode: { type: "oauth", access: "acc", metadata: { orgID: "org_9", server: "https://evil.example" } } }) },
    answers: { "https://opencode.ai/inference/go/v1/usage": { status: 200, body } },
  });
  const r = await readOpenCode(oauth.deps);
  assert.equal(r[0].windows.length, 3);
  assert.deepEqual(oauth.calls.map((c) => c.url), ["https://opencode.ai/inference/go/v1/usage"], "only opencode.ai, whatever the sign-in names");
  assert.equal((oauth.calls[0].init.headers as Record<string, string>)["x-opencode-org-id"], "org_9");
  const noPlan = fakes({ files: { [join(HOME, ".local", "share", "opencode", "auth.json")]: JSON.stringify({ "opencode-go": "k" }) }, answers: { "https://opencode.ai/zen/go/v1/usage": { status: 401, body: {} } } });
  assert.deepEqual(await readOpenCode(noPlan.deps), []);
});

test("Antigravity on Windows: one PowerShell call, no ps or lsof", async () => {
  const f = fakes({ os: "windows", run: { "powershell.exe": JSON.stringify({ pid: 5, cmd: "language_server_windows_x64.exe --csrf_token zz", ports: [6000] }) },
    local: { 6000: { status: 200, text: JSON.stringify({ groups: [{ displayName: "Gemini Models", buckets: [{ window: "5h", remainingFraction: 1 }] }] }) } } });
  assert.deepEqual((await readAntigravity(f.deps))[0].windows.map((w) => [w.kind, w.used]), [["5h", 0]]);
  assert.equal(f.localCalls[0].headers["x-codeium-csrf-token"], "zz");
});
