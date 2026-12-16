// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Row types, as supabase-js returns them (snake_case). Mirrors BotMac/Sources/Models.swift.
// See spec/data.md §1.

// ---------- JSON ----------
export type JSONValue = string | number | boolean | null | JSONValue[] | { [k: string]: JSONValue };
export type JSONObject = { [k: string]: JSONValue };
/** Swift's payload[snake:] : snake_case first, then camelCase. */
export const snake = (o: JSONObject | undefined, key: string): JSONValue | undefined =>
  o?.[key] ?? o?.[key.split("_").map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p)).join("")];

export type ISODate = string; // timestamptz as returned by PostgREST/Realtime

// ---------- rows (snake_case, as supabase-js returns them) ----------
export interface BotRow {
  id: string; user_id?: string; name: string; label: string | null; description: string;
  avatar_seed: string; avatar_url: string | null; accent_color?: string | null; model: string | null;
  pinned: boolean; hidden: boolean; sort_order?: number; created_at: ISODate; updated_at?: ISODate;
  /** Paused (migration 40): what it's doing finishes, and its queue waits until you resume it. */
  paused?: boolean | null;
  /** What you pinned on top of its Biblioteca, newest first: "f:<file id>" or "l:<url>" (migration 61). */
  library_pins?: string[] | null;
}
export type ConversationKind = "direct" | "group" | "pair";
export interface ConversationRow {
  id: string; user_id?: string; kind: ConversationKind; title: string | null;
  last_message_at: ISODate | null; last_read_at: ISODate | null; draft: string;
  pinned?: boolean; hidden?: boolean; created_at: ISODate; updated_at?: ISODate;
  /** A team's leader (migration 0031): who answers a message that names nobody. */
  leader_bot_id?: string | null;
  /** Roles, purpose, rules, folder (sealed as JSON with encryption on). */
  team?: TeamInfo | null;
}
/** conversations.team: a team's roles and purpose, a group's rules, or the folder mark. */
export interface TeamInfo {
  roles?: Record<string, string> | null;
  about?: string | null;
  /** The group's rules, set by you; every Bot in it follows them (also in plain groups). */
  rules?: string | null;
  /** A folder (Edição de Vídeo, DEV, Casa): a world of its own that keeps Bots, not a chat. */
  folder?: boolean | null;
  /** A folder is shown as a server (Alex, 12/11): one letter or emoji and its colour (an index into the Bot hues);
   *  `about` is then the project's context its Bots read (botd team.ts). No migration: it's in this JSON. */
  icon?: string | null;
  hue?: number | null;
  /** The server's photo in place of the letter or emoji: a small picture as a data URL, like a Bot's (13/11). */
  photo?: string | null;
}
/**
 * Groups and teams are one thing, "Equipe" (Alex, 20/10): every group of Bots that isn't a folder, with a
 * board and notes. A leader is optional and coordinates (Models.swift isTeam).
 */
export const isTeam = (c: ConversationRow) => c.kind === "group" && c.team?.folder !== true;
/** A team with a leader: in the list it holds its members (their own chats live inside it). */
export const isLed = (c: ConversationRow) => isTeam(c) && !!c.leader_bot_id;
export const isFolder = (c: ConversationRow) => c.kind === "group" && c.team?.folder === true;
/** What keeps Bots and tables inside it in the list: a team with a leader, or a folder. */
export const isContainer = (c: ConversationRow) => isLed(c) || isFolder(c);
/** A team's knowledge base (kind "note") and task board (kind "task"). */
export interface TeamItemRow {
  id: string; user_id?: string; conversation_id: string; kind: "note" | "task"; title: string; body: string;
  status: "todo" | "doing" | "done"; assignee_bot_id: string | null; author_bot_id: string | null;
  position: number; created_at: ISODate; updated_at?: ISODate;
}
/** What the app works with: the row + members from conversation_bots. */
export interface Conversation extends ConversationRow { bot_ids: string[] }
export interface ConversationBotRow { conversation_id: string; bot_id: string; user_id: string }

export type MessageKind = "text" | "file" | "voice" | "question" | "approval" | "draft" | "handoff"
  | "routine_result" | "status" | "connector_card" | "chart" | "widget";
export interface MessageRow {
  id: string; user_id?: string; conversation_id: string;
  author_kind: "user" | "bot" | "system"; author_bot_id: string | null;
  kind: MessageKind; body: string; payload: JSONObject;
  status: "pending" | "streaming" | "done" | "error";
  thread_parent_id: string | null; client_id: string | null;
  created_at: ISODate; updated_at?: ISODate;
  /** In a group with colleagues: the person who wrote it, when it isn't the group's owner (migration 49). */
  author_user_id?: string | null;
}
/** Your answer to a card (a question, a button of a Bot's card, Continuar, Fazer PDF): the Bot gets it, the chat doesn't show it as yours. */
export const answersQuestion = (m: MessageRow) => m.author_kind === "user" && (snake(m.payload, "answers_question_id") != null || snake(m.payload, "card_answer") != null);
export const speaker = (m: MessageRow): string | null =>
  ["text", "voice", "file", "chart", "widget", "connector_card"].includes(m.kind)
    ? (m.author_kind === "user" ? "user" : m.author_kind === "bot" ? m.author_bot_id : null) : null;
export const callId = (m: MessageRow) => (snake(m.payload, "voice_call") as string | undefined) ?? null;
export const isRoutineTrigger = (m: MessageRow) => m.author_kind === "system" && snake(m.payload, "routine_id") != null;

export interface QuestionRow {
  id: string; user_id?: string; message_id: string; bot_id: string; prompt: string;
  options: string[]; allow_custom: boolean; answer: string | null;
  status: "open" | "answered" | "dismissed"; answered_at?: ISODate | null; created_at?: ISODate;
}
export interface ApprovalRow {
  id: string; user_id?: string; message_id: string; bot_id: string; run_id?: string | null;
  kind: "local_exec" | "shell" | "email_draft" | "slack_draft" | "step" | "login_handoff" | string;
  summary: string; payload: JSONObject;
  status: "pending" | "approved" | "rejected" | "expired" | "edited";
  decided_at?: ISODate | null; expires_at?: ISODate | null; created_at?: ISODate;
  /** In a group with colleagues: only the owner decides it (his computer, his accounts); else who asked may. */
  owner_only?: boolean | null;
}
export type RunStatus = "queued" | "running" | "waiting_user" | "done" | "error" | "cancelled";
export interface RunRow {
  id: string; user_id?: string; bot_id: string; conversation_id: string;
  trigger_message_id?: string | null; routine_id?: string | null; model: string; intro: boolean;
  status: RunStatus; claimed_by?: string | null; claimed_at?: ISODate | null;
  input_tokens?: number; output_tokens?: number; cost_microusd?: number;
  engine?: string | null; engine_session?: string | null; error?: string | null;
  started_at: ISODate | null; finished_at?: ISODate | null; created_at: ISODate;
}
export interface FileRow {
  id: string; user_id?: string; bot_id: string | null; conversation_id: string | null; message_id: string | null;
  origin: "user_upload" | "bot_output"; name: string; mime: string; size_bytes: number;
  storage_path: string | null; local_path: string | null; // Swift assumes non-null
  created_at: ISODate;
}
export interface MemoryRow {
  id: string; user_id?: string; bot_id: string; kind: "preference" | "fact" | "summary"; text: string;
  source_run_id?: string | null; created_at: ISODate; updated_at?: ISODate;
}
export interface ReactionRow {
  id: string; user_id?: string; message_id: string; by_kind: "user" | "bot"; by_bot_id: string | null;
  emoji: string; created_at?: ISODate;
}
export interface SkillRow {
  id: string; user_id?: string; name: string; slug: string; when_to_use: string; instructions: string;
  status: "draft" | "active" | "archived"; bot_id: string | null; connector_id: string | null;
  created_at: ISODate; updated_at?: ISODate;
}
export interface RoutineRow {
  id: string; user_id?: string; bot_id: string; name: string; cron: string; timezone: string;
  instructions: string; enabled: boolean; next_run_at: ISODate | null; last_run_at: ISODate | null;
  created_at: ISODate; updated_at?: ISODate;
  trigger?: "schedule" | "github" | "slack" | "email" | "calendar" | "drive" | "notion" | "message" | "webhook";
  trigger_config?: { repo?: string; events?: string[]; channel?: string; keywords?: string[]; secret_set?: boolean } & JSONObject;
  hook_secret?: string;
}
export const isGitHub = (r: RoutineRow) => r.trigger === "github";
/** Woken by an e-mail (a Gmail search botd checks every two minutes), the calendar, a Drive folder, a Notion page, a WhatsApp message or another service's webhook. */
export const isEmail = (r: RoutineRow) => r.trigger === "email";
export const isCalendar = (r: RoutineRow) => r.trigger === "calendar";
export const isDrive = (r: RoutineRow) => r.trigger === "drive";
export const isNotion = (r: RoutineRow) => r.trigger === "notion";
export const isMessageTrigger = (r: RoutineRow) => r.trigger === "message";
export const isWebhook = (r: RoutineRow) => r.trigger === "webhook";
const cfgStr = (r: RoutineRow, k: string) => { const v = r.trigger_config?.[k]; return typeof v === "string" ? v : null; };
const cfgNum = (r: RoutineRow, k: string) => { const v = r.trigger_config?.[k]; return typeof v === "number" ? Math.trunc(v) : null; };
const cfgStrs = (r: RoutineRow, k: string) => { const v = r.trigger_config?.[k]; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; };
export const emailWhen = (r: RoutineRow) => `Quando chegar um e-mail: ${cfgStr(r, "query") ?? ""}`;
/** "Quando chegar mensagem no WhatsApp em Família de Pessoa1 com “boleto”". */
export function messageWhen(r: RoutineRow): string {
  const network = cfgStr(r, "network") ?? "WhatsApp";
  const chatName = cfgStr(r, "chat_name");
  const chat = chatName ? ` em ${chatName}` : r.trigger_config?.chat != null ? " na conversa escolhida" : r.trigger_config?.groups === true ? "" : " (fora dos grupos)";
  const fromName = cfgStr(r, "from");
  const from = fromName ? ` de ${fromName}` : "";
  const words = cfgStrs(r, "keywords").map((w) => `“${w}”`).join(", ");
  return `Quando chegar mensagem no ${network}${chat}${from}${words ? ` com ${words}` : ""}`;
}
/** The "Quando" of a routine botd watches for (e-mail, agenda, Drive, Notion, a message); null for the others. */
export function watchWhen(r: RoutineRow): string | null {
  switch (r.trigger) {
    case "email": return emailWhen(r);
    case "calendar": {
      const what = r.trigger_config?.with_guests === true ? "reunião" : "evento";
      const q = cfgStr(r, "query");
      return `${cfgNum(r, "minutes_before") ?? 15} min antes de cada ${what}${q ? ` com “${q}”` : ""}`;
    }
    case "drive": return `Arquivo novo em Drive › ${cfgStr(r, "folder_name") ?? cfgStr(r, "folder") ?? "pasta"}`;
    case "notion": return `Quando mudar no Notion: ${cfgStr(r, "title") ?? cfgStr(r, "page") ?? "página"}`;
    case "message": return messageWhen(r);
    default: return null;
  }
}
/** How often botd looks, for the card. */
export function watchNote(r: RoutineRow): string | null {
  switch (r.trigger) {
    case "email": return "O Gmail é conferido a cada 2 minutos; cada e-mail novo que bate com a busca roda a rotina uma vez.";
    case "calendar": return "A Agenda do Google é conferida a cada minuto; cada reunião roda a rotina uma vez, antes de começar.";
    case "drive": return "A pasta é conferida a cada 2 minutos; cada arquivo novo roda a rotina uma vez (os que já estavam lá não contam).";
    case "notion": return "A página é conferida a cada 5 minutos; quando ela muda, a rotina roda uma vez.";
    case "message": return `Roda na hora em que a mensagem chega (WhatsApp conectado), com o Mac ligado. Mensagens seguidas e várias pessoas vão juntas, e o que não precisa do Bot, como um obrigado, fica de fora. No máximo ${cfgNum(r, "per_hour") ?? 120} vezes por hora.`;
    default: return null;
  }
}
/** The icon for a watched routine (the Mac's SF Symbol names: calendar, folder, doc.text, message, envelope). */
export const watchSymbol = (r: RoutineRow) => ({ calendar: "calendar", drive: "folder", notion: "doc.text", message: "message" } as Record<string, string>)[r.trigger ?? ""] ?? "envelope";
/** What you have to fix for botd to keep looking ("Reconecte o Google…"), if anything. */
export const watchProblem = (r: RoutineRow) => cfgStr(r, "problem");
/** "Quando Stripe avisar: invoice.paid". */
export function webhookWhen(r: RoutineRow): string {
  const service = cfgStr(r, "service") ?? "um serviço";
  const events = cfgStrs(r, "events");
  return events.length ? `Quando ${service} avisar: ${events.join(", ")}` : `Quando ${service} avisar`;
}
/** A reminder: runs once at next_run_at, then turns itself off. */
export const isOnce = (r: RoutineRow) => r.trigger_config?.once === true;
/** "Permitir sempre nesta rotina": acts on its own in what's part of it. */
export const isTrusted = (r: RoutineRow) => r.trigger_config?.trusted === true;
export const isSlack = (r: RoutineRow) => r.trigger === "slack";
export interface RoutineRunRow {
  id: string; user_id?: string; routine_id: string; run_id: string | null; scheduled_for: ISODate;
  is_test: boolean; status: "queued" | "running" | "done" | "error" | "skipped";
  summary: string | null; event?: JSONObject | null; created_at: ISODate;
}
export interface ConnectorConfig {
  transport?: "http" | "stdio"; url?: string; command?: string; args?: string[];
  secret?: { as: "header" | "env" | "env-pair" | "query" | "oauth"; name?: string; names?: string[]; prefix?: string; scopes?: string[] };
  [k: string]: JSONValue | undefined;
}
export interface ConnectorRow {
  id: string; user_id?: string; kind: "mcp" | "oauth" | "builtin"; provider: string; display_name: string;
  url: string | null; keychain_ref?: string | null;
  status: "connected" | "needs_auth" | "error" | "disabled";
  config: ConnectorConfig; approval: "ask" | "auto" | "free"; catalog_id: string | null;
  created_at: ISODate; updated_at?: ISODate;
}
export const connectorEnabled = (c: ConnectorRow) => c.status === "connected";
export const connectorNeedsSecret = (c: ConnectorRow) => c.config?.secret != null;
export const connectorIsLogin = (c: ConnectorRow) => c.config?.secret?.as === "oauth";

export interface Snapshot {
  bots: BotRow[]; conversations: Conversation[]; messages: MessageRow[]; questions: QuestionRow[];
  approvals: ApprovalRow[]; runs: RunRow[]; files: FileRow[];
  memories?: MemoryRow[]; reactions?: ReactionRow[]; routines?: RoutineRow[];
  routine_runs?: RoutineRunRow[]; connectors?: ConnectorRow[]; skills?: SkillRow[];
  /** null until migration 0031 has run. */
  team_items?: TeamItemRow[] | null;
  /** Groups with colleagues you own or joined (migration 49), and who you are (to tell yours apart). */
  groups?: import("./groups.ts").GroupInfo[] | null;
  me?: string | null;
  settings?: unknown; // only the local botd snapshot has it; Swift ignores it
}
export interface EngineInfo {
  id: string; kind: "cli" | "local" | "api" | string; label: string; ready?: boolean; setup?: string;
  /** The models a Bot can pick with this engine (Opus, Sonnet; Gemini Flash High or Low…). */
  models?: { id: string; label: string }[];
  /** Your other accounts for this engine (a second Claude, another ChatGPT…), for a Bot to pick. */
  accounts?: { id: string; label: string; ready?: boolean }[];
  /** A newer version of this agent CLI (botd's engine-updates.ts), for Atualizar. */
  update?: { current: string; latest: string } | null;
  /** How much of its plan is used, as the engine reports it (botd limits.ts): Claude Code and Codex. */
  limits?: EngineLimits[] | null;
}
/** One account's plan use: the 5-hour window and the week, each with when it starts over (botd limits.ts). */
/** `label` tells apart two windows of one kind ("Gemini" and "Claude e GPT" in Antigravity, "Auto" and "API" in Cursor). */
export type EngineLimits = { account?: string; windows: { kind: "5h" | "week" | "week_opus" | "day" | "month" | "period" | string; used: number | null; resets_at: string | null; label?: string }[]; status?: string; at?: string };
export function limitName(kind: string, label?: string | null): string {
  const base = kind === "5h" ? "5 horas" : kind === "week" ? "Semana" : kind === "week_opus" ? "Semana (Opus)" : kind === "day" ? "Dia" : kind === "month" ? "Mês" : "Período";
  return label ? `${label} · ${base}` : base;
}
/** "82% · zera às 18:40", "9% · zera sáb., 21:00" (EngineLimits.LimitWindow.line on the Mac). */
export function limitLine(w: EngineLimits["windows"][number], now = new Date()): string {
  const pct = w.used == null ? "em uso" : `${Math.round(w.used)}%`;
  const r = w.resets_at ? new Date(w.resets_at) : null;
  if (!r || Number.isNaN(r.getTime()) || r <= now) return pct;
  const hm = r.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return r.toDateString() === now.toDateString() ? `${pct} · zera às ${hm}` : `${pct} · zera ${r.toLocaleDateString("pt-BR", { weekday: "short" })}, ${hm}`;
}
/** Past 80% in any window, or the engine itself warning. */
export const nearLimit = (l: EngineLimits) => l.status === "allowed_warning" || l.status === "rejected" || l.windows.some((w) => (w.used ?? 0) >= 80);
export const engineReady = (e: EngineInfo) => e.ready !== false;
/** Its reasoning levels (Codex: low…max) live on each model: EngineInfo.models[i].efforts; the choice is "<model>:<level>". */
export type EngineModel = { id: string; label: string; efforts?: string[] };
/** "gpt-6.1-sol:high" → "gpt-6.1-sol" and "high" (EngineModel.split). */
export function splitEffort(choice: string | null | undefined): { model: string | null; effort: string | null } {
  if (!choice) return { model: null, effort: null };
  const i = choice.indexOf(":");
  return i < 0 ? { model: choice, effort: null } : { model: choice.slice(0, i), effort: choice.slice(i + 1) };
}
/** How a level reads in the app. */
export const effortLabel = (e: string) => ({ minimal: "Mínimo", low: "Leve", medium: "Médio", high: "Alto", xhigh: "Muito alto", max: "Máximo", ultra: "Ultra" } as Record<string, string>)[e] ?? e;
/** An engine's logo website: the model it runs when the name says it (OpenCode · DeepSeek shows DeepSeek), else the engine's own. */
export function engineLogoDomain(e: EngineInfo): string | null {
  const own: Record<string, string> = { "cli:claude": "claude.ai", "cli:codex": "openai.com", "cli:opencode": "opencode.ai", "cli:antigravity": "antigravity.google",
    "cli:grok": "x.ai", "cli:gemini": "gemini.google.com", "local:lmstudio": "lmstudio.ai", "local:ollama": "ollama.com" };
  const name = e.label.toLowerCase();
  const model = ([["deepseek", "deepseek.com"], ["qwen", "qwen.ai"], ["kimi", "moonshot.ai"], ["glm", "z.ai"], ["mistral", "mistral.ai"]] as const).find(([k]) => name.includes(k))?.[1];
  return model ?? own[e.id] ?? Object.entries(own).find(([k]) => e.id.startsWith(k))?.[1]
    ?? (name.includes("opencode") ? "opencode.ai" : name.includes("claude") ? "claude.ai" : null);
}
export interface Health { ok: boolean; version: string; model: string; providers: string[]; engines?: EngineInfo[] }

export type TableName = "bots" | "conversations" | "messages" | "questions" | "approvals" | "runs" | "files"
  | "memories" | "reactions" | "routines" | "routine_runs" | "connectors" | "skills" | "team_items" | "pages"
  /** Not a table: something in conversation_members, group_keys or group_settings changed (the store reads the groups again). */
  | "groups";
export interface Change { table: TableName; op: "upsert" | "delete"; row: { id: string } & Record<string, unknown> }

export interface ScreenFrame {
  jpeg: Uint8Array | null; control: boolean; off: boolean;
  /** The Bot you opened has no screen on to show (it never used the computer, or it's resting). */
  none?: boolean;
  /** "Copiar para o telefone": the computer's clipboard, come back (only this, no picture). */
  clipboard?: string | null;
  /** "Mexer junto": you and the Bot on the screen at once (it keeps working). */
  together?: boolean;
  /** How busy the computer is (processor, memory, disk), every few seconds. */
  stats?: ComputerStats | null;
  /** Resting: its own screen is off, to wake ("wake"). full: it couldn't, every screen on has a Bot working. */
  asleep?: boolean; full?: boolean;
  /** botd's word when the screen didn't come up ("A tela não respondeu."). */
  error?: string | null;
}
/** The Bots' computer's use (Models.swift ComputerStats). Bytes for memory and disk. */
export interface ComputerStats { cpu: number; memUsed: number; memTotal: number; diskUsed: number; diskTotal: number }
/** "Processador 12% · Memória 1,8 de 4 GB · Disco 9 de 30 GB" */
export function statsLine(s: ComputerStats): string {
  const gb = (b: number) => { const g = b / 1_073_741_824; return g < 10 ? g.toFixed(1).replace(".", ",") : String(Math.round(g)); };
  return `Processador ${s.cpu}% · Memória ${gb(s.memUsed)} de ${gb(s.memTotal)} GB · Disco ${gb(s.diskUsed)} de ${gb(s.diskTotal)} GB`;
}
/** The three lines of botd's STATS_COMMAND (screen-relay.ts). */
export function parseStats(out: string): ComputerStats | null {
  const rows = out.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(" ").map(Number).filter((n) => !Number.isNaN(n)));
  if (rows.length < 3 || rows[0].length < 4 || rows[1].length < 2 || rows[2].length < 2) return null;
  const total = rows[0][2] - rows[0][0], idle = rows[0][3] - rows[0][1];
  return { cpu: total > 0 ? Math.min(100, Math.max(0, Math.round(100 * (1 - idle / total)))) : 0, memUsed: rows[1][1], memTotal: rows[1][0], diskUsed: rows[2][1], diskTotal: rows[2][0] };
}
export const STATS_COMMAND = `a=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat); sleep 0.5; b=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat); echo "$a $b"; free -b | awk '/^Mem:/{print $2, $3}'; df -B1 / | awk 'NR==2{print $2, $3}'`;
/** One piece of a call's voice. `mp3` is the sound (Opus or MP3, told apart by its first bytes; the name stays for the old callers). */
export interface CallChunk { seq: number; text: string; mp3: Uint8Array | null; done: boolean; error: string | null;
  /** The turn it answers (botd from 0.9.10): pieces of a reply you cut short are dropped. */
  turn?: string | null }
/** One message of a call: a turn, or the hang-up note (DataStore.CallMessage). */
export interface CallMessage {
  conversationId: string; body: string; callId: string; voice?: string; speed?: number; end?: boolean;
  endedAt?: number | null;
  /** The turn's id, which is also its client_id: sent again, it's the same message. */
  turn?: string | null;
  /** With the hang-up note: what you were still saying (never sent as a turn). */
  late?: string | null;
  /** The app plays Opus pieces (botd sends MP3 otherwise). */
  opus?: boolean;
}
export interface UserProfile { name: string; photo: string | null; done: boolean; suggestedName?: string; suggestedPhoto?: string }
export interface AccessRequest { id: string; email: string | null; name: string | null; status: "pending" | "denied" | "approved"; requestedAt: Date }
export interface ReviewRules {
  allow: string[]; ask: string[]; policy?: string | null;
  /** "Sempre permitir para este Bot" (approval cards): per Bot, command prefixes, "exact:<cmd>" or "tool:<name>". */
  per_bot?: Record<string, string[]> | null;
  /** "Pastas liberadas": every Bot reads and edits files there without asking. */
  folders?: string[] | null;
  /** Bots whose notices you turned off (their profile's Notificações): no banner, push or Bark from them. */
  muted_bots?: string[] | null;
  /** Ajustes › Aprovações: what you ordered in your own words goes without a card, with Desfazer (null = on). */
  direct_orders?: boolean | null;
  /** …and what the Bot decided on its own still asks (null = on). */
  ask_own?: boolean | null;
  /** The main Bot offers up to 3 tasks once a day (botd proactive.ts; null = off). */
  proactive?: boolean | null;
}
export interface AttachmentJSON { file_id: string; name: string; path: string; mime: string; storage_path?: string; teach?: "1" }
export interface BotTemplate {
  format: "bots-template"; version: 1; name: string; label?: string | null; description: string;
  avatarSeed: string; avatarUrl?: string | null;
  skills: { name: string; slug: string; whenToUse: string; instructions: string }[];
  memories?: string[];
  /** Its brain ("cli:claude#opus", a reserve after "|"), without this computer's accounts (BotTemplate.portableBrain). */
  model?: string | null;
}
export interface BundledSkill { slug: string; name: string; whenToUse: string; instructions: string }
export interface ConnectorDraft { name: string; provider: string; catalogId: string | null; config: ConnectorConfig; approval: string; kind: string /* "mcp" */; skills: BundledSkill[] }
export interface UserSettingsRow {
  user_id: string; timezone: string; theme: "system" | "light" | "dark"; language: string; default_model: string;
  local_execution: "always_ask" | "auto_review" | "allow_all" | "off"; onboarding_done: boolean;
  auto_review_rules: ReviewRules; display_name: string | null; avatar_url: string | null; avatar_seed: string | null;
  profile_done: boolean; bots_paused: boolean; primary_bot_id: string | null; created_at: ISODate; updated_at: ISODate;
  /** Bots na nuvem (migration 42): the cloud copy answers. */
  cloud_standby?: boolean;
  /** Modo direto (migration 57): the Bots write only the result. */
  direct_mode?: boolean;
}
export interface ComputerRow {
  id: string; user_id: string; name: string; kind: "host" | "vm" | "cloud";
  status: "asleep" | "waking" | "awake" | "busy" | "offline" | "error";
  last_seen_at: ISODate | null; daemon_version: string | null; snapshot_ref: string | null;
  model: string | null; engines: EngineInfo[]; created_at: ISODate; updated_at: ISODate;
}

/** runs columns for Ajustes › Uso and the Bot's panel (botd writes them on every run, usage.ts). */
export interface UsageRow { bot_id: string; created_at: ISODate; input_tokens: number | null; output_tokens: number | null; cost_microusd: number | null }

/** bots.model as engine#model~account|reserve (BrainChoice in Models.swift). */
export interface BrainChoice { engine: string | null; model: string | null; account: string | null; reserve: string | null }
export function parseBrain(value: string | null | undefined): BrainChoice {
  let raw: string | null = value ?? null;
  let reserve: string | null = null, account: string | null = null;
  const bar = raw?.indexOf("|") ?? -1;
  if (raw && bar >= 0) { reserve = raw.slice(bar + 1) || null; raw = raw.slice(0, bar) || null; }
  const tilde = raw?.lastIndexOf("~") ?? -1;
  if (raw && tilde >= 0) { account = raw.slice(tilde + 1) || null; raw = raw.slice(0, tilde) || null; }
  const at = raw?.indexOf("#") ?? -1;
  if (!raw || at < 0) return { engine: raw, model: null, account, reserve };
  return { engine: raw.slice(0, at), model: raw.slice(at + 1) || null, account, reserve };
}
export function brainRaw(c: BrainChoice): string | null {
  if (!c.engine) return null;
  return c.engine + (c.model ? `#${c.model}` : "") + (c.account ? `~${c.account}` : "") + (c.reserve ? `|${c.reserve}` : "");
}

/** The rule that paused an approval card (botd sends it: "Sempre perguntar: “rm”"). */
export const pausedBy = (m: MessageRow) => (snake(m.payload, "paused_by") as string | undefined) ?? null;
/** A sign-in card (request_login): payload.login is waiting | filled | dismissed…, with site, host and fields. */
export const isLoginCard = (m: MessageRow) => m.kind === "status" && typeof m.payload?.login === "string";
/** The app a draft's link opens ("Discord"), for the card's button (AppModel.draftOpens). */
export function draftOpens(m: MessageRow): string | null {
  const link = m.payload?.open;
  if (typeof link !== "string") return null;
  let host: string;
  try { host = new URL(link).hostname.toLowerCase(); } catch { return null; }
  if (host.includes("discord")) return "Discord";
  if (host.includes("slack")) return "Slack";
  if (host.includes("whatsapp") || host === "wa.me") return "WhatsApp";
  if (host.includes("teams.microsoft")) return "Teams";
  return "navegador";
}

// ── living pages (migration 47, Models.swift Page / PageVersionRow) ──────────

/** A page's current version. html is null while only the list was read (it comes with db.page(id)). */
export interface PageRow {
  id: string; user_id?: string; conversation_id: string; bot_id: string | null; title: string; html?: string | null; note?: string | null;
  version: number;
  /** The blocks (data-b) the Bot's last update touched (the green marks). */
  changed?: string[] | null;
  updated_by_kind: "bot" | "user" | string; updated_by_bot_id?: string | null; routine_id?: string | null;
  created_at: ISODate; updated_at: ISODate;
}
/** One saved version of a page (page_versions, written by the database's trigger). */
export interface PageVersionRow {
  id: string; page_id: string; version: number; title: string; html: string; note: string;
  author_kind: "bot" | "user" | string; author_bot_id: string | null; created_at: ISODate;
}

// ── what the private channel and the snapshot bring (DataStore.swift) ──────

/** The cards some messages point to, fetched by id (AppModel.fillCards). */
export interface CardRows { approvals: ApprovalRow[]; questions: QuestionRow[]; files: FileRow[] }
/** A Bot just made: its own chat and itself. */
export interface NewBotIds { chat: string; bot: string }
/** Ajustes › Chaves: a key's name and its last 4 (never the key). */
export interface KeyEntry { name: string; last4: string }
/** Small payments the Bots may make alone (botd payments.ts): limits in reais, who may pay (empty: every Bot), this month. */
export interface PaymentInfo {
  enabled: boolean; perPurchase: number; perMonth: number; bots: string[]; month: number;
  recent: Array<{ at: Date | null; amount: number; what: string; site: string; bot: string }>;
}
export const DEFAULT_PAYMENTS: PaymentInfo = { enabled: false, perPurchase: 60, perMonth: 200, bots: [], month: 0, recent: [] };
/** Signing in with 1Password on the computer that runs the Bots (botd onepassword.ts): "missing", "not_linked" or "ready". */
export interface OnePasswordInfo { enabled: boolean; bots: string[]; status: "missing" | "not_linked" | "ready" | string }
/** A notice from the admin panel ("Versões e avisos"), shown once while it's on. */
export interface Announcement { id: string; title: string; body: string; link: string | null }
