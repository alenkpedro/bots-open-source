// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Brain rotation (Pessoa2 Exemplo's idea, Alex 22/10): a Bot set to "Inteligente" (once "Leve e forte", renamed by Alex 29/10) talks on its brain's
// light setting and moves up to the strong one by itself when the conversation asks for it (explaining,
// designing, a board or a page, a skill, code, analysis, work on the computer), then back down after 20
// minutes without anything heavy, never in the middle of a request. "Upgrade cerebral" / "modo turbo" asks
// for the strong one for an hour; "modo econômico" goes back down. Each brain in its own terms: Claude Code
// switches model (Haiku ↔ Opus), Codex and Grok their reasoning effort, Antigravity its -low/-high variant,
// OpenCode the #low/#high variant of its model. Every message is a fresh call resuming the same session,
// so switching keeps the whole conversation.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The model id that means "rotate" in a Bot's brain choice ("cli:claude#rotate"). */
export const ROTATE = "rotate";
export const ROTATE_LABEL = "Inteligente";
export type Level = "light" | "strong";

/** How long the strong setting stays after the last heavy request, and after "upgrade cerebral". */
export const STAY_MS = 20 * 60_000;
export const BOOST_MS = 60 * 60_000;

const UP = /\b(upgrade cerebral|pot[êe]ncia m[áa]xima|modo turbo|c[ée]rebro (forte|m[áa]ximo)|sobe (o|pro) c[ée]rebro)\b/i;
const DOWN = /\b(modo econ[ôo]mico|downgrade cerebral|volta (ao|pro) (normal|leve)|c[ée]rebro leve)\b/i;

/** What asks for the strong brain: explaining, designing, building, code, analysis, the computer. */
const HEAVY = new RegExp([
  "\\bexplic", "\\bcomo (faz|funciona|eu fa[çc]o|fazer|resolver)", "\\bpor ?que\\b", "\\bentend(er|a) (melhor|como)",
  "\\bdesenh", "\\bdesign", "\\bprot[óo]tipo", "\\bquadro\\b", "\\bp[áa]gina\\b", "\\bwidget", "\\bdashboard", "\\bgr[áa]fico",
  "\\bskill", "\\bhabilidade", "\\bc[óo]digo", "\\bprogram", "\\bscript", "\\bfun[çc][ãa]o\\b", "\\bbug", "\\bdebug", "\\bcorrig", "\\brefator",
  "\\banalis", "\\ban[áa]lise", "\\bcompar", "\\bpesquis", "\\binvestig", "\\bestrat[ée]g", "\\bplano\\b", "\\bplanej", "\\bplanilha", "\\brelat[óo]rio",
  "\\broteiro", "\\bartigo", "\\bproposta", "\\bcontrato", "\\bresum(o|e) (d[oa]|esse|este)",
  "\\bentra (no|na|em)\\b", "\\bnavega", "\\bbaixa\\b", "\\binstal", "\\bconfigur", "\\bautomatiz", "\\brotina",
  "\\bexplain", "\\bhow (do|does|to|can)", "\\bdesign", "\\bbuild", "\\banaly[sz]", "\\bcode\\b", "\\bfix\\b",
].join("|"), "i");

/** A request that needs the strong brain: one of the words above, a long message, or files with it. */
export function isHeavy(text: string, attachments = 0): boolean {
  const t = text.trim();
  return attachments > 0 || t.length > 320 || HEAVY.test(t);
}

type State = { level: Level; until: number; boosted: boolean };
const states = new Map<string, State>();
const keyOf = (botId: string, conversationId: string) => `${botId}:${conversationId}`;

/** The setting for this message, and what changed (for a line in the chat and a word to the Bot). */
export function levelFor(botId: string, conversationId: string, text: string, attachments = 0, now = Date.now()):
  { level: Level; change: "up" | "boost" | "down" | "already_strong" | "already_light" | null } {
  const k = keyOf(botId, conversationId);
  const s = states.get(k) ?? { level: "light" as Level, until: 0, boosted: false };
  const live = s.level === "strong" && now < s.until;
  if (UP.test(text)) {
    states.set(k, { level: "strong", until: now + BOOST_MS, boosted: true });
    return { level: "strong", change: live && s.boosted ? "already_strong" : "boost" };
  }
  if (DOWN.test(text)) {
    states.set(k, { level: "light", until: 0, boosted: false });
    return { level: "light", change: live ? "down" : "already_light" };
  }
  if (isHeavy(text, attachments)) {
    states.set(k, { level: "strong", until: Math.max(now + STAY_MS, live ? s.until : 0), boosted: live && s.boosted });
    return { level: "strong", change: live ? null : "up" };
  }
  // Quiet for a while: back to light, at this message (between requests, never in the middle of one).
  if (live) return { level: "strong", change: null };
  states.set(k, { level: "light", until: 0, boosted: false });
  return { level: "light", change: null };
}

/** Tests: start clean. */
export function resetRotation() { states.clear(); }

/** OpenCode's own default model (its config), to add #low / #high to. */
function opencodeModel(): string | null {
  for (const f of ["opencode.json", "opencode.jsonc", "config.json"]) {
    const p = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "opencode", f);
    if (!existsSync(p)) continue;
    try {
      const m = JSON.parse(readFileSync(p, "utf8").replace(/^\s*\/\/.*$/gm, "")).model;
      if (typeof m === "string" && m.includes("/")) return m.split("#")[0];
    } catch { /* not readable: no variant */ }
  }
  return null;
}

/** What a level means for each brain: the model to pass, or the reasoning effort. Nothing: as it is. */
export function rotated(cli: string, level: Level, models: Array<{ id: string }> = []): { model?: string; effort?: "low" | "high"; name: string } {
  switch (cli) {
    case "claude": return level === "strong" ? { model: "opus", name: "Opus" } : { model: "haiku", name: "Haiku" };
    case "codex": case "grok": return { effort: level === "strong" ? "high" : "low", name: level === "strong" ? "raciocínio alto" : "raciocínio leve" };
    case "antigravity": {
      const m = models.find((x) => x.id.endsWith(level === "strong" ? "-high" : "-low"));
      return m ? { model: m.id, name: level === "strong" ? "variante High" : "variante Low" } : { name: "" };
    }
    case "opencode": {
      const m = opencodeModel();
      return m ? { model: `${m}#${level === "strong" ? "high" : "low"}`, name: level === "strong" ? "esforço alto" : "esforço leve" } : { name: "" };
    }
    default: return { name: "" };
  }
}

/** The line in the chat, and the word to the Bot, when the level changes. */
export function rotationNote(change: ReturnType<typeof levelFor>["change"], name: string): { line: string | null; note: string } {
  switch (change) {
    case "boost": return { line: `Upgrade cerebral: ${name} por 1 hora.`, note: `[The user asked for a brain upgrade: you're now on your strongest setting (${name}) for an hour. Say in one short line that the upgrade is on, then do anything else they asked.]` };
    case "already_strong": return { line: null, note: "[The user asked for a brain upgrade, but you're already on your strongest setting. Say so in one short line, then do anything else they asked.]" };
    case "down": return { line: `Modo econômico: de volta ao ${name}.`, note: `[The user asked to go back to the light brain (${name}). Confirm in one short line, then do anything else they asked.]` };
    case "already_light": return { line: null, note: "[The user asked for the economy mode, but you're already on the light brain. Say so in one short line, then do anything else they asked.]" };
    case "up": return { line: `Subi para ${name === "Opus" ? "o Opus" : name} para isto.`, note: "" };
    default: return { line: null, note: "" };
  }
}
