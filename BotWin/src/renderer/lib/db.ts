// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The app's side of Supabase: a port of BotMac/Sources/SupabaseStore.swift (spec/data.md §2).
// Reads open sealed rows with the account's key, writes seal exactly the values the Mac seals.

import { createClient, type RealtimeChannel, type SupabaseClient, type Session } from "@supabase/supabase-js";
import type {
  BotRow, Change, Conversation, ConversationRow, EngineInfo, Health, JSONObject, Snapshot, TableName, UserProfile,
  ReviewRules, ConnectorConfig, AttachmentJSON, BundledSkill, BotTemplate, TeamInfo, TeamItemRow, UsageRow,
  MessageRow, ApprovalRow, QuestionRow, FileRow, CardRows, NewBotIds, PageRow, PageVersionRow, KeyEntry, PaymentInfo,
  OnePasswordInfo, Announcement, CallMessage,
} from "./models.ts";
import type { RoutineImportItem } from "./routineImport.ts";
import {
  type E2EKey, type GroupKey, openRow, open as openText, seal, sealJSON, sealBytes, openBytes, CHECK_TEXT, keyMatches, accountKeyPair, openGroupKey, addGroupKey, forgetGroupKeys, b64,
} from "./e2e.ts";
import type { GroupInfo, GroupPermissions, GroupPerson } from "./groups.ts";
import { GROUP_KEY_MISSING } from "./groups.ts";
import { mentions } from "./rules.ts";
import { paymentsFrom, paymentsMessage, onePasswordFrom, type Allowed } from "./mydata.ts";
import { native, HOST, type SupabaseConfig } from "./native.ts";
import { ideaKeptHere, noticesFrom, refusal } from "./viaComputer.ts";

/** The last Testar conexão of an app. */
export type AppCheck = { kind: "checking" } | { kind: "ok"; tools: number } | { kind: "failed"; why: string };
// "pages" (migration 47) is followed live; the snapshot doesn't read it (store.loadPages does, without the text).
const TABLES: TableName[] = ["bots", "conversations", "messages", "questions", "approvals", "runs", "files", "memories", "reactions", "routines", "routine_runs", "connectors", "skills", "pages"];
const REALTIME = [...TABLES, "conversation_bots", "computers"];
/** Groups with colleagues' tables, followed only once they exist (migration 49): a missing one fails the channel. */
const GROUP_TABLES = ["conversation_members", "group_keys", "group_settings"];
/** What this device says it is, for app_installs, feedback and presence ("mac", "ios" on the others). */
export const THIS_DEVICE = "windows";
/** A sentence for you, as it is (StoreError.said): no "HTTP 500" in front. */
export class Said extends Error {}
/** The brain picker's save, read back (SupabaseStore.BrainNotSaved). */
export class BrainNotSaved extends Error {}

/** Members of each conversation, from conversation_bots (the app builds bot_ids itself). */
class ConversationIndex {
  bots = new Map<string, string[]>();
  rows = new Map<string, ConversationRow>();
  reset(links: Array<{ conversation_id: string; bot_id: string }>) {
    this.bots.clear();
    for (const l of links) this.link(l);
  }
  link(l: { conversation_id: string; bot_id: string }) {
    const list = this.bots.get(l.conversation_id) ?? [];
    if (!list.includes(l.bot_id)) list.push(l.bot_id);
    this.bots.set(l.conversation_id, list);
  }
  unlink(l: { conversation_id: string; bot_id: string }) {
    this.bots.set(l.conversation_id, (this.bots.get(l.conversation_id) ?? []).filter((b) => b !== l.bot_id));
  }
  botIds = (id: string) => this.bots.get(id) ?? [];
  withBotIds(row: ConversationRow): Conversation {
    this.rows.set(row.id, row);
    return { ...row, bot_ids: this.botIds(row.id) };
  }
}

/** "@name" as the app reads it (rules.ts; every "@name" counts, never inside an address). */
export { mentions };

const uuid = () => crypto.randomUUID();
const iso = (d = new Date()) => d.toISOString();
/** markRead uses whole seconds like Date().ISO8601Format(). */
const isoSeconds = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export class Db {
  readonly sb: SupabaseClient;
  readonly config: SupabaseConfig;
  key: E2EKey | null = null;
  private index = new ConversationIndex();
  private channel: RealtimeChannel | null = null;
  /** team_items exists (migration 0031): the snapshot reads it and the change stream follows it. */
  hasTeams = false;
  // Groups with colleagues (migration 49): who you are, who's in each group, what's freed there and its key.
  me: string | null = null;
  private groupInfo = new Map<string, GroupInfo>();
  private groupKeys = new Map<string, GroupKey>();
  /** The group tables are there: only then does the change stream ask for them. */
  hasGroups = false;
  private groupsLoadedAt = 0;

  /** What Google or GitHub said about you, from the central account (this database's copy has only the id and e-mail). */
  independent = false;
  centralMeta: Record<string, unknown> = {};

  constructor(config: SupabaseConfig) {
    this.config = config;
    this.sb = createClient(config.url, config.publishable_key, {
      // The data's own session on this PC's database (localStorage in Electron's profile), renewed there by botd, never
      // at the central point. The account's session is the main process's (features/central.ts).
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: config.url === "http://127.0.0.1:54322" ? "bots-windows-independent" : "bots-windows-auth-local" },
    });
  }

  /** The database on this PC, once botd made it (bolso/local.json); null before. Never the old server: it's only where
   *  the data comes home from (SupabaseStore.fromConfig, 14/11). */
  static async open(): Promise<Db | null> {
    const c = (await native.bolso.state()).config;
    return c ? new Db({ ...c, local: true }) : null;
  }
  /** A session on this database, as the main process got it (central token or this PC's key). */
  async useSession(s: { access_token: string; refresh_token: string }) { this.check(await this.sb.auth.setSession(s)); }
  /** Whose the session kept here is (lowercase id), with no request. */
  async dataUserId(): Promise<string | null> { return (await this.session())?.user.id.toLowerCase() ?? null; }

  // ── account ──────────────────────────────────────────────────────────────

  async session(): Promise<Session | null> { return (await this.sb.auth.getSession()).data.session; }
  async userId(): Promise<string> {
    const s = await this.session();
    if (!s) throw new Error("not signed in");
    return s.user.id;
  }
  async email() { return (await this.session())?.user.email ?? null; }

  // Signing in is the central point's (features/central.ts; the sign-in screen talks to it through native.central).
  /** Only this device's session on this database. */
  async signOut() { await this.sb.auth.signOut({ scope: "local" }).catch(() => {}); }
  /** The data on this PC (Bots, conversations, files); the account at the central point goes after (store.deleteAccount). */
  async deleteAccount() { await this.rpc("delete_my_account"); }

  private check = <T extends { error: unknown }>(r: T): T => { if (r.error) throw r.error; return r; };
  private async rpc<T = unknown>(name: string, params: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.sb.rpc(name, params);
    if (error) throw error;
    return data as T;
  }

  /** POST /functions/v1/{name} with the user's token (google-oauth, download): botd's database hands them to the
   *  central point as this computer (botd bolso/server.ts). */
  async callFunction<T = any>(name: string, body: unknown = {}, allowError = false): Promise<T> {
    const s = await this.session();
    const r = await fetch(`${this.config.url}/functions/v1/${name}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${s?.access_token ?? ""}`, apikey: this.config.publishable_key, "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (r.status !== 200 && !(allowError && r.status === 400)) throw new Error(`${name}: HTTP ${r.status}`);
    return r.json() as Promise<T>;
  }

  // ── access, profile, settings ────────────────────────────────────────────

  // Approval, admins and the access list live at the central point (store.refreshAccess, native.central).
  /** Features the admin turned on for this account (access.features, migration 40): "plugins", "nuvem"… None before the migration. */
  async myFeatures(): Promise<string[]> { try { return ((await this.rpc<string[]>("my_features")) ?? []).map(String); } catch { return []; } }
  /** "Sugerir uma ideia": straight to Alex's board at the central point through this PC's botd. When botd can't send
   *  it now (older, not linked yet, the central point unreachable), it's kept in this PC's database and botd sends it
   *  later (bolso/signals.ts): never lost, never twice (SupabaseStore.suggestIdea). */
  async suggestIdea(text: string, appVersion: string) {
    const version = `Windows ${appVersion}`;
    const r = await this.viaComputer("signals/v1/idea", "POST", { body: text, app_version: version });
    if (r.ok) return;
    if (!ideaKeptHere(r.status)) throw new Error(refusal(r.status, await r.text().catch(() => "")));
    this.check(await this.sb.from("roadmap_ideas").insert({ user_id: await this.userId(), body: text, source: "app", app_version: version }));
  }
  /** A central route botd sends on as this PC (botd bolso/link.ts CENTRAL_ROUTES), with the data session. A network
   *  failure reads as 502, like botd's own "central point unreachable". */
  private async viaComputer(path: string, method = "GET", body?: unknown): Promise<Response> {
    const s = await this.session();
    const headers: Record<string, string> = { Authorization: `Bearer ${s?.access_token ?? ""}`, apikey: this.config.publishable_key };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    return fetch(`${this.config.url}/${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
      .catch(() => new Response(null, { status: 502 }));
  }
  /**
   * "Enviar feedback": the text, the end of the agent's log if the person chose (already scrubbed: text.ts logTail)
   * and, if given, a picture of the screen (JPEG, never sealed: it's meant for whoever reads it). True when the
   * picture went too; false when the database can't take it yet (migration 43) and the text went alone.
   */
  async sendFeedback(text: string, logs: string | null, device: { appVersion: string; osVersion: string }, screenshot?: Uint8Array | null): Promise<boolean> {
    const uid = await this.userId();
    // device is null: the table takes only "macos" and "ios" until a migration adds Windows (os_version says it).
    const row: Record<string, unknown> = { user_id: uid, body: text, logs, device: null, app_version: device.appVersion, os_version: device.osVersion };
    if (screenshot) {
      const path = `${uid}/feedback/${uuid()}.jpg`;
      const { error } = await this.sb.storage.from("uploads").upload(path, screenshot, { contentType: "image/jpeg", upsert: true });
      if (!error) row.screenshot_path = path;
    }
    const { error } = await this.sb.from("feedback").insert(row);
    if (!error) return !!row.screenshot_path;
    const code = (error as { code?: string }).code;
    if (row.screenshot_path && (code === "PGRST204" || code === "42703")) {
      await this.sb.storage.from("uploads").remove([row.screenshot_path as string]).then(() => {}, () => {});
      delete row.screenshot_path;
      this.check(await this.sb.from("feedback").insert(row));
      return false;
    }
    throw error;
  }
  /** This device's app version and "last opened", for the admin panel (one row per person and device). The table
   *  takes only "macos" and "ios" until a migration adds "windows": until then the write is refused, quietly. */
  async reportInstall(appVersion: string, osVersion: string) {
    const uid = await this.userId().catch(() => null);
    if (!uid) return;
    await this.sb.from("app_installs").upsert({ user_id: uid, device: THIS_DEVICE, app_version: appVersion, os_version: osVersion, last_seen_at: iso() }, { onConflict: "user_id,device" }).then(() => {}, () => {});
  }
  /** The notices on now, newest first (up to 5): at the central point, asked by botd as this PC. None when it can't say. */
  async announcements(): Promise<Announcement[]> {
    const r = await this.viaComputer("announcements/v1");
    return r.ok ? noticesFrom(await r.json().catch(() => [])) : [];
  }
  /** A link (a few minutes long) to an update file in the private repository (Edge Function download). */
  async downloadLink(file: string) { return (await this.callFunction<{ url: string }>("download", { file })).url; }

  async profile(): Promise<UserProfile> {
    // What Google or GitHub said is in the central account (SupabaseStore.profile, 14/11).
    const meta = this.centralMeta;
    const { data } = await this.sb.from("user_settings").select("display_name,avatar_url,profile_done");
    const row = (data?.[0] ?? {}) as { display_name?: string; avatar_url?: string; profile_done?: boolean };
    const photo = [meta.avatar_url, meta.picture].find((v) => typeof v === "string" && v.startsWith("https://")) as string | undefined;
    return {
      name: row.display_name ?? "", photo: row.avatar_url ?? null, done: !!row.profile_done,
      suggestedName: (meta.full_name ?? meta.name ?? meta.user_name) as string | undefined, suggestedPhoto: photo,
    };
  }
  async saveProfile(p: { name: string; photo: string | null; done: boolean }) {
    this.check(await this.sb.from("user_settings").upsert({ user_id: await this.userId(), display_name: p.name.trim().slice(0, 60), avatar_url: p.photo, profile_done: p.done }, { onConflict: "user_id" }));
  }
  private async setting<T>(col: string, fallback: T): Promise<T> {
    const { data } = await this.sb.from("user_settings").select(col);
    const v = (data?.[0] as Record<string, unknown> | undefined)?.[col];
    return (v ?? fallback) as T;
  }
  /** One of your settings. An upsert, not an update: botd makes the row the first time it signs in, and on a
   *  new computer where it hadn't yet, an update changed nothing and said nothing. */
  private async setSetting(values: Record<string, unknown>) {
    this.check(await this.sb.from("user_settings").upsert({ user_id: await this.userId(), ...values }, { onConflict: "user_id" }));
  }
  /** The app's language on the account (user_settings.language; "system" is the computer's). */
  setLanguage = (code: string) => this.setSetting({ language: code });
  localExecution = () => this.setting<string>("local_execution", "always_ask");
  reviewRules = () => this.setting<ReviewRules>("auto_review_rules", { allow: [], ask: [] });
  defaultEngine = () => this.setting<string>("default_model", "auto");
  botsPaused = () => this.setting<boolean>("bots_paused", false);
  primaryBotId = () => this.setting<string | null>("primary_bot_id", null);
  setLocalExecution = (v: string) => this.setSetting({ local_execution: v });
  setReviewRules = (r: ReviewRules) => this.setSetting({ auto_review_rules: r });
  setDefaultEngine = (v: string) => this.setSetting({ default_model: v });
  setBotsPaused = (v: boolean) => this.setSetting({ bots_paused: v });
  setPrimaryBot = (id: string | null) => this.setSetting({ primary_bot_id: id });
  /** Bots na nuvem: a standby copy in the cloud answers (user_settings.cloud_standby, migration 42). */
  cloudStandby = () => this.setting<boolean>("cloud_standby", false).catch(() => false);
  setCloudStandby = (on: boolean) => this.setSetting({ cloud_standby: on });
  /** "Informar minha cidade" (share_city, migration 60): botd sends this computer's approximate city for the admin's map. */
  shareCity = () => this.setting<boolean>("share_city", true).catch(() => true);
  setShareCity = (on: boolean) => this.setSetting({ share_city: on });
  /** Modo direto (migration 57): the Bots write only the result. */
  directMode = () => this.setting<boolean>("direct_mode", false).catch(() => false);
  setDirectMode = (on: boolean) => this.setSetting({ direct_mode: on });

  // ── encryption ───────────────────────────────────────────────────────────

  async e2eCheck(): Promise<string | null> {
    const { data, error } = await this.sb.from("e2e_keys").select("check_value");
    if (error) return null; // PGRST205 / 42P01: no table → encryption off
    return (data?.[0] as { check_value?: string } | undefined)?.check_value ?? null;
  }
  async setE2ECheck(key: E2EKey) {
    this.check(await this.sb.from("e2e_keys").upsert({ user_id: await this.userId(), check_value: await seal(key, CHECK_TEXT) }, { onConflict: "user_id" }));
  }
  async keyOpensAccount(key: E2EKey) { const c = await this.e2eCheck(); return !!c && (await keyMatches(key, c)); }

  private sealed = async (text: string) => (this.key && !this.independent ? seal(this.key, text) : text);
  private sealedOpt = async (text: string | null | undefined) => (text == null ? text : this.sealed(text));
  private sealedPayload = async (p: JSONObject) => (this.key && !this.independent && Object.keys(p).length ? ((await sealJSON(this.key, p)) as JSONObject) : p);
  /** In a group with colleagues, its key (everyone there opens it); elsewhere, the account's. */
  private sealedIn = async (text: string, conversationId: string) => {
    const g = this.groupKey(conversationId);
    return g ? seal(g.key, text, g) : this.sealed(text);
  };
  private sealedPayloadIn = async (p: JSONObject, conversationId: string) => {
    const g = this.groupKey(conversationId);
    if (!g) return this.sealedPayload(p);
    return Object.keys(p).length ? ((await sealJSON(g.key, p, g)) as JSONObject) : p;
  };
  private open = async <T extends Record<string, unknown>>(table: string, row: T) => openRow(this.key, table, row);

  // ── health ───────────────────────────────────────────────────────────────

  async health(): Promise<Health> {
    // An old computer's row doesn't hide the live one.
    const { data } = await this.sb.from("computers").select("kind, status, model, last_seen_at, engines").in("kind", ["host", "cloud"])
      .order("last_seen_at", { ascending: false, nullsFirst: false }).limit(4);
    type C = { kind?: string; status?: string; model?: string; last_seen_at?: string; engines?: EngineInfo[] };
    const rows = (data ?? []) as C[];
    const fresh = (c: C) => !!c.last_seen_at && Date.parse(c.last_seen_at) > Date.now() - 120_000;
    // This computer's agent when it's up; with Bots na nuvem on, it stands by and the cloud's answers.
    const row = rows.find((c) => c.kind === "host" && fresh(c)) ?? rows.find((c) => c.kind === "cloud" && c.status === "awake" && fresh(c)) ?? rows.find((c) => c.kind === "host");
    if (!row) return { ok: false, version: "supabase", model: "offline", providers: [] };
    const ok = fresh(row);
    return { ok, version: "supabase", model: ok ? row.model ?? "auto" : "offline", providers: [], engines: row.engines ?? [] };
  }

  // ── snapshot and changes ─────────────────────────────────────────────────

  private async all(table: string, q?: (b: any) => any) {
    let b: any = this.sb.from(table).select();
    if (q) b = q(b);
    const { data, error } = await b;
    if (error) throw error;
    return Promise.all(((data ?? []) as Record<string, unknown>[]).map((r) => this.open(table, r)));
  }
  /** What the app opens with (SupabaseStore.snapshot): every table at once, only the newest 250 messages (the rest
   *  comes with store.backfill), and the newest 1000 questions, approvals and files (older ones by id: cardRows). */
  static readonly openingMessages = 250;
  static readonly cardRowsLimit = 1000;
  async snapshot(): Promise<Snapshot> {
    // Groups with colleagues first: their keys open the rows that follow (just read before the change stream opened: kept).
    if (Date.now() - this.groupsLoadedAt > 5000) await this.loadGroups().catch(() => {});
    const all = (table: string, q?: (b: any) => any) => this.all(table, q);
    const { data: links, error } = await this.sb.from("conversation_bots").select("conversation_id, bot_id");
    if (error) throw error;
    this.index.reset((links ?? []) as never);
    const newest = (n: number) => (b: any) => b.order("created_at", { ascending: false }).limit(n);
    const [conversations, bots, messages, guest, questions, approvals, runs, files, memories, reactions, routines, routine_runs, connectors, skills, team_items] = await Promise.all([
      all("conversations"), all("bots"),
      this.recentMessages(0, Db.openingMessages), this.guestMessages(Db.openingMessages),
      // The newest of each: without an order the server handed back its first 1000 (Owen, 24/10).
      all("questions", newest(Db.cardRowsLimit)), all("approvals", newest(Db.cardRowsLimit)),
      all("runs", newest(300)),
      all("files", newest(Db.cardRowsLimit)), all("memories"), all("reactions"), all("routines"),
      all("routine_runs", newest(500)),
      all("connectors"),
      all("skills").catch(() => []),
      this.hasTeams ? all("team_items", (b) => b.order("position")).catch(() => null) : Promise.resolve(null),
    ]);
    return {
      bots: bots as never, conversations: conversations.map((c) => this.index.withBotIds(c as never)), messages: [...messages, ...guest] as never,
      questions: questions as never, approvals: approvals as never, runs: runs as never, files: files as never, memories: memories as never,
      reactions: reactions as never, routines: routines as never, routine_runs: routine_runs as never, connectors: connectors as never, skills: skills as never,
      team_items: team_items as never,
      groups: this.hasGroups ? [...this.groupInfo.values()] : null, me: this.me,
    };
  }

  /**
   * The latest messages, in pages of 250 filtered by this account (the (user_id, created_at) index): one query
   * for 2000 hit the database's statement timeout (Alex, 20/10). A page that times out is asked again smaller.
   */
  async recentMessages(start = 0, max = 2000): Promise<MessageRow[]> {
    const uid = await this.userId();
    const out: MessageRow[] = [], seen = new Set<string>();
    let page = 250, from = start;
    while (from < max) {
      let rows: MessageRow[] = [];
      for (let attempt = 1; ; attempt++) {
        const size = Math.min(page, max - from);
        try {
          rows = (await this.all("messages", (b) => b.eq("user_id", uid).order("created_at", { ascending: false }).range(from, from + size - 1))) as never;
          break;
        } catch (e) {
          const text = JSON.stringify(e) + String((e as Error)?.message ?? "");
          if (attempt >= 4 || !(text.includes("statement timeout") || text.includes("57014"))) throw e;
          page = Math.max(25, Math.floor(page / 2));
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
      // A message written meanwhile shifts the pages: no duplicates.
      for (const m of rows) if (!seen.has(m.id)) { seen.add(m.id); out.push(m); }
      if (rows.length < Math.min(page, max - from)) break;
      from += rows.length;
    }
    return out;
  }
  /** The messages of others' groups you're in (recentMessages reads only yours, by its index). */
  private async guestMessages(max: number): Promise<MessageRow[]> {
    const ids = [...this.groupInfo.values()].filter((g) => g.ownerId !== this.me).map((g) => g.conversationId);
    if (!ids.length) return [];
    return ((await this.all("messages", (b) => b.in("conversation_id", ids).order("created_at", { ascending: false }).limit(max)).catch(() => [])) as never);
  }
  /** One chat's messages before a moment (null: its latest), newest first: a quiet chat's own come from here. */
  async messages(conversationId: string, before: string | null, limit: number): Promise<MessageRow[]> {
    return (await this.all("messages", (b) => {
      let q = b.eq("conversation_id", conversationId);
      if (before) q = q.lt("created_at", before);
      return q.order("created_at", { ascending: false }).limit(limit);
    })) as never;
  }
  /** The Bots' finished messages in a chat after a moment, oldest first (up to 20). */
  async botMessages(conversationId: string, after: string): Promise<MessageRow[]> {
    return (await this.all("messages", (b) => b.eq("conversation_id", conversationId).eq("author_kind", "bot").gt("created_at", after).order("created_at", { ascending: true }).limit(20))) as never;
  }
  /** The questions, approvals and files these ids name, for messages whose card isn't here yet (in chunks of 100). */
  async cardRows(approvals: string[], questions: string[], files: string[]): Promise<CardRows> {
    const rows = async <T,>(table: string, ids: string[]): Promise<T[]> => {
      const out: T[] = [];
      for (let i = 0; i < ids.length; i += 100) out.push(...((await this.all(table, (b) => b.in("id", ids.slice(i, i + 100))).catch(() => [])) as T[]));
      return out;
    };
    const [a, q, f] = await Promise.all([rows<ApprovalRow>("approvals", approvals), rows<QuestionRow>("questions", questions), rows<FileRow>("files", files)]);
    return { approvals: a, questions: q, files: f };
  }
  /** Only these chats, read again (a group's key or name that came later). */
  async conversations(ids: string[]): Promise<Conversation[]> {
    if (!ids.length) return [];
    return ((await this.all("conversations", (b) => b.in("id", ids))) as never[]).map((c) => this.index.withBotIds(c));
  }
  /** Only these Bots (a group's Bot this app has no row for). */
  async bots(ids: string[]): Promise<BotRow[]> {
    if (!ids.length) return [];
    return (await this.all("bots", (b) => b.in("id", ids))) as never;
  }

  /** Whether migration 0031 ran (team_items); asked before the change stream opens. */
  async detectTeams() {
    const { error } = await this.sb.from("team_items").select("id").limit(1);
    this.hasTeams = !error;
    return this.hasTeams;
  }

  /** Opens the change stream (before the snapshot, so nothing falls in between). */
  changes(onChange: (c: Change) => void, onStatus: (s: string) => void) {
    this.stopChanges();
    let ch = this.sb.channel(`app-${uuid()}`);
    for (const table of [...REALTIME, ...(this.hasTeams ? ["team_items"] : []), ...(this.hasGroups ? GROUP_TABLES : [])]) {
      ch = ch.on("postgres_changes" as never, { event: "*", schema: "public", table } as never, (p: any) => void this.translate(table, p).then((c) => c && onChange(c)));
    }
    ch.subscribe((status) => onStatus(status));
    this.channel = ch;
  }
  stopChanges() { if (this.channel) { void this.sb.removeChannel(this.channel); this.channel = null; } }

  private async translate(table: string, p: { eventType: string; new: any; old: any }): Promise<Change | null> {
    if (table === "computers") return null;
    // Someone joined, left, a role or a key changed: the store reads the groups again.
    if (GROUP_TABLES.includes(table)) return { table: "groups", op: "upsert", row: { id: "" } };
    if (table === "conversation_bots") {
      const l = p.eventType === "DELETE" ? p.old : p.new;
      if (p.eventType === "DELETE") this.index.unlink(l); else this.index.link(l);
      const row = this.index.rows.get(l.conversation_id);
      return row ? { table: "conversations", op: "upsert", row: this.index.withBotIds(row) as never } : null;
    }
    if (p.eventType === "DELETE") return { table: table as TableName, op: "delete", row: p.old };
    if (table === "conversations") return { table: "conversations", op: "upsert", row: (await this.open("conversations", this.index.withBotIds(p.new) as never)) as never };
    return { table: table as TableName, op: "upsert", row: (await this.open(table, p.new)) as never };
  }

  // ── broadcast channels ───────────────────────────────────────────────────

  /**
   * call:<id>: the Bot's voice in a call, {seq, text, mp3? or opus? (base64), done?, error?, turn?}; `onUp`
   * hears whether the channel is up as it changes (the call ends only after it's been down a while).
   */
  callAudio(callId: string, onChunk: (c: { seq: number; text: string; mp3?: string; opus?: string; done?: boolean; error?: string; turn?: string }) => void, onUp?: (up: boolean) => void) {
    const ch = this.sb.channel(`call:${callId}`).on("broadcast", { event: "audio" }, (m) => onChunk(m.payload as never))
      .subscribe((status) => onUp?.(status === "SUBSCRIBED"));
    return () => void this.sb.removeChannel(ch);
  }
  /** botd loads the voice model now and, for a call starting (conversationId), starts the Bot's first turn ahead. */
  async warmVoice(voice: string, conversationId?: string | null) {
    const payload: Record<string, string> = { voice };
    if (conversationId) payload.conversation_id = conversationId;
    const ch = this.sb.channel(`voice:${await this.userId()}`);
    try { await (ch as any).httpSend?.("warm", payload) ?? ch.send({ type: "broadcast", event: "warm", payload }); } finally { void this.sb.removeChannel(ch); }
  }

  // ── writes ───────────────────────────────────────────────────────────────

  /** The new Bot's id (create_bot returns the Bot, not its chat). */
  async createBot(name?: string) { return String(await this.rpc<string>("create_bot", { p_name: name ?? "Novo Bot" })).toLowerCase(); }
  async deleteGroup(id: string) { this.check(await this.sb.from("conversations").delete().eq("id", id).eq("kind", "group")); }
  /** The new group's id; made but without its id back is said, not passed in silence. */
  async createGroup(botIds: string[], title: string | null = null) {
    const id = await this.rpc<string | null>("create_group", { p_title: title ? await this.sealed(title) : null, p_bot_ids: botIds });
    if (!id) throw new Said("A equipe foi criada, mas não deu para abri-la agora. Ele aparece na lista em instantes.");
    return String(id).toLowerCase();
  }
  /** A folder (migration 39): made with a single Bot, and it can empty out. Without the migration, 2 or more go the old way. */
  async createFolder(title: string, botIds: string[]) {
    try {
      const id = await this.rpc<string | null>("create_folder", { p_title: await this.sealed(title), p_bot_ids: botIds });
      if (!id) throw new Said("A pasta foi criada, mas não deu para abri-la agora. Ela aparece na lista em instantes.");
      return String(id).toLowerCase();
    } catch (e) {
      if (missingFunction(e) && botIds.length >= 2) return this.createGroup(botIds, title);
      throw e;
    }
  }
  async removeFolderMember(conversationId: string, botId: string) {
    try { await this.rpc("remove_folder_member", { p_conversation: conversationId, p_bot: botId }); }
    catch (e) { if (missingFunction(e)) await this.removeGroupMember(conversationId, botId); else throw e; }
  }
  /** Reads back what was saved: an update that touched no row (or saved something else) used to pass in silence. */
  async setEngine(botId: string, engine: string | null) {
    const { data, error } = await this.sb.from("bots").update({ model: engine }).eq("id", botId).select("model");
    if (error) throw error;
    const row = (data as Array<{ model: string | null }> | null)?.[0];
    if (!row) throw new BrainNotSaved("O cérebro deste Bot não foi salvo: o servidor não aceitou a mudança. Tente de novo; se repetir, exporte a conversa com diagnóstico.");
    if ((row.model ?? null) !== engine) throw new BrainNotSaved(`O cérebro deste Bot não foi salvo: o servidor ficou com ${row.model ?? "Automático"}.`);
  }
  async setAvatar(botId: string, seed?: string, photo?: string | null) {
    const v: Record<string, unknown> = {};
    if (seed !== undefined) v.avatar_seed = seed;
    if (photo !== undefined) v.avatar_url = photo === "" ? null : photo;
    this.check(await this.sb.from("bots").update(v).eq("id", botId));
  }
  /** A message's text (null keeps it) and payload: pinning one, editing what you sent, a card's state. */
  async updateMessage(id: string, body: string | null, payload: JSONObject, conversationId?: string) {
    const v: Record<string, unknown> = { payload: conversationId ? await this.sealedPayloadIn(payload, conversationId) : await this.sealedPayload(payload) };
    if (body != null) v.body = conversationId ? await this.sealedIn(body, conversationId) : await this.sealed(body);
    this.check(await this.sb.from("messages").update(v).eq("id", id));
  }
  async updateDraft(messageId: string, body: string, payload: JSONObject) {
    this.check(await this.sb.from("messages").update({ body: await this.sealed(body), payload: await this.sealedPayload(payload) }).eq("id", messageId));
  }
  async setPinned(conversationId: string, pinned: boolean) { this.check(await this.sb.from("conversations").update({ pinned }).eq("id", conversationId)); }
  async setBotPinned(botId: string, pinned: boolean) { this.check(await this.sb.from("bots").update({ pinned }).eq("id", botId)); }
  async cancelRun(runId: string) { this.check(await this.sb.from("runs").update({ status: "cancelled" }).eq("id", runId).in("status", ["queued", "running", "waiting_user"])); }
  async setHidden(botId: string, hidden: boolean) { this.check(await this.sb.from("bots").update({ hidden }).eq("id", botId)); }
  /** Pauses one Bot (migration 40): what it's doing finishes; its queue waits. */
  async setPaused(botId: string, paused: boolean) { this.check(await this.sb.from("bots").update({ paused }).eq("id", botId)); }
  async setLibraryPins(botId: string, pins: string[]) { this.check(await this.sb.from("bots").update({ library_pins: pins }).eq("id", botId)); }
  async renameBot(botId: string, name: string) { this.check(await this.sb.from("bots").update({ name }).eq("id", botId)); }
  async deleteBot(botId: string) { this.check(await this.sb.from("bots").delete().eq("id", botId)); }
  async updateBot(botId: string, v: { label?: string | null; description?: string }) {
    const u: Record<string, unknown> = {};
    if (v.label !== undefined) u.label = v.label === "" ? null : v.label;
    if (v.description !== undefined) u.description = await this.sealed(v.description);
    this.check(await this.sb.from("bots").update(u).eq("id", botId));
  }

  /**
   * Who was @named: the app's own list whenever there's an "@" (the database's rule took "joao@ana.com" for
   * "@Ana"), and always when the text is sealed (the database can't read it). undefined: the database decides.
   */
  private async mentionsParam(body: string, convId: string): Promise<string[] | undefined> {
    const sealing = !!this.key || !!this.groupKey(convId);
    if (!body.includes("@")) return sealing ? [] : undefined;
    const ids = this.index.botIds(convId);
    // Members not known here yet (a group just made): readable text goes to the database's own rule.
    if (!ids.length && !sealing) return undefined;
    if (ids.length <= 1) return [];
    const { data, error } = await this.sb.from("bots").select("id,name").in("id", ids);
    if (error) return sealing ? [] : undefined;
    return ((data ?? []) as Array<{ id: string; name: string }>).filter((b) => mentions(body, b.name)).map((b) => b.id);
  }
  /** A group with colleagues whose key hasn't reached this device: nothing goes out until it has (sealed with
   *  your account's key instead, only you could read it: Pessoa7, 23/10). */
  private async groupKeyReady(conversationId: string) {
    if (!this.groupInfo.has(conversationId) || this.groupKey(conversationId)) return;
    await this.loadGroups().catch(() => {});
    if (!this.groupKey(conversationId)) throw new Said(GROUP_KEY_MISSING);
  }
  /**
   * `to`: only these Bots of a group (a reply, a name without @), not the usual @-rule; it also goes in
   * payload.to for botd (those answer, no quick read). A colleague in someone's group sends with group_send.
   */
  async send(conversationId: string, body: string, clientId: string, payload: JSONObject = {}, to?: string[] | null) {
    await this.groupKeyReady(conversationId);
    const p_mentions = to ?? (await this.mentionsParam(body, conversationId));
    const p = to?.length ? { ...payload, to } : payload;
    return this.rpc(this.isGuest(conversationId) ? "group_send" : "send_message", {
      p_conversation: conversationId, p_body: await this.sealedIn(body, conversationId), p_client_id: clientId, p_payload: await this.sealedPayloadIn(p, conversationId),
      ...(p_mentions !== undefined ? { p_mentions } : {}),
    });
  }
  /** A tap's answer to a card (`card`: that card's message), sent as yours but kept out of the chat (payload.card_answer). */
  sendAnswer(conversationId: string, body: string, clientId: string, card: string, replyTo: string | null = null, to: string[] | null = null) {
    return this.send(conversationId, body, clientId, { card_answer: card, ...(replyTo ? { reply_to: replyTo } : {}) }, to);
  }
  sendInThread = (conversationId: string, body: string, parentId: string) => this.send(conversationId, body, uuid().toUpperCase(), { thread_parent_id: parentId });
  sendCallMessage = (conversationId: string, body: string, payload: JSONObject) => this.send(conversationId, body, uuid().toUpperCase(), payload);
  /**
   * One message of a call (SupabaseStore.sendCallMessage): a turn, or the hang-up note. The turn's id is its
   * client_id, so a resend is the same message (and starts no second run); the hang-up note has one per call.
   */
  sendCall(m: CallMessage) {
    const payload: JSONObject = { voice_call: m.callId };
    if (m.end) {
      payload.call_end = true;
      if (m.late) payload.late = m.late.slice(0, 2000);
    } else {
      payload.voice = m.voice ?? ""; payload.speed = m.speed ?? 1;
      if (m.endedAt != null) payload.ended_at = m.endedAt;
      if (m.opus) payload.opus = true;
    }
    if (m.turn) payload.turn_id = m.turn;
    return this.send(m.conversationId, m.body, m.end ? `call-end-${m.callId}` : m.turn ?? uuid(), payload);
  }

  async renameGroup(id: string, title: string) { await this.rpc("rename_group", { p_conversation: id, p_title: await this.sealed(title) }); }
  /** Someone else's group (you're an admin there): your Bot visits it, answering from your computer (migration 53). */
  async addGroupMember(id: string, botId: string) {
    if (this.isGuest(id)) { await this.rpc("add_group_bots", { p_conversation: id, p_bot_ids: [botId] }); return; }
    await this.rpc("add_group_member", { p_conversation: id, p_bot: botId });
  }
  async removeGroupMember(id: string, botId: string) {
    // Someone else's group: your visiting Bot leaves through remove_group_bot (migration 53).
    if (this.isGuest(id)) { await this.rpc("remove_group_bot", { p_conversation: id, p_bot: botId }); return; }
    await this.rpc("remove_group_member", { p_conversation: id, p_bot: botId });
    // Your group with colleagues: a colleague's visiting Bot is their row, which the call above can't touch.
    if (this.groupInfo.has(id)) await this.rpc("remove_group_bot", { p_conversation: id, p_bot: botId }).catch(() => {});
  }

  async registerFile(f: { bot_id: string | null; conversation_id: string; name: string; mime: string; size_bytes: number; local_path: string; storage_path?: string }) {
    const { data, error } = await this.sb.from("files").insert({ user_id: await this.userId(), origin: "user_upload", ...f, name: await this.sealed(f.name) }).select("id").single();
    if (error) throw error;
    return (data as { id: string }).id;
  }
  /** A big file goes in pieces of this size, each sealed on its own, at "<path>.parts-N/0", "/1"… */
  static readonly partBytes = 32 * 1024 * 1024;
  /** Files up to 250 MB, videos up to 1 GB (AppModel.maxUploadBytes / maxVideoBytes). */
  static readonly maxUploadBytes = 250 * 1024 * 1024;
  static readonly maxVideoBytes = 1024 * 1024 * 1024;
  /** A file in Storage, opened (a file in pieces put back together). null when it can't be read or opened. */
  async download(storagePath: string): Promise<Uint8Array | null> {
    const n = partsOf(storagePath);
    const pieces = n ? Array.from({ length: n }, (_, i) => `${storagePath}/${i}`) : [storagePath];
    const out: Uint8Array[] = [];
    for (const path of pieces) {
      const { data, error } = await this.sb.storage.from("uploads").download(path);
      if (error || !data) return null;
      const plain = await openBytes(this.key, new Uint8Array(await data.arrayBuffer()));
      if (!plain) return null;
      out.push(plain);
    }
    if (out.length === 1) return out[0];
    const all = new Uint8Array(out.reduce((t, x) => t + x.length, 0));
    let at = 0; for (const x of out) { all.set(x, at); at += x.length; }
    return all;
  }
  /**
   * A file into Storage, sealed. In a group with colleagues it goes to the group's folder (its members read
   * it), sealed with its key. `read(start, length)` gives the bytes (a big file is read one piece at a time).
   */
  async upload(bytes: Uint8Array | { size: number; read: (start: number, length: number) => Promise<Uint8Array> }, name: string, mime: string, conversationId?: string) {
    const size = bytes instanceof Uint8Array ? bytes.length : bytes.size;
    const video = mime.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(name);
    if (size > (video ? Db.maxVideoBytes : Db.maxUploadBytes)) throw new Said(`${name} tem mais de ${video ? "1 GB" : "250 MB"}`);
    if (conversationId) await this.groupKeyReady(conversationId);
    const uid = await this.userId();
    const shared = !!conversationId && this.groupInfo.has(conversationId);
    const group = conversationId ? this.groupKey(conversationId) : null;
    const key = shared ? group?.key ?? null : this.key;
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    // Encrypted: the file in Storage has no name to read (only its kind); the name goes in files, sealed.
    const stored = key ? `${uuid()}${ext ? `.${ext}` : ""}` : `${uuid().slice(0, 6)}-${name.replace(/[^A-Za-z0-9._-]/g, "_")}`;
    let path = shared ? `groups/${conversationId}/${uid}/${stored}` : `${uid}/${stored}`;
    const sealIt = (d: Uint8Array) => (key ? sealBytes(key, d, group) : Promise.resolve(d));
    const put = async (p: string, d: Uint8Array) => {
      const { error } = await this.sb.storage.from("uploads").upload(p, d, { contentType: key ? "application/octet-stream" : mime, upsert: true });
      if (error) throw error;
    };
    const read = (start: number, length: number) => (bytes instanceof Uint8Array ? Promise.resolve(bytes.subarray(start, start + length)) : bytes.read(start, length));
    if (size <= Db.partBytes) await put(path, await sealIt(await read(0, size)));
    else {
      // In pieces, read one at a time; a piece that fails (a moment without signal) is tried again.
      const n = Math.ceil(size / Db.partBytes);
      path += `.parts-${n}`;
      for (let i = 0; i < n; i++) {
        const body = await sealIt(await read(i * Db.partBytes, Math.min(Db.partBytes, size - i * Db.partBytes)));
        for (let tries = 1; ; tries++) {
          try { await put(`${path}/${i}`, body); break; }
          catch (e) { if (tries >= 3) throw e; await new Promise((r) => setTimeout(r, 2000 * tries)); }
        }
      }
    }
    return { stored, path, size };
  }
  /** Someone else's group: a file registered as the owner's (group_add_file), so his botd brings it in. The file's id. */
  async addGroupFile(conversationId: string, name: string, mime: string, size: number, storagePath: string) {
    return String(await this.rpc<string>("group_add_file", { p_conversation: conversationId, p_name: await this.sealedIn(name, conversationId), p_mime: mime, p_size: size, p_storage_path: storagePath }));
  }

  async addConnector(d: { name: string; provider: string; catalogId: string | null; config: ConnectorConfig; approval: string; kind: string; skills: BundledSkill[] }) {
    const { data, error } = await this.sb.from("connectors").insert({
      user_id: await this.userId(), kind: d.kind, provider: d.provider, display_name: d.name, url: d.config.url ?? null,
      config: d.config, approval: d.approval, catalog_id: d.catalogId,
    }).select("id").single();
    if (error) throw error;
    const id = (data as { id: string }).id;
    if (d.skills.length) await this.addSkills(d.skills, id);
    return id;
  }
  async addSkills(skills: BundledSkill[], connectorId: string | null) {
    const uid = await this.userId();
    const rows = await Promise.all(skills.map(async (s) => ({ user_id: uid, name: s.name, slug: s.slug, when_to_use: await this.sealed(s.whenToUse), instructions: await this.sealed(s.instructions), status: "active", connector_id: connectorId })));
    this.check(await this.sb.from("skills").upsert(rows, { onConflict: "user_id,slug", ignoreDuplicates: true }));
  }
  async updateConnector(id: string, v: { status?: string; approval?: string; config?: ConnectorConfig }) { this.check(await this.sb.from("connectors").update(v).eq("id", id)); }
  async deleteConnector(id: string) { this.check(await this.sb.from("connectors").delete().eq("id", id)); }

  async setRoutineEnabled(id: string, enabled: boolean) { this.check(await this.sb.from("routines").update({ enabled, ...(enabled ? { next_run_at: null } : {}) }).eq("id", id)); }
  async deleteRoutine(id: string) { this.check(await this.sb.from("routines").delete().eq("id", id)); }
  async deleteSkill(id: string) { this.check(await this.sb.from("skills").delete().eq("id", id)); }
  async testRoutine(id: string) { this.check(await this.sb.from("routine_runs").insert({ user_id: await this.userId(), routine_id: id, scheduled_for: iso(), is_test: true, status: "queued" })); }
  async setRoutineHookSecret(id: string, secret: string, triggerConfig: JSONObject) { this.check(await this.sb.from("routines").update({ hook_secret: secret, trigger_config: triggerConfig }).eq("id", id)); }

  async toggleReaction(messageId: string, emoji: string) {
    const { data } = await this.sb.from("reactions").delete().eq("message_id", messageId).eq("by_kind", "user").eq("emoji", emoji).select("id");
    if (!data?.length) this.check(await this.sb.from("reactions").insert({ user_id: await this.userId(), message_id: messageId, by_kind: "user", emoji }));
  }
  async addMemory(botId: string, kind: string, text: string) { this.check(await this.sb.from("memories").insert({ user_id: await this.userId(), bot_id: botId, kind, text: await this.sealed(text) })); }
  async deleteMemory(id: string) { this.check(await this.sb.from("memories").delete().eq("id", id)); }
  async saveDraft(conversationId: string, draft: string) { this.check(await this.sb.from("conversations").update({ draft: await this.sealed(draft) }).eq("id", conversationId)); }
  async markRead(conversationId: string) {
    if (this.isGuest(conversationId)) { await this.rpc("group_mark_read", { p_conversation: conversationId }); return; }
    this.check(await this.sb.from("conversations").update({ last_read_at: isoSeconds() }).eq("id", conversationId));
  }
  async markUnread(conversationId: string, before: string) { this.check(await this.sb.from("conversations").update({ last_read_at: iso(new Date(Date.parse(before) - 1000)) }).eq("id", conversationId)); }
  /** `conversationId`, when the caller knows it, saves looking it up. A group with colleagues: sealed with its key; a colleague answers through group_answer. */
  async answer(questionId: string, answer: string, conversationId?: string | null) {
    const conv = conversationId ?? (this.groupInfo.size ? await this.conversationOf("questions", questionId) : null);
    if (conv && this.groupInfo.has(conv)) {
      await this.groupKeyReady(conv);
      await this.rpc(this.isGuest(conv) ? "group_answer" : "answer_question", { p_question: questionId, p_answer: await this.sealedIn(answer, conv) });
      return;
    }
    await this.rpc("answer_question", { p_question: questionId, p_answer: await this.sealed(answer) });
  }
  async dismiss(questionId: string) { this.check(await this.sb.from("questions").update({ status: "dismissed" }).eq("id", questionId).eq("status", "open")); }
  async decide(approvalId: string, approve: boolean, conversationId?: string | null) {
    const conv = conversationId ?? (this.groupInfo.size ? await this.conversationOf("approvals", approvalId) : null);
    // In someone's group: only a card of yours that isn't his alone (group_decide checks both).
    if (conv && this.isGuest(conv)) { await this.rpc("group_decide", { p_approval: approvalId, p_approve: approve }); return; }
    this.check(await this.sb.from("approvals").update({ status: approve ? "approved" : "rejected", decided_at: iso() }).eq("id", approvalId).eq("status", "pending"));
  }
  private async conversationOf(table: "questions" | "approvals", id: string): Promise<string | null> {
    const { data } = await this.sb.from(table).select("message_id").eq("id", id);
    const mid = (data?.[0] as { message_id?: string } | undefined)?.message_id;
    if (!mid) return null;
    const { data: m } = await this.sb.from("messages").select("conversation_id").eq("id", mid);
    return (m?.[0] as { conversation_id?: string } | undefined)?.conversation_id ?? null;
  }

  /** Copy of a Bot: same look, function, engine and memories, a chat of its own, no intro run. */
  async duplicateBot(botId: string) {
    const uid = await this.userId();
    const { data, error } = await this.sb.from("bots").select("name,label,description,avatar_seed,avatar_url,model").eq("id", botId).single();
    if (error) throw error;
    const src = (await this.open("bots", data as never)) as BotRow;
    const id = uuid(), conv = uuid();
    this.check(await this.sb.from("bots").insert({ id, user_id: uid, name: `${src.name} (cópia)`.slice(0, 60), label: src.label, description: await this.sealed(src.description), avatar_seed: src.avatar_seed, avatar_url: src.avatar_url, model: src.model }));
    // Several writes, not one transaction: if one fails, what was made goes away again.
    try {
      this.check(await this.sb.from("conversations").insert({ id: conv, user_id: uid, kind: "direct" }));
      this.check(await this.sb.from("conversation_bots").insert({ conversation_id: conv, bot_id: id, user_id: uid }));
      const { data: mems } = await this.sb.from("memories").select("kind,text").eq("bot_id", botId);
      for (const m of (mems ?? []) as Array<{ kind: string; text: string }>) {
        const opened = (await this.open("memories", m)) as { kind: string; text: string };
        this.check(await this.sb.from("memories").insert({ user_id: uid, bot_id: id, kind: opened.kind, text: await this.sealed(opened.text) }));
      }
    } catch (e) {
      await this.sb.from("conversations").delete().eq("id", conv).then(() => {}, () => {});
      await this.sb.from("bots").delete().eq("id", id).then(() => {}, () => {});
      throw e;
    }
    return conv;
  }

  /** The Bot in a chat, asked to the server (a chat just made, before Realtime brings it). */
  async botOfChat(conversationId: string): Promise<string | null> {
    const { data, error } = await this.sb.from("conversation_bots").select("bot_id").eq("conversation_id", conversationId).limit(1);
    if (error) throw error;
    return (data as Array<{ bot_id: string }> | null)?.[0]?.bot_id ?? null;
  }

  /**
   * A Bot from a template (.bots file or the marketplace, checked by export.checkTemplate): bot,
   * chat, skills, memories, intro run. If a step fails, what was made goes: half a Bot is worse than none.
   */
  async importBot(t: BotTemplate): Promise<NewBotIds> {
    const uid = await this.userId();
    const id = uuid(), conv = uuid();
    this.check(await this.sb.from("bots").insert({
      id, user_id: uid, name: t.name.trim().slice(0, 60), label: t.label ? t.label.slice(0, 40) : null,
      description: await this.sealed((t.description ?? "").slice(0, 20_000)), avatar_seed: t.avatarSeed || `m:0:${Math.floor(Math.random() * 12)}`,
      avatar_url: t.avatarUrl && t.avatarUrl.length < 400_000 ? t.avatarUrl : null, model: t.model ?? null,
    }));
    try {
      this.check(await this.sb.from("conversations").insert({ id: conv, user_id: uid, kind: "direct" }));
      this.check(await this.sb.from("conversation_bots").insert({ conversation_id: conv, bot_id: id, user_id: uid }));
      if (t.skills?.length) {
        const { data: existing } = await this.sb.from("skills").select("slug");
        const taken = new Set(((existing ?? []) as Array<{ slug: string }>).map((s) => s.slug));
        const rows = [];
        for (const s of t.skills.slice(0, 50)) {
          let slug = s.slug, n = 2;
          while (taken.has(slug)) slug = `${s.slug.slice(0, 36)}-${n++}`;
          taken.add(slug);
          rows.push({ user_id: uid, bot_id: id, name: s.name.slice(0, 60), slug, when_to_use: await this.sealed(s.whenToUse.slice(0, 300)), instructions: await this.sealed(s.instructions.slice(0, 30_000)), status: "active" });
        }
        this.check(await this.sb.from("skills").upsert(rows, { onConflict: "user_id,slug", ignoreDuplicates: true }));
      }
      for (const m of (t.memories ?? []).slice(0, 40)) {
        this.check(await this.sb.from("memories").insert({ user_id: uid, bot_id: id, kind: "fact", text: await this.sealed(m.slice(0, 500)) }));
      }
    } catch (e) {
      await this.sb.from("conversations").delete().eq("id", conv).then(() => {}, () => {});
      await this.sb.from("bots").delete().eq("id", id).then(() => {}, () => {});
      throw e;
    }
    // It speaks first: botd sees an introduction run for a Bot whose job is set (a failure here leaves a quiet Bot, not half a Bot).
    await this.sb.from("runs").insert({ user_id: uid, bot_id: id, conversation_id: conv, intro: true }).then(() => {}, () => {});
    return { chat: conv, bot: id };
  }

  // ── teams, folders, group rules (migration 0031) ───────────────────────────

  /** Makes a group a team (a leader and roles), changes it, or a plain group again (leader null); also rules and folders. */
  async setTeam(conversationId: string, leaderBotId: string | null, team: TeamInfo | null) {
    const sealedTeam = team && this.key ? await sealJSON(this.key, team) : team;
    this.check(await this.sb.from("conversations").update({ leader_bot_id: leaderBotId, team: sealedTeam }).eq("id", conversationId));
  }
  /** A note or a task: new or changed. */
  async saveTeamItem(item: TeamItemRow, isNew: boolean) {
    const row = {
      id: item.id, conversation_id: item.conversation_id, kind: item.kind, title: await this.sealed(item.title), body: await this.sealed(item.body),
      status: item.status, assignee_bot_id: item.assignee_bot_id, position: item.position,
    };
    if (isNew) this.check(await this.sb.from("team_items").insert(row));
    else this.check(await this.sb.from("team_items").update(row).eq("id", item.id));
  }
  async deleteTeamItem(id: string) { this.check(await this.sb.from("team_items").delete().eq("id", id)); }

  // ── usage, routines, skills ──────────────────────────────────────────────

  /** Every run's tokens and estimated cost since a moment (Usage.swift). */
  async usage(since: Date): Promise<UsageRow[]> {
    const { data, error } = await this.sb.from("runs").select("bot_id,created_at,input_tokens,output_tokens,cost_microusd")
      .gte("created_at", since.toISOString()).order("created_at", { ascending: false }).limit(10_000);
    if (error) throw error;
    return (data ?? []) as UsageRow[];
  }
  /** A routine from a JSON file: a cron one without next_run_at (botd works it out); a one-off ("em") at that moment, then it turns off. */
  async createRoutine(botId: string, item: RoutineImportItem) {
    this.check(await this.sb.from("routines").insert({
      user_id: await this.userId(), bot_id: botId, name: await this.sealed(item.name), instructions: await this.sealed(item.instructions),
      cron: item.cron, timezone: item.timezone, enabled: true, trigger: "schedule", next_run_at: item.at ? item.at.toISOString() : null,
      trigger_config: item.at ? { once: true } : {},
    }));
  }
  async setRoutineConfig(id: string, triggerConfig: JSONObject) { this.check(await this.sb.from("routines").update({ trigger_config: triggerConfig }).eq("id", id)); }
  /** A skill into the library (null: every Bot's) or back to one Bot. */
  async setSkillOwner(id: string, botId: string | null) { this.check(await this.sb.from("skills").update({ bot_id: botId }).eq("id", id)); }

  // ── your private channel to botd ("secrets:<id>", migration 29) ──────────

  /** A sign-in card answered: the values (null: dismissed) go to botd over the private channel, never into the chat.
   *  `{ undo: "1" }` on a message sent for you (relay_send) is its Desfazer. */
  async sendLogin(messageId: string, values: Record<string, string> | null) {
    const msg: Record<string, unknown> = { message_id: messageId };
    if (values) msg.values = await this.sealed(JSON.stringify(values));
    else msg.dismiss = true;
    await this.sendPrivate("login", msg, `O ${HOST} não conseguiu preencher.`);
  }
  /** A key card answered (botd keys.ts): the key (null: Agora não) goes sealed to botd, never into the chat. */
  async sendKey(messageId: string, value: string | null) {
    const msg: Record<string, unknown> = { message_id: messageId };
    if (value != null) msg.value = await this.sealed(value); else msg.dismiss = true;
    await this.sendPrivate("key_put", msg, `O ${HOST} não conseguiu guardar a chave.`);
  }
  /** Ajustes › Chaves (botd keys.ts): "keys_list", "key_put" (name, value) or "key_delete" (name); the list after. */
  async manageKeys(event: "keys_list" | "key_put" | "key_delete", name?: string | null, value?: string | null): Promise<KeyEntry[]> {
    const msg: Record<string, unknown> = {};
    if (name) msg.name = name;
    if (value != null) msg.value = await this.sealed(value);
    const answer = await this.sendPrivate(event, msg, `O ${HOST} não respondeu.`);
    return (Array.isArray(answer.keys) ? answer.keys : []).filter((k: any) => typeof k?.name === "string").map((k: any) => ({ name: k.name, last4: typeof k.last4 === "string" ? k.last4 : "" }));
  }
  /** Meus dados › Logins (botd saved-logins.ts): the list after (never a password); a new password goes sealed. */
  async manageLogins(event: "logins_list" | "logins_allow" | "logins_password" | "logins_delete", host?: string | null, allowed?: Allowed | null, password?: string | null): Promise<unknown[]> {
    const msg: Record<string, unknown> = {};
    if (host) msg.host = host;
    if (allowed != null) msg.allowed = allowed;
    if (password != null) msg.value = await this.sealed(password);
    const answer = await this.sendPrivate(event, msg, `O ${HOST} não respondeu.`);
    if (!Array.isArray(answer.logins)) throw new Said(`O ${HOST} respondeu sem os logins. Atualize o Bots no ${HOST}.`);
    return answer.logins;
  }
  /** Meus dados › Contatos (botd contact-info.ts): null reads them, a change (JSON text) goes sealed; the CPF only as its end. */
  async manageContact(change: string | null): Promise<Record<string, unknown>> {
    const answer = await this.sendPrivate(change == null ? "contact_get" : "contact_set", change == null ? {} : { value: await this.sealed(change) }, `O ${HOST} não respondeu.`);
    if (!answer.contact || typeof answer.contact !== "object") throw new Said(`O ${HOST} respondeu sem os dados. Atualize o Bots no ${HOST}.`);
    return answer.contact as Record<string, unknown>;
  }
  /** The lock screen's QR answered by the iPhone (KeyHandoff): the sealed key for this request, as it comes; returns the stop. */
  async onKeyHandoff(request: string, got: (sealed: string) => void): Promise<() => void> {
    const ch = this.sb.channel(`secrets:${await this.userId()}`, { config: { private: true } })
      .on("broadcast", { event: "key_handoff" }, (m) => { if (m.payload?.request === request && typeof m.payload?.sealed === "string") got(m.payload.sealed as string); })
      .subscribe();
    return () => { void this.sb.removeChannel(ch); };
  }
  /** Testar conexão on an app (botd secret-relay.ts "app_check"): how many tools, or why none (Pessoa3, 30/10). */
  async checkApp(id: string): Promise<AppCheck> {
    const answer = await this.sendPrivate("app_check", { id }, `O ${HOST} não respondeu.`, 60_000);
    if (typeof answer.ok !== "boolean") throw new Said(`O ${HOST} ainda não sabe testar apps. Atualize o Bots nele.`);
    return answer.ok ? { kind: "ok", tools: Array.isArray(answer.tools) ? answer.tools.length : 0 } : { kind: "failed", why: typeof answer.why === "string" ? answer.why : "Não conectou." };
  }
  /** Preparar › Pastas (botd folder-access.ts): "ok", "pending" or "denied" per protected folder, asked now. */
  async checkFolders(): Promise<Record<string, string>> {
    const answer = await this.sendPrivate("folders_check", {}, `O ${HOST} não respondeu.`);
    if (!answer.folders || typeof answer.folders !== "object") throw new Said(`O ${HOST} respondeu sem as pastas. Atualize o Bots no ${HOST}.`);
    return Object.fromEntries(Object.entries(answer.folders as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  }
  /** Ajustes › Pagamentos (botd payments.ts): null reads them, a value saves it; what's on botd's side after. */
  async managePayments(change: PaymentInfo | null): Promise<PaymentInfo> {
    const answer = await this.sendPrivate(change ? "payments_set" : "payments_get", change ? paymentsMessage(change) : {}, `O ${HOST} não respondeu.`);
    if (!answer.payments || typeof answer.payments !== "object") throw new Said(`O ${HOST} respondeu sem os pagamentos. Atualize o Bots no ${HOST}.`);
    return paymentsFrom(answer.payments);
  }
  /** Ajustes › 1Password (botd onepassword.ts): null reads it, a value saves it. */
  async manageOnePassword(change: { enabled: boolean; bots: string[] } | null): Promise<OnePasswordInfo> {
    const answer = await this.sendPrivate(change ? "onepassword_set" : "onepassword_get", change ? { enabled: change.enabled, bots: change.bots } : {}, `O ${HOST} não respondeu.`);
    if (!answer.onepassword || typeof answer.onepassword !== "object") throw new Said(`O ${HOST} respondeu sem o 1Password. Atualize o Bots no ${HOST}.`);
    return onePasswordFrom(answer.onepassword);
  }
  /** Atualizar on an engine's update notice: botd runs that CLI's own update (a few minutes at most); `progress` gets its percentage. */
  async updateEngine(id: string, progress?: (pct: number) => void) {
    await this.sendPrivate("engine_update", { engine: id }, `O ${HOST} não conseguiu atualizar.`, 330_000, progress);
  }
  /** "Ouvir" in a call's voices: one sentence in that voice, as MP3, from botd. */
  async previewVoice(voice: string, speed: number, text: string): Promise<Uint8Array> {
    const answer = await this.sendPrivate("voice_preview", { voice, speed, text }, `A voz do ${HOST} não respondeu.`, 30_000);
    if (typeof answer.mp3 !== "string") throw new Said(`A voz do ${HOST} não respondeu.`);
    return Uint8Array.from(atob(answer.mp3), (c) => c.charCodeAt(0));
  }
  /**
   * The bar under a selected passage in a page (SupabaseStore.pageAssist, botd page-assist.ts): the page's Bot rewrites
   * or explains it, quietly (no message in its chat). Asked over your private channel; `onText` gets its words so far
   * as they're written ("assist_text", from the first botd that answers). Resolves when it's done, rejects with why
   * it couldn't; `signal` stops it (botd hears "page_assist_stop").
   */
  async pageAssist(r: { pageId: string; action: string; instruction: string; selection: string; paragraph: string }, onText: (text: string) => void, signal: AbortSignal): Promise<void> {
    const ch = this.sb.channel(`secrets:${await this.userId()}`, { config: { private: true } });
    const nonce = uuid().toUpperCase();
    const message = { page_id: r.pageId, action: r.action, instruction: await this.sealed(r.instruction), selection: await this.sealed(r.selection), paragraph: await this.sealed(r.paragraph), nonce };
    let heard = false, from: string | null = null, order = Promise.resolve();
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    try {
      await new Promise<void>((resolve, reject) => {
        const stop = () => { void ch.send({ type: "broadcast", event: "page_assist_stop", payload: { nonce } }).catch(() => {}); reject(new DOMException("Parou", "AbortError")); };
        if (signal.aborted) { reject(new DOMException("Parou", "AbortError")); return; }
        signal.addEventListener("abort", stop, { once: true });
        const mine = (m: { payload?: Record<string, unknown> } & Record<string, unknown>) => m.payload?.nonce === nonce;
        // The first 15 s decide whether botd is there; then it has its time to write.
        timers.push(setTimeout(() => { if (!heard) reject(new Said(`O ${HOST} não respondeu. Abra o Bots no ${HOST} (com o agente ligado) e tente de novo.`)); }, 15_000));
        timers.push(setTimeout(() => reject(new Said("O Bot demorou demais. Tente de novo.")), 165_000));
        ch.on("broadcast", { event: "assist_text" }, (m) => {
          if (!mine(m)) return;
          const src = String(m.payload?.src ?? "");
          if (from == null) from = src; else if (from !== src) return;
          heard = true;
          const raw = String(m.payload?.text ?? ""), done = m.payload?.done === true;
          // Opened one after the other, so the words never arrive out of order.
          order = order.then(async () => {
            const t = await openText(this.key, raw);
            if (signal.aborted) return;
            onText(t ?? raw);
            if (done) resolve();
          });
        })
          .on("broadcast", { event: "failed" }, (m) => { if (mine(m)) reject(new Said(String(m.payload?.why ?? "O Bot não conseguiu agora."))); })
          .subscribe((status) => {
            if (status === "SUBSCRIBED") void ch.send({ type: "broadcast", event: "page_assist", payload: message });
            else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Said(`O ${HOST} não respondeu. Abra o Bots no ${HOST} (com o agente ligado) e tente de novo.`));
          });
      });
    } finally {
      timers.forEach(clearTimeout);
      // The stop goes before the channel does.
      setTimeout(() => void this.sb.removeChannel(ch), signal.aborted ? 500 : 0);
    }
  }
  /**
   * One message to botd over your private channel, waiting for its answer ("saved" / "failed", same nonce):
   * the answer's payload. `progress`: botd's "engine_progress" for this request while it waits.
   */
  private async sendPrivate(event: string, message: Record<string, unknown>, refused: string, wait = 15_000, progress?: (pct: number) => void): Promise<Record<string, any>> {
    const ch = this.sb.channel(`secrets:${await this.userId()}`, { config: { private: true } });
    const nonce = uuid().toUpperCase();
    const noAnswer = `O ${HOST} não respondeu. Abra o Bots no ${HOST} (com o agente ligado) e tente de novo.`;
    try {
      const outcome = await new Promise<{ ok: true; p: Record<string, any> } | { ok: false; why: string }>((resolve, reject) => {
        const timer = setTimeout(() => resolve({ ok: false, why: "" }), wait);
        const mine = (m: { payload?: Record<string, unknown> } & Record<string, unknown>) => m.payload?.nonce === nonce;
        ch.on("broadcast", { event: "saved" }, (m) => { if (mine(m)) { clearTimeout(timer); resolve({ ok: true, p: m.payload as Record<string, any> }); } })
          .on("broadcast", { event: "failed" }, (m) => { if (mine(m)) { clearTimeout(timer); resolve({ ok: false, why: String(m.payload?.why ?? refused) }); } })
          .on("broadcast", { event: "engine_progress" }, (m) => { if (progress && mine(m) && typeof m.payload?.pct === "number") progress(m.payload.pct as number); })
          .subscribe((status) => {
            if (status === "SUBSCRIBED") void ch.send({ type: "broadcast", event, payload: { ...message, nonce } });
            else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") { clearTimeout(timer); reject(new Said(noAnswer)); }
          });
      });
      if (!outcome.ok) throw new Said(outcome.why || noAnswer);
      return outcome.p;
    } finally { void this.sb.removeChannel(ch); }
  }

  // ── groups with colleagues (migration 49, GroupPeople.swift) ─────────────

  groupOf = (conversationId: string) => this.groupInfo.get(conversationId) ?? null;
  groupKey = (conversationId: string) => this.groupKeys.get(conversationId) ?? null;
  /** Someone else's group you're in (not yours). */
  isGuest = (conversationId: string) => { const g = this.groupInfo.get(conversationId); return !!g && g.ownerId !== this.me; };
  /** The groups you own or joined, as they are now (members, roles, what's freed, keys opened). */
  async groups(): Promise<GroupInfo[]> { await this.loadGroups(); return [...this.groupInfo.values()]; }
  /**
   * Who's in each group, what's freed there, and the group's key (opened with this account's key). Your public
   * key goes up first, so the owner of a group you join can seal the key to you. Before migration 49: no groups.
   */
  async loadGroups() {
    const me = (await this.userId()).toLowerCase();
    this.me = me;
    const { data: people, error } = await this.sb.from("conversation_members").select("conversation_id,user_id,role,name,last_read_at");
    if (error) return;
    this.hasGroups = true;
    if (this.key) {
      const pair = await accountKeyPair(this.key.raw);
      await this.sb.from("user_keys").upsert({ user_id: me, public_key: pair.publicKey }, { onConflict: "user_id" }).then(() => {}, () => {});
    }
    const { data: settings } = await this.sb.from("group_settings").select("conversation_id,user_id,permissions");
    const { data: copies } = await this.sb.from("group_keys").select("conversation_id,sealed").eq("user_id", me);
    const info = new Map<string, GroupInfo>();
    for (const p of (people ?? []) as Array<{ conversation_id: string; user_id: string; role: string; name: string | null; last_read_at: string | null }>) {
      const g = info.get(p.conversation_id) ?? { conversationId: p.conversation_id, ownerId: "", people: [], permissions: {} };
      const person: GroupPerson = { conversationId: p.conversation_id, userId: p.user_id, role: p.role, name: p.name ?? "", lastReadAt: p.last_read_at, photo: null };
      g.people.push(person);
      if (p.role === "owner") g.ownerId = p.user_id;
      info.set(p.conversation_id, g);
    }
    for (const st of (settings ?? []) as Array<{ conversation_id: string; user_id: string; permissions: GroupPermissions | null }>) {
      const g = info.get(st.conversation_id);
      if (!g) continue;
      g.permissions = st.permissions ?? {};
      if (!g.ownerId) g.ownerId = st.user_id;
    }
    const keys = new Map<string, GroupKey>();
    if (this.key) {
      for (const c of (copies ?? []) as Array<{ conversation_id: string; sealed: string }>) {
        const raw = await openGroupKey(this.key.raw, c.sealed);
        if (raw) keys.set(c.conversation_id, await addGroupKey(raw));
      }
    }
    // Their photos (migration 52); without it yet, initials as before.
    if (info.size) {
      const { data: photos, error: pe } = await this.sb.rpc("group_photos");
      if (!pe) {
        const byUser = new Map(((photos ?? []) as Array<{ user_id: string; avatar_url: string | null }>).map((x) => [String(x.user_id).toLowerCase(), x.avatar_url]));
        for (const g of info.values()) for (const p of g.people) p.photo = byUser.get(p.userId.toLowerCase()) ?? null;
      }
    }
    this.groupInfo = info;
    this.groupKeys = keys;
    this.groupsLoadedAt = Date.now();
  }
  /** Signing out: no group's key stays in memory. */
  forgetGroups() { this.groupInfo = new Map(); this.groupKeys = new Map(); this.me = null; this.hasGroups = false; this.groupsLoadedAt = 0; forgetGroupKeys(); }
  /** A group of yours becomes one people can join: you're its owner. */
  async shareGroup(conversationId: string, name: string) {
    await this.rpc("share_group", { p_conversation: conversationId, p_name: name.slice(0, 80) });
    await this.loadGroups();
  }
  /** A new invite code (owner or admin), good for `hours`. */
  async createInvite(conversationId: string, hours: number) { return String(await this.rpc<string>("create_invite", { p_conversation: conversationId, p_hours: hours })); }
  /** In through a link's code; the group's conversation id. Your public key goes first: the owner's botd seals the key to it. */
  async joinGroup(code: string, name: string) {
    await this.loadGroups();
    const conv = String(await this.rpc<string>("join_group", { p_code: code, p_name: name.slice(0, 80) }));
    await this.loadGroups();
    return conv;
  }
  async setMemberRole(conversationId: string, userId: string, admin: boolean) {
    await this.rpc("set_member_role", { p_conversation: conversationId, p_user: userId, p_role: admin ? "admin" : "member" });
    await this.loadGroups();
  }
  /** Takes someone out (you, to leave). */
  async removeMember(conversationId: string, userId: string) {
    await this.rpc("remove_member", { p_conversation: conversationId, p_user: userId });
    await this.loadGroups();
  }
  async setGroupPermissions(conversationId: string, permissions: GroupPermissions) {
    this.check(await this.sb.from("group_settings").upsert({ conversation_id: conversationId, user_id: await this.userId(), permissions }, { onConflict: "conversation_id" }));
    await this.loadGroups();
  }

  // ── living pages (migration 47) ──────────────────────────────────────────

  /** The latest pages without their text (a page holds up to 600 kB; 300 of them would be a slow start). */
  async pages(): Promise<PageRow[]> {
    return (await this.all("pages", (b) => b.select("id, conversation_id, bot_id, title, note, version, changed, updated_by_kind, updated_by_bot_id, routine_id, created_at, updated_at")
      .order("updated_at", { ascending: false }).limit(300))) as never;
  }
  /** One page, whole; null when it was deleted. */
  async page(id: string): Promise<PageRow | null> {
    return ((await this.all("pages", (b) => b.eq("id", id).limit(1)))[0] as never) ?? null;
  }
  async pageVersions(pageId: string): Promise<PageVersionRow[]> {
    return (await this.all("page_versions", (b) => b.eq("page_id", pageId).order("version", { ascending: false }).limit(50))) as never;
  }
  /** Your edit, only on top of `baseVersion` (checked by the update itself): false when the page moved on since. The new number is the database's. */
  async savePage(id: string, title: string | null, html: string, baseVersion: number): Promise<boolean> {
    const row: Record<string, unknown> = { html: await this.sealed(html), updated_by_kind: "user" };
    if (title != null) row.title = await this.sealed(title);
    const { data, error } = await this.sb.from("pages").update(row).eq("id", id).eq("version", baseVersion).select("id");
    if (error) throw error;
    return !!data?.length;
  }
  async deletePage(id: string) { this.check(await this.sb.from("pages").delete().eq("id", id)); }
  /** A message about a page (payload.page_id): botd tells the Bot which page you mean. */
  sendAboutPage(conversationId: string, body: string, clientId: string, pageId: string) { return this.send(conversationId, body, clientId, { page_id: pageId }); }

  // ── presence ("presence:<id>"): where you are, and what to wake ─────────

  private async presence(event: string, payload: Record<string, unknown>) {
    const uid = await this.userId().catch(() => null);
    if (!uid) return;
    const ch = this.sb.channel(`presence:${uid}`);
    try { await (ch as any).httpSend?.(event, payload) ?? ch.send({ type: "broadcast", event, payload }); } catch { /* best effort */ } finally { void this.sb.removeChannel(ch); }
  }
  /** "This device is in use" (every 30 s while it is): notices go only where you are. */
  sayInUse = (active = true) => this.presence(active ? "active" : "inactive", { device: THIS_DEVICE });
  /** A click on a sleeping Bot's Computador tab: botd opens that Bot's screen (and wakes the computer) now. */
  sayOpenScreen = (botId: string) => this.presence("screen", { bot_id: botId });
  /** Back to sleep (you left its chat 30 s ago and it isn't working): botd frees its screen. */
  sayRestScreen = (botId: string) => this.presence("screen_rest", { bot_id: botId });
  /** You started typing in a conversation: botd wakes the Bots' computer ahead if its Bot uses it. */
  sayTyping = (conversationId: string) => this.presence("typing", { conversation_id: conversationId });
  /** The other devices saying they're in use ("mac", "ios"…); returns the unsubscribe. */
  inUseElsewhere(onDevice: (device: string) => void) {
    let ch: RealtimeChannel | null = null, stopped = false;
    void this.userId().then((uid) => {
      if (stopped) return;
      ch = this.sb.channel(`presence:${uid}`).on("broadcast", { event: "active" }, (m) => { const d = (m.payload as { device?: string })?.device; if (d) onDevice(d); }).subscribe();
    }).catch(() => {});
    return () => { stopped = true; if (ch) void this.sb.removeChannel(ch); };
  }

  /** Re-reads one table's rows for an export (files of a Bot, everything for Exportar tudo). */
  async allRows(table: string) {
    const { data } = await this.sb.from(table).select();
    return Promise.all(((data ?? []) as Record<string, unknown>[]).map((r) => this.open(table, r)));
  }
}

/** PostgREST's "no such function" (a migration not run yet). */
function missingFunction(e: unknown) {
  const s = JSON.stringify(e) + String((e as Error)?.message ?? "");
  return s.includes("PGRST202") || s.includes("Could not find the function");
}
/** How many pieces a stored path has ("…mov.parts-31"), or null for a file in one piece. */
export function partsOf(storagePath: string): number | null {
  const m = /\.parts-(\d+)$/.exec(storagePath);
  return m ? Number(m[1]) : null;
}

export type { AttachmentJSON };
