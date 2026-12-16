// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The steps of a long piece of work, as a card in the chat (Alex, 22/10: "uma lista de processos
// assim"). The engines already keep this list for themselves (Claude Code's TodoWrite, Codex's
// todo_list): botd shows it, ticking each step as it's done, and closes it when the run ends.
import type { DataLayer, Run, Bot, Message } from "./store.ts";

export type PlanStep = { text: string; status: "pending" | "in_progress" | "completed"; doing?: string };
export type Plan = { run_id: string; steps: PlanStep[]; started_at: string; finished_at: string | null; outcome: "done" | "stopped" | null };

/** The tool for engines without their own list (Grok, OpenCode, Gemini, the built-in ones): Claude Code
 *  has TodoWrite and Codex its todo_list, read as they go (Alex, 22/10: "pros outros cérebros"). */
export const PLAN_DESCRIPTION = "For work of 3 or more steps: list the steps once when you start (short, in the user's language), " +
  "then call it again with the whole list each time a step starts or ends (status pending, in_progress or completed). " +
  "The user sees the list in the chat, ticking as you go. Skip it for quick answers. If you already keep a to-do list of your own (TodoWrite, or TaskCreate and TaskUpdate), that one is shown and this isn't needed.";

/** Steps as a tool gives them, kept to what the card shows. */
export function stepsFromTool(input: unknown): PlanStep[] {
  const steps = (input as { steps?: unknown })?.steps;
  if (!Array.isArray(steps)) return [];
  return steps.slice(0, 12).map((s: Record<string, unknown>) => ({
    text: String(s.text ?? "").trim().slice(0, 140),
    status: s.status === "completed" ? "completed" : s.status === "in_progress" ? "in_progress" : "pending",
  } as PlanStep)).filter((s) => s.text);
}

/** Fewer steps than this is a quick answer: no card, it would only be noise. */
export const MIN_STEPS = 3;

/** Claude Code's TodoWrite input ({ todos: [{ content, status, activeForm }] }) as steps. */
export function stepsFromTodoWrite(input: unknown): PlanStep[] | null {
  const todos = (input as { todos?: unknown })?.todos;
  if (!Array.isArray(todos)) return null;
  return todos.map((t: Record<string, unknown>) => ({
    text: String(t.content ?? "").trim(),
    status: t.status === "completed" ? "completed" : t.status === "in_progress" ? "in_progress" : "pending",
    ...(typeof t.activeForm === "string" && t.activeForm.trim() ? { doing: t.activeForm.trim() } : {}),
  } as PlanStep)).filter((s) => s.text);
}

/** Claude Code 2.1's tasks (TaskCreate, then TaskUpdate by number), which took the place of TodoWrite:
 *  the list the Bot keeps for itself, gathered as it goes so the card can show it (Alex, 23/10: Owen
 *  worked through a whole release and no list ever showed). Null when the call doesn't change it. */
export class ClaudeTasks {
  private steps: PlanStep[] = [];
  apply(tool: string, input: unknown): PlanStep[] | null {
    const i = (input ?? {}) as Record<string, unknown>;
    if (tool === "TaskCreate") {
      const text = String(i.subject ?? i.content ?? i.description ?? "").trim();
      if (!text) return null;
      this.steps.push({ text, status: "pending", ...(typeof i.activeForm === "string" && i.activeForm.trim() ? { doing: i.activeForm.trim() } : {}) });
      return [...this.steps];
    }
    if (tool === "TaskUpdate") {
      const n = Number(String(i.taskId ?? i.id ?? "").replace(/\D/g, "")) - 1;
      const step = this.steps[n];
      if (!step) return null;
      if (i.status === "deleted") { this.steps.splice(n, 1); return [...this.steps]; }
      if (i.status === "completed" || i.status === "in_progress" || i.status === "pending") step.status = i.status;
      if (typeof i.subject === "string" && i.subject.trim()) step.text = i.subject.trim();
      if (typeof i.activeForm === "string" && i.activeForm.trim()) step.doing = i.activeForm.trim();
      return [...this.steps];
    }
    return null;
  }
}

/** Codex's todo_list item ({ items: [{ text, completed }] }): the first one not done is the current one. */
export function stepsFromCodex(item: unknown): PlanStep[] | null {
  const items = (item as { items?: unknown })?.items;
  if (!Array.isArray(items)) return null;
  let current = false;
  return items.map((t: Record<string, unknown>) => {
    const done = t.completed === true;
    const status: PlanStep["status"] = done ? "completed" : current ? "pending" : "in_progress";
    if (!done) current = true;
    return { text: String(t.text ?? "").trim(), status };
  }).filter((s) => s.text);
}

function planOf(m: Message): Plan | undefined { return (m.payload as { plan?: Plan } | undefined)?.plan; }

/** The run's plan card, if it has one. */
export function planMessage(store: DataLayer, runId: string): Message | undefined {
  return store.all("messages").find((m) => m.kind === "widget" && planOf(m)?.run_id === runId);
}

/** The plan's card, created the first time it has enough steps and updated after. */
export function showPlan(store: DataLayer, run: Run, bot: Bot, steps: PlanStep[]) {
  const card = planMessage(store, run.id) ?? resumable(store, run, bot);
  if (!card && steps.length < MIN_STEPS) return;
  const plan: Plan = { ...(card ? planOf(card)! : { started_at: new Date().toISOString() }), run_id: run.id, finished_at: null, outcome: null, steps };
  const payload = { plan, html: planHtml(plan) };
  if (card) { store.update("messages", card.id, { payload } as never); return; }
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget",
    body: "Etapas", payload, status: "done", client_id: null,
  } as never);
}

/** The same work carried on in a new run (the Bot keeps going by itself, or after your answer): the last
 *  card of this Bot here, stopped half-way less than 30 minutes ago, goes on instead of a second one. */
function resumable(store: DataLayer, run: Run, bot: Bot): Message | undefined {
  const last = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.kind === "widget" && planOf(m))
    .sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
  const plan = last && planOf(last);
  if (!last || !plan || last.author_bot_id !== bot.id || plan.outcome !== "stopped") return undefined;
  return Date.now() - Date.parse(plan.finished_at ?? last.created_at) < 30 * 60_000 ? last : undefined;
}

/** The run ended: the card closes (done when every step was, stopped otherwise). */
export function finishPlan(store: DataLayer, runId: string, ok: boolean) {
  const card = planMessage(store, runId);
  const plan = card && planOf(card);
  if (!card || !plan || plan.finished_at) return;
  const done = ok && plan.steps.every((s) => s.status === "completed");
  const steps = done ? plan.steps : plan.steps.map((s) => s.status === "in_progress" ? { ...s, status: "pending" as const } : s);
  const closed: Plan = { ...plan, steps, finished_at: new Date().toISOString(), outcome: done ? "done" : "stopped" };
  store.update("messages", card.id, { payload: { plan: closed, html: planHtml(closed) } } as never);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** The list as a plain page, for apps that don't know plan cards yet (they show the widget's page). */
function planHtml(plan: Plan): string {
  const rows = plan.steps.map((s) => `<li>${s.status === "completed" ? "✓" : s.status === "in_progress" ? "…" : "○"} ${esc(s.text)}</li>`).join("");
  return `<ul style="list-style:none;padding:0;margin:0;font:14px -apple-system,sans-serif;line-height:1.8">${rows}</ul>`;
}
