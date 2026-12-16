// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// botd signs itself in again from the Mac app's own sign-in, without touching the app's refresh token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signInFromAppSession } from "../src/supabase-auth.ts";

async function fakeSupabase() {
  const seen: { auth?: string; apikey?: string; path?: string }[] = [];
  const server = createServer((req, res) => {
    seen.push({ auth: req.headers.authorization, apikey: req.headers.apikey as string, path: req.url });
    const ok = req.headers.authorization === "Bearer app-access";
    res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify(ok ? { token_hash: "one-time" } : { error: "no" }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, seen, close: () => server.close() };
}

const client = (verified: string[]) => ({
  auth: { verifyOtp: async ({ token_hash }: { token_hash: string }) => { verified.push(token_hash); return { data: { session: { user: { id: "u1" } } }, error: null }; } },
}) as never;

test("signs in again from the app's session: its access token asks for a one-time token, never its refresh token", async () => {
  const s = await fakeSupabase();
  try {
    const dir = mkdtempSync(join(tmpdir(), "botd-relogin-"));
    const now = Date.now();
    writeFileSync(join(dir, "app-session-sb-x-auth-token.json"), JSON.stringify({ accessToken: "app-access", refreshToken: "app-refresh", expiresAt: now / 1000 + 3000 }));
    const verified: string[] = [];
    const session = await signInFromAppSession(client(verified), dir, { url: s.url, publishable_key: "pk" }, now);
    assert.ok(session);
    assert.deepEqual(verified, ["one-time"]);
    assert.equal(s.seen[0].path, "/functions/v1/device-session");
    assert.equal(s.seen[0].apikey, "pk");
    assert.ok(!JSON.stringify(s.seen).includes("app-refresh"), "the app's refresh token never leaves its file");
  } finally { s.close(); }
});

test("this server's session is the one used: not the sign-in's code verifier, not another project's", async () => {
  const s = await fakeSupabase();
  try {
    const dir = mkdtempSync(join(tmpdir(), "botd-relogin-"));
    const now = Date.now();
    writeFileSync(join(dir, "app-session-sb-127-auth-token-code-verifier.json"), "LKnJkePOeo");   // not JSON
    writeFileSync(join(dir, "app-session-sb-antigo-auth-token.json"), JSON.stringify({ accessToken: "other", expiresAt: now / 1000 + 3000 }));
    writeFileSync(join(dir, "app-session-sb-127-auth-token.json"), JSON.stringify({ accessToken: "app-access", expiresAt: now / 1000 + 3000 }));
    const verified: string[] = [];
    assert.ok(await signInFromAppSession(client(verified), dir, { url: s.url, publishable_key: "pk" }, now));
    assert.deepEqual(verified, ["one-time"]);
  } finally { s.close(); }
});

test("no app session, an expired one, or a refused one: nothing happens (the app signs botd in when it opens)", async () => {
  const s = await fakeSupabase();
  try {
    const now = Date.now();
    const empty = mkdtempSync(join(tmpdir(), "botd-relogin-"));
    assert.equal(await signInFromAppSession(client([]), empty, { url: s.url, publishable_key: "pk" }, now), null);
    const expired = mkdtempSync(join(tmpdir(), "botd-relogin-"));
    writeFileSync(join(expired, "app-session-sb-x-auth-token.json"), JSON.stringify({ accessToken: "app-access", expiresAt: now / 1000 + 30 }));
    assert.equal(await signInFromAppSession(client([]), expired, { url: s.url, publishable_key: "pk" }, now), null);
    assert.equal(s.seen.length, 0, "an expired token isn't even tried");
    const refused = mkdtempSync(join(tmpdir(), "botd-relogin-"));
    writeFileSync(join(refused, "app-session-sb-x-auth-token.json"), JSON.stringify({ accessToken: "other", expiresAt: now / 1000 + 3000 }));
    assert.equal(await signInFromAppSession(client([]), refused, { url: s.url, publishable_key: "pk" }, now), null);
  } finally { s.close(); }
});
