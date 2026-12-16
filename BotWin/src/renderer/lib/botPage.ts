// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's page (BotKitUI BotPage.swift, BotMac BotPage.swift and BotOverviewData.swift, Alex 12/11): the pure
// parts. The tabs and how they fold into "Mais", the state of each piece of work as a chip, the one bar that saves
// the name, role and instructions, what Visão geral shows, and Memória's groups. Words are the Mac's, "PC" for
// "Mac". Tested in test/port-14-botpage.test.ts.
import type { AppState } from "./store.ts";
import { LOCAL_EXECUTION_MODES, agentOffline, botUses } from "./store.ts";
import type { BotRow, MemoryRow, RunRow, RunStatus } from "./models.ts";
import { isFolder, parseBrain, splitEffort, effortLabel } from "./models.ts";
import { engineOf, engines, queueTitle, routinesOf, waitingForYou } from "./derive.ts";
import { nextRun } from "./routineText.ts";
import { oneLine, relative } from "./text.ts";
import { HOST } from "./native.ts";

type S = AppState;

// ── tabs ────────────────────────────────────────────────────────────────────

/** The page's tabs; the ids are what the store's `profileTab` keeps ("info", "files" and "computer" as before). */
export type BotPageTab = "info" | "instructions" | "memory" | "activity" | "files" | "computer" | "access";
export type PageTabItem = { id: BotPageTab; title: string; icon?: string };

/** Visão geral, Instruções, Memória and Atividade, always there. */
export const PAGE_TABS: PageTabItem[] = [
  { id: "info", title: "Visão geral" }, { id: "instructions", title: "Instruções" }, { id: "memory", title: "Memória" }, { id: "activity", title: "Atividade" },
];
/** In "Mais": Biblioteca, Computador and Acesso. */
export const PAGE_MORE: PageTabItem[] = [
  { id: "files", title: "Biblioteca", icon: "books.vertical" }, { id: "computer", title: "Computador", icon: "display" }, { id: "access", title: "Acesso", icon: "lock.shield" },
];
const ALL_TABS = new Set<string>([...PAGE_TABS, ...PAGE_MORE].map((t) => t.id));
/** The store's tab as a page tab: anything else (an old "Detalhes") opens Visão geral. */
export const pageTab = (raw: string | null | undefined): BotPageTab => (raw && ALL_TABS.has(raw) ? (raw as BotPageTab) : "info");

export type TabLayout = { shown: PageTabItem[]; more: PageTabItem[]; shared: boolean };
/**
 * Narrower and narrower (BotPageTabs): the tabs at ease; sharing the width, tighter; the last tab moved into "Mais"
 * (at the panel's narrowest "Atividade" showed as "Ati", Alex 14/11). Past the last one, the first slides sideways.
 */
export function tabLayouts(tabs: PageTabItem[] = PAGE_TABS, more: PageTabItem[] = PAGE_MORE): TabLayout[] {
  const last = tabs[tabs.length - 1];
  const folded = last ? [{ ...last, icon: last.icon ?? "list.bullet.rectangle" }] : [];
  return [
    { shown: tabs, more, shared: false },
    { shown: tabs, more, shared: true },
    { shown: tabs.slice(0, -1), more: [...folded, ...more], shared: true },
  ];
}
/** The first layout whose measured width fits (ViewThatFits); `widths.length` means none does: scroll the first. */
export function pickLayout(widths: number[], available: number): number {
  if (available <= 0) return 0;
  const i = widths.findIndex((w) => w <= available + 0.5);
  return i < 0 ? widths.length : i;
}
/** "Mais", or the name of the page of "Mais" that's open, so you always see where you are. */
export const moreTitle = (more: PageTabItem[], selection: string) => more.find((t) => t.id === selection)?.title ?? "Mais";

// ── how a piece of work stands ──────────────────────────────────────────────

/** WorkState: a task's, or a routine's (on, with when it runs next, or off). */
export type WorkState =
  | { kind: "working" | "waiting" | "queued" | "done" | "failed" | "stopped" | "paused" | "off" }
  | { kind: "scheduled"; next: string | null };
export type ChipTone = "waiting" | "working" | "done" | "failed" | "quiet";
export type Chip = { text: string; symbol: string; tone: ChipTone };

export function workState(status: RunStatus | string): WorkState {
  switch (status) {
    case "running": return { kind: "working" };
    case "waiting_user": return { kind: "waiting" };
    case "queued": return { kind: "queued" };
    case "done": return { kind: "done" };
    case "error": return { kind: "failed" };
    default: return { kind: "stopped" };
  }
}
/** The chip's word and icon: an icon and a word, never a coloured dot alone (StateChip). */
export function workChip(w: WorkState): Chip {
  switch (w.kind) {
    case "working": return { text: "Trabalhando", symbol: "circle.dashed", tone: "working" };
    case "waiting": return { text: "Esperando você", symbol: "hand.raised.fill", tone: "waiting" };
    case "queued": return { text: "Na fila", symbol: "clock", tone: "quiet" };
    case "done": return { text: "Feito", symbol: "checkmark", tone: "done" };
    case "failed": return { text: "Falhou", symbol: "exclamationmark.triangle.fill", tone: "failed" };
    case "stopped": return { text: "Parado", symbol: "stop.fill", tone: "quiet" };
    case "paused": return { text: "Pausado", symbol: "pause.fill", tone: "waiting" };
    case "scheduled": return { text: w.next ?? "Ligada", symbol: "clock", tone: "quiet" };
    case "off": return { text: "Pausada", symbol: "pause.fill", tone: "quiet" };
  }
}
/** The chip's icon colour: warning, success or danger; muted when quiet. */
export const chipInk = (t: ChipTone) => (t === "waiting" ? "var(--warning)" : t === "working" || t === "done" ? "var(--success)" : t === "failed" ? "var(--danger)" : "var(--text-muted)");

// ── the save bar ────────────────────────────────────────────────────────────

/** Instruções up to this many characters (JobEditor.limit). */
export const JOB_LIMIT = 20_000;
const n = (x: number) => x.toLocaleString("pt-BR");

/** What you typed on the page and haven't saved: undefined is untouched (BotDraft). */
export type BotDraft = { name?: string; role?: string; description?: string };
export type DraftChange = { title: string; detail: string };

/** "1 alteração", "3 alterações". */
export const changesLabel = (count: number) => (count === 1 ? "1 alteração" : `${count} alterações`);
/** What a screen reader hears on the bar. */
export const changesUnsaved = (count: number) => (count === 1 ? "1 alteração sem salvar" : `${count} alterações sem salvar`);

/** "de “Bento” para “Bento Silva”", or for long text how many words it has now (SaveBar.describe). */
export function describeChange(old: string, now: string): string {
  const short = (s: string) => (s ? `“${s}”` : "vazio");
  if ([...old].length <= 40 && [...now].length <= 40 && !old.includes("\n") && !now.includes("\n")) return `de ${short(old)} para ${short(now)}`;
  const words = now.split(/\s+/).filter(Boolean).length;
  return now ? `Editadas, agora com ${words} ${words === 1 ? "palavra" : "palavras"}` : "Apagadas";
}

/** What changed, for the bar's count and its "Ver": Nome, Cargo, Instruções. An emptied name isn't a change (it comes back). */
export function draftChanges(bot: Pick<BotRow, "name" | "label" | "description">, d: BotDraft): DraftChange[] {
  const out: DraftChange[] = [];
  const name = d.name != null ? oneLine(d.name) : null;
  if (name && name !== bot.name) out.push({ title: "Nome", detail: describeChange(bot.name, name) });
  const role = d.role != null ? oneLine(d.role) : null;
  if (role != null && role !== (bot.label ?? "")) out.push({ title: "Cargo", detail: describeChange(bot.label ?? "", role) });
  if (d.description != null && d.description !== bot.description) out.push({ title: "Instruções", detail: describeChange(bot.description, d.description) });
  return out;
}
/** Why Salvar is off: the instructions past their limit (nothing is ever cut). */
export function draftProblem(d: BotDraft, limit = JOB_LIMIT): string | null {
  return d.description != null && d.description.length > limit ? `As instruções passaram de ${n(limit)} caracteres` : null;
}
/** What Salvar writes: the name up to 60, the role up to 40, the instructions as typed; null leaves it as it is. */
export function savePlan(bot: Pick<BotRow, "name" | "label" | "description">, d: BotDraft): { name: string | null; label: string | null; description: string | null } {
  const name = d.name != null ? oneLine(d.name) : "";
  const role = d.role != null ? [...oneLine(d.role)].slice(0, 40).join("") : null;
  return {
    name: name && name !== bot.name ? [...name].slice(0, 60).join("") : null,
    label: role != null && role !== (bot.label ?? "") ? role : null,
    description: d.description != null && d.description !== bot.description ? d.description : null,
  };
}
/** "1.234 de 20.000" under the instructions. */
export const jobCount = (length: number, limit = JOB_LIMIT) => `${n(length)} de ${n(limit)}`;

// ── Visão geral ─────────────────────────────────────────────────────────────

export type OverviewWaiting = { id: string; symbol: string; title: string; detail: string | null };
/** A row of Como trabalha or Com quem; `opens`: it takes you somewhere (a tab, a chat, Apps). */
export type OverviewFact = { id: string; symbol: string; title: string; value: string | null; detail?: string | null; opens: boolean };
export type OverviewWork = { id: string; symbol: string; title: string; detail: string | null; state: WorkState };
export type BotOverview = { name: string; waiting: OverviewWaiting[]; does: string; howItWorks: OverviewFact[]; withWhom: OverviewFact[]; recent: OverviewWork[] };

/** "agora", "há 5 minutos", "ontem". */
export function ago(at: string, now = Date.now()): string {
  return now - Date.parse(at) < 60_000 ? "agora" : relative(at, now);
}

/** Its open questions, approvals and screens waiting for you, newest first. */
export function overviewWaiting(s: S, botId: string, now = Date.now()): OverviewWaiting[] {
  return waitingForYou(s).filter((w) => w.message.author_bot_id === botId).map((w) => {
    const kind = w.kind === "approval" ? "Pede sua aprovação" : w.kind === "takeover" ? "Quer que você assuma a tela" : "Pergunta";
    const c = s.conversations[w.message.conversation_id];
    const place = c && c.kind !== "direct" ? c.title : null;
    const symbol = w.kind === "approval" ? "checkmark.shield" : w.kind === "takeover" ? "hand.point.up.left" : "questionmark.bubble";
    const body = w.message.body.replace(/\n/g, " ");
    return { id: w.message.id, symbol, title: body || kind, detail: [place ? `${kind} em ${place}` : kind, ago(w.message.created_at, now)].join(" · ") };
  });
}

/** "Claude Code · Opus · Alto", or "Automático". */
export function overviewBrain(s: S, bot: BotRow): string {
  const choice = parseBrain(bot.model);
  if (!choice.engine) return "Automático";
  const engine = engineOf(s, bot);
  let label = engine?.label ?? choice.engine;
  // "Claude Code (assinatura)" reads as "Claude Code" here.
  const open = label.endsWith(")") ? label.lastIndexOf(" (") : -1;
  if (open > 0) label = label.slice(0, open);
  const picked = splitEffort(choice.model);
  const model = picked.model ? engine?.models?.find((m) => m.id === picked.model)?.label ?? picked.model : null;
  return [label, model, picked.effort ? effortLabel(picked.effort) : null].filter(Boolean).join(" · ");
}

/** The computer in a word, from its work. */
export function overviewComputer(s: S, botId: string): string {
  if (agentOffline(s)) return "Desligado";
  const mine = Object.values(s.runs).filter((r) => r.bot_id === botId);
  if (mine.some((r) => r.status === "waiting_user")) return "Esperando você";
  if (mine.some((r) => r.status === "running")) return "Trabalhando";
  return "Livre";
}

/**
 * Computador, cérebro and conta, navegador, comandos, apps and where it works. `logins`: how many saved site logins
 * it may use (null hides the row: Windows keeps no logins per Bot); `computer`: the computer's word when the
 * screen knows better ("Dormindo").
 */
export function overviewHow(s: S, bot: BotRow, o: { logins?: number | null; computer?: string | null; host?: string } = {}): OverviewFact[] {
  const out: OverviewFact[] = [];
  out.push({ id: "computer", symbol: "display", title: "Computador", value: o.computer ?? overviewComputer(s, bot.id), opens: true });
  if (engines(s).length > 0 || bot.model) out.push({ id: "brain", symbol: "cpu", title: "Cérebro", value: overviewBrain(s, bot), opens: true });
  const choice = parseBrain(bot.model);
  const account = choice.account ? engineOf(s, bot)?.accounts?.find((a) => a.id === choice.account) : undefined;
  if (account) out.push({ id: "account", symbol: "person.crop.circle", title: "Conta", value: account.label, opens: true });
  if (o.logins != null) {
    out.push({ id: "browser", symbol: "safari", title: "Navegador", value: o.logins === 0 ? "Nenhum login salvo" : o.logins === 1 ? "1 login salvo" : `${o.logins} logins salvos`, opens: true });
  }
  out.push({ id: "commands", symbol: "apple.terminal.fill", title: `Comandos no ${o.host ?? HOST}`,
    value: LOCAL_EXECUTION_MODES.find((m) => m.id === s.localExecution)?.title ?? "Sempre perguntar", opens: true });
  const apps = Object.values(s.connectors).filter((c) => c.status === "connected");
  out.push({ id: "apps", symbol: "square.grid.2x2.fill", title: "Apps conectados", value: apps.length ? `${apps.filter((c) => botUses(c, bot.id)).length} de ${apps.length}` : "Nenhum", opens: true });
  out.push({ id: "files", symbol: "folder", title: "Onde trabalha", value: "Pasta BotComputer", opens: false });
  return out;
}

/** The groups and teams it's in, latest first, with its part there (coordinates, or its role). */
export function overviewTeams(s: S, botId: string): OverviewFact[] {
  return Object.values(s.conversations).filter((c) => c.kind === "group" && c.bot_ids.includes(botId))
    .sort((a, b) => ((a.last_message_at ?? a.created_at) < (b.last_message_at ?? b.created_at) ? 1 : -1))
    .map((c) => {
      const folder = isFolder(c);
      const part = c.leader_bot_id === botId ? "Coordena" : c.team?.roles?.[botId]?.trim() || null;
      return { id: c.id, symbol: folder ? "folder" : "person.3", title: c.title ?? (folder ? "Pasta" : "Equipe"), value: part, opens: true };
    });
}

/** Its latest tasks with how each stands, then its routines that are on with when they run next. */
export function overviewWork(s: S, botId: string, limit: number, now = new Date()): OverviewWork[] {
  const tasks = Object.values(s.runs).filter((r: RunRow) => r.bot_id === botId && r.intro !== true)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)).slice(0, limit)
    .map((r): OverviewWork => {
      const q = queueTitle(s, r);
      return { id: r.id, symbol: q.symbol, title: q.title.replace(/\n/g, " "),
        detail: [q.detail, ago(r.finished_at ?? r.started_at ?? r.created_at, now.getTime())].filter(Boolean).join(" · "), state: workState(r.status) };
    });
  const room = Math.max(0, limit + 1 - tasks.length);
  const routines = routinesOf(s, botId).filter((r) => r.enabled && r.next_run_at)
    .sort((a, b) => (a.next_run_at! < b.next_run_at! ? -1 : 1)).slice(0, room)
    .map((r): OverviewWork => ({ id: `routine:${r.id}`, symbol: "clock", title: r.name, detail: "Rotina", state: { kind: "scheduled", next: nextRun(r.next_run_at, r.timezone, now) } }));
  return [...tasks, ...routines];
}

/** Everything Visão geral shows. */
export function botOverview(s: S, bot: BotRow, o: { logins?: number | null; computer?: string | null; host?: string } = {}, now = new Date()): BotOverview {
  return { name: bot.name, waiting: overviewWaiting(s, bot.id, now.getTime()), does: bot.description,
    howItWorks: overviewHow(s, bot, o), withWhom: overviewTeams(s, bot.id), recent: overviewWork(s, bot.id, 5, now) };
}

/** Where a row of Como trabalha takes you: a tab of the page, Apps, or a team's chat. */
export function factTarget(id: string): { tab: BotPageTab } | { apps: true } | { chat: string } | null {
  switch (id) {
    case "computer": return { tab: "computer" };
    case "brain": case "account": return { tab: "instructions" };
    case "browser": case "commands": return { tab: "access" };
    case "apps": return { apps: true };
    case "files": return null;
    default: return { chat: id };
  }
}

/** Visão geral's empty lines. */
export const noTeamsLine = (name: string) => `${name} ainda não está em nenhuma equipe. Equipes juntam Bots numa conversa só.`;
export const noWorkLine = (name: string) => `Nada ainda. As tarefas e rotinas de ${name} aparecem aqui, com o estado de cada uma.`;
export const noTasksLine = (name: string) => `Nada ainda. O que você pedir a ${name} aparece aqui, com o estado de cada tarefa.`;
export const doesPlaceholder = (name: string) => `Escreva o que ${name} faz por você: o objetivo, como trabalhar e o que precisa da sua aprovação.`;

// ── Memória ─────────────────────────────────────────────────────────────────

/** A lesson from one of your corrections is a preference that starts "Lição: " (botd memory.ts). */
export const LESSON = "Lição: ";
/**
 * Grouped by what it is (Alex, 12/11): lessons from your corrections, preferences and facts, summaries of work done.
 * Only the groups that have something, in that order.
 */
export function memoryGroups<M extends Pick<MemoryRow, "kind" | "text">>(list: M[]): Array<{ title: string; items: M[] }> {
  const lesson = (m: M) => m.text.startsWith(LESSON);
  return [
    { title: "Lições", items: list.filter(lesson) },
    { title: "Preferências e fatos", items: list.filter((m) => !lesson(m) && m.kind !== "summary") },
    { title: "Resumos de trabalho", items: list.filter((m) => !lesson(m) && m.kind === "summary") },
  ].filter((g) => g.items.length > 0);
}
/** A lesson keeps its "Lição: " mark after an edit, so it stays a lesson. Null when the new text is empty. */
export function editedMemory(m: Pick<MemoryRow, "text">, text: string): string | null {
  const t = oneLine(text);
  if (!t) return null;
  return m.text.startsWith(LESSON) ? `${LESSON}${t}` : t;
}
