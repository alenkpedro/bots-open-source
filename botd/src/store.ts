// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Local data layer. Same tables and snake_case columns as replica/schema.sql, so
// /replica-backend can swap this file for Supabase without touching the apps.
// Persists to a JSON file; every change is broadcast to subscribers (the SSE stream).

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export type Bot = {
  id: string; name: string; label: string | null; description: string;
  avatar_seed: string; avatar_url?: string | null; model: string | null; pinned: boolean; hidden: boolean;
  /** Paused (migration 40): what it's doing finishes, and its queue waits until you resume it. */
  paused?: boolean;
  created_at: string; updated_at: string;
};
export type Conversation = {
  id: string; kind: "direct" | "group" | "pair"; title: string | null; bot_ids: string[];
  last_message_at: string | null; last_read_at: string | null; draft: string;
  created_at: string; updated_at: string;
  /** A team: its leader (answers what names nobody) and each member's role (teams.ts). */
  leader_bot_id?: string | null; team?: {
    roles?: Record<string, string>; about?: string; rules?: string; folder?: boolean;
    /** A folder shown as a server (Alex, 12/11): one letter or emoji and a colour (an index into the app's BotHue). */
    icon?: string; hue?: number;
    /** The server's photo, set and drawn by the apps (a small data URL). botd doesn't read it. */
    photo?: string;
  } | null;
};
export type MessageKind = "text" | "file" | "question" | "approval" | "status" | "connector_card" | "handoff" | "draft" | "voice" | "chart" | "widget";
export type Message = {
  id: string; conversation_id: string; author_kind: "user" | "bot" | "system";
  author_bot_id: string | null; kind: MessageKind; body: string;
  payload: Record<string, unknown>; status: "pending" | "streaming" | "done" | "error";
  client_id: string | null; created_at: string; updated_at: string;
  /** In a thread: the message it hangs from. */
  thread_parent_id?: string | null;
  /** In a group with colleagues (migration 49): the person who wrote it, when it isn't the owner. */
  author_user_id?: string | null;
};

/** "conversation:bot" → the thread that Bot is answering in right now (set by the agent for a
 *  run started from a message in a thread). Every message the Bot writes meanwhile goes there. */
export const threadRoutes = new Map<string, string>();
/** "conversation:bot" → the voice call that Bot is answering right now. What it says on a call
 *  stays in the call (payload.voice_call), apart from the chat, like what you said. */
export const callRoutes = new Map<string, string>();
export function routeToThread<R>(table: string, row: R): R {
  const m = row as unknown as Partial<Message>;
  if (table !== "messages" || m.author_kind !== "bot" || !m.author_bot_id) return row;
  const key = `${m.conversation_id}:${m.author_bot_id}`;
  const parent = m.thread_parent_id ? null : threadRoutes.get(key);
  const call = callRoutes.get(key);
  let out = parent ? { ...row, thread_parent_id: parent } as R : row;
  if (call && !(m.payload as Record<string, unknown> | undefined)?.voice_call) out = { ...out, payload: { ...(m.payload ?? {}), voice_call: call } } as R;
  return out;
}
export type Question = {
  id: string; message_id: string; bot_id: string; prompt: string; options: string[];
  allow_custom: boolean; answer: string | null; status: "open" | "answered" | "dismissed";
  answered_at: string | null; created_at: string;
};
export type Approval = {
  id: string; message_id: string; bot_id: string; run_id: string | null;
  kind: "shell" | "local_exec" | "email_draft" | "step"; summary: string;
  payload: Record<string, unknown>; status: "pending" | "approved" | "rejected" | "expired";
  decided_at: string | null; created_at: string;
  /** In a group with colleagues: only the owner decides it (it touches his Mac or accounts); otherwise who asked may. */
  owner_only?: boolean;
};

/** A group with colleagues (migration 49): the owner's conversation that other people joined by a link. */
export type GroupPerson = { user_id: string; role: "owner" | "admin" | "member"; name: string };
export type SharedGroup = {
  conversation_id: string; owner_id: string; people: GroupPerson[];
  /** Someone else's group with Bots of yours in it (migration 53): they visit, answering from this computer.
   *  `me` is this account, whose "(your user)" it is there. */
  visiting?: boolean; me?: string;
  /** What the owner freed for this group, besides talking and searching the web. */
  permissions: { computer?: boolean; commands?: boolean; connectors?: string[]; team?: boolean; relay?: boolean; files?: boolean;
    /** One Bot's own permissions here, over the group's (Alex, 25/10: "permissão por ferramenta e por Bot"). */
    bots?: Record<string, { computer?: boolean; commands?: boolean; connectors?: string[]; team?: boolean; relay?: boolean; files?: boolean }> };
};
export type Run = {
  id: string; bot_id: string; conversation_id: string; trigger_message_id: string | null;
  /** Set when a routine started this run. */
  routine_id?: string | null;
  model: string; status: "queued" | "running" | "waiting_user" | "done" | "error" | "cancelled";
  intro: boolean;
  /** Engine that ran it ("cli:claude", "local:ollama/qwen3"…) and that engine's session, to continue the conversation. */
  engine?: string | null; engine_session?: string | null; error: string | null; started_at: string | null; finished_at: string | null;
  /** What it spent (usage.ts): tokens and an estimated cost in micro-dollars. */
  input_tokens?: number; output_tokens?: number; cost_microusd?: number;
  created_at: string;
};
export type FileRow = {
  id: string; bot_id: string | null; conversation_id: string | null; message_id: string | null;
  origin: "user_upload" | "bot_output"; name: string; mime: string; size_bytes: number;
  local_path: string; created_at: string;
};
export type Memory = {
  id: string; bot_id: string; kind: "preference" | "fact" | "summary"; text: string;
  source_run_id: string | null; created_at: string; updated_at: string;
};
export type Reaction = {
  id: string; message_id: string; by_kind: "user" | "bot"; by_bot_id: string | null; emoji: string; created_at: string;
};
export type Skill = {
  id: string; name: string; slug: string; when_to_use: string; instructions: string;
  status: "draft" | "active" | "archived"; bot_id: string | null; created_at: string; updated_at?: string;
  /** Came with a connector: counts only while that app is connected. */
  connector_id?: string | null;
};
export type Routine = {
  id: string; bot_id: string; name: string;
  /** 5-field cron, read in `timezone`. At least 5 minutes between runs. */
  cron: string; timezone: string; instructions: string; enabled: boolean;
  next_run_at: string | null; last_run_at: string | null; created_at: string; updated_at: string;
  /** 'schedule' (cron) or 'github' (a webhook wakes it; cron is empty). */
  trigger?: "schedule" | "github" | "slack" | "email" | "calendar" | "drive" | "notion" | "webhook" | "message"; trigger_config?: { repo?: string; events?: string[]; service?: string; hits?: { hour: string; n: number }; channel?: string; keywords?: string[]; once?: boolean; trusted?: boolean; query?: string; since?: string; seen?: string[]; check?: { url?: string; command?: string; when?: "changed" | "ok"; last?: string };
    /** The steps on the Mac's apps it recorded last time it went well (Cua Driver), replayed first next time. */
    replay?: string;
    /** calendar: minutes before each event, a word its title has, only meetings with guests, events already run (id@start). */
    minutes_before?: number; with_guests?: boolean; fired?: string[]; account?: string;
    /** drive: the folder as asked, then found; notion: the page, its connector and the last fingerprint. */
    folder?: string; folder_id?: string; folder_name?: string; primed?: boolean; page?: string; title?: string; connector_id?: string; last?: string;
    /** What the user has to fix for it to keep looking (a reconnect), shown in its card. */
    problem?: string;
    /** When it turned itself off after failing too many times in a row: failures before that don't count again. */
    failures_since?: string }; hook_secret?: string;
};
export type RoutineRun = {
  id: string; routine_id: string; run_id: string | null; scheduled_for: string; is_test: boolean;
  status: "queued" | "running" | "done" | "error" | "skipped"; summary: string | null; created_at: string;
  /** What woke an event routine (a summary of the GitHub delivery). */
  event?: Record<string, unknown> | null;
};
export type Connector = {
  id: string; kind: "mcp" | "oauth" | "builtin"; provider: string; display_name: string;
  url: string | null; status: "connected" | "needs_auth" | "error" | "disabled";
  /** How to reach the MCP server (never the secret): see migration 0013. */
  config: ConnectorConfig; approval: "ask" | "auto" | "free"; catalog_id: string | null;
  created_at: string; updated_at: string;
};
export type ConnectorConfig = {
  transport?: "http" | "stdio"; url?: string; command?: string; args?: string[];
  secret?: { as: "header" | "env" | "query" | "oauth"; name?: string; prefix?: string };
  /** Bots that don't use this app (set in the Bot's profile). New Bots use every app. */
  off_for?: string[];
  /** Composio in one click: botd makes the session with the key (composio.ts); no address to paste. */
  composio?: boolean;
  /** A server that comes with botd (asaas-mcp.ts), for an app without one of its own. */
  builtin?: "asaas";
};
export type Settings = {
  timezone: string; language: string; default_model: string; onboarding_done: boolean;
  /** Commands on the Mac itself: always_ask (default), auto_review (read-only ones pass), off. */
  local_execution?: "always_ask" | "auto_review" | "allow_all" | "off";
  /** Your own auto-review rules (command prefixes). */
  auto_review_rules?: { allow?: string[]; ask?: string[]; policy?: string; per_bot?: Record<string, string[]>; folders?: string[]; muted_bots?: string[];
    /** Ajustes › Aprovações (Iago, tela 3): what you ordered in your own words goes, with Desfazer (default on);
     *  what the Bot decides on its own asks first (default on). */
    direct_orders?: boolean; ask_own?: boolean;
    /** Ajustes: the main Bot offers up to 3 tasks once a day (proactive.ts); off unless turned on. */
    proactive?: boolean };
  /** What the person wants to be called (their profile in the apps). */
  display_name?: string | null;
  /** "Pausar todos os Bots": no run starts while true. */
  bots_paused?: boolean;
  /** The main Bot (the star): the others can turn to it; it can delegate to them. */
  primary_bot_id?: string | null;
  /** Bots na nuvem: a standby copy in the cloud works while this Mac is off. */
  cloud_standby?: boolean;
  /** Modo direto (Ajustes): the Bots don't narrate their steps; only the result and errors reach the chat. */
  direct_mode?: boolean;
  /** "Informar minha cidade" (Ajustes › Privacidade): this Mac's approximate city goes to the admin's live map (city.ts). */
  share_city?: boolean;
};

/** The main Bot: the one chosen, else the oldest. */
/**
 * The user's own message at the start of a chain of Bots (a handoff, an @mention, a task on the board):
 * the work another Bot passes along carries it (payload.origin_message_id), so "Decidir por mim" can read
 * what the person asked for there too. It never did, and Pessoa1's video work stopped at hundreds of cards.
 */
export function originOf(store: DataLayer, run: Run): string | undefined {
  const t = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  if (!t) return undefined;
  if (t.author_kind === "user") return t.id;
  return typeof t.payload?.origin_message_id === "string" ? t.payload.origin_message_id : undefined;
}
export const withOrigin = (store: DataLayer, run: Run): Record<string, string> => { const o = originOf(store, run); return o ? { origin_message_id: o } : {}; };

/** What the Bot hears when its card is still open after the wait: end the turn, the approval will wake it. */
export const WAITING_MESSAGE = "The user hasn't answered yet. The approval card stays open in the chat: when they approve it, you'll be woken here to do exactly this, then. " +
  "Don't try another way and don't ask again. End your turn now, saying in one short line (in the user's language) that you're waiting for their approval to do it.";

/** Back to work after waiting on you (an approval, a takeover). Only while it's still waiting: if the
 *  run was stopped or replaced meanwhile, writing "running" would bring it back as a zombie that keeps
 *  the Bot's queue blocked for good. */
export function backToWork(store: DataLayer, runId: string) {
  if (store.get("runs", runId)?.status === "waiting_user") store.update("runs", runId, { status: "running" });
}

export function primaryBot(store: DataLayer): Bot | undefined {
  const id = store.settings().primary_bot_id;
  const bots = store.all("bots");
  return (id ? bots.find((b) => b.id === id) : undefined) ?? [...bots].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
}

/** A team's knowledge base (kind "note") and task board (kind "task"), per team (teams.ts). */
export type TeamItem = {
  id: string; conversation_id: string; kind: "note" | "task"; title: string; body: string;
  status: "todo" | "doing" | "done"; assignee_bot_id: string | null; author_bot_id: string | null;
  position: number; created_at: string; updated_at?: string;
};

/** A living page (pages.ts, migration 47): the current version; the database keeps the history. */
export type Page = {
  id: string; conversation_id: string; bot_id: string | null; title: string; html: string; note: string; version: number;
  /** Blocks (data-b) that changed in this version: the app's green marks. */
  changed: string[]; updated_by_kind: "bot" | "user"; updated_by_bot_id: string | null; routine_id: string | null;
  created_at: string; updated_at?: string;
};

export type Tables = {
  bots: Bot[]; conversations: Conversation[]; messages: Message[]; questions: Question[];
  approvals: Approval[]; runs: Run[]; files: FileRow[]; memories: Memory[]; reactions: Reaction[];
  routines: Routine[]; routine_runs: RoutineRun[]; connectors: Connector[]; skills: Skill[]; team_items: TeamItem[]; pages: Page[];
};
export type TableName = keyof Tables;
export type Change = { table: TableName; op: "upsert" | "delete"; row: { id: string } & Record<string, unknown> };

/** What the agent and tools need from a data layer. Store (local JSON) and SupabaseStore both implement it. */
export interface DataLayer {
  subscribe(fn: (c: Change) => void): () => void;
  settings(): Settings;
  /** Re-reads settings changed elsewhere (the app); optional. */
  refreshSettings?(): Promise<void>;
  all<T extends TableName>(table: T): Tables[T];
  get<T extends TableName>(table: T, id: string): Tables[T][number] | undefined;
  insert<T extends TableName>(table: T, row: Omit<Tables[T][number], "id" | "created_at"> & { id?: string }): Tables[T][number];
  update<T extends TableName>(table: T, id: string, patch: Partial<Tables[T][number]>): Tables[T][number];
  remove(table: TableName, id: string): void;
  /**
   * Remote stores: an update that only lands while the row still matches `match` (e.g. the version
   * the Bot read). Resolves to the saved row, or null when someone changed it first (the mirror then
   * holds their row). Local stores leave this out: their mirror is the only copy.
   */
  updateWhere?<T extends TableName>(table: T, id: string, match: Record<string, string | number>, patch: Partial<Tables[T][number]>): Promise<Tables[T][number] | null>;
  /** Remote stores hand out runs atomically (claim_run). Local stores leave this out. */
  claimNext?(): Promise<Run | null>;
  /** Remote stores: a realtime broadcast (call audio). */
  broadcast?(channel: string, event: string, payload: unknown): Promise<void>;
  /** Remote stores: a Supabase function's raw answer as it streams (the cloud voice), with this user's session. */
  functionFetch?(name: string, body: unknown, signal?: AbortSignal): Promise<Response>;
  /** Remote stores: listen to the user's own broadcasts on `topic` (the app asking to warm the voice). */
  listenBroadcast?(topic: string, event: string, fn: (payload: Record<string, unknown>) => void): void;
  /** Remote stores: a file attached on another device (Supabase Storage). */
  download?(storagePath: string): Promise<Uint8Array | null>;
  /** Removes a file from Storage (all its pieces). */
  removeUpload?(storagePath: string): Promise<void>;
  /** Takes a Bot out of a group (the group's line "X saiu do grupo" included). */
  removeMember?(conversationId: string, botId: string): Promise<void>;
  /** Adds a Bot to a group (the line "X entrou no grupo" included). */
  addMember?(conversationId: string, botId: string): Promise<void>;
  /** Remote stores: a value sealed on another device, opened with this Mac's key (null if it won't open). */
  openText?(value: string): string | null;
  /** Remote stores: a value for another device, sealed with this Mac's key when encryption is on (plain otherwise). */
  sealText?(value: string): string;
  /** A private Realtime channel of yours ("<topic>:<user id>"): only you can read or send on it. */
  privateChannel?(topic: string, onEvent: (event: string, payload: Record<string, unknown>) => void): { send: (event: string, payload: Record<string, unknown>) => Promise<unknown> };
  /** Puts bytes in your Storage folder (a shared group's, for its files); returns the storage path, or null if it failed. */
  upload?(path: string, bytes: Uint8Array, mime: string, conversationId?: string | null): Promise<string | null>;
  /** The conversation is a group with colleagues: who's in it and what the owner freed there. */
  sharedGroup?(conversationId: string): SharedGroup | undefined;
}

let lastMs = 0;
/** Strictly increasing, so rows inserted in the same millisecond keep their order when sorted by time. */
export const now = () => { const t = Math.max(Date.now(), lastMs + 1); lastMs = t; return new Date(t).toISOString(); };
const HAS_UPDATED_AT = new Set<TableName>(["bots", "conversations", "messages", "memories", "routines", "connectors", "skills", "team_items", "pages"]);

export class Store implements DataLayer {
  private data: Tables & { settings: Settings };
  private listeners = new Set<(c: Change) => void>();
  private saveTimer: NodeJS.Timeout | null = null;
  private path: string | null;

  constructor(path: string | null, defaults: Partial<Settings> = {}) {
    this.path = path;
    const empty = {
      bots: [], conversations: [], messages: [], questions: [], approvals: [], runs: [], files: [], memories: [], reactions: [], routines: [], routine_runs: [], connectors: [], skills: [], team_items: [], pages: [],
      settings: { timezone: "America/Sao_Paulo", language: "pt-BR", default_model: "auto", onboarding_done: false, ...defaults },
    };
    this.data = path && existsSync(path) ? { ...empty, ...JSON.parse(readFileSync(path, "utf8")) } : empty;
    // Anything mid-flight when the daemon stopped can't resume: close it out honestly.
    for (const r of this.data.runs) if (r.status === "running" || r.status === "queued") { r.status = "error"; r.error = "botd restarted"; }
    // A card nobody answered stays open, also across a restart: approving it later wakes the Bot (agent.ts resumeApproved).
    for (const a of this.data.approvals) {
      if (a.status !== "pending" || a.payload?.waiting) continue;
      a.payload = { ...a.payload, waiting: true };
      const m = this.data.messages.find((x) => x.id === a.message_id);
      if (m) m.payload = { ...m.payload, waiting: true };
    }
    for (const m of this.data.messages) if (m.status === "streaming") m.status = "done";
  }

  subscribe(fn: (c: Change) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Groups with colleagues live in the database; tests set them here. */
  readonly shared = new Map<string, SharedGroup>();
  sharedGroup(conversationId: string) { return this.shared.get(conversationId); }

  snapshot() {
    const { settings, runs, ...rest } = this.data;
    return { ...rest, runs: runs.slice(-200), settings };
  }
  settings() { return this.data.settings; }
  updateSettings(patch: Partial<Settings>) { Object.assign(this.data.settings, patch); this.save(); return this.data.settings; }

  all<T extends TableName>(table: T): Tables[T] { return this.data[table]; }
  get<T extends TableName>(table: T, id: string): Tables[T][number] | undefined {
    return (this.data[table] as Array<{ id: string }>).find((r) => r.id === id) as Tables[T][number] | undefined;
  }

  insert<T extends TableName>(table: T, row: Omit<Tables[T][number], "id" | "created_at"> & { id?: string }): Tables[T][number] {
    const stamps = HAS_UPDATED_AT.has(table) ? { created_at: now(), updated_at: now() } : { created_at: now() };
    const full = routeToThread(table, { id: randomUUID(), ...stamps, ...row }) as Tables[T][number];
    (this.data[table] as unknown[]).push(full);
    this.emit({ table, op: "upsert", row: full as Change["row"] });
    if (table === "messages") this.bumpConversation(full as Message);
    return full;
  }

  update<T extends TableName>(table: T, id: string, patch: Partial<Tables[T][number]>): Tables[T][number] {
    const row = this.get(table, id);
    if (!row) throw new HttpError(404, `${table} ${id} not found`);
    Object.assign(row, patch, "updated_at" in row ? { updated_at: now() } : {});
    this.emit({ table, op: "upsert", row: row as Change["row"] });
    return row;
  }

  remove(table: TableName, id: string) {
    const list = this.data[table] as Array<{ id: string }>;
    const i = list.findIndex((r) => r.id === id);
    if (i >= 0) { list.splice(i, 1); this.emit({ table, op: "delete", row: { id } }); }
  }

  /** Deleting a Bot cascades like the SQL schema: its direct conversation, messages, questions, approvals, runs. Files stay (bot_id → null). */
  deleteBot(id: string) {
    const convs = this.data.conversations.filter((c) => c.kind === "direct" && c.bot_ids.includes(id)).map((c) => c.id);
    for (const m of this.data.messages.filter((m) => convs.includes(m.conversation_id))) this.remove("messages", m.id);
    for (const q of this.data.questions.filter((q) => q.bot_id === id)) this.remove("questions", q.id);
    for (const a of this.data.approvals.filter((a) => a.bot_id === id)) this.remove("approvals", a.id);
    for (const r of this.data.runs.filter((r) => r.bot_id === id)) this.remove("runs", r.id);
    for (const m of this.data.memories.filter((m) => m.bot_id === id)) this.remove("memories", m.id);
    for (const r of this.data.reactions.filter((r) => r.by_bot_id === id)) this.remove("reactions", r.id);
    for (const c of convs) this.remove("conversations", c);
    // Groups lose the member; messages it wrote there stay, like in the database (author set null).
    for (const c of this.data.conversations.filter((c) => c.kind === "group" && c.bot_ids.includes(id))) {
      this.update("conversations", c.id, { bot_ids: c.bot_ids.filter((b) => b !== id) });
    }
    for (const f of this.data.files.filter((f) => f.bot_id === id)) this.update("files", f.id, { bot_id: null });
    this.remove("bots", id);
  }

  private bumpConversation(m: Message) {
    const c = this.get("conversations", m.conversation_id);
    if (c) this.update("conversations", c.id, { last_message_at: m.created_at });
  }

  private emit(c: Change) {
    for (const fn of this.listeners) fn(c);
    this.save();
  }

  private save() {
    if (!this.path || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      mkdirSync(dirname(this.path!), { recursive: true });
      const tmp = this.path + ".tmp";
      writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
      renameSync(tmp, this.path!); // atomic replace
    }, 200);
  }

  flush() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    if (this.path) { mkdirSync(dirname(this.path), { recursive: true }); writeFileSync(this.path, JSON.stringify(this.data), { mode: 0o600 }); }
  }
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
