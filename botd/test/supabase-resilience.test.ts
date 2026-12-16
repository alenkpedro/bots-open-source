// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// botd's start and its live connection on a bad day: a read that hits the database's statement
// timeout is tried again in smaller pages (it used to crash botd on start, in a loop), and Realtime
// closing makes botd join again and catch up instead of exiting. A fake client: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SupabaseStore, isTransient, RemoteError } from "../src/supabase-store.ts";

SupabaseStore.retryMs = 1;
const USER = "00000000-0000-0000-0000-000000000001";

type Query = { table: string; filters: Array<[string, string, unknown]>; range: [number, number] | null };
function fakeClient(opts: { fail?: (q: Query) => string | null; rows?: Record<string, unknown[]> } = {}) {
  const queries: Query[] = [];
  const channels: Array<{ status: (s: string) => void; removed: boolean }> = [];
  const client = {
    queries, channels,
    from(table: string) {
      const q: Query = { table, filters: [], range: null };
      let single = false, mode = "select";
      const run = async () => {
        if (mode !== "select") return { data: single ? { id: "computer-1" } : null, error: null };
        queries.push(q);
        const why = opts.fail?.(q);
        if (why) return { data: null, error: { message: why } };
        let rows = (opts.rows?.[table] ?? []) as Array<Record<string, unknown>>;
        for (const [op, col, v] of q.filters) rows = rows.filter((r) => op === "eq" ? r[col] === v : String(r[col]) >= String(v));
        if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1);
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      const b: any = {
        select() { return b; }, insert() { mode = "insert"; return b; }, update() { mode = "update"; return b; },
        eq(c: string, v: unknown) { q.filters.push(["eq", c, v]); return b; },
        gte(c: string, v: unknown) { q.filters.push(["gte", c, v]); return b; },
        order() { return b; }, range(a: number, z: number) { q.range = [a, z]; return b; },
        maybeSingle() { single = true; return b; }, single() { single = true; return b; },
        then(ok: any, bad: any) { return run().then(ok, bad); },
      };
      return b;
    },
    channel() {
      const entry = { status: (_s: string) => {}, removed: false };
      channels.push(entry);
      const ch: any = { on() { return ch; }, subscribe(cb: (s: string) => void) { entry.status = cb; cb("SUBSCRIBED"); return ch; }, entry };
      return ch;
    },
    async removeChannel(ch: any) { if (ch?.entry) ch.entry.removed = true; },
  };
  return client;
}

const msg = (i: number) => ({ id: `m${i}`, user_id: USER, conversation_id: "c", author_kind: "user", kind: "text", body: `${i}`, payload: {}, status: "done", created_at: new Date(1_000_000 + i).toISOString(), updated_at: new Date(1_000_000 + i).toISOString() });

test("start-up: a statement timeout is tried again with a smaller page; only this account's rows are asked for", async () => {
  const rows = { messages: Array.from({ length: 600 }, (_, i) => msg(599 - i)) }; // newest first, as the query orders them
  let timeouts = 0;
  const client = fakeClient({ rows, fail: (q) => (q.table === "messages" && q.range && q.range[1] - q.range[0] + 1 > 125 && timeouts++ < 2 ? "canceling statement due to statement timeout" : null) });
  const store = await SupabaseStore.open(client as never, USER, "test");
  assert.equal(store.all("messages").length, 600);
  assert.equal(store.all("messages")[0].id, "m0"); // oldest first in the mirror, as before
  const asked = client.queries.filter((q) => q.table === "messages");
  assert.ok(asked.every((q) => q.filters.some(([op, c, v]) => op === "eq" && c === "user_id" && v === USER)));
  assert.ok(asked.some((q) => q.range && q.range[1] - q.range[0] + 1 <= 125), "smaller pages after the timeout");
  await store.close();
});

test("start-up: a failure that isn't the network's is said at once, marked as not transient", async () => {
  const client = fakeClient({ fail: (q) => (q.table === "bots" ? 'column "x" does not exist' : null) });
  await assert.rejects(SupabaseStore.open(client as never, USER, "test"), (e: unknown) => e instanceof RemoteError && !e.transient && /load bots/.test(e.message));
  assert.equal(client.queries.filter((q) => q.table === "bots").length, 1);
  assert.ok(isTransient("TypeError: fetch failed") && isTransient("canceling statement due to statement timeout") && isTransient("502 Bad Gateway"));
  assert.ok(!isTransient('relation "team_items" does not exist'));
});

test("Realtime closing: botd joins again on a new channel and reads what changed meanwhile, instead of exiting", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const rows: Record<string, unknown[]> = { messages: [] };
  const client = fakeClient({ rows });
  const exit = t.mock.method(process, "exit", () => { throw new Error("botd exited"); });
  const store = await SupabaseStore.open(client as never, USER, "test");
  assert.equal(client.channels.length, 1);
  // Down: a message arrives while botd can't hear it.
  client.channels[0].status("CLOSED");
  rows.messages.push({ ...msg(1), created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  t.mock.timers.tick(15_000);
  assert.equal(exit.mock.callCount(), 0);
  assert.equal(client.channels.length, 2, "a new channel");
  assert.equal(client.channels[0].removed, true);
  // The new channel subscribed (the fake does at once): the missed message is in the mirror.
  t.mock.timers.reset();
  for (let i = 0; i < 20 && !store.get("messages", "m1"); i++) await new Promise((r) => setImmediate(r));
  assert.ok(store.get("messages", "m1"));
  // The old channel closing later doesn't start another round.
  client.channels[0].status("CLOSED");
  assert.equal(client.channels.length, 2);
  await store.close();
});
