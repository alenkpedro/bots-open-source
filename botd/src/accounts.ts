// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Different accounts per Bot, on any brain: one Bot on your Claude Max, another on a second Claude
// account, a third on a separate ChatGPT (Codex) or Antigravity sign-in. Each account is a folder
// under BotClone/accounts/<id> that keeps its engine's sign-in apart from the others:
//
//   Claude Code   CLAUDE_CONFIG_DIR=<folder>            (its own config and sign-in)
//   Codex         CODEX_HOME=<folder>                   (auth.json lives there)
//   OpenCode      XDG_DATA_HOME=<folder>/data           (opencode/auth.json lives there)
//   Antigravity,  HOME=<folder>/home: your home, every entry linked, except the engine's own
//   Grok          folder (.gemini, .grok), which is new and holds only this account's sign-in
//
// The Mac app makes the folder (account.json) and opens the sign-in in Terminal; the sign-in
// script leaves "signed-in" when it ends well. A Bot picks an account in its brain choice:
// "cli:claude#opus~k3f9q2" is Claude Code, Opus, account k3f9q2. No "~": the engine's own sign-in.

import { existsSync, readdirSync, readFileSync, mkdirSync, symlinkSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { dataPath } from "./platform.ts";

export const ACCOUNT_ENGINES = ["claude", "codex", "opencode", "antigravity", "grok"] as const;
export type AccountEngine = (typeof ACCOUNT_ENGINES)[number];
export type Account = { id: string; engine: AccountEngine; label: string; ready: boolean };

const root = () => process.env.BOTD_ACCOUNTS_DIR ?? dataPath("accounts");
const folder = (id: string) => join(root(), id);
/** An account's folder (its sign-in lives inside, as the comment above says): limits-providers.ts reads the plan from there. */
export const accountFolder = folder;
/** The engine's own folder inside the account's home (the only part that isn't your home). */
const OWN_DIR: Partial<Record<AccountEngine, string>> = { antigravity: ".gemini", grok: ".grok" };

/** Every account set up on this computer. */
export function listAccounts(): Account[] {
  if (!existsSync(root())) return [];
  const out: Account[] = [];
  for (const id of readdirSync(root())) {
    if (!/^[a-z0-9]{4,16}$/.test(id)) continue;
    try {
      const meta = JSON.parse(readFileSync(join(folder(id), "account.json"), "utf8")) as { engine?: string; label?: string };
      if (!(ACCOUNT_ENGINES as readonly string[]).includes(meta.engine ?? "")) continue;
      const engine = meta.engine as AccountEngine;
      const ready = existsSync(join(folder(id), "signed-in")) || (engine === "codex" && existsSync(join(folder(id), "auth.json")));
      out.push({ id, engine, label: String(meta.label ?? "").slice(0, 40) || "Outra conta", ready });
    } catch { /* not an account folder */ }
  }
  return out;
}

/** "cli:claude#opus~k3f9" → the account id ("k3f9"), and the choice without it. */
export function accountOf(choice: string | null | undefined): { choice: string | null; account: string | null } {
  if (!choice) return { choice: choice ?? null, account: null };
  const at = choice.lastIndexOf("~");
  return at < 0 ? { choice, account: null } : { choice: choice.slice(0, at) || null, account: choice.slice(at + 1) || null };
}

/** A home that is yours, except the engine's own folder: links to everything else, made once. */
function accountHome(id: string, own: string): string {
  const home = join(folder(id), "home");
  mkdirSync(join(home, own), { recursive: true, mode: 0o700 });
  for (const name of readdirSync(homedir())) {
    if (name === own) continue;
    const link = join(home, name);
    if (lstatSync(link, { throwIfNoEntry: false })) continue;
    try { symlinkSync(join(homedir(), name), link); } catch { /* best effort */ }
  }
  return home;
}

/**
 * The environment that makes an engine use this account, or an error to show the user when the
 * account is gone, is for another engine, or isn't signed in yet.
 */
export function accountEnv(id: string, engine: string): { env: Record<string, string> } | { error: string } {
  const a = listAccounts().find((x) => x.id === id);
  if (!a) return { error: "A conta escolhida para este Bot não existe mais neste Mac. Escolha outra no perfil do Bot (Cérebro → Conta)." };
  if (a.engine !== engine) return { error: `A conta "${a.label}" é de outro cérebro. Escolha uma conta deste cérebro no perfil do Bot.` };
  if (!a.ready) return { error: `A conta "${a.label}" ainda não entrou. No Mac: Ajustes → Cérebros → Contas → Entrar.` };
  const dir = folder(id);
  switch (a.engine) {
    case "claude": return { env: { CLAUDE_CONFIG_DIR: dir } };
    case "codex": return { env: { CODEX_HOME: dir } };
    case "opencode": return { env: { XDG_DATA_HOME: join(dir, "data") } };
    default: return { env: { HOME: accountHome(id, OWN_DIR[a.engine]!) } };
  }
}
