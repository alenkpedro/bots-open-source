// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Everything that differs between the computers botd runs on (macOS, Windows, Linux): where its
// data lives, where API keys are kept, which shell runs commands, where agent CLIs are installed,
// and how to start them. The rest of botd asks here instead of assuming a Mac.

import { execFileSync, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export type Os = "mac" | "windows" | "linux";
export const OS: Os = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux";
export const IS_WINDOWS = OS === "windows";

/** What the user calls this computer in the app's sentences ("este Mac", "este PC"). */
export const HOST = OS === "mac" ? "Mac" : "PC";

// ── folders ────────────────────────────────────────────────────────────────

/** botd's own data (session, token, keys, secrets). BOTD_DATA_DIR overrides. */
export function dataDir(): string {
  if (process.env.BOTD_DATA_DIR) return process.env.BOTD_DATA_DIR;
  if (OS === "mac") return join(homedir(), "Library", "Application Support", "BotClone");
  if (OS === "windows") return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "BotClone");
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "BotClone");
}

/** A path inside botd's data folder. */
export const dataPath = (...parts: string[]) => join(dataDir(), ...parts);

/** The Bots' working folder (its "workspace" subfolder is what they see). BOTD_WORKSPACE overrides. */
export function workspaceRoot(): string {
  return process.env.BOTD_WORKSPACE ?? join(homedir(), "BotComputer");
}

/** Whether `child` is `root` or inside it (both already resolved). Works across Windows drives. */
export function isInside(root: string, child: string): boolean {
  const rel = relative(root, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

// ── secrets ────────────────────────────────────────────────────────────────

/**
 * A secret the app saved in the system's credential store under `service` ("botclone.xai"):
 * the Keychain on the Mac, Credential Manager on Windows (a generic credential with that target),
 * libsecret on Linux. Null when it isn't there or the store can't be read.
 */
export function systemSecret(service: string): string | null {
  if (process.env.BOTD_NO_KEYCHAIN) return null;
  try {
    if (OS === "mac") {
      return execFileSync("security", ["find-generic-password", "-s", service, "-w"], {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
      }).trim() || null;
    }
    if (OS === "windows") {
      // cmdkey can store a generic credential but not read it back; CredRead through PowerShell can.
      const script = `$ErrorActionPreference='Stop'
Add-Type -Namespace B -Name C -MemberDefinition '[DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern bool CredReadW(string t,int y,int f,out IntPtr c); [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr c);'
$p=[IntPtr]::Zero
if(-not [B.C]::CredReadW($env:BOTD_SECRET_TARGET,1,0,[ref]$p)){exit 1}
$size=[Runtime.InteropServices.Marshal]::ReadInt32($p,32)
$blob=[Runtime.InteropServices.Marshal]::ReadIntPtr($p,40)
$s=[Runtime.InteropServices.Marshal]::PtrToStringUni($blob,[int]($size/2))
[B.C]::CredFree($p)
[Console]::Out.Write($s)`;
      return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000, windowsHide: true,
        env: { ...process.env, BOTD_SECRET_TARGET: service },
      }).trim() || null;
    }
    return execFileSync("secret-tool", ["lookup", "service", service], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
    }).trim() || null;
  } catch { return null; }
}

// ── programs ───────────────────────────────────────────────────────────────

/** Folders where people's command-line tools usually live, most specific first. */
export function binDirs(): string[] {
  const h = homedir();
  const user = [join(h, ".local", "bin"), join(h, ".grok", "bin"), join(h, ".npm-global", "bin"), join(h, ".opencode", "bin")];
  if (OS === "windows") {
    const appData = process.env.APPDATA || join(h, "AppData", "Roaming");
    const local = process.env.LOCALAPPDATA || join(h, "AppData", "Local");
    const system = process.env.SystemRoot || "C:\\Windows";
    // Besides npm's folder, where winget, Scoop, Volta, pnpm and nvm put programs, and then the user's own
    // PATH: a Codex from winget lives in WinGet\Links, which botd never looked at (testers, 25/10).
    const own = (process.env.PATH ?? process.env.Path ?? "").split(";").map((d) => d.trim()).filter(Boolean);
    return [...new Set([
      ...user, join(appData, "npm"), join(local, "Programs", "nodejs"), join(process.env.ProgramFiles || "C:\\Program Files", "nodejs"),
      join(local, "Microsoft", "WinGet", "Links"), join(h, "scoop", "shims"), join(local, "Volta", "bin"), join(local, "pnpm"),
      process.env.NVM_SYMLINK ?? "C:\\nvm4w\\nodejs",
      join(process.env.ProgramFiles || "C:\\Program Files", "Git", "cmd"), join(local, "Microsoft", "WindowsApps"),
      ...own,
      join(system, "System32"), system, join(system, "System32", "WindowsPowerShell", "v1.0"),
    ])];
  }
  const mac = OS === "mac" ? ["/opt/homebrew/bin"] : [];
  return [...user, ...mac, "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
}

/** PATH for programs botd starts: the usual folders, joined the way this system joins them. */
export const binPath = () => binDirs().join(delimiter);

/** Names a program can have on disk here ("claude" → claude.exe, claude.cmd… on Windows). */
function candidates(name: string): string[] {
  if (!IS_WINDOWS || /\.[a-z0-9]+$/i.test(name)) return [name];
  return [".exe", ".cmd", ".bat", ".ps1", ""].map((ext) => name + ext);
}

/** The first existing program among `paths` ("~/" allowed; bare names are looked up in binDirs). */
export function findProgram(paths: readonly string[]): string | null {
  for (const p of paths) {
    const full = p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
    const places = isAbsolute(full) ? [full] : binDirs().map((d) => join(d, full));
    for (const place of places) for (const c of candidates(place)) if (existsSync(c)) return c;
  }
  return null;
}

/**
 * How to actually start `bin` with `args`. Node can't start .cmd/.bat files without a shell on
 * Windows (spawn EINVAL since Node 20), nor a .mjs script, so: npm's .cmd shims run what they point
 * at directly (their JavaScript entry with Node, or their .exe), .js/.mjs files run with Node, and
 * .ps1 files run through PowerShell with the arguments passed as-is. A .cmd we can't see through goes
 * through cmd.exe with every argument escaped for it (`verbatim`: the caller must pass it on as
 * windowsVerbatimArguments, or Node quotes the line a second time).
 */
export function launchCommand(bin: string, args: string[]): { bin: string; args: string[]; verbatim?: true } {
  const lower = bin.toLowerCase();
  if (/\.(m?js|cjs)$/.test(lower)) return { bin: nodeBin(), args: [bin, ...args] };
  if (IS_WINDOWS && /\.(cmd|bat)$/.test(lower)) {
    const entry = npmShimEntry(bin);
    if (entry) return /\.exe$/i.test(entry) ? { bin: entry, args } : { bin: nodeBin(), args: [entry, ...args] };
    const exe = bin.replace(/\.(cmd|bat)$/i, ".exe");
    if (existsSync(exe)) return { bin: exe, args };
    const line = [cmdEscape(bin, false), ...args.map((a) => cmdEscape(a, true))].join(" ");
    return { bin: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
  }
  if (IS_WINDOWS && lower.endsWith(".ps1")) return { bin: "powershell.exe", args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", bin, ...args] };
  return { bin, args };
}

/** One word of a cmd.exe line (cross-spawn's rules): quoted for the program, then ^-escaped twice for
 *  an argument, since a .cmd file re-reads its %* once more. */
export function cmdEscape(word: string, arg: boolean): string {
  const meta = /([()\][%!^"`<>&|;, *?])/g;
  if (!arg) return word.replace(meta, "^$1");
  let a = word.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  a = `"${a}"`.replace(meta, "^$1");
  return a.replace(meta, "^$1");
}

/**
 * One of botd's own programs that runs as its own process (approval-mcp, browser-hold, agy-browser):
 * the .ts source in development and tests, the sealed .mjs next to it in the apps (botd/seal).
 */
export const ownProgram = (name: string) =>
  fileURLToPath(new URL(`./${name}${import.meta.url.endsWith(".ts") ? ".ts" : ".mjs"}`, import.meta.url));

/** The Node that runs botd (the app bundles one), for scripts and npm shims. */
export const nodeBin = () => process.env.BOTD_NODE ?? process.execPath;

/** The JavaScript file an npm-generated .cmd shim runs ("%dp0%\node_modules\x\bin\x.js"), if any. */
export function npmShimEntry(shim: string): string | null {
  try {
    const text = readFileSync(shim, "utf8");
    // npm writes "%dp0%\…", pnpm and yarn "%~dp0\…"; newer CLIs (Claude Code) point at an .exe.
    const m = /"%~?dp0%?\\([^"]+?\.(?:m?js|cjs|exe))"/i.exec(text);
    if (!m) return null;
    const entry = join(dirname(shim), ...m[1].split("\\"));
    return existsSync(entry) ? entry : null;
  } catch { return null; }
}

/** spawn() that knows how to start shims and scripts (launchCommand) and hides console windows. */
export function spawnProgram(bin: string, args: string[], opts: SpawnOptions = {}): ChildProcess {
  const l = launchCommand(bin, args);
  return spawn(l.bin, l.args, { windowsHide: true, ...opts, ...(l.verbatim ? { windowsVerbatimArguments: true } : {}) });
}

/**
 * Stops a child and everything it started. On Windows a plain kill only ends the top process
 * (an agent CLI's own children would keep running), so the whole tree goes through taskkill.
 */
export function killTree(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM") {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (IS_WINDOWS && child.pid) {
    try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 }); return; } catch { /* fall back */ }
  }
  child.kill(signal);
}

// ── the shell Bots' commands run in ────────────────────────────────────────

export type Shell = { name: "zsh" | "bash" | "powershell"; bin: string; args: (command: string) => string[] };

let shellCache: Shell | null = null;

/**
 * The shell for commands a Bot runs on this computer: zsh on the Mac, bash on Linux, and on
 * Windows Git Bash when it's installed (Claude Code needs it there anyway, and the read-only
 * review understands it), otherwise Windows PowerShell.
 */
export function shell(): Shell {
  if (shellCache) return shellCache;
  if (OS === "mac") return (shellCache = { name: "zsh", bin: "/bin/zsh", args: (c) => ["-f", "-c", c] });
  if (OS === "linux") return (shellCache = { name: "bash", bin: existsSync("/bin/bash") ? "/bin/bash" : "/usr/bin/bash", args: (c) => ["--noprofile", "--norc", "-c", c] });
  const gitBash = gitBashPath();
  if (gitBash) return (shellCache = { name: "bash", bin: gitBash, args: (c) => ["--noprofile", "--norc", "-c", c] });
  return (shellCache = {
    name: "powershell", bin: "powershell.exe",
    args: (c) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", c],
  });
}

/** Git for Windows' bash.exe, where Claude Code also looks for it. */
export function gitBashPath(): string | null {
  if (!IS_WINDOWS) return null;
  const pf = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs")].filter(Boolean) as string[];
  const found = [process.env.CLAUDE_CODE_GIT_BASH_PATH, ...pf.map((p) => join(p, "Git", "bin", "bash.exe"))].find((p) => p && existsSync(p));
  return found ?? null;
}

/**
 * Environment variables a child process needs to work on this system at all. On Windows that's
 * more than HOME and PATH: without SystemRoot, TEMP or APPDATA many programs (Node included) fail.
 */
export function baseEnvKeys(): string[] {
  const unix = ["HOME", "USER", "LOGNAME", "LANG", "TMPDIR", "TERM"];
  if (!IS_WINDOWS) return unix;
  return [...unix, "USERPROFILE", "USERNAME", "USERDOMAIN", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
    "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles", "SystemRoot", "SystemDrive", "windir", "ComSpec",
    "PATHEXT", "TEMP", "TMP", "OS", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "CLAUDE_CODE_GIT_BASH_PATH"];
}

/** Copies baseEnvKeys from this process (case-insensitively on Windows, where env keys are). */
export function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const lookup = IS_WINDOWS ? new Map(Object.keys(process.env).map((k) => [k.toLowerCase(), k])) : null;
  for (const k of baseEnvKeys()) {
    const real = lookup ? lookup.get(k.toLowerCase()) : k;
    const v = real ? process.env[real] : undefined;
    if (v) env[k] = v;
  }
  return env;
}
