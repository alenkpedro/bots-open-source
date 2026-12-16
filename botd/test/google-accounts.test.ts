// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// More than one Gmail (Alex, 20/10): each Google account is its own connector; the tools pick by e-mail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { googleConnection, googleConnections, GOOGLE_TOOLS } from "../src/google.ts";

function setup() {
  const store = new Store(null);
  const add = (name: string, at: string) => store.insert("connectors", { kind: "oauth", provider: "google", display_name: name, status: "connected", enabled: true,
    config: { services: ["gmail", "calendar"] }, approval: "ask", created_at: at } as never) as { id: string };
  const a = add("Google", "2026-10-01T00:00:00Z"), b = add("Google · trabalho@empresa.com", "2026-10-02T00:00:00Z");
  const secrets = {
    [a.id]: JSON.stringify({ client_id: "c", client_secret: "s", refresh_token: "r1", email: "demo@example.invalid" }),
    [b.id]: JSON.stringify({ client_id: "c", client_secret: "s", refresh_token: "r2", email: "trabalho@empresa.com" }),
  };
  return { store, secrets };
}

test("two Google accounts: the first by default, the other by its e-mail (or part of it)", () => {
  const { store, secrets } = setup();
  assert.equal(googleConnections(store, secrets).length, 2);
  assert.equal(googleConnection(store, secrets)?.creds.email, "demo@example.invalid");
  assert.equal(googleConnection(store, secrets, undefined, "trabalho@empresa.com")?.creds.email, "trabalho@empresa.com");
  assert.equal(googleConnection(store, secrets, undefined, "empresa")?.creds.email, "trabalho@empresa.com");
  assert.equal(googleConnection(store, secrets, undefined, "ninguem@x.com")?.creds.email, "demo@example.invalid");
});

test("every Google tool takes account", () => {
  for (const t of Object.values(GOOGLE_TOOLS).flat()) assert.ok((t.inputSchema as any).properties.account, t.name);
});
