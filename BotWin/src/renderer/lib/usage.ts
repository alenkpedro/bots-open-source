// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What each Bot spent (Usage.swift): tokens and the estimated cost botd writes on every run
// (usage.ts), summed for today and the last 7 days. Pure, so the tests can run it.

import type { UsageRow } from "./models.ts";

export type UsageTotals = { input: number; output: number; costMicro: number; runs: number };
export const emptyUsage = (): UsageTotals => ({ input: 0, output: 0, costMicro: 0, runs: 0 });
export const usageTokens = (t: UsageTotals) => t.input + t.output;
export const usageIsEmpty = (t: UsageTotals) => usageTokens(t) === 0 && t.costMicro === 0;

/** "1,2 mi tokens · US$ 0,42" */
export function usageLabel(t: UsageTotals): string {
  if (usageIsEmpty(t)) return t.runs === 0 ? "Nada" : "Sem medição";
  return `${formatTokens(usageTokens(t))} tokens · ${formatMoney(t.costMicro)}`;
}
export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1e6).toFixed(1).replace(".", ",")} mi`;
  if (n >= 1_000) return `${Math.floor(n / 1_000)} mil`;
  return String(n);
}
export function formatMoney(micro: number): string {
  const usd = micro / 1e6;
  return "US$ " + usd.toFixed(usd < 10 ? 2 : 0).replace(".", ",");
}

/** The start of today, and of the 7 days that end today (Ajustes › Uso: Hoje, 7 dias). */
export const usageToday = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate());
export const usageWeek = (now = new Date()) => { const d = usageToday(now); d.setDate(d.getDate() - 6); return d; };
/** What loadUsage fetches: from 7 days before today's start. */
export const usageSince = (now = new Date()) => { const d = usageToday(now); d.setDate(d.getDate() - 7); return d; };

/** One Bot's (or every Bot's, with null) usage since a moment. */
export function sumUsage(rows: UsageRow[], botId: string | null, since: Date): UsageTotals {
  const t = emptyUsage(), from = since.getTime();
  for (const r of rows) {
    if (Date.parse(r.created_at) < from || (botId && r.bot_id !== botId)) continue;
    t.input += r.input_tokens ?? 0; t.output += r.output_tokens ?? 0; t.costMicro += r.cost_microusd ?? 0; t.runs += 1;
  }
  return t;
}
/** Bots by what they spent this week, most first. */
export function usageByBot(rows: UsageRow[], now = new Date()): Array<{ botId: string; today: UsageTotals; week: UsageTotals }> {
  return [...new Set(rows.map((r) => r.bot_id))]
    .map((botId) => ({ botId, today: sumUsage(rows, botId, usageToday(now)), week: sumUsage(rows, botId, usageWeek(now)) }))
    .sort((a, b) => b.week.costMicro - a.week.costMicro || usageTokens(b.week) - usageTokens(a.week));
}

/** The note under every usage list: what the numbers mean. */
export const USAGE_NOTE = "Custo estimado pelo preço da API de cada modelo. Numa assinatura (Claude, ChatGPT) você não paga isso à parte, mas mostra quem consome mais da sua cota. Contado a partir da versão 0.9.6 do agente.";
