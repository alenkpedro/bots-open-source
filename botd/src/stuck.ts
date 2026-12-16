// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot going in circles: the same call again and again, the same error, nothing but failures. Signals come from the
// run's trail (turn-trail.ts); the small model confirms the ones that could be honest work (polling looks like
// repeating). The first time the Bot is sent back with "try another way"; the second time the turn stops and says
// what happened, so it never burns a hundred calls on one wall.

import { chance } from "./decide.ts";
import type { Judge } from "./reviewer.ts";
import { callLine, type TrailCall } from "./turn-trail.ts";

export const STUCK = {
  /** The same call (with the same answer, when we know it) this many times in a row. */
  sameCall: 3,
  /** The same error this many times among the last `window` calls. */
  sameError: 3,
  /** This many calls in a row that all failed. */
  failing: 4,
  /** This many calls in a row that only repeat calls (and answers) already made in the window. */
  nothingNew: 5,
  window: 8,
  /** How sure the model must be that it's stuck. */
  verdict: 0.6,
};

export type StuckSignal = "sameCall" | "sameError" | "failing" | "nothingNew";

/** Inputs with their keys in order, so {a,b} and {b,a} are the same call. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${k}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
/** An answer with its numbers and spacing flattened: "took 31 ms" and "took 28 ms" are the same answer. */
const flatten = (s: string) => s.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().slice(0, 300);

export function fingerprint(c: TrailCall): string {
  return `${c.tool}|${canonical(c.input)}|${c.result === undefined ? "" : flatten(c.result)}`;
}

/** A failed call: the engine said so, or the answer reads as an error. */
export const failedCall = (c: TrailCall) => c.failed === true || (c.result !== undefined && /^\s*(error|erro|failed|falhou|não foi possível|exception)\b/i.test(c.result));

/** The first signal the trail shows from `from` on (calls before it were already judged), or null. */
export function stuckSignal(trail: TrailCall[], from = 0): StuckSignal | null {
  const fresh = trail.slice(from);
  if (!fresh.length) return null;
  const win = trail.slice(-STUCK.window);
  const prints = win.map(fingerprint);
  const tail = (n: number) => prints.slice(-n);
  const newCount = Math.min(fresh.length, win.length);
  if (newCount >= STUCK.sameCall && new Set(tail(STUCK.sameCall)).size === 1) return "sameCall";
  const errors = win.slice(-newCount).filter(failedCall).map((c) => flatten(c.result ?? c.tool));
  if (errors.length >= STUCK.sameError && errors.some((e) => errors.filter((x) => x === e).length >= STUCK.sameError)) return "sameError";
  if (newCount >= STUCK.failing && win.slice(-STUCK.failing).every(failedCall)) return "failing";
  if (newCount >= STUCK.nothingNew) {
    const last = prints.slice(-STUCK.nothingNew);
    const before = prints.slice(0, -STUCK.nothingNew);
    // Each of the last calls had been made already in the window, before it or among them (an A,B,A,B cycle).
    if (last.every((p, i) => before.includes(p) || last.slice(0, i).includes(p))) return "nothingNew";
  }
  return null;
}

const SIGNAL_WORDS: Record<StuckSignal, string> = {
  sameCall: "the same call over and over",
  sameError: "the same error again and again",
  failing: "one failure after another",
  nothingNew: "repeating calls without getting anything new",
};

/**
 * Whether it's really stuck. Failures speak for themselves; repeating could be honest polling, so that needs the
 * model, and without one it isn't called stuck.
 */
export async function confirmStuck(judge: Judge | null | undefined, signal: StuckSignal, request: string, trail: TrailCall[],
  opts: { signal?: AbortSignal } = {}): Promise<boolean> {
  const steps = trail.slice(-STUCK.window).map((c) => `${callLine(c)}${c.result === undefined ? "" : ` → ${flatten(c.result).slice(0, 160)}`}`).join("\n");
  const p = await chance(judge, "Is this assistant stuck in a loop, repeating itself without progress (as opposed to waiting on something that is really moving, or working through a list)?",
    { request: request.slice(0, 1500), signal: SIGNAL_WORDS[signal], last_steps: steps }, { timeoutMs: 15_000, ...opts });
  if (p === null) return signal === "sameError" || signal === "failing";
  return p >= STUCK.verdict;
}

/** The note for the first time: try another way. */
export function stuckNote(signal: StuckSignal, trail: TrailCall[]): string {
  const last = trail.slice(-3).map(callLine).join(", ");
  return `You were going in circles (${SIGNAL_WORDS[signal]}: ${last}). Don't try that again: step back, think about why it isn't working, and take a different approach ` +
    "(another tool, another source, smaller steps). If there's really no other way, stop and say exactly what you tried and what's missing.";
}

/** What the chat says when it stops the second time. */
export function stuckStop(botName: string, signal: StuckSignal): string {
  const what = { sameCall: "repetindo a mesma coisa", sameError: "batendo no mesmo erro", failing: "só falhando", nothingNew: "andando em círculos" }[signal];
  return `${botName} parou porque estava ${what}, mesmo depois de tentar outro caminho. Diga "continua" para ele tentar de novo, ou explique de outro jeito.`;
}
