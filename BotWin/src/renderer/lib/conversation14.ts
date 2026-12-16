// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The conversation's pure rules from the Mac of 13–14/11 (ConversationView.swift, BrainMenu.swift, ChatLines.swift,
// MessageLines.swift, ChannelRows.swift, BotPage.swift, Extras.swift, AppModel.shortcuts). No React and no store,
// so they're tested in test/port-14-conversation.test.ts.

// ── the brain picker (BrainMenu.swift BrainChipMenu) ─────────────────────────

export type PickModel = { id: string; label: string; efforts?: string[] };

/** A model's icon and line, from its name: the strongest, the everyday one, the fast one (BrainChipMenu.look). */
export function modelLook(m: PickModel): { icon: string; line: string | null } {
  const n = `${m.id} ${m.label}`.toLowerCase();
  if (m.id === "rotate") return { icon: "arrow.up.arrow.down", line: "Leve na conversa, forte quando precisa" };
  if (["opus", "ultra", "-pro", " pro", "max"].some((k) => n.includes(k))) return { icon: "brain.head.profile", line: "O mais capaz, para o difícil" };
  if (n.includes("sonnet")) return { icon: "circle.lefthalf.filled", line: "Equilibrado para o dia a dia" };
  if (["haiku", "mini", "flash", "lite", "nano", "fast"].some((k) => n.includes(k))) return { icon: "hare", line: "Rápido e econômico" };
  return { icon: "cpu", line: null };
}

/** 0 fast, 1 everyday, 2 the strongest; null off the scale (Inteligente, or a name that says nothing). */
export function modelTier(m: PickModel): 0 | 1 | 2 | null {
  if (m.id === "rotate") return null;
  switch (modelLook(m).icon) {
    case "hare": return 0;
    case "circle.lefthalf.filled": return 1;
    case "brain.head.profile": return 2;
    default: return null;
  }
}

/**
 * The models with a place on the scale from fast to capable, in that order (ties keep the engine's order), and the
 * ones that go as chips beside Padrão. With fewer than two on the scale, every model is a chip and there's no scale.
 */
export function strengthSplit<T extends PickModel>(models: T[]): { stops: T[]; offScale: T[] } {
  const stops = models.map((m, i) => ({ m, i, t: modelTier(m) })).filter((x) => x.t != null)
    .sort((a, b) => (a.t! - b.t!) || (a.i - b.i)).map((x) => x.m);
  const offScale = models.filter((m) => modelTier(m) == null || stops.length < 2);
  return { stops: stops.length >= 2 ? stops : [], offScale };
}

/** "OpenCode · DeepSeek grátis (computador dos Bots)" → "OpenCode · DeepSeek grátis": the logo already says where it runs. */
export function shortEngine(label: string): string {
  if (!label.endsWith(")")) return label;
  const open = label.lastIndexOf(" (");
  return open < 0 ? label : label.slice(0, open);
}

/** The second line under the engine's name: what Automático does, or "Motor deste Bot". */
export const engineLine = (automatic: boolean, hovering: boolean) =>
  automatic && !hovering ? "O Bots escolhe o motor e o modelo para cada pedido" : "Motor deste Bot";

/** What the picked model is for; with none picked, what Padrão means. Null when a bare name would repeat its chip. */
export function pickLine(current: PickModel | null, pickedModel: string | null, engineLabel: string): string | null {
  return (current ? modelLook(current).line : null) ?? (pickedModel == null ? `O que o ${shortEngine(engineLabel)} usa normalmente` : null);
}

/** An engine tile's size: the logos share one row (a ninth engine dropped alone onto a second row), 32 at most. */
export function engineDot(count: number, width = 300): number {
  const room = width - 4 * 2 - 8 * 2 - (count - 1) * 4;
  return Math.min(32, room / Math.max(count, 1));
}

/** A plan window's colour: amber from 80%, red from 95% (where routines wait, botd PAUSE_AT). */
export const planTone = (used: number | null | undefined): "danger" | "warning" | "accent" =>
  (used ?? 0) >= 95 ? "danger" : (used ?? 0) >= 80 ? "warning" : "accent";

// ── the header (ConversationView.swift channelTitle, FloatingBotHeader) ─────

/** "Edição de Vídeo" → "edição-de-vídeo": letters and numbers stay (accents too), the rest one "-" (ChannelName.display). */
export function channelDisplay(title: string): string {
  return title.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean).join("-");
}

/** "Davi", "Davi e Júlia", "Davi, Júlia e Nara", "Davi, Júlia e mais 2" (BotThinking.names). */
export function namesLine(all: string[]): string {
  if (all.length > 3) return `${all.slice(0, 2).join(", ")} e mais ${all.length - 2}`;
  if (all.length < 2) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")} e ${all[all.length - 1]}`;
}

/** What a channel is about: its own words, else who's in it (AppModel.channelTopic). */
export function channelTopic(about: string | null | undefined, names: string[]): string | null {
  const a = about?.trim();
  if (a) return a;
  switch (names.length) {
    case 0: return null;
    case 1: return `Com ${names[0]}`;
    case 2: return `Com ${names[0]} e ${names[1]}`;
    case 3: return `Com ${names[0]}, ${names[1]} e ${names[2]}`;
    default: return `Com ${names[0]}, ${names[1]} e mais ${names.length - 2}`;
  }
}

/** A channel's second line: waiting on you, who's working, the queue, else what it's about (or how many Bots). */
export function channelLine(p: { waiting: boolean; working: string[]; queued: boolean; topic: string | null; bots: number }): { text: string; tone: "warning" | "success" | "muted" } {
  if (p.waiting) return { text: "Esperando você", tone: "warning" };
  if (p.working.length) return { text: `${namesLine(p.working)} trabalhando`, tone: "success" };
  if (p.queued) return { text: "Na fila", tone: "muted" };
  return { text: p.topic ?? (p.bots === 1 ? "1 Bot" : `${p.bots} Bots`), tone: "muted" };
}

// ── lines or bubbles (ChatLines.swift, MessageLines.swift, SettingsView.swift "Canais") ──

export type ConversationLook = "lines" | "bubbles";
/** A chat with one Bot (or a person) reads like WhatsApp, in bubbles; the look you pick is the channels'. */
export const lookFor = (kind: string, picked: ConversationLook): ConversationLook => (kind === "group" ? picked : "bubbles");

/** Whose line it is: "bot:<id>" or "user:<id>"; null for notes that belong to nobody (routines, calls, the board's). */
export function lineAuthor(m: { author_kind: string; author_bot_id?: string | null; author_user_id?: string | null; payload?: Record<string, unknown> | null }): string | null {
  const p = m.payload ?? {};
  if (m.author_kind === "system" || p.routine_id != null || p.routine_fatigue != null || p.routineFatigue != null || p.call_end != null || p.callEnd != null) return null;
  if (m.author_kind === "bot") return m.author_bot_id ? `bot:${m.author_bot_id}` : null;
  if (m.author_kind === "user") return `user:${m.author_user_id ?? ""}`;
  return null;
}
/** Kinds drawn as a line of text; every other kind is a block (ChatRhythm.textKinds). */
const TEXT_KINDS = new Set(["text", "voice"]);
/** A message after the same author's within this long continues their turn. */
const TURN_WINDOW = 5 * 60_000;
type Beatable = Parameters<typeof lineAuthor>[0] & { kind: string; created_at: string };
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();
/** The same author a moment ago, the same day: no face or name again (ChatRhythm.continues). */
export function lineContinues(prev: Beatable | null | undefined, m: Beatable): boolean {
  const a = lineAuthor(m);
  if (!prev || !a || a !== lineAuthor(prev)) return false;
  return sameDay(prev.created_at, m.created_at) && Date.parse(m.created_at) - Date.parse(prev.created_at) < TURN_WINDOW;
}
/** The room above a line (ChatRhythm's step less the 2 + 2 a line carries above and below itself). */
export function lineGap(prev: Beatable | null | undefined, m: Beatable): number {
  if (!prev) return 0;
  if (!sameDay(prev.created_at, m.created_at)) return 4;
  if (lineAuthor(m) == null) return 10;
  if (!lineContinues(prev, m)) return 18;
  return !TEXT_KINDS.has(prev.kind) || !TEXT_KINDS.has(m.kind) ? 10 : 0;
}

// ── the working row over the composer (WorkingRow) ──────────────────────────

/** The end of the list leaves the row's height and a block's step (14) under the last message, so the row never covers it. */
export const bottomRoom = (rowHeight: number) => (rowHeight > 0 ? rowHeight + 14 : 12);

// ── a passage selected in a Bot's message (Extras.swift, SelectionBar.swift) ──

/** Letters and digits only, lowercased: the Markdown drawn loses its * and #. */
const letters = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
/** The Bot's message a selected passage is from (the latest that holds it). */
export function messageHolding<T extends { author_kind: string; body: string }>(passage: string, msgs: T[], canReply: (m: T) => boolean = () => true): T | null {
  const p = letters(passage);
  if (!p) return null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.author_kind === "bot" && canReply(m) && letters(m.body).includes(p)) return m;
  }
  return null;
}
/** What Explicar sends, quoting the passage. */
export const EXPLAIN_PASSAGE = "Me explica este trecho.";
/** Where the bar sits: under the passage's last line, centred on it, inside the chat; above it near the bottom. */
export function passageBarAt(p: { centerX: number; top: number; bottom: number }, bar: { width: number; height: number }, area: { width: number; height: number }): { x: number; y: number; shown: boolean } {
  const gap = 8, edge = 12;
  const below = p.bottom + gap;
  const y = below + bar.height <= area.height - edge ? below : p.top - gap - bar.height;
  const x = Math.min(Math.max(p.centerX - bar.width / 2, edge), Math.max(edge, area.width - bar.width - edge));
  return { x, y: Math.max(edge, y), shown: p.bottom > 0 && p.top < area.height };
}

// ── Esc in the chat (ConversationView onClose, Chat.swift composer onEscape) ─

/**
 * What Esc does in a chat, once a menu, a sheet or a field took theirs: the panel closes first; with something
 * written, nothing; a reply being written goes; a Bot working stops; else the chat closes to the start.
 */
export function escapeAction(p: { panel: boolean; written: boolean; reply: boolean; busy: boolean }): "panel" | "reply" | "stop" | "close" | null {
  if (p.panel) return "panel";
  if (p.written) return null;
  if (p.reply) return "reply";
  if (p.busy) return "stop";
  return "close";
}

/** "Oi, Alex" on the start screen; "Oi" without a name. */
export function greeting(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return first ? `Oi, ${first}` : "Oi";
}

// ── the Bot page's tabs (BotKitUI BotPageTabs) ─────────────────────────────

/** Narrow: the last tab moves into "Mais" ("Atividade" showed as "Ati" at the panel's narrowest; Alex, 14/11). */
export function foldTabs<T>(tabs: T[], width: number, fits = 300): { shown: T[]; more: T[] } {
  if (width <= 0 || width >= fits || tabs.length < 3) return { shown: tabs, more: [] };
  return { shown: tabs.slice(0, -1), more: tabs.slice(-1) };
}
