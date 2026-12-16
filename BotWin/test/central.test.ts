// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Local by default on Windows (replica/local.md, 14/11): the account at the central point (main/centralClient.ts), the
// way into this PC's database (renderer/lib/localStart.ts) and the pairing QR and backup folder (main/bolsoParts.ts).
// A fake central point and an in-memory session file: nothing goes to the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CentralClient, CentralError, accountHome, accessState, claims } from "../src/main/centralClient.ts";
import { backupDrive, pairingQR } from "../src/main/bolsoParts.ts";
import { ideaKeptHere, noticesFrom, refusal } from "../src/renderer/lib/viaComputer.ts";
import { firstStep, restoreFailed, restoreFailure, skippedLine, askPedroText, stageTitle, stageSubtitle, tableLabel } from "../src/renderer/lib/localStart.ts";

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (c: Record<string, unknown>) => `${b64url({ alg: "ES256" })}.${b64url(c)}.sig`;
const USER = "8F2C5A10-0000-4000-8000-00000000AAAA";

/** A central point that answers like central/src/index.ts, counting what it was asked. */
function fakeCentral(o: { now: () => number; access?: string; accessNow?: string }) {
  const calls: Array<{ method: string; path: string; body: any; auth?: string }> = [];
  let n = 0;
  const session = (access = o.access ?? "approved") => {
    const at = Math.floor(o.now() / 1000);
    n++;
    return { access_token: jwt({ sub: USER, email: "Ana@Exemplo.com", access, exp: at + 900 }), refresh_token: `r${n}`, expires_at: at + 900,
      user: { id: USER, email: "ana@exemplo.com", app_metadata: { access, origin: "server", moved_at: null }, user_metadata: { name: "Ana" } } };
  };
  const fetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? "GET", path: u.pathname + u.search, body, auth: init.headers?.Authorization });
    const reply = (status: number, j: unknown) => ({ status, text: async () => JSON.stringify(j) });
    if (u.pathname === "/auth/v1/settings") return reply(200, { external: { email: true, google: true, apple: true, github: false } });
    if (u.pathname === "/auth/v1/otp") return reply(200, {});
    if (u.pathname === "/auth/v1/verify") return body.token === "123456" ? reply(200, session()) : reply(403, { error_code: "otp_expired", msg: "Token has expired or is invalid" });
    if (u.pathname === "/auth/v1/token" && u.searchParams.get("grant_type") === "refresh_token") {
      return body.refresh_token === "dead" ? reply(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" }) : reply(200, session(o.accessNow));
    }
    if (u.pathname === "/auth/v1/token" && u.searchParams.get("grant_type") === "pkce") {
      return body.auth_code === "once" && body.code_verifier ? reply(200, session()) : reply(400, { error_code: "flow_state_not_found", msg: "nope" });
    }
    if (u.pathname === "/auth/v1/access") return reply(200, { status: o.accessNow ?? "pending" });
    if (u.pathname === "/auth/v1/user" && init.method === "DELETE") return { status: 204, text: async () => "" };
    if (u.pathname === "/auth/v1/logout") return { status: 204, text: async () => "" };
    return reply(404, { error_code: "not_found", msg: "not found" });
  };
  return { fetch, calls };
}

function client(o: { access?: string; accessNow?: string } = {}) {
  let file: string | null = null;
  let t = Date.UTC(2026, 10, 14, 12);
  const central = fakeCentral({ now: () => t, ...o });
  const c = new CentralClient({ base: "https://central.test/", read: () => file, write: (x) => { file = x; }, fetch: central.fetch, now: () => t });
  return { c, central, file: () => file, later: (ms: number) => { t += ms; } };
}

test("a 6-digit code signs in and the session is kept as a file, never renewed while it's fresh (central/README.md)", async () => {
  const { c, central, file, later } = client();
  assert.equal(c.current(), null);
  await c.sendCode("  Ana@Exemplo.com ");
  assert.deepEqual(central.calls[0].body, { email: "ana@exemplo.com", create_user: true });
  await assert.rejects(c.verify("ana@exemplo.com", "000000"), (e: CentralError) => e.status === 403 && /expired or is invalid/.test(e.message));
  const me = await c.verify("ana@exemplo.com", "123 456");
  assert.equal(central.calls.at(-1)!.body.token, "123456");
  assert.deepEqual(me, { id: USER.toLowerCase(), email: "ana@exemplo.com", access: "approved", expired: false, meta: { name: "Ana" } });
  assert.ok(file()!.includes("refresh_token"));
  // Fresh: the token kept, no request (no write in the free plan's database).
  const before = central.calls.length;
  assert.equal(claims(await c.token()).sub, USER);
  assert.equal(central.calls.length, before);
  // 15 minutes later it expired: renewed once, only when asked for.
  later(16 * 60_000);
  assert.equal(c.current()!.expired, true);
  assert.equal(central.calls.length, before);
  await Promise.all([c.token(), c.token()]);
  assert.equal(central.calls.filter((x) => x.path.includes("grant_type=refresh_token")).length, 1, "one renewal for two asks at once");
  assert.equal(c.current()!.expired, false);
});

test("a refresh token gone at the central point signs this PC out", async () => {
  const { c, file, later } = client();
  await c.verify("ana@exemplo.com", "123456");
  const s = JSON.parse(file()!);
  s.refresh_token = "dead";
  c["write"](JSON.stringify(s));
  later(20 * 60_000);
  await assert.rejects(c.token(), (e: CentralError) => e.status === 401 && e.message === "Sua entrada venceu. Entre de novo.");
  assert.equal(file(), null);
  assert.equal(c.current(), null);
});

test("Google and GitHub through the browser: PKCE, back through bots-app://auth-callback, once", async () => {
  const { c, central } = client();
  assert.deepEqual(await c.providers(), ["google"]);
  const url = new URL(c.authorizeURL("github"));
  assert.equal(url.origin + url.pathname, "https://central.test/auth/v1/authorize");
  assert.equal(url.searchParams.get("redirect_to"), "bots-app://auth-callback");
  assert.equal(url.searchParams.get("code_challenge_method"), "s256");
  await assert.rejects(c.fromCallback("bots-app://auth-callback?error=access_denied&error_description=Entrada%20cancelada"), /Entrada cancelada/);
  const me = await c.fromCallback("bots-app://auth-callback?code=once");
  const sent = central.calls.at(-1)!.body;
  assert.equal(createHash("sha256").update(sent.code_verifier).digest("base64url"), url.searchParams.get("code_challenge"));
  assert.equal(me.email, "ana@exemplo.com");
  await assert.rejects(c.fromCallback("bots-app://auth-callback?code=once"), /venceu/, "the verifier is used once");
});

test("approval: the token's claim with no request while approved; asked only while waiting, renewed once on a change", async () => {
  const ok = client();
  await ok.c.verify("ana@exemplo.com", "123456");
  const n = ok.central.calls.length;
  assert.deepEqual(await ok.c.access(), { status: "approved", changed: false });
  assert.equal(ok.central.calls.length, n);

  const waiting = client({ access: "pending", accessNow: "pending" });
  await waiting.c.verify("ana@exemplo.com", "123456");
  assert.deepEqual(await waiting.c.access(), { status: "pending", changed: false });
  assert.ok(waiting.central.calls.at(-1)!.path.startsWith("/auth/v1/access"));

  const approvedNow = client({ access: "pending", accessNow: "approved" });
  await approvedNow.c.verify("ana@exemplo.com", "123456");
  assert.deepEqual(await approvedNow.c.access(), { status: "approved", changed: true });
  assert.equal(approvedNow.c.current()!.access, "approved", "the next look is free again");
  assert.equal(accessState("weird"), "pending");
});

test("deleting the account and signing out end the session here", async () => {
  const { c, central, file } = client();
  await c.verify("ana@exemplo.com", "123456");
  await c.deleteUser();
  assert.equal(central.calls.at(-1)!.method, "DELETE");
  assert.match(central.calls.at(-1)!.auth!, /^Bearer /);
  assert.equal(file(), null);
  await c.verify("ana@exemplo.com", "123456");
  await c.signOut();
  assert.ok(central.calls.at(-1)!.path.startsWith("/auth/v1/logout?scope=local"));
  assert.equal(file(), null);
  // The service down: its own words, not a stack trace.
  assert.equal(new CentralError(0, "network").message, "O serviço de contas dos Bots não respondeu. Tente de novo daqui a pouco.");
  assert.equal(new CentralError(502, "email_send_failed", "Não deu para mandar o e-mail agora.").message, "Não deu para mandar o e-mail agora.");
});

test("the way in: restore, the old server, a backup, or a new account — never empty for someone from the old server", () => {
  const b = { file: "x.bak", at: "2026-11-13T10:00:00Z", bytes: 1 };
  const base = { restorePending: false, cameFromServer: false, home: null, newestBackup: null, skipBackupOffer: false };
  assert.deepEqual(firstStep({ ...base, restorePending: true, cameFromServer: true }), { kind: "restoring" });
  assert.deepEqual(firstStep({ ...base, cameFromServer: true }), { kind: "bringing", handOff: false });
  assert.deepEqual(firstStep({ ...base, home: { fromServer: true, moved: false }, newestBackup: b }), { kind: "bringing", handOff: true });
  assert.deepEqual(firstStep({ ...base, home: { fromServer: true, moved: true }, newestBackup: b }), { kind: "offerBackup" });
  assert.deepEqual(firstStep({ ...base, newestBackup: b, skipBackupOffer: true }), { kind: "startFresh" });
  assert.deepEqual(firstStep(base), { kind: "startFresh" });
  assert.deepEqual(accountHome({ origin: "server", moved_at: null }), { fromServer: true, moved: false });
  assert.deepEqual(accountHome({ origin: "central", moved_at: "2026-11-14T10:00:00Z" }), { fromServer: false, moved: true });
  assert.equal(accountHome({ access: "approved" }), null, "a session from before the central point said it");
  // A restore's answer counts only when it's newer than the ask.
  const asked = Date.parse("2026-11-14T12:00:00Z");
  assert.equal(restoreFailed({ ok: false, at: "2026-11-14T12:00:05Z" }, asked, false), true);
  assert.equal(restoreFailed({ ok: false, at: "2026-11-14T11:00:00Z" }, asked, false), false);
  assert.equal(restoreFailed({ ok: false, at: "2026-11-14T12:00:05Z" }, asked, true), false);
});

test("the stage screens' words, Mac → PC, and the backup's drive on Windows", () => {
  assert.equal(stageTitle({ kind: "starting" }, "PC"), "Preparando este PC");
  assert.equal(stageTitle({ kind: "serverClosed" }, "PC"), "O servidor antigo não abriu sua conta");
  assert.equal(stageSubtitle({ kind: "bringing" }, "PC", null), "Suas conversas, Bots e memórias passam a morar neste\u00A0PC.");
  assert.match(stageSubtitle({ kind: "offerBackup", backup: { file: "x", at: "2026-11-13T10:00:00Z", bytes: 1 } }, "PC", "OneDrive"), /^Do seu OneDrive, de /);
  assert.equal(restoreFailure("missing", "PC", "OneDrive"), "O arquivo do backup não está no OneDrive deste PC. Espere ele terminar de baixar e tente de novo.");
  assert.equal(tableLabel("messages"), "Mensagens");
  assert.equal(skippedLine(0, "PC"), "");
  assert.equal(skippedLine(1, "PC"), "1 anexo ficou de fora por tamanho (continua neste\u00A0PC).");
  assert.equal(skippedLine(3, "PC"), "3 anexos ficaram de fora por tamanho (continuam neste\u00A0PC).");
  assert.match(askPedroText(true, "ana@exemplo.com"), /manda para ana@exemplo\.com\.$/);
  const home = "C:\\Users\\ana";
  const has = (...ok: string[]) => (p: string) => ok.some((x) => p.includes(x));
  assert.equal(backupDrive(home, { OneDrive: "C:\\Users\\ana\\OneDrive" }, has("iCloudDrive"), "win32")?.name, "iCloud Drive");
  assert.equal(backupDrive(home, { OneDrive: "C:\\Users\\ana\\OneDrive" }, has("OneDrive"), "win32")?.name, "OneDrive");
  assert.equal(backupDrive(home, {}, has("OneDrive"), "win32"), null);
});

test("the pairing QR: where to reach this PC, the code, and the key only when the conversations are encrypted", () => {
  const plain = JSON.parse(pairingQR({ bridge: "https://ponte.test", host: "h1", code: "123456", key: "pk" }));
  assert.deepEqual(plain, { bots: "parear", code: "123456", key: "pk", url: "https://ponte.test/h/h1" });
  const sealed = pairingQR({ bridge: "https://ponte.test", host: "h1", code: "123456", key: "pk", e2e: "ABCD-EFGH" });
  assert.deepEqual(Object.keys(JSON.parse(sealed)), ["bots", "code", "e2e", "key", "url"]);
});

test("avisos e ideias pelo botd: o que o central diz chega à pessoa; o que o botd não pôde mandar fica no PC", () => {
  assert.deepEqual([404, 502, 503, 400, 403, 429].map(ideaKeptHere), [true, true, true, false, false, false]);
  assert.equal(refusal(400, JSON.stringify({ error: "A ideia precisa ter entre 10 e 2000 caracteres." })), "A ideia precisa ter entre 10 e 2000 caracteres.");
  assert.equal(refusal(429, "<html>"), "Não deu para enviar (HTTP 429).");
  assert.deepEqual(noticesFrom([{ id: "a1", title: "Bots 2.0", body: "Saiu", link: null, starts_at: "2026-11-14T00:00:00.000Z", ends_at: null }, { title: "sem id" }]),
    [{ id: "a1", title: "Bots 2.0", body: "Saiu", link: null }]);
  assert.deepEqual(noticesFrom({ error: "sign in first" }), []);
});
