// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedOrigin, cleanIdea, ipHash } from "../../supabase/functions/roadmap-idea/check.ts";

test("roadmap idea: trimmed text and optional e-mail pass", () => {
  assert.deepEqual(cleanIdea({ body: "  Um widget com as rotinas do dia  ", contact: " eu@exemplo.com " }),
    { ok: true, spam: false, body: "Um widget com as rotinas do dia", contact: "eu@exemplo.com" });
  assert.deepEqual(cleanIdea({ body: "Bots que respondem no Telegram" }), { ok: true, spam: false, body: "Bots que respondem no Telegram", contact: null });
});

test("roadmap idea: too short, too long, too many links or a bad e-mail are refused", () => {
  assert.equal(cleanIdea({ body: "curto" }).ok, false);
  assert.equal(cleanIdea({ body: "x".repeat(2001) }).ok, false);
  assert.equal(cleanIdea({ body: "veja http://a.com http://b.com http://c.com" }).ok, false);
  assert.equal(cleanIdea({ body: "uma ideia boa de verdade", contact: "não é e-mail" }).ok, false);
  assert.equal(cleanIdea(null).ok, false);
});

test("roadmap idea: a filled honeypot is a bot, accepted quietly and not saved", () => {
  assert.deepEqual(cleanIdea({ body: "compre já", website: "http://spam.example" }), { ok: true, spam: true, body: "", contact: null });
});

test("roadmap idea: only the site and local previews may call it", () => {
  assert.equal(allowedOrigin("https://updates.example.invalid"), "https://updates.example.invalid");
  assert.equal(allowedOrigin("https://updates.example.invalid"), "https://updates.example.invalid");
  assert.equal(allowedOrigin("http://localhost:4321"), "http://localhost:4321");
  assert.equal(allowedOrigin("https://evil.example"), null);
  assert.equal(allowedOrigin(null), null);
});

test("roadmap idea: the IP is kept only as a salted hash", async () => {
  const a = await ipHash("1.2.3.4", "sal"), b = await ipHash("1.2.3.4", "outro sal");
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
  assert.notEqual(a, "1.2.3.4");
});
