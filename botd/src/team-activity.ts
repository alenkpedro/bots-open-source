// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// O que a equipe está fazendo, para o Bot escrever dashboards com números de verdade (Alex, 29/10, depois
// das páginas do Grok Bot): o que espera você, o que terminou, as próximas rotinas e as tarefas por dia.
// Só lê o que o botd já tem; os apps desenham o mesmo ao vivo nos blocos data-team das páginas.

import type { DataLayer, Bot, Run } from "./store.ts";
import { worldOf } from "./team.ts";

export { TEAM_ACTIVITY_DESCRIPTION } from "./pages.ts";

const DAY = 86_400_000;
const short = (t: string, n = 140) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const day = (iso: string) => iso.slice(0, 10);

export function teamActivity(store: DataLayer, bot: Bot, input: { days?: unknown } = {}, now = Date.now()): string {
  const days = Math.min(30, Math.max(1, Number(input.days) || 14));
  const team = worldOf(store, bot.id);
  const ids = new Set(team.map((b) => b.id));
  const name = (id: string | null | undefined) => store.get("bots", id ?? "")?.name ?? "a Bot";
  const msg = (id: string | null | undefined) => (id ? store.get("messages", id) : undefined);

  const waiting = [
    ...store.all("questions").filter((q) => q.status === "open" && ids.has(q.bot_id))
      .map((q) => ({ at: q.created_at, line: `${name(q.bot_id)} asks: ${short(q.prompt)}` })),
    ...store.all("approvals").filter((a) => a.status === "pending" && ids.has(a.bot_id))
      .map((a) => ({ at: a.created_at, line: `${name(a.bot_id)} needs an ok: ${short(a.summary)}` })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const since = new Date(now - days * DAY).toISOString();
  const done = (store.all("runs") as Run[]).filter((r) => r.status === "done" && ids.has(r.bot_id) && !r.intro && (r.finished_at ?? r.created_at) >= since)
    .sort((a, b) => (b.finished_at ?? b.created_at).localeCompare(a.finished_at ?? a.created_at));
  const what = (r: Run) => r.routine_id ? `routine "${store.get("routines", r.routine_id)?.name ?? "?"}"` : short(msg(r.trigger_message_id)?.body ?? "a task", 100);
  const working = (store.all("runs") as Run[]).filter((r) => (r.status === "running" || r.status === "waiting_user") && ids.has(r.bot_id));

  const routines = store.all("routines").filter((r) => r.enabled && ids.has(r.bot_id) && r.next_run_at)
    .sort((a, b) => a.next_run_at!.localeCompare(b.next_run_at!));

  // Finished tasks per Bot per day, oldest day first (the heat map).
  const dates = Array.from({ length: days }, (_, i) => day(new Date(now - (days - 1 - i) * DAY).toISOString()));
  const heat = team.map((b) => ({ b, n: dates.map((d) => done.filter((r) => r.bot_id === b.id && day(r.finished_at ?? r.created_at) === d).length) }))
    .filter((h) => h.n.some(Boolean)).sort((a, b) => b.n.reduce((x, y) => x + y, 0) - a.n.reduce((x, y) => x + y, 0));

  return [
    `Team (${team.length} Bots): ${team.map((b) => `${b.name}${working.some((r) => r.bot_id === b.id) ? " (working now)" : b.paused ? " (paused)" : ""}`).join(", ")}.`,
    `Waiting on the user (${waiting.length}):`, ...waiting.slice(0, 25).map((w) => `- ${w.line} · ${w.at}`),
    `Finished in the last ${days} days (${done.length}), newest first:`, ...done.slice(0, 30).map((r) => `- ${name(r.bot_id)}: ${what(r)} · ${r.finished_at ?? r.created_at}`),
    `Next routines (${routines.length}):`, ...routines.slice(0, 25).map((r) => `- ${name(r.bot_id)}: "${r.name}" · next ${r.next_run_at}${r.cron ? ` · ${r.cron} (${r.timezone})` : ""}`),
    `Finished per day (${dates[0]} → ${dates[dates.length - 1]}):`, ...(heat.length ? heat.map((h) => `- ${h.b.name}: ${h.n.join(" ")}`) : ["- none"]),
  ].join("\n");
}
