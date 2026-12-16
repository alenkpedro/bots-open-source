// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The steps card (plan.ts): shown from 3 steps, ticked as the engine goes, closed with the run, and
// carried on when the same work continues in a new run (Alex, 22/10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { showPlan, finishPlan, planMessage, stepsFromTodoWrite, stepsFromCodex, ClaudeTasks } from "../src/plan.ts";

function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Kirk", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = () => store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", intro: false, error: null, started_at: new Date().toISOString(), finished_at: null } as never) as any;
  return { store, bot, conv, run };
}
const todos = (...s: [string, string][]) => ({ todos: s.map(([content, status]) => ({ content, status, activeForm: content + "…" })) });

test("Claude Code's TodoWrite and Codex's todo_list read as steps", () => {
  assert.deepEqual(stepsFromTodoWrite(todos(["Baixar", "completed"], ["Cortar", "in_progress"]))?.map((s) => s.status), ["completed", "in_progress"]);
  assert.deepEqual(stepsFromCodex({ items: [{ text: "A", completed: true }, { text: "B", completed: false }, { text: "C", completed: false }] })?.map((s) => s.status), ["completed", "in_progress", "pending"]);
  assert.equal(stepsFromTodoWrite({}), null);
});

test("two steps is a quick answer: no card; three or more, a card that follows the work", () => {
  const t = setup(); const r = t.run();
  showPlan(t.store, r, t.bot, stepsFromTodoWrite(todos(["A", "in_progress"], ["B", "pending"]))!);
  assert.equal(planMessage(t.store, r.id), undefined);
  showPlan(t.store, r, t.bot, stepsFromTodoWrite(todos(["A", "in_progress"], ["B", "pending"], ["C", "pending"]))!);
  assert.ok(planMessage(t.store, r.id));
  showPlan(t.store, r, t.bot, stepsFromTodoWrite(todos(["A", "completed"], ["B", "in_progress"], ["C", "pending"]))!);
  assert.equal(t.store.all("messages").length, 1, "the same card, updated");
  finishPlan(t.store, r.id, true);
  assert.equal((planMessage(t.store, r.id)!.payload as any).plan.outcome, "stopped", "a step left undone");
});

test("every step done: the card closes as done", () => {
  const t = setup(); const r = t.run();
  showPlan(t.store, r, t.bot, stepsFromTodoWrite(todos(["A", "completed"], ["B", "completed"], ["C", "completed"]))!);
  finishPlan(t.store, r.id, true);
  const plan = (planMessage(t.store, r.id)!.payload as any).plan;
  assert.equal(plan.outcome, "done");
  assert.ok(plan.finished_at);
});

test("the same work going on in a new run keeps its card", () => {
  const t = setup(); const first = t.run();
  showPlan(t.store, first, t.bot, stepsFromTodoWrite(todos(["A", "completed"], ["B", "in_progress"], ["C", "pending"]))!);
  finishPlan(t.store, first.id, true);
  const next = t.run();
  showPlan(t.store, next, t.bot, stepsFromTodoWrite(todos(["A", "completed"], ["B", "completed"], ["C", "in_progress"]))!);
  assert.equal(t.store.all("messages").length, 1);
  const plan = (planMessage(t.store, next.id)!.payload as any).plan;
  assert.equal(plan.outcome, null);
  assert.equal(plan.run_id, next.id);
});

test("update_plan (for the brains without a list of their own) reads the same way", async () => {
  const { stepsFromTool } = await import("../src/plan.ts");
  const steps = stepsFromTool({ steps: [{ text: "Pesquisar", status: "completed" }, { text: "Comparar", status: "in_progress" }, { text: "", status: "pending" }, { text: "Resumir", status: "x" }] });
  assert.deepEqual(steps.map((s) => s.status), ["completed", "in_progress", "pending"], "the empty one goes, an unknown status is pending");
});

test("Claude Code 2.1's tasks (TaskCreate, TaskUpdate) are the plan the card shows (Owen, 23/10)", () => {
  const t = new ClaudeTasks();
  t.apply("TaskCreate", { subject: "Trocar a fonte dos títulos", activeForm: "Trocando a fonte" });
  t.apply("TaskCreate", { subject: "Cor viva em todas as telas" });
  const s1 = t.apply("TaskCreate", { subject: "Legenda Recomendada" })!;
  assert.equal(s1.length, 3);
  const s2 = t.apply("TaskUpdate", { taskId: "1", status: "completed" })!;
  assert.equal(s2[0].status, "completed");
  const s3 = t.apply("TaskUpdate", { taskId: "2", status: "in_progress" })!;
  assert.equal(s3[1].status, "in_progress");
  assert.equal(t.apply("TaskUpdate", { taskId: "9", status: "completed" }), null, "an unknown task changes nothing");
  assert.equal(t.apply("Read", { file_path: "x" }), null);
});
