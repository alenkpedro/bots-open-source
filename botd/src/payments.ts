// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Small payments a Bot makes by itself, within limits you set (Pessoa12's idea 4, Alex 22/10): off
// unless you turn it on, R$ 60 a purchase and R$ 200 a month by default, only the Bots you pick. Before
// the click that pays, the Bot says how much, for what and where (request_payment); within the limits
// that click and the rest of the checkout go without a card for 10 minutes, and the chat says it paid.
// Above them, the click asks you on the card as always. The card's numbers stay in the browser of the
// Bots' computer; typing a card or a password is still always yours (reviewer.ts safetyFloor).
// The limits live on this Mac (payments.json), set from Ajustes over the private channel: no table, and
// only your Mac decides what a Bot may spend.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { dataDir } from "./platform.ts";
import type { DataLayer, Run, Bot } from "./store.ts";

export type Payment = { at: string; amount: number; what: string; site: string; bot_id: string; bot: string };
export type PaySettings = { enabled: boolean; per_purchase: number; per_month: number; /** Who may pay; empty: every Bot. */ bots: string[]; spent: Payment[] };

export const PAY_DEFAULTS: PaySettings = { enabled: false, per_purchase: 60, per_month: 200, bots: [], spent: [] };
/** How long a payment you're within the limits for opens its checkout. */
export const PASS_MS = 10 * 60_000;

export const paymentsPath = (dir = dataDir()) => join(dir, "payments.json");

export function readPay(path = paymentsPath()): PaySettings {
  try { return { ...PAY_DEFAULTS, ...JSON.parse(readFileSync(path, "utf8")) }; } catch { return { ...PAY_DEFAULTS }; }
}

export function writePay(p: PaySettings, path = paymentsPath()) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(p), { mode: 0o600 });
  renameSync(tmp, path);
}

/** Ajustes › Pagamentos: the switch, the two limits and who may pay (a year of payments is kept). */
export function setPay(change: Partial<Pick<PaySettings, "enabled" | "per_purchase" | "per_month" | "bots">>, path = paymentsPath()): PaySettings {
  const p = readPay(path);
  const money = (v: unknown, d: number) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100_000 ? Math.round(v * 100) / 100 : d;
  const next: PaySettings = {
    ...p,
    enabled: typeof change.enabled === "boolean" ? change.enabled : p.enabled,
    per_purchase: money(change.per_purchase, p.per_purchase),
    per_month: money(change.per_month, p.per_month),
    bots: Array.isArray(change.bots) ? change.bots.filter((b) => typeof b === "string").slice(0, 100) : p.bots,
    spent: p.spent.filter((s) => Date.now() - Date.parse(s.at) < 366 * 86_400_000),
  };
  writePay(next, path);
  return next;
}

/** What went out this calendar month (the Mac's month). */
export function spentThisMonth(p: PaySettings, now = new Date()): number {
  return p.spent.filter((s) => { const d = new Date(s.at); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); })
    .reduce((n, s) => n + s.amount, 0);
}

export const reais = (n: number) => `R$ ${n.toFixed(2).replace(".", ",").replace(/,00$/, "")}`;

/** Runs that may finish a checkout now, until when. */
const passes = new Map<string, number>();

/** The click that pays, within a payment the user's limits allowed: true while the pass lasts. */
export function paymentPass(runId: string, now = Date.now()): boolean {
  const until = passes.get(runId);
  if (until === undefined) return false;
  if (now > until) { passes.delete(runId); return false; }
  return true;
}

/** request_payment: within the limits, the checkout opens; otherwise the Bot hears why, and the click asks you. */
export function requestPayment(store: DataLayer, run: Run, bot: Bot, input: { amount?: unknown; what?: unknown; site?: unknown },
                               path = paymentsPath(), now = new Date()): string {
  const amount = Math.round(Number(input.amount) * 100) / 100;
  const what = String(input.what ?? "").trim().slice(0, 140), site = String(input.site ?? "").trim().slice(0, 80);
  if (!(amount > 0) || !what) return "Say the amount in reais (a number) and what it's for.";
  const p = readPay(path);
  const ask = "When you click to pay, the user gets a card to approve it: wait for that.";
  if (store.settings().bots_paused) return "The Bots are paused: don't pay anything now.";
  if (!p.enabled) return `Payments without asking are off. ${ask}`;
  if (p.bots.length && !p.bots.includes(bot.id)) return `You're not one of the Bots allowed to pay by yourself. ${ask}`;
  if (amount > p.per_purchase) return `${reais(amount)} is above the user's limit of ${reais(p.per_purchase)} a purchase. ${ask}`;
  const month = spentThisMonth(p, now);
  if (month + amount > p.per_month) return `This would pass the user's ${reais(p.per_month)} a month (${reais(month)} already spent). ${ask}`;
  writePay({ ...p, spent: [...p.spent, { at: now.toISOString(), amount, what, site, bot_id: bot.id, bot: bot.name }] }, path);
  passes.set(run.id, now.getTime() + PASS_MS);
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status",
    body: `${bot.name} pagou ${reais(amount)}${site ? ` em ${site}` : ""}: ${what} (${reais(month + amount)} de ${reais(p.per_month)} no mês)`,
    payload: { payment: { amount, what, site } }, status: "done", client_id: null,
  } as never);
  return `Within the user's limits: finish this checkout now (the next 10 minutes of clicks to pay go through). Pay exactly ${reais(amount)}; ` +
    "if the total at the end is higher, stop and tell the user. Never type card numbers or passwords: if the saved card isn't there, ask the user.";
}

/** For the briefing, only when payments are on. */
export function paymentsRule(path = paymentsPath()): string {
  const p = readPay(path);
  if (!p.enabled) return "";
  return `Payments: the user lets Bots pay small things by themselves (up to ${reais(p.per_purchase)} a purchase, ${reais(p.per_month)} a month). ` +
    "Right before the click that pays, call request_payment with the amount in reais, what it's for and the site; it tells you whether to go on. " +
    "Only pay for what the user asked for.";
}
