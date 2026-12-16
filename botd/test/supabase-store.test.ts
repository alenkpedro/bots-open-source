// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// SupabaseStore + Agent against the real migrations (PGlite, RLS on), through a tiny adapter
// with the slice of the supabase-js API botd uses. A second "client" plays the Mac app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { SupabaseStore } from "../src/supabase-store.ts";
import { Agent } from "../src/agent.ts";
import { createRoutine, RoutineScheduler } from "../src/routines.ts";
import type { Run } from "../src/store.ts";
import { newKey, seal, CHECK_TEXT } from "../src/e2e.ts";
import { waitForLease, waitWhileCloudOn, watchCloudTurnOn } from "../src/cloud/standby.ts";

const MIGRATIONS = join(import.meta.dirname, "..", "..", "supabase", "migrations");
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function database() {
  const pg = new PGlite({ extensions: { pgcrypto, pg_trgm } });
  await pg.exec(`create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin; create role authenticated nologin; create publication supabase_realtime; create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    create schema realtime; create table realtime.messages (id bigserial primary key, topic text, payload jsonb);
    alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
    insert into auth.users values ('${USER}', 'me@example.test');`);
  for (const f of readdirSync(MIGRATIONS).sort()) await pg.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  await pg.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated;
    grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated;`);
  return pg;
}

/** Realtime stand-in: every write through any FakeClient is broadcast to every channel, like postgres_changes. */
class Bus { handlers: Array<(p: unknown) => void> = []; emit(p: unknown) { for (const h of this.handlers) setTimeout(() => h(p), 5); } }

class FakeClient {
  writes = 0;
  private pg: PGlite; private bus: Bus; private uid: string;
  constructor(pg: PGlite, bus: Bus, uid: string) { this.pg = pg; this.bus = bus; this.uid = uid; }
  // One line for every client: they share the database connection, and two accounts (Alex's and Ana's) must not
  // set who they are in the middle of each other's query.
  private static lock: Promise<unknown> = Promise.resolve();
  async sql(text: string, params: unknown[] = []) {
    const run = async () => {
      await this.pg.exec(`reset role; set request.jwt.claim.sub = '${this.uid}'; set role authenticated;`);
      try { return (await this.pg.query(text, params)).rows as any[]; } finally { await this.pg.exec("reset role;"); }
    };
    const p = FakeClient.lock.then(run, run); FakeClient.lock = p.then(() => undefined, () => undefined); return p;
  }
  private async changed(table: string, eventType: string, rows: any[]) { for (const r of rows) this.bus.emit({ table, eventType, new: r, old: { id: r.id } }); }
  from(table: string) {
    const c = this; const where: string[] = []; const params: unknown[] = [];
    let mode = "select", payload: any = null, order = "", lim = "", single = false, returning = false;
    const b: any = {
      select() { if (mode !== "select") returning = true; return b; },
      insert(row: any) { mode = "insert"; payload = row; return b; },
      update(patch: any) { mode = "update"; payload = patch; return b; },
      delete() { mode = "delete"; return b; },
      eq(col: string, v: unknown) { params.push(v); where.push(`${col} = $${params.length}`); return b; },
      in(col: string, vs: unknown[]) { params.push(vs); where.push(`${col} = any($${params.length})`); return b; },
      order(col: string, o: { ascending: boolean }) { order = ` order by ${col} ${o.ascending ? "asc" : "desc"}`; return b; },
      limit(n: number) { lim = ` limit ${n}`; return b; },
      range(a: number, z: number) { lim = ` limit ${z - a + 1} offset ${a}`; return b; },
      maybeSingle() { single = true; return b; }, single() { single = true; return b; },
      then(ok: any, bad: any) { return exec().then(ok, bad); },
    };
    const w = () => (where.length ? ` where ${where.join(" and ")}` : "");
    async function exec() {
      try {
        let rows: any[];
        if (mode === "select") rows = await c.sql(`select * from ${table}${w()}${order}${lim}`, params);
        else if (mode === "insert") {
          const cols = Object.keys(payload);
          const vals = cols.map((k) => (typeof payload[k] === "object" && payload[k] !== null ? JSON.stringify(payload[k]) : payload[k]));
          rows = await c.sql(`insert into ${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning *`, vals);
          c.writes++; await c.changed(table, "INSERT", rows);
        } else if (mode === "update") {
          const cols = Object.keys(payload); const base = params.length;
          const vals = cols.map((k) => (typeof payload[k] === "object" && payload[k] !== null ? JSON.stringify(payload[k]) : payload[k]));
          rows = await c.sql(`update ${table} set ${cols.map((k, i) => `${k} = $${base + i + 1}`).join(",")}${w()} returning *`, [...params, ...vals]);
          c.writes++; await c.changed(table, "UPDATE", rows);
        } else { rows = await c.sql(`delete from ${table}${w()} returning id`, params); c.writes++; await c.changed(table, "DELETE", rows); }
        return { data: single ? rows[0] ?? null : returning || mode === "select" ? rows : null, error: null };
      } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
    }
    return b;
  }
  async rpc(name: string, args: Record<string, unknown>) {
    try {
      const keys = Object.keys(args);
      // like PostgREST: call the function once (select (f()).* would call it once per column)
      const rows = await this.sql(`select * from ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")})`, Object.values(args));
      const row = rows[0] && rows[0].id !== null ? rows[0] : null;
      if (row && name !== "claim_run" && name !== "take_lease") await this.changed(name === "send_message" || name === "answer_question" ? "messages" : "runs", "INSERT", [row]);
      return { data: row, error: null };
    } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
  }
  channel() {
    const c = this; const ch: any = {
      on(_e: string, _f: unknown, h: (p: unknown) => void) { c.bus.handlers.push(h); return ch; },
      subscribe(cb?: (s: string) => void) { cb?.("SUBSCRIBED"); return ch; },
    }; return ch;
  }
  async removeChannel() {}
}

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const say = (t: string) => [{ type: "text-start", id: "t" }, ...t.split(/(?<= )/).map((d) => ({ type: "text-delta", id: "t", delta: d })), { type: "text-end", id: "t" }, { type: "finish", usage, finishReason: { unified: "stop", raw: "stop" } }];
const call = (toolName: string, input: unknown) => [{ type: "tool-call", toolCallId: Math.random().toString(36).slice(2), toolName, input: JSON.stringify(input) }, { type: "finish", usage, finishReason: { unified: "tool-calls", raw: "tool-calls" } }];
const model = (steps: unknown[][]) => { let i = 0; return new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: (steps[i++] ?? say("fim")) as never[], chunkDelayInMs: 1 }) }) }); };
const until = async (cond: () => Promise<boolean> | boolean, ms = 5000) => { const end = Date.now() + ms; while (!(await cond())) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 20)); } };

test("Supabase mode end to end: app creates a Bot → botd asks its focus and name → Bot takes both", async () => {
  const pg = await database(); const bus = new Bus();
  const app = new FakeClient(pg, bus, USER), daemon = new FakeClient(pg, bus, USER);
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  const agent = new Agent({
    store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-sb-")),
    modelOverride: model([say("isto não deve ser chamado: a apresentação e o nome são do roteiro")]),
  });
  agent.start();

  const [{ create_bot: botId }] = await app.sql("select create_bot()");
  bus.emit({ table: "runs", eventType: "INSERT", new: (await app.sql("select * from runs"))[0] });

  await until(async () => (await app.sql("select count(*)::int n from questions where status = 'open'"))[0].n === 1);
  const [focus] = await app.sql("select id from questions");
  await app.rpc("answer_question", { p_question: focus.id, p_answer: "Código e GitHub" });
  bus.emit({ table: "runs", eventType: "INSERT", new: (await app.sql("select * from runs where status = 'queued'"))[0] });
  await until(async () => (await app.sql("select count(*)::int n from questions where status = 'open'"))[0].n === 1);
  const [q] = await app.sql("select id from questions where status = 'open'");
  await app.rpc("answer_question", { p_question: q.id, p_answer: "Lume" });
  bus.emit({ table: "runs", eventType: "INSERT", new: (await app.sql("select * from runs where status = 'queued'"))[0] });

  await until(async () => (await app.sql("select count(*)::int n from runs where status = 'done'"))[0].n === 3);
  await store.flush();
  const [made] = await app.sql("select name, label from bots where id = $1", [botId]);
  assert.deepEqual({ ...made }, { name: "Lume", label: "Código" });
  const msgs = await app.sql("select author_kind, kind, body, status from messages order by created_at");
  assert.deepEqual(msgs.map((m) => `${m.author_kind}:${m.kind}`),
    ["bot:text", "bot:question", "user:text", "bot:text", "bot:question", "user:text", "bot:text", "bot:connector_card", "bot:question"]);
  assert.equal(msgs.at(-3).body, "Fechado, pode me chamar de Lume.");
  assert.equal(msgs.at(-1).status, "done");
  const [computer] = await app.sql("select status, name from computers");
  assert.equal(computer.status, "awake");
  await store.close();
});

test("streaming text is coalesced into few writes", async () => {
  const pg = await database(); const bus = new Bus();
  const daemon = new FakeClient(pg, bus, USER);
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  const [{ create_bot: botId }] = await daemon.sql("select create_bot()");
  const [{ conversation_id }] = await daemon.sql("select conversation_id from conversation_bots");
  const before = daemon.writes;
  const m = store.insert("messages", { conversation_id, author_kind: "bot", author_bot_id: botId, kind: "text", body: "", payload: {}, status: "streaming", client_id: null } as never);
  for (let i = 0; i < 200; i++) store.update("messages", m.id, { body: "x".repeat(i) });
  store.update("messages", m.id, { status: "done" });
  await store.flush();
  const [row] = await daemon.sql("select body, status from messages where id = $1", [m.id]);
  assert.equal(row.body.length, 199); assert.equal(row.status, "done");
  assert.ok(daemon.writes - before <= 3, `expected ≤3 writes, got ${daemon.writes - before}`);
  await store.close();
});

test("heartbeat keeps the computer's last_seen_at fresh", async () => {
  const pg = await database(); const bus = new Bus();
  const daemon = new FakeClient(pg, bus, USER);
  const store = await SupabaseStore.open(daemon as never, USER, "test", () => ({ model: "scripted", engines: [] }), 50);
  const [first] = await daemon.sql("select last_seen_at from computers");
  await new Promise((r) => setTimeout(r, 400));
  const [later] = await daemon.sql("select last_seen_at, model from computers");
  assert.ok(new Date(later.last_seen_at) > new Date(first.last_seen_at), "heartbeat must update last_seen_at");
  assert.equal(later.model, "scripted");
  await store.close();
});

test("fuso: a conta passa a ter o fuso do Mac (antes, todo mundo ficava em São Paulo)", async () => {
  const pg = await database(); const bus = new Bus();
  const daemon = new FakeClient(pg, bus, USER);
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  assert.equal(store.settings().timezone, "America/Sao_Paulo");
  await store.syncTimezone("Europe/Lisbon");
  const [row] = await daemon.sql("select timezone from user_settings where user_id = $1", [USER]);
  assert.equal(row.timezone, "Europe/Lisbon");
  assert.equal(store.settings().timezone, "Europe/Lisbon", "as rotinas que os Bots criam já usam o fuso novo");
  await store.close();
});

test("cidade: o computador guarda só cidade, país e coordenadas, e apaga quando a pessoa desliga", async () => {
  const pg = await database(); const bus = new Bus();
  const daemon = new FakeClient(pg, bus, USER);
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  assert.notEqual(store.settings().share_city, false, "ligado por padrão");
  await store.saveLocation({ city: "Curitiba", region: "Paraná", country: "BR", lat: -25.4, lng: -49.3 });
  const [on] = await daemon.sql("select city, region, country, lat::float8 lat, lng::float8 lng, located_at from computers where id = $1", [store.computerId]);
  assert.deepEqual({ ...on, located_at: !!on.located_at }, { city: "Curitiba", region: "Paraná", country: "BR", lat: -25.4, lng: -49.3, located_at: true });
  await store.saveLocation(null);
  const [off] = await daemon.sql("select city, country, lat, located_at from computers where id = $1", [store.computerId]);
  assert.deepEqual(off, { city: null, country: null, lat: null, located_at: null });
  await store.close();
});

test("Supabase mode groups: members load even without Realtime, and a Bot's @mention wakes the other", async () => {
  const pg = await database(); const bus = new Bus();
  const app = new FakeClient(pg, bus, USER), daemon = new FakeClient(pg, bus, USER);
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  // Each Bot answers from its own script (found by name in the system prompt).
  const scripts: Record<string, unknown[][]> = { Orion: [say("@Vega pode revisar?")], Vega: [say("Revisado.")] };
  const next: Record<string, number> = {};
  const team = new MockLanguageModelV4({
    doStream: async (opts: any) => {
      const name = /You are "([^"]+)"/.exec(String(opts.prompt.find((p: any) => p.role === "system")?.content))?.[1] ?? "?";
      const steps = scripts[name] ?? []; const i = next[name] = (next[name] ?? -1) + 1;
      return { stream: simulateReadableStream({ chunks: (steps[i] ?? say("fim")) as never[], chunkDelayInMs: 1 }) };
    },
  });
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-sb-")), modelOverride: team, ackDelayMs: 60_000 });
  agent.start();

  const ids: string[] = [];
  for (const n of ["Orion", "Vega"]) ids.push((await app.sql("select create_bot($1)", [n]))[0].create_bot);
  await app.sql("update runs set status = 'cancelled'"); // skip the introductions
  // Made by the app through an RPC: no Realtime events for the conversation or its members.
  const [{ create_group: g }] = await app.sql("select create_group('Estúdio', $1)", [ids]);
  await app.rpc("send_message", { p_conversation: g, p_body: "@Orion escreve algo", p_client_id: null, p_payload: {} });
  bus.emit({ table: "runs", eventType: "INSERT", new: (await app.sql("select * from runs where status = 'queued'"))[0] });

  await until(async () => (await app.sql("select count(*)::int n from messages where conversation_id = $1 and author_kind = 'bot'", [g]))[0].n === 2);
  await store.flush();
  const said = await app.sql("select b.name, m.body from messages m join bots b on b.id = m.author_bot_id where m.conversation_id = $1 order by m.created_at", [g]);
  assert.deepEqual(said.map((r) => `${r.name}: ${r.body}`), ["Orion: @Vega pode revisar?", "Vega: Revisado."]);
  await store.close();
});

test("Supabase mode routines: a due routine's history row is accepted by the database (BUG-018)", async () => {
  const pg = await database(); const bus = new Bus();
  const app = new FakeClient(pg, bus, USER), daemon = new FakeClient(pg, bus, USER);
  await app.sql("select create_bot()");
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  const bot = store.all("bots")[0];
  assert.match(createRoutine(store, bot, { name: "Hora", cron: "*/5 * * * *", instructions: "Diga a hora." }), /created/);
  await store.flush();
  const scheduler = new RoutineScheduler(store, (botId, conversationId, trigger, routineId) => store.insert("runs", {
    bot_id: botId, conversation_id: conversationId, trigger_message_id: trigger?.id ?? null, routine_id: routineId,
    model: "x", status: "queued", intro: false, error: null, started_at: null, finished_at: null,
  } as never) as Run);
  const routine = store.all("routines")[0];
  scheduler.tick(new Date(new Date(routine.next_run_at!).getTime() + 1000));
  await store.flush();
  const rows = await app.sql("select status, run_id is not null as linked from routine_runs");
  assert.deepEqual(rows, [{ status: "running", linked: true }]);
  const runs = await app.sql("select routine_id from runs where routine_id is not null");
  assert.deepEqual(runs.map((r) => r.routine_id), [routine.id]);
  await store.close();
});

test("end-to-end encryption: the database only sees sealed text; botd reads and answers; old rows get sealed", async () => {
  const pg = await database(); const bus = new Bus();
  const app = new FakeClient(pg, bus, USER), daemon = new FakeClient(pg, bus, USER);
  const key = newKey();
  const [{ create_bot: botId }] = await app.sql("select create_bot('Orion')");
  await app.sql("update runs set status = 'cancelled'"); // skip the introduction
  const [{ conversation_id: conv }] = await app.sql("select conversation_id from conversation_bots");
  await app.sql("update bots set description = 'rascunho antigo' where id = $1", [botId]);
  await app.sql("update runs set status = 'cancelled'");
  // Turning it on: the app stores the key's proof.
  await app.sql("insert into e2e_keys (user_id, check_value) values ($1, $2)", [USER, seal(key, CHECK_TEXT)]);

  let prompt = "";
  const m = new MockLanguageModelV4({ doStream: async (opts: any) => {
    prompt = JSON.stringify(opts.prompt);
    return { stream: simulateReadableStream({ chunks: say("resposta secreta") as never[], chunkDelayInMs: 1 }) };
  } });
  const store = await SupabaseStore.open(daemon as never, USER, "test", undefined, undefined, key);
  assert.ok(store.encrypted);
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-sb-")), modelOverride: m, ackDelayMs: 60_000 });
  agent.start();

  await app.rpc("send_message", { p_conversation: conv, p_body: seal(key, "pergunta secreta"), p_client_id: null, p_payload: {}, p_mentions: null });
  bus.emit({ table: "runs", eventType: "INSERT", new: (await app.sql("select * from runs where status = 'queued'"))[0] });
  await until(async () => (await app.sql("select count(*)::int n from runs where status = 'done'"))[0].n === 1);
  await store.flush();
  assert.match(prompt, /pergunta secreta/, "the Bot read the message");
  assert.ok(store.all("messages").some((x) => x.body === "resposta secreta"), "botd keeps it readable for itself");

  const fresh = await app.sql("select body from messages where author_kind = 'bot' and body <> ''");
  assert.ok(fresh.length >= 1 && fresh.every((r) => r.body.startsWith("e1:")), "botd writes its answers sealed, not only when sealing history");
  const [plainBefore] = await app.sql("select description from bots where id = $1", [botId]);
  assert.equal(plainBefore.description, "rascunho antigo", "older rows are still readable before sealing history");
  await store.sealHistory(() => {});
  const dump = JSON.stringify(await app.sql("select body, payload from messages")) + JSON.stringify(await app.sql("select title, draft from conversations")) + JSON.stringify(await app.sql("select description from bots"));
  for (const word of ["secreta", "rascunho"]) assert.ok(!dump.includes(word), `"${word}" must not be readable in the database`);
  const bodies = await app.sql("select body from messages where body <> ''");
  assert.ok(bodies.length >= 2 && bodies.every((r) => r.body.startsWith("e1:")));

  // A key that isn't the account's is never used.
  const other = await SupabaseStore.open(new FakeClient(pg, bus, USER) as never, USER, "test", undefined, undefined, newKey());
  assert.equal(other.encrypted, false);
  await other.close(); await store.close();
});

test("Bots na nuvem: off, the cloud copy only stands by; on, it answers with the Mac's botd still up (which gets nothing); off again, it hands back", async () => {
  const pg = await database(); const bus = new Bus();
  const macClient = new FakeClient(pg, bus, USER), cloudClient = new FakeClient(pg, bus, USER);
  await macClient.sql("insert into user_settings (user_id) values ($1) on conflict do nothing", [USER]);
  const mac = await SupabaseStore.open(macClient as never, USER, "test");
  let took = false;
  const waiting = waitForLease(cloudClient as never, USER, "test", { pollMs: 20 }).then((l) => { took = true; return l; });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(took, false, "with the option off the cloud copy only stands by");

  // Turned on: the cloud takes the account though the Mac's botd is up and heartbeating.
  await macClient.sql("update user_settings set cloud_standby = true");
  const lease = await waiting;
  assert.equal(lease.state, "active");
  const cloud = await SupabaseStore.open(cloudClient as never, USER, "test", undefined, undefined, null, "cloud");
  const [{ create_bot: botId }] = await macClient.sql("select create_bot()");
  await macClient.sql("update runs set status = 'cancelled'");
  const [{ conversation_id }] = await macClient.sql("select conversation_id from conversation_bots where bot_id = $1", [botId]);
  await macClient.sql("select send_message($1, 'oi')", [conversation_id]);
  assert.equal(await mac.claimNext(), null, "the Mac's botd gets nothing while the cloud has the account");
  const run = await cloud.claimNext();
  assert.equal(run?.bot_id, botId);

  // Turned off: the cloud copy's next round says hand back; it takes nothing new, the Mac answers.
  await macClient.sql("update user_settings set cloud_standby = false");
  assert.equal(await lease.tick(), "draining");
  assert.equal(lease.reason, "cloud_off");
  await macClient.sql("update runs set status = 'done', finished_at = now()");
  await macClient.sql("select send_message($1, 'de novo')", [conversation_id]);
  assert.equal(await cloud.claimNext(), null);
  assert.equal((await mac.claimNext())?.bot_id, botId);
  await cloud.close(); await mac.close();
});

test("Bots na nuvem on the Mac: it stands by while the option is on, sending the hand-off, and comes back once the cloud lets go", async () => {
  const pg = await database(); const bus = new Bus();
  const macClient = new FakeClient(pg, bus, USER);
  await macClient.sql("insert into user_settings (user_id, cloud_standby) values ($1, true) on conflict (user_id) do update set cloud_standby = true", [USER]);
  let rounds = 0, back: boolean | null = null;
  const p = waitWhileCloudOn(macClient as never, async () => { rounds++; }, { pollMs: 20, handBackMs: 2_000 }).then((b) => { back = b; });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(back, null, "stands by");
  assert.ok(rounds >= 2, "sends the hand-off while it waits");
  await macClient.sql("update user_settings set cloud_standby = false");
  await p;
  assert.equal(back, true, "coming back from the cloud");
  // Off from the start: straight through.
  assert.equal(await waitWhileCloudOn(macClient as never, async () => {}, { pollMs: 20 }), false);
});

test("Bots na nuvem turned on while the Mac works: the hand-off at once, no new work, and it stops only after the running turn", async () => {
  let on = false, working = true, claiming = true, stopped = false, handedOff = 0;
  watchCloudTurnOn(() => on, { turnedOn: async () => { handedOff++; }, stopClaiming: () => { claiming = false; }, working: () => working, stop: () => { stopped = true; }, pollMs: 10 });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(handedOff, 0);
  on = true;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(handedOff, 1);
  assert.equal(claiming, false);
  await new Promise((r) => setTimeout(r, 2_100));
  assert.equal(stopped, false, "a turn still running finishes first");
  working = false;
  await new Promise((r) => setTimeout(r, 2_100));
  assert.equal(stopped, true);
});

test("a Bot of Ana's in Alex's group answers from Ana's computer, as Alex's row, without writing anything else of his", async () => {
  const ANA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const pg = new PGlite({ extensions: { pgcrypto, pg_trgm } });
  await pg.exec(`create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz default now(), raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin; create role authenticated nologin; create publication supabase_realtime; create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    create schema realtime; create table realtime.messages (id bigserial primary key, topic text, payload jsonb);
    alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
    create schema extensions;
    insert into auth.users (id, email) values ('${USER}', 'pedro@example.test'), ('${ANA}', 'ana@example.test');`);
  for (const f of readdirSync(MIGRATIONS).sort()) await pg.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  await pg.exec(`grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated;
    grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated;`);
  const bus = new Bus();
  const pedro = new FakeClient(pg, bus, USER), ana = new FakeClient(pg, bus, ANA), anaDaemon = new FakeClient(pg, bus, ANA);
  for (const [c, u] of [[pedro, USER], [ana, ANA]] as const) await c.sql("insert into user_settings (user_id) values ($1) on conflict do nothing", [u]);
  const [{ create_bot: his }] = await pedro.sql("select create_bot()");
  const [{ create_bot: hers }] = await ana.sql("select create_bot()");
  await pedro.sql("update runs set status = 'cancelled'"); await ana.sql("update runs set status = 'cancelled'");
  await ana.sql("update bots set name = 'Lupa' where id = $1", [hers]);
  const [{ id: conv }] = await pedro.sql("insert into conversations (user_id, kind, title) values ($1, 'group', 'Lançamento') returning id", [USER]);
  await pedro.sql("insert into conversation_bots (user_id, conversation_id, bot_id) values ($1, $2, $3)", [USER, conv, his]);
  await pedro.sql("select share_group($1, 'Alex')", [conv]);
  const [{ create_invite: code }] = await pedro.sql("select create_invite($1)", [conv]);
  await ana.sql("select join_group($1, 'Ana')", [code]);
  await pedro.sql("select set_member_role($1, $2, 'admin')", [conv, ANA]);
  await ana.sql("select add_group_bots($1, $2)", [conv, [hers]]);

  const store = await SupabaseStore.open(anaDaemon as never, ANA, "test");
  assert.equal(store.sharedGroup(conv)?.visiting, true, "Ana's botd visits Alex's group");
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-visit-")), modelOverride: model([say("Oi, Alex! Aqui é a Lupa."), say("Oi, Alex! Aqui é a Lupa.")]) });
  agent.start();

  const sent = await pedro.rpc("send_message", { p_conversation: conv, p_body: "@Lupa, me acha três cursos parecidos?" });
  assert.equal(sent.error, null);
  const [run] = await ana.sql("select * from runs where conversation_id = $1 and user_id = $2", [conv, ANA]);
  assert.ok(run, "the run is Ana's, on her computer");
  assert.equal((await pedro.sql("select count(*)::int n from runs where conversation_id = $1 and status = 'queued' and user_id = $2", [conv, USER]))[0].n, 0, "named Lupa: Alex's Bot sleeps");
  bus.emit({ table: "runs", eventType: "INSERT", new: run });

  await until(async () => (await pedro.sql("select count(*)::int n from messages where conversation_id = $1 and author_bot_id = $2 and status = 'done'", [conv, hers]))[0].n === 1, 8000);
  await store.flush();
  const [reply] = await pedro.sql("select user_id, body from messages where conversation_id = $1 and author_bot_id = $2", [conv, hers]);
  assert.equal(reply.user_id, USER, "a row of Alex's group");
  assert.match(reply.body, /Lupa/);
  assert.equal((await ana.sql("select status from runs where id = $1", [run.id]))[0].status, "done", "Ana's run, finished by her botd");
});

test("settings are read whole only when updated_at moves: every 15 s it's just the stamp (0.8 GB of egress a day, 28/10)", async () => {
  const pg = await database(); const bus = new Bus();
  const app = new FakeClient(pg, bus, USER), daemon = new FakeClient(pg, bus, USER);
  await app.sql("insert into user_settings (user_id, display_name) values ($1, 'Alex') on conflict do nothing", [USER]);
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  const reads: string[] = [];
  const from = daemon.from.bind(daemon);
  (daemon as any).from = (table: string) => {
    const b = from(table); const select = b.select;
    b.select = (cols?: string) => { if (table === "user_settings") reads.push(cols ?? "*"); return select(cols); };
    return b;
  };
  await store.refreshSettings();
  assert.deepEqual(reads, ["updated_at"], "nothing changed: only the stamp");
  await app.sql("update user_settings set display_name = 'Alex A.', auto_review_rules = $2 where user_id = $1", [USER, JSON.stringify({ allow: ["x".repeat(1000)], ask: [] })]);
  await store.refreshSettings();
  assert.equal(reads.length, 3, "the stamp moved: the settings came whole");
  assert.ok(reads[2].includes("auto_review_rules") && !reads[2].includes("avatar_url"));
  assert.equal(store.settings().display_name, "Alex A.");
  assert.equal((store.settings() as Record<string, unknown>).updated_at, undefined, "the stamp stays out of the settings");
  await store.refreshSettings();
  assert.equal(reads.length, 4, "and back to the stamp alone");
  store.close();
});

test("Realtime listens only to the tables botd uses, not to every computer's heartbeat; a database that refuses the list gets the whole schema", async () => {
  const pg = await database(); const bus = new Bus();
  const daemon = new FakeClient(pg, bus, USER);
  const filters: Array<{ table?: string }> = [];
  let refuse = true;
  (daemon as any).channel = () => {
    const ch: any = {
      on(_e: string, f: { table?: string }, h: (p: unknown) => void) { filters.push(f); bus.handlers.push(h); return ch; },
      subscribe(cb?: (s: string, e?: Error) => void) {
        const byTable = filters.at(-1)?.table !== undefined;
        setTimeout(() => (byTable && refuse ? cb?.("CHANNEL_ERROR", new Error("Unable to subscribe to changes with given parameters")) : cb?.("SUBSCRIBED")), 1);
        return ch;
      },
    }; return ch;
  };
  const store = await SupabaseStore.open(daemon as never, USER, "test");
  const tables = filters.map((f) => f.table);
  assert.ok(tables.includes("messages") && tables.includes("conversation_bots") && tables.includes("group_keys"));
  assert.ok(!tables.includes("computers") && !tables.includes("page_versions"));
  await until(() => filters.some((f) => f.table === undefined));
  assert.equal(filters.filter((f) => f.table === undefined).length, 1, "the whole schema, once, after the refusal");
  refuse = false;
  store.close();
});
