// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Liberar o Antigravity" (AntigravityTools.swift): Antigravity asks before using any tool it
// doesn't know, and when the Bots run it there's nobody to answer. Allowing it adds two rules to
// its own settings.json — mcp(bots/*) and mcp(bots_browser/*), which only cover the Bots' tools —
// so Bots on Antigravity get questions, reminders, memory, other Bots and the Bots' computer.
// The file is the same on Windows (~/.gemini/antigravity-cli/settings.json; botd's cli-agent.ts).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { handle } from "../ipc.ts";

const FILE = join(homedir(), ".gemini", "antigravity-cli", "settings.json");
const RULES = ["mcp(bots/*)", "mcp(bots_browser/*)"];

/** Whether settings.json already allows the Bots' tools. */
function allows(): boolean {
  try {
    const json = JSON.parse(readFileSync(FILE, "utf8")) as { permissions?: { allow?: unknown } };
    const allow = json.permissions?.allow;
    return Array.isArray(allow) && (allow.includes("mcp(*)") || RULES.every((r) => allow.includes(r)));
  } catch { return false; }
}

/** Adds the two rules, keeping everything else (and a copy of the file as it was). Null when done. */
function allow(): string | null {
  let json: Record<string, unknown> = {};
  if (existsSync(FILE)) {
    let raw: string;
    try { raw = readFileSync(FILE, "utf8"); } catch { return "Não consegui ler as configurações do Antigravity."; }
    try { json = JSON.parse(raw) as Record<string, unknown>; } catch { return "Não consegui ler as configurações do Antigravity."; }
    // The copy is of the file before the Bots ever touched it: never overwritten.
    const bak = join(dirname(FILE), "settings.json.bak-bots");
    if (!existsSync(bak)) try { writeFileSync(bak, raw); } catch { /* best effort */ }
  }
  const permissions = (json.permissions && typeof json.permissions === "object" ? json.permissions : {}) as { allow?: unknown };
  const list = Array.isArray(permissions.allow) ? (permissions.allow as string[]).slice() : [];
  for (const r of RULES) if (!list.includes(r)) list.push(r);
  permissions.allow = list;
  json.permissions = permissions;
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(json, null, 2));
    return null;
  } catch (e) { return `Não consegui salvar: ${e instanceof Error ? e.message : String(e)}`; }
}

handle("antigravity", { allows, allow });
