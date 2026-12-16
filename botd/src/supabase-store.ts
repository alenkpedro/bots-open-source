// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Supabase data layer. Reads come from an in-memory mirror (loaded once, then kept current by
// Realtime), so the agent loop stays synchronous. Writes apply to the mirror at once and go to
// Postgres through an ordered queue that merges repeated updates to one row (streaming text
// becomes a few writes, not one per token). botd signs in as the user: RLS covers it too.

import { barkConfig, sendBark } from "./bark.ts";
import { notification, oneTap } from "./push.ts";
import type { Place } from "./city.ts";
import { localWrites } from "./bolso/independent.ts";
import { seal, sealRow, openRow, sealBytes, openBytes, needsSealing, keyMatches, open, FIELDS, accountKeyPair, addGroupKey, openGroupKey, sealGroupKey, newKey, isSealed, isSealedJSON, PREFIX, type Key, type GroupKey } from "./e2e.ts";
import { ownerOnly } from "./shared-groups.ts";
import { randomUUID } from "node:crypto";

/** "bot/1234-Fatura do banco.xlsx" → "bot/<random>.xlsx": a stored file's path without its name. */
export function nameless(path: string): string {
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const dot = path.lastIndexOf(".");
  const ext = dot > slash && path.length - dot <= 8 ? path.slice(dot).toLowerCase() : "";
  return `${dir}${randomUUID()}${ext}`;
}
import { hostname } from "node:os";
import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";
import { routeToThread, now, type DataLayer, type Change, type TableName, type Tables, type Settings, type Run, type Conversation, type SharedGroup, type GroupPerson, type Approval, type Bot } from "./store.ts";

/** What botd reports about this Mac: the default engine and every engine available. */
import type { Limits } from "./limits.ts";
export type EngineInfo = { model: string; engines: Array<{ id: string; kind: string; label: string; ready?: boolean; setup?: string; models?: Array<{ id: string; label: string }>; accounts?: Array<{ id: string; label: string; ready: boolean }>; update?: { current: string; latest: string }; limits?: Limits[] }> };

const MIRRORED: TableName[] = ["bots", "conversations", "messages", "questions", "approvals", "runs", "files", "memories", "reactions", "routines", "routine_runs", "connectors", "skills", "team_items", "pages"];
/** What botd listens to on Realtime: the mirrored tables, the Bots in each conversation and the groups. */
const LIVE_TABLES: string[] = [...MIRRORED, "conversation_bots", "conversation_members", "group_keys", "group_settings"];
const HAS_UPDATED_AT = new Set<TableName>(["bots", "conversations", "messages", "memories", "routines", "connectors", "skills", "team_items", "pages"]);
/** Tables from newer migrations: missing ones (migration not run yet) load as empty instead of stopping botd. */
const OPTIONAL = new Set<TableName>(["team_items", "pages"]);
const WRITE_DELAY_MS = 120;
const HEARTBEAT_MS = 30_000;
/** The newest rows of each table kept in the mirror, read a page at a time at start. */
const LOAD_MAX: Partial<Record<TableName, number>> = { messages: 2000, runs: 500, pages: 300 };
const LOAD_PAGE = 250;
const LOAD_TRIES = 5;
/** The user_settings columns botd reads. Never "*": the profile photo (avatar_url, a data: image of up to
 *  400 KB) would come along on every refresh, every 15 s, on every computer: 15 GB of egress in 9 days. */
const SETTINGS_COLUMNS = ["timezone", "language", "default_model", "onboarding_done", "local_execution", "auto_review_rules",
  "display_name", "bots_paused", "primary_bot_id", "cloud_standby", "direct_mode", "share_city"];
/** updated_at as text: PostgREST sends it as text already; a driver may hand over a Date. */
const stampText = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
/** Even with updated_at unchanged, the settings are read whole this often (in case a write didn't bump it). */
const SETTINGS_REREAD_MS = 10 * 60_000;

/**
 * A failure of the network or the database, not of botd's code (a dropped connection, a query cut
 * off by the database's time limit, a 5xx): starting again later fixes it. main.ts doesn't count
 * these against an agent update (boot.mjs set a good update aside after three of them).
 */
export class RemoteError extends Error {
  readonly transient: boolean;
  constructor(message: string, transient: boolean) { super(message); this.transient = transient; }
}
export function isTransient(message: string): boolean {
  return /statement timeout|canceling statement|fetch failed|network|socket|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|timed? ?out|\b50[234]\b|bad gateway|service unavailable|upstream|connection (terminated|refused|reset)|too many connections/i.test(message);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type ComputerKind = "host" | "cloud";

/** This computer's row in `computers` (one per kind per account): found and refreshed, or made. Its id. */
export async function registerComputerRow(client: SupabaseClient, userId: string, kind: ComputerKind, fields: Record<string, unknown>): Promise<string> {
  const row = { status: "awake", last_seen_at: new Date().toISOString(), ...fields };
  const { data: existing, error: lookupError } = await client.from("computers").select("id").eq("kind", kind).maybeSingle();
  if (lookupError) throw new RemoteError(`register computer: ${lookupError.message}`, isTransient(lookupError.message));
  if (existing) {
    const { error } = await client.from("computers").update(row).eq("id", existing.id);
    if (error) throw new RemoteError(`register computer: ${error.message}`, isTransient(error.message));
    return existing.id as string;
  }
  const { data, error } = await client.from("computers").insert({ user_id: userId, kind, ...row }).select("id").single();
  if (error) throw new RemoteError(`register computer: ${error.message}`, isTransient(error.message));
  return data.id as string;
}

type Op =
  | { kind: "insert"; table: TableName; id: string; row: Record<string, unknown> }
  | { kind: "update"; table: TableName; id: string; patch: Record<string, unknown> }
  | { kind: "delete"; table: TableName; id: string };

export class SupabaseStore implements DataLayer {
  private data = Object.fromEntries(MIRRORED.map((t) => [t, []])) as unknown as Tables;
  private userSettings: Settings = { timezone: "America/Sao_Paulo", language: "pt-BR", default_model: "auto", onboarding_done: false };
  private listeners = new Set<(c: Change) => void>();
  private queue: Op[] = [];
  private inFlight = new Map<string, number>(); // "table:id" → writes not yet confirmed
  private members = new Map<string, Set<string>>(); // conversation_id → bot ids (conversation_bots)
  private draining = false;
  private channel: RealtimeChannel | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private client: SupabaseClient;
  readonly userId: string;
  computerId: string | null = null;
  /** This Mac ("host"), or the account's standby copy in the cloud ("cloud", Bots na nuvem). */
  kind: ComputerKind = "host";
  /** The cloud copy gave the account back to the Mac: it finishes what it has and takes nothing new. */
  private noNewWork = false;
  stopClaiming() { this.noNewWork = true; }

  /** The account's encryption key on this Mac (null: encryption is off, everything as before). */
  private key: Key | null = null;
  /** Groups with colleagues (migration 49) that are yours, and the key each one is sealed with. */
  private groups = new Map<string, SharedGroup>();
  private groupKeys = new Map<string, GroupKey>();
  /** Other people's groups with Bots of yours in them (migration 53): their rows are read, never written,
   *  except a visiting Bot's own messages, through guest_bot_say / _edit / _unsay. */
  private visiting = new Map<string, SharedGroup>();
  /** The other Bots of those groups (and of yours, a colleague's): only for their names and faces. */
  private foreignBots = new Map<string, Bot>();
  /** Messages a visiting Bot of yours wrote, by id: their changes go through guest_bot_edit. */
  private guestMessages = new Set<string>();
  constructor(client: SupabaseClient, userId: string, key: Key | null = null) { this.client = client; this.userId = userId; this.key = key; }

  /** Load the mirror, start Realtime, register this Mac as the computer. */
  /** Sends over REST, so no socket is held per call. */
  async functionFetch(name: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    // functions.invoke reads the whole answer first; the cloud voice has to stream (a call plays as it comes).
    const { data: { session } } = await this.client.auth.getSession();
    const { supabaseUrl: url, supabaseKey: key } = this.client as unknown as { supabaseUrl: string; supabaseKey: string };
    return fetch(`${url.replace(/\/$/, "")}/functions/v1/${name}`, {
      method: "POST", body: JSON.stringify(body), signal,
      headers: { authorization: `Bearer ${session?.access_token ?? key}`, apikey: key, "content-type": "application/json" },
    });
  }

  async broadcast(channel: string, event: string, payload: unknown) {
    const ch = this.client.channel(channel);
    const r = await ch.httpSend(event, payload);
    if (!r.success) console.error(`broadcast ${channel}: ${r.error}`);
    await this.client.removeChannel(ch);
  }

  /** The app's own broadcasts reach botd on "<topic>:<user id>". */
  listenBroadcast(topic: string, event: string, fn: (payload: Record<string, unknown>) => void) {
    this.client.channel(`${topic}:${this.userId}`)
      .on("broadcast", { event }, (m) => fn((m.payload ?? {}) as Record<string, unknown>))
      .subscribe();
  }

  privateChannel(topic: string, onEvent: (event: string, payload: Record<string, unknown>) => void) {
    const ch = this.client.channel(`${topic}:${this.userId}`, { config: { private: true, broadcast: { self: false } } });
    ch.on("broadcast", { event: "*" }, (m) => onEvent(String(m.event), (m.payload ?? {}) as Record<string, unknown>));
    ch.subscribe((status) => { if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") console.error(`${topic} channel: ${status}`); });
    return { send: (event: string, payload: Record<string, unknown>) => ch.send({ type: "broadcast", event, payload }) };
  }

  async upload(path: string, bytes: Uint8Array, mime: string, conversationId?: string | null): Promise<string | null> {
    // A group with colleagues: its own folder, which its members read, sealed with its key.
    const group = conversationId && this.groups.has(conversationId) ? conversationId : null;
    const key = group ? this.groupKeys.get(group) ?? null : this.writeKey;
    // Encrypted, the path says nothing either: the folder and a random name, the extension at most.
    const full = `${group ? `groups/${group}/` : ""}${this.userId}/${key ? nameless(path) : path}`;
    const body = key ? sealBytes(key, bytes) : bytes;
    const { error } = await this.client.storage.from("uploads").upload(full, body, { contentType: key ? "application/octet-stream" : mime, upsert: true });
    if (error) { console.error(`upload ${path}: ${error.message}`); return null; }
    return full;
  }

  async removeUpload(storagePath: string): Promise<void> {
    const n = Number(/\.parts-(\d+)$/.exec(storagePath)?.[1] ?? 0);
    const paths = n > 0 ? Array.from({ length: n }, (_, i) => `${storagePath}/${i}`) : [storagePath];
    const { error } = await this.client.storage.from("uploads").remove(paths);
    if (error) console.error(`removing ${storagePath}: ${error.message}`);
  }

  async download(storagePath: string): Promise<Uint8Array | null> {
    // A big file from the iPhone comes in pieces, each sealed on its own: "<path>.parts-N/0", "/1"…
    const n = Number(/\.parts-(\d+)$/.exec(storagePath)?.[1] ?? 0);
    const paths = n > 0 ? Array.from({ length: n }, (_, i) => `${storagePath}/${i}`) : [storagePath];
    const pieces: Uint8Array[] = [];
    for (const p of paths) {
      const { data, error } = await this.client.storage.from("uploads").download(p);
      if (error || !data) return null;
      const plain = openBytes(this.key, new Uint8Array(await data.arrayBuffer()));
      if (!plain) return null;
      pieces.push(plain);
    }
    return pieces.length === 1 ? pieces[0] : Buffer.concat(pieces);
  }

  static async open(client: SupabaseClient, userId: string, version: string, info: () => EngineInfo = () => ({ model: "auto", engines: [] }), heartbeatMs = HEARTBEAT_MS, key: Key | null = null, kind: ComputerKind = "host") {
    const s = new SupabaseStore(client, userId, key);
    s.kind = kind;
    await s.checkKey();
    await s.load();
    s.listen();
    await s.registerComputer(version, info, heartbeatMs);
    await s.recoverInterrupted();
    s.startPush();
    return s;
  }

  /**
   * Push to your locked iPhone: when a Bot finishes a reply, asks or needs an approval, the
   * "push" Edge Function sends it through APNs (supabase/functions/push). Off until that
   * function is deployed; checked once at start.
   */
  private startPush() {
    const since = Date.now();
    const pushed = new Set<string>();
    if (!this.client.functions) return; // test doubles
    // Apple's push when the "push" function is deployed and set up; Bark (bark.ts) when it isn't,
    // or when it reached no iPhone (an unsigned app has no push token): never both.
    let apns = false;
    void this.client.functions.invoke("push", { body: { ping: true } })
      .then(({ data, error }) => { apns = !error && (data as { configured?: boolean } | null)?.configured !== false; }).catch(() => {});
    // Notices only where you are (like Grok's): while the Mac app says you're using the Mac, it shows
    // them there, and the iPhone's push and Bark stay quiet.
    let macInUse = 0, phoneInUse = 0;
    this.listenBroadcast("presence", "active", (p) => { if (p.device === "mac") macInUse = Date.now(); if (p.device === "ios") phoneInUse = Date.now(); });
    // The app went to the background (or the iPhone locked): notices go to it again right away.
    this.listenBroadcast("presence", "inactive", (p) => { if (p.device === "ios") phoneInUse = 0; });
    this.subscribe((c) => {
      if (c.table !== "messages" || c.op !== "upsert") return;
      const m = c.row as Record<string, any>;
      if (m.author_kind !== "bot" || m.status !== "done" || !String(m.body ?? "").trim()) return;
      if (!["text", "question", "approval", "draft", "voice"].includes(m.kind) || m.payload?.ack || m.payload?.steps || pushed.has(m.id)) return;
      if (Date.parse(m.created_at) < since) return;
      // A Bot whose notices you turned off in its profile: no push, no Bark.
      if (m.author_bot_id && (this.settings().auto_review_rules?.muted_bots ?? []).includes(m.author_bot_id)) return;
      const conv = this.get("conversations", m.conversation_id);
      if (conv?.kind === "pair") return; // Bots talking to each other: not for your lock screen
      // Nor a Bot answering another Bot in a group (its run was started by that Bot): only what's for you.
      if (["text", "voice"].includes(m.kind)) {
        const run = this.all("runs").filter((r) => r.bot_id === m.author_bot_id && r.conversation_id === m.conversation_id && r.created_at <= m.created_at)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        const trigger = run?.trigger_message_id ? this.get("messages", run.trigger_message_id) : undefined;
        if (trigger?.author_kind === "bot" && trigger.author_bot_id !== m.author_bot_id) return;
        // A question about the screen (Atalhos): the shortcut shows the answer itself while it waits (45 s).
        if (trigger?.payload?.screen && Date.now() - Date.parse(trigger.created_at) < 40_000) return;
      }
      // An approval only once its card is linked, and only when it waits on you: the ones the
      // auto-review let through show in the chat as already approved, nothing to answer.
      if (m.kind === "approval" && (this.get("approvals", m.payload?.approval_id) as { status?: string } | undefined)?.status !== "pending") return;
      if (Date.now() - macInUse < 90_000) return;
      // The Bots app open on the iPhone: it shows its own banner, so no Bark (or push) on top of it.
      if (Date.now() - phoneInUse < 45_000) return;
      pushed.add(m.id);
      const bark = () => {
        if (!barkConfig()) return;
        // One notice per reply: a Bot that's still working will say more; wait for its last bubble.
        setTimeout(() => {
          const later = this.all("messages").some((x) => x.conversation_id === m.conversation_id && x.author_bot_id === m.author_bot_id && x.kind === "text" && x.created_at > m.created_at);
          if (later && m.kind === "text") return;
          const bot = m.author_bot_id ? this.get("bots", m.author_bot_id) : undefined;
          void sendBark({ botName: bot?.name ?? "Bot", kind: m.kind, body: String(m.body), conversationId: m.conversation_id, botId: m.author_bot_id });
        }, m.kind === "text" ? 4_000 : 0);
      };
      if (!apns) return bark();
      // The notification is written here (push.ts): the central point has no messages, only signs it for Apple.
      // message_id stays for the server's old push function, which reads the message itself.
      const approval = m.kind === "approval" ? this.get("approvals", m.payload?.approval_id) as { id: string; kind?: string; summary?: string; payload?: Record<string, unknown> } | undefined : undefined;
      const bot = m.author_bot_id ? this.get("bots", m.author_bot_id) : undefined;
      const notice = notification({ id: m.id, conversation_id: m.conversation_id, kind: m.kind, body: String(m.body), author_bot_id: m.author_bot_id,
        approval_id: approval?.id ?? null, one_tap: approval ? oneTap(approval, String(m.body)) : false }, bot?.name ?? "Bot");
      void this.flush().then(() => this.client.functions.invoke("push", { body: { message_id: m.id, notification: notice } }))
        .then(({ data }) => {
          const d = data as { sent?: number; gone?: string[] } | null;
          // iPhones Apple says are gone: their token leaves this account's devices (the central point already forgot them).
          if (d?.gone?.length) void this.client.from("devices").update({ apns_token: null }).in("apns_token", d.gone).then(() => {}, () => {});
          if (!d?.sent) bark();
        })
        .catch(() => bark());
    });
  }

  // ── DataLayer ──────────────────────────────────────────────

  subscribe(fn: (c: Change) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  settings() { return this.userSettings; }
  /** Every 15 s only updated_at is read (the database bumps it on every change); the settings themselves only when
   *  it moved. They came whole each time, and auto_review_rules alone can be 64 KB: 0.8 GB of egress a day. */
  async refreshSettings() {
    if (this.settingsStamp && Date.now() - this.settingsReadAt < SETTINGS_REREAD_MS) {
      const { data, error } = await this.client.from("user_settings").select("updated_at").maybeSingle();
      const stamp = (data as { updated_at?: unknown } | null)?.updated_at;
      if (!error && stamp != null && stampText(stamp) === this.settingsStamp) return;
    }
    const data = await this.readSettings();
    if (data) Object.assign(this.userSettings, data);
  }
  /** A column from a migration not run yet (share_city before 60) is left out instead of failing the read. */
  private settingsColumns = [...SETTINGS_COLUMNS];
  private settingsStamp: string | null = null;
  private settingsReadAt = 0;
  private async readSettings(): Promise<Record<string, unknown> | null> {
    for (;;) {
      const { data, error } = await this.client.from("user_settings").select([...this.settingsColumns, "updated_at"].join(",")).maybeSingle();
      const missing = error?.message.match(/column user_settings\.(\w+) does not exist/)?.[1];
      if (!missing || !this.settingsColumns.includes(missing)) {
        if (error || !data) return null;
        const { updated_at, ...settings } = data as unknown as Record<string, unknown>;
        this.settingsStamp = updated_at == null ? null : stampText(updated_at);
        this.settingsReadAt = Date.now();
        return settings;
      }
      this.settingsColumns = this.settingsColumns.filter((c) => c !== missing);
    }
  }
  all<T extends TableName>(table: T): Tables[T] { return this.data[table]; }
  get<T extends TableName>(table: T, id: string) {
    const found = (this.data[table] as Array<{ id: string }>).find((r) => r.id === id) as Tables[T][number] | undefined;
    // Another account's Bot in a shared group: known by its name and face only (never in all("bots"), never run here).
    return found ?? (table === "bots" ? this.foreignBots.get(id) as Tables[T][number] | undefined : undefined);
  }

  insert<T extends TableName>(table: T, row: Omit<Tables[T][number], "id" | "created_at"> & { id?: string }): Tables[T][number] {
    const stamps = HAS_UPDATED_AT.has(table) ? { created_at: now(), updated_at: now() } : { created_at: now() };
    const full = routeToThread(table, { id: randomUUID(), ...stamps, ...row }) as Tables[T][number] & { id: string };
    // Another account's Bot (in a shared group) never runs here: its own computer wakes it, not this one.
    if (table === "runs" && this.foreignBots.has((full as unknown as Run).bot_id)) return full;
    (this.data[table] as unknown[]).push(full);
    if (table === "conversations") for (const b of (full as unknown as Conversation).bot_ids ?? []) this.link(full.id, b, true, false);
    this.emit({ table, op: "upsert", row: full as Change["row"] });
    this.write({ kind: "insert", table, id: full.id, row: { ...full, user_id: this.userId } });
    return full;
  }

  update<T extends TableName>(table: T, id: string, patch: Partial<Tables[T][number]>): Tables[T][number] {
    const row = this.get(table, id);
    if (!row) throw new Error(`${table} ${id} not in mirror`);
    const stamped = HAS_UPDATED_AT.has(table) ? { ...patch, updated_at: now() } : patch;
    Object.assign(row, stamped);
    this.emit({ table, op: "upsert", row: row as Change["row"] });
    const { bot_ids: _members, ...columns } = stamped as Record<string, unknown>; // not a column (conversation_bots)
    if (Object.keys(columns).length) this.write({ kind: "update", table, id, patch: columns });
    return row;
  }

  async updateWhere<T extends TableName>(table: T, id: string, match: Record<string, string | number>, patch: Partial<Tables[T][number]>): Promise<Tables[T][number] | null> {
    await this.flush(); // our own queued writes to this row first
    let q = this.client.from(table).update(sealRow(this.keyFor(table, this.get(table, id) as Record<string, unknown> | undefined), table, patch as Record<string, unknown>)).eq("id", id);
    for (const [k, v] of Object.entries(match)) q = q.eq(k, v);
    const { data, error } = await q.select("*");
    if (error) throw new Error(`update ${table} ${id}: ${error.message}`);
    if (data?.length) { this.upsertLocal(table, data[0] as Change["row"]); return this.get(table, id) ?? null; }
    // Nothing matched: someone changed it first. Their row into the mirror, so the Bot reads it next.
    const { data: now, error: readError } = await this.client.from(table).select("*").eq("id", id).maybeSingle();
    if (readError) throw new Error(`fetch ${table} ${id}: ${readError.message}`);
    if (now) this.upsertLocal(table, now as Change["row"]); else this.dropLocal(table, id);
    return null;
  }

  async addMember(conversationId: string, botId: string) {
    await this.flush();
    const { error } = await this.client.rpc("add_group_member", { p_conversation: conversationId, p_bot: botId });
    if (error) throw new Error(error.message);
    this.link(conversationId, botId, true);
  }

  async removeMember(conversationId: string, botId: string) {
    await this.flush();
    const { error } = await this.client.rpc("remove_group_member", { p_conversation: conversationId, p_bot: botId });
    if (error) throw new Error(error.message);
    this.link(conversationId, botId, false);
  }

  remove(table: TableName, id: string) {
    this.dropLocal(table, id);
    this.write({ kind: "delete", table, id });
  }

  async claimNext(): Promise<Run | null> {
    if (this.noNewWork) return null;
    await this.flush(); // our own pending writes (e.g. finishing the previous run) must land first
    const { data, error } = await this.client.rpc("claim_run", { p_computer: this.computerId });
    if (error) throw new Error(error.message);
    const run = (Array.isArray(data) ? data[0] : data) as Run | null;
    if (!run?.id) return null;
    // Realtime may not have delivered the rows this run points at yet: fetch what's missing.
    await this.ensure("bots", run.bot_id);
    await this.ensure("conversations", run.conversation_id);
    await this.refreshMembers(run.conversation_id); // a group made moments ago may not have its members via Realtime yet
    if (run.trigger_message_id) await this.ensure("messages", run.trigger_message_id);
    this.upsertLocal("runs", run as unknown as Change["row"]);
    return this.get("runs", run.id) as Run;
  }

  private async ensure(table: TableName, id: string) {
    if (this.get(table, id)) return;
    const { data, error } = await this.client.from(table).select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`fetch ${table} ${id}: ${error.message}`);
    if (table === "conversations") {
      const { data: links } = await this.client.from("conversation_bots").select("bot_id").eq("conversation_id", id);
      for (const l of links ?? []) this.link(id, l.bot_id, true, false);
    }
    if (data) this.upsertLocal(table, data as Change["row"]);
    if (table === "conversations") {
      // the conversation's history matters for the model, load it too
      const { data: msgs } = await this.client.from("messages").select("*").eq("conversation_id", id).order("created_at", { ascending: true }).limit(200);
      for (const m of msgs ?? []) if (!this.get("messages", m.id)) this.upsertLocal("messages", m as Change["row"]);
    }
  }

  // ── lifecycle ─────────────────────────────────────────────

  async flush() {
    while (this.queue.length || this.draining) await new Promise((r) => setTimeout(r, 20));
  }

  async close() {
    this.closing = true;
    if (this.rejoinTimer) { clearTimeout(this.rejoinTimer); this.rejoinTimer = null; }
    if (this.heartbeat) clearInterval(this.heartbeat);
    await this.flush();
    if (this.computerId) await this.client.from("computers").update({ status: "offline" }).eq("id", this.computerId);
    if (this.channel) await this.client.removeChannel(this.channel);
  }

  /** Backoff between tries of a start-up read (tests make it short). */
  static retryMs = 1_000;

  /**
   * One start-up read, tried again on a network or database hiccup (1, 2, 4, 8 s). The whole mirror
   * used to be one query per table, and the last 2000 messages at once ran into the database's
   * statement timeout: botd crashed on start, launchd started it again, and after three of those
   * boot.mjs set a good agent update aside.
   */
  private async retrying<T>(what: string, ask: (attempt: number) => PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let message: string;
      try {
        const { data, error } = await ask(attempt);
        if (!error) return data;
        message = error.message;
      } catch (e) { message = (e as Error).message ?? String(e); }
      const transient = isTransient(message);
      if (!transient || attempt >= LOAD_TRIES) throw new RemoteError(`${what}: ${message}`, transient);
      console.error(`${what}: ${message}; trying again (${attempt})`);
      await pause(SupabaseStore.retryMs * 2 ** (attempt - 1));
    }
  }

  /**
   * The newest `max` rows of a table: only this account's (the index on user_id, created_at does the
   * work instead of row-level security alone), a page at a time, smaller pages after a timeout.
   */
  private async loadTable(table: TableName, max: number): Promise<unknown[]> {
    const out = new Map<string, unknown>();
    let page = Math.min(LOAD_PAGE, max);
    for (let from = 0; from < max;) {
      let size = Math.min(page, max - from);
      const rows = (await this.retrying(`load ${table}`, (attempt) => {
        if (attempt > 1) { page = Math.max(25, Math.floor(page / 2)); size = Math.min(page, max - from); }
        return this.client.from(table).select("*").eq("user_id", this.userId).order("created_at", { ascending: false }).range(from, from + size - 1);
      })) as Array<{ id: string }> | null ?? [];
      for (const r of rows) if (!out.has(r.id)) out.set(r.id, r); // a row written meanwhile shifts the pages: no duplicates
      if (rows.length < size) break;
      from += rows.length;
    }
    return [...out.values()];
  }

  private async load() {
    for (const table of MIRRORED) {
      let rows: unknown[];
      try { rows = await this.loadTable(table, LOAD_MAX[table] ?? 1000); }
      catch (e) {
        if (OPTIONAL.has(table)) { console.error(`${(e as Error).message} (skipped)`); continue; }
        throw e;
      }
      (this.data[table] as unknown[]) = rows.reverse().map((r) => openRow(this.key, table, r as Record<string, unknown>));
    }
    const links = await this.retrying("load conversation_bots", () => this.client.from("conversation_bots").select("conversation_id, bot_id")) as Array<{ conversation_id: string; bot_id: string }> | null;
    for (const l of links ?? []) this.link(l.conversation_id, l.bot_id, true);
    for (const c of this.data.conversations) c.bot_ids = [...(this.members.get(c.id) ?? [])];
    const settings = await this.readSettings();
    if (settings) Object.assign(this.userSettings, settings);
    else await this.client.from("user_settings").insert({ user_id: this.userId });
    // Groups with colleagues never stop botd from starting (an older database, a hiccup): no groups then.
    await this.publishPublicKey().catch((e) => console.error(`groups: publishing the public key: ${(e as Error).message}`));
    await this.refreshGroups().catch((e) => console.error(`groups: ${(e as Error).message}`));
  }

  // ── groups with colleagues ────────────────────────────────

  sharedGroup(conversationId: string) { return this.groups.get(conversationId) ?? this.visiting.get(conversationId); }

  /** This account's public key (from its own key), so the owners of groups you join can seal theirs to you. */
  private async publishPublicKey() {
    if (!this.key) return;
    const { publicKey } = accountKeyPair(this.key);
    const { error } = await this.client.from("user_keys").upsert({ user_id: this.userId, public_key: publicKey, updated_at: now() });
    if (error && !/user_keys|schema cache|does not exist/i.test(error.message)) console.error(`groups: publishing the public key: ${error.message}`);
  }

  private groupsTimer: NodeJS.Timeout | null = null;
  private keyRetry: ReturnType<typeof setTimeout> | null = null;
  private refreshGroupsSoon() {
    if (this.groupsTimer) return;
    this.groupsTimer = setTimeout(() => { this.groupsTimer = null; void this.refreshGroups().catch((e) => console.error("groups:", (e as Error).message)); }, 500);
    this.groupsTimer.unref?.();
  }

  /** Your groups with colleagues: who's in each, what you freed there, its key; and the key sealed for
   *  whoever joined without a copy yet. Before migration 49 the tables aren't there: no groups, as before. */
  async refreshGroups() {
    const members = await this.client.from("conversation_members").select("conversation_id, user_id, role, name");
    if (members.error) return;
    const [settings, keys] = await Promise.all([
      this.client.from("group_settings").select("conversation_id, permissions"),
      this.client.from("group_keys").select("conversation_id, user_id, key_id, sealed"),
    ]);
    const mine = (conv: string) => !!this.get("conversations", conv);
    const groups = new Map<string, SharedGroup>();
    for (const m of (members.data ?? []) as Array<GroupPerson & { conversation_id: string }>) {
      if (!mine(m.conversation_id)) continue;
      const g = groups.get(m.conversation_id) ?? { conversation_id: m.conversation_id, owner_id: this.userId, people: [], permissions: {} };
      g.people.push({ user_id: m.user_id, role: m.role, name: m.name });
      groups.set(m.conversation_id, g);
    }
    for (const r of (settings.data ?? []) as Array<{ conversation_id: string; permissions: SharedGroup["permissions"] }>) {
      const g = groups.get(r.conversation_id);
      if (g) g.permissions = r.permissions ?? {};
    }
    // Someone else's group where a Bot of yours is (migration 53): you visit it.
    const visiting = new Map<string, SharedGroup>();
    const ownBot = (id: string) => (this.data.bots as Bot[]).some((b) => b.id === id);
    for (const m of (members.data ?? []) as Array<GroupPerson & { conversation_id: string }>) {
      if (mine(m.conversation_id) || ![...(this.members.get(m.conversation_id) ?? [])].some(ownBot)) continue;
      const g = visiting.get(m.conversation_id) ?? { conversation_id: m.conversation_id, owner_id: "", people: [], permissions: {}, visiting: true, me: this.userId };
      g.people.push({ user_id: m.user_id, role: m.role, name: m.name });
      if (m.role === "owner") g.owner_id = m.user_id;
      visiting.set(m.conversation_id, g);
    }
    const copies = (keys.data ?? []) as Array<{ conversation_id: string; user_id: string; key_id: string; sealed: string }>;
    for (const c of copies) {
      if (c.user_id !== this.userId || !this.key || !(groups.has(c.conversation_id) || visiting.has(c.conversation_id))) continue;
      const k = openGroupKey(this.key, c.sealed);
      if (k) this.groupKeys.set(c.conversation_id, addGroupKey(k));
    }
    this.groups = groups;
    const newVisits = [...visiting.keys()].filter((c) => !this.visiting.has(c));
    this.visiting = visiting;
    for (const conv of newVisits) await this.loadVisit(conv).catch((e) => console.error(`groups: reading a group you visit: ${(e as Error).message}`));
    await this.loadForeignBots().catch((e) => console.error(`groups: the other Bots' names: ${(e as Error).message}`));
    // Just shared (you're its only one so far, or the first time this Mac sees it): the group's key, made
    // here, and what was written there before sealed again with it, so whoever joins reads it all.
    for (const conv of groups.keys()) {
      if (this.groupKeys.has(conv) || !this.key || copies.some((c) => c.conversation_id === conv)) continue;
      const made = addGroupKey(newKey());
      const { error } = await this.client.rpc("put_group_key", { p_conversation: conv, p_user: this.userId, p_key_id: made.id, p_sealed: sealGroupKey(made.key, accountKeyPair(this.key).publicKey) });
      if (error) { console.error(`groups: making the key: ${error.message}`); continue; }
      this.groupKeys.set(conv, made);
      copies.push({ conversation_id: conv, user_id: this.userId, key_id: made.id, sealed: "" });
      void this.resealGroup(conv).catch((e) => console.error(`groups: sealing the history: ${(e as Error).message}`));
    }
    // Whoever joined since: their sealed copy, if they have a public key (the app publishes it before joining).
    let waiting = false;
    for (const [conv, g] of groups) {
      const key = this.groupKeys.get(conv);
      if (!key) continue;
      const missing = g.people.filter((p) => !copies.some((c) => c.conversation_id === conv && c.user_id === p.user_id && c.key_id === key.id));
      if (!missing.length) continue;
      const { data: pubs } = await this.client.from("user_keys").select("user_id, public_key").in("user_id", missing.map((p) => p.user_id));
      for (const p of (pubs ?? []) as Array<{ user_id: string; public_key: string }>) {
        const { error } = await this.client.rpc("put_group_key", { p_conversation: conv, p_user: p.user_id, p_key_id: key.id, p_sealed: sealGroupKey(key.key, p.public_key) });
        if (error) console.error(`groups: the key for a new member: ${error.message}`);
      }
      if ((pubs ?? []).length < missing.length) waiting = true;
    }
    // Someone joined before their app published its public key (an older app): nothing here hears when it
    // does, so look again in a minute until they all have the key. Alex sat in Pessoa7's group keyless,
    // his messages sealed with his own key, unreadable to her and her Bots (23/10).
    if (waiting && !this.keyRetry) { this.keyRetry = setTimeout(() => { this.keyRetry = null; this.refreshGroupsSoon(); }, 60_000); this.keyRetry.unref?.(); }
  }

  /** A group you visit: the conversation and its latest messages, read (as a member) into the mirror. */
  private async loadVisit(conv: string) {
    const { data: rows } = await this.client.from("conversations").select("*").eq("id", conv);
    for (const r of (rows ?? []) as Array<Record<string, unknown>>) this.upsertLocal("conversations", r as Change["row"]);
    const { data: msgs } = await this.client.from("messages").select("*").eq("conversation_id", conv).order("created_at", { ascending: false }).limit(100);
    for (const r of ((msgs ?? []) as Array<Record<string, unknown>>).reverse()) this.upsertLocal("messages", r as Change["row"]);
  }

  /** The Bots of other accounts in the shared groups here (yours or visited): their names and faces. */
  private async loadForeignBots() {
    const ids = new Set<string>();
    for (const conv of [...this.groups.keys(), ...this.visiting.keys()]) {
      for (const b of this.members.get(conv) ?? []) if (!(this.data.bots as Bot[]).some((x) => x.id === b)) ids.add(b);
    }
    if (!ids.size) { this.foreignBots.clear(); return; }
    const { data } = await this.client.from("bots").select("id, user_id, name, label, avatar_seed, avatar_url, description").in("id", [...ids]);
    this.foreignBots = new Map(((data ?? []) as Array<Record<string, unknown>>).map((b) => [b.id as string, openRow(this.key, "bots", b) as unknown as Bot]));
  }

  /** A group's history, sealed with your account's key (or not at all), sealed again with the group's. */
  async resealGroup(conv: string) {
    const key = this.groupKeys.get(conv);
    if (!key) return 0;
    let n = 0;
    const redo = async (table: string, column: string, ids: string[]) => {
      const f = FIELDS[table];
      if (!f || !ids.length) return [] as string[];
      const cols = ["id", ...(f.text ?? []), ...(f.json ?? [])].join(", ");
      const seen: string[] = [];
      for (let i = 0; i < ids.length; i += 100) {
        for (let from = 0; ; from += 500) {
          const { data, error } = await this.client.from(table).select(cols).eq("user_id", this.userId).in(column, ids.slice(i, i + 100)).order("id").range(from, from + 499);
          if (error) { console.error(`groups: reading ${table}: ${error.message}`); break; }
          const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
          for (const r of rows) {
            seen.push(r.id as string);
            const content = Object.fromEntries([...(f.text ?? []), ...(f.json ?? [])].filter((c) => c in r).map((c) => [c, r[c]]));
            const theAccounts = Object.values(content).some((v) => (typeof v === "string" && v !== "" && (!isSealed(v) || v.startsWith(PREFIX)))
              || (isSealedJSON(v) && v.e1.startsWith(PREFIX)));
            if (!theAccounts) continue;
            const { error: e } = await this.client.from(table).update(sealRow(key, table, openRow(this.key, table, content))).eq("id", r.id as string);
            if (!e) n++;
          }
          if (rows.length < 500) break;
        }
      }
      return seen;
    };
    await redo("conversations", "id", [conv]);
    for (const t of ["runs", "files", "team_items"]) await redo(t, "conversation_id", [conv]);
    const messages = await redo("messages", "conversation_id", [conv]);
    await redo("questions", "message_id", messages);
    await redo("approvals", "message_id", messages);
    const pages = await redo("pages", "conversation_id", [conv]);
    await redo("page_versions", "page_id", pages);
    if (n) console.log(`groups: ${n} older rows of a shared group sealed with its key`);
    return n;
  }

  /** Which key seals a row: its shared group's, when it's in one this Mac holds the key of; else the account's. */
  private get writeKey() { return localWrites() ? null : this.key; }
  private keyFor(table: string, row: Record<string, unknown> | undefined): Key | GroupKey | null {
    if ((!this.groups.size && !this.visiting.size) || !row) return this.writeKey;
    let conv = (table === "conversations" ? row.id : row.conversation_id) as string | undefined;
    if (!conv && typeof row.message_id === "string") conv = this.get("messages", row.message_id)?.conversation_id;
    if (!conv && typeof row.page_id === "string") conv = (this.get("pages" as TableName, row.page_id) as { conversation_id?: string } | undefined)?.conversation_id;
    return (conv && this.groupKeys.get(conv)) || this.writeKey;
  }

  /**
   * Live changes. When Realtime drops (CLOSED, an error, a timeout) and the library doesn't rejoin by
   * itself within 15 s, a new channel takes its place, and what changed meanwhile is read again; it
   * keeps trying (15 s, 30 s, up to 5 min apart). It used to end botd (exit 75), which on a flaky
   * network meant a restart loop, every start reading everything again.
   */
  private listen() {
    const generation = ++this.generation;
    const onChange = (p: any) => {
      // Someone else's group you're in reaches you too (migration 49): its rows are theirs, not this botd's.
      const any = (p.new ?? p.old) as { user_id?: string; conversation_id?: string; id?: string } | undefined;
      if (["conversation_members", "group_keys", "group_settings"].includes(p.table)) { this.refreshGroupsSoon(); return; }
      // A Bot coming into or leaving a shared group (anyone's, yours or one you visit): the group is read again.
      if (p.table === "conversation_bots") {
        const row = p.eventType === "DELETE" ? p.old : p.new;
        if (!row?.conversation_id || !row?.bot_id) return;
        const shared = this.groups.has(row.conversation_id) || this.visiting.has(row.conversation_id) || !this.get("conversations", row.conversation_id);
        if (any?.user_id && any.user_id !== this.userId && !shared) return;
        this.link(row.conversation_id, row.bot_id, p.eventType !== "DELETE");
        if (shared) this.refreshGroupsSoon();
        return;
      }
      // A group you visit: its conversation and messages are the owner's rows, read here as a member.
      const visit = (p.table === "messages" && this.visiting.has(any?.conversation_id ?? "")) || (p.table === "conversations" && this.visiting.has(any?.id ?? ""));
      if (any?.user_id && any.user_id !== this.userId && !visit) return;
      const table = p.table as TableName;
      if (!MIRRORED.includes(table)) return;
      const id = (p.new?.id ?? p.old?.id) as string | undefined;
      if (!id || this.inFlight.has(`${table}:${id}`)) return; // our own write echoing back: the mirror is already ahead
      if (p.eventType === "DELETE") this.dropLocal(table, id);
      else this.upsertLocal(table, p.new);
    };
    // Only the tables botd uses: the whole schema brought every computer's heartbeat too (computers, every 30 s),
    // and each one counts as a Realtime message, about half of the account's quota. A database that refuses a
    // table (a migration not run yet) gets the whole schema, as before.
    let channel = this.client.channel("botd");
    if (this.realtimeByTable) for (const table of LIVE_TABLES) channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, onChange);
    else channel = channel.on("postgres_changes", { event: "*", schema: "public" }, onChange);
    this.channel = channel
      .subscribe((status, err) => {
        if (generation !== this.generation) return; // an old channel we replaced, closing
        if (status === "CHANNEL_ERROR" && this.realtimeByTable && !this.everLive && !this.closing && /subscribe to changes/i.test(err?.message ?? "")) {
          console.warn("realtime: the database refused the table list; listening to the whole schema");
          this.realtimeByTable = false;
          const old = this.channel;
          this.listen();
          if (old) void Promise.resolve(this.client.removeChannel(old)).catch(() => {});
          return;
        }
        if (status === "SUBSCRIBED") {
          this.everLive = true;
          const since = this.downSince;
          this.live = true; this.downSince = 0; this.rejoins = 0;
          if (since) void this.catchUp(since).catch((e) => console.error("realtime: catching up:", (e as Error).message));
          return;
        }
        console.warn("realtime:", status);
        if (this.live || !this.downSince) this.downSince = Date.now();
        this.live = false;
        this.rejoinLater(generation);
      });
  }
  /** Give the library a moment to rejoin by itself; then a channel of our own, again and again until one is
   *  live. A new channel that never answered (no error, no SUBSCRIBED) used to be the last try: after the
   *  server was away a few minutes, botd stayed deaf to every message and approval until restarted (Alex 01/11). */
  private rejoinLater(generation: number) {
    if (this.closing || this.rejoinTimer) return;
    const wait = Math.min(5 * 60_000, 15_000 * 2 ** Math.min(this.rejoins, 5));
    this.rejoinTimer = setTimeout(() => {
      this.rejoinTimer = null;
      if (this.live || this.closing || generation !== this.generation) return;
      this.rejoins++;
      console.error(`realtime didn't come back; joining again (${this.rejoins})`);
      const old = this.channel;
      this.listen();
      if (old) void Promise.resolve(this.client.removeChannel(old)).catch(() => {});
      // The new one gets its own wait: if it says nothing at all, it's replaced too.
      this.rejoinLater(this.generation);
    }, wait);
    this.rejoinTimer.unref?.();
  }
  private live = false;
  private everLive = false;
  private realtimeByTable = true;
  private closing = false;
  private generation = 0;
  private downSince = 0;
  private rejoins = 0;
  private rejoinTimer: NodeJS.Timeout | null = null;

  /** After Realtime was down: the rows that changed meanwhile (a minute of margin), into the mirror. */
  private async catchUp(since: number) {
    const from = new Date(since - 60_000).toISOString();
    for (const table of MIRRORED) {
      const column = HAS_UPDATED_AT.has(table) ? "updated_at" : "created_at";
      const q = this.client.from(table).select("*").eq("user_id", this.userId) as unknown as { gte?: (c: string, v: string) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> };
      if (typeof q.gte !== "function") return; // test doubles
      const { data, error } = await q.gte(column, from);
      if (error) { console.error(`realtime: catching up ${table}: ${error.message}`); continue; }
      for (const r of (data ?? []) as Array<{ id: string }>) if (!this.inFlight.has(`${table}:${r.id}`)) this.upsertLocal(table, r as Change["row"]);
    }
  }

  /**
   * The key on this Mac has to be the account's: the app stores a sealed check value when it turns
   * encryption on. A key that doesn't open it is never used (writing with it would make your other
   * devices unable to read). No check stored yet: the key is the first, the app writes it.
   */
  private async checkKey() {
    if (!this.key) return;
    const { data, error } = await this.client.from("e2e_keys").select("check_value").maybeSingle();
    if (error) { console.error(`e2e: can't read the key check (${error.message}); encryption stays off`); this.key = null; return; }
    if (!data) { console.error("e2e: a key on this Mac but none on the account; encryption stays off until the app finishes turning it on"); this.key = null; return; }
    if (!keyMatches(this.key, data.check_value)) { console.error("e2e: the key on this Mac isn't this account's; encryption stays off"); this.key = null; }
  }

  /** A value from another device: opened with this Mac's key (plain text passes; null if it won't open). */
  openText(value: string) { return open(this.key, value); }
  /** A value for another device (a page assist's answer), sealed when encryption is on. */
  sealText(value: string) { return this.writeKey ? seal(this.writeKey, value) : value; }

  /** Is encryption on here (the right key loaded)? */
  get encrypted() { return this.writeKey !== null; }

  /**
   * Turning encryption on also closes what was written before: every row of yours that still
   * has readable content is rewritten sealed, a page at a time. Safe to run again (sealed rows
   * are skipped) and in the background while the Bots work.
   */
  async sealHistory(log = (s: string) => console.log(s)) {
    if (!this.key || localWrites()) return 0;
    let total = 0;
    for (const [table, f] of Object.entries(FIELDS)) {
      const cols = ["id", ...(f.text ?? []), ...(f.json ?? [])].join(", ");
      for (let from = 0; ; from += 500) {
        const { data, error } = await this.client.from(table).select(cols).eq("user_id", this.userId).order("id", { ascending: true }).range(from, from + 499);
        if (error) { console.error(`e2e: reading ${table}: ${error.message}`); break; }
        const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
        for (const r of rows) {
          if (!needsSealing(table, r)) continue;
          const content = Object.fromEntries([...(f.text ?? []), ...(f.json ?? [])].filter((c) => c in r).map((c) => [c, r[c]]));
          const { error: e } = await this.client.from(table).update(sealRow(this.keyFor(table, this.get(table as TableName, r.id as string) as Record<string, unknown> | undefined), table, content)).eq("id", r.id as string);
          if (e) console.error(`e2e: sealing ${table} ${r.id}: ${e.message}`); else total++;
        }
        if (rows.length < 500) break;
      }
    }
    total += await this.sealStoredFiles();
    if (total) log(`e2e: sealed ${total} older rows`);
    return total;
  }

  /** Files put in Storage before encryption was on: sealed, under a name that says nothing, and the old copy removed. */
  private async sealStoredFiles() {
    if (!this.key || localWrites()) return 0;
    const bucket = this.client.storage?.from("uploads");
    if (!bucket) return 0; // test doubles without Storage
    let n = 0;
    const { data, error } = await this.client.from("files").select("id, storage_path").eq("user_id", this.userId).not("storage_path", "is", null);
    if (error) { console.error(`e2e: reading files: ${error.message}`); return 0; }
    for (const f of (data ?? []) as Array<{ id: string; storage_path: string }>) {
      if (/\/[0-9a-f-]{36}(\.[a-z0-9]+)?$/.test(f.storage_path)) continue; // done already: nameless means sealed
      if (/\.parts-\d+$/.test(f.storage_path)) continue; // a big file in pieces: sent sealed by the iPhone
      if (f.storage_path.startsWith("groups/")) continue; // a group's: sealed with its key when it went up
      const { data: blob, error: e } = await bucket.download(f.storage_path);
      if (e || !blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const sealed = Buffer.from(bytes.subarray(0, 6)).toString() === "BOTSE1"; // sealed, but still under its name
      const to = `${this.userId}/${nameless(f.storage_path.split("/").slice(1).join("/"))}`;
      const up = await bucket.upload(to, sealed ? bytes : sealBytes(this.key, bytes), { contentType: "application/octet-stream", upsert: true });
      if (up.error) { console.error(`e2e: sealing a file: ${up.error.message}`); continue; }
      const { error: ue } = await this.client.from("files").update({ storage_path: to }).eq("id", f.id);
      if (ue) continue;
      await bucket.remove([f.storage_path]);
      const local = this.get("files", f.id) as (Record<string, unknown> | undefined);
      if (local) local.storage_path = to;
      n++;
    }
    return n;
  }

  /** Runs this Mac was working on when botd stopped can't resume; close them honestly. */
  private async recoverInterrupted() {
    for (const r of this.data.runs) {
      if ((r.status === "running" || r.status === "waiting_user") && (r as Run & { claimed_by?: string }).claimed_by === this.computerId) {
        this.update("runs", r.id, { status: "error", error: "botd restarted", finished_at: now() });
      }
    }
    // A card nobody answered stays open across restarts, waiting for the person: approving it later wakes the Bot.
    for (const a of this.data.approvals) {
      if (a.status !== "pending" || a.payload?.waiting) continue;
      this.update("approvals", a.id, { payload: { ...a.payload, waiting: true } });
      const m = this.data.messages.find((x) => x.id === a.message_id);
      if (m) this.update("messages", m.id, { payload: { ...m.payload, waiting: true } });
    }
    for (const m of this.data.messages) if (m.status === "streaming") this.update("messages", m.id, { status: "done" });
  }

  private async registerComputer(version: string, info: () => EngineInfo, heartbeatMs: number) {
    this.computerId = await registerComputerRow(this.client, this.userId, this.kind, { name: this.kind === "cloud" ? "nuvem" : hostname(), daemon_version: version, ...info() });
    // The Mac takes the account's lease (Bots na nuvem): the cloud copy, if any, gives it back at once.
    // An older database without take_lease just says no; the heartbeat alone keeps the cloud away then.
    if (this.kind === "host") await this.takeHostLease();
    this.heartbeat = setInterval(async () => {
      // supabase-js builders only send the request when awaited: a bare call does nothing.
      const { data, error } = await this.client.from("computers")
        .update({ status: "awake", last_seen_at: new Date().toISOString(), ...info() }).eq("id", this.computerId!).select("id");
      if (error) console.error("heartbeat failed:", error.message);
      this.checkSession(!error && !data?.length, error?.message);
      if (this.kind === "host") await this.takeHostLease();
    }, heartbeatMs);
    this.heartbeat.unref();
  }

  /** The account's time zone follows this Mac's: it started as São Paulo for everyone and nothing changed it, so the
   *  routines the Bots create ran on Brasília time for people abroad, and the admin's map put them in São Paulo. */
  async syncTimezone(tz: string) {
    if (!tz || this.userSettings.timezone === tz) return;
    const { error } = await this.client.from("user_settings").update({ timezone: tz }).eq("user_id", this.userId);
    if (error) throw new Error(error.message);
    this.userSettings.timezone = tz;   // the same object everyone holds (refreshSettings assigns into it too)
  }

  /** This computer's approximate city (city.ts), or none: only the city, region, country and rounded coordinates. */
  async saveLocation(p: Place | null) {
    if (!this.computerId) return;
    const fields = p ? { ...p, located_at: new Date().toISOString() } : { city: null, region: null, country: null, lat: null, lng: null, located_at: null };
    const { error } = await this.client.from("computers").update(fields).eq("id", this.computerId);
    if (error) throw new Error(error.message);
  }

  /** Heartbeats in a row that reached nothing. With its sign-in dead, the database hides this computer's
   *  row and an update quietly changes nothing: botd went on "running" without doing anything, and the
   *  app saw it offline for hours (Pessoa7's cloud, 22/10). After three, it ends: the Mac's starts again
   *  signed in by the app; the cloud's goes quiet, and the Mac sends a new hand-off (enroll.ts). */
  private lostBeats = 0;
  private checkSession(nothingUpdated: boolean, error?: string) {
    const lost = nothingUpdated || /jwt|session|refresh token|not authenticated|401|403/i.test(error ?? "");
    this.lostBeats = lost ? this.lostBeats + 1 : 0;
    if (this.lostBeats < 3 || this.closing) return;
    console.error("session lost: the heartbeat reaches nothing (the sign-in ended); restarting botd to sign in again");
    process.exit(3);
  }

  private leaseMissing = false;
  private async takeHostLease() {
    if (this.leaseMissing || !this.computerId) return;
    try {
      const { error } = await this.client.rpc("take_lease", { p_computer: this.computerId, p_ttl_seconds: 90 });
      if (error && /take_lease|function|schema cache/i.test(error.message)) this.leaseMissing = true;
    } catch { /* best effort: the heartbeat is what the cloud looks at */ }
  }

  // ── mirror + write queue ──────────────────────────────────

  private async refreshMembers(conversationId: string) {
    const { data, error } = await this.client.from("conversation_bots").select("bot_id").eq("conversation_id", conversationId);
    if (error) { console.error(`members of ${conversationId}: ${error.message}`); return; }
    const ids = new Set((data ?? []).map((l: { bot_id: string }) => l.bot_id));
    for (const id of [...(this.members.get(conversationId) ?? [])]) if (!ids.has(id)) this.link(conversationId, id, false);
    for (const id of ids) { await this.ensure("bots", id); this.link(conversationId, id, true); }
  }

  /** Conversation membership lives in conversation_bots; the mirror keeps it as conversations.bot_ids. */
  private link(conversationId: string, botId: string, on: boolean, emit = true) {
    const set = this.members.get(conversationId) ?? new Set<string>();
    if (on) set.add(botId); else set.delete(botId);
    this.members.set(conversationId, set);
    const conv = this.get("conversations", conversationId);
    if (conv) { conv.bot_ids = [...set]; if (emit) this.emit({ table: "conversations", op: "upsert", row: conv as unknown as Change["row"] }); }
  }

  private upsertLocal(table: TableName, row: Change["row"]) {
    row = openRow(this.key, table, row as Record<string, unknown>) as Change["row"];
    if (table === "conversations") (row as Record<string, unknown>).bot_ids ??= [...(this.members.get(row.id) ?? [])];
    const list = this.data[table] as Array<{ id: string }>;
    const i = list.findIndex((r) => r.id === row.id);
    if (i >= 0) Object.assign(list[i], row); else list.push(row);
    this.emit({ table, op: "upsert", row: (i >= 0 ? list[i] : row) as Change["row"] });
  }

  private dropLocal(table: TableName, id: string) {
    const list = this.data[table] as Array<{ id: string }>;
    const i = list.findIndex((r) => r.id === id);
    if (i >= 0) { list.splice(i, 1); this.emit({ table, op: "delete", row: { id } }); }
  }

  private emit(c: Change) { for (const fn of this.listeners) fn(c); }

  private write(op: Op) {
    const key = `${op.table}:${op.id}`;
    if (op.kind === "update") {
      // Not sent yet? Fold into the queued insert/update for the same row.
      const queued = this.queue.find((q): q is Exclude<Op, { kind: "delete" }> => q.table === op.table && q.id === op.id && q.kind !== "delete");
      if (queued) { Object.assign(queued.kind === "insert" ? queued.row : queued.patch, op.patch); return; }
    }
    if (op.kind === "delete") {
      // A queued update we cancel won't reach drain(), so release its in-flight marker here too.
      const cancelled = this.queue.filter((q) => q.table === op.table && q.id === op.id && q.kind === "update").length;
      this.queue = this.queue.filter((q) => !(q.table === op.table && q.id === op.id && q.kind === "update"));
      if (cancelled) {
        const left = (this.inFlight.get(key) ?? 0) - cancelled;
        if (left > 0) this.inFlight.set(key, left); else this.inFlight.delete(key);
      }
    }
    this.queue.push(op);
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1);
    if (!this.draining) { this.draining = true; setTimeout(() => void this.drain(), WRITE_DELAY_MS); }
  }

  private async drain() {
    while (this.queue.length) {
      const op = this.queue.shift()!;
      const key = `${op.table}:${op.id}`;
      for (let attempt = 1; ; attempt++) {
        const { error } = await this.send(op);
        if (!error) break;
        if (attempt >= 5 || /violates|row-level security|invalid input/i.test(error.message)) {
          console.error(`write failed (${op.kind} ${op.table} ${op.id}): ${error.message}`);
          break;
        }
        await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
      }
      const left = (this.inFlight.get(key) ?? 1) - 1;
      if (left <= 0) this.inFlight.delete(key); else this.inFlight.set(key, left);
    }
    this.draining = false;
  }

  /** The group you visit that a write touches, if any (its rows are the owner's). */
  private visitOf(op: Op): string | undefined {
    if (!this.visiting.size) return undefined;
    const row = (op.kind === "insert" ? op.row : this.get(op.table, op.id)) as Record<string, unknown> | undefined;
    let conv = (op.table === "conversations" ? op.id : row?.conversation_id) as string | undefined;
    if (!conv && typeof row?.message_id === "string") conv = this.get("messages", row.message_id)?.conversation_id;
    if (!conv && op.table === "messages" && this.guestMessages.has(op.id)) return "guest";
    return conv && this.visiting.has(conv) ? conv : undefined;
  }

  /** A write in a group you visit: a Bot of yours speaking goes through guest_bot_say / _edit / _unsay; its
   *  own runs (yours) as usual; anything else of the owner's (the conversation, cards, files) stays unwritten. */
  private async sendVisiting(op: Op, conv: string): Promise<{ error: { message: string } | null }> {
    if (op.table === "runs") return this.sendPlain(op);
    if (op.table !== "messages") return { error: null };
    const key = this.keyFor("messages", op.kind === "insert" ? op.row : this.get("messages", op.id) as Record<string, unknown> | undefined);
    if (op.kind === "insert") {
      const row = op.row as Record<string, unknown>;
      const bot = row.author_bot_id as string | undefined;
      if (row.author_kind !== "bot" || !bot || !(this.data.bots as Bot[]).some((b) => b.id === bot)) return { error: null };
      if (!["text", "voice"].includes(String(row.kind ?? "text"))) return { error: null };
      const sealed = sealRow(key, "messages", { body: row.body ?? "", payload: row.payload ?? {} });
      this.guestMessages.add(op.id);
      return this.client.rpc("guest_bot_say", { p_id: op.id, p_conversation: conv, p_bot: bot, p_kind: row.kind ?? "text", p_body: sealed.body,
        p_payload: sealed.payload, p_status: row.status ?? "done", p_thread_parent: row.thread_parent_id ?? null });
    }
    if (!this.guestMessages.has(op.id)) return { error: null };
    if (op.kind === "delete") { this.guestMessages.delete(op.id); return this.client.rpc("guest_bot_unsay", { p_id: op.id }); }
    const patch = op.patch as Record<string, unknown>;
    const sealed = sealRow(key, "messages", patch);
    return this.client.rpc("guest_bot_edit", { p_id: op.id, p_body: "body" in patch ? sealed.body : null,
      p_payload: "payload" in patch ? sealed.payload : null, p_status: patch.status ?? null });
  }

  private async send(op: Op): Promise<{ error: { message: string } | null }> {
    const visit = this.visitOf(op);
    if (visit) return this.sendVisiting(op, visit === "guest" ? "" : visit);
    return this.sendPlain(op);
  }

  private async sendPlain(op: Op): Promise<{ error: { message: string } | null }> {
    const t = this.client.from(op.table);
    if (op.kind === "insert" && op.table === "conversations") {
      // Members are rows in conversation_bots, written right after the conversation.
      const { bot_ids, ...columns } = op.row as Record<string, unknown>;
      const made = await t.insert(sealRow(this.keyFor("conversations", columns), "conversations", columns));
      if (made.error) return made;
      const ids = Array.isArray(bot_ids) ? bot_ids as string[] : [];
      if (!ids.length) return made;
      return this.client.from("conversation_bots").insert(ids.map((bot_id) => ({ conversation_id: op.id, bot_id, user_id: this.userId })));
    }
    if (op.kind === "insert") {
      let row = op.row as Record<string, unknown>;
      // A card in a group with colleagues: whether only you decide it (migration 49's column, only there).
      if (op.table === "approvals" && this.groups.has(this.get("messages", String(row.message_id))?.conversation_id ?? "")) row = { ...row, owner_only: ownerOnly(row as unknown as Approval) };
      return t.insert(sealRow(this.keyFor(op.table, row), op.table, row));
    }
    if (op.kind === "update") return t.update(sealRow(this.keyFor(op.table, this.get(op.table, op.id) as Record<string, unknown> | undefined), op.table, op.patch as Record<string, unknown>)).eq("id", op.id);
    return t.delete().eq("id", op.id);
  }
}
