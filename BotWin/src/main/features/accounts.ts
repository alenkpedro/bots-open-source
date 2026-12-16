// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Other accounts for the brains (EngineAccounts.swift): each is a folder under BotClone/accounts/<id>
// that keeps an engine's sign-in apart (botd's accounts.ts lists them in health and says how).
// Adding one makes the folder (account.json) and opens the engine's sign-in in a console window
// with that folder (Terminal on the Mac); the script leaves "signed-in" when it ends well.
//
// On Windows only the engines that take their sign-in folder from a variable can have more than
// one account: Claude Code (CLAUDE_CONFIG_DIR), Codex (CODEX_HOME), OpenCode (XDG_DATA_HOME).
// botd keeps Antigravity's and Grok's apart with HOME, and Windows programs read USERPROFILE.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { handle } from "../ipc.ts";
import { dataPath, IS_WINDOWS } from "../paths.ts";
import { openConsole } from "./setup.ts";

type Engine = "claude" | "codex" | "opencode";
const ENGINES: Array<{ id: Engine; label: string; name: string; bins: () => string[] }> = (() => {
  const h = homedir(), npm = join(process.env.APPDATA || join(h, "AppData", "Roaming"), "npm");
  return [
    { id: "claude", label: "Claude Code", name: "claude", bins: () => [join(h, ".local", "bin", "claude.exe"), join(npm, "claude.cmd")] },
    { id: "codex", label: "Codex (ChatGPT)", name: "codex", bins: () => [join(h, ".local", "bin", "codex.exe"), join(npm, "codex.cmd"), join(h, ".npm-global", "codex.cmd")] },
    { id: "opencode", label: "OpenCode", name: "opencode", bins: () => [join(h, ".opencode", "bin", "opencode.exe"), join(npm, "opencode.cmd"), join(h, ".npm-global", "opencode.cmd")] },
  ];
})();

const root = () => dataPath("accounts");
const validId = (id: string) => /^[a-z0-9]{4,16}$/.test(id);

/** Where the engine's program is: where its installer puts it, else on the PATH. */
export function engineExe(engine: string): string | null {
  const e = ENGINES.find((x) => x.id === engine);
  if (!e || !IS_WINDOWS) return null;
  const known = e.bins().find((p) => existsSync(p));
  if (known) return known;
  try {
    return execFileSync("where.exe", [e.name], { encoding: "utf8", windowsHide: true, timeout: 5000 })
      .split(/\r?\n/).map((l) => l.trim()).find((l) => /\.(exe|cmd)$/i.test(l)) ?? null;
  } catch { return null; }
}

const ps = (s: string) => s.replace(/'/g, "''");

/** The engine's sign-in, in a console window, with this account's folder; "signed-in" marks it done. */
function signIn(id: string, engine: string, label: string): string | null {
  if (!validId(id)) return "Essa conta não existe mais.";
  const exe = engineExe(engine);
  if (!exe) return "O programa desse cérebro não está neste PC. Instale em Preparar este PC e tente de novo.";
  const dir = join(root(), id);
  const env: Record<string, string> = engine === "claude" ? { CLAUDE_CONFIG_DIR: dir }
    : engine === "codex" ? { CODEX_HOME: dir } : { XDG_DATA_HOME: join(dir, "data") };
  const args = engine === "codex" ? "login" : "auth login";
  const done = `New-Item -ItemType File -Force '${ps(join(dir, "signed-in"))}' | Out-Null; Write-Host ''; Write-Host 'Pronto. Pode fechar esta janela.'`;
  // The label is yours, but it comes back through the agent (and from your other devices): only letters, digits,
  // spaces and . _ - reach the console line (cmd.exe and PowerShell read it), never quotes, $, %, & or ^ (EngineAccounts.swift).
  const name = String(label ?? "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 40) || "Outra conta";
  openConsole("Entrar na conta", `Clear-Host; Write-Host 'Entrando na conta "${ps(name)}" (o navegador pode abrir).'; Write-Host ''; & '${ps(exe)}' ${args}; if ($LASTEXITCODE -eq 0) { ${done} }`, env);
  return null;
}

handle("accounts", {
  /** The engines that can have another account on this PC (installed ones only). */
  engines: () => ENGINES.filter((e) => engineExe(e.id)).map(({ id, label }) => ({ id, label })),
  /** Makes the account's folder and opens its sign-in. The new id, or why not. */
  add: (engine: string, label: string): { id: string } | { error: string } => {
    if (!ENGINES.some((e) => e.id === engine)) return { error: "Esse cérebro não aceita outra conta neste PC." };
    const name = String(label ?? "").trim().slice(0, 40) || "Outra conta";
    const id = Math.random().toString(36).replace(/[^a-z]/g, "").padEnd(4, "x").slice(0, 4) + String(10 + Math.floor(Math.random() * 90));
    const dir = join(root(), id);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, "account.json"), JSON.stringify({ engine, label: name }));
      if (engine === "codex") writeFileSync(join(dir, "config.toml"), "# Codex for one of the Bots' accounts: no routers or plugins.\n");
    } catch { return { error: "Não deu para criar a pasta da conta." }; }
    const problem = signIn(id, engine, name);
    return problem ? { error: problem } : { id };
  },
  /** "Entrar" on an account that didn't finish signing in. Null when the window opened, else why not. */
  signIn: (id: string, engine: string, label: string) => signIn(id, engine.replace(/^cli:/, ""), label),
  /**
   * "Sair da conta" of a brain on this PC (SettingsView EngineSetup.signOut): its own logout in a console window.
   * Claude with its own account (the app's folder) or the PC's; Codex with the app's folder unless it uses the PC's.
   * Null when the window opened, else why not.
   */
  signOut: (engineId: string, o: { ownAccount?: boolean; pcAccount?: boolean } = {}) => {
    const engine = String(engineId ?? "").replace(/^cli:/, "");
    const exe = engineExe(engine);
    if (!exe) return "O programa desse cérebro não está neste PC.";
    const env: Record<string, string> = engine === "claude" && o.ownAccount ? { CLAUDE_CONFIG_DIR: dataPath("claude") }
      : engine === "codex" && !o.pcAccount ? { CODEX_HOME: dataPath("codex") } : {};
    const args = engine === "codex" ? "logout" : "auth logout";
    openConsole("Sair da conta", `Clear-Host; Write-Host 'Saindo da conta do ${engine}...'; Write-Host ''; & '${ps(exe)}' ${args}; if ($LASTEXITCODE -eq 0) { Write-Host ''; Write-Host 'Pronto: saiu da conta. Pode fechar esta janela.' }`, env);
    return null;
  },
  remove: (id: string) => {
    if (!validId(id)) return false;
    // A sign-in still open on it keeps files busy for a moment: a few tries before saying no.
    try { rmSync(join(root(), id), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); return true; } catch { return false; }
  },
});
