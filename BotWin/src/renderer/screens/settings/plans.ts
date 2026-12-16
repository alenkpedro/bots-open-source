// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Uso › "Plano dos cérebros" (BrainMenu.swift PlansList): every ready brain on this PC, with its readings, and
// the ones with none yet with why. Pure; tested in test/port-14-small.test.ts.
import type { EngineInfo, EngineLimits } from "../../lib/models.ts";

/** "Claude Code (Anthropic)" → "Claude Code" (BrainChipMenu.short). */
export const shortEngine = (label: string) => (label.endsWith(")") && label.includes(" (") ? label.slice(0, label.lastIndexOf(" (")) : label);

export type PlanRow = { engine: EngineInfo; limits: EngineLimits | null };

/**
 * Every ready agent CLI on this PC (not the Bots' computer's), one row per account with a reading, and the ones with
 * none yet with null, after them: only the brains with a reading showed, and the others looked missing (Alex, 14/11:
 * "não tem como selecionar pra ver o uso de outros cérebros").
 */
export function planRows(engines: EngineInfo[]): PlanRow[] {
  const rows = engines.filter((e) => e.kind === "cli" && !e.id.startsWith("vm:") && (e.ready !== false || (e.limits ?? []).length > 0)).flatMap((e) => {
    const read = (e.limits ?? []).filter((l) => l.windows.length > 0);
    return read.length ? read.map((l): PlanRow => ({ engine: e, limits: l })) : [{ engine: e, limits: null }];
  });
  // Stable: the read ones first, each group in the engines' order.
  return [...rows.filter((r) => r.limits), ...rows.filter((r) => !r.limits)];
}

/** "Claude Code · Trabalho": the brain and, with several accounts, which one. */
export function planName(e: EngineInfo, l: EngineLimits | null): string {
  const account = l?.account ? e.accounts?.find((a) => a.id === l.account)?.label : undefined;
  return shortEngine(e.label) + (account ? ` · ${account}` : "");
}

/** Why a brain has no number yet. */
export function planMissing(e: EngineInfo): string {
  if (e.id === "cli:claude") return "Aparece na próxima vez que um Bot usar o Claude.";
  if (e.id === "cli:codex") return "Aparece quando o Codex responder (alguns minutos).";
  return "O Bots ainda não lê o uso deste cérebro.";
}
