// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A routine's schedule in plain words (RoutineText.swift): the Bot writes cron, you read "Dias úteis às 9:00".
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const list = (items: string[]) => (items.length <= 1 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`);
const int = (s: string) => (/^\d+$/.test(s) ? Number(s) : null);

function times(hour: string, min: string): string | null {
  const m = int(min);
  if (m == null) return null;
  const parts = hour.split(",");
  const hours = parts.map(int);
  if (!hours.length || hours.some((h) => h == null || h < 0 || h > 23)) return null;
  return "às " + list(hours.map((h) => `${h}:${String(m).padStart(2, "0")}`));
}

function dayList(dow: string): string[] | null {
  const out: string[] = [];
  for (const part of dow.split(",")) {
    const range = part.split("-").map(int);
    if (range.length === 2 && range[0] != null && range[1] != null && range[0] <= range[1]) for (let d = range[0]; d <= range[1]; d++) out.push(WEEKDAYS[d % 7]);
    else if (int(part) != null && int(part)! <= 7) out.push(WEEKDAYS[int(part)! % 7]);
    else return null;
  }
  return out.length ? out : null;
}

export function describeCron(cron: string): string {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return cron;
  const [min, hour, dom, month, dow] = f;
  if (hour === "*" && dom === "*" && month === "*" && dow === "*") {
    if (min.startsWith("*/") && int(min.slice(2)) != null) return `A cada ${int(min.slice(2))} min`;
    if (int(min) != null) return int(min) === 0 ? "Toda hora" : `Toda hora, aos ${int(min)} min`;
  }
  if (hour.startsWith("*/") && int(hour.slice(2)) != null && int(min) != null && dom === "*" && month === "*" && dow === "*") {
    const n = int(hour.slice(2))!, m = int(min)!;
    return n === 1 ? "Toda hora" : `A cada ${n} horas` + (m === 0 ? "" : `, aos ${m} min`);
  }
  const at = times(hour, min);
  if (!at || month !== "*") return cron;
  if (dom !== "*") return dow === "*" && int(dom) != null ? `Todo dia ${int(dom)} do mês ${at}` : cron;
  switch (dow) {
    case "*": return `Todo dia ${at}`;
    case "1-5": case "MON-FRI": case "mon-fri": return `Dias úteis ${at}`;
    case "0,6": case "6,0": case "SAT,SUN": case "sat,sun": return `Fins de semana ${at}`;
  }
  const days = dayList(dow);
  if (!days) return cron;
  if (days.length === 1) return `Toda ${days[0]} ${at}`.replace("Toda sábado", "Todo sábado").replace("Toda domingo", "Todo domingo");
  const s = list(days.map((d) => d.slice(0, 3)));
  return `${s[0].toUpperCase()}${s.slice(1)} ${at}`;
}

/** "hoje 9:00", "amanhã 9:00", "qua., 15/10 9:00" in the routine's time zone. */
export function nextRun(date: string | null, timezone: string, now = new Date()): string {
  if (!date) return "pausada";
  const d = new Date(date);
  const tz = (() => { try { new Intl.DateTimeFormat("pt-BR", { timeZone: timezone }); return timezone; } catch { return undefined; } })();
  const dayKey = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: tz });
  const time = d.toLocaleTimeString("pt-BR", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  if (dayKey(d) === dayKey(now)) return `hoje ${time}`;
  if (dayKey(d) === dayKey(new Date(now.getTime() + 86400000))) return `amanhã ${time}`;
  return `${d.toLocaleDateString("pt-BR", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit" })} ${time}`;
}

export const GITHUB_EVENTS: Record<string, string> = {
  "pull_request.opened": "PR aberto", pull_request: "PRs", pull_request_review: "revisão de PR", "issues.opened": "issue nova", issues: "issues",
  issue_comment: "comentário", push: "push", release: "release", workflow_run: "fim de um CI", check_run: "fim de um CI",
};
export const SLACK_EVENTS: Record<string, string> = { message: "mensagens novas", app_mention: "menções ao app", reaction_added: "reações" };
