// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Teams: the building's floors. A team is a group with a leader Bot and the other Bots in roles
// (Designer, Pesquisa, Revisão…). You talk to the leader; it splits the work, calls the others by
// @name, and the team keeps two shared things every member sees in its prompt:
//   the knowledge base: notes worth keeping (decisions, links, how things are done here)
//   the task board: what's to do, in progress and done, and who has it
// Your main Bot is the building's chief: it can put a team together (create_team).

import { cardHome } from "./card-home.ts";
import { now, withOrigin, type DataLayer, type Bot, type Conversation, type TeamItem, type Run, type Message } from "./store.ts";
import { isMain } from "./bot-factory.ts";
import { detectEngines } from "./engines.ts";
import { backToWork, WAITING_MESSAGE } from "./store.ts";
import { slugify, ownSkill, MAX_SKILL_CHARS, tooLong } from "./skills.ts";
import { hopsOf, MAX_HOPS, relayAllowed } from "./team.ts";

type Wait = (approvalId: string, signal?: AbortSignal) => Promise<"approved" | "rejected" | "expired">;

/** A "Tem certeza?" card in the chat (Aprovar / Recusar); nothing happens until the user decides. */
export async function confirm(store: DataLayer, run: Run, bot: Bot, summary: string, detail: string, tool: string, wait: Wait, signal?: AbortSignal) {
  // You approved exactly this on a card the Bot had stopped waiting on: the run woken for it does it, once.
  const { grantedApproval } = await import("./approval-bridge.ts");
  const grant = grantedApproval(store, run, tool, detail);
  if (grant) {
    store.update("approvals", grant.id, { payload: { ...grant.payload, grant_used: true } });
    return "approved" as const;
  }
  // A routine you trusted ("Permitir sempre nesta rotina"): what's part of its job goes on.
  const { routineAllows, routineCardInfo } = await import("./routines.ts");
  const inRoutine = await routineAllows(store, run, detail || summary, summary, (await import("./judge.ts")).claudeJudge({ store, runId: run.id })).catch(() => null);
  if (inRoutine?.decision === "approve") {
    const { recordAutoApproval } = await import("./approval-bridge.ts");
    recordAutoApproval(store, run, bot, summary, detail, tool, false, inRoutine.why);
    return "approved" as const;
  }
  const msg = store.insert("messages", {
    conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "approval",
    body: summary, payload: { command: detail, tool, ...routineCardInfo(store, run) }, status: "done", client_id: null,
  } as never);
  const approval = store.insert("approvals", {
    message_id: msg.id, bot_id: bot.id, run_id: run.id, kind: "step", summary, payload: { command: detail, tool }, status: "pending", decided_at: null,
  } as never);
  store.update("messages", msg.id, { payload: { command: detail, tool, approval_id: approval.id, ...routineCardInfo(store, run) } });
  store.update("runs", run.id, { status: "waiting_user" });
  const decision = await wait(approval.id, signal);
  backToWork(store, run.id);
  return decision;
}

const findBots = (store: DataLayer, names: unknown) => {
  const list = (Array.isArray(names) ? names : [names]).map((n) => String(n ?? "").replace(/^@/, "").trim()).filter(Boolean);
  const found = list.map((n) => store.all("bots").find((b) => b.name.toLowerCase() === n.toLowerCase()));
  return { found: found.filter((b): b is Bot => !!b), missing: list.filter((_, i) => !found[i]) };
};

/** delete_bot (main Bot only): deletes Bots for good (chat, memories, routines), after the user confirms on a card. */
export async function deleteBots(store: DataLayer, chief: Bot, run: Run, input: Record<string, unknown>, wait: Wait, signal?: AbortSignal): Promise<string> {
  if (!isMain(store, chief)) return "Only the user's main Bot can delete Bots.";
  const { found, missing } = findBots(store, input.names ?? input.name);
  if (missing.length) return `There's no Bot called ${missing.join(", ")}.`;
  if (!found.length) return "Say which Bots to delete (names).";
  if (found.some((b) => b.id === chief.id)) return "You can't delete yourself. The user can pick another main Bot first.";
  const names = found.map((b) => b.name).join(", ");
  const decision = await confirm(store, run, chief, `Deletar ${found.length === 1 ? "o Bot" : "os Bots"} ${names} para sempre?`,
    "Some a conversa, as memórias, as habilidades próprias e as rotinas. Não dá para desfazer. (Para só tirar da lista, é demitir.)", "delete_bot", wait, signal);
  if (decision !== "approved") return decision === "expired" ? WAITING_MESSAGE : "The user said no; nothing was deleted.";
  for (const b of found) store.remove("bots", b.id);
  return `Deleted ${names}. Tell the user in one line.`;
}

/** delete_team (main Bot only): deletes a team (its chat, board and notes), and its Bots too if asked, after the user confirms. */
export async function deleteTeam(store: DataLayer, chief: Bot, run: Run, input: Record<string, unknown>, wait: Wait, signal?: AbortSignal): Promise<string> {
  if (!isMain(store, chief)) return "Only the user's main Bot can delete teams.";
  const wanted = String(input.name ?? "").trim().toLowerCase();
  const teams = store.all("conversations").filter((c) => c.kind === "group" && (c.title ?? "").toLowerCase().includes(wanted) && wanted);
  if (teams.length !== 1) return teams.length ? `More than one group matches: ${teams.map((c) => c.title).join(", ")}. Use the exact name.` : `There's no team or group called ${String(input.name ?? "")}.`;
  const team = teams[0];
  const withBots = input.with_bots === true;
  const bots = withBots ? team.bot_ids.map((id) => store.get("bots", id)).filter((b): b is Bot => !!b && b.id !== chief.id) : [];
  const decision = await confirm(store, run, chief,
    `Deletar ${isTeam(team) ? "a equipe" : "o grupo"} ${team.title ?? ""}${bots.length ? ` e os Bots ${bots.map((b) => b.name).join(", ")}` : ""} para sempre?`,
    `Some a conversa${isTeam(team) ? ", o quadro de tarefas e a base de conhecimento" : ""}${bots.length ? `, e esses Bots com as conversas, memórias e rotinas deles` : "; os Bots continuam"}. Não dá para desfazer.`,
    "delete_team", wait, signal);
  if (decision !== "approved") return decision === "expired" ? WAITING_MESSAGE : "The user said no; nothing was deleted.";
  store.remove("conversations", team.id);
  for (const b of bots) store.remove("bots", b.id);
  return `Deleted ${team.title ?? "the group"}${bots.length ? ` and ${bots.map((b) => b.name).join(", ")}` : ""}. Tell the user in one line.`;
}

export type Enqueue = (botId: string, conversationId: string, trigger: Message) => void;
export const MAX_TEAM = 50;
const STATUS_PT: Record<TeamItem["status"], string> = { todo: "a fazer", doing: "fazendo", done: "feito" };

/** A team ("Equipe", Alex 20/10): any group of Bots that isn't a folder; groups and teams are one thing
 *  now. It may have a leader, who coordinates; a message that names nobody goes to whoever it concerns. */
export const isTeam = (c: Conversation | undefined): c is Conversation => !!c && c.kind === "group" && !c.team?.folder;
export const roleOf = (c: Conversation, botId: string) => c.team?.roles?.[botId]?.trim() || null;
const items = (store: DataLayer, conv: string, kind: TeamItem["kind"]) =>
  store.all("team_items").filter((i) => i.conversation_id === conv && i.kind === kind).sort((a, b) => a.position - b.position);
const nameOf = (store: DataLayer, id: string | null) => (id ? store.get("bots", id)?.name : undefined);

/** A folder (Edição de Vídeo, DEV, Casa): a group kept as a world of its own, not a chat. */
export const isFolder = (c: Conversation | undefined): c is Conversation => !!c && c.kind === "group" && !!c.team?.folder;
/** The folder a Bot lives in, if any. */
export const folderOf = (store: DataLayer, botId: string) => store.all("conversations").find((c) => isFolder(c) && c.bot_ids.includes(botId));
/** The folder's own directory inside the workspace ("Edição de Vídeo" → "Edição de Vídeo/"). */
export const folderDir = (c: Conversation) => (c.title ?? "Pasta").replace(/[\/:*?"<>|]+/g, "-").trim().slice(0, 60) || "Pasta";

/** The teams a Bot is in. */
export const teamsOf = (store: DataLayer, botId: string) =>
  store.all("conversations").filter((c) => isTeam(c) && c.bot_ids.includes(botId));

/** What a member reads about its team every turn: roles, the leader's job, the board, the notes. */
export function teamPrompt(store: DataLayer, conv: Conversation, bot: Bot): string {
  if (!isTeam(conv)) return "";
  const leader = conv.leader_bot_id ? store.get("bots", conv.leader_bot_id) : undefined;
  const members = conv.bot_ids.map((id) => store.get("bots", id)).filter((b): b is Bot => !!b)
    .map((b) => `${b.name}${b.id === conv.leader_bot_id ? " (líder)" : ""}${roleOf(conv, b.id) ? `: ${roleOf(conv, b.id)}` : ""}`);
  const lines = [
    `This group is a team${conv.title ? ` ("${conv.title}")` : ""}${conv.team?.about ? `: ${conv.team.about}` : ""}.`,
    `Members: ${members.join("; ")}.`,
  ];
  const mine = roleOf(conv, bot.id);
  // A message that names nobody reaches the members it concerns (not always the leader): each takes its part.
  if (leader && bot.id === leader.id) {
    lines.push(
      "You lead it: you coordinate. Messages that name nobody reach whoever they concern, so you may not get every one; when work needs splitting, " +
      "put each piece on the board (team_task, with who has it), call that member with @Name and a clear briefing, do what's yours, and give the user one short status when things land. " +
      "Keep the board true: move tasks as they start and finish.");
  } else if (leader) {
    lines.push(`${leader.name} leads it and coordinates. ${mine ? `Your role: ${mine}. ` : ""}Do the work that's yours; when you start or finish a task on the board, update it (team_task); report to ${leader.name} with @${leader.name} when it matters.`);
  } else {
    lines.push(`${mine ? `Your role: ${mine}. ` : ""}Nobody leads it: do the part that's yours, call a member with @Name when you need them, and keep the task board true (team_task).`);
  }
  lines.push("Save what the team should remember (decisions, links, how things are done) in the knowledge base with team_note; read it before redoing work.");
  // Lições: what went wrong before and what to do instead, read before starting, so a mistake isn't made twice (Alex, 28/10).
  lines.push("When the user or a teammate points out a mistake in your work, fix it, then save the lesson with team_note lesson: one line, what went wrong and what to do instead.");
  const lessons = lessonLines(store, conv.id);
  if (lessons.length) lines.push(`${LESSONS} da equipe (erros que já aconteceram; não repita):\n` + lessons.slice(-25).join("\n"));
  const tasks = items(store, conv.id, "task");
  if (tasks.length) {
    const open = tasks.filter((t) => t.status !== "done");
    const done = tasks.filter((t) => t.status === "done").slice(-5);
    lines.push("Task board:\n" + [...open, ...done].map((t) =>
      `- [${t.id.slice(0, 6)}] ${t.title} · ${STATUS_PT[t.status]}${t.assignee_bot_id ? ` · ${nameOf(store, t.assignee_bot_id) ?? "?"}` : ""}`).join("\n"));
  }
  const notes = items(store, conv.id, "note");
  if (notes.length) {
    let budget = 3000;
    const shown = [...notes].reverse().filter((n) => { const cost = n.title.length + Math.min(n.body.length, 400) + 20; budget -= cost; return budget > 0; }).reverse();
    lines.push("Knowledge base:\n" + shown.map((n) => `- [${n.id.slice(0, 6)}] ${n.title}${n.body ? `: ${n.body.slice(0, 400).replace(/\n+/g, " ")}` : ""}`).join("\n") +
      (shown.length < notes.length ? `\n(${notes.length - shown.length} older notes not shown)` : ""));
  }
  return lines.join("\n");
}

/** The team a tool call is about: the one named, else this chat if it's a team, else the Bot's only team. */
function pickTeam(store: DataLayer, bot: Bot, run: Run, name: unknown): Conversation | string {
  const mine = teamsOf(store, bot.id);
  const wanted = String(name ?? "").trim().toLowerCase();
  if (wanted) {
    const hit = mine.find((c) => (c.title ?? "").toLowerCase() === wanted) ?? mine.find((c) => (c.title ?? "").toLowerCase().includes(wanted));
    return hit ?? `You're not in a team called "${String(name)}". Your teams: ${mine.map((c) => c.title ?? "sem nome").join(", ") || "none"}.`;
  }
  const here = store.get("conversations", run.conversation_id);
  if (isTeam(here) && here.bot_ids.includes(bot.id)) return here;
  if (mine.length === 1) return mine[0];
  return mine.length ? `Say which team (team): ${mine.map((c) => c.title ?? "sem nome").join(", ")}.` : "You're not in any team.";
}

const findItem = (store: DataLayer, conv: string, kind: TeamItem["kind"], id: unknown) => {
  const short = String(id ?? "").trim().replace(/[[\]]/g, "").toLowerCase();
  return short.length >= 4 ? items(store, conv, kind).find((i) => i.id.startsWith(short)) : undefined;
};

/** A task or note in full, as a Bot reads it. */
function describeItem(store: DataLayer, t: TeamItem): string {
  const team = store.get("conversations", t.conversation_id)?.title ?? "sem nome";
  const who = nameOf(store, t.assignee_bot_id);
  return `${t.kind === "task" ? "Task" : "Note"} [${t.id.slice(0, 6)}] on team ${team}'s board: "${t.title}"` +
    (t.kind === "task" ? ` (${STATUS_PT[t.status]}${who ? `, with ${who}` : ", nobody on it"})` : "") +
    (t.body?.trim() ? `\n${t.body.trim().slice(0, 2000)}` : "");
}

/**
 * IDs the user pasted (a task's [abc123] or full id, a message's or a chat's id): what each one is,
 * so a Bot doesn't answer "I don't know what that is".
 */
export function resolvePastedIds(store: DataLayer, text: string): string {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\[?\b[0-9a-f]{6,8}\b\]?/gi)) {
    const id = m[0].replace(/[[\]]/g, "").toLowerCase();
    if (seen.has(id) || out.length >= 5) continue;
    seen.add(id);
    const item = store.all("team_items").find((i) => i.id === id || (id.length < 36 && i.id.startsWith(id)));
    if (item) { out.push(describeItem(store, item)); continue; }
    if (id.length < 36) continue; // a short hex word that's no task: nothing to say
    const msg = store.get("messages", id);
    if (msg) {
      const who = msg.author_kind === "user" ? "the user" : store.get("bots", msg.author_bot_id ?? "")?.name ?? "a Bot";
      const chat = store.get("conversations", msg.conversation_id);
      out.push(`Message ${id.slice(0, 8)} (${who}, in ${chat?.title ?? "a chat"}): "${msg.body.replace(/\s+/g, " ").slice(0, 600)}"`);
      continue;
    }
    const chat = store.get("conversations", id);
    if (chat) out.push(`Chat ${id.slice(0, 8)}: ${chat.title ?? chat.bot_ids.map((b) => nameOf(store, b)).filter(Boolean).join(", ")}`);
  }
  return out.length ? `[What the ids in this message are:\n${out.join("\n")}]` : "";
}

/** team_task: add a task, or change one (status, who has it, title). */
export function teamTask(store: DataLayer, bot: Bot, run: Run, input: Record<string, unknown>): string {
  const team = pickTeam(store, bot, run, input.team);
  if (typeof team === "string") return team;
  const status = ["todo", "doing", "done"].includes(String(input.status)) ? input.status as TeamItem["status"] : undefined;
  let assignee: string | null | undefined;
  if (input.assignee !== undefined) {
    const who = String(input.assignee ?? "").replace(/^@/, "").trim().toLowerCase();
    const b = who ? team.bot_ids.map((id) => store.get("bots", id)).find((x) => x?.name.toLowerCase() === who) : null;
    if (who && !b) return `${String(input.assignee)} isn't in this team.`;
    assignee = b?.id ?? null;
  }
  if (input.id) {
    const t = findItem(store, team.id, "task", input.id);
    if (!t) return `No task ${String(input.id)} on this board.`;
    // Only the id: read it (title, detail, status, who has it).
    if (!status && assignee === undefined && !(typeof input.title === "string" && input.title.trim())) return describeItem(store, t);
    const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, 400) : undefined;
    boardEditor.set(t.id, bot.id);
    boardOrigin.set(t.id, withOrigin(store, run));
    boardHops.set(t.id, runHops(store, run));
    store.update("team_items", t.id, { ...(status ? { status } : {}), ...(assignee !== undefined ? { assignee_bot_id: assignee } : {}), ...(title ? { title } : {}) });
    return `Updated [${t.id.slice(0, 6)}] ${title ?? t.title}${status ? ` → ${STATUS_PT[status]}` : ""}.`;
  }
  const title = String(input.title ?? "").trim().slice(0, 400);
  if (!title) return "A task needs a title (or an id to change one).";
  if (items(store, team.id, "task").filter((t) => t.status !== "done").length >= 60) return "The board already has 60 open tasks: finish or close some first.";
  pendingEditor = bot.id;
  pendingOrigin = withOrigin(store, run);
  pendingHops = runHops(store, run);
  const t = store.insert("team_items", {
    conversation_id: team.id, kind: "task", title, body: String(input.detail ?? "").slice(0, 4000), status: status ?? "todo",
    assignee_bot_id: assignee ?? null, author_bot_id: bot.id, position: Date.now() / 1000,
  } as never) as TeamItem;
  return `Added [${t.id.slice(0, 6)}] ${title}${assignee ? ` for ${nameOf(store, assignee)}` : ""}.`;
}

// ── The board wakes people up ──
/** Which Bot made the last change to a task (none: the user, in the app). Its own change doesn't wake it. */
const boardEditor = new Map<string, string>();
let pendingEditor: string | null = null;
/** The user's message behind a Bot's change on the board (store.ts originOf), carried to the Bot it wakes. */
const boardOrigin = new Map<string, Record<string, string>>();
let pendingOrigin: Record<string, string> = {};
/** How many Bot-to-Bot steps led to a Bot's change on the board: the board's wake counts one more (team.ts MAX_HOPS). */
const boardHops = new Map<string, number>();
let pendingHops = 0;
const runHops = (store: DataLayer, run: Run) => hopsOf(run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined);

/**
 * A task given to a Bot, or moved by someone else, wakes that Bot; a task done by a member wakes the
 * team's leader. In the team's chat, as a short line from the board.
 */
export const ROLES_ASK = { ms: 4000 };
export function watchBoard(store: DataLayer, wake: (botId: string, conversationId: string, trigger: Message) => void) {
  const seen = new Map<string, { status: string; assignee: string | null }>();
  for (const t of store.all("team_items")) if (t.kind === "task") seen.set(t.id, { status: t.status, assignee: t.assignee_bot_id });
  const asked = new Set<string>();
  store.subscribe((c) => {
    // A team made in the app with roles left blank: its leader gives them.
    if (c.table === "conversations" && c.op === "upsert") {
      const team = store.get("conversations", String(c.row.id));
      const ask = team && isTeam(team) && Date.now() - Date.parse(team.created_at) < 120_000 && !asked.has(team.id) ? rolesToGive(store, team) : "";
      if (!ask || !team?.leader_bot_id) return;
      asked.add(team.id);
      // A moment later (the app sets the leader and roles just after making the group), unless the main Bot's kickoff already asked.
      setTimeout(() => {
        const now = store.get("conversations", team.id);
        const still = now?.leader_bot_id ? rolesToGive(store, now) : "";
        if (!now?.leader_bot_id || !still || store.all("messages").some((m) => m.conversation_id === team.id && m.body.includes("você lidera"))) return;
        const msg = store.insert("messages", {
          conversation_id: team.id, author_kind: "system", author_bot_id: null, kind: "text", status: "done", client_id: null,
          body: `@${nameOf(store, now.leader_bot_id) ?? ""} você lidera a equipe ${now.title ?? ""}. ${still}`, payload: {},
        } as never) as Message;
        wake(now.leader_bot_id, now.id, msg);
      }, ROLES_ASK.ms).unref?.();
      return;
    }
    if (c.table !== "team_items" || c.op !== "upsert") return;
    const t = c.row as unknown as TeamItem;
    if (t.kind !== "task") return;
    const before = seen.get(t.id);
    seen.set(t.id, { status: t.status, assignee: t.assignee_bot_id });
    // Only fresh changes: rows arriving when botd starts (or reconnects) aren't news.
    if (Date.now() - Date.parse(t.updated_at ?? t.created_at) > 120_000) return;
    const editor = boardEditor.get(t.id) ?? (before ? null : pendingEditor);
    // A change by you in the app: the task itself is your request; a Bot's carries the message behind it.
    const origin = editor ? boardOrigin.get(t.id) ?? (before ? {} : pendingOrigin) : { by_user: t.id };
    // A Bot's change counts as one more step of Bots waking Bots: the board woke them past the limit, and a
    // leader and a member could hand tasks back and forth with no end (Pessoa1, 22/10). Yours starts at zero.
    const hops = editor ? (boardHops.get(t.id) ?? (before ? 0 : pendingHops)) + 1 : 0;
    boardEditor.delete(t.id); boardOrigin.delete(t.id); boardHops.delete(t.id); if (!before) { pendingEditor = null; pendingOrigin = {}; pendingHops = 0; }
    const team = store.get("conversations", t.conversation_id);
    if (!team) return;
    const nudges: [string, string][] = [];
    const assignee = t.assignee_bot_id;
    if (assignee && assignee !== editor && (!before || before.assignee !== assignee) && t.status !== "done") {
      nudges.push([assignee, `Quadro: a tarefa “${t.title}” agora é sua${editor ? `, por ${nameOf(store, editor)}` : ""}. Comece por ela.`]);
    } else if (assignee && assignee !== editor && before && before.status !== t.status && t.status !== "done") {
      nudges.push([assignee, `Quadro: “${t.title}” foi para ${STATUS_PT[t.status]}${editor ? ` por ${nameOf(store, editor)}` : " por você"}.`]);
    }
    // Done: the leader hears it, or (no leader) the Bot that put it on the board.
    const leader = team.leader_bot_id ?? t.author_bot_id;
    if (leader && leader !== editor && leader !== assignee && t.status === "done" && before?.status !== "done") {
      nudges.push([leader, `Quadro: ${editor ? nameOf(store, editor) : assignee ? nameOf(store, assignee) : "alguém"} concluiu “${t.title}”. Veja o que vem depois.`]);
    }
    if (editor && nudges.length && (hops > MAX_HOPS || !relayAllowed(store, team.id))) return;
    for (const [botId, line] of nudges) {
      if (!team.bot_ids.includes(botId)) continue;
      const busy = store.all("runs").some((r) => r.bot_id === botId && r.conversation_id === team.id && r.status === "queued");
      if (busy) continue;
      const name = store.get("bots", botId)?.name ?? "";
      const msg = store.insert("messages", {
        conversation_id: team.id, author_kind: "system", author_bot_id: null, kind: "text", body: `@${name} ${line}`,
        payload: { board: t.id, hops, ...origin }, status: "done", client_id: null,
      } as never) as Message;
      wake(botId, team.id, msg);
    }
  });
}

/** The note where a team's lessons go, one line each ("- 28/10 · Otto: …"); the user reads and edits it in the panel. */
export const LESSONS = "Lições";
export function lessonLines(store: DataLayer, conv: string): string[] {
  const n = items(store, conv, "note").find((x) => x.title.toLowerCase() === LESSONS.toLowerCase());
  return (n?.body ?? "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- "));
}

/** team_note: save a note to the knowledge base, or rewrite one (by id); lesson adds a line to Lições. */
export function teamNote(store: DataLayer, bot: Bot, run: Run, input: Record<string, unknown>): string {
  const team = pickTeam(store, bot, run, input.team);
  if (typeof team === "string") return team;
  const lesson = String(input.lesson ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  if (lesson) {
    if (lessonLines(store, team.id).some((l) => l.toLowerCase().includes(lesson.toLowerCase()))) return "That lesson is already there.";
    const day = new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    const line = `- ${day} · ${bot.name}: ${lesson}`;
    const n = items(store, team.id, "note").find((x) => x.title.toLowerCase() === LESSONS.toLowerCase());
    if (n) store.update("team_items", n.id, { body: `${n.body.trimEnd()}\n${line}`.trimStart() });
    else store.insert("team_items", { conversation_id: team.id, kind: "note", title: LESSONS, body: line, status: "todo", assignee_bot_id: null, author_bot_id: bot.id, position: Date.now() / 1000 } as never);
    return `Saved the lesson in "${LESSONS}". The whole team reads it before working.`;
  }
  const title = String(input.title ?? "").trim().slice(0, 400);
  const body = String(input.body ?? "").slice(0, 40000);
  if (input.id) {
    const n = findItem(store, team.id, "note", input.id);
    if (!n) return `No note ${String(input.id)} in this knowledge base.`;
    store.update("team_items", n.id, { ...(title ? { title } : {}), ...(input.body !== undefined ? { body } : {}) });
    return `Updated the note "${title || n.title}".`;
  }
  if (!title) return "A note needs a title.";
  const same = items(store, team.id, "note").find((n) => n.title.toLowerCase() === title.toLowerCase());
  if (same) { store.update("team_items", same.id, { body }); return `Updated the note "${title}".`; }
  store.insert("team_items", {
    conversation_id: team.id, kind: "note", title, body, status: "todo", assignee_bot_id: null, author_bot_id: bot.id, position: Date.now() / 1000,
  } as never);
  return `Saved "${title}" in the team's knowledge base.`;
}

/**
 * create_team (main Bot only): a team for a project, with a leader and members in roles. Missing
 * Bots aren't made here: create them first (create_bot). The leader gets the kickoff.
 */
export function createTeam(store: DataLayer, enqueue: Enqueue, chief: Bot, input: Record<string, unknown>): string {
  if (!isMain(store, chief)) return "Only the user's main Bot can put teams together. Tell the user they can make one in the app (Novo grupo → Equipe).";
  const name = String(input.name ?? "").trim().slice(0, 80);
  const about = String(input.about ?? "").trim().slice(0, 1000);
  if (!name) return "A team needs a name (the project).";
  const byName = (n: unknown) => { const w = String(n ?? "").replace(/^@/, "").trim().toLowerCase(); return store.all("bots").find((b) => b.name.toLowerCase() === w); };
  const leader = byName(input.leader);
  if (!leader) return `There's no Bot called ${String(input.leader ?? "")} to lead it. Create it first (create_bot) or pick another.`;
  const roles: Record<string, string> = {};
  const list = Array.isArray(input.members) ? input.members as Array<{ name?: unknown; role?: unknown }> : [];
  const missing: string[] = [];
  for (const m of list) {
    const b = byName(m?.name);
    if (!b) { missing.push(String(m?.name ?? "?")); continue; }
    roles[b.id] = String(m.role ?? "").trim().slice(0, 40);
  }
  if (missing.length) return `These Bots don't exist yet: ${missing.join(", ")}. Create them first (create_bot), then the team.`;
  if (typeof input.leader_role === "string" && input.leader_role.trim()) roles[leader.id] = input.leader_role.trim().slice(0, 40);
  const ids = [...new Set([leader.id, ...Object.keys(roles)])];
  if (ids.length < 2) return "A team needs the leader and at least one more Bot.";
  if (ids.length > MAX_TEAM) return `A team has up to ${MAX_TEAM} Bots.`;
  if (store.all("conversations").some((c) => isTeam(c) && (c.title ?? "").toLowerCase() === name.toLowerCase())) return `There's already a team called ${name}.`;
  const conv = store.insert("conversations", {
    kind: "group", title: name, bot_ids: ids, last_message_at: now(), last_read_at: null, draft: "",
    leader_bot_id: leader.id, team: { roles, ...(about ? { about } : {}) },
  } as never) as Conversation;
  const crew = ids.filter((id) => id !== leader.id).map((id) => `${nameOf(store, id)}${roles[id] ? ` (${roles[id]})` : ""}`).join(", ");
  const kickoff = store.insert("messages", {
    conversation_id: conv.id, author_kind: "bot", author_bot_id: chief.id, kind: "text", status: "done", client_id: null,
    body: `@${leader.name}, você lidera a equipe ${name}${about ? `: ${about}` : ""}. Com você: ${crew}. ${rolesToGive(store, conv) || "Monte o quadro de tarefas e distribua."}`,
    payload: { hops: 1 },
  } as never) as Message;
  enqueue(leader.id, conv.id, kickoff);
  return `Made the team ${name}: ${leader.name} leads, with ${crew}. It's in the user's list (Equipes); ${leader.name} is setting up the board now. Tell the user in one line.`;
}

/** Members of a team with no role yet: the leader is asked to give each one (by what it does). Empty when all have one. */
export function rolesToGive(store: DataLayer, team: Conversation): string {
  const roles = (team.team?.roles ?? {}) as Record<string, string>;
  const blank = team.bot_ids.filter((id) => id !== team.leader_bot_id && !roles[id]?.trim());
  if (!blank.length) return "";
  const names = blank.map((id) => `${nameOf(store, id)}${job(store, id)}`);
  return `Sem cargo ainda: ${names.join("; ")}. Dê um cargo curto a cada um pelo que faz (update_team, roles), diga em uma linha quem ficou com o quê e monte o quadro de tarefas.`;
}

/** What a Bot is for, in a line (its job as the user wrote it), for team summaries. */
const job = (store: DataLayer, id: string) => {
  const b = store.get("bots", id);
  const d = (b?.description ?? "").replace(/\s+/g, " ").trim();
  return d ? `: ${d.slice(0, 220)}${d.length > 220 ? "…" : ""}` : "";
};

/**
 * For a Bot outside a team's chat (its own chat, say): the teams it's in, who leads, each member's
 * role and job. The main Bot sees every team (it puts them together and fixes them).
 */
export function teamsSummary(store: DataLayer, bot: Bot): string {
  const chief = isMain(store, bot);
  const teams = chief ? store.all("conversations").filter(isTeam) : teamsOf(store, bot.id);
  if (!teams.length) return "";
  const lines = teams.map((c) => {
    const leads = c.leader_bot_id === bot.id;
    const crew = c.bot_ids.map((id) => `  - ${id === bot.id ? "you" : nameOf(store, id) ?? "?"}${id === c.leader_bot_id ? " [líder]" : ""}${roleOf(c, id) ? ` (${roleOf(c, id)})` : ""}${id === bot.id ? "" : job(store, id)}`);
    const head = c.bot_ids.includes(bot.id) ? `You ${leads ? "lead" : "are in"} the team "${c.title ?? "sem nome"}"` : `The user's team "${c.title ?? "sem nome"}"`;
    return `${head}${c.team?.about ? ` (${c.team.about.slice(0, 200)})` : ""}:\n${crew.join("\n")}`;
  });
  return "Teams:\n" + lines.join("\n") +
    "\nWhen the user asks to change a team (its leader, roles, who's in it), use update_team" + (chief ? "" : " (as its leader)") + "; team_remove takes one out. Boards and notes: team_task / team_note.";
}

/** update_team (main Bot, or the team's leader): change the leader, roles, purpose, add or take out Bots. */
export async function updateTeam(store: DataLayer, bot: Bot, input: Record<string, unknown>): Promise<string> {
  const wanted = String(input.name ?? "").trim().toLowerCase();
  const team = store.all("conversations").filter(isTeam).find((c) => (c.title ?? "").toLowerCase() === wanted)
    ?? store.all("conversations").filter(isTeam).find((c) => wanted && (c.title ?? "").toLowerCase().includes(wanted));
  if (!team) return `There's no team called ${String(input.name ?? "")}.`;
  if (!isMain(store, bot) && team.leader_bot_id !== bot.id) return "Only the team's leader or the user's main Bot can change it.";
  const byName = (n: unknown) => { const w = String(n ?? "").replace(/^@/, "").trim().toLowerCase(); return store.all("bots").find((b) => b.name.toLowerCase() === w); };
  const done: string[] = [];
  let ids = [...team.bot_ids];
  const roles = { ...(team.team?.roles ?? {}) };
  for (const n of Array.isArray(input.add) ? input.add : []) {
    const b = byName(n);
    if (!b) return `There's no Bot called ${String(n)}.`;
    if (!ids.includes(b.id)) {
      if (store.addMember) await store.addMember(team.id, b.id);
      ids.push(b.id); done.push(`added ${b.name}`);
    }
  }
  let leader = team.leader_bot_id;
  if (input.leader !== undefined) {
    const b = byName(input.leader);
    if (!b) return `There's no Bot called ${String(input.leader)}.`;
    if (!ids.includes(b.id)) { if (store.addMember) await store.addMember(team.id, b.id); ids.push(b.id); done.push(`added ${b.name}`); }
    leader = b.id; done.push(`${b.name} leads now`);
  }
  for (const n of Array.isArray(input.remove) ? input.remove : []) {
    const b = byName(n);
    if (!b || !ids.includes(b.id)) continue;
    if (b.id === leader) return `${b.name} leads the team: give it another leader first (leader).`;
    if (ids.length <= 2) return "A team keeps at least 2 Bots.";
    if (store.removeMember) await store.removeMember(team.id, b.id);
    ids = ids.filter((id) => id !== b.id); delete roles[b.id]; done.push(`took ${b.name} out`);
  }
  if (input.roles && typeof input.roles === "object") {
    for (const [n, r] of Object.entries(input.roles as Record<string, unknown>)) {
      const b = byName(n);
      if (b && ids.includes(b.id)) { roles[b.id] = String(r ?? "").trim().slice(0, 40); done.push(`${b.name}: ${roles[b.id] || "no role"}`); }
    }
  }
  const about = typeof input.about === "string" ? input.about.trim().slice(0, 1000) : team.team?.about;
  store.update("conversations", team.id, { leader_bot_id: leader, team: { ...team.team, roles, ...(about ? { about } : {}) }, ...(store.addMember || store.removeMember ? {} : { bot_ids: ids }) });
  return done.length ? `Updated ${team.title ?? "the team"}: ${done.join("; ")}. Tell the user in one line.` : "Nothing to change.";
}

/** team_remove: the leader (or the main Bot) takes a Bot out of a team, when the user asks. */
export async function teamRemove(store: DataLayer, bot: Bot, run: Run, input: Record<string, unknown>): Promise<string> {
  const who = String(input.name ?? "").replace(/^@/, "").trim().toLowerCase();
  const target = store.all("bots").find((b) => b.name.toLowerCase() === who);
  if (!target) return `There's no Bot called ${String(input.name ?? "")}.`;
  const chief = isMain(store, bot);
  const candidates = store.all("conversations").filter((c) => isTeam(c) && c.bot_ids.includes(target.id) && (c.leader_bot_id === bot.id || chief));
  const wanted = String(input.team ?? "").trim().toLowerCase();
  const team = wanted ? candidates.find((c) => (c.title ?? "").toLowerCase().includes(wanted)) : candidates.length === 1 ? candidates[0] : undefined;
  if (!team) {
    if (!candidates.length) return `${target.name} isn't in a team you lead.${chief ? "" : " If the user wants that Bot gone entirely, the main Bot can retire it (retire_bot), or the user can hide it in the app."}`;
    return `${target.name} is in more than one of your teams: say which (team): ${candidates.map((c) => c.title ?? "sem nome").join(", ")}.`;
  }
  if (team.leader_bot_id === target.id) return `${target.name} leads ${team.title ?? "that team"}: pick another leader in the app first (group details → Equipe).`;
  if (team.bot_ids.length <= 2) return `${team.title ?? "The team"} would be left with one Bot. Tell the user; they can delete the team in the app instead.`;
  if (store.removeMember) await store.removeMember(team.id, target.id);
  else store.update("conversations", team.id, { bot_ids: team.bot_ids.filter((id) => id !== target.id) });
  const roles = { ...(team.team?.roles ?? {}) };
  if (roles[target.id]) { delete roles[target.id]; store.update("conversations", team.id, { team: { ...team.team, roles } }); }
  for (const t of store.all("team_items").filter((i) => i.conversation_id === team.id && i.assignee_bot_id === target.id && i.status !== "done")) {
    store.update("team_items", t.id, { assignee_bot_id: null });
  }
  return `Took ${target.name} out of ${team.title ?? "the team"}; its open tasks there have no one now. Tell the user in one line, and reassign those tasks if it makes sense.`;
}

/** retire_bot (main Bot only, when the user asks): the Bot leaves the list (hidden, not deleted). */
export function retireBot(store: DataLayer, chief: Bot, input: Record<string, unknown>): string {
  if (!isMain(store, chief)) return "Only the user's main Bot can retire Bots. A team leader can take a Bot out of its team (team_remove).";
  const who = String(input.name ?? "").replace(/^@/, "").trim().toLowerCase();
  const target = store.all("bots").find((b) => b.name.toLowerCase() === who);
  if (!target) return `There's no Bot called ${String(input.name ?? "")}.`;
  if (target.id === chief.id) return "You can't retire yourself. The user can pick another main Bot in the app.";
  if (target.hidden) return `${target.name} is already out of the list.`;
  store.update("bots", target.id, { hidden: true });
  return `${target.name} left the user's list (hidden, nothing deleted: its chats, files and memories stay). It comes back from + or ⌘K in the app. Tell the user in one line.`;
}

/**
 * edit_bots (main Bot only): renames Bots, changes their label (role tag) or job, many at once,
 * after the user approves one card that lists every change.
 */
export async function editBots(store: DataLayer, chief: Bot, run: Run, input: Record<string, unknown>, wait: Wait, signal?: AbortSignal): Promise<string> {
  if (!isMain(store, chief)) return "Only the user's main Bot can change other Bots.";
  const changes = Array.isArray(input.changes) ? (input.changes as Array<Record<string, unknown>>).slice(0, 60) : [];
  if (!changes.length) return "Say what to change: changes [{name, new_name?, label?, job?, brain?, skills?, remove_skills?}].";
  const bots = store.all("bots");
  type SkillOp = { kind: "add" | "edit" | "remove"; id?: string; row: { name: string; slug: string; when_to_use?: string; instructions?: string } };
  const plan: Array<{ bot: Bot; patch: Partial<Bot>; line: string; skills: SkillOp[] }> = [];
  const taken = new Set(bots.map((b) => b.name.toLowerCase()));
  for (const c of changes) {
    const name = String(c.name ?? "").replace(/^@/, "").trim();
    const bot = bots.find((b) => b.name.toLowerCase() === name.toLowerCase());
    if (!bot) return `There's no Bot called ${name}. Nothing was changed.`;
    const patch: Partial<Bot> = {};
    const parts: string[] = [];
    const newName = typeof c.new_name === "string" ? c.new_name.trim().replace(/\s+/g, " ").slice(0, 60) : "";
    if (newName && newName !== bot.name) {
      if (taken.has(newName.toLowerCase()) && newName.toLowerCase() !== bot.name.toLowerCase()) return `There's already a Bot called ${newName}. Nothing was changed.`;
      taken.delete(bot.name.toLowerCase()); taken.add(newName.toLowerCase());
      patch.name = newName; parts.push(`nome → ${newName}`);
    }
    if (typeof c.label === "string") { const l = c.label.trim().slice(0, 40); patch.label = l || null; parts.push(l ? `rótulo → ${l}` : "sem rótulo"); }
    if (typeof c.job === "string" && c.job.trim()) { patch.description = c.job.trim().slice(0, 20_000); parts.push(`função nova (“${c.job.trim().slice(0, 90).replace(/\s+/g, " ")}${c.job.trim().length > 90 ? "…" : ""}”)`); }
    if (typeof c.brain === "string" && c.brain.trim()) {
      const b = await resolveBrain(c.brain);
      if (!b) return `I don't know a brain called "${c.brain}" on this Mac (${(await detectEngines()).filter((e) => e.ready !== false).map((e) => e.label + (e.models?.length ? ` (${e.models.map((m) => m.label).join(", ")})` : "")).join("; ")}). Nothing was changed.`;
      // The reserve, if the Bot has one, stays.
      const reserve = (bot.model ?? "").split("|")[1];
      patch.model = b.id === null ? null : b.id + (reserve ? `|${reserve}` : "");
      parts.push(`cérebro → ${b.label}`);
    }
    // Its skills (Pessoa1): add or rewrite one by name, or remove; only its own (the library and an app's stay).
    const skillOps: SkillOp[] = [];
    for (const s of Array.isArray(c.skills) ? (c.skills as Array<Record<string, unknown>>).slice(0, 20) : []) {
      const sname = String(s?.name ?? "").replace(/^\//, "").trim().slice(0, 60), instructions = String(s?.instructions ?? "").trim();
      if (!sname || !instructions) return `A skill needs a name and instructions (${bot.name}). Nothing was changed.`;
      if (instructions.length > MAX_SKILL_CHARS) return `${tooLong(instructions.length)} (${bot.name}'s /${slugify(sname)}). Nothing was changed.`;
      const slug = slugify(sname), same = ownSkill(store, bot.id, slug) ?? store.all("skills").find((x) => x.slug === slug);
      if (same && (same.bot_id !== bot.id || same.connector_id)) return `/${slug} is ${same.connector_id ? "an app's skill" : same.bot_id ? `${nameOf(store, same.bot_id) ?? "another Bot"}'s skill` : "in the user's library (every Bot's)"}: give ${bot.name}'s another name. Nothing was changed.`;
      skillOps.push({ kind: same ? "edit" : "add", id: same?.id, row: { name: sname, slug: same?.slug ?? slug, when_to_use: String(s?.when_to_use ?? "").trim().slice(0, 300), instructions } });
    }
    for (const r of Array.isArray(c.remove_skills) ? (c.remove_skills as unknown[]).slice(0, 20) : []) {
      const slug = slugify(String(r ?? "").replace(/^\//, "")), same = store.all("skills").find((x) => x.slug === slug && x.bot_id === bot.id && !x.connector_id);
      if (!same) return `${bot.name} has no skill /${slug} of its own. Nothing was changed.`;
      skillOps.push({ kind: "remove", id: same.id, row: { name: same.name, slug } });
    }
    if (skillOps.length) parts.push(`habilidades: ${skillOps.map((o) => `${o.kind === "add" ? "+" : o.kind === "edit" ? "nova versão de " : "−"}/${o.row.slug}`).join(", ")}`);
    if (parts.length) plan.push({ bot, patch, line: `${bot.name}: ${parts.join("; ")}`, skills: skillOps });
  }
  if (!plan.length) return "Nothing would change.";
  const decision = await confirm(store, run, chief, plan.length === 1 ? `Mudar ${plan[0].bot.name}?` : `Mudar ${plan.length} Bots?`,
    plan.map((p) => `• ${p.line}`).join("\n"), "edit_bots", wait, signal);
  if (decision !== "approved") return decision === "expired" ? WAITING_MESSAGE : "The user said no; nothing was changed.";
  for (const p of plan) {
    if (Object.keys(p.patch).length) store.update("bots", p.bot.id, p.patch);
    for (const o of p.skills) {
      if (o.kind === "remove") store.remove("skills", o.id!);
      else if (o.kind === "edit") store.update("skills", o.id!, { ...o.row, status: "active" } as never);
      else store.insert("skills", { ...o.row, status: "active", bot_id: p.bot.id } as never);
    }
  }
  return `Changed ${plan.length} Bot${plan.length === 1 ? "" : "s"}. Tell the user in one line.`;
}

const foldText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** "Opus", "Claude Code Sonnet", "Antigravity", "LM Studio qwen", "automático" → a brain choice on this Mac. */
export async function resolveBrain(text: string): Promise<{ id: string | null; label: string } | null> {
  const t = foldText(text);
  if (/^(auto|automatico)$/.test(t)) return { id: null, label: "Automático" };
  const engines = (await detectEngines()).filter((e) => e.ready !== false);
  let best: { id: string; label: string; score: number } | null = null;
  for (const e of engines) {
    const el = foldText(e.label), eid = foldText(e.id);
    const engineHit = t.includes(el) || el.includes(t) || t.includes(eid.replace(/^cli |^local /, ""));
    for (const m of e.models ?? []) {
      const ml = foldText(m.label);
      if (t.includes(ml) || t === foldText(m.id)) {
        const score = (engineHit ? 2 : 1) + ml.length / 100;
        if (!best || score > best.score) best = { id: `${e.id}#${m.id}`, label: `${e.label} · ${m.label}`, score };
      }
    }
    if (engineHit && (!best || best.score < 1)) best = { id: e.id, label: e.label, score: 0.5 };
  }
  return best ? { id: best.id, label: best.label } : null;
}

export const TEAM_RULE =
  "You can put a team together for a project with create_team: a leader and members in roles, from Bots that exist (create them first with create_bot if needed). " +
  "Do it when the user asks for a team or agrees to your suggestion. The leader is who the user (or the Bot asking for the team) says; you don't lead or join a team unless the user asks you to. " +
  "Each new Bot's job should come from what the user (or that Bot) described, not generic roles. When the user asks to fire or retire a Bot, retire_bot takes it out of their list (hidden, nothing deleted); " +
  "team_remove takes one out of a team. To rename Bots or change their label or job (one or many at once), use edit_bots: one card asks the user to approve all the changes. " +
  "When the user says delete (deletar, apagar, excluir), use delete_bot or delete_team: they really delete, and a card asks the user to confirm first " +
  "(don't ask again in text, the card does it).";

/** A message that points out a mistake ("não era isso", "de novo", "faltou…", "você cortou a fala"). */
const CORRECTS = /\b(errad[oa]s?|erro(u|s)?|n[ãa]o (era|é|e|foi) (isso|assim|esse|essa)|de novo|outra vez|esqueceu|esqueceram|faltou|faltaram|faltando|cortou|cortaram|trocou|trocaram|pulou|pularam|deveria|devia|corrig[ei]|refa[zç]a?|t[áa] errad|ficou (errad|faltando|cortad|ruim))/iu;

/**
 * The turn's cue when its message points out a mistake (the user's, or a reviewer's in the team): fix it, then save
 * the lesson where the team reads it, so it isn't made again (Alex, 28/10: "as equipes vão aprendendo com os erros?").
 */
export function correctionCue(store: DataLayer, bot: Bot, trigger: Message | undefined): string {
  if (!trigger || trigger.author_bot_id === bot.id || !["user", "bot"].includes(trigger.author_kind) || !CORRECTS.test(trigger.body ?? "")) return "";
  const who = trigger.author_kind === "user" ? "The user" : `${nameOf(store, trigger.author_bot_id ?? "") ?? "A teammate"}`;
  const where = teamsOf(store, bot.id).length
    ? "save the lesson with team_note lesson: one line, what went wrong and what to do instead (the whole team reads it before working)"
    : "save the lesson with remember: one line, what went wrong and what to do instead";
  return `\n\n[${who} may be pointing out a mistake in your work. If so, fix it, then ${where}. If it isn't about a mistake of yours, ignore this.]`;
}
