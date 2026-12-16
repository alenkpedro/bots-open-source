// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 1.2 right panel, teams and Novo Bot / Nova equipe: the pure parts (DetailsPanel.swift, Groups.swift,
// GroupEditor.swift, GroupPeople.swift, TeamViews.swift, RoutineViews.swift, NewBotViews.swift, BotRoles.swift,
// ComputerScreen.swift). Words are the Mac's, with "PC" for "Mac". No state: the screens hand in what they read.
// Tested in test/port-12-panel.test.ts.

import type { BotRow, Conversation, RoutineRow } from "./models.ts";
import { isOnce, isWebhook, watchWhen, webhookWhen } from "./models.ts";
import { describeCron, nextRun } from "./routineText.ts";
import { searchKey } from "./rules.ts";
import { safeName } from "./text.ts";
import { roleAppName, type BotRole } from "./roles.ts";
import type { GroupBotOwn, GroupPermissions } from "./groups.ts";
import { ownWords } from "./groups.ts";

// ── files ───────────────────────────────────────────────────────────────────

/**
 * A voice message's recording (the recorder names them "Mensagem de voz …"): it lives in its chat, not in the
 * Biblioteca, the files lists or the recent files (FileRow.isVoiceMessage, Alex 14/11).
 */
export function isVoiceMessage(f: { name: string; mime: string }): boolean {
  const base = f.name.split(/[\\/]/).pop() ?? f.name;
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : "";
  const audio = f.mime.startsWith("audio/") || ["m4a", "aac", "caf", "wav", "mp3", "ogg", "opus"].includes(ext);
  return audio && base.startsWith("Mensagem de voz");
}

// ── the pile's notices ──────────────────────────────────────────────────────

/** "1 rotina pausada", "3 rotinas pausadas". */
export const countLabel = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
export const routinesPausedLabel = (n: number) => countLabel(n, "rotina pausada", "rotinas pausadas");
export const routinesDeletedLabel = (n: number) => countLabel(n, "rotina apagada", "rotinas apagadas");
export const tasksDeletedLabel = (n: number) => countLabel(n, "tarefa apagada", "tarefas apagadas");
/** "1 tarefa em Feito", "3 tarefas em A fazer". */
export const tasksMovedLabel = (n: number, column: string) => (n === 1 ? `1 tarefa em ${column}` : `${n} tarefas em ${column}`);
export const skillsDeletedLabel = (n: number) => countLabel(n, "habilidade apagada", "habilidades apagadas");
export const memoriesDeletedLabel = (n: number) => countLabel(n, "memória apagada", "memórias apagadas");

/** The board's three columns (TeamBoard.columns). */
export const BOARD_COLUMNS: Array<{ id: "todo" | "doing" | "done"; label: string }> = [
  { id: "todo", label: "A fazer" }, { id: "doing", label: "Fazendo" }, { id: "done", label: "Feito" },
];

/** The picked skills in one .bots file: "Kirk · 3 habilidades.bots" (AppModel.skillsFile). */
export const skillsFileName = (botName: string, n: number) => `${safeName(`${botName} · ${n} habilidades`)}.bots`;

// ── a Bot's profile ─────────────────────────────────────────────────────────

export type StateTone = "danger" | "warning" | "success" | "subtle";
/** What the Bot is doing now, in words, and its dot (DetailsPanel.state). */
export function botStateLine(o: {
  cloudSilent: boolean; agentOffline: boolean; botsPaused: boolean; paused: boolean; queued: number; waiting: boolean; running: number; inLine?: boolean;
}): [string, StateTone] {
  if (o.cloudSilent) return ["A nuvem não responde", "danger"];
  if (o.agentOffline) return ["Agente desligado", "danger"];
  // Waiting for you before paused, as the header and the list say it (derive.botNow).
  if (o.waiting) return ["Esperando você", "warning"];
  if (o.botsPaused) return ["Pausado com todos os Bots", "warning"];
  if (o.paused) return [o.queued > 0 ? `Pausado · ${o.queued} na fila` : "Pausado", "warning"];
  if (o.running > 0) return [`Trabalhando agora · ${o.running} ${o.running === 1 ? "tarefa" : "tarefas"}`, "success"];
  if (o.inLine) return ["Na fila", "subtle"];
  return ["Livre", "subtle"];
}
export const toneColor = (t: StateTone) => (t === "danger" ? "var(--danger)" : t === "warning" ? "var(--warning)" : t === "success" ? "var(--success)" : "var(--text-subtle)");

/** The routine's "when" in one line, for its row (DetailsPanel.when). */
export function routineWhen(r: RoutineRow, now = new Date()): string {
  if (r.trigger === "github") return "Quando houver eventos no GitHub";
  if (r.trigger === "slack") return "Quando chegar algo no Slack";
  const w = watchWhen(r);
  if (w) return w;
  if (isWebhook(r)) return webhookWhen(r);
  const what = isOnce(r) ? "Uma vez" : describeCron(r.cron);
  if (!r.enabled) return `${what} · pausada`;
  return r.next_run_at ? `${what} · próxima ${nextRun(r.next_run_at, r.timezone, now)}` : what;
}

/** A check before each run (no model): "Antes, confere …; só acorda Kirk se mudou…" (RoutineCard). Null without one. */
export function routineCheckLine(r: RoutineRow, botName: string | null): string | null {
  const check = r.trigger_config?.check;
  if (!check || typeof check !== "object" || Array.isArray(check)) return null;
  const c = check as Record<string, unknown>;
  const what = typeof c.url === "string" ? c.url : typeof c.command === "string" ? c.command : "";
  const who = botName ?? "o Bot";
  return c.when === "ok" ? `Antes, roda ${what}; só acorda ${who} se der certo.`
    : `Antes, confere ${what}; só acorda ${who} se mudou (sem gastar nada quando não muda).`;
}

/** Empty Detalhes: how routines are made (in the chat, like Grok Bot). */
export const noRoutinesLine = (name: string) => `Rotinas são tarefas que ${name} faz sozinho, no horário que você escolher.`;
/** Fila with nothing in it. */
export const emptyQueueLine = (name: string) => `Nada esperando. Rotinas e mensagens de outros Bots aparecem aqui enquanto ${name} está ocupado ou pausado.`;

/** The Bots' own pages on this computer (localhost, the agent's ports): not links worth keeping (PanelLinks.isLocal). */
export function isLocalLink(host: string | null | undefined): boolean {
  const h = (host ?? "").toLowerCase();
  if (!h) return true;
  return h === "localhost" || h === "127.0.0.1" || h === "0.0.0.0" || h.endsWith(".local") || h.endsWith(".localhost");
}

const startOfWeek = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - x.getDay()); return x.getTime(); };
/** The Biblioteca's sections: "Esta semana", "Semana passada", then the month ("Outubro De 2026", the Mac's `.capitalized`). Weeks start on Sunday, as in Brazil. */
export function libraryWeek(d: Date, now = new Date()): string {
  const w = startOfWeek(d), here = startOfWeek(now);
  if (w === here) return "Esta semana";
  const last = new Date(here); last.setDate(last.getDate() - 7);
  if (w === last.getTime()) return "Semana passada";
  const month = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return month.replace(/(^|\s)(\p{L})/gu, (_, s: string, c: string) => s + c.toUpperCase());
}
/** Items grouped by week in the order they come (newest first), each section once. */
export function libraryGroups<T>(items: T[], date: (x: T) => Date, now = new Date()): Array<{ title: string; items: T[] }> {
  const out: Array<{ title: string; items: T[] }> = [];
  for (const x of items) {
    const t = libraryWeek(date(x), now);
    const g = out.find((o) => o.title === t);
    if (g) g.items.push(x); else out.push({ title: t, items: [x] });
  }
  return out;
}
/** What a file in the Biblioteca says under its name: "Imagem · você mandou · há 2 dias". */
export function libraryFileLine(mime: string, size: string, fromYou: boolean, when: string): string {
  const kind = mime.startsWith("image/") ? "Imagem" : mime.startsWith("video/") ? "Vídeo" : size;
  return [kind, fromYou ? "você mandou" : null, when].filter(Boolean).join(" · ");
}

/** The Computador tab while the Bot's screen is off (ComputerPanel's sleeping card). */
export function screenCardText(name: string, waking: boolean, working: boolean): { title: string; line: string } {
  return {
    title: waking ? "Acordando…" : working ? `A tela de ${name} está desligada` : `${name} está descansando`,
    line: working ? "Ela liga quando houver lugar. Clique para tentar agora." : "Clique para acordar e ver a tela.",
  };
}
/** After a click, how long botd may take to switch the Bot's screen on before "Nenhuma tela livre agora". */
export const SCREEN_LATE_MS = 20_000;

// ── groups and teams ────────────────────────────────────────────────────────

/** Under the faces: "2 trabalhando · 3 tarefas abertas", or "Todos livres". */
export function groupStateLine(working: number, openTasks: number, team: boolean): string {
  const parts = [working > 0 ? `${working} trabalhando` : null, team && openTasks > 0 ? `${openTasks} ${openTasks === 1 ? "tarefa aberta" : "tarefas abertas"}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Todos livres";
}
/** The line under the members (GroupPanel.info). */
export const groupFooter = (hasLeader: boolean) =>
  `Sem @menção, responde quem faz mais sentido para a mensagem${hasLeader ? "; o líder coordena o trabalho" : ""}. Com @Nome, vai direto para quem você chamar. Os Bots se chamam por @Nome, e o que é dito aqui fica na equipe.`;

/** In a team, the member's role (and who leads); elsewhere, what the Bot does (GroupMembers.subtitle). */
export function memberSubtitle(c: Conversation, bot: BotRow, team: boolean): string {
  if (team) {
    const role = c.team?.roles?.[bot.id]?.trim() ?? "";
    if (bot.id === c.leader_bot_id) return !role ? "Líder" : searchKey(role).includes("lider") ? role : `Líder · ${role}`;
    if (role) return role;
  }
  return bot.description || "Sem função definida";
}
/** Its role and, for someone else's Bot, whose it is ("Design · de Ana"). */
export const memberLine = (role: string | null | undefined, ownerTag: string | null | undefined) => [role?.trim() || null, ownerTag || null].filter(Boolean).join(" · ");

/** Under the team's name while picking (NewGroupSheet.status). */
export function newTeamStatus(names: string[]): string {
  switch (names.length) {
    case 0: return "Escolha pelo menos 2 Bots";
    case 1: return `${names[0]} e mais 1, pelo menos`;
    case 2: return `${names[0]} e ${names[1]}`;
    default: return `${names.slice(0, 2).join(", ")} e mais ${names.length - 2}`;
  }
}
/** The two ways a team works, the line under the pick. */
export const teamModeLine = (team: boolean) => team ? "Você fala com o líder, e ele divide o trabalho pelos cargos." : "Todos respondem quando faz sentido. Escreva @Nome para chamar um deles.";
/** Over the grid of Bots. */
export const pickTitle = (n: number) => (n > 6 ? "Quem entra · sem @menção, só o coordenador responde" : "Quem entra");
/** Under the team's name field (GroupNameField). */
export const groupNameHint = (draft: string, fallback: string) => (draft ? "Salvo quando você fecha." : `Sem nome, fica ${fallback}.`);

/** Pessoas: how many. */
export const peopleCount = (n: number) => (n === 1 ? "Só você por enquanto" : `${n} pessoas`);
/** What each Bot got with "Sempre neste grupo", one line each (GroupFreedom), by name. */
export function ownLines(p: GroupPermissions, apps: Record<string, string>, botName: (id: string) => string, host = "PC"): Array<{ id: string; name: string; words: string[] }> {
  return Object.entries(p.bots ?? {})
    .map(([id, own]) => ({ id, name: botName(id), words: ownWords(own as GroupBotOwn, apps, host) }))
    .filter((x) => x.words.length > 0)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
/** The owner takes one Bot's own freedoms back ("Tirar"): a copy. */
export function withoutBot(p: GroupPermissions, botId: string): GroupPermissions {
  const bots = { ...(p.bots ?? {}) };
  delete bots[botId];
  return { ...p, bots };
}
/** A connector on or off for the whole group: a copy. */
export function withConnector(p: GroupPermissions, id: string, on: boolean): GroupPermissions {
  const list = (p.connectors ?? []).filter((x) => x !== id);
  return { ...p, connectors: on ? [...list, id] : list };
}

// ── Novo Bot ────────────────────────────────────────────────────────────────

/** The closed brain menu fits the sheet: a long name is cut in the middle (BrainMenu.short). */
export function shortTitle(s: string, max = 34): string {
  const chars = [...s];
  if (chars.length <= max) return s;
  const half = Math.floor(max / 2) - 1;
  return chars.slice(0, half).join("") + "…" + chars.slice(chars.length - half).join("");
}
/** The preview on the left of Novo Bot: its name and role as you type. */
export const newBotPreview = (name: string, role: string) => ({ name: name.trim() || "Novo Bot", role: role.trim() || "Sem cargo", named: !!name.trim() });

/** Bots prontos: the routine line ("Dias úteis às 9h: … Ele pergunta antes de criar.") and the apps line. */
export const readyRoutineLine = (r: BotRole) => `${r.when.charAt(0).toUpperCase()}${r.when.slice(1)}: ${r.routine} Ele pergunta antes de criar.`;
export const readyAppsLine = (r: BotRole) => `${r.apps.map(roleAppName).join(", ")}. Ele pede para conectar quando precisar.`;
