// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Routines from a JSON file (RoutineImport.swift): one routine or a list, with a template to download.
// Same fields as when a Bot makes one: name, instructions, and when (a 5-field cron, or "em" for once).

export type RoutineImportItem = { name: string; instructions: string; cron: string; timezone: string; at: Date | null };

export const ROUTINE_TEMPLATE = `{
  "formato": "bots-rotina",
  "rotinas": [
    {
      "nome": "Resumo da manhã",
      "instrucoes": "Leia meus e-mails não lidos e me mande um resumo em tópicos, com o que precisa de resposta hoje.",
      "cron": "0 8 * * 1-5",
      "fuso": "America/Sao_Paulo"
    },
    {
      "nome": "Lembrete da reunião",
      "instrucoes": "Me lembre da reunião com a equipe e mande a pauta.",
      "em": "2026-11-03T14:30:00-03:00"
    }
  ],
  "ajuda": "cron: minuto hora dia-do-mês mês dia-da-semana (0 8 * * 1-5 = 8h de segunda a sexta). Use \\"em\\" (data e hora) para uma vez só. fuso é opcional."
}`;
export const ROUTINE_TEMPLATE_NAME = "modelo-rotina.json";

/** A sentence to show as is (RoutineImport.Problem). */
export class RoutineImportError extends Error {}

const localZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "UTC"; } };
const validZone = (tz: string) => { if (!tz) return false; try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } };
/** Like ISO8601DateFormatter: date, time and a zone (Z or ±hh:mm), optional fraction. */
function isoDate(s: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}

export function parseRoutines(text: string, fallbackZone = localZone()): RoutineImportItem[] {
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new RoutineImportError("O arquivo não é um JSON válido. Baixe o modelo e siga o formato dele."); }
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  let list: Record<string, unknown>[];
  if (isObj(json)) {
    const inner = json.rotinas ?? json.routines;
    list = Array.isArray(inner) && inner.every(isObj) ? inner : [json];
  } else list = Array.isArray(json) && json.every(isObj) ? json : [];
  if (!list.length) throw new RoutineImportError("Nenhuma rotina no arquivo.");
  return list.slice(0, 20).map((r, i) => {
    const s = (...keys: string[]) => { for (const k of keys) if (typeof r[k] === "string") return (r[k] as string).trim(); return ""; };
    const name = s("nome", "name").slice(0, 80), instructions = s("instrucoes", "instruções", "instructions").slice(0, 4000);
    if (!name) throw new RoutineImportError(`A rotina ${i + 1} está sem nome.`);
    if (!instructions) throw new RoutineImportError(`A rotina ${i + 1} está sem instruções.`);
    const at = isoDate(s("em", "at"));
    const cron = s("cron", "quando", "schedule");
    if (!at) {
      if (!cron) throw new RoutineImportError(`A rotina ${i + 1} está sem cron ou em.`);
      // Five fields, each made of what a cron field can hold (digits, * / , - and names like mon).
      const fields = cron.split(/\s+/).filter(Boolean);
      if (fields.length !== 5 || !fields.every((f) => /^[0-9A-Za-z*/,\-?]+$/.test(f))) throw new RoutineImportError(`“${name}”: o horário “${cron}” não é um cron de 5 campos (ex.: 0 8 * * 1-5).`);
    }
    const tz = s("fuso", "timezone");
    return { name, instructions, cron: at ? "" : cron, timezone: validZone(tz) ? tz : fallbackZone, at };
  });
}
