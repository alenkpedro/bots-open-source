// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Esperando você" as the iPhone's Atividade at the PC's size (WaitingCenter.swift / RequestQueue.swift, 14/11): the
// pure parts. The request on top answered right there (its options, a line to write, Permitir), the others a line each
// under "Na fila", then what the Bots did this week, by day. Tested in test/port-14-small.test.ts.
import type { RunRow } from "./models.ts";

/** More options than this and they don't fit the card: they're chosen in the chat (WaitingCard.inlineOptions). */
export const INLINE_OPTIONS = 6;

/** "agora", "há 6 min", "há 2 h", then the date ("12 de nov.") (AppModel.ago in RequestQueue.swift). */
export function requestAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86_400) return `há ${Math.floor(s / 3600)} h`;
  return new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
}

/** The kind as a tag: what the request is, its symbol and colour (a password and money are their own; AppModel.requestTag). */
export function requestTag(kind: string, payload: Record<string, unknown> | null | undefined): { text: string; symbol: string; tone: "warning" | "accent" | "teal" } {
  if (kind === "question") return { text: "Pergunta", symbol: "bubble.left.fill", tone: "accent" };
  if (kind === "takeover") return { text: "Computador", symbol: "desktopcomputer", tone: "teal" };
  switch (String(payload?.floor ?? "")) {
    case "credentials": return { text: "Senha", symbol: "lock.fill", tone: "warning" };
    case "money": return { text: "Dinheiro", symbol: "creditcard.fill", tone: "warning" };
    case "account_deletion": return { text: "Apagar conta", symbol: "trash.fill", tone: "warning" };
    case "security_settings": return { text: "Segurança", symbol: "lock.shield.fill", tone: "warning" };
    default: return { text: "Permissão", symbol: "checkmark.shield.fill", tone: "warning" };
  }
}

/** Why the Bot asks (its brief), else what the card can't hold (WaitingCard.context). */
export function requestContext(o: { brief?: unknown; kind: string; options?: number; multiple?: boolean }): string | null {
  const why = typeof o.brief === "string" ? o.brief.trim() : "";
  if (why) return why;
  if (o.kind === "question" && o.options != null) {
    if (o.options > INLINE_OPTIONS) return `São ${o.options} opções: escolha na conversa.`;
    if (o.multiple) return "Marque quantas quiser.";
  }
  if (o.kind === "takeover") return "Precisa das suas mãos no computador para seguir.";
  return null;
}

/** An option tapped: several when the question takes several, else one (tapped again, none). */
export function pickOption(picked: string[], option: string, multiple: boolean): string[] {
  const on = picked.includes(option);
  if (multiple) return on ? picked.filter((p) => p !== option) : [...picked, option];
  return on ? [] : [option];
}

/** What's picked and what's written, joined by "; " as the chat's card sends several (WaitingCard.answer). */
export function answerText(picked: string[], reply: string): string {
  const text = reply.trim();
  return [...picked, ...(text ? [text] : [])].join("; ");
}

/** "Projeto Novo!" → "projeto-novo": a channel's name as the list writes it (ChannelName.display). */
export function channelDisplay(title: string): string {
  return title.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean).join("-");
}

// ── Trabalho recente ────────────────────────────────────────────────────────

export type WorkItem = { run: RunRow; count: number };
export type WorkDay = { day: number; title: string; items: WorkItem[] };

/** When a run happened: when it ended, else started, else was made (WorkDay.when). */
export const workWhen = (r: RunRow) => r.finished_at ?? r.started_at ?? r.created_at;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Hoje", "Ontem", else "Quarta-feira, 12 de novembro" (WorkDay.title). */
export function workDayTitle(day: number, now = new Date()): string {
  const diff = Math.round((startOfDay(now) - day) / 86_400_000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Ontem";
  const s = new Date(day).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  return s.slice(0, 1).toUpperCase() + s.slice(1);
}

/**
 * The Bots' work of the last week by day, newest first (a new Bot's hello isn't work, nor a Bot you don't have); the same
 * Bot, chat and state in a row is one line ("2 tarefas na fila"). Up to `limit` runs: it's a popover (WorkDay.recent).
 */
export function workDays(runs: RunRow[], known: (botId: string) => boolean, now = new Date(), limit = 12): WorkDay[] {
  const since = now.getTime() - 7 * 86_400_000;
  const recent = runs.filter((r) => !r.intro && known(r.bot_id) && Date.parse(workWhen(r)) > since)
    .sort((a, b) => Date.parse(workWhen(b)) - Date.parse(workWhen(a))).slice(0, limit);
  const days: WorkDay[] = [];
  for (const r of recent) {
    const day = startOfDay(new Date(workWhen(r)));
    let d = days[days.length - 1];
    if (!d || d.day !== day) { d = { day, title: workDayTitle(day, now), items: [] }; days.push(d); }
    const last = d.items[d.items.length - 1];
    if (last && last.run.bot_id === r.bot_id && last.run.conversation_id === r.conversation_id && last.run.status === r.status) last.count += 1;
    else d.items.push({ run: r, count: 1 });
  }
  return days;
}

/**
 * A piece of work in a line: what it's doing now, what it said when done, or how it ended, and the colour
 * (WorkRow). "Tarefas", not "pedidos": under "Nada esperando você", "2 pedidos" read as two waiting on you.
 */
export function workLine(o: { status: string; count: number; said: string | null; activity: string | null }): { text: string; tone: "success" | "warning" | "muted" | "danger" } {
  switch (o.status) {
    case "running": { const a = o.activity || "Trabalhando"; return { text: a.slice(0, 1).toUpperCase() + a.slice(1), tone: "success" }; }
    case "waiting_user": return { text: "Esperando você", tone: "warning" };
    case "queued": return { text: o.count > 1 ? `${o.count} tarefas na fila` : "Na fila", tone: "muted" };
    case "done": return { text: o.said || "Terminou", tone: "muted" };
    case "error": return { text: "Não conseguiu terminar", tone: "danger" };
    default: return { text: "Parou antes de terminar", tone: "muted" };
  }
}
