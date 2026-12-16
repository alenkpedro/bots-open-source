// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { googleConnection, googleTool, accessToken, messageText, rfc822, type GoogleCredentials } from "../src/google.ts";

const creds: GoogleCredentials = { client_id: "cid", client_secret: "cs", refresh_token: "rt-" + Math.random(), email: "eu@exemplo.com" };

/** A fake Google: answers by URL, records what was asked. */
function fakeGoogle(routes: Record<string, unknown>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "at", expires_in: 3600 });
    const key = Object.keys(routes).find((k) => String(url).includes(k));
    if (!key) return new Response(JSON.stringify({ error: { message: "not found" } }), { status: 404, headers: { "content-type": "application/json" } });
    const v = routes[key];
    return typeof v === "string" ? new Response(v, { headers: { "content-type": "text/plain" } }) : Response.json(v);
  }) as typeof fetch;
  return { f, calls };
}

test("Google counts as connected only with its sign-in on this Mac", () => {
  const store = new Store(null);
  const c = store.insert("connectors", { kind: "oauth", provider: "google", display_name: "Google", url: null, status: "connected", approval: "ask", catalog_id: "google", config: { services: ["gmail", "calendar"] } } as never);
  assert.equal(googleConnection(store, {}), null);
  const g = googleConnection(store, { [c.id]: JSON.stringify(creds) });
  assert.deepEqual(g?.services, ["gmail", "calendar"]);
  store.update("connectors", c.id, { config: { services: ["gmail"], off_for: ["bot-a"] } } as never);
  assert.equal(googleConnection(store, { [c.id]: JSON.stringify(creds) }, "bot-a"), null, "turned off for this Bot");
  assert.ok(googleConnection(store, { [c.id]: JSON.stringify(creds) }, "bot-b"));
  store.update("connectors", c.id, { status: "disabled" });
  assert.equal(googleConnection(store, { [c.id]: JSON.stringify(creds) }), null);
});

test("access tokens are refreshed once and reused; a revoked sign-in says what to do", async () => {
  const { f, calls } = fakeGoogle({});
  const fresh = { ...creds, refresh_token: "rt-cache" };
  assert.equal(await accessToken(fresh, f), "at");
  assert.equal(await accessToken(fresh, f), "at");
  assert.equal(calls.length, 1);
  const revoked = (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as typeof fetch;
  await assert.rejects(accessToken({ ...creds, refresh_token: "rt-gone" }, revoked), /reconnect Google/);
});

test("gmail: search lists senders and subjects; read returns the text; drafts are saved, never sent", async () => {
  const msg = { id: "m1", snippet: "Segue o orçamento", payload: { mimeType: "multipart/alternative", headers: [
    { name: "From", value: "Ana <ana@x.com>" }, { name: "Subject", value: "Orçamento" }, { name: "Date", value: "Tue, 14 Oct 2026" }, { name: "Message-ID", value: "<abc@x>" }],
    parts: [{ mimeType: "text/plain", body: { data: Buffer.from("Olá, segue o valor: R$ 1.284,37").toString("base64url") } }] } };
  const { f, calls } = fakeGoogle({ "/messages?": { messages: [{ id: "m1" }] }, "/messages/m1": msg, "/drafts": { id: "d1" } });
  assert.match(await googleTool("gmail_search", { query: "from:ana" }, creds, f), /\[m1\].*Ana.*\n.*Orçamento/s);
  assert.match(await googleTool("gmail_read", { id: "m1" }, creds, f), /R\$ 1\.284,37/);
  assert.match(await googleTool("gmail_create_draft", { to: "ana@x.com", subject: "Re: Orçamento", body: "Obrigado!" }, creds, f), /NOT sent/);
  const draft = calls.find((c) => c.url.endsWith("/drafts"))!;
  const raw = JSON.parse(String(draft.init!.body)).message.raw;
  assert.match(Buffer.from(raw, "base64url").toString("utf8"), /To: ana@x\.com[\s\S]*Obrigado!/);
  assert.ok(!calls.some((c) => c.url.includes("/send")), "nothing is ever sent");
});

test("calendar and drive: list, create, search, read a Doc as text; errors come back as text", async () => {
  const { f } = fakeGoogle({
    "/events?": { items: [{ summary: "Reunião", start: { dateTime: "2026-10-15T09:00:00-03:00" }, end: { dateTime: "2026-10-15T10:00:00-03:00" } }] },
    "/events": { summary: "Dentista", start: { dateTime: "2026-10-16T14:00:00Z" }, htmlLink: "https://cal/x" },
    "/files?": { files: [{ id: "f1", name: "Roteiro", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-10-01", webViewLink: "https://d/f1" }] },
    "/files/f1/export": "Cena 1: exterior, dia.",
    "/files/f1?fields": { name: "Roteiro", mimeType: "application/vnd.google-apps.document" },
  });
  assert.match(await googleTool("calendar_list", {}, creds, f), /Reunião/);
  assert.match(await googleTool("calendar_create_event", { summary: "Dentista", start: "2026-10-16T11:00:00-03:00" }, creds, f), /Event created: Dentista/);
  assert.match(await googleTool("drive_search", { query: "roteiro" }, creds, f), /\[f1\] Roteiro/);
  assert.match(await googleTool("drive_read", { id: "f1" }, creds, f), /Cena 1/);
  assert.match(await googleTool("drive_read", { id: "nada" }, creds, f), /Google failed: Google 404/);
});

test("message text falls back to HTML without tags; drafts carry UTF-8 subjects", () => {
  const html = { mimeType: "text/html", body: { data: Buffer.from("<p>Oi <b>Alex</b></p><style>x{}</style>").toString("base64url") } };
  assert.equal(messageText(html), "Oi Alex");
  assert.match(rfc822("a@b", "Ação", "corpo"), /Subject: =\?UTF-8\?B\?/);
});

test("shared Google sign-in: no secret on this Mac, fresh tokens come from the project's function", async () => {
  const { accessToken, setSharedGoogle } = await import("../src/google.ts");
  const asked: string[] = [];
  setSharedGoogle(async (rt) => { asked.push(rt); return { access_token: "fresh-" + rt, expires_in: 3600 }; });
  const neverGoogle = (async () => { throw new Error("must not call Google directly"); }) as unknown as typeof fetch;
  assert.equal(await accessToken({ client_id: "cid", client_secret: "", refresh_token: "rt-shared-1", shared: true }, neverGoogle), "fresh-rt-shared-1");
  assert.deepEqual(asked, ["rt-shared-1"]);
  setSharedGoogle(async () => ({ error: "invalid_grant" }));
  await assert.rejects(accessToken({ client_id: "cid", client_secret: "", refresh_token: "rt-shared-2", shared: true }, neverGoogle), /expired or was revoked/);
  setSharedGoogle(null);
});
