// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The team for a page's data-team blocks and live pieces (PagesModel.swift pageTeam; Alex, 29/10, after Grok Bot's
// dashboards): what the app already has, live, so the page doesn't need a routine (nor the Bot's usage) to stay current.
import type { AppState } from "../../lib/store.ts";
import type { RunRow } from "../../lib/models.ts";
import { botNow, myBots, waitingForYou } from "../../lib/derive.ts";
import { pageWhen } from "../../lib/pages.ts";
import { pageAccent } from "./look.ts";

type Item = { bot: string; color: string; text: string; when: string; chat: string };
export type PageTeam = {
  bots: { id: string; name: string; color: string; state: string; doing: string }[];
  waiting: Item[]; finished: Item[]; routines: Item[];
  /** The heat map's days, oldest first ("24/10"), and finished tasks per Bot per day. */
  days: string[]; heat: { bot: string; color: string; counts: number[] }[];
};

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
/** When a routine runs next: "hoje 9:00", "amanhã 9:00", "sex 9:00", "4 nov". */
export function nextWhen(d: Date, now = new Date()): string {
  if (sameDay(d, now)) return `hoje ${hm(d)}`;
  const t = new Date(now); t.setDate(t.getDate() + 1);
  if (sameDay(d, t)) return `amanhã ${hm(d)}`;
  if (d.getTime() - now.getTime() < 6 * 86_400_000) return `${WEEKDAYS[d.getDay()]} ${hm(d)}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

const short = (t: string) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > 110 ? s.slice(0, 109) + "…" : s; };
const two = (n: number) => String(n).padStart(2, "0");

export function pageTeam(s: AppState, dark: boolean, now = new Date()): PageTeam {
  const mine = myBots(s).filter((b) => !b.hidden).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const byId = new Map(mine.map((b) => [b.id, b]));
  const color = (seed: string) => pageAccent(seed, dark);
  const what = (r: RunRow) => {
    if (r.routine_id && s.routines[r.routine_id]) return `Rotina: ${s.routines[r.routine_id].name}`;
    const m = r.trigger_message_id ? s.messages[r.trigger_message_id] : undefined;
    return m?.body ? short(m.body) : s.conversations[r.conversation_id]?.title || "Tarefa";
  };
  const bots = mine.map((b) => {
    const n = botNow(s, b.id);
    return { id: b.id, name: b.name, color: color(b.avatar_seed), state: n.kind, doing: n.kind === "working" ? what(n.run) : "" };
  });
  const waiting = waitingForYou(s).slice(0, 20).flatMap((w) => {
    const b = byId.get(w.message.author_bot_id ?? "");
    return b ? [{ bot: b.name, color: color(b.avatar_seed), text: short(w.message.body), when: pageWhen(new Date(w.message.created_at), now), chat: w.message.conversation_id }] : [];
  });
  const at = (r: RunRow) => r.finished_at ?? r.created_at;
  const done = Object.values(s.runs).filter((r) => r.status === "done" && byId.has(r.bot_id) && !r.intro).sort((a, b) => (at(b) < at(a) ? -1 : 1));
  const finished = done.slice(0, 15).map((r) => {
    const b = byId.get(r.bot_id)!;
    return { bot: b.name, color: color(b.avatar_seed), text: what(r), when: pageWhen(new Date(at(r)), now), chat: r.conversation_id };
  });
  const direct = (botId: string) => Object.values(s.conversations).find((c) => c.kind === "direct" && c.bot_ids.length === 1 && c.bot_ids[0] === botId)?.id ?? "";
  const routines = Object.values(s.routines).filter((r) => r.enabled && byId.has(r.bot_id) && r.next_run_at && new Date(r.next_run_at) > now)
    .sort((a, b) => (a.next_run_at! < b.next_run_at! ? -1 : 1)).slice(0, 15).map((r) => {
      const b = byId.get(r.bot_id)!;
      return { bot: b.name, color: color(b.avatar_seed), text: r.name, when: nextWhen(new Date(r.next_run_at!), now), chat: direct(r.bot_id) };
    });
  // Finished tasks per Bot per day, the last 14 days (the app keeps the last runs).
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 13 + i); return d; });
  const heat = mine.map((b) => ({ bot: b.name, color: color(b.avatar_seed),
    counts: days.map((d) => done.filter((r) => r.bot_id === b.id && sameDay(new Date(at(r)), d)).length) }))
    .filter((h) => h.counts.some(Boolean)).sort((a, b) => b.counts.reduce((x, y) => x + y, 0) - a.counts.reduce((x, y) => x + y, 0));
  return { bots, waiting, finished, routines, days: days.map((d) => `${two(d.getDate())}/${two(d.getMonth() + 1)}`), heat };
}
