// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the central point does for this computer in local mode (central/, "Rotas"), from botd's side, with a fake
// central point (no network): the computer's own key (bolso/link.ts) made the first time an app signs in with a
// central token, the old Edge Functions answered through the local server (/functions/v1/* sent on, the voice
// streaming), the routines' mailbox (hook-mailbox.ts) with the bridge's knock (relay.ts), the panel's signals
// (bolso/signals.ts), the notification written here (push.ts) and the access list read at the central point.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webcrypto } from "node:crypto";
import { WebSocketServer } from "ws";
import { startBolso } from "../src/bolso/index.ts";
import { addAccount } from "../src/bolso/server.ts";
import { centralCheck } from "../src/bolso/central.ts";
import { centralLink, forwardFunction, forwardRoute } from "../src/bolso/link.ts";
import { startSignals } from "../src/bolso/signals.ts";
import { connectBridge, WAKE_PATH } from "../src/bolso/relay.ts";
import { registration, startHookMailbox } from "../src/hook-mailbox.ts";
import { notification, oneTap } from "../src/push.ts";
import { centralAccess } from "../src/access-watch.ts";
import { Store } from "../src/store.ts";

const ISS = "https://central.test";
const USER = "7f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f";
const b64 = (b: ArrayBuffer | Uint8Array | string) => Buffer.from(typeof b === "string" ? b : new Uint8Array(b)).toString("base64url");
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

/** A fake central point: the keys, the computer's enrollment and token, and whatever a test adds. */
async function fakeCentral() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const pub = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  const sign = async (claims: Record<string, unknown>) => {
    const h = b64(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "k1" })), p = b64(JSON.stringify(claims));
    return `${h}.${p}.${b64(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(`${h}.${p}`)))}`;
  };
  const seen: { method: string; path: string; auth: string | null; body: string }[] = [];
  const at = () => Math.floor(Date.now() / 1000);
  let tokens = 0, keyValid = true;
  const routes = new Map<string, (body: string, req: Request) => Response | Promise<Response>>();
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init), url = new URL(req.url), body = req.method === "GET" ? "" : await req.text();
    const path = url.pathname + url.search;
    seen.push({ method: req.method, path, auth: req.headers.get("authorization"), body });
    if (url.pathname === "/.well-known/jwks.json") return Response.json({ keys: [{ kty: "EC", crv: "P-256", x: pub.x, y: pub.y, kid: "k1", alg: "ES256" }] });
    if (url.pathname === "/computer/v1/enroll") return Response.json({ computer_id: "c0ffee00-0000-4000-8000-000000000001", key: "chave-do-computador" });
    if (path === "/auth/v1/token?grant_type=computer") {
      if (!keyValid) return Response.json({ error_code: "invalid_credentials" }, { status: 400 });
      tokens++;
      return Response.json({ access_token: `computador-${tokens}`, expires_in: 900 });
    }
    const r = routes.get(`${req.method} ${url.pathname}`);
    return r ? r(body, req) : new Response("{}", { status: 404 });
  }) as typeof fetch;
  const appToken = () => sign({ iss: ISS, aud: "bots", sub: USER, email: "pessoa@test", role: "authenticated", approved: true, access: "approved", iat: at(), exp: at() + 900 });
  return { fetchFn, seen, routes, appToken, tokens: () => tokens, revoke: () => { keyValid = false; } };
}

test("link: o primeiro login de um app liga o computador; o token próprio é guardado 15 min; chave recusada é esquecida", async () => {
  const c = await fakeCentral(), dir = tmp("link-");
  const link = centralLink({ base: ISS, file: join(dir, "central.json"), fetch: c.fetchFn });
  assert.equal(await link.token(USER), null, "not enrolled: nothing asked");
  assert.equal(c.seen.length, 0);
  assert.equal(await link.enroll(USER, "token-do-app"), true);
  assert.equal(c.seen[0].auth, "Bearer token-do-app");
  assert.equal(statSync(join(dir, "central.json")).mode & 0o777, 0o600);
  assert.deepEqual([await link.token(USER), await link.token(USER), c.tokens()], ["computador-1", "computador-1", 1]);
  const r = await link.call(USER, "/hooks/v1/events");
  assert.equal(c.seen.at(-1)!.auth, "Bearer computador-1");
  assert.equal(r?.status, 404);
  // The central point forgot the key: botd forgets it too (the next app sign-in enrolls again).
  const fresh = centralLink({ base: ISS, file: join(dir, "central.json"), fetch: c.fetchFn });
  c.revoke();
  assert.equal(await fresh.token(USER), null);
  assert.equal(fresh.has(USER), false);
});

test("servidor local: bots_central liga o computador; /functions/v1 vai ao central como o computador, com o som em pedaços", async () => {
  const c = await fakeCentral(), dir = tmp("bolso-funcs-");
  c.routes.set("POST /functions/v1/fish-tts", () => new Response(new ReadableStream({ start(s) { s.enqueue(new Uint8Array([9, 8])); s.enqueue(new Uint8Array([7])); s.close(); } }), { headers: { "content-type": "audio/pcm" } }));
  c.routes.set("POST /functions/v1/google-oauth", (body) => Response.json({ access_token: "novo", echo: JSON.parse(body) }));
  const link = centralLink({ base: ISS, file: join(dir, "central.json"), fetch: c.fetchFn });
  const srv = await startBolso({ dir, port: 0, central: centralCheck({ url: ISS, fetch: c.fetchFn }), link });
  try {
    const before = await fetch(`${srv.url}/functions/v1/fish-tts`, { method: "POST", body: "{}" });
    assert.equal(before.status, 401, "signed out: nothing goes");
    const s = await fetch(`${srv.url}/auth/v1/token?grant_type=bots_central`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ central_token: await c.appToken() }) });
    assert.equal(s.status, 200);
    const local = (await s.json() as { access_token: string }).access_token;
    for (let i = 0; i < 50 && !link.has(USER); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(link.has(USER), "the app's sign-in linked this computer");
    const as = { authorization: `Bearer ${local}`, "content-type": "application/json" };
    const voice = await fetch(`${srv.url}/functions/v1/fish-tts`, { method: "POST", headers: as, body: JSON.stringify({ text: "oi", voice: "fs_helena" }) });
    assert.deepEqual([voice.status, voice.headers.get("content-type"), [...new Uint8Array(await voice.arrayBuffer())]], [200, "audio/pcm", [9, 8, 7]]);
    const g = await fetch(`${srv.url}/functions/v1/google-oauth`, { method: "POST", headers: as, body: JSON.stringify({ action: "refresh", refresh_token: "r" }) });
    assert.deepEqual(await g.json(), { access_token: "novo", echo: { action: "refresh", refresh_token: "r" } });
    assert.ok(c.seen.filter((x) => x.path.startsWith("/functions/v1/")).every((x) => x.auth === "Bearer computador-1"), "as the computer, never the app's token");
    assert.equal((await fetch(`${srv.url}/functions/v1/device-session`, { method: "POST", headers: as, body: "{}" })).status, 404);
  } finally { srv.server.close(); await srv.db.close(); }
  // Another account on this computer, not linked yet: a clear 503 (the apps already handle a function that fails).
  const other = await forwardFunction(centralLink({ base: ISS, file: join(tmp("x-"), "c.json"), fetch: c.fetchFn }), USER, "push", { method: "POST", search: "", body: new Uint8Array() });
  assert.equal(other.status, 503);
});

test("servidor local: os avisos e as ideias dos apps vão ao central como o computador (o servidor antigo não é mais pedido)", async () => {
  const c = await fakeCentral(), dir = tmp("bolso-routes-");
  const notice = { id: "a1", title: "Bots 2.0", body: "Saiu", link: null, starts_at: "2026-11-14T00:00:00.000Z", ends_at: null };
  c.routes.set("GET /announcements/v1", () => Response.json([notice]));
  c.routes.set("POST /signals/v1/idea", (body) => Response.json({ ok: true, echo: JSON.parse(body) }));
  const link = centralLink({ base: ISS, file: join(dir, "central.json"), fetch: c.fetchFn });
  const srv = await startBolso({ dir, port: 0, central: centralCheck({ url: ISS, fetch: c.fetchFn }), link });
  try {
    assert.equal((await fetch(`${srv.url}/announcements/v1`)).status, 401, "signed out: nothing goes");
    const s = await fetch(`${srv.url}/auth/v1/token?grant_type=bots_central`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ central_token: await c.appToken() }) });
    const local = (await s.json() as { access_token: string }).access_token;
    for (let i = 0; i < 50 && !link.has(USER); i++) await new Promise((r) => setTimeout(r, 10));
    const as = { authorization: `Bearer ${local}`, "content-type": "application/json" };
    assert.deepEqual(await (await fetch(`${srv.url}/announcements/v1`, { headers: as })).json(), [notice]);
    const idea = await fetch(`${srv.url}/signals/v1/idea`, { method: "POST", headers: as, body: JSON.stringify({ body: "Um modo escuro mais escuro", app_version: "Mac 1.0" }) });
    assert.deepEqual(await idea.json(), { ok: true, echo: { body: "Um modo escuro mais escuro", app_version: "Mac 1.0" } });
    const sent = c.seen.filter((x) => x.path === "/announcements/v1" || x.path === "/signals/v1/idea");
    assert.equal(sent.length, 2);
    assert.ok(sent.every((x) => x.auth === "Bearer computador-1"), "as the computer, never the app's token");
    // Only the one method each, and nothing else of the central point goes through here.
    assert.equal((await fetch(`${srv.url}/announcements/v1`, { method: "POST", headers: as, body: "{}" })).status, 404);
    assert.equal((await fetch(`${srv.url}/signals/v1/feedback`, { method: "POST", headers: as, body: "{}" })).status, 404);
    assert.equal(c.seen.filter((x) => x.path === "/signals/v1/feedback").length, 0);
  } finally { srv.server.close(); await srv.db.close(); }
  // Another account on this computer, not linked yet: 503, so the apps keep the idea here (signals.ts sends it later).
  const other = await forwardRoute(centralLink({ base: ISS, file: join(tmp("x-"), "c.json"), fetch: c.fetchFn }), USER, "/signals/v1/idea", { method: "POST", search: "", body: new Uint8Array() });
  assert.equal(other.status, 503);
});

test("caixa dos gatilhos: registra as rotinas com webhook, busca o que chegou, começa a rotina aqui e confirma; uma batida da ponte acorda", async () => {
  const c = await fakeCentral(), dir = tmp("mailbox-");
  const link = centralLink({ base: ISS, file: join(dir, "central.json"), fetch: c.fetchFn });
  await link.enroll(USER, "app");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Léo" } as never) as { id: string };
  const gh = store.insert("routines", { bot_id: bot.id, name: "PRs", cron: "", timezone: "UTC", instructions: "revise", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "github", trigger_config: { events: ["pull_request.opened"] }, hook_secret: "segredo-do-github" } as never) as { id: string };
  store.insert("routines", { bot_id: bot.id, name: "todo dia", cron: "0 9 * * *", timezone: "UTC", instructions: "x", enabled: true, next_run_at: null, last_run_at: null, trigger: "schedule" } as never);
  let waiting = [{ id: "e0000000-0000-4000-8000-000000000001", routine_id: gh.id, event: { event: "pull_request", number: 7 }, created_at: new Date().toISOString() },
    { id: "e0000000-0000-4000-8000-000000000002", routine_id: "a0000000-0000-4000-8000-00000000dead", event: {}, created_at: new Date().toISOString() }];
  const acked: string[] = [];
  c.routes.set("PUT /hooks/v1/routines", () => Response.json({ registered: 1 }));
  c.routes.set("GET /hooks/v1/events", () => Response.json(waiting));
  c.routes.set("POST /hooks/v1/ack", (body) => { const ids = JSON.parse(body).ids as string[]; acked.push(...ids); waiting = waiting.filter((w) => !ids.includes(w.id)); return Response.json({ acked: ids.length }); });
  const box = startHookMailbox({ store, userId: USER, link, bridgeHost: "ab".repeat(16), debounceMs: 5 });
  try {
    assert.equal(await box.look(), 1);
    const reg = JSON.parse(c.seen.find((x) => x.path === "/hooks/v1/routines")!.body);
    assert.deepEqual(reg, { routines: [{ id: gh.id, trigger: "github", secret: "segredo-do-github", enabled: true, config: { events: ["pull_request.opened"] } }], bridge: "ab".repeat(16) });
    const run = store.all("routine_runs").find((r) => r.routine_id === gh.id)!;
    assert.deepEqual([run.status, run.is_test, (run.event as Record<string, unknown>).number], ["queued", false, 7]);
    assert.equal(acked.length, 2, "an event for a routine that's gone is acked too");
    // The same event again (botd stopped before the ack): not a second run.
    waiting = [{ id: "e0000000-0000-4000-8000-000000000001", routine_id: gh.id, event: { event: "pull_request", number: 7 }, created_at: new Date().toISOString() }];
    assert.equal(await box.look(), 0);
    // A routine paused: the central point hears it (once), and an unchanged list isn't sent again.
    const puts = () => c.seen.filter((x) => x.path === "/hooks/v1/routines").length;
    assert.equal(await box.sync(), false);
    store.update("routines", gh.id, { enabled: false } as never);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(puts(), 2);
    assert.equal(JSON.parse(c.seen.filter((x) => x.path === "/hooks/v1/routines").at(-1)!.body).routines[0].enabled, false);
  } finally { box.stop(); }
  assert.deepEqual(registration([{ id: "x", trigger: "email", hook_secret: "1234567890" } as never]), [], "only webhooks");
  // No routine on a webhook: nothing is ever asked.
  const quiet = fakeCentral();
  const q = await quiet, qlink = centralLink({ base: ISS, file: join(tmp("q-"), "c.json"), fetch: q.fetchFn });
  await qlink.enroll(USER, "app");
  const none = startHookMailbox({ store: new Store(null), userId: USER, link: qlink });
  await none.look(); none.stop();
  assert.deepEqual(q.seen.map((x) => x.path), ["/computer/v1/enroll"]);
});

test("ponte: a batida do central chega como pedido em /bots/v1/hooks-wake e só acorda (202), sem tocar no servidor local", async () => {
  const wss = new WebSocketServer({ port: 0 });
  const port = (wss.address() as { port: number }).port;
  const answer = new Promise<Record<string, unknown>>((done) => wss.on("connection", (ws) => {
    ws.on("message", (m) => { const f = JSON.parse(String(m)); if (f.t === "res") done(f); });
    ws.send(JSON.stringify({ t: "req", id: "1", method: "POST", path: WAKE_PATH, headers: {} }));
  }));
  let woke = 0;
  const b = connectBridge({ bridge: `http://127.0.0.1:${port}`, id: { host: "ab".repeat(16), key: "k".repeat(64) }, local: "http://127.0.0.1:9", onWake: () => woke++ });
  try {
    const f = await answer;
    assert.deepEqual([f.status, woke], [202, 1]);
  } finally { b.stop(); wss.close(); }
});

test("sinais: travamento, feedback, ideia, app aberto, acontecimentos e iPhones vão ao central; só o novo, sem conteúdo de conversa", async () => {
  const c = await fakeCentral(), dir = tmp("sinais-");
  const posts: { path: string; body: any }[] = [];
  for (const p of ["POST /signals/v1/beat", "POST /signals/v1/crash", "POST /signals/v1/feedback", "POST /signals/v1/idea", "POST /signals/v1/events", "PUT /push/v1/devices"])
    c.routes.set(p, (body, req) => { posts.push({ path: new URL(req.url).pathname, body: JSON.parse(body) }); return Response.json({ ok: true }); });
  const link = centralLink({ base: ISS, file: join(dir, "central.json"), fetch: c.fetchFn });
  await link.enroll(USER, "app");
  const srv = await startBolso({ dir: join(dir, "bolso"), port: 0, link: null });
  try {
    const db = srv.db;
    await addAccount(db, USER, "pessoa@test");
    const old = new Date(Date.now() - 30 * 86400_000).toISOString();
    await db.query(`insert into public.crash_reports (user_id, kind, signature, reason, device, app_version, created_at) values ($1, 'crash', 'crash · X', 'nil', 'macos', '1.2', now()), ($1, 'hang', 'velho', '', 'ios', '1.0', $2)`, [USER, old]);
    await db.query(`insert into public.feedback (user_id, body, device) values ($1, 'O botão some', 'ios')`, [USER]);
    await db.query(`insert into public.roadmap_ideas (user_id, body, source) values ($1, 'Um modo escuro mais escuro', 'app')`, [USER]);
    await db.query(`insert into public.devices (user_id, platform, apns_token) values ($1, 'ios', $2)`, [USER, "a".repeat(64)]);
    const sig = startSignals({ db, userId: USER, link, version: "botd-test", file: join(dir, "sinais.json"), everyMs: 3600_000 });
    // From the first look on, what happens is sent; what happened before isn't.
    await sig.tick();
    const bot = (await db.query<{ id: string }>(`insert into public.bots (user_id, name) values ($1, 'Segredo do Bot') returning id`, [USER])).rows[0];
    await db.query(`insert into public.app_installs (user_id, device, app_version, last_seen_at) values ($1, 'ios', '1.3', now() + interval '1 second')`, [USER]);
    await sig.tick();
    sig.stop();
    const by = (p: string) => posts.filter((x) => x.path === p).map((x) => x.body);
    assert.deepEqual(by("/signals/v1/crash").map((x) => x.signature), ["crash · X"], "a week back, once");
    assert.deepEqual(by("/signals/v1/feedback").map((x) => x.body), ["O botão some"]);
    assert.deepEqual(by("/signals/v1/idea").map((x) => x.body), ["Um modo escuro mais escuro"]);
    assert.deepEqual(by("/push/v1/devices"), [{ devices: [{ token: "a".repeat(64) }] }], "the iPhones, once (unchanged after)");
    assert.deepEqual(by("/signals/v1/beat").map((x) => x.device), ["agent", "agent", "ios"]);
    const events = by("/signals/v1/events").flatMap((x) => x.events);
    assert.deepEqual(events.map((e: any) => [e.kind, e.detail]), [["bot_created", null]]);
    assert.ok(!JSON.stringify(posts).includes("Segredo do Bot"), "never a Bot's name");
    assert.ok(bot.id);
  } finally { srv.server.close(); await srv.db.close(); }
  const cursor = JSON.parse(readFileSync(join(dir, "sinais.json"), "utf8"));
  assert.ok(cursor.events && cursor.crash);
});

test("push: a notificação é escrita no computador, com as mesmas palavras e botões de antes", () => {
  const m = { id: "m1", conversation_id: "c1", kind: "approval", body: "Apagar a pasta **antiga**?", author_bot_id: "b1", approval_id: "a1" };
  const risky = oneTap({ kind: "shell", payload: { command: "rm -rf antiga" } }, m.body);
  assert.equal(risky, false);
  assert.deepEqual(notification({ ...m, one_tap: risky }, "Léo"), { title: "Léo precisa da sua aprovação", body: "Apagar a pasta antiga?", thread: "c1", collapse_id: "m1",
    category: "bots.approve.open", data: { conversation_id: "c1", message_id: "m1", bot_id: "b1", approval_id: "a1" } });
  assert.equal(notification({ ...m, kind: "text", body: "e1:selado", approval_id: null }, "Léo").body, "Toque para ler.");
  assert.equal(notification({ ...m, kind: "draft", approval_id: null }, "Léo").category, undefined);
});

test("pedidos de acesso no modo local: lidos no central, como o computador do admin", async () => {
  const calls: string[] = [];
  const client = centralAccess(async (path) => {
    calls.push(path);
    return path === "/admin/me" ? Response.json({ role: "admin" }) : Response.json([{ user_id: "ana", requested_at: 1_800_000_100 }, { user_id: "velha", requested_at: 1_700_000_000 }]);
  });
  assert.equal((await client.rpc("is_admin")).data, true);
  const r = await client.from("access").select("user_id").eq("status", "pending").gt("requested_at", new Date(1_800_000_000_000).toISOString());
  assert.deepEqual(r.data.map((x: { user_id: string }) => x.user_id), ["ana"]);
  assert.deepEqual(calls, ["/admin/me", "/admin/access?status=pending"]);
});
