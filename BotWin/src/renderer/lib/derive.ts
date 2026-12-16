// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Derived lookups from AppModel (titles, previews, threads, runs, cards…). Pure functions of the
// state, so screens call them inside useApp selectors or with useApp.getState().
import type { AppState } from "./store.ts";
import { ACTIVE, myName } from "./store.ts";
import type { ApprovalRow, BotRow, Conversation, EngineInfo, EngineLimits, FileRow, JSONObject, MemoryRow, MessageRow, PageRow, RoutineRow, RunRow, SkillRow, TeamItemRow } from "./models.ts";
import { answersQuestion, isContainer, isFolder, isLed, isTeam, parseBrain, snake } from "./models.ts";
import { ACTIVITY, activityPhrase, calls, forEveryone, lowerFirst, mentions, oneTap, pickFor, searchKey } from "./rules.ts";
import { sumUsage, usageByBot as usageByBotOf, type UsageTotals } from "./usage.ts";
import { plainPreview, firstLine } from "./text.ts";
import { HOST } from "./native.ts";
import { type GroupInfo, type GroupPerson, canInvite, groupPerson, personLabel, roleOf, sortedPeople } from "./groups.ts";
import { changedForYou, markChanged, type PageInfo, type PageVersionItem } from "./pages.ts";
import { dmsEntry, serverGlyph, serverHue, serverPhoto, shortEngineLabel, type DMFilter, type ServerEntry } from "./sidebarExtra.ts";
import { hueIndex } from "./mascot.ts";

type S = AppState;

const byCreation = (a: { created_at: string }, b: { created_at: string }) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
/** A conversation's Bots in a stable order: the oldest first (AppModel.members), whatever order bot_ids has. */
export const members = (s: S, c: Conversation): BotRow[] => c.bot_ids.map((id) => s.bots[id]).filter(Boolean).sort(byCreation);
/** A group is named after who's in it, you first; a group with colleagues, untitled: the other people first, not you. */
export function groupTitle(s: S, c: Conversation): string {
  const t = c.title?.trim();
  if (t) return t;
  const g = s.groups?.[c.id];
  const others = g ? sortedPeople(g, s.me).filter((p) => p.userId !== s.me && p.name.trim()).map((p) => p.name) : [];
  return [...(others.length ? others : [myName(s)]), ...members(s, c).map((b) => b.name)].join(", ");
}
export function title(s: S, c: Conversation): string {
  if (c.kind === "group") return groupTitle(s, c);
  if (c.kind === "pair") return members(s, c).map((b) => b.name).join(" e ") || "Bots que não existem mais";
  return s.bots[c.bot_ids[0]]?.name ?? "Bot";
}

const sortByTime = (a: MessageRow, b: MessageRow) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
/** Every message of a conversation, oldest first (memoized per data version). */
const threadCache = new Map<string, { v: number; list: MessageRow[] }>();
export function thread(s: S, convId: string): MessageRow[] {
  const hit = threadCache.get(convId);
  if (hit && hit.v === s.version) return hit.list;
  const list = Object.values(s.messages).filter((m) => m.conversation_id === convId).sort(sortByTime);
  threadCache.set(convId, { v: s.version, list });
  return list;
}
const callIdOf = (m: MessageRow) => (m.payload?.voice_call as string | undefined) ?? null;
/** The main chat: no thread replies, no call messages (the call's closing note shows: its summary). */
export const mainThread = (s: S, convId: string) => thread(s, convId).filter((m) => !m.thread_parent_id && (!callIdOf(m) || snake(m.payload, "call_end") != null));
/** The replies in a message's thread, oldest first (not a cue for a Bot). */
export const replies = (s: S, parentId: string) => Object.values(s.messages).filter((m) => m.thread_parent_id === parentId && m.payload?.hidden == null).sort(sortByTime);

export const activeRuns = (s: S, convId?: string, botId?: string): RunRow[] =>
  Object.values(s.runs).filter((r) => ACTIVE.has(r.status) && (!convId || r.conversation_id === convId) && (!botId || r.bot_id === botId));
/** A Bot working (or queued, or waiting on you) here; not one still waiting for the team's quick read. */
export const activeRun = (s: S, botId: string, convId?: string) => activeRuns(s, convId, botId).find((r) => !waitingForTeamRead(s, r)) ?? null;
/**
 * In a team, your message waits for the quick read (botd's triage: who answers it) before anyone works on it;
 * until a member's engine starts it isn't working (everyone showed "trabalhando"; Alex, 22/10).
 */
export function waitingForTeamRead(s: S, r: RunRow): boolean {
  if (r.engine || r.routine_id || s.conversations[r.conversation_id]?.kind !== "group") return false;
  const trigger = r.trigger_message_id ? s.messages[r.trigger_message_id] : undefined;
  return trigger?.author_kind === "user";
}
export const stoppableRuns = (s: S, convId: string) => activeRuns(s, convId).filter((r) => !r.intro && (r.status === "running" || r.status === "queued" || r.status === "waiting_user"));

/** `named: false` leaves out "Ana: ": a channel's row says who spoke on its own (SidebarItem.author). */
export function previewText(s: S, m: MessageRow, named = true): string {
  // A group with colleagues: whoever wrote it ("Ana: "); "Você: " for yours, as everywhere.
  const you = named && m.author_kind === "user" ? `${personName(s, m) ?? "Você"}: ` : "";
  switch (m.kind) {
    case "file": return `Enviou ${m.body}`;
    case "connector_card": return `Sugeriu conectar ${(m.payload?.name as string) ?? "um app"}`;
    case "voice": return `🎤 Áudio: ${firstLine(m.body)}`;
    // A voice note sent as text with its recording (payload.voice) reads as one too (AppModel.previewText).
    case "text": if (m.payload?.voice != null) return `${you}🎤 Áudio: ${plainPreview(m.body)}`; break;
    case "approval": {
      // Only an open card asks: a decided or auto-reviewed one isn't waiting for you (Alex, 24/10).
      const a = approval(s, m);
      if (!a || a.status === "pending") return "Pediu sua permissão";
      const what = plainPreview(m.body);
      if (a.status === "rejected" || a.status === "expired") return `${a.status === "rejected" ? "Você recusou" : "Pedido expirado"}: ${what}`;
      return `${a.payload?.reviewed === "auto" ? "Seguiu sozinho" : "Você permitiu"}: ${what}`;
    }
    case "question": return firstLine(m.body);
    case "handoff": {
      const pair = m.payload?.pair_conversation_id as string | undefined;
      if (pair) {
        const other = s.bots[(m.payload?.to_bot_id as string) ?? ""]?.name ?? "outro Bot";
        return m.payload?.last_author_bot_id && m.payload.last_author_bot_id !== m.author_bot_id ? `${other}: ${plainPreview(m.body)}` : `Enviou mensagem para ${other}: ${plainPreview(m.body)}`;
      }
      return m.payload?.direction === "in" ? `${you}respondeu` : `${you}pediu ajuda`;
    }
  }
  const text = plainPreview(m.body);
  const atts = (m.payload?.attachments as unknown[] | undefined)?.length;
  return you + (text || (atts ? "Anexo" : ""));
}

export type SidebarItem = {
  id: string; kind: Conversation["kind"]; title: string; preview: string; unread: boolean; pinned: boolean; working: boolean; bots: BotRow[]; primary: boolean;
  /** A Bot here is waiting for you (a question, an approval, your hands on its computer): what it wants. */
  waiting: string | null;
  /** The conversation itself (team or folder, its leader…). */
  conversation: Conversation;
  /** The preview is botd's one-line summary of several unread messages (payload.digest), shown as one. */
  summarized?: boolean;
  /** How many of the Bots' messages came since you last read it (a channel's row shows the number). */
  unreadCount?: number;
  /** A channel: who said its last message ("Nick Fury", "Você"), shown before it in bold, as Slack does (Alex, 14/11).
   *  The preview is then what they said, without the name. */
  author?: string | null;
};
/** The preview with its author, for places that show one plain line (SidebarItem.previewLine). */
export const previewLine = (x: SidebarItem) => (x.author ? `${x.author}: ${x.preview}` : x.preview);

const sidebarCache = { v: -1, sel: "" as string | null, key: "", items: [] as SidebarItem[], byBot: new Map<string, SidebarItem>() };
/** The list, worked out once per change (every row asking again stalled switching chats with many Bots). */
export function sidebar(s: S): SidebarItem[] { return cachedSidebar(s).items; }
function cachedSidebar(s: S) {
  const key = `${s.listOrder}|${s.primaryBotId}`;
  if (sidebarCache.v === s.version && sidebarCache.sel === s.selectedConversationId && sidebarCache.key === key) return sidebarCache;
  const waits = new Map<string, Waiting["kind"]>();
  for (const w of waitingForYou(s)) if (!waits.has(w.message.conversation_id)) waits.set(w.message.conversation_id, w.kind);
  const items: SidebarItem[] = [];
  for (const c of Object.values(s.conversations)) {
    if (c.kind === "pair") continue;
    const bots = members(s, c);
    if (c.kind === "direct" && (!bots[0] || bots[0].hidden)) continue;
    const msgs = thread(s, c.id).filter((m) => !callIdOf(m) && !m.thread_parent_id && m.payload?.steps == null && m.payload?.hidden == null);
    const last = msgs[msgs.length - 1];
    // Has messages that haven't arrived yet (they come right after opening): blank, not "Equipe criada".
    const notHereYet = !!c.last_message_at && !thread(s, c.id).length && !s.historyComplete?.[c.id];
    const working = bots.some((b) => activeRun(s, b.id, c.id));
    // What the Bot is doing ("Lendo o arquivo…"), in its own chat.
    let doing: string | null = null;
    if (working && c.kind !== "group") for (const b of bots) { const r = activeRun(s, b.id, c.id); doing = r ? activity(s, r, c.id) : null; if (doing) break; }
    const draft = c.draft?.trim();
    const preview = isFolder(c) ? `Servidor · ${bots.length} Bots`
      : working ? (doing ? doing.slice(0, 1).toUpperCase() + doing.slice(1) + "…" : "Trabalhando…")
      : draft && s.selectedConversationId !== c.id ? `Rascunho: ${draft}`
      : last ? previewText(s, last) : notHereYet ? "" : c.kind === "group" ? "Nenhuma mensagem ainda" : "Sem mensagens";
    const lastBot = [...msgs].reverse().find((m) => m.author_kind === "bot");
    const unread = !!lastBot && (!c.last_read_at || lastBot.created_at > c.last_read_at) && s.selectedConversationId !== c.id;
    // Three or more unread from the Bots: botd's one line for them (digest.ts), in place of the last one.
    const digest = unread && !working && !draft && lastBot && lastBot.id === last?.id ? (lastBot.payload?.digest as JSONObject | undefined)?.text : undefined;
    const pinned = c.kind === "group" ? !!c.pinned : !!(c.pinned || bots[0]?.pinned);
    const w = waits.get(c.id);
    const waiting = !w ? null : w === "approval" ? "Pede sua aprovação" : w === "takeover" ? "Quer que você assuma o computador" : "Esperando sua resposta";
    const summary = typeof digest === "string" && digest ? digest : null;
    // A channel counts what's new, like a text channel: from the end, stopping at what you read (at most 100).
    let count = 0;
    if (unread && c.kind === "group") {
      for (let i = msgs.length - 1; i >= 0 && count <= 99; i--) {
        if (c.last_read_at && msgs[i].created_at <= c.last_read_at) break;
        if (msgs[i].author_kind === "bot") count++;
      }
    }
    // A channel says who spoke last and what, also while a Bot works in it, unless there's a draft or a digest (AppModel.sidebarItem).
    let author: string | null = null, said = summary ?? preview;
    if (c.kind === "group" && !isFolder(c) && !summary && (!draft || s.selectedConversationId === c.id) && last) {
      author = last.author_kind === "user" ? personName(s, last) ?? "Você" : s.bots[last.author_bot_id ?? ""]?.name ?? null;
      said = previewText(s, last, author == null);
    }
    items.push({ id: c.id, kind: c.kind, title: title(s, c), preview: said, unread, pinned, working, bots,
      primary: c.kind === "direct" && bots[0]?.id === s.primaryBotId, waiting, conversation: c, summarized: !!summary, unreadCount: count, author });
  }
  items.sort(sidebarOrderFn(s));
  const byBot = new Map<string, SidebarItem>();
  for (const i of items) if (i.kind === "direct" && i.bots[0] && !byBot.has(i.bots[0].id)) byBot.set(i.bots[0].id, i);
  Object.assign(sidebarCache, { v: s.version, sel: s.selectedConversationId, key, items, byBot });
  return sidebarCache;
}
const byTitle = (a: SidebarItem, b: SidebarItem) => a.title.localeCompare(b.title, "pt-BR", { numeric: true, sensitivity: "base" });
/** How the list is ordered (Ajustes › listOrder): most recent, A–Z, or the hierarchy. Pinned ones stay on top. */
function sidebarOrderFn(s: S) {
  const at = (i: SidebarItem) => i.conversation.last_message_at ?? i.conversation.created_at;
  const leaders = new Set(Object.values(s.conversations).filter(isLed).map((c) => c.leader_bot_id));
  // Your main Bot, then teams with a leader, then their leaders, then groups, then everyone else (A to Z inside each).
  const rank = (i: SidebarItem) => i.kind !== "group" && i.bots[0]?.id === s.primaryBotId ? 0 : isLed(i.conversation) ? 1
    : i.kind !== "group" && leaders.has(i.bots[0]?.id) ? 2 : i.kind === "group" ? 3 : 4;
  // A Bot's place set by hand (bots.sort_order, 0 for all unless set), then the older one: ties never shuffle.
  const place = (i: SidebarItem) => (i.kind !== "group" ? i.bots[0]?.sort_order ?? 0 : 0);
  const tie = (a: SidebarItem, b: SidebarItem) => place(a) - place(b) || byCreation(a.conversation, b.conversation) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return (a: SidebarItem, b: SidebarItem) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (s.listOrder === "alphabetical") return byTitle(a, b) || tie(a, b);
    if (s.listOrder === "hierarchy") return rank(a) - rank(b) || place(a) - place(b) || byTitle(a, b) || tie(a, b);
    return (at(b) < at(a) ? -1 : at(b) > at(a) ? 1 : 0) || tie(a, b);
  };
}

// ── waiting for you (WaitingCenter.swift) ───────────────────────────────────

export type Waiting = { message: MessageRow; kind: "question" | "approval" | "takeover"; title: string };
/** What's waiting for you, newest first: open questions, pending approvals, your hands on a computer. */
/**
 * From the open questions, the pending approvals and the chats where a Bot is active, not from every message
 * (going through every chat's messages on each update was a good part of switching chats; Alex, 22/10).
 */
export function waitingForYou(s: S): Waiting[] {
  const out: Waiting[] = [];
  const name = (m: MessageRow) => s.bots[m.author_bot_id ?? ""]?.name ?? "Bot";
  for (const q of Object.values(s.questions)) {
    const m = q.status === "open" ? s.messages[q.message_id] : undefined;
    if (m?.kind === "question") out.push({ message: m, kind: "question", title: `${name(m)}: ${m.body}` });
  }
  for (const a of Object.values(s.approvals)) {
    const m = a.status === "pending" ? s.messages[a.message_id] : undefined;
    if (m?.kind === "approval") out.push({ message: m, kind: "approval", title: `${name(m)}: ${m.body}` });
  }
  // Taking over its screen: only a Bot that's still on (waiting or working) can be waiting for it.
  const active = new Set(Object.values(s.runs).filter((r) => r.status === "waiting_user" || r.status === "running").map((r) => r.conversation_id));
  for (const c of active) for (const m of thread(s, c).slice(-40)) {
    if (m.kind === "status" && m.payload?.takeover === "waiting") out.push({ message: m, kind: "takeover", title: `${name(m)}: ${m.body}` });
  }
  return out.sort((a, b) => (a.message.created_at < b.message.created_at ? 1 : -1));
}
/**
 * What a Bot is doing now, in one order for every place that says it (AppModel.botNow): the header and the profile
 * each read their own and disagreed ("esperando você" beside "Livre"; design review, 28/10). Waiting for you comes
 * first: it's the one you can act on, and it's what the list's hand already says.
 */
export type BotNow = { kind: "waiting" } | { kind: "paused" } | { kind: "working"; run: RunRow } | { kind: "queued" } | { kind: "free" };
export function botNow(s: S, botId: string, convId?: string): BotNow {
  const mine = (c: string) => convId == null || c === convId;
  if (waitingForYou(s).some((w) => w.message.author_bot_id === botId && mine(w.message.conversation_id))
    || Object.values(s.runs).some((r) => r.bot_id === botId && r.status === "waiting_user" && mine(r.conversation_id))) return { kind: "waiting" };
  if (s.botsPaused || s.bots[botId]?.paused === true) return { kind: "paused" };
  const run = activeRun(s, botId, convId);
  if (run) return run.status === "queued" ? { kind: "queued" } : { kind: "working", run };
  return { kind: "free" };
}
/** How many chats wait on you (the taskbar badge, like the Dock's). */
export const waitingChats = (s: S) => new Set(waitingForYou(s).map((w) => w.message.conversation_id)).size;
/** `asked` and `reply` apart, with how it ended, for the history's two lines (Iago's redesign, 26/10). */
export type Resolved = { id: string; conversationId: string; title: string; outcome: string; at: string;
  botId: string; asked: string; reply: string; end: "answered" | "allowed" | "denied" | "expired" | "dismissed" };
/** "Resolvidos nas últimas 24 h": what you answered or decided (not what the auto-review let through), newest first, up to 30. */
export function resolvedRecently(s: S, now = Date.now()): Resolved[] {
  const since = new Date(now - 86_400_000).toISOString();
  const out: Resolved[] = [];
  for (const a of Object.values(s.approvals)) {
    const m = s.messages[a.message_id];
    if (a.status === "pending" || !m || m.created_at <= since || a.payload?.reviewed === "auto") continue;
    const outcome = a.status === "approved" ? "Permitido" : a.status === "rejected" ? "Não permitido" : "Expirou";
    out.push({ id: a.id, conversationId: m.conversation_id, title: `${s.bots[a.bot_id]?.name ?? "Bot"}: ${a.summary}`, outcome, at: m.created_at,
      botId: a.bot_id, asked: a.summary, reply: outcome, end: a.status === "approved" ? "allowed" : a.status === "rejected" ? "denied" : "expired" });
  }
  for (const q of Object.values(s.questions)) {
    const m = s.messages[q.message_id];
    if (q.status === "open" || !m || m.created_at <= since) continue;
    out.push({ id: q.id, conversationId: m.conversation_id, title: `${s.bots[q.bot_id]?.name ?? "Bot"}: ${q.prompt}`,
      outcome: q.status === "answered" ? `Respondido: ${q.answer ?? ""}` : "Dispensada", at: m.created_at,
      botId: q.bot_id, asked: q.prompt, reply: q.status === "answered" ? q.answer ?? "" : "Dispensada", end: q.status === "answered" ? "answered" : "dismissed" });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 30);
}

export const question = (s: S, m: MessageRow) => Object.values(s.questions).find((q) => q.message_id === m.id || q.id === m.payload?.question_id) ?? null;
/** A question that shows pieces to approve (botd show_preview): its title, files in order and caption (AppModel.previewOf). */
export function preview(s: S, m: MessageRow): { title: string; files: FileRow[]; caption: string | null } | null {
  const p = m.kind === "question" ? m.payload?.preview as JSONObject | undefined : undefined;
  const ids = p ? snake(p, "file_ids") : null;
  const files = Array.isArray(ids) ? ids.map((id) => s.files[String(id)]).filter((f): f is FileRow => !!f) : [];
  if (!files.length) return null;
  return { title: typeof p?.title === "string" ? p.title : "Prévia", files, caption: typeof p?.caption === "string" ? p.caption : null };
}
export const approval = (s: S, m: MessageRow) => Object.values(s.approvals).find((a) => a.message_id === m.id || a.id === m.payload?.approval_id) ?? null;
export const file = (s: S, m: MessageRow) => s.files[(m.payload?.file_id as string) ?? ""] ?? Object.values(s.files).find((f) => f.message_id === m.id) ?? null;
export const openQuestion = (s: S, convId: string) => {
  const ids = new Set(thread(s, convId).map((m) => m.id));
  return Object.values(s.questions).find((q) => q.status === "open" && ids.has(q.message_id)) ?? null;
};
export const botReactions = (s: S, m: MessageRow) => Object.values(s.reactions).filter((r) => r.message_id === m.id && r.by_kind === "bot");
export const myReactions = (s: S, m: MessageRow) => Object.values(s.reactions).filter((r) => r.message_id === m.id && r.by_kind === "user");
/** Text, files, photos, videos and voice memos (yours or a Bot's) can be replied to; cards and lines can't. */
export function canReply(m: MessageRow): boolean {
  if (m.status === "streaming") return false;
  if (m.kind === "file" || m.kind === "voice") return true;
  return m.kind === "text" && (!!m.body.trim() || m.payload?.attachments != null);
}

export const memoriesOf = (s: S, botId: string) => {
  const order = { preference: 0, fact: 1, summary: 2 } as Record<string, number>;
  return Object.values(s.memories).filter((m) => m.bot_id === botId).sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3) || (a.created_at < b.created_at ? 1 : -1));
};
export const connectorOn = (s: S, sk: SkillRow) => !sk.connector_id || s.connectors[sk.connector_id]?.status === "connected";
export const skillsFor = (s: S, botIds: string[]) =>
  Object.values(s.skills).filter((k) => k.status === "active" && (!k.bot_id || botIds.includes(k.bot_id)) && connectorOn(s, k)).sort((a, b) => a.slug.localeCompare(b.slug));
export function skillMatches(s: S, draft: string, botIds: string[]) {
  if (!draft.startsWith("/") || /\s/.test(draft)) return [];
  const q = draft.slice(1).toLowerCase();
  return skillsFor(s, botIds).filter((k) => skillName(s, k).toLowerCase().startsWith(q)).slice(0, 6);
}
/**
 * The name a skill is called by: "/x" for a Bot's own "x-2" (AppModel.slug). A /name is unique in the account, so
 * a .bots imported again gave the new Bot "/x-2"; botd already runs "/x" as that Bot's copy, so the app says "/x"
 * too, unless the Bot or the library has another "/x".
 */
export function skillName(s: S, k: SkillRow): string {
  const m = /^(.*)-\d+$/.exec(k.slug);
  if (!k.bot_id || !m) return k.slug;
  const base = m[1];
  const copy = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(-\\d+)?$`);
  const clash = Object.values(s.skills).some((o) => o.id !== k.id && ((!o.bot_id && o.slug === base) || (o.bot_id === k.bot_id && copy.test(o.slug))));
  return clash ? k.slug : base;
}
export const routinesOf = (s: S, botId: string) => Object.values(s.routines).filter((r) => r.bot_id === botId).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
export const history = (s: S, routineId: string) => Object.values(s.routineRuns).filter((r) => r.routine_id === routineId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

const NO_ENGINES: EngineInfo[] = [];   // one empty list: a fresh [] in a selector re-renders forever
export const engines = (s: S): EngineInfo[] => s.health?.engines ?? NO_ENGINES;
export function engineLabel(s: S, id: string | null | undefined): string {
  if (!id || id === "scripted") return "Nenhum";
  if (id === "offline") return "Agente desligado";
  return engines(s).find((e) => e.id === id)?.label ?? id;
}
export const ENGINE_HINTS: Record<string, string> = {
  claude: "Comandos e acesso fora da pasta pedem sua aprovação aqui no chat.",
  codex: "Trabalha num sandbox: só mexe na pasta do Bot, e os comandos rodam sem internet.",
  opencode: "Edita arquivos na pasta do Bot. Comandos de terminal ficam bloqueados.",
  antigravity: "Edita arquivos e roda comandos num sandbox, na pasta do Bot.",
  grok: "Edita arquivos na pasta do Bot. Comandos de terminal ficam bloqueados.",
  local: `Roda no seu ${HOST}; nada sai daqui.`,
  default: "Usa o primeiro pronto: Claude Code, Codex, OpenCode, Antigravity, Grok, LM Studio, Ollama.",
};

/** The accent seed for a conversation (direct chats with "Cor do Bot"), or null. */
export const accentSeed = (s: S, convId: string | null) => {
  const c = convId ? s.conversations[convId] : null;
  return c && c.kind === "direct" && s.accentFromBot ? s.bots[c.bot_ids[0]]?.avatar_seed ?? null : null;
};

// ── the main Bot ────────────────────────────────────────────────────────────

/** The main Bot (the star): chosen, else the oldest. It can be replaced, not deleted. */
export function primaryBot(s: S): BotRow | null {
  const chosen = s.primaryBotId ? s.bots[s.primaryBotId] : undefined;
  if (chosen) return chosen;
  return myBots(s).sort((a, b) => (a.created_at < b.created_at ? -1 : 1))[0] ?? null;
}
/** Your Bots: a group you joined brings its owner's Bots along, but they're his, shown only there. */
export const myBots = (s: S): BotRow[] => Object.values(s.bots).filter((b) => !b.user_id || !s.me || b.user_id === s.me);

// ── teams and folders (a leader, roles, a board and a knowledge base: migration 0031) ──

/** Teams and folders worked out once per change, like the list (every row asking again was O(groups·chats·Bots)). */
const nestCache = { v: -1, key: "", nested: null as Set<string> | null, top: null as SidebarItem[] | null };
function nestScope(s: S) {
  const key = `${s.listOrder}|${s.primaryBotId}|${s.selectedConversationId}|${s.focusFolder}`;
  if (nestCache.v !== s.version || nestCache.key !== key) Object.assign(nestCache, { v: s.version, key, nested: null, top: null });
  return nestCache;
}
/** Bots whose chat lives in a folder's section. A team's Bots aren't hidden in it any more: like WhatsApp, the team is one
 *  chat and its Bots are chats of their own in the list too (Alex, 30/10). */
export function nestedBotIds(s: S): Set<string> {
  const c = nestScope(s);
  return (c.nested ??= nestedBotIdsNow(s));
}
function nestedBotIdsNow(s: S): Set<string> {
  const out = new Set<string>();
  for (const f of Object.values(s.conversations).filter(isFolder)) for (const b of f.bot_ids) out.add(b);
  const main = primaryBot(s);
  if (main) out.delete(main.id);
  return out;
}
/** Your folders, by name. */
export const folders = (s: S): Conversation[] =>
  Object.values(s.conversations).filter(isFolder).sort((a, b) => (a.title ?? "").localeCompare(b.title ?? "", "pt-BR", { numeric: true }));
export const folderOf = (s: S, botId: string) => folders(s).find((f) => f.bot_ids.includes(botId)) ?? null;
/** A team lives in a folder when all its Bots do (Alex, 28/10: teams couldn't go into a folder); nothing new is saved. */
export function folderOfTeam(s: S, team: Conversation): Conversation | null {
  if (!isTeam(team) || !team.bot_ids.length) return null;
  const main = primaryBot(s)?.id;
  const bots = team.bot_ids.filter((b) => b !== main);
  if (!bots.length) return null;
  return folders(s).find((f) => bots.every((b) => f.bot_ids.includes(b))) ?? null;
}
/** Your own teams (not a colleague's group), as the list shows them: for Nova pasta and Mover para. */
export const ownTeams = (s: S): Conversation[] =>
  sidebarTop(s).filter((x) => x.kind === "group" && !isFolder(x.conversation) && !isGuest(s, x.id)).map((x) => x.conversation);
/** The list's top level: without the Bots that live in a folder; with "Focar nesta pasta", only that folder. */
export function sidebarTop(s: S): SidebarItem[] {
  const c = nestScope(s);
  return (c.top ??= sidebarTopNow(s));
}
function sidebarTopNow(s: S): SidebarItem[] {
  const nested = nestedBotIds(s);
  const focus = s.focusFolder && s.conversations[s.focusFolder] && isFolder(s.conversations[s.focusFolder]) ? s.focusFolder : null;
  return sidebar(s).filter((i) => {
    if (isFolder(i.conversation) && focus && i.id !== focus) return false;
    return i.kind === "group" || !nested.has(i.bots[0]?.id);
  });
}
/** A member's own chat as a list item (unread, waiting…), for its row inside the team. */
export const memberItem = (s: S, botId: string) => cachedSidebar(s).byBot.get(botId) ?? null;
/**
 * Replying to a Bot's message in a group counts as an @ to it: it answers (with anyone else you named). Naming
 * another Bot in the reply hands it over ("pode cuidar disso Rui?" on Iago's message goes to Rui alone). null:
 * not a reply to a Bot here, or "pessoal, …" (everyone).
 */
export function replyRecipients(s: S, convId: string, body: string, replyTo: string | null | undefined): string[] | null {
  const m = replyTo ? s.messages[replyTo] : undefined;
  const c = s.conversations[convId];
  const b = m?.author_kind === "bot" ? m.author_bot_id : null;
  if (!b || !c || c.bot_ids.length <= 1 || !c.bot_ids.includes(b) || forEveryone(body)) return null;
  const named = c.bot_ids.filter((id) => { const x = s.bots[id]; return !!x && (mentions(body, x.name) || calls(body, x.name, true)); });
  return named.some((id) => id !== b) ? named : [b];
}
/**
 * In a group, a Bot called by name without @ ("Rui, …", "pode Rui?"): only the ones called wake (the messages
 * are sealed, so the database can't read names). With an @ too, the one called by name still wakes. null: as
 * before (an @ the store finds, or everyone and botd's quick read picks).
 */
export function calledRecipients(s: S, convId: string, body: string): string[] | null {
  const c = s.conversations[convId];
  if (!c || c.kind !== "group" || c.bot_ids.length <= 1 || forEveryone(body)) return null;
  const all = c.bot_ids.map((id) => s.bots[id]).filter(Boolean);
  const called = all.filter((b) => calls(body, b.name, false)).map((b) => b.id);
  if (!called.length) return null;
  const tagged = all.filter((b) => mentions(body, b.name)).map((b) => b.id);
  return [...tagged, ...called.filter((id) => !tagged.includes(id))];
}
/** Who a message goes to (AppModel.send): a reply's Bot, else the ones called by name; null for the usual rule. */
export const recipients = (s: S, convId: string, body: string, replyTo?: string | null) => replyRecipients(s, convId, body, replyTo) ?? calledRecipients(s, convId, body);
/** The composer's hint: "Mensagem para Claudio", or the group's name. */
export function composerPlaceholder(s: S, convId: string): string {
  const c = s.conversations[convId];
  if (!c) return "Mensagem";
  if (c.kind === "group") return `Mensagem para ${groupTitle(s, c)}`;
  const b = s.bots[c.bot_ids[0]];
  return b ? `Mensagem para ${b.name}` : "Mensagem";
}
/** A team's Bots for its list: the leader first, then the others. */
export function teamMembers(s: S, c: Conversation): BotRow[] {
  const all = members(s, c);
  return [...all.filter((b) => b.id === c.leader_bot_id), ...all.filter((b) => b.id !== c.leader_bot_id)];
}
/** The stacked avatar's two Bots: someone behind, the leader in front. */
export function teamAvatar(s: S, c: Conversation): BotRow[] {
  const o = teamMembers(s, c);
  return o.length > 1 ? [o[1], o[0]] : o;
}
export const role = (c: Conversation, botId: string) => c.team?.roles?.[botId]?.trim() || null;
/** What a member's tag says: its role in the team, else its own label (as the team's panel shows it). */
export const memberRole = (c: Conversation, b: BotRow) => role(c, b.id) ?? (b.label?.trim() || null);
/** A team's notes ("note") or tasks ("task"), in their order. */
export const teamItemsOf = (s: S, convId: string, kind: TeamItemRow["kind"]) =>
  Object.values(s.teamItems).filter((i) => i.conversation_id === convId && i.kind === kind).sort((a, b) => a.position - b.position);
export const openTasks = (s: S, convId: string) => teamItemsOf(s, convId, "task").filter((t) => t.status !== "done").length;
/** In a group, what each Bot is doing in one line: one works, the others wait their turn or are queued. */
export function groupActivity(s: S, convId: string): string {
  const working = activeRuns(s, convId).filter((r) => !r.intro && s.bots[r.bot_id]);
  const queued = (r: RunRow) => (r.status === "queued" ? 1 : 0);
  working.sort((a, b) => queued(a) - queued(b) || (a.created_at < b.created_at ? -1 : 1));
  return working.map((r, i) => {
    const name = s.bots[r.bot_id].name;
    if (r.status === "queued") return `${name} na fila`;
    return i > 0 ? `${name} esperando a vez` : `${name} trabalhando…`;
  }).join(" · ");
}
/** Bots that match a search, best first: name starting with it, name containing it, then role or job. */
export function searchBots(s: S, query: string): BotRow[] {
  const q = searchKey(query);
  const all = myBots(s).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  if (!q) return all;
  const rank = (b: BotRow) => { const n = searchKey(b.name); return n.startsWith(q) ? 0 : n.includes(q) ? 1 : searchKey(b.label ?? "").includes(q) ? 2 : searchKey(b.description).includes(q) ? 3 : null; };
  return all.map((b) => [b, rank(b)] as const).filter((x) => x[1] != null).sort((a, b) => a[1]! - b[1]!).map((x) => x[0]);
}

/** The team's Lições note (botd teams.ts LESSONS) and its lines, newest last: what it learned from its mistakes. */
export const lessonsNote = (s: S, convId: string) => teamItemsOf(s, convId, "note").find((n) => n.title.toLowerCase() === "lições") ?? null;
export const lessons = (s: S, convId: string): string[] =>
  (lessonsNote(s, convId)?.body ?? "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));

/** "Agora" in a team's panel (AppModel.teamNow): each member, what it's doing and since when, who it waits for, its task. */
export type MemberNow = { bot: BotRow; state: string; kind: "working" | "queued" | "waitingYou" | "waitingBot" | "free"; since: string | null; task: string | null };
export function teamNow(s: S, c: Conversation): MemberNow[] {
  const tasks = teamItemsOf(s, c.id, "task");
  const msgs = thread(s, c.id);
  return members(s, c).map((b) => {
    const task = tasks.find((t) => t.assignee_bot_id === b.id && t.status === "doing")?.title
      ?? (() => { const t = tasks.find((x) => x.assignee_bot_id === b.id && x.status === "todo"); return t ? `A seguir: ${t.title}` : null; })();
    const run = activeRun(s, b.id, c.id);
    if (run) {
      if (run.status === "waiting_user") return { bot: b, state: "Esperando você", kind: "waitingYou", since: null, task };
      if (run.status === "queued") return { bot: b, state: "Na fila", kind: "queued", since: null, task };
      const doing = activity(s, run, c.id);
      return { bot: b, state: doing ? doing.charAt(0).toUpperCase() + doing.slice(1) : "Trabalhando", kind: "working", since: run.started_at ?? run.created_at, task };
    }
    // It ended its turn waiting for teammates (botd team.ts waiting_for) and hasn't spoken since.
    const last = [...msgs].reverse().find((m) => m.author_bot_id === b.id && m.author_kind === "bot" && m.kind === "text");
    const ids = Array.isArray(snake(last?.payload, "waiting_for")) ? snake(last?.payload, "waiting_for") as string[] : [];
    const names = ids.map((id) => s.bots[id]?.name).filter((n): n is string => !!n);
    if (names.length) return { bot: b, state: `Esperando ${names.length > 1 ? names.slice(0, -1).join(", ") + " e " + names.at(-1) : names[0]}`, kind: "waitingBot", since: last!.created_at, task };
    return { bot: b, state: "Livre", kind: "free", since: null, task };
  });
}

// ── brains ──────────────────────────────────────────────────────────────────

/** The engine a Bot thinks with now: its own choice, else the automatic one. */
/**
 * A Bot on Antigravity can't use the Bots' computer until its tools are allowed there (Extras.swift
 * computerNote): what to say in its screen window, or null. `allows` is whether they are.
 */
export function computerNote(s: S, bot: BotRow, allows: boolean | null): string | null {
  const id = parseBrain(bot.model).engine ?? s.health?.model ?? "";
  if (!id.startsWith("cli:antigravity") || allows !== false) return null;
  return `${bot.name} usa o Antigravity, que só usa o computador dos Bots depois que você libera as ferramentas do Bots nele (botão abaixo, ou Ajustes › Uso › Motores). Até lá, ele só roda comandos aqui com /computador.`;
}

export function engineOf(s: S, bot: BotRow): EngineInfo | null {
  const id = parseBrain(bot.model).engine ?? s.health?.model;
  return engines(s).find((e) => e.id === id) ?? null;
}
/** The Bot's brain in a word or two, for its row in the list ("Opus", "Gemini 3.8 Flash"); null on "Automático". */
export function modelBadge(s: S, bot: BotRow): string | null {
  const c = parseBrain(bot.model);
  if (!c.engine) return null;
  const e = engines(s).find((x) => x.id === c.engine || c.engine!.startsWith(x.id + "/"));
  if (c.model) return e?.models?.find((m) => m.id === c.model)?.label ?? c.model;
  return (e?.label ?? c.engine).replace("Claude Code", "Claude").split(" · ").pop() ?? null;
}
const MAKERS: Array<[RegExp, string]> = [
  [/claude|opus|sonnet|haiku/, "claude.ai"], [/gpt|codex|o3|o4/, "openai.com"], [/gemini|antigravity/, "gemini.google.com"],
  [/grok/, "x.ai"], [/deepseek/, "deepseek.com"], [/qwen/, "qwen.ai"], [/llama/, "llama.com"], [/mistral|devstral/, "mistral.ai"],
  [/kimi/, "moonshot.ai"], [/glm/, "z.ai"], [/opencode/, "opencode.ai"], [/ollama/, "ollama.com"], [/lmstudio/, "lmstudio.ai"],
];
/** Whose brain a Bot uses, as a website for its logo and a name for the tooltip (the model's maker first, else the engine's). */
/** `always`: also when the list's logos are off in Ajustes (the Bot's own profile shows it anyway). */
export function modelLogo(s: S, bot: BotRow, always = false): { domain: string; name: string } | null {
  const name = s.showModelLogo || always ? modelBadge(s, bot) : null;
  if (!name) return null;
  const c = parseBrain(bot.model);
  const text = `${c.model ?? ""} ${c.engine ?? ""}`.toLowerCase();
  let best: { at: number; domain: string } | null = null;
  for (const [re, domain] of MAKERS) { const at = text.search(re); if (at >= 0 && (!best || at < best.at)) best = { at, domain }; }
  return best ? { domain: best.domain, name } : null;
}

// ── reactions and quotes ────────────────────────────────────────────────────

export type ReactionGroup = { emoji: string; names: string[] };
/** The Bots' reactions on a message, by emoji with who reacted (in the order they came). */
export function botReactionGroups(s: S, m: MessageRow, except?: string): ReactionGroup[] {
  const out: ReactionGroup[] = [];
  for (const r of botReactions(s, m).sort((a, b) => (a.emoji < b.emoji ? -1 : 1))) {
    if (except && r.by_bot_id === except) continue;
    const name = s.bots[r.by_bot_id ?? ""]?.name ?? "Bot";
    const g = out.find((x) => x.emoji === r.emoji);
    if (g) g.names.push(name); else out.push({ emoji: r.emoji, names: [name] });
  }
  return out;
}
/** Every reaction on a message by emoji, yours as "Você" first: the pill on the bubble (WhatsApp's). */
export function reactionGroups(s: S, m: MessageRow): ReactionGroup[] {
  const out: ReactionGroup[] = myReactions(s, m).map((r) => r.emoji).sort().map((emoji) => ({ emoji, names: ["Você"] }));
  for (const g of botReactionGroups(s, m)) {
    const mine = out.find((x) => x.emoji === g.emoji);
    if (mine) mine.names.push(...g.names); else out.push(g);
  }
  return out;
}
/** A message as a quote: who said it ("Você" for yours, a colleague's name in a group with colleagues) and its text. */
export const quoteOf = (s: S, m: MessageRow) => ({ author: m.author_kind === "user" ? personName(s, m) ?? "Você" : s.bots[m.author_bot_id ?? ""]?.name ?? "Bot", text: quoteText(s, m) });
/** The files a message carries (its attachments, or a file message's own). */
export function attachments(s: S, m: MessageRow): FileRow[] {
  const list = (m.payload?.attachments as Array<{ file_id?: string }> | undefined) ?? [];
  return list.map((a) => s.files[a.file_id ?? ""]).filter(Boolean);
}
/** What a quote says: the text, or for a file, photo or video what it is ("📷 Foto", "📎 nome.pdf"). */
export function quoteText(s: S, m: MessageRow): string {
  const files = m.kind === "file" ? [file(s, m)].filter((x): x is FileRow => !!x) : attachments(s, m);
  const names = m.kind === "file" && !files.length ? [m.body] : files.map((f) => f.name);
  if (!names.length) return m.kind === "voice" ? "🎤 Áudio" : m.body;
  const f = files[0];
  const label = files.length === 1 ? (f.mime.startsWith("image/") ? "📷 Foto" : f.mime.startsWith("video/") ? "🎬 Vídeo" : `📎 ${f.name}`)
    : names.length === 1 ? `📎 ${names[0]}` : `📎 ${names.length} arquivos`;
  return m.kind === "text" && m.body ? `${label} · ${m.body}` : label;
}
/** The message yours replies to, quoted (null if it isn't a reply or that message is gone); "Citar" shows only the passage. */
export function replyQuoteOf(s: S, m: MessageRow): { author: string; text: string } | null {
  const ref = snake(m.payload, "reply_to");
  // Older Windows replies carried the quote itself ({id, author, text}).
  if (ref && typeof ref === "object" && !Array.isArray(ref)) {
    const o = ref as { author?: string; text?: string };
    return o.text ? { author: o.author ?? "Bot", text: o.text } : null;
  }
  const quoted = typeof ref === "string" ? s.messages[ref] : undefined;
  if (!quoted) return null;
  const q = quoteOf(s, quoted);
  const excerpt = snake(m.payload, "reply_excerpt");
  return typeof excerpt === "string" && excerpt ? { author: q.author, text: excerpt } : q;
}

// ── backstage and what a Bot is doing (Extras.swift) ────────────────────────

export const isAutoApproval = (s: S, m: MessageRow) => {
  if (m.kind !== "approval") return false;
  const a = approval(s, m);
  return a?.status === "approved" && a.payload?.reviewed === "auto";
};
/** Kept out of the conversation: the "Passo a passo" of each answer, cues for a Bot, and what the auto-review let through. */
export function isBackstage(s: S, m: MessageRow): boolean {
  // What the Bot did shows under its answer once the turn is over (closed, one line), unless that turn already had
  // its steps card (the plan it kept), or it was a single step.
  const steps = m.payload?.steps;
  if (m.kind === "status" && Array.isArray(steps)) {
    const run = snake(m.payload, "run_id");
    if (m.payload?.done == null || steps.length < 2 || typeof run !== "string") return true;
    return hasPlanCard(s, run, m.conversation_id);
  }
  if (m.kind === "status" && steps != null) return true;
  if (m.payload?.hidden != null) return true; // a cue for a Bot ("your draft was sent"), not for you
  // …or that cue repeated by the Bot's engine at the start of its answer (botd drops it too).
  if (m.author_kind === "bot" && m.body.startsWith("[O usuário aprovou o rascunho") && m.body.trim().endsWith("]")) return true;
  return m.kind === "approval" && isAutoApproval(s, m) && approval(s, m)?.status !== "pending";
}
const hasPlanCard = (s: S, run: string, convId: string) =>
  thread(s, convId).slice(-80).some((x) => x.kind === "widget" && (x.payload?.plan as JSONObject | undefined)?.run_id === run);
/** A message the chat has nothing to show for (an approval or question whose record isn't here, an empty steps line…). */
export function rendersNothing(s: S, m: MessageRow): boolean {
  switch (m.kind) {
    case "approval": return !approval(s, m);
    case "question": return !question(s, m);
    case "status": {
      const steps = m.payload?.steps;
      if (Array.isArray(steps)) return !steps.length;
      return m.payload?.takeover == null && m.payload?.login == null && !m.body.trim();
    }
    case "handoff": {
      const pair = snake(m.payload, "pair_conversation_id");
      if (typeof pair !== "string" || !pair) return false;
      const other = m.payload?.direction === "out" ? snake(m.payload, "to_bot_id") : m.author_bot_id;
      return typeof other !== "string" || !s.bots[other];
    }
    default: return false;
  }
}
/** The "Passo a passo" message of a run still going (the conversation shows it as the working card). */
export function isLiveSteps(s: S, m: MessageRow): boolean {
  if (m.kind !== "status" || m.payload?.steps == null || m.payload?.done != null) return false;
  const r = s.runs[(snake(m.payload, "run_id") as string) ?? ""];
  return r?.status === "running" || r?.status === "queued";
}
/** What that run has done so far, from its live "Passo a passo" message. */
function liveMessage(s: S, run: RunRow, convId: string) {
  return [...mainThread(s, convId)].reverse().find((x) => x.kind === "status" && snake(x.payload, "run_id") === run.id && x.payload?.done == null);
}
export function liveSteps(s: S, run: RunRow, convId: string): string[] | null {
  const steps = liveMessage(s, run, convId)?.payload?.steps;
  return Array.isArray(steps) ? steps.filter((x): x is string => typeof x === "string") : null;
}
/** What a working Bot is doing now, in a few words ("clicando por aí", "lendo o arquivo"…); null when it isn't working. */
export function activity(s: S, run: RunRow, convId: string, withSteps = true): string | null {
  if (withSteps) { const p = planStep(s, run, convId); if (p) return `na etapa ${p.at} de ${p.of} · ${lowerFirst(p.step)}`; }
  if (run.status === "waiting_user") return lowerFirst(ACTIVITY.waitingForYou);
  if (run.status !== "running") return null;
  // What it said it's about to do (modo direto), for a while; then the step as it happens, with what it's on
  // ("lendo club.html"), from botd: the stock phrases only when there's neither (AppModel.activity, Alex 01/11).
  const live = liveMessage(s, run, convId)?.payload;
  const said = typeof live?.said === "string" ? live.said : null, at = Number(snake(live ?? {}, "said_at"));
  if (said && Date.now() - at < 15_000) return said.replace(/[.…]+$/, "");
  if (typeof live?.now === "string" && live.now) return live.now;
  const steps = liveSteps(s, run, convId);
  const last = steps?.[steps.length - 1];
  if (!last) return lowerFirst(pickFor(run.id, ACTIVITY.thinking));
  return lowerFirst(activityPhrase(last) ?? pickFor(run.id, ACTIVITY.working));
}
/** Its last step is making a picture (the grain in the chat while it comes). */
export function isMakingPicture(s: S, run: RunRow): boolean {
  const steps = run.status === "running" ? liveSteps(s, run, run.conversation_id) : null;
  const last = steps?.[steps.length - 1];
  return !!last && activityPhrase(last) === ACTIVITY.generatingPhoto;
}
/** A Bot's message that answers another Bot (its run was started by that Bot), not you: that Bot's name. */
export function answering(s: S, m: MessageRow): string | null {
  if (m.author_kind !== "bot" || !m.author_bot_id) return null;
  const run = Object.values(s.runs).filter((r) => r.bot_id === m.author_bot_id && r.conversation_id === m.conversation_id && r.created_at <= m.created_at)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  const trigger = run?.trigger_message_id ? s.messages[run.trigger_message_id] : undefined;
  const other = trigger?.author_kind === "bot" ? trigger.author_bot_id : null;
  return other && other !== m.author_bot_id ? s.bots[other]?.name ?? null : null;
}

// ── memories across Bots, usage ─────────────────────────────────────────────

/** "O que os Bots sabem de você": every Bot's memories (no summaries), your main Bot first, then by name. */
export function memoriesByBot(s: S): Array<{ bot: BotRow; memories: MemoryRow[]; forAll: boolean }> {
  const main = primaryBot(s)?.id;
  const by = new Map<string, MemoryRow[]>();
  for (const m of Object.values(s.memories)) if (m.kind !== "summary" && s.bots[m.bot_id]) by.set(m.bot_id, [...(by.get(m.bot_id) ?? []), m]);
  return [...by.entries()].map(([id, list]) => ({ bot: s.bots[id], memories: list.sort((a, b) => (a.created_at < b.created_at ? -1 : 1)), forAll: id === main }))
    .sort((a, b) => Number(b.forAll) - Number(a.forAll) || a.bot.name.localeCompare(b.bot.name, "pt-BR"));
}
/** One Bot's (or every Bot's, with null) usage since a moment, from loadUsage's rows. */
export const usageOf = (s: S, botId: string | null, since: Date): UsageTotals => sumUsage(s.usageRows, botId, since);
export const usageByBot = (s: S) => usageByBotOf(s.usageRows);
/** The rule that paused an approval card ("Sempre perguntar: “rm”"), split for the card. */
export function pausedRule(m: MessageRow): { kind: string; rule: string } | null {
  const p = snake(m.payload, "paused_by");
  if (typeof p !== "string" || !p) return null;
  const parts = p.split(": ");
  return { kind: parts.length > 1 ? parts[0] : "", rule: (parts.length > 1 ? parts.slice(1).join(": ") : p).replace(/^[“”"]+|[“”"]+$/g, "") };
}
export type { ApprovalRow };
/** Whether a new message should be announced: an approval only once linked to its card and still waiting on you (not one the auto-review let through). */
export const notifiable = (s: S, m: MessageRow) => m.kind !== "approval" || approval(s, m)?.status === "pending";

// ── groups with colleagues (GroupPeople.swift) ──────────────────────────────

export const group = (s: S, convId: string | null | undefined): GroupInfo | null => (convId ? s.groups?.[convId] ?? null : null);
/** Someone else's group you're in. */
export const isGuest = (s: S, convId: string | null | undefined) => { const g = group(s, convId); return !!g && g.ownerId !== s.me; };
/** Your role in a group (owner, admin, member); null when it isn't one with colleagues. */
export const myRole = (s: S, convId: string | null | undefined) => { const g = group(s, convId); return g ? roleOf(g, s.me) : null; };
/** Who wrote a person's message in a group with colleagues ("Você", "Ana"); null anywhere else. */
export function personName(s: S, m: MessageRow): string | null {
  const g = m.author_kind === "user" ? s.groups?.[m.conversation_id] : undefined;
  return g ? personLabel(g, m.author_user_id, s.me) : null;
}
/** The photo of who wrote a person's message in a group with colleagues (yours, or theirs once readable). */
export function personPhoto(s: S, m: MessageRow): string | null {
  const g = m.author_kind === "user" ? s.groups?.[m.conversation_id] : undefined;
  if (!g) return null;
  const id = m.author_user_id ?? g.ownerId;
  return id === s.me ? s.profile?.photo ?? null : groupPerson(g, id)?.photo ?? null;
}
/** A person's message that isn't yours (a colleague's): it shows on the other side, with their name. */
export function isColleague(s: S, m: MessageRow): boolean {
  const g = m.author_kind === "user" ? s.groups?.[m.conversation_id] : undefined;
  return !!g && !!s.me && (m.author_user_id ?? g.ownerId) !== s.me;
}
/** Two messages from the same person (one name and one face for the run); null author: the owner. */
export const samePerson = (a: MessageRow, b: MessageRow) => a.author_kind === "user" && b.author_kind === "user" && (a.author_user_id ?? null) === (b.author_user_id ?? null);
/** In someone else's group, a card that's the owner's alone (his computer, his accounts): you see it, he decides. */
export const ownerDecides = (s: S, a: ApprovalRow, convId: string) => isGuest(s, convId) && a.owner_only !== false;
/** The people of a group with colleagues, the owner first and you last; empty anywhere else. */
export const people = (s: S, convId: string): GroupPerson[] => { const g = group(s, convId); return g ? sortedPeople(g, s.me) : []; };
/** The face a group with colleagues shows beside its Bots: someone else in it (the owner, in theirs). */
export function groupFace(s: S, convId: string): { name: string; photo: string | null } | null {
  const g = group(s, convId);
  if (!g) return null;
  const other = g.ownerId !== s.me ? groupPerson(g, g.ownerId) : people(s, convId).find((p) => p.userId !== s.me) ?? null;
  return other ? { name: other.name || "Colega", photo: other.photo } : null;
}
/** "de Ana": a Bot of someone else's in a group with colleagues (migration 53); null for yours and anywhere else. */
export function botOwnerTag(s: S, b: BotRow, convId: string): string | null {
  const g = group(s, convId);
  if (!g || !b.user_id || b.user_id === s.me) return null;
  return `de ${groupPerson(g, b.user_id)?.name.trim() || "um colega"}`;
}
/** You may bring Bots of yours here: your group, or one where you're an admin. */
export function canBringBots(s: S, convId: string): boolean {
  const g = group(s, convId);
  return g ? canInvite(groupPerson(g, s.me)) : !isGuest(s, convId);
}
/** You may take this Bot out: it's yours, or the group is. */
export const canTakeOut = (s: S, b: BotRow, convId: string) => !isGuest(s, convId) || b.user_id === s.me;
/** What "@" can point a Bot to besides Bots and people: its browser, its computer and your connected apps. */
export function mentionApps(s: S): Array<{ name: string; symbol: string }> {
  const list: Array<{ name: string; symbol: string }> = [{ name: "Navegador", symbol: "globe" }, { name: "Computador", symbol: "desktopcomputer" }];
  for (const c of Object.values(s.connectors)) {
    if (c.status !== "connected" || !c.display_name) continue;
    const name = c.display_name.replace(/ /g, "");
    if (!list.some((x) => x.name.toLowerCase() === name.toLowerCase())) list.push({ name, symbol: "puzzlepiece.extension" });
  }
  return list;
}
export type MentionOption = { name: string; seed: string; tag: string | null; person?: boolean; photo?: string | null; symbol?: string };
/** Who "@" offers in a chat: its Bots, then the people in it (not you), then the tools, as typed so far. */
export function mentionOptions(s: S, convId: string, bots: BotRow[], typed: string): MentionOption[] {
  const q = typed.toLowerCase();
  const fromBots = bots.filter((b) => b.name.toLowerCase().startsWith(q)).map((b) => ({ name: b.name, seed: b.avatar_seed, tag: b.label }));
  const fromPeople = people(s, convId).filter((p) => p.userId !== s.me && p.name)
    .filter((p) => p.name.toLowerCase().startsWith(q) || p.name.toLowerCase().split(" ").some((w) => w.startsWith(q)))
    .map((p) => ({ name: p.name, seed: p.userId, tag: "Pessoa", person: true, photo: p.photo }));
  const apps = mentionApps(s).filter((a) => a.name.toLowerCase().startsWith(q)).map((a) => ({ name: a.name, seed: a.name, tag: "Ferramenta", symbol: a.symbol }));
  return [...fromBots, ...fromPeople, ...apps];
}
/** What "@Name" marks in a chat: its Bots (id), and in a group with colleagues its people ("person-<id>") and the tools ("app-<name>"). */
export function mentionTargets(s: S, convId: string, bots: BotRow[]): Array<{ id: string; name: string; seed: string | null }> {
  return [...bots.map((b) => ({ id: b.id, name: b.name, seed: b.avatar_seed as string | null })),
    ...people(s, convId).filter((p) => p.name).map((p) => ({ id: `person-${p.userId}`, name: p.name, seed: null })),
    ...mentionApps(s).map((a) => ({ id: `app-${a.name}`, name: a.name, seed: null }))];
}
/** Something here still shows as locked: a group's key may have come since. */
export const hasLockedGroup = (s: S) => Object.values(s.conversations).some((c) => c.kind === "group" && c.title === "🔒 Mensagem protegida");
/** A group's Bot this app has no row for (one its owner added after you joined). */
export const unknownGroupBots = (s: S) => [...new Set(Object.values(s.conversations).filter((c) => c.kind === "group").flatMap((c) => c.bot_ids))].filter((id) => !s.bots[id]);
/** Notices from this Bot on (its profile's Notificações; kept with the account's rules, for every device). */
export const notifies = (s: S, botId: string) => !(s.reviewRules.muted_bots ?? []).includes(botId);

// ── the list in sections and filters (AppModel.listSections / listRows) ─────

export type ListSection = { id: string; title: string; items: SidebarItem[]; folder?: Conversation };
export type ListFilter = "Todos" | "Não lidas" | "Equipes" | "Bots" | "Rotinas";
/** The filters over the list (Rotinas isn't shown now; it stays for a choice saved before). */
export const LIST_FILTERS: ListFilter[] = ["Todos", "Não lidas", "Equipes", "Bots"];
/** The list in sections: pinned on top, Equipes, one per folder (with a server open, only that one), then the loose Bots. */
export function listSections(s: S): { pinned: SidebarItem[]; sections: ListSection[] } {
  const top = sidebarTop(s);
  const all = sidebar(s);
  const order = new Map(all.map((x, i) => [x.id, i]));
  const focus = s.focusFolder && s.conversations[s.focusFolder] && isFolder(s.conversations[s.focusFolder]) ? s.focusFolder : null;
  const shownFolders = folders(s).filter((f) => !focus || f.id === focus);
  // Pinned from anywhere, but with no server open (the DMs) only what's in no server: no "Tudo" mixing every server's (Alex, 13/11).
  const pinned = all.filter((x) => x.pinned && !isFolder(x.conversation) && (focus ? inServer(s, x, focus) : inNoServer(s, x)));
  const isPinned = new Set(pinned.map((x) => x.id));
  const out: ListSection[] = [];
  const teams = top.filter((x) => x.kind === "group" && !isFolder(x.conversation));
  const teamFolder = new Map(teams.map((x) => [x.id, folderOfTeam(s, x.conversation)?.id ?? null]));
  const groups = teams.filter((x) => !isPinned.has(x.id) && !teamFolder.get(x.id));
  if (groups.length && !focus) out.push({ id: "groups", title: "Equipes", items: groups });
  for (const f of shownFolders) {
    // A folder holds its teams (all their Bots in it) and the rest of its Bots, each once.
    const inside = teams.filter((x) => teamFolder.get(x.id) === f.id);
    const items = [...inside, ...f.bot_ids.map((id) => memberItem(s, id)).filter((x): x is SidebarItem => !!x)]
      .sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
    out.push({ id: `folder-${f.id}`, title: f.title ?? "Pasta", items: items.filter((x) => !isPinned.has(x.id)), folder: f });
  }
  const loose = top.filter((x) => x.kind !== "group" && !isPinned.has(x.id));
  if (loose.length && !focus) out.push({ id: "bots", title: folders(s).length ? "Sem servidor" : top.some((x) => isLed(x.conversation)) ? "Sem equipe" : "Bots", items: loose });
  const rank = new Map((s.sectionOrder ?? []).map((id, i) => [id, i]));
  const natural = new Map(out.map((x, i) => [x.id, i]));
  out.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || natural.get(a.id)! - natural.get(b.id)!);
  return { pinned, sections: out };
}
/** Everything once, most recent first: no folders; a team is one row and its Bots are rows of their own, like WhatsApp's
 *  groups and contacts (Alex, 30/10); pinned ones are on top already. With a server open, only its Bots and channels. */
export function flatList(s: S): SidebarItem[] {
  const focus = openServer(s);
  return sidebar(s).filter((x) => {
    if (isFolder(x.conversation) || x.pinned) return false;
    if (focus && x.kind !== "group" && !focus.bot_ids.includes(x.bots[0]?.id)) return false;
    // A server open: only its channels (all their Bots in it) too.
    return !(focus && x.kind === "group" && folderOfTeam(s, x.conversation)?.id !== focus.id);
  });
}
/** Todos with your folders back as sections, like the Bots tab: each folder's name folds its teams and Bots,
 *  then the rest (Alex, 29/10: a folder had become a row; it's a section). Without folders, one list. */
export function withFolders(s: S, flat: SidebarItem[]): ListSection[] {
  const folders = listSections(s).sections.filter((x) => x.folder);
  if (!folders.length) return [{ id: "all", title: "", items: flat }];
  const inside = new Set(folders.flatMap((x) => x.items.map((i) => i.id)));
  const rest = flat.filter((x) => !inside.has(x.id) && !isFolder(x.conversation));
  return [...folders, ...(rest.length ? [{ id: "all", title: "Sem servidor", items: rest }] : [])];
}
export const isUnread = (_s: S, x: SidebarItem) => x.unread || x.waiting != null;
/** What a filter shows under the pinned ones. Only Bots has sections: Líderes, one per folder, then Sem pasta. */
export function listRows(s: S, filter: ListFilter): ListSection[] {
  const flat = flatList(s);
  switch (filter) {
    case "Todos": {
      // A server open: its channels on top (channelItems), then its Bots under "Bots" (the server's name is the header already).
      const server = openServer(s);
      if (server) return [{ id: "server-bots", title: "Bots", items: flat.filter((x) => x.kind !== "group"), folder: server }];
      // No server open: the DMs, only what's in no server, its channels on top (Alex, 13/11: "Tudo" mixed them all).
      const channels = new Set(channelItems(s).map((x) => x.id));
      return [{ id: "all", title: "Mensagens diretas", items: flat.filter((x) => !channels.has(x.id) && inNoServer(s, x)) }];
    }
    case "Não lidas": return [{ id: "unread", title: "", items: flat.filter((x) => isUnread(s, x)) }];
    case "Equipes": return [{ id: "teams", title: "", items: flat.filter((x) => x.kind === "group") }];
    case "Rotinas": return [{ id: "routines", title: "", items: flat.filter((x) => x.kind !== "group" && routinesOf(s, x.bots[0]?.id ?? "").length > 0) }];
    case "Bots": {
      // Only Bots here: a folder's teams stay in Todos and Equipes (Alex, 29/10), and a folder of only teams leaves.
      let sections = listSections(s).sections.filter((x) => x.id !== "groups").flatMap((x) => {
        if (!x.folder) return [x];
        const bots = x.items.filter((i) => i.kind !== "group");
        return !bots.length && x.items.length ? [] : [{ ...x, items: bots }];
      });
      const leaders = new Set(Object.values(s.conversations).filter(isLed).map((c) => c.leader_bot_id));
      const i = sections.findIndex((x) => x.id === "bots");
      if (i >= 0) {
        const lead = sections[i].items.filter((x) => x.kind !== "group" && leaders.has(x.bots[0]?.id));
        if (lead.length) {
          const leadIds = new Set(lead.map((x) => x.id));
          sections[i] = { ...sections[i], items: sections[i].items.filter((x) => !leadIds.has(x.id)) };
          if (!sections[i].items.length) sections = sections.filter((_, k) => k !== i);
          // A folder you named Líderes takes them in instead of a second section.
          const j = sections.findIndex((x) => x.folder && searchKey(x.title) === "lideres");
          if (j >= 0) sections[j] = { ...sections[j], items: [...sections[j].items, ...lead] };
          else sections.unshift({ id: "leaders", title: "Líderes", items: lead });
        }
      }
      if (sections.length === 1 && sections[0].id === "bots") return [{ id: "bots", title: "", items: sections[0].items }];
      return sections.map((x) => (x.id === "bots" ? { ...x, title: "Sem servidor" } : x));
    }
  }
}
/** How many are unread, for "Não lidas 3". */
export const unreadCount = (s: S) => flatList(s).filter((x) => isUnread(s, x)).length + sidebar(s).filter((x) => x.pinned && isUnread(s, x)).length;
/** Whether this Bot leads a team (the star on its avatar in the lists). */
export const leadsTeam = (s: S, botId: string) => Object.values(s.conversations).some((c) => isLed(c) && c.leader_bot_id === botId);
/** The section ids in the order shown now, for Mover para cima/baixo (store.moveSection). */
export const shownSections = (s: S) => listSections(s).sections.map((x) => x.id);

// ── servers, channels and DMs (AppModel servers, SidebarDMs.swift; Alex, 12–14/11) ──
// Every folder is a server: its name is the folder's title, its context the team's about, its icon, colour and photo in
// the team JSON (no migration). Opening one (the rail's tile) is focusFolder: the list shows only its channels and Bots.

/** The server open now, if any. */
export function openServer(s: S): Conversation | null {
  const c = s.focusFolder ? s.conversations[s.focusFolder] : null;
  return c && isFolder(c) ? c : null;
}
/** Whether a list item belongs to a server: a Bot in it, or a channel whose Bots all are. */
export function inServer(s: S, x: SidebarItem, serverId: string): boolean {
  if (x.kind === "group") return folderOfTeam(s, x.conversation)?.id === serverId;
  const bot = x.bots[0]?.id;
  return !!bot && !!s.conversations[serverId]?.bot_ids.includes(bot);
}
/** In no server: what the DMs (the rail's first tile) show. */
export const inNoServer = (s: S, x: SidebarItem) => !folders(s).some((f) => inServer(s, x, f.id));
/** A server as the rail draws it: its tile, what's new and how many wait on you in it (the main Bot isn't counted). */
export function serverEntry(s: S, f: Conversation): ServerEntry {
  const main = primaryBot(s)?.id;
  const items = sidebar(s).filter((x) => !isFolder(x.conversation) && inServer(s, x, f.id) && !(x.kind !== "group" && x.bots[0]?.id === main));
  return { serverId: f.id, name: f.title ?? "Pasta", glyph: serverGlyph(f.team?.icon, f.title), hue: serverHue(f.team?.hue, f.id),
    about: f.team?.about ?? null, photo: serverPhoto(f.team?.photo), unread: items.some((x) => x.unread), waiting: items.filter((x) => x.waiting != null).length };
}
/** The DMs (what's in no server) and every server, in the rail's order. */
export function serverEntries(s: S): ServerEntry[] {
  const loose = sidebar(s).filter((x) => !isFolder(x.conversation) && inNoServer(s, x));
  return [dmsEntry(loose.some((x) => x.unread), loose.filter((x) => x.waiting != null).length), ...folders(s).map((f) => serverEntry(s, f))];
}
/** Channels (Alex, 12/11): every group conversation that isn't a folder, on top in a section of its own. With a server
 *  open, its own channels; with none, the ones in no server (a server's channel stays in its server). */
export function channelItems(s: S): SidebarItem[] {
  if (openServer(s)) return flatList(s).filter((x) => x.kind === "group");
  const inFolders = new Set(listSections(s).sections.filter((x) => x.folder).flatMap((x) => x.items.map((i) => i.id)));
  return flatList(s).filter((x) => x.kind === "group" && !isFolder(x.conversation) && !inFolders.has(x.id));
}
/** Who's working in a channel now, for the colour of its light: a coloured one first (a grey Bot's light is invisible). */
export function workingSeed(s: S, x: SidebarItem): string | null {
  if (!x.working) return null;
  const working = x.bots.filter((b) => activeRun(s, b.id, x.id));
  return (working.find((b) => hueIndex(b.avatar_seed) !== 7) ?? working[0] ?? x.bots[0])?.avatar_seed ?? null;
}
const lastAt = (x: SidebarItem) => x.conversation.last_message_at ?? "";
const newestFirst = (a: SidebarItem, b: SidebarItem) => (lastAt(a) < lastAt(b) ? 1 : lastAt(a) > lastAt(b) ? -1 : 0);
/** The DMs' rows: everything in no server (chats with Bots and people, loose channels) under the filter, newest first. */
export function dmItems(s: S, filter: DMFilter): SidebarItem[] {
  return sidebar(s).filter((x) => {
    if (isFolder(x.conversation) || !inNoServer(s, x)) return false;
    switch (filter) {
      case "Todos": return true;
      case "Não lidas": return isUnread(s, x);
      case "Bots": return x.kind !== "group";
      case "Pessoas": return x.kind === "group" && isGuest(s, x.id);
    }
  }).sort(newestFirst);
}
/** The faces on top of the DMs: the Bots and people you talk to, in or out of a server, the latest ten. */
export const dmTiles = (s: S): SidebarItem[] =>
  sidebar(s).filter((x) => !isFolder(x.conversation) && (x.kind !== "group" || isGuest(s, x.id))).sort(newestFirst).slice(0, 10);
/**
 * The chats in the list's order as it stands, for Conversa anterior / seguinte (SidebarView.chatOrder): folded to the
 * rail, every chat; the DMs, as their rows show; a server, its pinned ones, its channels unless folded, then its sections
 * that aren't folded. Folders open rather than being chats; each once.
 */
export function chatOrder(s: S, o: { rail: boolean; folded: string[]; dmFilter: DMFilter }): string[] {
  let rows: SidebarItem[];
  if (o.rail) rows = sidebar(s);
  else if (!openServer(s) && Object.keys(s.bots).length) rows = dmItems(s, o.dmFilter);
  else {
    const folded = new Set(o.folded);
    const channels = Object.keys(s.bots).length && !folded.has("channels") ? channelItems(s) : [];
    rows = [...(folded.has("pinned") ? [] : listSections(s).pinned), ...channels, ...listRows(s, "Todos").filter((x) => !x.title || !folded.has(x.id)).flatMap((x) => x.items)];
  }
  const seen = new Set<string>();
  return rows.filter((x) => !isFolder(x.conversation) && !seen.has(x.id) && !!seen.add(x.id)).map((x) => x.id);
}

/** Every ready brain on this computer with its plan's readings, one row per account that has some, and the ones with
 *  none yet (limits null) after them (BrainMenu.swift PlansList.rows). Not the cloud's ("vm:"). */
export function planRows(s: S): Array<{ engine: EngineInfo; limits: EngineLimits | null }> {
  const rows = engines(s).filter((e) => e.kind === "cli" && !e.id.startsWith("vm:") && (e.ready !== false || (e.limits ?? []).length > 0)).flatMap((e) => {
    const read = (e.limits ?? []).filter((l) => l.windows.length > 0);
    return read.length ? read.map((l) => ({ engine: e, limits: l as EngineLimits | null })) : [{ engine: e, limits: null }];
  });
  return [...rows.filter((r) => r.limits), ...rows.filter((r) => !r.limits)];
}
/** A plan's row name: the brain's short name, and the account's when it has one ("Claude Code · Trabalho"). */
export function planName(e: EngineInfo, l: EngineLimits | null): string {
  const account = l?.account ? e.accounts?.find((a) => a.id === l.account)?.label : null;
  return shortEngineLabel(e.label) + (account ? ` · ${account}` : "");
}
/** The gauge's window: the fullest of any plan's (null: no engine says its use, no gauge). */
export function fullestPlanWindow(s: S): EngineLimits["windows"][number] | null {
  let best: EngineLimits["windows"][number] | null = null;
  for (const e of engines(s)) for (const l of e.limits ?? []) for (const w of l.windows) if (!best || (w.used ?? 0) > (best.used ?? 0)) best = w;
  return best;
}

// ── a Bot's state and queue ─────────────────────────────────────────────────

/** A new Bot on its first turn (its introduction): the list draws it being born. */
export const isArriving = (s: S, botId: string) => Object.values(s.runs).some((r) => r.bot_id === botId && r.intro && (r.status === "queued" || r.status === "running"));
/** The one Bot of a direct chat (none for a group). */
export function soloBot(s: S, convId: string): string | null {
  const c = s.conversations[convId];
  return c && c.kind !== "group" && c.bot_ids.length === 1 ? c.bot_ids[0] : null;
}
/** The Bot is writing its answer here right now (its message still streaming). */
export const isTyping = (s: S, botId: string, convId: string) => thread(s, convId).slice(-12).some((m) => m.status === "streaming" && m.author_bot_id === botId);
/** What waits in a Bot's queue, in the order it will run (your messages first, as claim_run does). */
export function queue(s: S, botId: string): RunRow[] {
  const mine = (r: RunRow) => (r.trigger_message_id && s.messages[r.trigger_message_id]?.author_kind === "user" ? 0 : 1);
  return Object.values(s.runs).filter((r) => r.bot_id === botId && r.status === "queued" && !r.intro)
    .sort((a, b) => mine(a) - mine(b) || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
}
/** How long a queued task has waited: "agora", "há 3 min", "há 2 h". */
export function waitingFor(since: string, now = Date.now()): string {
  const m = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  return m < 1 ? "agora" : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h`;
}
/** A queued task in words: whose message, or which routine (symbol: the Mac's SF Symbol name). */
export function queueTitle(s: S, run: RunRow): { symbol: string; title: string; detail: string | null } {
  const routine = run.routine_id ? s.routines[run.routine_id] : undefined;
  if (routine) return { symbol: "clock", title: routine.name, detail: "Rotina" };
  const trigger = run.trigger_message_id ? s.messages[run.trigger_message_id] : undefined;
  const text = trigger?.body.replace(/\n/g, " ") || null;
  const c = s.conversations[run.conversation_id];
  const place = c && c.kind !== "direct" ? c.title ?? "Grupo" : null;
  if (trigger?.author_kind === "user") return { symbol: "person.fill", title: text ?? "Sua mensagem", detail: place ? `Sua mensagem em ${place}` : "Sua mensagem" };
  if (trigger?.author_kind === "bot") {
    const who = s.bots[trigger.author_bot_id ?? ""]?.name ?? "outro Bot";
    return { symbol: "bubble.left.and.bubble.right.fill", title: text ?? `Mensagem de ${who}`, detail: `De ${who}` };
  }
  return { symbol: "tray.full", title: "Tarefa", detail: place };
}
/** Since when a Bot (or a team, when all its members are) has been quiet: dozing in the list (null: awake). `lastSeen`: when you last had each chat open. */
export function idleSince(s: S, item: SidebarItem, lastSeen: Record<string, number> = {}): number | null {
  if (item.working || item.unread || item.waiting || item.id === s.selectedConversationId) return null;
  if (isContainer(item.conversation)) {
    const team = teamMembers(s, item.conversation);
    const naps = team.map((b) => memberItem(s, b.id)).map((x) => (x && x.id !== item.id ? idleSince(s, x, lastSeen) : null)).filter((x): x is number => x != null);
    if (team.length && naps.length === team.length) return Math.max(...naps);
  }
  const said = Date.parse(item.conversation.last_message_at ?? item.conversation.created_at);
  return Math.max(said, lastSeen[item.id] ?? 0);
}
/** Bots na nuvem on and this computer's agent off: the cloud answers, quietly. */
export const cloudSilent = (s: S) => s.cloudStandby && s.health?.model === "offline";

// ── cards in the chat (Extras.swift) ────────────────────────────────────────

const obj = (v: unknown): JSONObject | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as JSONObject) : null);
/** A message sent for you, still waiting its 10 s (relay_send): until when Desfazer works (ms). */
export function sentUndo(m: MessageRow): number | null {
  const until = obj(snake(m.payload, "sent_undo"))?.until;
  const t = typeof until === "string" ? Date.parse(until) : NaN;
  return Number.isNaN(t) ? null : t;
}
export type KeyRequest = { name: string; why: string; hint: string; status: "pending" | "saved" | "dismissed"; last4: string | null };
/** A key card (botd keys.ts): the key a Bot asks for and why. */
export function keyRequest(m: MessageRow): KeyRequest | null {
  const k = m.kind === "widget" ? obj(m.payload?.key_request) : null;
  if (!k || typeof k.name !== "string") return null;
  const status = k.status === "saved" || k.status === "dismissed" ? k.status : "pending";
  return { name: k.name, why: String(k.why ?? ""), hint: String(k.hint ?? ""), status, last4: typeof k.last4 === "string" ? k.last4 : null };
}
export type RuleProposal = { remove: boolean; kind: "allow" | "ask" | "policy"; rule: string; replaces: string | null; why: string; status: "pending" | "accepted" | "declined" };
/** A Bot offering a change to your approval rules (botd rule-proposal.ts). */
export function ruleProposal(m: MessageRow): RuleProposal | null {
  const r = m.kind === "widget" ? obj(m.payload?.rule_proposal) : null;
  if (!r || typeof r.rule !== "string" || (r.kind !== "allow" && r.kind !== "ask" && r.kind !== "policy")) return null;
  const status = r.status === "accepted" || r.status === "declined" ? r.status : "pending";
  return { remove: r.action === "remove", kind: r.kind, rule: r.rule, replaces: typeof r.replaces === "string" ? r.replaces : null, why: String(r.why ?? ""), status };
}
export type PlanStepStatus = "pending" | "in_progress" | "completed";
export type Plan = { steps: Array<{ text: string; status: PlanStepStatus }>; startedAt: string; finishedAt: string | null; outcome: string | null };
/** The plan a Bot keeps for a long task (a widget with payload.plan): its steps and when it started and ended. */
export function plan(m: MessageRow): Plan | null {
  const p = m.kind === "widget" ? obj(m.payload?.plan) : null;
  if (!p || !Array.isArray(p.steps)) return null;
  const steps = p.steps.map(obj).filter((o): o is JSONObject => !!o && typeof o.text === "string")
    .map((o) => ({ text: o.text as string, status: (o.status === "in_progress" || o.status === "completed" ? o.status : "pending") as PlanStepStatus }));
  if (!steps.length) return null;
  return { steps, startedAt: typeof p.started_at === "string" ? p.started_at : m.created_at, finishedAt: typeof p.finished_at === "string" ? p.finished_at : null, outcome: typeof p.outcome === "string" ? p.outcome : null };
}
/** Where a run is in its plan: "etapa 2 de 5" and what it's doing there. */
export function planStep(s: S, run: RunRow, convId: string): { at: number; of: number; step: string } | null {
  const card = [...thread(s, convId)].reverse().find((m) => m.kind === "widget" && obj(m.payload?.plan)?.run_id === run.id);
  const p = card ? plan(card) : null;
  if (!p || p.finishedAt) return null;
  const i = p.steps.findIndex((x) => x.status !== "completed");
  if (i < 0) return null;
  const raw = obj(card!.payload?.plan)?.steps as JSONObject[] | undefined;
  const doing = obj(raw?.[i])?.doing;
  return { at: i + 1, of: p.steps.length, step: typeof doing === "string" ? doing : p.steps[i].text };
}
export type ReplyDecision = "approved" | "discarded" | "changed";
export const REPLY_DECISION_LABEL: Record<ReplyDecision, string> = { approved: "Aprovada", changed: "Mudada", discarded: "Descartada" };
export type ReplyItem = { number: number; who: string; site: string | null; postText: string | null; postURL: string | null; picture: string | null; draft: string; decision: ReplyDecision | null; mediaFileId: string | null };
/** A card of replies to approve one by one (payload.replies: items and decisions by number). */
export function replyItems(m: MessageRow): ReplyItem[] | null {
  const r = obj(m.payload?.replies);
  if (!r || !Array.isArray(r.items)) return null;
  const decisions = obj(r.decisions) ?? {};
  const items = r.items.map((v, i) => {
    const o = obj(v);
    if (!o || typeof o.who !== "string" || typeof o.draft !== "string") return null;
    const url = snake(o, "post_url");
    const d = decisions[String(i + 1)];
    return { number: i + 1, who: o.who, site: typeof o.site === "string" ? o.site : null, postText: typeof snake(o, "post_text") === "string" ? snake(o, "post_text") as string : null,
      postURL: typeof url === "string" && /^https?:\/\//.test(url) ? url : null, picture: typeof o.picture === "string" && o.picture.startsWith("data:image/") ? o.picture : null,
      draft: o.draft, decision: d === "approved" || d === "discarded" || d === "changed" ? d : null,
      mediaFileId: typeof snake(o, "media_file_id") === "string" ? snake(o, "media_file_id") as string : null } as ReplyItem;
  }).filter((x): x is ReplyItem => !!x);
  return items.length ? items : null;
}
/** The site's address for its logo: the name the Bot gave, else the post's link. */
export function replySiteDomain(r: ReplyItem): string | null {
  const known: Record<string, string> = { x: "x.com", twitter: "x.com", instagram: "instagram.com", linkedin: "linkedin.com", threads: "threads.net",
    facebook: "facebook.com", reddit: "reddit.com", youtube: "youtube.com", tiktok: "tiktok.com", bluesky: "bsky.app" };
  if (r.site && known[r.site.toLowerCase()]) return known[r.site.toLowerCase()];
  try { return r.postURL ? new URL(r.postURL).hostname.toLowerCase().replace("www.", "") : null; } catch { return null; }
}
export type GmailPlan = { title: string; why: string; query: string; total: number; capped: boolean; sample: Array<{ from: string; subject: string }>; status: string; done: number; error: string | null };
/** A Gmail clean-up plan card (payload.gmail_plan): what it would do, a sample, and how it's going. */
export function gmailPlan(m: MessageRow): GmailPlan | null {
  const p = m.kind === "widget" ? obj(m.payload?.gmail_plan) : null;
  if (!p) return null;
  const sample = (Array.isArray(p.sample) ? p.sample : []).map(obj).filter((o): o is JSONObject => !!o).map((o) => ({ from: String(o.from ?? ""), subject: String(o.subject ?? "") }));
  const n = (k: string) => (typeof p[k] === "number" ? Math.trunc(p[k] as number) : 0);
  return { title: m.body, why: String(p.why ?? ""), query: String(p.query ?? ""), total: n("total"), capped: p.capped === true, sample,
    status: typeof p.status === "string" ? p.status : "proposed", done: n("done"), error: typeof p.error === "string" ? p.error : null };
}
/** The texts a card's buttons send (bots.reply("…") in its HTML). */
export function widgetReplies(html: string): Set<string> {
  const out = new Set<string>();
  for (const m of html.matchAll(/bots\.reply\(\s*(["'`])(.+?)\1\s*\)/g)) out.add(m[2]);
  return out;
}
/** An answer that stays only inside its card: a card's own tap (card_answer) or one of the question's options. What
 *  you typed shows in the chat as yours, like any message (Alex, 30/10: it went only into the card, far up). */
export function answeredInCard(s: S, m: MessageRow): boolean {
  if (!answersQuestion(m)) return false;
  if (snake(m.payload, "card_answer") != null) return true;
  const q = s.questions[String(snake(m.payload, "answers_question_id") ?? "")];
  // A briefing's answers came from its card (the card shows them), not typed.
  if (q && Array.isArray(s.messages[q.message_id]?.payload?.briefing) && m.body.startsWith("1. ")) return true;
  // Several picked on the card come joined by "; " (Alex's print, 31/10: they showed twice).
  const options = q?.options ?? [];
  return !q || options.includes(m.body) || m.body.split("; ").every((a) => options.includes(a));
}
/** What you answered on a card with buttons, newest last (shown under it, not in the chat); older taps without card_answer count too. */
export function cardAnswers(s: S, cardId: string, convId: string): string[] {
  const msgs = thread(s, convId);
  let out = msgs.filter((m) => m.author_kind === "user" && snake(m.payload, "card_answer") === cardId).map((m) => m.body);
  const i = msgs.findIndex((m) => m.id === cardId);
  if (!out.length && i >= 0) {
    const replies = widgetReplies(typeof msgs[i].payload?.html === "string" ? msgs[i].payload.html as string : "");
    out = msgs.slice(i + 1, i + 7).filter((m) => m.author_kind === "user" && replies.has(m.body.trim())).map((m) => m.body);
  }
  return out;
}
/** Your old taps on a card (a message with a button's text right after it), out of the chat like the new ones. */
export function hidingCardTaps(msgs: MessageRow[]): MessageRow[] {
  let replies = new Set<string>(), left = 0;
  return msgs.filter((m) => {
    if (m.kind === "widget") { replies = widgetReplies(typeof m.payload?.html === "string" ? m.payload.html as string : ""); left = 6; return true; }
    left -= 1;
    return !(left >= 0 && m.author_kind === "user" && m.kind === "text" && replies.size && replies.has(m.body.trim()));
  });
}
/** "Parei: fiquei 12 minutos…" → title "Parei por aqui", detail "Fiquei 12 minutos…" (BotKitUI StoppedCard). */
export function stoppedParts(text: string): { title: string; detail: string } {
  const i = text.indexOf(": ");
  if (i < 0 || [...text.slice(0, i)].length > 24) return { title: "Parei antes de terminar", detail: text };
  const rest = text.slice(i + 2);
  return { title: "Parei por aqui", detail: rest.slice(0, 1).toUpperCase() + rest.slice(1) };
}
/** A Bot's status line that stopped before finishing (an error, or stuck), with nothing of yours after: Continuar. */
export function canContinue(s: S, m: MessageRow): boolean {
  if (m.kind !== "status" || m.author_kind !== "bot" || !(m.status === "error" || m.payload?.stuck != null) || !m.author_bot_id) return false;
  if (activeRun(s, m.author_bot_id, m.conversation_id)) return false;
  return !thread(s, m.conversation_id).some((x) => x.created_at > m.created_at && x.author_kind === "user");
}
/** "Fazer PDF" on a long answer. */
export const canMakePDF = (m: MessageRow) => m.author_kind === "bot" && m.kind === "text" && m.body.length > 400;
/** "Agendar mensagem" only in a Bot's own chat. */
export const canSchedule = (s: S, convId: string) => s.conversations[convId]?.kind === "direct";
/** "Editar": only your last text message. */
export function canEdit(s: S, m: MessageRow): boolean {
  if (m.author_kind !== "user" || m.kind !== "text" || !m.body) return false;
  return [...thread(s, m.conversation_id)].reverse().find((x) => x.author_kind === "user" && x.kind === "text")?.id === m.id;
}
/** The messages you pinned in a chat, in the order you pinned them. */
export const pinnedMessages = (s: S, convId: string) =>
  thread(s, convId).filter((m) => m.payload?.pinned_at != null).sort((a, b) => String(a.payload.pinned_at) < String(b.payload.pinned_at) ? -1 : 1);
/** "Buscar na conversa": text, voice and questions containing it (2 letters at least), newest first. */
export function searchIn(s: S, convId: string, query: string): MessageRow[] {
  const q = searchFold(query.trim());
  if (q.length < 2) return [];
  return thread(s, convId).filter((m) => ["text", "voice", "question"].includes(m.kind) && searchFold(m.body).includes(q)).reverse();
}
const searchFold = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** A conversation's files (Documentos, Links, Mídia in its panel), newest first. */
export function media(s: S, convId: string): FileRow[] {
  const ids = new Set(thread(s, convId).map((m) => m.id));
  return Object.values(s.files).filter((f) => f.conversation_id === convId || (f.message_id && ids.has(f.message_id))).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}
/** A photo or a video. */
export const isMedia = (f: FileRow) => (f.mime.startsWith("image/") && !f.mime.includes("svg")) || f.mime.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(f.name);
/** Photos and videos one after another from the same author, each within a minute of the one before: one album, shown at the first. */
export function albums(s: S, msgs: MessageRow[]): { shown: MessageRow[]; albums: Record<string, FileRow[]> } {
  const shown: MessageRow[] = [], out: Record<string, FileRow[]> = {};
  let leader: { m: MessageRow; at: number } | null = null;
  for (const m of msgs) {
    const f = m.kind === "file" && snake(m.payload, "reply_to") == null ? file(s, m) : null;
    if (f && isMedia(f)) {
      const t = Date.parse(m.created_at);
      if (leader && leader.m.author_kind === m.author_kind && leader.m.author_bot_id === m.author_bot_id && (samePerson(leader.m, m) || leader.m.author_kind === "bot") && t - leader.at < 60_000) {
        if (!out[leader.m.id]) { const first = file(s, leader.m); if (first) out[leader.m.id] = [first]; }
        out[leader.m.id]?.push(f);
        leader = { m: leader.m, at: t };
        continue;
      }
      leader = { m, at: t };
    } else leader = null;
    shown.push(m);
  }
  return { shown, albums: out };
}
/** A call's lines in the chat (its transcript) and how long it lasted, in seconds. */
export function callLines(s: S, callId: string, convId: string): { lines: MessageRow[]; seconds: number } {
  const all = thread(s, convId).filter((m) => callIdOf(m) === callId || snake(m.payload, "from_call") === callId);
  const lines = all.filter((m) => snake(m.payload, "call_end") == null && m.body);
  const times = all.map((m) => Date.parse(m.created_at));
  return { lines, seconds: times.length ? Math.max(0, Math.floor((Math.max(...times) - Math.min(...times)) / 1000)) : 0 };
}
/** A voice memo's or a video's words, when botd wrote them (payload.transcripts by file id). */
export const transcript = (f: FileRow, m: MessageRow) => { const t = obj(m.payload?.transcripts)?.[f.id]; return typeof t === "string" ? t : null; };
/** "O que está fazendo" (WorkSheet): each finished turn here with its steps, newest first (up to 12). */
export function doneTurns(s: S, convId: string): Array<{ message: MessageRow; run: RunRow | null; steps: string[] }> {
  return mainThread(s, convId).filter((m) => m.kind === "status" && m.payload?.steps != null && m.payload?.done != null).slice(-12).reverse()
    .map((m) => ({ message: m, run: s.runs[String(snake(m.payload, "run_id") ?? "")] ?? null, steps: Array.isArray(m.payload.steps) ? (m.payload.steps as unknown[]).filter((x): x is string => typeof x === "string") : [] }));
}
/** What a working Bot's mascot holds, from its last step (null: nothing in hand). */
export function activityProp(s: S, run: RunRow, convId: string): "search" | "read" | "write" | "code" | "computer" | "terminal" | "app" | "message" | "picture" | null {
  const steps = run.status === "running" ? liveSteps(s, run, convId) : null;
  const last = steps?.[steps.length - 1];
  const A = ACTIVITY;
  switch (last ? activityPhrase(last) : null) {
    case A.searchingWeb: case A.browsingWeb: return "search";
    case A.readingWeb: case A.readingFile: return "read";
    case A.draftingFile: return "write";
    case A.coding: return "code";
    case A.onItsComputer: return "computer";
    case A.runningCommands: case A.onYourComputer: case A.organizingFiles: case A.waitingOnCommand: return "terminal";
    case A.connectingApp: return "app";
    case A.messaging: case A.messagingAssistant: return "message";
    case A.generatingPhoto: case A.generatingVideo: return "picture";
    default: return null;
  }
}
/** Allowed with one tap (a notification, the waiting list): not a terminal command, nothing that deletes, pays or transfers. */
export const approvalOneTap = (a: ApprovalRow, title: string) =>
  oneTap(a.kind, typeof a.payload?.command === "string" ? a.payload.command : null, typeof a.payload?.tool === "string" ? a.payload.tool : null, `${title} ${a.summary}`);

// ── engines ─────────────────────────────────────────────────────────────────

/** Engines with a newer version, minus the ones set aside ("Agora não": that version only) and the ones just updated. */
export function engineUpdates(s: S): EngineInfo[] {
  const waiting = engines(s).filter((e) => e.update && !s.hiddenEngineUpdates.includes(`${e.id}@${e.update.latest}`) && !s.updatedEngines.includes(`${e.id}@${e.update.latest}`));
  return [...waiting, ...s.engineDone.filter((d) => !waiting.some((w) => w.id === d.id))];
}

// ── routines and pages ──────────────────────────────────────────────────────

/** A routine's "Quando" in words for every kind of trigger, the Mac's way (watchWhen, webhookWhen…); null for a schedule (RoutineText describes the cron). */
export { watchWhen, watchNote, webhookWhen } from "./models.ts";
/** The page for its card and its screen (PagesModel.pageInfo). `version`: an older one picked in Versões. */
export function pageInfo(s: S, id: string, title: string, version?: number | null): PageInfo {
  const page: PageRow | undefined = s.pages?.[id];
  const bot = page?.bot_id ? s.bots[page.bot_id] : undefined;
  const botName = bot?.name ?? "Bot", seed = bot?.avatar_seed ?? "x";
  if (s.pagesGone?.[id]) return { id, title: page?.title ?? title, bot: botName, botSeed: seed, version: page?.version ?? 1, updatedAt: page?.updated_at ?? new Date().toISOString(), routine: null, html: "", state: { kind: "deleted", note: null }, byYou: false };
  if (!page || page.html == null) return { id, title, bot: botName, botSeed: seed, version: 1, updatedAt: new Date().toISOString(), routine: null, html: "", state: { kind: "writing" }, byYou: false };
  const routine: RoutineRow | undefined = page.routine_id ? s.routines[page.routine_id] : undefined;
  // Its routine running, or its Bot working in the page's chat: "editando junto" (editing doesn't wait).
  const updating = (!!page.routine_id && Object.values(s.routineRuns).some((r) => r.routine_id === page.routine_id && r.status === "running"))
    || (!!page.bot_id && !!activeRun(s, page.bot_id, page.conversation_id));
  const old = version != null && version !== page.version ? s.pageVersions?.[id]?.find((v) => v.version === version) : undefined;
  if (old) return { id, title: old.title, bot: botName, botSeed: seed, version: old.version, updatedAt: old.created_at, routine: routine?.cron ?? null, html: old.html, state: { kind: "ready" }, byYou: old.author_kind === "user" };
  return { id, title: page.title, bot: botName, botSeed: seed, version: page.version, updatedAt: page.updated_at, routine: routine?.enabled ? routine.cron : null,
    html: markChanged(page.html, changedForYou(page)), state: updating ? { kind: "updating" } : { kind: "ready" }, byYou: page.updated_by_kind === "user" };
}
/** The Versões menu: newest first, "Você" for your edits, what happened in each. */
export function pageVersionList(s: S, id: string): PageVersionItem[] {
  return (s.pageVersions?.[id] ?? []).map((v) => {
    const author = v.author_kind === "user" ? "Você" : s.bots[v.author_bot_id ?? ""]?.name ?? s.bots[s.pages?.[id]?.bot_id ?? ""]?.name ?? "Bot";
    const note = v.note && v.author_kind !== "user" ? v.note : v.version === 1 ? "criou" : v.author_kind === "user" ? "editou o texto" : "atualizou";
    return { number: v.version, author, date: v.created_at, note };
  });
}
/**
 * Where GitHub, Slack or another service posts for an event routine (github-hook, slack-hook, routine-hook). A
 * webhook routine's address carries its key (many services can't sign): null until it has one. `base`: db.config.url.
 */
export function hookURL(base: string, r: RoutineRow): string | null {
  // On the site's address (a Cloudflare function there hands it to Supabase), not the bare Supabase one (Pessoa3, 26/10).
  const root = base ? "https://updates.example.invalid/hook/" : "";
  if (r.trigger === "webhook") return r.hook_secret ? `${root}routine-hook?r=${r.id}&k=${r.hook_secret}` : null;
  return `${root}${r.trigger === "slack" ? "slack" : "github"}-hook?r=${r.id}`;
}

/** The plan use of a Bot's brain (its first choice, its account), as its engine reports it (AppModel.planLimits). */
export function planLimits(s: S, bot: BotRow): { brain: string; limits: EngineLimits } | null {
  const first = (bot.model ?? "").split("|")[0] ?? "";
  const [choice, account] = first.split("~", 2);
  const picked = (choice ?? "").split("#")[0];
  const engineId = !picked || picked === "auto" ? s.health?.model ?? "" : picked;
  const e = (s.health?.engines ?? []).find((x) => x.id === engineId);
  const l = e?.limits?.find((x) => (x.account ?? undefined) === (account || undefined));
  return e && l && l.windows.length ? { brain: e.label, limits: l } : null;
}
